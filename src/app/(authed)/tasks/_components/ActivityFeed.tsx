"use client";

import { type ReactNode } from "react";
import type { ActivityRow } from "@/lib/tasks/detail";
import { describeActivity } from "@/lib/tasks/activity-events";
import { ACTIVITY_LABELS } from "./activity-labels";
import { UNKNOWN_PERSON_LABEL } from "@/lib/people/display-names";

// Tên cột Enrollment trong meta.fields của field_changed → nhãn như trên bảng.
const FIELD_LABELS: Record<string, string> = {
  client_name: "Client Name",
  description: "Description",
  fub_link: "FUB link",
  pcp_2025: "PCP 2025",
  pcp_2026: "PCP 2026",
  agent_email: "Agent",
  due_date: "Due Date",
  platform_id: "Platform",
  consent_id: "Consent",
  payment_status_id: "Payment status",
  aca_status_id: "ACA status",
  carrier_id: "Carrier",
  custom_values: "custom fields",
};

function describe(a: ActivityRow, personLabel: (email: string) => string): ReactNode {
  const assignment = describeActivity(a);
  const rawTo = assignment
    ? assignment.subject ?? "—"
    : a.meta && "to" in a.meta
      ? String((a.meta as { to: unknown }).to ?? "—")
      : "";
  const to = formatActivityValue(a.type, rawTo, personLabel);

  switch (a.type) {
    case "created": return ACTIVITY_LABELS.created;
    case "status_changed": return <>moved to {to}</>;
    case "reopened": return <>reopened ({to})</>;
    case "assigned":
      return assignment?.kind === "unassigned"
        ? <>removed {to} from the task</>
        : <>assigned to {to}</>;
    case "unassigned": return <>removed {to} from the task</>;
    case "priority_changed": return <>set priority {to}</>;
    case "agent_changed": return <>changed agent to {to}</>;
    case "stage_changed": {
      // Enrollment ghi meta { from, to } = nhãn stage lúc đổi.
      const from = a.meta && "from" in a.meta ? String((a.meta as { from: unknown }).from ?? "") : "";
      const stage = (label: string) => (
        <strong className="font-semibold text-[#172b4d]">{label}</strong>
      );
      if (!rawTo) return "changed stage";
      return from
        ? <>changed stage from {stage(from)} to {stage(rawTo)}</>
        : <>changed stage to {stage(rawTo)}</>;
    }
    case "people_changed": {
      // Enrollment ghi meta { caller, responsible_enroll } = email SAU khi đổi
      // (cả hai luôn có mặt, không biết ô nào vừa đổi).
      const meta = (a.meta ?? {}) as { caller?: unknown; responsible_enroll?: unknown };
      const person = (email: unknown) => (
        <strong className="font-semibold text-[#172b4d]">
          {typeof email === "string" && email ? personLabel(email) : "none"}
        </strong>
      );
      return (
        <>
          set Caller to {person(meta.caller)}, Responsible Enroll to{" "}
          {person(meta.responsible_enroll)}
        </>
      );
    }
    case "field_changed": {
      // Enrollment chỉ ghi tên cột ({ fields: [...] }), không ghi giá trị.
      const fields = a.meta && Array.isArray((a.meta as { fields?: unknown }).fields)
        ? ((a.meta as { fields: unknown[] }).fields).map(String)
        : [];
      if (fields.length === 0) return "edited the record";
      return (
        <>
          changed{" "}
          <strong className="font-semibold text-[#172b4d]">
            {fields.map((f) => FIELD_LABELS[f] ?? f.replaceAll("_", " ")).join(", ")}
          </strong>
        </>
      );
    }
    default:
      return a.type in ACTIVITY_LABELS
        ? ACTIVITY_LABELS[a.type as keyof typeof ACTIVITY_LABELS]
        : a.type;
  }
}

export function ActivityFeed({
  activity,
  personLabelByEmail,
}: {
  activity: ActivityRow[];
  personLabelByEmail?: Map<string, string>;
}) {
  const personLabel = (email: string, canonicalName?: string | null) =>
    canonicalName?.trim() || personLabelByEmail?.get(email) || UNKNOWN_PERSON_LABEL;

  if (activity.length === 0)
    return <p className="text-xs text-[#6b778c]">No activity yet.</p>;

  return (
    <ul className="space-y-2">
      {activity.map((a) => (
        <li key={a.id} className="text-xs leading-5 text-[#6b778c]">
          <strong className="font-semibold text-[#172b4d]">
            {personLabel(a.actor_email, a.actor_name)}
          </strong>{" "}
          {describe(a, personLabel)}
          <span className="ml-1 whitespace-nowrap text-[#97a0af]">
            {new Date(a.created_at).toLocaleString()}
          </span>
        </li>
      ))}
    </ul>
  );
}

function formatActivityValue(
  type: string,
  value: string,
  personLabel: (email: string) => string
) {
  if (!value || value === "—") return "—";
  if (type === "agent_changed" || type === "assigned" || type === "unassigned") {
    return (
      <strong className="font-semibold text-[#172b4d]">
        {personLabel(value)}
      </strong>
    );
  }
  return value.replaceAll("_", " ");
}
