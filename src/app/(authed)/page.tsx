import { getSupabaseAdmin } from "@/lib/supabase";
import type { Entry } from "@/lib/domain/entry.types";
import { can } from "@/lib/rbac/client";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { requirePermission } from "@/lib/rbac/server";
import { buildVisibleEntriesFilter } from "@/lib/agent-name";
import { fetchRegistrationEntries } from "@/lib/registration/queries";
import EntryGrid from "./customer-registration/health/EntryGrid";
import { PhoneHomeRedirect } from "./_components/PhoneHomeRedirect";

export const dynamic = "force-dynamic";

export default async function Home() {
  const session = await requirePermission(
    PERMISSIONS.CUSTOMER_REGISTRATION_HEALTH
  );
  const email = session!.user!.email!;
  const canViewAll = can(
    session.user.permissions,
    PERMISSIONS.CUSTOMER_REGISTRATION_VIEW_ALL
  );

  const initialHistory = await fetchRegistrationEntries<Entry>(
    "health_entries",
    canViewAll ? undefined : buildVisibleEntriesFilter(email, session.user.name),
  );
  const agentOptions = await fetchHealthAgentNames();

  return (
    <div className="px-8 py-8 max-md:px-3 max-md:py-4">
      <PhoneHomeRedirect permissions={session.user.permissions ?? []} />
      <header className="mb-6">
        <h1 className="text-2xl font-semibold text-[#16233a]">
          Health Enrollment
        </h1>
        <p className="mt-1 text-sm text-[#667085]">
          Manage client insurance enrollments. Data is securely tracked and synced to centralized records.
        </p>
      </header>
      <EntryGrid agentOptions={agentOptions} initialHistory={initialHistory} />
    </div>
  );
}

async function fetchHealthAgentNames() {
  const supabase = getSupabaseAdmin();
  const names = new Set<string>();
  const pageSize = 1000;

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from("health_mart")
      .select("agent")
      .order("agent", { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) throw new Error(error.message);

    for (const row of (data ?? []) as { agent: string | null }[]) {
      const name = row.agent?.trim();
      if (name) names.add(name);
    }

    if (!data || data.length < pageSize) break;
  }

  return [...names].sort((a, b) => a.localeCompare(b));
}
