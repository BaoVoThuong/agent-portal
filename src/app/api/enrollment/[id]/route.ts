import { after, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { conflictLogFields } from "@/lib/collaboration/conflict-log";
import {
  loadEnrollmentActor,
  normalizeEnrollmentActorEmail,
  resolveEnrollmentCapabilities,
} from "@/lib/enrollment/access";
import {
  ENROLLMENT_OPTION_LABELS,
  fetchEnrollmentOptionData,
} from "@/lib/enrollment/options";
import {
  fetchEnrollmentRecordById,
} from "@/lib/enrollment/queries";
import { enrollmentSchemaErrorResponse } from "@/lib/enrollment/schema-errors";
import { loadScopedEnrollmentRecord } from "@/lib/enrollment/scope";
import {
  enrollmentRecordOwnerEmails,
  insertEnrollmentNotifications,
  uniqueEnrollmentNotificationRecipients,
  type EnrollmentNotificationInsertInput,
} from "@/lib/enrollment/notifications";
import {
  buildAssignmentNotificationRows,
  buildPersonColumnAssignmentRows,
  buildStageNotifications,
} from "@/lib/enrollment/create-notifications";
import {
  enrollmentWatcherEmails,
  loadEnrollmentWatcherContext,
  newPersonColumnPicks,
  type EnrollmentWatcherContext,
} from "@/lib/enrollment/watchers";
import { isKeyStage } from "@/lib/enrollment/key-stages";
import {
  broadcastEnrollmentChanged,
  broadcastEnrollmentRoom,
  readEnrollmentMutationSourceId,
} from "@/lib/enrollment/realtime";
import {
  enrollmentCarrierIds,
  readCarrierIdsInput,
  sameCarrierIds,
} from "@/lib/enrollment/carriers";
import { sanitizeEnrollmentPatchForProgram } from "@/lib/enrollment/program-fields";
import { parseEnrollmentDate } from "@/lib/enrollment/dates";
import {
  enrollmentOwnershipFieldLabel,
  validateEnrollmentOwnership,
} from "@/lib/enrollment/ownership";
import {
  isAgentOwnerOrAssistant,
} from "@/lib/tasks/membership";
import { fetchEnrollmentManagerAudience } from "@/lib/enrollment/recipients";
import { RouteTiming } from "@/lib/server-timing";
import {
  findMissingRequiredFieldsFromContext,
  missingRequiredFieldsMessage,
} from "@/lib/table-config/required";
import {
  customValueIssuesMessage,
  isCustomValueRecord,
  validateCustomValues,
  type CustomValueRecord,
} from "@/lib/table-config/custom-values";
import {
  fetchWriteValidationContext,
  TableConfigUnavailableError,
} from "@/lib/table-config/write-context";
import type {
  EnrollmentOption,
  EnrollmentOptionSetKey,
  EnrollmentProgram,
  EnrollmentRecord,
  EnrollmentRecordWithStats,
} from "@/lib/enrollment/types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
type Body = Record<string, unknown>;

const TEXT_FIELDS = [
  "client_name",
  "description",
  "fub_link",
  "pcp_2025",
  "pcp_2026",
  "agent_email",
  "caller_email",
  "responsible_enroll_email",
] as const;

const CONTENT_FIELDS = new Set(["client_name", "description", "fub_link"]);

// Carrier không nằm ở đây: nó chọn được nhiều hãng — xem carriers.ts.
const OPTION_FIELDS = {
  stage_id: "stage",
  platform_id: "platform",
  consent_id: "consent",
  payment_status_id: "payment_status",
  aca_status_id: "aca_status",
} as const;

export async function GET(_request: Request, { params }: Ctx) {
  const { id } = await params;
  const actorResult = await loadEnrollmentActor();
  if (!actorResult.ok) {
    return NextResponse.json(
      { error: actorResult.error },
      { status: actorResult.status }
    );
  }

  const scoped = await loadScopedEnrollmentRecord(id, actorResult.actor);
  if (!scoped.ok) {
    return NextResponse.json({ error: scoped.error }, { status: scoped.status });
  }
  return NextResponse.json({ record: scoped.record });
}

export async function PATCH(request: Request, { params }: Ctx) {
  // Chỉ đo nhánh thành công (header Server-Timing trên response 200).
  const timing = new RouteTiming("enrollment-update");
  const sourceId = readEnrollmentMutationSourceId(request);
  const { id } = await params;
  const actorResult = await timing.measure("auth", () => loadEnrollmentActor());
  if (!actorResult.ok) {
    return NextResponse.json(
      { error: actorResult.error },
      { status: actorResult.status }
    );
  }

  const body = (await request.json().catch(() => null)) as Body | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid body." }, { status: 400 });
  }

  const expectedUpdatedAt = cleanText(body.expected_updated_at);
  if (!expectedUpdatedAt) {
    return NextResponse.json(
      { error: "expected_updated_at is required." },
      { status: 400 }
    );
  }

  const scoped = await timing.measure("load", () =>
    loadScopedEnrollmentRecord(id, actorResult.actor)
  );
  if (!scoped.ok) {
    return NextResponse.json({ error: scoped.error }, { status: scoped.status });
  }
  const supabase = getSupabaseAdmin();
  const current = scoped.record as EnrollmentRecord;
  const isAgentOwner = await isAgentOwnerOrAssistant(
    current.agent_email,
    actorResult.actor.email
  );
  const capabilities = resolveEnrollmentCapabilities(actorResult.actor, {
    isAgentOwner,
    isCaller:
      normalizeEnrollmentActorEmail(current.caller_email) ===
      normalizeEnrollmentActorEmail(actorResult.actor.email),
    isResponsible:
      normalizeEnrollmentActorEmail(current.responsible_enroll_email) ===
      normalizeEnrollmentActorEmail(actorResult.actor.email),
    isCreator:
      normalizeEnrollmentActorEmail(current.created_by_email) ===
      normalizeEnrollmentActorEmail(actorResult.actor.email),
  });

  if (current.updated_at !== expectedUpdatedAt) {
    console.warn("mutation.conflict", conflictLogFields({
      route: "enrollment.update", id, stage: "precheck",
      expected: expectedUpdatedAt, current: current.updated_at,
    }));
    return NextResponse.json(
      { error: "Enrollment record was updated by someone else. Refresh and try again." },
      { status: 409 }
    );
  }

  const { options } = await fetchEnrollmentOptionData(current.program);
  const optionById = new Map(options.map((option) => [option.id, option]));
  const patch: Record<string, unknown> = {};
  const changedFields: string[] = [];

  for (const field of TEXT_FIELDS) {
    if (!(field in body)) continue;
    const next = cleanText(body[field]);
    if (next !== current[field]) {
      patch[field] = next;
      changedFields.push(field);
    }
  }

  if ("due_date" in body) {
    const nextDueDate = parseEnrollmentDate(body.due_date);
    if (nextDueDate.error) {
      return NextResponse.json({ error: nextDueDate.error }, { status: 400 });
    }
    if (nextDueDate.value !== current.due_date) {
      patch.due_date = nextDueDate.value;
      patch.due_soon_notified_at = null;
      patch.overdue_notified_at = null;
      patch.overdue_reminded_at = null;
      changedFields.push("due_date");
    }
  }

  for (const [field, setKey] of optionEntries()) {
    if (!(field in body)) continue;
    const next = cleanText(body[field]);
    if (field === "stage_id" && !next) {
      return NextResponse.json({ error: "Stage is required." }, { status: 400 });
    }
    if (next && !isOptionInSet(optionById, next, setKey)) {
      return NextResponse.json(
        { error: `Invalid ${ENROLLMENT_OPTION_LABELS[setKey]} option.` },
        { status: 400 }
      );
    }
    if (next !== current[field]) {
      patch[field] = next;
      changedFields.push(field);
    }
  }

  const carrierInput = readCarrierIdsInput(body);
  if (carrierInput === null) {
    return NextResponse.json({ error: "Invalid Carrier option." }, { status: 400 });
  }
  if (carrierInput !== undefined) {
    const currentCarrierIds = enrollmentCarrierIds(current);
    // Hãng hồ sơ ĐANG có thì giữ được kể cả khi đã bị archive: tick thêm một
    // hãng khác gửi lên cả danh sách, và từ chối cả lượt chỉ vì hãng cũ đã
    // archive là khoá cứng Carrier của mọi hồ sơ từng dùng nó.
    const invalid = carrierInput.find(
      (carrierId) =>
        !isOptionInSet(optionById, carrierId, "carrier") &&
        !currentCarrierIds.includes(carrierId)
    );
    if (invalid) {
      return NextResponse.json(
        { error: `Invalid ${ENROLLMENT_OPTION_LABELS.carrier} option.` },
        { status: 400 }
      );
    }
    if (!sameCarrierIds(carrierInput, currentCarrierIds)) {
      patch.carrier_ids = carrierInput;
      // Giữ tên trường cũ trong nhật ký hoạt động: nó nói "Carrier đã đổi".
      changedFields.push("carrier_id");
    }
  }

  const fromStage = current.stage_id ? optionById.get(current.stage_id) ?? null : null;
  const nextStageId =
    typeof patch.stage_id === "string" ? patch.stage_id : current.stage_id;
  const toStage = nextStageId ? optionById.get(nextStageId) ?? null : null;
  const stageChanged = "stage_id" in patch;
  const reopening =
    stageChanged && Boolean(fromStage?.is_terminal) && !Boolean(toStage?.is_terminal);
  const reopenReason = cleanText(body.reopen_reason);
  if (reopening && !reopenReason) {
    return NextResponse.json(
      { error: "Reopen reason is required when leaving a terminal stage." },
      { status: 400 }
    );
  }

  const nowIso = new Date().toISOString();
  if (stageChanged) {
    if (toStage?.is_terminal) {
      patch.closed_at = nowIso;
    } else {
      patch.closed_at = null;
    }

    if (toStage?.triggers_qc || !toStage?.is_terminal) {
      patch.qc_checked_by_email = null;
      patch.qc_checked_at = null;
      patch.qc_stale_notified_at = null;
    }
  }

  const qcChecked =
    typeof body.qc_checked === "boolean" ? body.qc_checked : null;
  if (qcChecked !== null) {
    if (qcChecked && !toStage?.triggers_qc) {
      return NextResponse.json(
        { error: "QC can only be checked on a stage that requires QC." },
        { status: 400 }
      );
    }
    patch.qc_checked_by_email = qcChecked ? actorResult.actor.email : null;
    patch.qc_checked_at = qcChecked ? nowIso : null;
    patch.qc_stale_notified_at = null;
    changedFields.push(qcChecked ? "qc_checked" : "qc_cleared");
  }

  const customValuesPresent = "custom_values" in body;
  let submittedCustomValues: CustomValueRecord = {};
  if (customValuesPresent) {
    if (!isCustomValueRecord(body.custom_values)) {
      return NextResponse.json({ error: "Invalid custom values." }, { status: 400 });
    }
    submittedCustomValues = body.custom_values;
    patch.custom_values = {
      ...(isPlainRecord(current.custom_values) ? current.custom_values : {}),
      ...submittedCustomValues,
    };
    changedFields.push("custom_values");
  }

  const touchesStage = "stage_id" in patch;
  const touchesAgent = "agent_email" in patch;
  const touchesContent = Object.keys(patch).some((key) =>
    CONTENT_FIELDS.has(key)
  );
  const touchesPeople =
    "caller_email" in patch || "responsible_enroll_email" in patch;
  const touchesQc = qcChecked !== null;
  const derivedKeys = new Set([
    "stage_id",
    "agent_email",
    "caller_email",
    "responsible_enroll_email",
    "closed_at",
    "qc_checked_by_email",
    "qc_checked_at",
    "qc_stale_notified_at",
    "due_soon_notified_at",
    "overdue_notified_at",
    "overdue_reminded_at",
    "updated_at",
    "updated_by_email",
  ]);
  // Due Date có quyền riêng (canEditDueDate) rộng hơn phần còn lại của trường
  // sửa được: nếu để lẫn vào touchesOtherFields thì một patch chỉ đổi hạn của
  // CS thường vẫn bị chặn bằng "You cannot edit this record."
  const touchesDueDate = "due_date" in patch;
  const touchesOtherFields = Object.keys(patch).some(
    (key) =>
      !derivedKeys.has(key) && !CONTENT_FIELDS.has(key) && key !== "due_date"
  );

  if (touchesAgent && !capabilities.canTransferAgent) {
    return NextResponse.json(
      { error: "You cannot move this record to another agent." },
      { status: 403 }
    );
  }
  if (touchesContent && !capabilities.canEditContent) {
    return NextResponse.json(
      { error: "You cannot edit this record's main information." },
      { status: 403 }
    );
  }
  if (touchesOtherFields && !capabilities.canEditFields) {
    return NextResponse.json(
      { error: "You cannot edit this record." },
      { status: 403 }
    );
  }
  if (touchesDueDate && !capabilities.canEditDueDate) {
    return NextResponse.json(
      { error: "You cannot change this record's due date." },
      { status: 403 }
    );
  }
  if (touchesPeople && !capabilities.canAssignPeople) {
    return NextResponse.json(
      { error: "You cannot change who owns this record." },
      { status: 403 }
    );
  }
  if (touchesQc && !capabilities.canReviewQC) {
    return NextResponse.json(
      { error: "You cannot QC check this record." },
      { status: 403 }
    );
  }
  if (
    touchesStage &&
    !(reopening ? capabilities.canReopen : capabilities.canChangeStage)
  ) {
    return NextResponse.json(
      { error: "You cannot change this record's stage." },
      { status: 403 }
    );
  }

  const systemKeyByPatchField: Record<string, string> = {
    client_name: "client",
    description: "description",
    fub_link: "fub",
    due_date: "due",
    stage_id: "stage",
    carrier_ids: "carrier",
    platform_id: "platform",
    consent_id: "consent",
    payment_status_id: "payment",
    aca_status_id: "aca",
    pcp_2025: "pcp2025",
    pcp_2026: "pcp2026",
    agent_email: "agent",
    caller_email: "caller",
    responsible_enroll_email: "responsible",
  };
  const writeContext = await (async () => {
    try {
      return await fetchWriteValidationContext({
        scope: current.program,
        mode: "patch",
        touchedSystemKeys: Object.keys(patch)
          .map((field) => systemKeyByPatchField[field])
          .filter((key): key is string => Boolean(key)),
        touchedCustomKeys: Object.keys(submittedCustomValues),
        submittedCustomValues,
      }, supabase);
    } catch (error) {
      if (error instanceof TableConfigUnavailableError) {
        return NextResponse.json({ error: error.message, code: error.code }, { status: 503 });
      }
      throw error;
    }
  })();
  if (writeContext instanceof NextResponse) return writeContext;

  const customValueValidation = validateCustomValues(
    submittedCustomValues,
    writeContext
  );
  if (!customValueValidation.ok) {
    return NextResponse.json(
      { error: customValueIssuesMessage(customValueValidation.issues) },
      { status: 400 }
    );
  }
  if (customValuesPresent) {
    patch.custom_values = {
      ...(isPlainRecord(current.custom_values) ? current.custom_values : {}),
      ...customValueValidation.values,
    };
  }

  try {
    const invalidOwner = await validateEnrollmentOwnership({
      agent_email: patch.agent_email as string | null | undefined,
      caller_email: patch.caller_email as string | null | undefined,
      responsible_enroll_email: patch.responsible_enroll_email as string | null | undefined,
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

  // findMissingRequiredFields() keys fieldValues by table_column.key, which
  // differs from this table's own column names for most of these —
  // translate here, only including a key if `patch` actually touches the
  // matching DB field (partial: true below then only checks what this
  // specific request changes — editing an unrelated field must not be
  // blocked by some other Required field the record already has a value for).
  const requiredFieldValues: Record<string, unknown> = {};
  if ("client_name" in patch) requiredFieldValues.client = patch.client_name;
  if ("description" in patch) requiredFieldValues.description = patch.description;
  if ("fub_link" in patch) requiredFieldValues.fub = patch.fub_link;
  if ("due_date" in patch) requiredFieldValues.due = patch.due_date;
  if ("stage_id" in patch) requiredFieldValues.stage = patch.stage_id;
  if ("carrier_ids" in patch) requiredFieldValues.carrier = patch.carrier_ids;
  if ("platform_id" in patch) requiredFieldValues.platform = patch.platform_id;
  if ("consent_id" in patch) requiredFieldValues.consent = patch.consent_id;
  if ("payment_status_id" in patch) requiredFieldValues.payment = patch.payment_status_id;
  if ("aca_status_id" in patch) requiredFieldValues.aca = patch.aca_status_id;
  if ("pcp_2025" in patch) requiredFieldValues.pcp2025 = patch.pcp_2025;
  if ("pcp_2026" in patch) requiredFieldValues.pcp2026 = patch.pcp_2026;
  if ("agent_email" in patch) requiredFieldValues.agent = patch.agent_email;
  if ("caller_email" in patch) requiredFieldValues.caller = patch.caller_email;
  if ("responsible_enroll_email" in patch) requiredFieldValues.responsible = patch.responsible_enroll_email;
  const missingRequired = findMissingRequiredFieldsFromContext(writeContext, {
    fieldValues: requiredFieldValues,
    customValues: customValueValidation.values,
    partial: true,
  });
  if (missingRequired.length > 0) {
    return NextResponse.json(
      { error: missingRequiredFieldsMessage(missingRequired) },
      { status: 400 }
    );
  }

  const sanitizedPatch = sanitizeEnrollmentPatchForProgram(
    current.program,
    patch,
    current
  );

  if (Object.keys(sanitizedPatch).length === 0) {
    const canonical = await fetchEnrollmentRecordById(id);
    return NextResponse.json({
      record: canonical ?? { ...current, comment_count: 0, attachment_count: 0 },
    });
  }

  const rpcActivityRows: { type: string; meta: Record<string, unknown> | null }[] = [];
  if (stageChanged) {
    rpcActivityRows.push({ type: "stage_changed", meta: { from: fromStage?.label ?? "No stage", to: toStage?.label ?? "No stage" } });
    if (reopening) rpcActivityRows.push({ type: "reopened", meta: { reason: reopenReason, from: fromStage?.label ?? "No stage" } });
    else if (toStage?.triggers_qc) rpcActivityRows.push({ type: "qc_needed", meta: { stage: toStage.label } });
  }
  if (touchesPeople) {
    // `??` cannot be used here: null is the value that CLEARS a person, and
    // nullish coalescing substitutes the person being removed -- durably
    // logging the opposite of what the user did. Key presence is the only
    // signal separating "not in this patch" from "explicitly cleared".
    const nextCaller =
      "caller_email" in patch ? patch.caller_email : current.caller_email;
    const nextResponsible =
      "responsible_enroll_email" in patch
        ? patch.responsible_enroll_email
        : current.responsible_enroll_email;
    rpcActivityRows.push({
      type: "people_changed",
      meta: { caller: nextCaller, responsible_enroll: nextResponsible },
    });
  }
  if (qcChecked !== null) rpcActivityRows.push({ type: qcChecked ? "qc_reviewed" : "qc_review_cleared", meta: null });
  const rpcGenericChangedFields = changedFields.filter((field) => !["stage_id", "caller_email", "responsible_enroll_email", "qc_checked", "qc_cleared"].includes(field));
  if (rpcGenericChangedFields.length > 0) rpcActivityRows.push({ type: "field_changed", meta: { fields: rpcGenericChangedFields } });

  const { data: updatedData, error: updateError } = await timing.measure("write", async () =>
    supabase.rpc("patch_enrollment_atomic", {
      p_record_id: id,
      p_expected_updated_at: expectedUpdatedAt,
      p_patch: sanitizedPatch,
      p_actor_email: actorResult.actor.email,
      p_activity: rpcActivityRows,
      p_now: nowIso,
    })
  );
  const schemaResponse = enrollmentSchemaErrorResponse(updateError);
  if (schemaResponse) return schemaResponse;
  if (updateError) {
    if (updateError.message?.includes("ENROLLMENT_CONFLICT")) {
      console.warn("mutation.conflict", conflictLogFields({
        route: "enrollment.update", id, stage: "write", expected: expectedUpdatedAt,
      }));
      return NextResponse.json({ error: "Enrollment record was updated by someone else. Refresh and try again." }, { status: 409 });
    }
    if (updateError.message?.includes("ENROLLMENT_NOT_FOUND")) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ error: updateError.message }, { status: 500 });
  }
  if (!updatedData) return NextResponse.json({ error: "Could not update enrollment record." }, { status: 500 });

  const updated = { description: null, ...updatedData } as EnrollmentRecord;
  // The canonical update is committed before audit/notification fan-out. A
  // post-commit side-effect failure must not become a retryable 5xx, or the
  // client can roll back and submit the same mutation twice. Return the
  // committed row with observable warnings until transactional repair exists.
  const mutationWarnings: string[] = [];
  const notifications: EnrollmentNotificationInsertInput[] = [];

  // Assistants of the Agent and Person-column people follow the record like
  // its owners (watchers.ts). Read only when this edit notifies anyone.
  const personColumnsEdited = "custom_values" in patch;
  let watchers: EnrollmentWatcherContext | null = null;
  if (stageChanged || qcChecked === true || personColumnsEdited) {
    try {
      watchers = await loadEnrollmentWatcherContext();
    } catch (error) {
      mutationWarnings.push(
        `Enrollment watcher lookup failed: ${error instanceof Error ? error.message : "unknown error"}`
      );
    }
  }
  const watcherEmails = watchers ? enrollmentWatcherEmails(updated, watchers) : [];

  if (stageChanged) {
    let managerEmails: string[] = [];
    if (toStage && (toStage.triggers_qc || isKeyStage(updated.program, toStage))) {
      try {
        const managersFor = await fetchEnrollmentManagerAudience();
        managerEmails = managersFor(updated.agent_email);
      } catch (error) {
        mutationWarnings.push(
          `Enrollment stage recipient lookup failed: ${error instanceof Error ? error.message : "unknown error"}`
        );
      }
    }
    notifications.push(
      ...buildStageNotifications({
        program: updated.program,
        fromStage,
        toStage,
        reopening,
        recordId: id,
        actorEmail: actorResult.actor.email,
        callerEmail: updated.caller_email,
        responsibleEmail: updated.responsible_enroll_email,
        agentEmail: updated.agent_email,
        managerEmails,
        watcherEmails,
        reopenReason,
      }),
    );
  }

  if (
    changedFields.some(
      (field) =>
        field === "agent_email" ||
        field === "caller_email" ||
        field === "responsible_enroll_email",
    )
  ) {
    notifications.push(
      ...buildAssignmentNotificationRows({
        recordId: id,
        actorEmail: actorResult.actor.email,
        callerEmail: updated.caller_email,
        responsibleEmail: updated.responsible_enroll_email,
        agentEmail: updated.agent_email,
        changedFields,
      }),
    );
  }

  if (personColumnsEdited && watchers) {
    notifications.push(
      ...buildPersonColumnAssignmentRows({
        recordId: id,
        actorEmail: actorResult.actor.email,
        picks: newPersonColumnPicks(current, updated, watchers),
      }),
    );
  }

  if (qcChecked !== null) {
    if (qcChecked) {
      for (const recipient of uniqueEnrollmentNotificationRecipients(
        [...enrollmentRecordOwnerEmails(updated), ...watcherEmails],
        [actorResult.actor.email]
      )) {
        notifications.push({
          recipient_email: recipient,
          record_id: id,
          type: "qc_reviewed",
          actor_email: actorResult.actor.email,
        });
      }
    }
  }

  try {
    // Ghi dòng (và lọc người nhận theo quyền xem) trong request; realtime + push
    // chạy sau response — xem lib/after-response.ts.
    await timing.measure("notify", () =>
      insertEnrollmentNotifications(notifications, { deliverAfterResponse: true })
    );
  } catch (error) {
    mutationWarnings.push(
      error instanceof Error ? error.message : "Enrollment notification write failed."
    );
  }
  after(async () => {
    const delivered = await Promise.all([
      broadcastEnrollmentChanged(current.program, sourceId, [id]),
      broadcastEnrollmentRoom(id, sourceId),
    ]);
    if (!delivered.every(Boolean)) {
      console.error("Enrollment update broadcast failed after commit", {
        recordId: id,
      });
    }
  });

  // RPC trả về CẢ dòng (`to_jsonb(next_record)`), nên không đọc lại hồ sơ (3 truy
  // vấn) nữa. PATCH không đổi số comment hay số file: lấy từ bản đã nạp lúc
  // kiểm quyền. `updated` đã có `description` mặc định; `custom_values` mặc định
  // là đúng việc coerceEnrollmentRecord làm.
  const record: EnrollmentRecordWithStats = {
    ...updated,
    custom_values: updated.custom_values ?? {},
    comment_count: scoped.record.comment_count,
    attachment_count: scoped.record.attachment_count,
  };
  if (mutationWarnings.length > 0) {
    console.error("Enrollment update committed with side-effect warnings", {
      recordId: id,
      warnings: mutationWarnings,
    });
  }
  const response = NextResponse.json({ record, warnings: mutationWarnings });
  response.headers.set("Server-Timing", timing.headerValue());
  timing.log(200);
  return response;
}

export async function DELETE(request: Request, { params }: Ctx) {
  const sourceId = readEnrollmentMutationSourceId(request);
  const { id } = await params;
  const actorResult = await loadEnrollmentActor();
  if (!actorResult.ok) {
    return NextResponse.json(
      { error: actorResult.error },
      { status: actorResult.status }
    );
  }

  const body = (await request.json().catch(() => null)) as Body | null;
  const expectedUpdatedAt = cleanText(body?.expected_updated_at);
  if (!expectedUpdatedAt || Number.isNaN(Date.parse(expectedUpdatedAt))) {
    return NextResponse.json(
      { error: "A valid expected_updated_at is required." },
      { status: 400 },
    );
  }

  const supabase = getSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const scoped = await loadScopedEnrollmentRecord(id, actorResult.actor);
  if (!scoped.ok) {
    return NextResponse.json({ error: scoped.error }, { status: scoped.status });
  }
  const currentData = scoped.record;
  const isAgentOwner = await isAgentOwnerOrAssistant(
    currentData.agent_email,
    actorResult.actor.email
  );
  const capabilities = resolveEnrollmentCapabilities(actorResult.actor, {
    isAgentOwner,
  });
  if (!capabilities.canArchive) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data, error } = await supabase.rpc("archive_enrollment_atomic", {
    p_record_id: id,
    p_actor_email: actorResult.actor.email,
    p_expected_updated_at: expectedUpdatedAt,
    p_activity: [{ type: "archived", meta: null }],
    p_now: nowIso,
  });
  const schemaResponse = enrollmentSchemaErrorResponse(error);
  if (schemaResponse) return schemaResponse;
  if (error) {
    if (error.message?.includes("ENROLLMENT_CONFLICT")) {
      const canonical = await fetchEnrollmentRecordById(id).catch(() => null);
      return NextResponse.json(
        {
          error: "Enrollment record was updated by someone else. Refresh before archiving.",
          record: canonical,
        },
        { status: 409 },
      );
    }
    if (error.message?.includes("ENROLLMENT_NOT_FOUND")) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 });
  after(async () => {
    const delivered = await Promise.all([
      broadcastEnrollmentChanged(
        (currentData as { program: EnrollmentProgram }).program,
        sourceId,
        [id],
      ),
      broadcastEnrollmentRoom(id, sourceId),
    ]);
    if (!delivered.every(Boolean)) {
      console.error("Enrollment archive broadcast failed after commit", {
        recordId: id,
      });
    }
  });
  return NextResponse.json({ ok: true, record: data });
}

function optionEntries(): [keyof typeof OPTION_FIELDS, EnrollmentOptionSetKey][] {
  return Object.entries(OPTION_FIELDS) as [
    keyof typeof OPTION_FIELDS,
    EnrollmentOptionSetKey,
  ][];
}

function isOptionInSet(
  optionById: Map<string, EnrollmentOption>,
  optionId: string,
  setKey: EnrollmentOptionSetKey
) {
  const option = optionById.get(optionId);
  return Boolean(option && option.set_key === setKey && !option.archived_at);
}

function cleanText(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
