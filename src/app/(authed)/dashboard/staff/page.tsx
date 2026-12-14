import { businessDateKey } from "@/lib/tasks/business-date";
import { ENROLLMENT_PROGRAMS, type EnrollmentProgram } from "@/lib/enrollment/types";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { requireAnyPermission } from "@/lib/rbac/server";
import { buildTaskActor } from "@/lib/tasks/access";
import { fetchStaffSnapshot } from "@/lib/staff-performance/data";
import { parseStaffDateRange } from "@/lib/staff-performance/dates";
import { DashboardNavigationProvider } from "../../_dashboard-shared/DashboardNavigationState";
import { StaffPerformanceDashboard } from "./StaffPerformanceDashboard";

export const dynamic = "force-dynamic";

type StaffPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function single(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value)?.trim() || undefined;
}

export default async function StaffPerformancePage({ searchParams }: StaffPageProps) {
  const session = await requireAnyPermission([PERMISSIONS.STAFF_DASHBOARD_VIEW]);
  const params = searchParams ? await searchParams : {};
  const now = new Date();
  const today = businessDateKey(now);
  const range = parseStaffDateRange({ range: single(params.range), from: single(params.from), to: single(params.to) }, today);
  const programParam = single(params.program);
  const program = (ENROLLMENT_PROGRAMS as readonly string[]).includes(programParam ?? "") ? (programParam as EnrollmentProgram) : null;
  const snapshot = await fetchStaffSnapshot({ range, program, today, now, viewer: buildTaskActor(session.user.permissions, session.user.email ?? "") });

  return (
    <DashboardNavigationProvider>
      <div className="min-h-screen bg-slate-50 px-6 py-8 text-slate-900 md:px-10">
        <div className="mx-auto max-w-[1536px]">
          <header className="mb-6">
            <h1 className="text-3xl font-bold tracking-tight text-slate-900">Task Tracking</h1>
            <p className="mt-2 text-sm text-slate-500 max-md:hidden">
              Tasks and enrollments added in the period you pick: where they are now, and who worked them.
            </p>
          </header>
          <StaffPerformanceDashboard
            key={`${range.from}:${range.to}:${program ?? "all"}`}
            initialStaff={single(params.staff)?.toLowerCase() ?? null}
            initialView={single(params.view)}
            initialStuck={single(params.stuck)}
            snapshot={snapshot}
          />
        </div>
      </div>
    </DashboardNavigationProvider>
  );
}
