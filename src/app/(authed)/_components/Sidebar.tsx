"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useMobileNav } from "./MobileNav";
import styles from "./sidebar.module.css";
import { can, canAny } from "@/lib/rbac/client";
import { PERMISSIONS } from "@/lib/rbac/permissions";

type SidebarProps = {
  permissions?: string[];
};

type MenuItem = {
  href?: string;
  label?: string;
  title?: string;
  activePath?: string;
  activeQuery?: Record<string, string>;
  permission?: string;
  anyPermission?: string[];
  children?: MenuItem[];
};

const menuData: MenuItem[] = [
  {
    title: "Customer Registration",
    anyPermission: [
      PERMISSIONS.CUSTOMER_REGISTRATION_HEALTH,
      PERMISSIONS.CUSTOMER_REGISTRATION_PC,
    ],
    children: [
      {
        href: "/",
        label: "Health",
        permission: PERMISSIONS.CUSTOMER_REGISTRATION_HEALTH,
      },
      {
        href: "/customer-registration/pc",
        label: "P&C",
        permission: PERMISSIONS.CUSTOMER_REGISTRATION_PC,
      },
    ],
  },
  {
    title: "Automation Tool",
    anyPermission: [
      PERMISSIONS.AUTOMATION_HEALTH_STATEMENT,
      PERMISSIONS.AUTOMATION_PC_STATEMENT,
    ],
    children: [
      {
        href: "/automation/health-statement",
        label: "Health Statement",
        permission: PERMISSIONS.AUTOMATION_HEALTH_STATEMENT,
      },
      {
        href: "/automation/pc-statement",
        label: "P&C Statement",
        permission: PERMISSIONS.AUTOMATION_PC_STATEMENT,
      },
    ],
  },
  {
    title: "Dashboard",
    anyPermission: [
      PERMISSIONS.AGENT_DASHBOARD_HEALTH,
      PERMISSIONS.AGENT_DASHBOARD_PC,
      PERMISSIONS.COMPANY_DASHBOARD_HEALTH,
      PERMISSIONS.COMPANY_DASHBOARD_PC,
      PERMISSIONS.STAFF_DASHBOARD_VIEW,
    ],
    children: [
      {
        href: "/dashboard/health",
        label: "Health",
        anyPermission: [
          PERMISSIONS.AGENT_DASHBOARD_HEALTH,
          PERMISSIONS.COMPANY_DASHBOARD_HEALTH,
        ],
      },
      {
        href: "/dashboard/pc",
        label: "P&C",
        anyPermission: [
          PERMISSIONS.AGENT_DASHBOARD_PC,
          PERMISSIONS.COMPANY_DASHBOARD_PC,
        ],
      },
      {
        href: "/dashboard/staff",
        label: "Staff Performance",
        anyPermission: [PERMISSIONS.STAFF_DASHBOARD_VIEW],
      },
    ],
  },
  {
    title: "Task Management",
    // Nới sang cả quyền lead: Lead Management nay nằm trong nhóm này, và hai tài
    // khoản trên production CHỈ có quyền lead. Giữ nguyên điều kiện cũ là hai
    // người đó mất luôn màn hình họ dùng hằng ngày — mất IM LẶNG, vì menu chỉ
    // đơn giản không hiện ra.
    // Provider List cũng nằm ở đây (2026-10-03) — người chỉ có quyền Provider
    // phải thấy nhóm này, nếu không họ mất lối vào màn hình đó.
    anyPermission: [
      PERMISSIONS.TASK_MANAGE,
      PERMISSIONS.TASK_WORK,
      PERMISSIONS.LEAD_MANAGE,
      PERMISSIONS.LEAD_WORK,
      PERMISSIONS.AUTOMATION_PROVIDER_FINDER,
      PERMISSIONS.AUTOMATION_PROVIDER_MANAGE,
      // State Licensing Map (2026-11-14) cũng nằm ở đây: người chỉ có quyền
      // licensing phải thấy nhóm này.
      PERMISSIONS.HEALTH_LICENSING_VIEW,
      PERMISSIONS.HEALTH_LICENSING_MANAGE,
    ],
    children: [
      {
        href: "/tasks",
        label: "Health Customer Service",
        anyPermission: [PERMISSIONS.TASK_MANAGE, PERMISSIONS.TASK_WORK],
      },
      {
        href: "/enrollment?program=aca",
        label: "Health ACA Enrollment",
        activePath: "/enrollment",
        activeQuery: { program: "aca" },
        anyPermission: [PERMISSIONS.TASK_MANAGE, PERMISSIONS.TASK_WORK],
      },
      {
        href: "/enrollment?program=medicare",
        label: "Health Medicare Enrollment",
        activePath: "/enrollment",
        activeQuery: { program: "medicare" },
        anyPermission: [PERMISSIONS.TASK_MANAGE, PERMISSIONS.TASK_WORK],
      },
      {
        href: "/enrollment?program=medicaid",
        label: "Health Medicaid Enrollment",
        activePath: "/enrollment",
        activeQuery: { program: "medicaid" },
        anyPermission: [PERMISSIONS.TASK_MANAGE, PERMISSIONS.TASK_WORK],
      },
      {
        href: "/enrollment?program=other_service",
        label: "Health Other Service Enrollment",
        activePath: "/enrollment",
        activeQuery: { program: "other_service" },
        anyPermission: [PERMISSIONS.TASK_MANAGE, PERMISSIONS.TASK_WORK],
      },
      {
        href: "/tasks/leads",
        label: "Lead Management",
        activePath: "/tasks/leads",
        anyPermission: [PERMISSIONS.LEAD_MANAGE, PERMISSIONS.LEAD_WORK],
      },
      {
        // Provider Finder không còn mục riêng: nó đã là tab "Finder Tool" bên
        // trong Provider List, dùng chung một bộ dữ liệu và một bộ lọc. Chuyển từ
        // Automation Tool sang đây 2026-10-03.
        href: "/tasks/providers",
        label: "Provider List",
        activePath: "/tasks/providers",
        // Manage bao gồm Work, như Task / Lead.
        anyPermission: [PERMISSIONS.AUTOMATION_PROVIDER_FINDER, PERMISSIONS.AUTOMATION_PROVIDER_MANAGE],
      },
      {
        href: "/health/licensing",
        label: "State Licensing Map",
        anyPermission: [PERMISSIONS.HEALTH_LICENSING_VIEW, PERMISSIONS.HEALTH_LICENSING_MANAGE],
      },
      {
        // MỘT mục cho mọi bảng. Mỗi người chỉ thấy bảng mình quản — người chỉ
        // có quyền Provider List - Manage chỉ thấy Provider List; xem
        // configScopesFor ở lib/table-config. Quyền Provider Finder một mình
        // không còn đủ: đổi cột là việc của tầng Manage.
        href: "/config",
        label: "Table Configuration",
        anyPermission: [
          PERMISSIONS.TASK_MANAGE,
          PERMISSIONS.LEAD_MANAGE,
          PERMISSIONS.AUTOMATION_PROVIDER_MANAGE,
          // Sản phẩm + hãng của State Licensing Map (2026-11-14).
          PERMISSIONS.HEALTH_LICENSING_MANAGE,
        ],
      },
    ],
  },
  {
    href: "/time-off",
    label: "Time Off",
    anyPermission: [PERMISSIONS.TIME_OFF_USER, PERMISSIONS.TIME_OFF_ADMIN],
  },
  {
    title: "Account Management",
    anyPermission: [PERMISSIONS.ACCOUNT_MANAGER, PERMISSIONS.ROLE_MANAGER, PERMISSIONS.SLACK_BOT_MANAGE],
    children: [
      {
        href: "/account-manager",
        label: "Account Manager",
        permission: PERMISSIONS.ACCOUNT_MANAGER,
      },
      {
        href: "/role-manager",
        label: "Role Manager",
        permission: PERMISSIONS.ROLE_MANAGER,
      },
      {
        href: "/slack-bot",
        label: "Slack Bot",
        permission: PERMISSIONS.SLACK_BOT_MANAGE,
      },
    ],
  },
];

function hasItemAccess(item: MenuItem, permissions: string[]) {
  if (item.permission) return can(permissions, item.permission);
  if (item.anyPermission) return canAny(permissions, item.anyPermission);
  return true;
}

/** The one sidebar group that owns the current route, if there is one. */
function groupForPath(pathname: string): string | null {
  if (pathname === "/" || pathname.startsWith("/customer-registration")) {
    return "Customer Registration";
  }
  if (pathname.startsWith("/automation")) return "Automation Tool";
  if (
    pathname.startsWith("/dashboard") ||
    pathname.startsWith("/sales-dashboard")
  ) {
    return "Dashboard";
  }
  if (
    pathname.startsWith("/health") ||
    pathname.startsWith("/tasks") ||
    pathname.startsWith("/enrollment") ||
    pathname.startsWith("/config")
  ) {
    return "Task Management";
  }
  if (
    pathname.startsWith("/account-manager") ||
    pathname.startsWith("/role-manager") ||
    pathname.startsWith("/slack-bot") ||
    pathname.startsWith("/management")
  ) {
    return "Account Management";
  }
  return null;
}

export default function Sidebar({
  permissions = [],
}: SidebarProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { open: mobileOpen, closeNav } = useMobileNav();
  const [dropdownState, setDropdownState] = useState(() => ({
    pathname,
    openDropdown: groupForPath(pathname),
  }));

  // Route đổi bằng Link/back/forward thì nhóm chứa route mới là nhóm DUY NHẤT
  // được mở. Có ý dùng payload server hiện tại để suy ra state ở đây, thay vì
  // setState trong effect (React lint chặn vì nó tạo thêm một render).
  const openDropdown =
    dropdownState.pathname === pathname
      ? dropdownState.openDropdown
      : groupForPath(pathname);
  const menuItems = menuData
    .map((item) => {
      if (!item.children) return item;
      return {
        ...item,
        children: item.children.filter((child) => hasItemAccess(child, permissions)),
      };
    })
    .filter((item) => {
      if (item.children) return item.children.length > 0;
      return hasItemAccess(item, permissions);
    });

  const toggleDropdown = (title: string) => {
    setDropdownState((current) => {
      const currentOpenDropdown =
        current.pathname === pathname
          ? current.openDropdown
          : groupForPath(pathname);
      return {
        pathname,
        openDropdown: currentOpenDropdown === title ? null : title,
      };
    });
  };

  // Every leaf, so a nested route can outrank its parent below.
  const leafItems = menuItems.flatMap((item) => item.children ?? [item]);

  const matchesPath = (item: MenuItem) => {
    if (!item.href) return false;
    const activePath = item.activePath ?? item.href.split("?")[0];
    return activePath === "/"
      ? pathname === "/"
      : pathname === activePath || pathname.startsWith(`${activePath}/`);
  };

  const isActiveItem = (item: MenuItem) => {
    if (!item.href) return false;
    const activePath = item.activePath ?? item.href.split("?")[0];
    if (!matchesPath(item)) return false;

    // An active entry renders as a <span>, not a <Link>. So a parent path that
    // also matches a deeper route would go unclickable while you are on that
    // deeper route: standing on /tasks/leads, "Health Customer Service" matches
    // /tasks/... too and would stop being a link, leaving no way back to the
    // task list. The most specific match wins.
    const deeperMatch = leafItems.some((other) => {
      if (other === item || !other.href) return false;
      const otherPath = other.activePath ?? other.href.split("?")[0];
      return otherPath.length > activePath.length && matchesPath(other);
    });
    if (deeperMatch) return false;

    if (!item.activeQuery) return true;
    return Object.entries(item.activeQuery).every(([key, value]) => {
      const current = searchParams.get(key);
      return current === value || (!current && key === "program" && value === "aca");
    });
  };

  return (
    <>
    {mobileOpen && (
      <button
        type="button"
        className={styles.backdrop}
        aria-label="Close menu"
        onClick={closeNav}
      />
    )}
    <aside className={`${styles.sidebar} ${mobileOpen ? styles.sidebarOpen : ""}`}>
      <div className={styles.logoWrap}>
        <Image
          className={styles.logo}
          src="/image/page_logo.png"
          alt="EPS"
          width={400}
          height={140}
          priority
        />
        <button
          type="button"
          className={styles.closeButton}
          aria-label="Close menu"
          onClick={closeNav}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* A link to the same path with another query (Enrollment programs) does
          not change the route, so closing here covers every link. */}
      <nav
        className={styles.nav}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest("a")) closeNav();
        }}
      >
        {menuItems.map((item, idx) => {
          if (item.children && item.title) {
            const isOpen = openDropdown === item.title;
            return (
              <div key={item.title} className="mb-1 flex flex-col">
                <button
                  onClick={() => toggleDropdown(item.title ?? "")}
                  className={`${styles.navItem} flex w-full items-center justify-between text-left font-semibold`}
                  type="button"
                  aria-expanded={isOpen}
                >
                  {item.title}
                  <svg
                    className={`h-4 w-4 transition-transform ${
                      isOpen ? "rotate-180" : ""
                    }`}
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="2"
                      d="M19 9l-7 7-7-7"
                    />
                  </svg>
                </button>
                {isOpen && (
                  <div className="ml-4 mt-1 flex flex-col space-y-1 border-l border-white/10 pl-2">
                    {item.children.map((child) => {
                      const isActive = isActiveItem(child);
                      if (isActive) {
                        return (
                          <span
                            key={child.label}
                            className={`${styles.navItem} ${styles.active} py-2 text-sm`}
                            aria-current="page"
                          >
                            {child.label}
                          </span>
                        );
                      }
                      return (
                        <Link
                          key={child.label}
                          href={child.href ?? "#"}
                          className={`${styles.navItem} py-2 text-sm`}
                        >
                          {child.label}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          }

          const active = isActiveItem(item);
          if (active) {
            return (
              <span
                key={item.href ?? idx}
                className={`${styles.navItem} ${styles.active}`}
                aria-current="page"
              >
                {item.label}
              </span>
            );
          }
          // Keep Next's default prefetch so dynamic pages stop at their loading boundary.
          return (
            <Link
              key={item.href ?? idx}
              href={item.href ?? "#"}
              className={styles.navItem}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
    </aside>
    </>
  );
}
