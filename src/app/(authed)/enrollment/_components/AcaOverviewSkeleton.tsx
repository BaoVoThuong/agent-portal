// Khung chờ của Overview, cùng kiểu với DashboardViewSkeleton của Dashboard
// (khối xám nhấp nháy) nhưng xếp đúng bố cục Overview để lúc dữ liệu về trang không nhảy.
import { CARD_CLASS } from "../../_dashboard-shared/PcOverviewScoreCards";

const BAR = "animate-pulse rounded bg-slate-200";
const AREA = "animate-pulse rounded-lg bg-slate-100";

function ChartCardSkeleton({ height, className = "" }: { height: number; className?: string }) {
  return (
    <section className={`${CARD_CLASS} overflow-hidden ${className}`}>
      <div className="border-b border-slate-200 px-[18px] py-3">
        <div className={`h-4 w-40 ${BAR}`} />
        <div className={`mt-2 h-3 w-72 max-w-full ${BAR}`} />
      </div>
      <div className="p-4">
        <div className={AREA} style={{ height }} />
      </div>
    </section>
  );
}

function StripSkeleton({ cells, columns }: { cells: number; columns: string }) {
  return (
    <section className={`${CARD_CLASS} overflow-hidden`}>
      <div className="flex items-center gap-3 border-b border-slate-200 px-[18px] py-3">
        <div className={`h-4 w-32 ${BAR}`} />
        <div className={`h-3 w-56 ${BAR}`} />
      </div>
      <div className={`-mb-px -mr-px grid ${columns}`}>
        {Array.from({ length: cells }).map((_, index) => (
          <div key={index} className="border-b border-r border-slate-200 px-[18px] py-3.5">
            <div className={`h-3.5 w-24 ${BAR}`} />
            <div className={`mt-2.5 h-7 w-16 ${BAR}`} />
            <div className={`mt-2 h-3 w-28 ${BAR}`} />
          </div>
        ))}
      </div>
    </section>
  );
}

export function AcaOverviewSkeleton({ label }: { label: string }) {
  return (
    <div className="mx-auto w-full max-w-[1480px] space-y-5 px-4 pb-8 pt-1 sm:px-6" role="status" aria-label={label}>
      <div className={`${CARD_CLASS} flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5`}>
        <div className="flex items-center gap-2.5">
          <div className={`h-9 w-44 ${BAR}`} />
          <div className={`h-9 w-24 ${BAR}`} />
          <div className={`h-3.5 w-56 ${BAR}`} />
        </div>
        <div className={`h-3 w-40 ${BAR}`} />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <article key={index} className={`${CARD_CLASS} px-[18px] pb-3.5 pt-4`}>
            <div className={`h-3.5 w-32 ${BAR}`} />
            <div className={`mt-3 h-9 w-24 ${BAR}`} />
            <div className={`mt-3 h-[74px] ${AREA}`} />
            <div className="mt-3 flex justify-between">
              <div className={`h-3 w-24 ${BAR}`} />
              <div className={`h-3 w-20 ${BAR}`} />
            </div>
          </article>
        ))}
      </div>

      <StripSkeleton cells={8} columns="grid-cols-2 sm:grid-cols-4" />
      <StripSkeleton cells={6} columns="grid-cols-2 sm:grid-cols-3 2xl:grid-cols-6" />

      <div className="grid gap-3 xl:grid-cols-2">
        <ChartCardSkeleton height={520} />
        <ChartCardSkeleton height={520} />
      </div>
      <ChartCardSkeleton height={420} />
    </div>
  );
}
