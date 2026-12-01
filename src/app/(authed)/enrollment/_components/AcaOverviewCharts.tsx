"use client";

// Biểu đồ của Overview, cùng engine và style với Dashboard (P&C / Health):
// echarts-engine tải lười, chữ trục/lưới/tooltip/legend lấy từ combo-chart-format.
import { useEffect, useMemo, useRef } from "react";
import {
  AXIS_LABEL_STYLE,
  AXIS_NAME_STYLE,
  CHART_NUMBER_COLOR,
  formatChartCount,
  GRID_LINE_STYLE,
  LEGEND_STYLE,
  niceAxisScale,
  TOOLTIP_STYLE,
  tooltipRow,
} from "../../_dashboard-shared/combo-chart-format";
import { loadEchartsEngine } from "../../_dashboard-shared/echarts-engine";
import { formatEmailAsName } from "@/lib/tasks/people";
import { BASE_PRODUCT } from "@/lib/enrollment/carrier-family";
import type {
  AcaOverviewCohort,
  AcaOverviewOutcomeRow,
  AcaOverviewPeopleRow,
  AcaOverviewPipelineRow,
  AcaOverviewShareRow,
} from "@/lib/enrollment/aca-overview-types";

/** Màu kết quả: đã Enrolled = xanh lá, đang làm = xanh dương nhạt, mất = đỏ nhạt. */
export const OUTCOME_COLORS = { reached: "#1baf7a", inProgress: "#8fb8ee", lost: "#ef9a9a" } as const;
const OPEN_COLOR = "#2a78d6";
const OVER_LIMIT_COLOR = "#e5484d";
const UNASSIGNED_COLOR = "#eb6834";
const FINAL_COLOR = "#b6c2cf";
const RATE_COLOR = "#eb6834";
/** Màu dự phòng khi option chưa đặt màu (bảng đã kiểm của dataviz). */
const CATEGORY_COLORS = ["#2a78d6", "#1baf7a", "#eb6834", "#6250d6", "#e0a100", "#0e9fb5", "#c4459b", "#7a8a99"];
const NOT_SET_COLOR = "#d5dbe3";

type TooltipItem = { dataIndex: number; marker: string; seriesName: string; value: number | null; name?: string; percent?: number };

/** Tên ngắn của mốc thành công cho chú thích: "6-Enrolled-1stpayment done" → "Enrolled", Medicaid → "Approved". */
function milestoneName(enrolledLabel: string | null): string {
  return enrolledLabel?.replace(/^\d+\s*-\s*/, "").split(/\s*[-–]\s*/)[0].trim() || "Enrolled";
}

/** Số hồ sơ tối thiểu của một tuần để vẽ điểm tỉ lệ Enrolled. */
export const MIN_RATE_SAMPLE = 5;
const pct = (part: number, total: number) => (total ? `${Math.round((part / total) * 100)}%` : "—");
const isHex = (value: string | null): value is string => Boolean(value && /^#[0-9a-f]{6}$/i.test(value));
const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch);

/** Khung vẽ một biểu đồ: tải engine, vẽ, tự co giãn theo khung. */
/**
 * `fill`: cao theo thẻ chứa (thẻ đã được đặt vừa màn hình), biểu đồ tự co
 * cột cho vừa; `height` lúc đó chỉ còn là mức tối thiểu, tối đa 240px.
 */
function EChart({ option, ariaLabel, className, height, fill }: { option: Record<string, unknown> | null; ariaLabel: string; className: string; height?: number; fill?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element || !option) return;
    let disposed = false;
    let cleanup = () => {};
    loadEchartsEngine()
      .then((core) => {
        if (disposed) return;
        const chart = core.init(element);
        chart.setOption(option);
        const observer = new ResizeObserver(() => chart.resize());
        observer.observe(element);
        cleanup = () => {
          observer.disconnect();
          chart.dispose();
        };
      })
      // Tải chart lỗi thì các bảng số bên dưới vẫn dùng được.
      .catch(() => {});
    return () => {
      disposed = true;
      cleanup();
    };
  }, [option]);
  const style = height ? (fill ? { minHeight: Math.min(height, 240) } : { height }) : undefined;
  return <div ref={ref} role="img" aria-label={ariaLabel} className={fill ? `${className} flex-1` : className} style={style} />;
}

function EmptyChart({ children }: { children: string }) {
  return <div className="flex h-[220px] items-center justify-center text-sm text-slate-400">{children}</div>;
}

const categoryAxis = (labels: string[], width = 150) => ({
  type: "category" as const,
  data: labels,
  inverse: true,
  axisTick: { show: false },
  axisLine: { lineStyle: { color: "#cbd5e1" } },
  axisLabel: { ...AXIS_LABEL_STYLE, width, overflow: "truncate" as const },
});
const valueAxis = (max: number) => ({
  type: "value" as const,
  min: 0,
  ...niceAxisScale(max, true),
  axisLabel: { ...AXIS_LABEL_STYLE, formatter: (value: number) => formatChartCount(value) },
  splitLine: { lineStyle: GRID_LINE_STYLE },
});
/** Số tổng ở cuối thanh ngang xếp chồng: một series trong suốt mang nhãn. */
const totalLabelSeries = (totals: number[], text: (index: number) => string) => ({
  name: "__total",
  type: "bar" as const,
  stack: "total",
  data: totals.map(() => 0),
  itemStyle: { color: "transparent" },
  tooltip: { show: false },
  label: {
    show: true,
    position: "right" as const,
    color: CHART_NUMBER_COLOR,
    fontSize: 12,
    fontWeight: 600 as const,
    formatter: (item: { dataIndex: number }) => text(item.dataIndex),
  },
});
const barHeight = (rows: number) => Math.max(220, rows * 30 + 70);

/**
 * Phễu stage: mọi hồ sơ đang ở stage. Stage đang chạy chia ba phần — chưa có
 * người phụ trách (cam), có người nhưng chờ ≥ ngưỡng (đỏ), đúng hạn (xanh);
 * stage cuối tô xám.
 */
export function PipelineChart({ rows, thresholdDays, fill }: { rows: AcaOverviewPipelineRow[]; thresholdDays: number; fill?: boolean }) {
  const option = useMemo(() => {
    if (rows.length === 0) return null;
    const totals = rows.map((row) => row.total);
    const noOwner = rows.map((row) => row.noOwner);
    const over = rows.map((row) => row.overLimit);
    const onTrack = rows.map((row) => (row.isTerminal ? 0 : Math.max(0, row.total - row.noOwner - row.overLimit)));
    const final = rows.map((row) => (row.isTerminal ? row.total : 0));
    const overName = `Waiting ≥ ${thresholdDays}d`;
    return {
      animationDuration: 400,
      legend: { ...LEGEND_STYLE, data: ["On track", overName, "No owner", "Final stage"] },
      grid: { left: 8, right: 56, top: 8, bottom: 40, containLabel: true },
      xAxis: valueAxis(Math.max(...totals, 1) * 1.1),
      yAxis: categoryAxis(rows.map((row) => row.label), 170),
      tooltip: {
        ...TOOLTIP_STYLE,
        axisPointer: { type: "shadow" as const },
        formatter: (params: unknown) => {
          const items = (params as TooltipItem[]).filter((item) => item.seriesName !== "__total" && Number(item.value) > 0);
          const row = rows[(params as TooltipItem[])[0]?.dataIndex ?? 0];
          return [
            `<div style="margin-bottom:4px;font-weight:600">${escapeHtml(row.label)} · ${formatChartCount(row.total)}</div>`,
            ...items.map((item) => tooltipRow(item.marker, item.seriesName, formatChartCount(Number(item.value)))),
          ].join("");
        },
      },
      series: [
        { name: "On track", type: "bar" as const, stack: "total", barMaxWidth: 18, data: onTrack, itemStyle: { color: OPEN_COLOR } },
        { name: overName, type: "bar" as const, stack: "total", data: over, itemStyle: { color: OVER_LIMIT_COLOR } },
        { name: "No owner", type: "bar" as const, stack: "total", data: noOwner, itemStyle: { color: UNASSIGNED_COLOR } },
        { name: "Final stage", type: "bar" as const, stack: "total", data: final, itemStyle: { color: FINAL_COLOR } },
        totalLabelSeries(totals, (i) => formatChartCount(totals[i])),
      ],
    };
  }, [rows, thresholdDays]);
  if (!option) return <EmptyChart>No enrollments in this period.</EmptyChart>;
  return <EChart option={option} ariaLabel="Enrollments by stage" className="w-full" height={barHeight(rows.length)} fill={fill} />;
}

/** Hồ sơ theo tuần/tháng tạo, chia theo kết quả; đường cam = tỉ lệ đã Enrolled. */
export function CohortChart({ cohort, enrolledLabel, fill }: { cohort: AcaOverviewCohort; enrolledLabel: string | null; fill?: boolean }) {
  const option = useMemo(() => {
    const points = cohort.points;
    if (points.length === 0) return null;
    const reachedName = enrolledLabel ? `Reached ${enrolledLabel}` : "Reached Enrolled";
    const lostName = `Closed before ${milestoneName(enrolledLabel)}`;
    const rateName = `${milestoneName(enrolledLabel)} rate`;
    // Tuần dưới MIN_RATE_SAMPLE hồ sơ thì bỏ điểm tỉ lệ: 1/1 = 100% chỉ làm nhiễu.
    const rates = points.map((p) => (p.created >= MIN_RATE_SAMPLE ? Math.round((p.reached / p.created) * 1000) / 10 : null));
    return {
      animationDuration: 400,
      legend: { ...LEGEND_STYLE, data: [reachedName, "Still in progress", lostName, rateName] },
      grid: { left: 16, right: 16, top: 36, bottom: 62, containLabel: true },
      xAxis: {
        type: "category" as const,
        data: points.map((p) => p.label),
        axisTick: { show: false },
        axisLine: { lineStyle: { color: "#cbd5e1" } },
        axisLabel: { ...AXIS_LABEL_STYLE, hideOverlap: true },
        name: cohort.granularity === "week" ? "Created week" : "Created month",
        nameLocation: "middle" as const,
        nameGap: 28,
        nameTextStyle: AXIS_NAME_STYLE,
      },
      yAxis: [
        {
          type: "value" as const,
          name: "enrollments",
          nameTextStyle: { ...AXIS_NAME_STYLE, align: "left" as const },
          min: 0,
          ...niceAxisScale(Math.max(...points.map((p) => p.created), 1) * 1.08, true),
          axisLabel: { ...AXIS_LABEL_STYLE, formatter: (value: number) => formatChartCount(value) },
          splitLine: { lineStyle: GRID_LINE_STYLE },
        },
        {
          type: "value" as const,
          name: rateName.toLowerCase(),
          nameTextStyle: { ...AXIS_NAME_STYLE, align: "right" as const },
          min: 0,
          max: 100,
          interval: 25,
          axisLabel: { ...AXIS_LABEL_STYLE, formatter: (value: number) => `${value}%` },
          splitLine: { show: false },
        },
      ],
      tooltip: {
        ...TOOLTIP_STYLE,
        formatter: (params: unknown) => {
          const items = params as TooltipItem[];
          const point = points[items[0]?.dataIndex ?? 0];
          return [
            `<div style="margin-bottom:4px;font-weight:600">${escapeHtml(point.label)} · ${formatChartCount(point.created)} created</div>`,
            ...items.map((item) =>
              tooltipRow(
                item.marker,
                item.seriesName,
                item.seriesName === rateName
                  ? item.value == null ? "—" : `${item.value}%`
                  : formatChartCount(Number(item.value)),
              ),
            ),
          ].join("");
        },
      },
      series: [
        { name: reachedName, type: "bar" as const, stack: "cohort", barMaxWidth: 40, data: points.map((p) => p.reached), itemStyle: { color: OUTCOME_COLORS.reached } },
        { name: "Still in progress", type: "bar" as const, stack: "cohort", data: points.map((p) => p.inProgress), itemStyle: { color: OUTCOME_COLORS.inProgress } },
        {
          name: lostName,
          type: "bar" as const,
          stack: "cohort",
          data: points.map((p) => p.lost),
          itemStyle: { color: OUTCOME_COLORS.lost, borderRadius: [4, 4, 0, 0] },
          label: {
            show: true,
            position: "top" as const,
            color: CHART_NUMBER_COLOR,
            fontSize: 12,
            fontWeight: 600 as const,
            formatter: (item: { dataIndex: number }) => (points[item.dataIndex].created ? formatChartCount(points[item.dataIndex].created) : ""),
          },
        },
        {
          name: rateName,
          type: "line" as const,
          yAxisIndex: 1,
          smooth: 0.2,
          symbol: "emptyCircle",
          symbolSize: 7,
          z: 5,
          connectNulls: true,
          data: rates,
          lineStyle: { width: 2, color: RATE_COLOR },
          itemStyle: { color: RATE_COLOR, borderWidth: 2 },
        },
      ],
    };
  }, [cohort, enrolledLabel]);
  if (!option) return <EmptyChart>No enrollments in this period.</EmptyChart>;
  return <EChart option={option} ariaLabel="Enrollments by created week and outcome" className="w-full" height={360} fill={fill} />;
}

/** Thanh ngang theo nhóm (hãng / agent): đã Enrolled / đang làm / mất, cuối thanh là tổng + tỉ lệ. */
export function OutcomeBarChart({ rows, ariaLabel, enrolledLabel, fill }: { rows: AcaOverviewOutcomeRow[]; ariaLabel: string; enrolledLabel: string | null; fill?: boolean }) {
  const option = useMemo(() => {
    if (rows.length === 0) return null;
    const reachedName = enrolledLabel ? `Reached ${enrolledLabel}` : "Reached Enrolled";
    const lostName = `Closed before ${milestoneName(enrolledLabel)}`;
    const totals = rows.map((row) => row.total);
    return {
      animationDuration: 400,
      legend: { ...LEGEND_STYLE, data: [reachedName, "Still in progress", lostName] },
      grid: { left: 8, right: 88, top: 8, bottom: 40, containLabel: true },
      xAxis: valueAxis(Math.max(...totals, 1) * 1.1),
      yAxis: categoryAxis(rows.map((row) => row.label)),
      tooltip: {
        ...TOOLTIP_STYLE,
        axisPointer: { type: "shadow" as const },
        formatter: (params: unknown) => {
          const items = (params as TooltipItem[]).filter((item) => item.seriesName !== "__total");
          const row = rows[items[0]?.dataIndex ?? 0];
          return [
            `<div style="margin-bottom:4px;font-weight:600">${escapeHtml(row.label)} · ${formatChartCount(row.total)}</div>`,
            ...items.map((item) => tooltipRow(item.marker, item.seriesName, `${formatChartCount(Number(item.value))} (${pct(Number(item.value), row.total)})`)),
          ].join("");
        },
      },
      series: [
        { name: reachedName, type: "bar" as const, stack: "total", barMaxWidth: 18, data: rows.map((row) => row.reached), itemStyle: { color: OUTCOME_COLORS.reached } },
        { name: "Still in progress", type: "bar" as const, stack: "total", data: rows.map((row) => row.inProgress), itemStyle: { color: OUTCOME_COLORS.inProgress } },
        { name: lostName, type: "bar" as const, stack: "total", data: rows.map((row) => row.lost), itemStyle: { color: OUTCOME_COLORS.lost } },
        totalLabelSeries(totals, (i) => `${formatChartCount(totals[i])} · ${pct(rows[i].reached, rows[i].total)}`),
      ],
    };
  }, [rows, enrolledLabel]);
  if (!option) return <EmptyChart>No data in this period.</EmptyChart>;
  return <EChart option={option} ariaLabel={ariaLabel} className="w-full" height={barHeight(rows.length)} fill={fill} />;
}

const PRODUCT_COLORS: Record<string, string> = { HMO: "#2a78d6", EPO: "#f38a3f", PPO: "#22a06b", POS: "#8270db" };
const SINGLE_PRODUCT = "One product";
const SINGLE_PRODUCT_COLOR = "#9fb3c8";
const UNSPECIFIED_COLOR = "#d0d7e1";
const PRODUCT_FALLBACK = ["#1baf7a", "#cd519d", "#2898bd", "#946f00", "#6a9a23", "#e2483d", "#5b6fd6", "#b8862b"];

/**
 * Theo hãng gốc, mỗi thanh chia theo sản phẩm (HMO/EPO, Blue Advantage, MyBlue…).
 * Hãng chỉ có một dòng sản phẩm thì một khúc xám xanh.
 */
export function CarrierProductChart({ rows, fill }: { rows: AcaOverviewOutcomeRow[]; fill?: boolean }) {
  const option = useMemo(() => {
    if (rows.length === 0) return null;
    const productTotals = new Map<string, number>();
    for (const row of rows) for (const [product, count] of Object.entries(row.byProduct ?? {})) productTotals.set(product, (productTotals.get(product) ?? 0) + count);
    const networkOrder = Object.keys(PRODUCT_COLORS);
    const products = [...productTotals.keys()].sort(
      (a, b) =>
        Number(a === BASE_PRODUCT) - Number(b === BASE_PRODUCT) ||
        (networkOrder.indexOf(a) + 1 || 99) - (networkOrder.indexOf(b) + 1 || 99) ||
        (productTotals.get(b) ?? 0) - (productTotals.get(a) ?? 0),
    );
    const single = rows.map((row) => (Object.keys(row.byProduct ?? {}).length ? 0 : row.total));
    const names = [...products, ...(single.some(Boolean) ? [SINGLE_PRODUCT] : [])];
    let fallback = 0;
    const colorOf = (product: string) =>
      product === BASE_PRODUCT ? UNSPECIFIED_COLOR : PRODUCT_COLORS[product] ?? PRODUCT_FALLBACK[fallback++ % PRODUCT_FALLBACK.length];
    const totals = rows.map((row) => row.total);
    const legendLines = Math.ceil(names.length / 6);
    return {
      animationDuration: 400,
      legend: { ...LEGEND_STYLE, left: 16, right: 16, data: names },
      grid: { left: 8, right: 56, top: 8, bottom: 24 + legendLines * 24, containLabel: true },
      xAxis: valueAxis(Math.max(...totals, 1) * 1.1),
      yAxis: categoryAxis(rows.map((row) => row.label)),
      tooltip: {
        ...TOOLTIP_STYLE,
        axisPointer: { type: "shadow" as const },
        formatter: (params: unknown) => {
          const items = (params as TooltipItem[]).filter((item) => item.seriesName !== "__total" && Number(item.value) > 0);
          const row = rows[(params as TooltipItem[])[0]?.dataIndex ?? 0];
          return [
            `<div style="margin-bottom:4px;font-weight:600">${escapeHtml(row.label)} · ${formatChartCount(row.total)}</div>`,
            ...items.map((item) => tooltipRow(item.marker, escapeHtml(item.seriesName), `${formatChartCount(Number(item.value))} (${pct(Number(item.value), row.total)})`)),
          ].join("");
        },
      },
      series: [
        ...products.map((product) => ({
          name: product,
          type: "bar" as const,
          stack: "total",
          barMaxWidth: 18,
          data: rows.map((row) => row.byProduct?.[product] ?? 0),
          itemStyle: { color: colorOf(product) },
        })),
        ...(single.some(Boolean)
          ? [{ name: SINGLE_PRODUCT, type: "bar" as const, stack: "total", barMaxWidth: 18, data: single, itemStyle: { color: SINGLE_PRODUCT_COLOR } }]
          : []),
        totalLabelSeries(totals, (i) => formatChartCount(totals[i])),
      ],
    };
  }, [rows]);
  if (!option) return <EmptyChart>No carrier set in this period.</EmptyChart>;
  return <EChart option={option} ariaLabel="Enrollments by carrier and product" className="w-full" height={barHeight(rows.length) + 24} fill={fill} />;
}

/**
 * Theo hãng: hồ sơ của mỗi hãng đang nằm ở stage nào (màu stage lấy từ cấu
 * hình). Cho thấy hãng nào kẹt ở đóng phí / PCP / ID card, hay bị Terminated nhiều.
 */
export function GroupStageChart({ rows, stages, ariaLabel, fill }: { rows: AcaOverviewOutcomeRow[]; stages: AcaOverviewPipelineRow[]; ariaLabel: string; fill?: boolean }) {
  const option = useMemo(() => {
    if (rows.length === 0) return null;
    const used = stages.filter((stage) => rows.some((row) => (row.byStage[stage.stageId ?? "__none"] ?? 0) > 0));
    let fallback = 0;
    const colorOf = (stage: AcaOverviewPipelineRow) => (isHex(stage.color) ? stage.color : CATEGORY_COLORS[fallback++ % CATEGORY_COLORS.length]);
    const totals = rows.map((row) => row.total);
    // Legend tự xuống dòng; chừa đáy theo số dòng ước tính (khoảng 5 mục mỗi dòng).
    const legendLines = Math.ceil(used.length / 5);
    return {
      animationDuration: 400,
      legend: { ...LEGEND_STYLE, left: 16, right: 16, data: used.map((stage) => stage.label) },
      grid: { left: 8, right: 56, top: 8, bottom: 24 + legendLines * 24, containLabel: true },
      xAxis: valueAxis(Math.max(...totals, 1) * 1.1),
      yAxis: categoryAxis(rows.map((row) => row.label)),
      tooltip: {
        ...TOOLTIP_STYLE,
        axisPointer: { type: "shadow" as const },
        formatter: (params: unknown) => {
          const items = (params as TooltipItem[]).filter((item) => item.seriesName !== "__total" && Number(item.value) > 0);
          const row = rows[(params as TooltipItem[])[0]?.dataIndex ?? 0];
          return [
            `<div style="margin-bottom:4px;font-weight:600">${escapeHtml(row.label)} · ${formatChartCount(row.total)}</div>`,
            ...items.map((item) => tooltipRow(item.marker, escapeHtml(item.seriesName), `${formatChartCount(Number(item.value))} (${pct(Number(item.value), row.total)})`)),
          ].join("");
        },
      },
      series: [
        ...used.map((stage) => ({
          name: stage.label,
          type: "bar" as const,
          stack: "total",
          barMaxWidth: 18,
          data: rows.map((row) => row.byStage[stage.stageId ?? "__none"] ?? 0),
          itemStyle: { color: colorOf(stage) },
        })),
        totalLabelSeries(totals, (i) => formatChartCount(totals[i])),
      ],
    };
  }, [rows, stages]);
  if (!option) return <EmptyChart>No data in this period.</EmptyChart>;
  const legendLines = Math.ceil(stages.length / 5);
  return <EChart option={option} ariaLabel={ariaLabel} className="w-full" height={barHeight(rows.length) + legendLines * 24} fill={fill} />;
}

/** Biểu đồ tròn tỉ trọng (Payment status / Platform), số tổng ở giữa. */
export function ShareDonut({ rows, ariaLabel, centerLabel }: { rows: AcaOverviewShareRow[]; ariaLabel: string; centerLabel: string }) {
  const option = useMemo(() => {
    const total = rows.reduce((sum, row) => sum + row.count, 0);
    if (total === 0) return null;
    let fallback = 0;
    const data = rows.map((row) => ({
      name: row.label,
      value: row.count,
      itemStyle: { color: row.key === "__none" ? NOT_SET_COLOR : isHex(row.color) ? row.color : CATEGORY_COLORS[fallback++ % CATEGORY_COLORS.length] },
    }));
    const countByName = new Map(rows.map((row) => [row.label, row.count]));
    return {
      animationDuration: 400,
      tooltip: {
        ...TOOLTIP_STYLE,
        trigger: "item" as const,
        formatter: (item: TooltipItem) => tooltipRow(item.marker, escapeHtml(item.name ?? ""), `${formatChartCount(Number(item.value))} (${item.percent ?? 0}%)`),
      },
      // Chú thích dọc bên phải, kèm số và %: nhãn quanh vòng bị cắt khi thẻ hẹp.
      legend: {
        ...LEGEND_STYLE,
        orient: "vertical" as const,
        left: "58%",
        right: 8,
        top: "middle",
        bottom: undefined,
        itemGap: 10,
        formatter: (name: string) => {
          const count = countByName.get(name) ?? 0;
          return `${name}  {b|${formatChartCount(count)}}  {m|${pct(count, total)}}`;
        },
        textStyle: {
          ...LEGEND_STYLE.textStyle,
          rich: { b: { fontWeight: 700, color: CHART_NUMBER_COLOR }, m: { color: "#94a3b8" } },
        },
      },
      title: {
        text: formatChartCount(total),
        subtext: centerLabel,
        left: "29%",
        top: "center",
        textAlign: "center" as const,
        textStyle: { color: CHART_NUMBER_COLOR, fontSize: 22, fontWeight: 700 as const },
        subtextStyle: { color: "#64748b", fontSize: 12 },
        itemGap: 2,
      },
      series: [
        {
          type: "pie" as const,
          radius: ["55%", "80%"],
          center: ["29%", "50%"],
          label: { show: false },
          itemStyle: { borderColor: "#fff", borderWidth: 2 },
          data,
        },
      ],
    };
  }, [rows, centerLabel]);
  if (!option) return <EmptyChart>No data in this period.</EmptyChart>;
  return <EChart option={option} ariaLabel={ariaLabel} className="h-[240px] w-full" />;
}

/** Hồ sơ đang mở của từng người phụ trách: trong hạn / chờ quá lâu. */
export function WorkloadChart({ rows, thresholdDays, limit = 15, fill }: { rows: AcaOverviewPeopleRow[]; thresholdDays: number; limit?: number; fill?: boolean }) {
  const people = useMemo(
    () => rows.filter((row) => row.kind === "person" && row.holding > 0).sort((a, b) => b.holding - a.holding).slice(0, limit),
    [rows, limit],
  );
  const option = useMemo(() => {
    if (people.length === 0) return null;
    const labels = people.map((row) => row.name?.trim() || (row.kind === "unassigned" ? "Unassigned" : row.email ? formatEmailAsName(row.email) : "—"));
    const totals = people.map((row) => row.holding);
    const over = people.map((row) => Math.min(row.stuck, row.holding));
    return {
      animationDuration: 400,
      legend: { ...LEGEND_STYLE, data: ["Within limit", `Waiting ≥ ${thresholdDays}d`] },
      grid: { left: 8, right: 56, top: 8, bottom: 40, containLabel: true },
      xAxis: valueAxis(Math.max(...totals, 1) * 1.1),
      yAxis: categoryAxis(labels),
      tooltip: {
        ...TOOLTIP_STYLE,
        axisPointer: { type: "shadow" as const },
        formatter: (params: unknown) => {
          const items = (params as TooltipItem[]).filter((item) => item.seriesName !== "__total");
          const index = items[0]?.dataIndex ?? 0;
          return [
            `<div style="margin-bottom:4px;font-weight:600">${escapeHtml(labels[index])} · ${formatChartCount(totals[index])} open</div>`,
            ...items.map((item) => tooltipRow(item.marker, item.seriesName, formatChartCount(Number(item.value)))),
          ].join("");
        },
      },
      series: [
        {
          name: "Within limit",
          type: "bar" as const,
          stack: "total",
          barMaxWidth: 18,
          data: people.map((row, i) => ({ value: row.holding - over[i], itemStyle: { color: row.kind === "unassigned" ? UNASSIGNED_COLOR : OPEN_COLOR } })),
          itemStyle: { color: OPEN_COLOR },
        },
        { name: `Waiting ≥ ${thresholdDays}d`, type: "bar" as const, stack: "total", data: over, itemStyle: { color: OVER_LIMIT_COLOR } },
        totalLabelSeries(totals, (i) => formatChartCount(totals[i])),
      ],
    };
  }, [people, thresholdDays]);
  if (!option) return <EmptyChart>No open enrollments are assigned.</EmptyChart>;
  return <EChart option={option} ariaLabel="Open enrollments by owner" className="w-full" height={barHeight(people.length)} fill={fill} />;
}
