import { isLostStage } from "./aca-overview-enrolled";
import { carrierFamily } from "./carrier-family";
import type { AcaOverviewBreakdowns, AcaOverviewOutcomeRow, AcaOverviewRecord, AcaOverviewShareRow } from "./aca-overview-types";
import type { EnrollmentOption } from "./types";
import { formatEmailAsName } from "@/lib/tasks/people";

/** Hàng có số nhỏ hơn mốc này gộp vào "Other" để biểu đồ không dài vô tận. */
const TOP_ROWS = 12;

type Outcome = "reached" | "lost" | "inProgress";

function outcomeOf(record: AcaOverviewRecord, reached: ReadonlySet<string>, stageById: ReadonlyMap<string, EnrollmentOption>): Outcome {
  if (reached.has(record.id)) return "reached";
  const stage = record.stage_id ? stageById.get(record.stage_id) : undefined;
  return stage && (isLostStage(stage) || stage.is_terminal) ? "lost" : "inProgress";
}

function emptyOutcome(key: string, label: string, color: string | null): AcaOverviewOutcomeRow {
  return { key, label, color, total: 0, reached: 0, lost: 0, inProgress: 0, byStage: {} };
}

/** Sắp theo tổng giảm dần, giữ TOP_ROWS hàng đầu, phần còn lại gộp "Other". */
function topOutcomes(rows: AcaOverviewOutcomeRow[]): AcaOverviewOutcomeRow[] {
  // "No agent" luôn đứng cuối, không chen giữa người thật.
  const sorted = rows
    .filter((row) => row.total > 0)
    .sort((a, b) => Number(a.key === "__none") - Number(b.key === "__none") || b.total - a.total || a.label.localeCompare(b.label));
  if (sorted.length <= TOP_ROWS) return sorted;
  const other = emptyOutcome("__other", `Other (${sorted.length - (TOP_ROWS - 1)})`, null);
  for (const row of sorted.slice(TOP_ROWS - 1)) {
    other.total += row.total; other.reached += row.reached; other.lost += row.lost; other.inProgress += row.inProgress;
    for (const [stageId, count] of Object.entries(row.byStage)) other.byStage[stageId] = (other.byStage[stageId] ?? 0) + count;
    if (row.byProduct) {
      other.byProduct ??= {};
      for (const [product, count] of Object.entries(row.byProduct)) other.byProduct[product] = (other.byProduct[product] ?? 0) + count;
    }
  }
  return [...sorted.slice(0, TOP_ROWS - 1), other];
}

function shares(counts: Map<string, number>, options: ReadonlyMap<string, EnrollmentOption>): AcaOverviewShareRow[] {
  return [...counts.entries()]
    .map(([key, count]) => {
      const option = key ? options.get(key) : undefined;
      return { key: key || "__none", label: key ? option?.label ?? "Archived option" : "Not set", color: key ? option?.color ?? null : null, count };
    })
    .filter((row) => row.count > 0)
    .sort((a, b) => (a.key === "__none" ? 1 : b.key === "__none" ? -1 : b.count - a.count));
}

/**
 * Các biểu đồ chia nhóm của Overview: theo hãng, agent (kết quả từng nhóm), và
 * tỉ trọng Payment status (chỉ hồ sơ đã đến Enrolled — trước đó chưa có tiền
 * để trả) và Platform (mọi hồ sơ).
 */
export function buildBreakdowns(input: {
  records: readonly AcaOverviewRecord[];
  stages: readonly EnrollmentOption[];
  optionsById: ReadonlyMap<string, EnrollmentOption>;
  peopleNames: ReadonlyMap<string, string | null>;
  reachedRecordIds: ReadonlySet<string>;
}): AcaOverviewBreakdowns {
  const stageById = new Map(input.stages.map((stage) => [stage.id, stage]));
  const carriers = new Map<string, AcaOverviewOutcomeRow>();
  const agents = new Map<string, AcaOverviewOutcomeRow>();
  const payment = new Map<string, number>();
  const platform = new Map<string, number>();
  let withoutCarrier = 0;

  const add = (row: AcaOverviewOutcomeRow, outcome: Outcome, stageKey: string) => {
    row.total += 1; row[outcome] += 1;
    row.byStage[stageKey] = (row.byStage[stageKey] ?? 0) + 1;
  };
  for (const record of input.records) {
    if (record.archived_at) continue;
    const outcome = outcomeOf(record, input.reachedRecordIds, stageById);
    const stageKey = record.stage_id ?? "__none";

    const carrierIds = record.carrier_ids?.length ? record.carrier_ids : record.carrier_id ? [record.carrier_id] : [];
    if (carrierIds.length === 0) withoutCarrier += 1;
    const productByFamily = new Map<string, string | null>();
    for (const id of carrierIds) {
      const { family, product } = carrierFamily(input.optionsById.get(id)?.label ?? "Archived carrier");
      if (!productByFamily.has(family)) productByFamily.set(family, product);
    }
    for (const [family, product] of productByFamily) {
      const row = carriers.get(family) ?? { ...emptyOutcome(family, family, null), byProduct: {} };
      add(row, outcome, stageKey);
      if (product) row.byProduct![product] = (row.byProduct![product] ?? 0) + 1;
      carriers.set(family, row);
    }

    const agentKey = record.agent_email ?? "";
    const agentRow = agents.get(agentKey) ?? emptyOutcome(agentKey || "__none", agentKey ? input.peopleNames.get(agentKey)?.trim() || formatEmailAsName(agentKey) : "No agent", null);
    add(agentRow, outcome, stageKey);
    agents.set(agentKey, agentRow);

    if (outcome === "reached") payment.set(record.payment_status_id ?? "", (payment.get(record.payment_status_id ?? "") ?? 0) + 1);
    platform.set(record.platform_id ?? "", (platform.get(record.platform_id ?? "") ?? 0) + 1);
  }

  // Hãng chỉ có một sản phẩm (vd. chỉ "UHC" trong Medicare) thì không chia.
  for (const row of carriers.values()) {
    if (Object.keys(row.byProduct ?? {}).length < 2) row.byProduct = {};
  }
  return {
    carriers: topOutcomes([...carriers.values()]),
    withoutCarrier,
    agents: topOutcomes([...agents.values()]),
    payment: shares(payment, input.optionsById),
    platform: shares(platform, input.optionsById),
  };
}
