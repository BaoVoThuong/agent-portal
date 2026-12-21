"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { isPhoneViewport } from "@/lib/use-is-phone";
import { canAny } from "@/lib/rbac/client";
import { PERMISSIONS } from "@/lib/rbac/permissions";

const SESSION_KEY = "agent-portal:phone-home-redirected";

/**
 * The portal opens on the Customer Registration grid, a spreadsheet that is the
 * hardest screen to use on a phone. On a phone the FIRST page of a tab goes to
 * the list the person uses most instead. Only once per tab: tapping
 * "Customer Registration › Health" in the menu later still opens the grid.
 * Lives with the Sidebar, which also reads every module's permissions; a page
 * may only use its own module's (src/lib/rbac/module-boundaries.test.ts).
 */
export function PhoneHomeRedirect({ permissions }: { permissions: string[] }) {
  const router = useRouter();
  const href = phoneHomeHref(permissions);
  useEffect(() => {
    if (!href) return;
    try {
      if (window.sessionStorage.getItem(SESSION_KEY)) return;
      window.sessionStorage.setItem(SESSION_KEY, "1");
    } catch {
      return;
    }
    if (isPhoneViewport()) router.replace(href);
  }, [href, router]);
  return null;
}

/** First list in menu order that the person can open, or null to stay. */
function phoneHomeHref(permissions: string[]): string | null {
  if (canAny(permissions, [PERMISSIONS.TASK_MANAGE, PERMISSIONS.TASK_WORK])) {
    return "/enrollment?program=aca";
  }
  if (canAny(permissions, [PERMISSIONS.LEAD_MANAGE, PERMISSIONS.LEAD_WORK])) {
    return "/tasks/leads";
  }
  return null;
}
