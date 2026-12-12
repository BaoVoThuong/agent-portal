import { DashboardViewSkeleton } from "../../_dashboard-shared/DashboardViewSkeleton";

export default function StaffPerformanceLoading() {
  return (
    <div className="min-h-screen bg-slate-50 px-6 py-8 md:px-10">
      <div className="mx-auto max-w-[1536px]">
        <header className="mb-6">
          <div className="h-8 w-72 animate-pulse rounded bg-[#e5eaf1]" />
          <div className="mt-3 h-4 w-96 animate-pulse rounded bg-[#e5eaf1]" />
        </header>
        <DashboardViewSkeleton />
      </div>
    </div>
  );
}
