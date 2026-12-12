"use client";

import { useEffect, useMemo, useRef } from "react";
import { AXIS_LABEL_STYLE, GRID_LINE_STYLE, LEGEND_STYLE, TOOLTIP_STYLE, formatChartCount, niceAxisScale, tooltipRow } from "../../_dashboard-shared/combo-chart-format";
import { loadEchartsEngine } from "../../_dashboard-shared/echarts-engine";
import { formatDay } from "@/lib/staff-performance/dates";
import { periodEnd, type Grain } from "@/lib/staff-performance/cohort";

const monthFormatter = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

function periodLabel(start: string, grain: Grain, today: string, withYear: boolean): string {
  if (grain === "month") return monthFormatter.format(new Date(`${start}T00:00:00Z`));
  if (grain === "week") return formatDay(periodEnd(start, "week"), withYear);
  return start === today ? "Today" : formatDay(start, withYear);
}

function periodTitle(start: string, grain: Grain, today: string): string {
  if (grain === "month") return `${monthFormatter.format(new Date(`${start}T00:00:00Z`))}${start.slice(0, 7) === today.slice(0, 7) ? " (so far)" : ""}`;
  if (grain === "week") {
    const end = periodEnd(start, "week");
    return `Week ending ${formatDay(end, true)} (${formatDay(start)} – ${formatDay(end)})${today >= start && today <= end ? ", so far" : ""}`;
  }
  return `${formatDay(start, true)}${start === today ? " (so far)" : ""}`;
}

function EChart({ option, ariaLabel, height }: { option: Record<string, unknown> | null; ariaLabel: string; height: number }) {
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
      // Tải chart lỗi thì các bảng bên dưới vẫn dùng được.
      .catch(() => {});
    return () => {
      disposed = true;
      cleanup();
    };
  }, [option]);
  return <div ref={ref} role="img" aria-label={ariaLabel} className="w-full" style={{ height }} />;
}

export type OutcomeSeries = { key: string; name: string; color: string };

/**
 * Cột chồng theo kỳ được thêm (ngày / tuần / tháng), mỗi đoạn là một kết quả hiện tại.
 * Chỉ có những kỳ có ít nhất một cái (kỳ bằng 0 đã bị bỏ), nên trục không liền.
 */
export function OutcomeChart({
  days,
  grain,
  series,
  today,
  unit,
  ariaLabel,
}: {
  days: Array<{ day: string; counts: Map<string, number> }>;
  grain: Grain;
  series: OutcomeSeries[];
  today: string;
  unit: string;
  ariaLabel: string;
}) {
  const option = useMemo(() => {
    if (days.length === 0) return null;
    const withYear = days[0].day.slice(0, 4) !== days.at(-1)!.day.slice(0, 4);
    const totals = days.map((entry) => [...entry.counts.values()].reduce((sum, value) => sum + value, 0));
    const lastIndex = series.length - 1;
    return {
      animationDuration: 400,
      legend: { ...LEGEND_STYLE },
      grid: { left: 16, right: 16, top: 24, bottom: 48, containLabel: true },
      tooltip: {
        ...TOOLTIP_STYLE,
        axisPointer: { type: "shadow" as const },
        formatter: (params: Array<{ marker: string; seriesName: string; value: number; dataIndex: number }>) => {
          const index = params[0]?.dataIndex ?? 0;
          const day = days[index].day;
          const rows = params.filter((item) => item.value > 0).map((item) => tooltipRow(item.marker, item.seriesName, formatChartCount(item.value)));
          return `<b>${periodTitle(day, grain, today)}</b>${tooltipRow("", `${unit} added`, formatChartCount(totals[index]))}${rows.join("")}`;
        },
      },
      xAxis: {
        type: "category",
        data: days.map((entry) => periodLabel(entry.day, grain, today, withYear)),
        axisTick: { show: false },
        axisLine: { lineStyle: { color: "#cbd5e1" } },
        axisLabel: { ...AXIS_LABEL_STYLE, hideOverlap: true },
      },
      yAxis: {
        type: "value",
        min: 0,
        ...niceAxisScale(Math.max(1, ...totals) * 1.1, true),
        axisLabel: { ...AXIS_LABEL_STYLE, formatter: (value: number) => formatChartCount(value) },
        splitLine: { lineStyle: GRID_LINE_STYLE },
      },
      series: series.map((item, index) => ({
        name: item.name,
        type: "bar",
        stack: "added",
        barMaxWidth: 28,
        data: days.map((entry) => entry.counts.get(item.key) ?? 0),
        itemStyle: { color: item.color, borderColor: "#fff", borderWidth: 1, borderRadius: index === lastIndex ? [4, 4, 0, 0] : 0 },
      })),
    };
  }, [days, grain, series, today, unit]);
  return <EChart option={option} ariaLabel={ariaLabel} height={320} />;
}

export type WaitingRow = { label: string; n: number; stuck: number };

/** Còn đang làm ở mỗi stage: phần kẹt (quá N ngày) màu đỏ nối tiếp phần còn lại. */
export function WaitingChart({ rows, unit, stuckLabel, ariaLabel }: { rows: WaitingRow[]; unit: string; stuckLabel: string; ariaLabel: string }) {
  const option = useMemo(() => {
    if (rows.length === 0) return null;
    const max = Math.max(1, ...rows.map((row) => row.n));
    return {
      animationDuration: 400,
      legend: { ...LEGEND_STYLE },
      grid: { left: 16, right: 48, top: 8, bottom: 44, containLabel: true },
      tooltip: {
        ...TOOLTIP_STYLE,
        axisPointer: { type: "shadow" as const },
        formatter: (params: Array<{ dataIndex: number }>) => {
          const row = rows[params[0]?.dataIndex ?? 0];
          return `<b>${escapeHtml(row.label)}</b>${tooltipRow("", unit, formatChartCount(row.n))}${tooltipRow("", stuckLabel, formatChartCount(row.stuck))}`;
        },
      },
      xAxis: { type: "value", min: 0, ...niceAxisScale(max * 1.1, true), axisLabel: { ...AXIS_LABEL_STYLE }, splitLine: { lineStyle: GRID_LINE_STYLE } },
      yAxis: {
        type: "category",
        inverse: true,
        data: rows.map((row) => row.label),
        axisTick: { show: false },
        axisLine: { lineStyle: { color: "#cbd5e1" } },
        axisLabel: { ...AXIS_LABEL_STYLE, width: 220, overflow: "truncate" as const },
      },
      series: [
        { name: "Moving", type: "bar", stack: "n", data: rows.map((row) => row.n - row.stuck), itemStyle: { color: "#2a78d6" }, barMaxWidth: 18 },
        {
          name: stuckLabel,
          type: "bar",
          stack: "n",
          data: rows.map((row) => row.stuck),
          itemStyle: { color: "#d03b3b", borderRadius: [0, 4, 4, 0] },
          barMaxWidth: 18,
          label: { show: true, position: "right", color: "#0f172a", fontSize: 12, formatter: (params: { dataIndex: number }) => formatChartCount(rows[params.dataIndex].n) },
        },
      ],
    };
  }, [rows, unit, stuckLabel]);
  return <EChart option={option} ariaLabel={ariaLabel} height={Math.max(180, rows.length * 30 + 64)} />;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}
