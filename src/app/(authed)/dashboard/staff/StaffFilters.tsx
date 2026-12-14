"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ENROLLMENT_PROGRAMS, type EnrollmentProgram } from "@/lib/enrollment/types";
import { formatRange, STAFF_DATE_PRESET_LABELS, isDayKey } from "@/lib/staff-performance/dates";
import type { StaffDatePreset, StaffDateRange, StaffView } from "@/lib/staff-performance/types";
import { useDashboardNavigation } from "../../_dashboard-shared/DashboardNavigationState";
import { PROGRAM_LABELS } from "./staff-ui";

const PRESETS: Exclude<StaffDatePreset, "custom">[] = ["today", "yesterday", "last7", "last30", "thisMonth", "lastMonth", "all"];

function useOutsideClose(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && ref.current?.contains(event.target)) return;
      close();
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, close]);
  return ref;
}

function Dropdown({
  label,
  title,
  width = "18rem",
  wide = false,
  children,
  open,
  setOpen,
}: {
  label: string;
  title: string;
  width?: string;
  wide?: boolean;
  children: ReactNode;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const ref = useOutsideClose(open, () => setOpen(false));
  return (
    <div ref={ref} className={`relative ${wide ? "dashboard-filter-wide" : ""}`}>
      <button type="button" onClick={() => setOpen(!open)} className="dashboard-filter-button min-w-[11rem]" aria-expanded={open}>
        <span className="truncate">{label}</span>
        <span className="text-[#667085]" aria-hidden="true">
          ▾
        </span>
      </button>
      {open ? (
        <div className="dashboard-filter-menu absolute right-0 z-30 mt-2.5 p-3.5 max-md:left-0 max-md:right-auto" style={{ width: `min(${width}, calc(100vw - 1rem))` }}>
          <div className="dashboard-filter-title mb-2.5">{title}</div>
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** Đổi tham số URL (server lấy lại số) và hiện khung chờ. */
function useUrlFilter() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const beginNavigation = useDashboardNavigation();
  return (update: (params: URLSearchParams) => void) => {
    const params = new URLSearchParams(searchParams.toString());
    update(params);
    const query = params.toString();
    const next = query ? `${pathname}?${query}` : pathname;
    const current = searchParams.toString() ? `${pathname}?${searchParams.toString()}` : pathname;
    if (next === current) return;
    beginNavigation();
    router.push(next);
  };
}

export function StaffDateFilter({ range, today }: { range: StaffDateRange; today: string }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const push = useUrlFilter();

  function choose(preset: Exclude<StaffDatePreset, "custom">) {
    setOpen(false);
    push((params) => {
      params.delete("from");
      params.delete("to");
      if (preset === "all") params.delete("range");
      else params.set("range", preset);
    });
  }

  function applyCustom() {
    if (!isDayKey(from) || !isDayKey(to)) return;
    setOpen(false);
    const [start, end] = from <= to ? [from, to] : [to, from];
    push((params) => {
      params.set("range", "custom");
      params.set("from", start);
      params.set("to", end);
    });
  }

  return (
    <Dropdown label={formatRange(range)} title="Date (Texas time)" width="20rem" wide open={open} setOpen={(next) => {
      setFrom(range.from);
      setTo(range.to);
      setOpen(next);
    }}>
      <div className="grid grid-cols-2 gap-1.5">
        {PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => choose(preset)}
            className={`rounded-md px-2.5 py-1.5 text-left text-sm font-semibold transition ${
              range.preset === preset ? "bg-[#1f5b96] text-white" : "text-slate-700 hover:bg-slate-100"
            }`}
          >
            {STAFF_DATE_PRESET_LABELS[preset]}
          </button>
        ))}
      </div>
      <div className="mt-3 border-t border-slate-200 pt-3">
        <div className="mb-2 text-xs font-semibold text-slate-500">{STAFF_DATE_PRESET_LABELS.custom}</div>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-slate-500">
            From
            <input type="date" max={today} value={from} onChange={(event) => setFrom(event.target.value)} className="dashboard-filter-input mt-1 !h-9 !text-sm" />
          </label>
          <label className="text-xs text-slate-500">
            To
            <input type="date" max={today} value={to} onChange={(event) => setTo(event.target.value)} className="dashboard-filter-input mt-1 !h-9 !text-sm" />
          </label>
        </div>
      </div>
      <div className="dashboard-filter-footer mt-3">
        <button type="button" onClick={() => setOpen(false)} className="dashboard-filter-action ml-auto">
          Cancel
        </button>
        <button type="button" onClick={applyCustom} className="dashboard-filter-action">
          Apply
        </button>
      </div>
    </Dropdown>
  );
}

export function StaffProgramFilter({ program }: { program: EnrollmentProgram | null }) {
  const [open, setOpen] = useState(false);
  const push = useUrlFilter();
  const options: Array<{ value: EnrollmentProgram | null; label: string }> = [
    { value: null, label: "All programs" },
    ...ENROLLMENT_PROGRAMS.map((value) => ({ value, label: PROGRAM_LABELS[value] })),
  ];
  return (
    <Dropdown label={program ? PROGRAM_LABELS[program] : "All programs"} title="Enrollment program" width="14rem" open={open} setOpen={setOpen}>
      {options.map((option) => (
        <label key={option.label} className="dashboard-filter-option">
          <input
            type="radio"
            name="staff-program"
            checked={program === option.value}
            onChange={() => {
              setOpen(false);
              push((params) => {
                if (option.value) params.set("program", option.value);
                else params.delete("program");
              });
            }}
            className="dashboard-filter-checkbox"
          />
          <span className="truncate">{option.label}</span>
        </label>
      ))}
    </Dropdown>
  );
}

export function StaffPersonFilter({
  people,
  selected,
  onChange,
}: {
  people: Array<{ email: string; name: string }>;
  selected: string | null;
  onChange: (email: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? people.filter((person) => person.name.toLowerCase().includes(needle)) : people;
  }, [people, query]);
  const selectedName = people.find((person) => person.email === selected)?.name;

  function choose(email: string | null) {
    setOpen(false);
    setQuery("");
    onChange(email);
  }

  return (
    <Dropdown label={selectedName ?? "All staff"} title="Staff" width="18rem" open={open} setOpen={setOpen}>
      <input
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search a name"
        className="dashboard-filter-input mb-2 !h-9 !text-sm"
      />
      <div className="max-h-72 overflow-auto pr-1">
        <label className="dashboard-filter-option">
          <input type="radio" name="staff-person" checked={selected === null} onChange={() => choose(null)} className="dashboard-filter-checkbox" />
          <span className="truncate font-semibold">All staff</span>
        </label>
        {visible.map((person) => (
          <label key={person.email} className="dashboard-filter-option">
            <input type="radio" name="staff-person" checked={selected === person.email} onChange={() => choose(person.email)} className="dashboard-filter-checkbox" />
            <span className="truncate">{person.name}</span>
          </label>
        ))}
        {visible.length === 0 ? <div className="px-2 py-4 text-center text-sm text-slate-500">No one matches.</div> : null}
      </div>
    </Dropdown>
  );
}

const VIEWS: Array<{ value: StaffView; label: string }> = [
  { value: "overall", label: "Overall" },
  { value: "task", label: "Task" },
  { value: "enrollment", label: "Enrollment" },
];

/** Ba tab Overall / Task / Enrollment, cùng kiểu với DashboardViewSwitch (Agent / Company). */
export function StaffViewSwitch({ view, onChange }: { view: StaffView; onChange: (view: StaffView) => void }) {
  return (
    <div className="inline-flex h-9 shrink-0 overflow-hidden rounded-lg border border-slate-300 bg-white p-0.5 shadow-sm">
      {VIEWS.map((item) => (
        <button
          key={item.value}
          type="button"
          aria-pressed={view === item.value}
          onClick={() => onChange(item.value)}
          className={`inline-flex min-w-[104px] items-center justify-center rounded-md px-3 text-sm font-semibold transition ${
            view === item.value ? "bg-[#1f5b96] text-white shadow-sm" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

const STUCK_DAYS = [1, 3, 7, 10, 14, 30];

function daysLabel(days: number) {
  return `${days} ${days === 1 ? "day" : "days"}`;
}

/** Kẹt = nằm ở một stage quá N ngày. Đổi ngay trên trang, không tải lại số. */
export function StaffStuckFilter({ days, defaultDays, onChange }: { days: number; defaultDays: number; onChange: (days: number) => void }) {
  const [open, setOpen] = useState(false);
  const options = STUCK_DAYS.includes(days) ? STUCK_DAYS : [...STUCK_DAYS, days].sort((a, b) => a - b);
  return (
    <Dropdown label={`Stuck: over ${daysLabel(days)}`} title="Stuck = in one stage for more than" width="16rem" open={open} setOpen={setOpen}>
      {options.map((value) => (
        <label key={value} className="dashboard-filter-option">
          <input
            type="radio"
            name="staff-stuck"
            checked={days === value}
            onChange={() => {
              setOpen(false);
              onChange(value);
            }}
            className="dashboard-filter-checkbox"
          />
          <span className="truncate">
            {daysLabel(value)}
            {value === defaultDays ? <span className="text-slate-400"> · same as Enrollment Overview</span> : null}
          </span>
        </label>
      ))}
    </Dropdown>
  );
}
