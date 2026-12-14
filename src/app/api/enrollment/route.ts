import { after, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import {
  canCreateEnrollmentWithScope,
  loadEnrollmentActor,
} from "@/lib/enrollment/access";
import {
  fetchEnrollmentRecords,
  EnrollmentListTruncatedError,
} from "@/lib/enrollment/queries";
import { enrollmentSchemaErrorResponse } from "@/lib/enrollment/schema-errors";
import {
  assertEnrollmentOptionSet,
  fetchEnrollmentOptionData,
  firstStageOption,
} from "@/lib/enrollment/options";
import {
  insertEnrollmentNotifications,
  uniqueEnrollmentNotificationRecipients,
} from "@/lib/enrollment/notifications";
import {
  broadcastEnrollmentChanged,
  readEnrollmentMutationSourceId,
} from "@/lib/enrollment/realtime";
import {
  isAgentOwnerOrAssistant,
} from "@/lib/tasks/membership";
import {
  fetchEnrollmentManagerAudience,
} from "@/lib/enrollment/recipients";
import { enrollmentRecordOwnerEmails } from "@/lib/enrollment/notifications";
import {
  agentAssistantEmails,
  loadEnrollmentWatcherContext,
  personColumnPicks,
} from "@/lib/enrollment/watchers";
import { buildCreateEnrollmentNotificationRows } from "@/lib/enrollment/create-notifications";
import {
  parseEnrollmentProgram,
  type EnrollmentRecordWithStats,
} from "@/lib/enrollment/types";
import { readCarrierIdsInput } from "@/lib/enrollment/carriers";
import { sanitizeEnrollmentPatchForProgram } from "@/lib/enrollment/program-fields";
import { parseEnrollmentDate } from "@/lib/enrollment/dates";
import {
  enrollmentOwnershipFieldLabel,
  validateEnrollmentOwnership,
} from "@/lib/enrollment/ownership";
import {
  findMissingRequiredFieldsFromContext,
  missingRequiredFieldsMessage,
} from "@/lib/table-config/required";
import {
  customValueIssuesMessage,
  isCustomValueRecord,
  validateCustomValues,
} from "@/lib/table-config/custom-values";
import {
  fetchWriteValidationContext,
  TableConfigUnavailableError,
} from "@/lib/table-config/write-context";
import { resolveEnrollmentScope } from "@/lib/enrollment/scope";
import { RouteTiming } from "@/lib/server-timing";
import { parseEnrollmentRefetchReason, parseEnrollmentTabTag } from "@/lib/enrollment/live-sync";
import { jsonWithEtag } from "@/lib/http/json-etag";
import {
  enrollmentListTag,
  enrollmentRowVersion,
  parseEnrollmentRecordIds,
} from "@/lib/enrollment/list-sync";

export const dynamic = "force-dynamic";

type CreateBody = Record<string, unknown>;

const STRING_FIELDS = [
  "client_name",
  "description",
  "fub_link",
  "pcp_2025",
  "pcp_2026",
  "agent_email",
  "caller_email",
  "responsible_enroll_email",
] as const;

// Carrier không nằm ở đây: nó chọn được nhiều hãng — xem carriers.ts.
const OPTION_FIELDS = {
  stage_id: "stage",
  platform_id: "platform",
  consent_id: "consent",
  payment_status_id: "payment_status",
  aca_status_id: "aca_status",
} as const;

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  // `ids` = tải theo dòng: chỉ các hồ sơ vừa đổi (plan 2026-12-14). Không có
  // `ids` = cả list như trước.
  const idsParam = params.get("ids");
  const timing = new RouteTiming(idsParam === null ? "enrollment-list" : "enrollment-rows");
  const respond = (body: unknown, status = 200) => {
    const response = NextResponse.json(body, { status });
    response.headers.set("Server-Timing", timing.headerValue());
    timing.log(status);
    return response;
  };
  const actorResult = await timing.measure("auth", () => loadEnrollmentActor());
  if (!actorResult.ok) {
    return respond({ error: actorResult.error }, actorResult.status);
  }

  const program = parseEnrollmentProgram(params.get("program"));
  if (!program) {
    return respond({ error: "Invalid enrollment program." }, 400);
  }
  const ids = idsParam === null ? null : parseEnrollmentRecordIds(idsParam);
  if (idsParam !== null && !ids) {
    return respond({ error: "Invalid record ids." }, 400);
  }
  const reason = parseEnrollmentRefetchReason(params.get("reason"));
  const tab = parseEnrollmentTabTag(params.get("tab"));
  if (!ids) {
    console.info(`[enrollment-list] reason=${reason} program=${program} tab=${tab}`);
  }
  try {
    const scope = await timing.measure("scope", () =>
      resolveEnrollmentScope(actorResult.actor),
    );
    const records = await timing.measure("records", () =>
      fetchEnrollmentRecords(program, scope, ids ? { ids } : {}),
    );
    if (ids) {
      // Hồ sơ ngoài quyền xem / đã archive không có trong kết quả, y như không
      // tồn tại: tab sẽ bỏ dòng đó.
      console.info(
        `[enrollment-rows] reason=${reason} program=${program} tab=${tab} n=${ids.length} found=${records.length}`,
      );
      const response = respond({ records });
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }
    // ETag = dấu ghép từ từng dòng, để tab đã vá vài dòng vẫn nhận 304 khi khớp
    // server (xem lib/enrollment/list-sync).
    const etag = enrollmentListTag(
      records.map((record) => [record.id, enrollmentRowVersion(record)] as const),
    );
    const response = jsonWithEtag(request, { records }, "enrollment-list", { etag });
    response.headers.set("Server-Timing", timing.headerValue());
    timing.log(response.status);
    return response;
  } catch (error) {
    const schemaResponse = enrollmentSchemaErrorResponse(error);
    if (schemaResponse) return schemaResponse;
    if (error instanceof EnrollmentListTruncatedError) {
      return respond(
        {
          error: error.message,
          code: "ENROLLMENT_LIST_TRUNCATED",
          total: error.total,
          loaded: error.loaded,
        },
        503,
      );
    }
    return respond(
      { error: error instanceof Error ? error.message : "Could not load enrollment records." },
      500,
    );
  }
}

export async function POST(request: Request) {
  // Chỉ đo nhánh thành công (header Server-Timing trên response 201/200).
  const timing = new RouteTiming("enrollment-create");
  const sourceId = readEnrollmentMutationSourceId(request);
  const actorResult = await timing.measure("auth", () => loadEnrollmentActor());
  if (!actorResult.ok) {
    return NextResponse.json(
      { error: actorResult.error },
      { status: actorResult.status }
    );
  }

  const body = (await request.json().catch(() => null)) as CreateBody | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid body." }, { status: 400 });
  }

  const program = parseEnrollmentProgram(body.program);
  if (!program) {
    return NextResponse.json({ error: "Invalid enrollment program." }, { status: 400 });
  }
  const patch: Record<string, unknown> = { program };
  for (const field of STRING_FIELDS) {
    patch[field] = cleanText(body[field]);
  }

  const dueDate = parseEnrollmentDate(body.due_date);
  if (dueDate.error) {
    return NextResponse.json({ error: dueDate.error }, { status: 400 });
  }
  patch.due_date = dueDate.value;

  const optionData = await fetchEnrollmentOptionData(program);
  const { optionsBySet } = optionData;
  const fallbackStage = firstStageOption(optionsBySet);
  for (const [field, setKey] of Object.entries(OPTION_FIELDS)) {
    const requested = cleanText(body[field]);
    if (field === "stage_id" && !requested) {
      patch.stage_id = fallbackStage?.id ?? null;
      continue;
    }
    try {
      const option = requested
        ? await assertEnrollmentOptionSet(requested, setKey, program, optionData)
        : null;
      patch[field] = requested
        ? option?.id ?? null
        : null;
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Invalid option." },
        { status: 400 }
      );
    }
  }

  const carrierInput = readCarrierIdsInput(body);
  if (carrierInput === null) {
    return NextResponse.json({ error: "Invalid Carrier option." }, { status: 400 });
  }
  const carrierIds = carrierInput ?? [];
  try {
    for (const id of carrierIds) {
      await assertEnrollmentOptionSet(id, "carrier", program, optionData);
    }
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid option." },
      { status: 400 }
    );
  }
  // Không có hãng thì không gửi khoá này: mảng mặc định đã rỗng, và nhờ vậy tạo
  // hồ sơ không Carrier vẫn chạy được nếu code lỡ lên trước rollout.
  if (carrierIds.length > 0) patch.carrier_ids = carrierIds;

  let submittedCustomValues: Record<string, unknown> = {};
  if (body.custom_values !== undefined) {
    if (!isCustomValueRecord(body.custom_values)) {
      return NextResponse.json({ error: "Invalid custom values." }, { status: 400 });
    }
    submittedCustomValues = body.custom_values;
  }

  try {
    const invalidOwner = await validateEnrollmentOwnership({
      agent_email: patch.agent_email as string | null,
      caller_email: patch.caller_email as string | null,
      responsible_enroll_email: patch.responsible_enroll_email as string | null,
    });
    if (invalidOwner) {
      return NextResponse.json(
        {
          error: `${enrollmentOwnershipFieldLabel(invalidOwner.field)} must be an active account${
            invalidOwner.field === "agent_email" ? " selected as a task agent" : ""
          }.`,
        },
        { status: 400 }
      );
    }
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not validate enrollment ownership." },
      { status: 500 }
    );
  }

  const requestedAgentEmail = patch.agent_email as string | null;
  const hasRequestedAgentScope = actorResult.actor.isManager
    ? false
    : await isAgentOwnerOrAssistant(
        requestedAgentEmail,
        actorResult.actor.email
      );
  if (
    !canCreateEnrollmentWithScope(
      actorResult.actor,
      hasRequestedAgentScope
    )
  ) {
    return NextResponse.json(
      { error: "You cannot create enrollment records for this agent." },
      { status: 403 }
    );
  }

  const supabase = getSupabaseAdmin();
  let writeContext: Awaited<ReturnType<typeof fetchWriteValidationContext>>;
  try {
    writeContext = await fetchWriteValidationContext({
      scope: program,
      mode: "create",
      touchedSystemKeys: [
        "client", "description", "fub", "due", "stage", "carrier", "platform",
        "consent", "payment", "aca", "pcp2025", "pcp2026", "agent", "caller", "responsible",
      ],
      touchedCustomKeys: Object.keys(submittedCustomValues),
      submittedCustomValues,
    }, supabase);
  } catch (error) {
    if (error instanceof TableConfigUnavailableError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 503 });
    }
    throw error;
  }
  const customValueValidation = validateCustomValues(submittedCustomValues, writeContext);
  if (!customValueValidation.ok) {
    return NextResponse.json(
      { error: customValueIssuesMessage(customValueValidation.issues) },
      { status: 400 }
    );
  }
  patch.custom_values = customValueValidation.values;

  // Each field's required-ness is controlled by table_column.required. The
  // same one-request context supplies live columns and custom-value rules.
  // table_column keys differ from enrollment DB field names, so translate here.
  const missingRequired = findMissingRequiredFieldsFromContext(writeContext, {
    fieldValues: {
      client: patch.client_name,
      description: patch.description,
      fub: patch.fub_link,
      due: patch.due_date,
      stage: patch.stage_id,
      carrier: patch.carrier_ids,
      platform: patch.platform_id,
      consent: patch.consent_id,
      payment: patch.payment_status_id,
      aca: patch.aca_status_id,
      pcp2025: patch.pcp_2025,
      pcp2026: patch.pcp_2026,
      agent: patch.agent_email,
      caller: patch.caller_email,
      responsible: patch.responsible_enroll_email,
    },
    customValues: customValueValidation.values,
  });
  if (missingRequired.length > 0) {
    return NextResponse.json(
      { error: missingRequiredFieldsMessage(missingRequired) },
      { status: 400 }
    );
  }

  const nowIso = new Date().toISOString();
  const selectedStage =
    typeof patch.stage_id === "string"
      ? optionsBySet.stage.find((option) => option.id === patch.stage_id) ?? null
      : null;
  if (selectedStage?.is_terminal) {
    patch.closed_at = nowIso;
  }

  const sanitizedPatch = sanitizeEnrollmentPatchForProgram(program, patch);

  const activityRows: {
    type: string;
    meta: Record<string, unknown> | null;
  }[] = [
    { type: "created", meta: null },
  ];
  if (selectedStage?.triggers_qc) {
    activityRows.push({ type: "qc_needed", meta: { stage: selectedStage.label } });
  }
  const { data, error } = await timing.measure("write", async () =>
    supabase.rpc("create_enrollment_atomic", {
      p_record: sanitizedPatch,
      p_actor_email: actorResult.actor.email,
      p_activity: activityRows,
      p_now: nowIso,
    })
  );
  const schemaResponse = enrollmentSchemaErrorResponse(error);
  if (schemaResponse) return schemaResponse;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Could not create enrollment record." }, { status: 500 });

  const record = { description: null, ...(data as Record<string, unknown>) } as EnrollmentRecordWithStats;
  const mutationWarnings: string[] = [];

  let taskManagerEmails: string[] = [];
  try {
    const managersFor = await fetchEnrollmentManagerAudience();
    taskManagerEmails = managersFor(
      typeof record.agent_email === "string" ? record.agent_email : null,
    );
  } catch (error) {
    mutationWarnings.push(
      `Enrollment task.manage recipient lookup failed: ${error instanceof Error ? error.message : "unknown error"}`
    );
  }
  // People picked in a Person column at creation are assigned like the owners.
  // Managers and the Agent's Assistants get no "record created" notice; they
  // are still told when the starting stage triggers QC (below).
  let pickedPeople: string[] = [];
  let personPicks: Array<{ email: string; label: string }> = [];
  let assistants: string[] = [];
  try {
    const watchers = await loadEnrollmentWatcherContext();
    personPicks = personColumnPicks(record, watchers).flatMap((pick) =>
      pick.emails.map((email) => ({ email, label: pick.column.label ?? pick.column.key })),
    );
    pickedPeople = personPicks.map((pick) => pick.email);
    assistants = agentAssistantEmails(record, watchers);
  } catch (error) {
    mutationWarnings.push(
      `Enrollment watcher lookup failed: ${error instanceof Error ? error.message : "unknown error"}`
    );
  }
  const notificationRows = buildCreateEnrollmentNotificationRows({
    recordId: record.id,
    actorEmail: actorResult.actor.email,
    assignees: [
      ...enrollmentRecordOwnerEmails(record).filter((value): value is string => Boolean(value)),
    ],
    personPicks,
  });
  // Ghi dòng thông báo trong request (dữ liệu, phải bền); realtime + push của
  // chúng chạy sau response — xem lib/after-response.ts.
  const notificationPromises: Promise<void>[] = notificationRows.length > 0
    ? [insertEnrollmentNotifications(notificationRows, { deliverAfterResponse: true })]
    : [];

  if (selectedStage?.triggers_qc) {
    const qcRecipients = uniqueEnrollmentNotificationRecipients(
      [
        ...enrollmentRecordOwnerEmails(record),
        ...pickedPeople,
        ...assistants,
        ...taskManagerEmails,
      ],
      [actorResult.actor.email],
    );
    if (qcRecipients.length > 0) {
      notificationPromises.push(
        insertEnrollmentNotifications(
          qcRecipients.map((recipient) => ({
            recipient_email: recipient,
            record_id: record.id,
            type: "qc_needed" as const,
            actor_email: actorResult.actor.email,
            detail: selectedStage.label,
          })),
          { deliverAfterResponse: true },
        ),
      );
    }
  }

  const notificationResults = await timing.measure("notify", () =>
    Promise.allSettled(notificationPromises)
  );
  for (const result of notificationResults) {
    if (result.status === "rejected") {
      mutationWarnings.push(
        result.reason instanceof Error
          ? result.reason.message
          : "Enrollment notification write failed."
      );
    }
  }

  after(async () => {
    const delivered = await broadcastEnrollmentChanged(program, sourceId, [record.id]);
    if (!delivered) {
      console.error("Enrollment create broadcast failed after commit", {
        recordId: record.id,
      });
    }
  });
  if (mutationWarnings.length > 0) {
    console.error("Enrollment create committed with side-effect warnings", {
      recordId: record.id,
      warnings: mutationWarnings,
    });
  }
  const response = NextResponse.json({
    record: { ...record, comment_count: 0, attachment_count: 0 },
    warnings: mutationWarnings,
  });
  response.headers.set("Server-Timing", timing.headerValue());
  timing.log(200);
  return response;
}

function cleanText(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}
