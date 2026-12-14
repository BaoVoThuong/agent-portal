import { after, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import {
  loadEnrollmentActor,
  normalizeEnrollmentActorEmail,
  resolveEnrollmentCapabilities,
} from "@/lib/enrollment/access";
import {
  buildEnrollmentStoragePath,
  removeTaskFile,
  signTaskFile,
  uploadTaskFile,
} from "@/lib/enrollment/storage";
import {
  attachmentTooLargeMessage,
  TASK_ATTACHMENT_MAX_BYTES,
  validateAttachmentFile,
} from "@/lib/tasks/attachments";
import { createTaskUploadTicket } from "@/lib/tasks/storage";
import {
  directUploadTicketBody,
  isDirectUploadRequest,
  readDirectUploadRequest,
  verifyDirectUpload,
  type DirectUploadRequest,
} from "@/lib/tasks/direct-upload";
import {
  enrollmentRecordOwnerEmails,
  insertEnrollmentNotifications,
  uniqueEnrollmentNotificationRecipients,
} from "@/lib/enrollment/notifications";
import { attachmentTouchesRecord } from "@/lib/enrollment/attachment-touch";
import { enrollmentWatcherEmails, loadEnrollmentWatcherContext } from "@/lib/enrollment/watchers";
import {
  broadcastEnrollmentChanged,
  broadcastEnrollmentRoom,
  readEnrollmentMutationSourceId,
} from "@/lib/enrollment/realtime";
import type { EnrollmentRecord } from "@/lib/enrollment/types";
import { loadScopedEnrollmentRecord } from "@/lib/enrollment/scope";
import { isAgentOwnerOrAssistant } from "@/lib/tasks/membership";
import { signAttachmentsSafely } from "@/lib/tasks/detail";
import {
  completeUploadIntent,
  failUploadIntent,
  requireUploadIntent,
  reserveUploadIntent,
  savedAttachmentMatchesIntent,
  UploadIntentConflictError,
  type UploadIntent,
} from "@/lib/tasks/upload-intents";
import { recoverSavedAttachments } from "@/lib/tasks/upload-recovery";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(_request: Request, { params }: Ctx) {
  const { id } = await params;
  const context = await loadRecordContext(id);
  if ("error" in context) {
    return NextResponse.json({ error: context.error }, { status: context.status });
  }
  await recoverSavedAttachments("enrollment", id);

  const { data, error } = await context.supabase
    .from("enrollment_attachments")
    .select("id,file_name,mime_type,size_bytes,storage_path,created_at")
    .eq("record_id", id)
    .is("comment_id", null)
    .order("created_at", { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const rows = (data ?? []) as {
    id: string;
    file_name: string;
    mime_type: string | null;
    size_bytes: number | null;
    storage_path: string;
    created_at: string;
  }[];
  const signed = await signAttachmentsSafely(rows);
  const attachments = rows.map((row, index) => ({
    ...signed[index],
    created_at: row.created_at,
  }));

  return NextResponse.json({ attachments });
}

export async function POST(request: Request, { params }: Ctx) {
  const sourceId = readEnrollmentMutationSourceId(request);
  const { id } = await params;
  const context = await loadRecordContext(id);
  if ("error" in context) {
    return NextResponse.json({ error: context.error }, { status: context.status });
  }

  // JSON = direct-to-Storage upload (prepare / finalize); multipart = the old
  // path, kept for tabs opened before 2026-10-21 (still capped by Vercel).
  let direct: DirectUploadRequest | null = null;
  let file: File | null = null;
  let commentId: string | null;
  let clientRequestId: string | null;
  if (isDirectUploadRequest(request)) {
    const parsed = await readDirectUploadRequest(request);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    direct = parsed.upload;
    commentId = direct.commentId;
    clientRequestId = direct.clientRequestId;
  } else {
    const form = await request.formData().catch(() => null);
    const formFile = form?.get("file");
    if (!(formFile instanceof File)) {
      return NextResponse.json({ error: "No file provided." }, { status: 400 });
    }
    if (formFile.size > TASK_ATTACHMENT_MAX_BYTES) {
      return NextResponse.json(
        { error: attachmentTooLargeMessage() },
        { status: 400 }
      );
    }
    file = formFile;
    const rawCommentId = form?.get("comment_id");
    commentId =
      typeof rawCommentId === "string" && rawCommentId.trim() !== ""
        ? rawCommentId.trim()
        : null;
    const rawClientRequestId = form?.get("client_request_id");
    clientRequestId =
      typeof rawClientRequestId === "string" && rawClientRequestId.trim() !== ""
        ? rawClientRequestId.trim()
        : null;
    if (clientRequestId !== null && !UUID_RE.test(clientRequestId)) {
      return NextResponse.json({ error: "Invalid request id." }, { status: 400 });
    }
  }
  const fileName = direct ? direct.fileName : file!.name;

  if (commentId) {
    const { data: comment } = await context.supabase
      .from("enrollment_comments")
      .select("id,record_id,author_email")
      .eq("id", commentId)
      .maybeSingle();
    const commentRow = comment as
      | { record_id: string; author_email: string }
      | null;
    if (
      !commentRow ||
      commentRow.record_id !== id ||
      commentRow.author_email !== context.actor.email
    ) {
      return NextResponse.json({ error: "Invalid comment." }, { status: 400 });
    }
  } else {
    const isAgentOwner = await isAgentOwnerOrAssistant(
      context.record.agent_email,
      context.actor.email
    );
    const actorEmail = normalizeEnrollmentActorEmail(context.actor.email);
    const capabilities = resolveEnrollmentCapabilities(context.actor, {
      isAgentOwner,
      isCaller:
        normalizeEnrollmentActorEmail(context.record.caller_email) === actorEmail,
      isResponsible:
        normalizeEnrollmentActorEmail(context.record.responsible_enroll_email) ===
        actorEmail,
      isCreator:
        normalizeEnrollmentActorEmail(context.record.created_by_email) === actorEmail,
    });
    if (!capabilities.canEditFields) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
  }

  const intent: UploadIntent | null = direct ? {
    kind: "enrollment",
    record_id: id,
    uploaded_by: context.actor.email,
    client_request_id: direct.clientRequestId,
    comment_id: commentId,
    file_name: fileName,
    size_bytes: direct.size,
    storage_path: buildEnrollmentStoragePath(id, fileName, direct.clientRequestId),
    silent: false,
  } : null;
  if (intent && direct?.action !== "prepare") {
    try {
      await requireUploadIntent(intent);
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Unknown upload." }, { status: error instanceof UploadIntentConflictError ? 409 : 500 });
    }
  }
  if (intent && direct?.action === "fail") {
    try {
      await failUploadIntent(intent, "Storage rejected this upload. Attach the file again.");
      return NextResponse.json({ ok: true });
    } catch {
      return NextResponse.json({ error: "Could not record the upload failure." }, { status: 500 });
    }
  }

  let dataBuffer: ArrayBuffer | null = null;
  let legacyContentType: string | null = null;
  if (file) {
    dataBuffer = await file.arrayBuffer();
    const validation = validateAttachmentFile(file.name, dataBuffer);
    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }
    legacyContentType = validation.contentType;
  }

  if (clientRequestId) {
    const { data: existing, error: existingError } = await context.supabase
      .from("enrollment_attachments")
      .select("id,file_name,mime_type,size_bytes,storage_path,created_at")
      .eq("record_id", id)
      .eq("uploaded_by", context.actor.email)
      .eq("client_request_id", clientRequestId)
      .maybeSingle();
    if (existingError) {
      return NextResponse.json({ error: existingError.message }, { status: 500 });
    }
    if (existing) {
      if (intent) {
        if (direct?.action === "prepare") {
          try {
            await requireUploadIntent(intent);
          } catch (reason) {
            return NextResponse.json({ error: reason instanceof Error ? reason.message : "Unknown upload." }, { status: reason instanceof UploadIntentConflictError ? 409 : 500 });
          }
        }
        if (!savedAttachmentMatchesIntent(existing as { storage_path: string; file_name: string; size_bytes: number | null }, intent)) {
          return NextResponse.json({ error: "This upload request belongs to another file." }, { status: 409 });
        }
        await completeUploadIntent(intent).catch((reason) =>
          console.warn("[enrollment attachment] could not mark replayed upload intent complete", reason),
        );
      }
      try {
        return NextResponse.json({
          attachment: {
            ...(existing as object),
            url: await signTaskFile((existing as { storage_path: string }).storage_path),
          },
          record: null,
          warnings: [],
        });
      } catch (signError) {
        return NextResponse.json(
          {
            error:
              signError instanceof Error
                ? signError.message
                : "Could not sign attachment.",
          },
          { status: 500 },
        );
      }
    }
  }

  if (direct?.action === "prepare") {
    let reserved = false;
    try {
      await reserveUploadIntent(intent!);
      reserved = true;
      const ticket = await createTaskUploadTicket(
        buildEnrollmentStoragePath(id, fileName, direct.clientRequestId),
      );
      return NextResponse.json(directUploadTicketBody(ticket, fileName));
    } catch (error) {
      if (reserved) {
        await failUploadIntent(intent!, "Could not prepare the upload. Attach the file again.")
          .catch(() => undefined);
      }
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Could not prepare the upload." },
        { status: error instanceof UploadIntentConflictError ? 409 : 500 },
      );
    }
  }

  let storagePath: string;
  let contentType: string;
  let sizeBytes: number;
  let signedUrl: string;
  if (direct) {
    storagePath = buildEnrollmentStoragePath(id, fileName, direct.clientRequestId);
    const verified = await verifyDirectUpload(storagePath, fileName, direct.size);
    if (!verified.ok) {
      if (intent && verified.status === 400 && verified.error !== "The upload did not finish. Please try again.") {
        await failUploadIntent(intent, verified.error).catch(() => undefined);
      }
      return NextResponse.json({ error: verified.error }, { status: verified.status });
    }
    contentType = verified.contentType;
    sizeBytes = verified.size;
    try {
      signedUrl = await signTaskFile(storagePath);
    } catch {
      // Keep the object: a retry finalizes it without uploading again.
      return NextResponse.json(
        { error: "Could not prepare the attachment link. Please try again." },
        { status: 500 },
      );
    }
  } else {
    storagePath = buildEnrollmentStoragePath(id, fileName);
    contentType = legacyContentType!;
    sizeBytes = file!.size;
    try {
      await uploadTaskFile(storagePath, dataBuffer!, contentType);
      // Sign before creating metadata so a signing failure cannot leave a DB row
      // that makes the next upload appear to have failed and invites duplicates.
      signedUrl = await signTaskFile(storagePath);
    } catch (error) {
      try {
        await removeTaskFile(storagePath);
      } catch (cleanupError) {
        console.error("Enrollment attachment cleanup failed after upload error", {
          recordId: id,
          storagePath,
          error: cleanupError,
        });
      }
      return NextResponse.json(
        {
          error:
            error instanceof Error ? error.message : "Could not upload attachment.",
        },
        { status: 500 }
      );
    }
  }

  const { data, error } = await context.supabase
    .from("enrollment_attachments")
    .insert({
      record_id: id,
      comment_id: commentId,
      storage_path: storagePath,
      file_name: fileName,
      mime_type: contentType,
      size_bytes: sizeBytes,
      uploaded_by: context.actor.email,
      client_request_id: clientRequestId,
    })
    .select("id,file_name,mime_type,size_bytes,created_at")
    .single();
  if (error) {
    // Two retries can pass the preflight lookup at the same time. The unique
    // request key makes one metadata insert win; replay the winner instead of
    // returning a misleading 500 for the losing request.
    if (
      clientRequestId &&
      (error.code === "23505" || error.message.includes("enrollment_attachments_request_key"))
    ) {
      const { data: existing, error: existingError } = await context.supabase
        .from("enrollment_attachments")
        .select("id,file_name,mime_type,size_bytes,storage_path,created_at")
        .eq("record_id", id)
        .eq("uploaded_by", context.actor.email)
        .eq("client_request_id", clientRequestId)
        .maybeSingle();
      // A direct upload's path comes from the request id, so the winner points
      // at this very object; only a legacy retry left a second copy behind.
      if (!direct) {
        await removeTaskFile(storagePath).catch((cleanupError) => {
          console.error("Enrollment duplicate attachment cleanup failed", cleanupError);
        });
      }
      if (!existingError && existing) {
        if (intent && !savedAttachmentMatchesIntent(existing as { storage_path: string; file_name: string; size_bytes: number | null }, intent)) {
          return NextResponse.json({ error: "This upload request belongs to another file." }, { status: 409 });
        }
        if (intent) {
          await completeUploadIntent(intent).catch((reason) =>
            console.warn("[enrollment attachment] could not mark raced upload intent complete", reason),
          );
        }
        try {
          return NextResponse.json({
            attachment: {
              ...(existing as object),
              url: await signTaskFile((existing as { storage_path: string }).storage_path),
            },
            record: null,
            warnings: [],
          });
        } catch (signError) {
          return NextResponse.json(
            {
              error:
                signError instanceof Error
                  ? signError.message
                  : "Could not sign attachment.",
            },
            { status: 500 },
          );
        }
      }
      if (existingError) {
        return NextResponse.json({ error: existingError.message }, { status: 500 });
      }
    }
    // The insert may have committed even if its response failed. A direct
    // upload has a stable path, so leave it for a later idempotent retry.
    if (!direct) {
      try {
        await removeTaskFile(storagePath);
      } catch (cleanupError) {
        console.error("Enrollment attachment cleanup failed after metadata error", {
          recordId: id,
          storagePath,
          error: cleanupError,
        });
      }
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (intent) {
    await completeUploadIntent(intent).catch((reason) =>
      console.warn("[enrollment attachment] could not mark upload intent complete", reason),
    );
  }

  const warnings: string[] = [];
  if (attachmentTouchesRecord(commentId)) {
    const { error: touchError } = await context.supabase.rpc("enrollment_touch_activity", {
      p_record_id: id,
      p_actor_email: context.actor.email,
      p_now: new Date().toISOString(),
    });
    if (touchError) warnings.push(`Attachment activity touch failed: ${touchError.message}`);
  }

  after(async () => {
    const sideEffectWarnings = [...warnings];
    if (!commentId) {
      const { error: activityError } = await context.supabase.from("enrollment_activity").insert({
        record_id: id,
        actor_email: context.actor.email,
        type: "attachment_added",
        meta: { file_name: fileName },
      });
      if (activityError) sideEffectWarnings.push(`Attachment activity failed: ${activityError.message}`);
      // Assistants of the Agent and Person-column people follow the record
      // like its owners (watchers.ts); a failed read only drops them.
      const watchers = await loadEnrollmentWatcherContext().catch(() => null);
      const recipients = uniqueEnrollmentNotificationRecipients(
        [
          ...enrollmentRecordOwnerEmails(context.record),
          ...(watchers ? enrollmentWatcherEmails(context.record, watchers) : []),
        ],
        [context.actor.email],
      );
      try {
        await insertEnrollmentNotifications(
          recipients.map((recipient) => ({
            recipient_email: recipient,
            record_id: id,
            type: "attachment_added",
            actor_email: context.actor.email,
            detail: fileName,
          })),
        );
      } catch (notificationError) {
        sideEffectWarnings.push(
          `Attachment notification failed: ${notificationError instanceof Error ? notificationError.message : "unknown error"}`,
        );
      }
    }
    const delivered = await Promise.all([
      broadcastEnrollmentChanged(context.record.program, sourceId, [id]),
      broadcastEnrollmentRoom(id, sourceId),
    ]);
    if (!delivered.every(Boolean)) sideEffectWarnings.push("Attachment broadcast failed.");
    if (sideEffectWarnings.length > 0) {
      console.error("Enrollment attachment committed with side-effect warnings", {
        recordId: id,
        warnings: sideEffectWarnings,
      });
    }
  });
  return NextResponse.json({
    attachment: {
      ...(data as object),
      url: signedUrl,
    },
    // The metadata row is already durable. The parent record is reconciled by
    // the room broadcast/cache reload, so do not block this upload on another
    // full record query.
    record: null,
    warnings,
  });
}

async function loadRecordContext(id: string) {
  const actorResult = await loadEnrollmentActor();
  if (!actorResult.ok) {
    return { error: actorResult.error, status: actorResult.status } as const;
  }

  const scoped = await loadScopedEnrollmentRecord(id, actorResult.actor);
  if (!scoped.ok) {
    return { error: scoped.error, status: scoped.status } as const;
  }
  const supabase = getSupabaseAdmin();

  return {
    actor: actorResult.actor,
    supabase,
    record: scoped.record as EnrollmentRecord,
  };
}
