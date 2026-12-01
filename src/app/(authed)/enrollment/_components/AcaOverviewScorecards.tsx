"use client";

// Thẻ số của Overview theo kiểu Dashboard (P&C / Health): hàng thẻ lớn có
// sparkline theo tuần tạo, dải số phụ, rồi dải cảnh báo.
import { useMemo } from "react";
import { AQUA, BLUE, CARD_CLASS, CRITICAL, ORANGE, VIOLET, type Hue } from "../../_dashboard-shared/PcOverviewScoreCards";
import { PcOverviewSparkline } from "../../_dashboard-shared/PcOverviewSparkline";
import type { PcMetricKind, PcMetricPoint } from "../../_dashboard-shared/pc-overview-metrics";
import { MIN_RATE_SAMPLE } from "./AcaOverviewCharts";
import type { AcaOverviewCohort, AcaOverviewSnapshot } from "@/lib/enrollment/aca-overview-types";

const LABEL_CLASS = "text-[13px] font-semibold text-slate-600";
const MUTED: Hue = { text: "#334155", mark: "#94a3b8" };

const formatInt = (value: number) => Math.round(value).toLocaleString("en-US");
const formatPct = (value: number | null) => (value == null ? "—" : `${value.toFixed(1)}%`);
const formatDays = (value: number | null) => (value == null ? "—" : `${Number.isInteger(value) ? value : value.toFixed(1)}d`);

type HeroSpec = {
  label: string;
  value: string;
  hue: Hue;
  kind: PcMetricKind;
  points: PcMetricPoint[];
  note: string;
  /**
   * Số khách (tổng Household number) kèm số deal chưa điền. null = chừa dòng
   * trống cho thẳng hàng với thẻ có số khách; undefined = không có dòng này.
   */
  customers?: { value: number; missing: number } | null;
};

function peakOf(points: PcMetricPoint[]): PcMetricPoint | null {
  return points.reduce<PcMetricPoint | null>((best, p) => (!best || p.value > best.value ? p : best), null);
}

function HeroTile({ spec, unit }: { spec: HeroSpec; unit: string }) {
  const latest = spec.points.at(-1) ?? null;
  const peak = peakOf(spec.points);
  const show = (value: number) => (spec.kind === "pct" ? `${value.toFixed(1)}%` : formatInt(value));
  return (
    <article className={`${CARD_CLASS} flex flex-col px-[18px] pb-3.5 pt-4 max-md:p-3`}>
      <div className={LABEL_CLASS}>{spec.label}</div>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className="text-[34px] font-bold leading-[1.1] max-md:text-2xl" style={{ color: spec.hue.text }}>
          {spec.value}
        </span>
        <span className="truncate text-xs text-slate-500">{spec.note}</span>
      </div>
      {/* Khối số khách cố định 2 dòng (h-9) ở mọi thẻ để sparkline thẳng hàng. */}
      {spec.customers ? (
        <div className="mt-1 h-9 text-xs leading-[18px] text-slate-500">
          <div className="truncate">
            <b className="text-[15px] font-bold text-slate-800">{formatInt(spec.customers.value)}</b> customers (household number)
          </div>
          {spec.customers.missing ? (
            <div className="truncate font-semibold text-[#b54708]" title="Deals with an empty Household number count as 0">
              {formatInt(spec.customers.missing)} deals not filled (counted as 0)
            </div>
          ) : null}
        </div>
      ) : spec.customers === null ? (
        <div className="mt-1 h-9" aria-hidden />
      ) : null}
      {spec.points.length > 1 ? (
        <PcOverviewSparkline
          className="mt-2.5 h-[74px] w-full"
          color={spec.hue.mark}
          kind={spec.kind}
          label={spec.label}
          points={spec.points}
          variant={spec.kind === "pct" ? "spark" : "calm"}
        />
      ) : (
        <div className="mt-2.5 h-[74px]" />
      )}
      <div className="mt-2 flex flex-wrap justify-between gap-x-3 gap-y-0.5 text-xs text-slate-500">
        {latest ? (
          <span>
            <i className="mr-[5px] inline-block size-2 rounded-full bg-white" style={{ boxShadow: `inset 0 0 0 2px ${spec.hue.mark}` }} />
            {unit} {latest.label} · <b className="font-semibold text-slate-900">{show(latest.value)}</b>
          </span>
        ) : null}
        {peak ? (
          <span>
            <i className="mr-[5px] inline-block size-2 rounded-full" style={{ backgroundColor: spec.hue.mark }} />
            Peak {peak.label} · <b className="font-semibold text-slate-900">{show(peak.value)}</b>
          </span>
        ) : null}
      </div>
    </article>
  );
}

function StatCell({ label, value, detail, hue = MUTED }: { label: string; value: string; detail: string; hue?: Hue }) {
  return (
    <div className="min-w-0 border-b border-r border-slate-200 px-[18px] py-3.5 max-md:p-3">
      <div className={`${LABEL_CLASS} truncate`} title={label}>{label}</div>
      <span className="mb-[3px] mt-[5px] block text-[25px] font-bold leading-[1.1]" style={{ color: hue.text }}>
        {value}
      </span>
      <div className="truncate text-xs text-slate-500" title={detail}>{detail}</div>
    </div>
  );
}

const OUTCOME_COLUMNS: Record<number, string> = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-4", 5: "sm:grid-cols-5" };

function StatStrip({ title, caption, children, columns }: { title: string; caption: string; children: React.ReactNode; columns: string }) {
  return (
    <section aria-label={title} className={`${CARD_CLASS} overflow-hidden`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-slate-200 px-[18px] py-2.5">
        <h2 className="text-[15px] font-bold text-slate-900">{title}</h2>
        <p className="text-xs text-slate-500">{caption}</p>
      </div>
      {/* -mb-px -mr-px giấu viền dưới/phải của hàng ô cuối. */}
      <div className={`-mb-px -mr-px grid ${columns}`}>{children}</div>
    </section>
  );
}

function cohortSeries(cohort: AcaOverviewCohort) {
  return {
    created: cohort.points.map((p) => ({ label: p.label, value: p.created })),
    reached: cohort.points.map((p) => ({ label: p.label, value: p.reached })),
    inProgress: cohort.points.map((p) => ({ label: p.label, value: p.inProgress })),
    rate: cohort.points.filter((p) => p.created >= MIN_RATE_SAMPLE).map((p) => ({ label: p.label, value: Math.round((p.reached / p.created) * 1000) / 10 })),
  };
}

export function AcaOverviewScorecards({
  scorecards,
  cohort,
  thresholdDays,
}: {
  scorecards: AcaOverviewSnapshot["scorecards"];
  cohort: AcaOverviewCohort;
  thresholdDays: number;
}) {
  const series = useMemo(() => cohortSeries(cohort), [cohort]);
  const unit = cohort.granularity === "week" ? "Week of" : "";
  const reached = scorecards.reachedEnrolled;
  const enrolledName = scorecards.enrolledStageLabel ?? "Enrolled";
  const rate = reached != null && scorecards.totalTasks ? (reached / scorecards.totalTasks) * 100 : null;

  const households = scorecards.households;
  const heroes: HeroSpec[] = [
    {
      label: "Total enrollments",
      value: formatInt(scorecards.totalTasks),
      hue: BLUE,
      kind: "int",
      points: series.created,
      note: households ? "deals" : "created in period",
      customers: households ? { value: households.total, missing: households.totalMissing } : undefined,
    },
    ...(reached != null
      ? [
          {
            label: `Reached ${enrolledName}`,
            value: formatInt(reached),
            hue: AQUA,
            kind: "int" as const,
            points: series.reached,
            note: households ? `deals · ${formatPct(rate)} of total` : `${formatPct(rate)} of total`,
            customers: !households ? undefined : households.reached != null ? { value: households.reached, missing: households.reachedMissing ?? 0 } : null,
          },
          { label: `${enrolledName} rate`, value: formatPct(rate), hue: ORANGE, kind: "pct" as const, points: series.rate, note: "by created week", customers: households ? null : undefined },
        ]
      : []),
    { label: "Open enrollments", value: formatInt(scorecards.open), hue: VIOLET, kind: "int", points: series.inProgress, note: "not in a final stage", customers: households ? null : undefined },
  ];

  // Tối đa 3 ô stage kết thúc; dư thì gộp vào ô cuối để hàng không quá 5 ô.
  const deadEnds = scorecards.deadEndStages;
  const outcomeCells =
    deadEnds.length <= 3
      ? deadEnds.map((stage) => ({ label: stage.label, count: stage.count, detail: "Final outcome" }))
      : [
          ...deadEnds.slice(0, 2).map((stage) => ({ label: stage.label, count: stage.count, detail: "Final outcome" })),
          {
            label: "Other final",
            count: deadEnds.slice(2).reduce((sum, stage) => sum + stage.count, 0),
            detail: deadEnds.slice(2).map((stage) => `${stage.label} ${formatInt(stage.count)}`).join(" · "),
          },
        ];

  const attention: { label: string; value: number; detail: string }[] = [
    { label: `No activity ≥ ${thresholdDays}d`, value: scorecards.noActivity, detail: "No work activity" },
    { label: `Stage wait ≥ ${thresholdDays}d`, value: scorecards.stuckInStage, detail: "Waiting too long in stage" },
    { label: "Awaiting QC", value: scorecards.qcPending, detail: "Quality review not complete" },
    { label: "Past due", value: scorecards.overdue, detail: "Due date has passed" },
    { label: "Unable to contact", value: scorecards.cantContact, detail: "No route forward" },
    { label: "Open without an owner", value: scorecards.unassigned, detail: "No enrollment owner" },
  ];

  return (
    <div className="space-y-3">
      <div className={`grid gap-3 sm:grid-cols-2 ${heroes.length === 4 ? "xl:grid-cols-4" : "xl:grid-cols-2"}`}>
        {heroes.map((spec) => (
          <HeroTile key={spec.label} spec={spec} unit={unit} />
        ))}
      </div>

      <div className="grid gap-3">
        <StatStrip title="Outcomes & flow" caption="Final stages, speed and team load." columns="grid-cols-1">
          {/* Hàng kết quả: số ô theo stage kết thúc của từng chương trình (ACA/Medicare 4, Medicaid 5, Other Service 3). */}
          <div className={`grid grid-cols-2 ${OUTCOME_COLUMNS[outcomeCells.length + 2] ?? "sm:grid-cols-4"}`}>
            <StatCell
              label="Completed"
              value={formatInt(scorecards.done)}
              detail={scorecards.completedStageLabels.length ? `Reached ${scorecards.completedStageLabels.join(" / ")}` : "No completed stage"}
              hue={AQUA}
            />
            {outcomeCells.map((cell) => (
              <StatCell key={cell.label} label={cell.label} value={formatInt(cell.count)} detail={cell.detail} hue={cell.count ? CRITICAL : MUTED} />
            ))}
            <StatCell
              label="Time to completion"
              value={scorecards.medianTimeToDoneDays == null ? "—" : formatDays(scorecards.medianTimeToDoneDays)}
              detail={scorecards.medianTimeToDoneDays == null ? "Not enough samples" : "Median, created → done"}
            />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4">
          <StatCell label="Open age" value={formatDays(scorecards.medianOpenAgeDays)} detail="Median since created" />
          <StatCell label="Time in current stage" value={formatDays(scorecards.medianTimeInCurrentStageDays)} detail="Median, open enrollments" />
          <StatCell
            label="Slowest stage"
            value={scorecards.slowestStage ? formatDays(scorecards.slowestStage.medianDays) : "—"}
            detail={scorecards.slowestStage?.stageLabel ?? "Not enough samples"}
          />
          <StatCell
            label="Open per owner"
            value={scorecards.avgTasksPerPerson == null ? "—" : scorecards.avgTasksPerPerson.toFixed(1)}
            detail={`${formatInt(scorecards.activePeople)} owners with open work`}
          />
          </div>
        </StatStrip>

        <StatStrip title="Attention signals" caption="Where enrollment work needs review first." columns="grid-cols-2 sm:grid-cols-3 2xl:grid-cols-6">
          {attention.map((item) => (
            <StatCell key={item.label} label={item.label} value={formatInt(item.value)} detail={item.detail} hue={item.value ? CRITICAL : AQUA} />
          ))}
        </StatStrip>
      </div>
    </div>
  );
}
