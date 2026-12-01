// Bảng Stage details của Overview: mỗi stage một dòng, đếm mọi deal (khớp biểu
// đồ Pipeline), kèm số khách (Household number), deal chưa có người phụ trách,
// thời gian chờ và cảnh báo. Dòng cuối là tổng.
import type { AcaOverviewStageRow } from "@/lib/enrollment/aca-overview-types";

const formatInt = (value: number) => value.toLocaleString("en-US");
const formatDays = (value: number | null) => (value == null ? "—" : `${Number.isInteger(value) ? value : value.toFixed(1)}d`);

const TH = "px-2 py-3 text-right";
const TD = "whitespace-nowrap px-2 py-2.5 text-right tabular-nums";

/** Số 0 cho mờ để mắt dừng ở ô có việc. */
function Count({ value, strong = false, alert = false }: { value: number | null; strong?: boolean; alert?: boolean }) {
  if (value == null) return <span className="text-[#c1c7d0]">—</span>;
  if (value === 0) return <span className="text-[#c1c7d0]">0</span>;
  return <span className={`${strong ? "font-bold text-[#172b4d]" : ""} ${alert ? "font-semibold text-[#c9372c]" : ""}`}>{formatInt(value)}</span>;
}

function Customers({ value, missing }: { value: number | null; missing: number | null }) {
  return (
    <span title={missing ? `${missing} deals have an empty Household number (counted as 0)` : undefined}>
      <Count value={value} strong />
      {missing ? <span className="ml-1 text-[11px] font-semibold text-[#b54708]">· {formatInt(missing)} empty</span> : null}
    </span>
  );
}

export function AcaStageDetailsTable({ rows, thresholdDays }: { rows: AcaOverviewStageRow[]; thresholdDays: number }) {
  const showCustomers = rows.some((row) => row.customers != null);
  const sum = (pick: (row: AcaOverviewStageRow) => number | null) => rows.reduce((total, row) => total + (pick(row) ?? 0), 0);
  const openDeals = sum((row) => (row.isTerminal ? 0 : row.inStage));
  const columns: { label: string; title: string; width: string }[] = [
    { label: "Deals", title: "Every enrollment (deal) currently in this stage, with or without an owner", width: "w-[7%]" },
    ...(showCustomers ? [{ label: "Customers", title: "Sum of Household number — people covered. Empty Household number counts as 0", width: "w-[15%]" }] : []),
    { label: "% of open", title: "Share of all open deals (final stages excluded)", width: "w-[8%]" },
    { label: "No owner", title: "Open deals with no enrollment owner yet", width: "w-[8%]" },
    { label: "Median wait", title: "Median time deals have been in this stage", width: "w-[8%]" },
    { label: "Longest wait", title: "Longest time a deal has been in this stage", width: "w-[8%]" },
    { label: `Waiting ≥ ${thresholdDays}d`, title: `Deals in this stage for ${thresholdDays} days or more`, width: "w-[9%]" },
    { label: `No activity ≥ ${thresholdDays}d`, title: `Deals with no work activity for ${thresholdDays} days or more`, width: "w-[11%]" },
  ];
  return (
    <div className="max-h-[440px] overflow-auto">
      <table className="w-full min-w-[900px] table-fixed text-sm">
        <thead className="sticky top-0 z-10 whitespace-nowrap bg-[#fafbfc] text-left text-[11px] font-bold uppercase tracking-wide text-[#6b778c]">
          <tr className="divide-x divide-[#e6eaf0]">
            <th className="px-3 py-3">Stage</th>
            {columns.map((column) => (
              <th key={column.label} title={column.title} className={`${column.width} ${TH}`}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const estimated = (row.estimatedCount ?? 0) > 0;
            const waitTitle = estimated ? `${row.estimatedCount} of these deals predate stage-time tracking; their wait is estimated.` : undefined;
            const waitClass = estimated ? "italic text-[#8993a4]" : "";
            return (
              <tr key={row.stageId ?? row.stageLabel} className={`divide-x divide-[#e6eaf0] border-t border-[#ebecf0] ${row.isTerminal ? "bg-[#fafbfc] text-[#6b778c]" : ""}`}>
                <td className="truncate px-3 py-2.5 font-semibold text-[#42526e]" title={row.stageLabel}>
                  <span className="mr-2 inline-block h-2.5 w-2.5 rounded-sm align-middle" style={{ backgroundColor: row.stageColor ?? "#c1c7d0" }} />
                  {row.stageLabel}
                  {row.isTerminal ? <span className="ml-2 text-[10px] font-bold uppercase tracking-wide text-[#97a0af]">Final</span> : null}
                </td>
                <td className={TD}><Count value={row.inStage} strong /></td>
                {showCustomers ? <td className={TD}><Customers value={row.customers} missing={row.customersMissing} /></td> : null}
                <td className={TD}>{row.sharePercent == null ? <span className="text-[#c1c7d0]">—</span> : `${row.sharePercent.toFixed(1)}%`}</td>
                <td className={TD}><Count value={row.noOwnerCount} alert /></td>
                <td title={waitTitle} className={`${TD} ${waitClass}`}>{formatDays(row.medianWaitDays)}</td>
                <td title={waitTitle} className={`${TD} ${waitClass}`}>{formatDays(row.longestWaitDays)}</td>
                <td className={TD}><Count value={row.stuckCount} alert /></td>
                <td className={TD}><Count value={row.silentCount} /></td>
              </tr>
            );
          })}
        </tbody>
        <tfoot className="sticky bottom-0 bg-[#f4f5f7] text-[#172b4d]">
          <tr className="divide-x divide-[#e6eaf0] border-t-2 border-[#dfe1e6] font-bold">
            <td className="px-3 py-2.5">Total</td>
            <td className={TD}>{formatInt(sum((row) => row.inStage))}</td>
            {showCustomers ? (
              <td className={TD}>
                <Customers value={sum((row) => row.customers)} missing={sum((row) => row.customersMissing)} />
              </td>
            ) : null}
            <td className={`${TD} font-normal text-[#6b778c]`} title="Open deals">{formatInt(openDeals)} open</td>
            <td className={TD}>{formatInt(sum((row) => row.noOwnerCount))}</td>
            <td className={TD} />
            <td className={TD} />
            <td className={TD}>{formatInt(sum((row) => row.stuckCount))}</td>
            <td className={TD}>{formatInt(sum((row) => row.silentCount))}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
