import { NextResponse, after } from "next/server";
import { auth } from "@/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import {
  buildTaskActor,
  canAccessBoard,
  canCreateTaskWithScope,
  resolveCreateAssignment,
} from "@/lib/tasks/access";
import {
  attachAssigneesToTasks,
  findIneligibleTaskAssigneeEmail,
} from "@/lib/tasks/assignees";
import { fetchTasksForActor, TaskListTruncatedError } from "@/lib/tasks/queries";
import { midpoint } from "@/lib/tasks/ordering";
import { TASK_PRIORITIES, TASK_STATUSES, type TaskRow } from "@/lib/tasks/types";
import {
  broadcastTasksChanged,
  readTaskMutationSourceId,
} from "@/lib/tasks/realtime";
import {
  fetchAgentAssistantEmails,
  fetchAgentsForCs,
  isAgentOwnerOrAssistant,
  fetchTaskManagerRecipients,
} from "@/lib/tasks/membership";
import { insertNotifications } from "@/lib/tasks/notifications";
import { buildCreateTaskNotificationRows } from "@/lib/tasks/create-notifications";
import { isPriorityEnabledForCategory } from "@/lib/tasks/priority-availability";
import { resolveSlaMinutes } from "@/lib/tasks/sla";
import { bumpAssignmentRotation } from "@/lib/tasks/rotation";
import { settleSideEffects, type Warning } from "@/lib/tasks/mutation-result";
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
import {
  invalidTaskCategoryResponse,
  isTaskCategoryId,
  mapTaskCategoryMutationError,
} from "@/lib/tasks/category-mutation";
import { RouteTiming } from "@/lib/server-timing";
import { safeErrorFields } from "@/lib/server-error-log";
import { jsonWithEtag } from "@/lib/http/json-etag";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Bắt đầu một lượt đọc ngay (query của Supabase chỉ chạy khi có người `then`) để
// nó đi song song với các bước kiểm phía trước. Catch rỗng gắn kèm chỉ để một
// nhánh trả lỗi sớm không bỏ lại promise bị từ chối mà không ai nghe
// (unhandledRejection); chỗ `await` về sau vẫn nhận đúng lỗi đó.
function startEarly<T>(operation: PromiseLike<T>): Promise<T> {
  const pending = new Promise<T>((resolve, reject) => operation.then(resolve, reject));
  pending.catch(() => {});
  return pending;
}

export async function GET(request: Request) {
  const timing = new RouteTiming("tasks-list");
  let stage: "auth" | "tasks" = "auth";
  const respond = (body: unknown, status = 200) => {
    const response = NextResponse.json(body, { status });
    response.headers.set("Server-Timing", timing.headerValue());
    timing.log(status);
    return response;
  };
  try {
    const session = await timing.measure("auth", async () => auth());
    const email = session?.user?.email;
    if (!email) return respond({ error: "Unauthorized" }, 401);
    const actor = buildTaskActor(session.user.permissions, email);
    if (!canAccessBoard(actor)) {
      return respond({ error: "Unauthorized" }, 401);
    }

    stage = "tasks";
    const page = await timing.measure("tasks", async () =>
      fetchTasksForActor(actor),
    );
    // Trước đây quá trần là 503 và bảng không tải được gì. Nay trả về những gì
    // nạp được kèm cờ `truncated` — thiếu một phần và NÓI RA vẫn dùng được hơn
    // là không có gì. Nhánh 503 TASK_LIST_TRUNCATED dưới đây chỉ còn phục vụ
    // đường legacy.
    // Poll mà danh sách không đổi → 304 không body (xem lib/http/json-etag).
    const response = jsonWithEtag(
      request,
      { tasks: page.tasks, truncated: page.truncated },
      "tasks-list",
    );
    response.headers.set("Server-Timing", timing.headerValue());
    timing.log(response.status);
    return response;
  } catch (error) {
    if (error instanceof TaskListTruncatedError) {
      return respond(
        {
          error: error.message,
          code: "TASK_LIST_TRUNCATED",
          total: error.total,
          loaded: error.loaded,
        },
        503,
      );
    }
    console.error("tasks.list.failed", { stage, status: 500, ...safeErrorFields(error) });
    return respond(
      { error: error instanceof Error ? error.message : "Could not load tasks." },
      500,
    );
  }
}

export async function POST(request: Request) {
  // Chỉ đo nhánh thành công: đủ để thấy thời gian nằm ở đâu, không phải bọc mọi
  // nhánh lỗi.
  const timing = new RouteTiming("tasks-create");
  const session = await timing.measure("auth", async () => auth());
  const email = session?.user?.email;
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const actor = buildTaskActor(session.user.permissions, email);
  if (!canAccessBoard(actor))
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  if (!title) return NextResponse.json({ error: "Title is required." }, { status: 400 });

  // Mỗi lượt đọc dưới đây là một chuyến đi về Supabase. Lượt nào không cần kết
  // quả của bước trước thì bắt đầu ngay; chỗ dùng vẫn `await` đúng vị trí cũ, nên
  // lỗi nào được trả trước lỗi nào không đổi.
  const checksStartedAt = performance.now();
  const supabase = getSupabaseAdmin();
  const submittedCustomValues =
    body?.custom_values === undefined
      ? {}
      : isCustomValueRecord(body.custom_values)
        ? body.custom_values
        : null;
  const writeContextPending = submittedCustomValues
    ? startEarly(
        fetchWriteValidationContext({
          scope: "cs",
          mode: "create",
          touchedSystemKeys: ["summary", "description", "fub", "priority", "category", "agent"],
          touchedCustomKeys: Object.keys(submittedCustomValues),
          submittedCustomValues,
        }, supabase)
      )
    : null;
  // Luôn nạp, không còn phụ thuộc `shouldLoadSlaRules`: bảng này nay mang cả nút
  // bật/tắt của từng tổ hợp category × priority, và việc kiểm phải chạy cho MỌI
  // task được tạo, kể cả task chưa vào In Progress.
  const rulesPending = startEarly(
    supabase
      .from("task_sla_rules")
      .select("priority,category_id,duration_minutes,is_enabled")
  );

  const priority: (typeof TASK_PRIORITIES)[number] =
    typeof body?.priority === "string" &&
    (TASK_PRIORITIES as readonly string[]).includes(body.priority)
      ? (body.priority as (typeof TASK_PRIORITIES)[number])
      : "medium";
  const agentEmail =
    typeof body?.agent_email === "string" && body.agent_email.trim() !== ""
      ? body.agent_email.trim()
      : null;
  let hasAgentScope = false;
  if (!actor.isManager && agentEmail) {
    const [ownsOrAssists, allowedAgents] = await Promise.all([
      isAgentOwnerOrAssistant(agentEmail, email),
      fetchAgentsForCs(email),
    ]);
    hasAgentScope = ownsOrAssists;
    if (!allowedAgents.includes(agentEmail) && !hasAgentScope) {
      return NextResponse.json(
        { error: "You cannot create tasks for this agent." },
        { status: 403 }
      );
    }
  }
  if (!canCreateTaskWithScope(actor, hasAgentScope)) {
    return NextResponse.json(
      { error: "Customer Service cannot create tasks." },
      { status: 403 }
    );
  }

  const requestedStatus =
    typeof body?.status === "string" &&
    (TASK_STATUSES as readonly string[]).includes(body.status)
      ? body.status
      : "backlog";
  const requestedAssignees = Array.isArray(body?.assignees)
    ? [
        ...new Set(
          body.assignees
            .map((value: unknown) => (typeof value === "string" ? value.trim() : ""))
            .filter(Boolean)
        ),
      ]
    : typeof body?.assignee_email === "string" && body.assignee_email.trim() !== ""
      ? [body.assignee_email.trim()]
      : [];
  const assignment = resolveCreateAssignment(
    actor,
    { assignee_email: requestedAssignees[0] ?? null, status: requestedStatus },
    { hasAgentScope }
  );
  if (!assignment.ok)
    return NextResponse.json({ error: assignment.error }, { status: 400 });
  const elevated = actor.isManager || hasAgentScope;
  const assignedEmails = elevated ? requestedAssignees : [email];
  // Place new card at the bottom of its column — cần status đích nên bắt đầu
  // ngay khi có `assignment`.
  const lastPositionPending = startEarly(
    supabase
      .from("tasks")
      .select("position")
      .eq("status", assignment.status)
      .is("archived_at", null)
      .order("position", { ascending: false })
      .limit(1)
      .maybeSingle()
  );
  const ineligibleAssignee = await findIneligibleTaskAssigneeEmail(assignedEmails);
  if (ineligibleAssignee) {
    return NextResponse.json(
      { error: `Assignee is not eligible: ${ineligibleAssignee}` },
      { status: 400 }
    );
  }
  const fubLink =
    typeof body?.fub_link === "string" && body.fub_link.trim() !== ""
      ? body.fub_link.trim()
      : null;
  const description =
    typeof body?.description === "string" && body.description.trim() !== ""
      ? body.description.trim()
      : null;
  const categoryId =
    typeof body?.category_id === "string" && body.category_id.trim() !== ""
      ? body.category_id.trim()
      : null;
  if (!categoryId) {
    return NextResponse.json({ error: "Category is required." }, { status: 400 });
  }
  if (!isTaskCategoryId(categoryId)) {
    return NextResponse.json(invalidTaskCategoryResponse(), { status: 400 });
  }
  if (!submittedCustomValues || !writeContextPending) {
    return NextResponse.json(
      { error: "Invalid custom values." },
      { status: 400 }
    );
  }
  let customValues: Record<string, unknown> = submittedCustomValues;
  let writeContext;
  try {
    writeContext = await writeContextPending;
  } catch (error) {
    if (error instanceof TableConfigUnavailableError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 503 });
    }
    throw error;
  }
  const customValueValidation = body?.custom_values === undefined
    ? { ok: true as const, values: {} }
    : validateCustomValues(customValues, writeContext);
  if (!customValueValidation.ok) {
    return NextResponse.json(
      { error: customValueIssuesMessage(customValueValidation.issues) },
      { status: 400 }
    );
  }
  customValues = customValueValidation.values;
  // Title/Category are validated above with field-specific messages; Agent
  // and any other configurable Required column are checked here —
  // The write context reads live table_column rows, so WHICH fields get checked
  // is 100% driven by Config, not this file. This
  // object only needs to name every CS system column that has a real
  // Create-time input at all (table_column.key on the left — not the DB
  // column name, that would only make sense by coincidence for a couple of
  // these), so a required column always has somewhere to read its value from
  // — see REQUIRED_CAPABLE_SYSTEM_KEYS.cs in src/lib/table-config/columns.ts
  // for that full list. Leaving one out here means Config would let an admin
  // mark it Required while nothing could ever satisfy it (this is exactly
  // how Priority broke Create on 2026-08-07 — see changelog.md).
  const missingRequired = findMissingRequiredFieldsFromContext(writeContext, {
    fieldValues: {
      summary: title,
      description,
      fub: fubLink,
      priority,
      category: categoryId,
      agent: agentEmail,
    },
    customValues,
  });
  if (missingRequired.length > 0) {
    return NextResponse.json(
      { error: missingRequiredFieldsMessage(missingRequired) },
      { status: 400 }
    );
  }

  const { data: last } = await lastPositionPending;
  const position = midpoint((last as { position: number } | null)?.position ?? null, null);
  const nowIso = new Date().toISOString();
  const startingTodo = assignment.status === "todo";
  const startingInProgress = assignment.status === "in_progress";
  const startingWaiting = assignment.status === "waiting";
  const startingBilling = assignment.status === "billing";
  const startingClosed = assignment.status === "done" || assignment.status === "cancel";
  const { data: rulesData, error: rulesError } = await rulesPending;
  if (rulesError) return NextResponse.json({ error: rulesError.message }, { status: 500 });

  // Chặn ở server chứ không chỉ ẩn trên giao diện: ẩn một lựa chọn không phải là
  // ràng buộc — request gửi thẳng vào API vẫn ghi được nếu đây không kiểm.
  if (!isPriorityEnabledForCategory(priority, categoryId, rulesData ?? [])) {
    return NextResponse.json(
      { error: "This priority is turned off for the selected category." },
      { status: 400 }
    );
  }
  const slaMinutes = startingInProgress
    ? resolveSlaMinutes(priority, categoryId, rulesData ?? [])
    : null;
  const clientRequestId =
    typeof body?.client_request_id === "string" && body.client_request_id.trim() !== ""
      ? body.client_request_id.trim()
      : null;
  if (clientRequestId !== null && !UUID_RE.test(clientRequestId)) {
    return NextResponse.json({ error: "Invalid request id." }, { status: 400 });
  }
  const taskPayload = {
    title,
    description,
    fub_link: fubLink,
    status: assignment.status,
    priority,
    agent_email: agentEmail,
    assignee_email: assignment.assignee_email,
    category_id: categoryId,
    custom_values: customValues,
    position,
    sla_minutes: slaMinutes,
    ...(startingTodo ? { todo_started_at: nowIso } : {}),
    ...(startingInProgress ? { in_progress_at: nowIso } : {}),
    ...(startingWaiting ? { waiting_started_at: nowIso } : {}),
    ...(startingBilling ? { billing_started_at: nowIso } : {}),
    ...(startingClosed ? { closed_at: nowIso } : {}),
  };
  timing.record("checks", performance.now() - checksStartedAt);
  const { data: created, error: createError } = await timing.measure("write", async () =>
    supabase
      .rpc("create_task_atomic", {
        p_task: taskPayload,
        p_assignees: assignedEmails,
        p_actor_email: email,
        p_client_request_id: clientRequestId,
      })
      .single()
  );
  if (createError) {
    if (createError.message.includes("TASK_ACTOR_REQUIRED")) {
      return NextResponse.json({ error: "Task actor is required." }, { status: 400 });
    }
    if (createError.message.includes("TASK_TITLE_REQUIRED")) {
      return NextResponse.json({ error: "Title is required." }, { status: 400 });
    }
    const categoryError = mapTaskCategoryMutationError(createError);
    if (categoryError) return NextResponse.json(categoryError, { status: 409 });
    return NextResponse.json({ error: createError.message }, { status: 500 });
  }
  const result = created as {
    task: TaskRow;
    was_created: boolean;
  };
  const data = result.task;
  const taskId = data.id;
  // Rotation và dòng thông báo là dữ liệu nghiệp vụ nên vẫn ghi trong request:
  // rotation quyết định ai được gán kế tiếp, còn `after()` không bền. Chỉ phần
  // phát đi (realtime, push) chạy sau response.
  const sideEffectsPending: Promise<Warning[]> = result.was_created
    ? timing.measure("side_effects", async () => settleSideEffects([
        ...(assignedEmails.length > 0
          ? [
              {
                code: "rotation_failed",
                message: "The task was saved but assignment rotation could not be updated.",
                run: () =>
                  Promise.all(
                    assignedEmails.map((assigneeEmail) =>
                      bumpAssignmentRotation(
                        supabase,
                        assigneeEmail,
                        data,
                        rulesData ?? [],
                        new Date(nowIso)
                      )
                    )
                  ),
              },
            ]
          : []),
        {
          code: "notification_failed",
          message: "The task was saved but some people may not have been notified.",
          run: async () => {
            const backlogNeedsAttention =
              assignedEmails.length === 0 &&
              assignment.status === "backlog" &&
              (priority === "urgent" || priority === "high");
            // `task_created` goes to:
            // - the task managers (task.manage through RBAC, never the legacy
            //   portal_account.role). A manager who is also an Agent only hears
            //   about their own tasks (2026-10-13, managerRecipientsForCase);
            // - the Assistants of the task's Agent (2026-10-13: wherever the
            //   Agent hears about a task, their Assistants do too).
            // A plain Agent (no task.manage) does not get `task_created`: 83 rows
            // in 14 days, 1% read.
            const [managerRecipients, assistantRecipients] = await Promise.all([
              fetchTaskManagerRecipients(agentEmail),
              fetchAgentAssistantEmails(agentEmail),
            ]);
            const createdRecipients = [...managerRecipients, ...assistantRecipients];
            // Cùng hai danh sách trên, không đọc lại: phụ tá (không gồm agent —
            // agent thôi nhận thông báo tự động) và quản lý giám sát
            // (fetchSupervisionRecipientEmails chính là fetchTaskManagerRecipients;
            // nếu lượt đó lỗi thì Promise.all trên đã ném và không dòng nào được ghi).
            const backlogAttentionRecipients = backlogNeedsAttention
              ? [...assistantRecipients, ...managerRecipients]
              : [];
            // Một người chỉ nhận MỘT dòng, loại cụ thể hơn thắng: ai đã nhận
            // backlog_attention thì không nhận thêm task_created.
            const notificationRows = buildCreateTaskNotificationRows({
              taskId,
              actorEmail: email,
              assignees: assignedEmails,
              createdRecipients,
              backlogAttentionRecipients,
              priority,
            });
            if (notificationRows.length === 0) return true;
            return insertNotifications(notificationRows, { deliverAfterResponse: true });
          },
        },
      ]))
    : Promise.resolve([]);
  // Đọc lại assignee để trả về không đụng tới rotation hay thông báo, nên chạy
  // song song với chúng thay vì đợi chúng xong.
  const reloadPending = timing
    .measure("assignees", async () =>
      attachAssigneesToTasks([data], supabase, { currentEmail: email })
    )
    .then(
      ([reloaded]) => reloaded,
      (error: unknown) => {
        console.warn("Task create reconciliation failed", error);
        return null;
      }
    );
  const [warnings, reloaded] = await Promise.all([sideEffectsPending, reloadPending]);
  if (result.was_created) {
    // Đọc header trước after(): xem api/tasks/[id]/comments/route.ts.
    const sourceId = readTaskMutationSourceId(request);
    after(async () => {
      if (!(await broadcastTasksChanged(sourceId))) {
        console.error("task.create.delivery_failed", { taskId, stage: "broadcast" });
      }
    });
  }

  const task = reloaded ?? data;
  if (!reloaded) {
    warnings.push({
      code: "task_reload_failed",
      message: "The task was saved but its assignee display needs a refresh.",
    });
  }
  const status = result.was_created ? 201 : 200;
  const response = NextResponse.json({ task, warnings }, { status });
  response.headers.set("Server-Timing", timing.headerValue());
  timing.log(status);
  return response;
}
