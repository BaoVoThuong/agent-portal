"use client";

import type { CSSProperties, ReactNode, RefObject } from "react";
import { X } from "lucide-react";
import { useIsPhone } from "@/lib/use-is-phone";

/**
 * The box a portal menu opened by `useAnchoredMenu` sits in. On a computer it is
 * the usual popover under its button. On a phone it is a sheet from the bottom
 * with a dimmed page behind it: a popover pinned under a button runs off a
 * narrow screen and its rows are too small for a thumb. Tapping the dimmed page
 * closes it, because `useAnchoredMenu` closes on a pointerdown outside the menu.
 */
export function AnchoredMenuSurface({
  menuRef,
  menuStyle,
  className,
  title,
  onClose,
  children,
}: {
  menuRef: RefObject<HTMLDivElement | null>;
  menuStyle: CSSProperties;
  /** The popover's classes on a computer. */
  className: string;
  /** The sheet's heading on a phone. */
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const isPhone = useIsPhone();
  if (!isPhone) {
    return (
      <div ref={menuRef} style={menuStyle} className={className}>
        {children}
      </div>
    );
  }
  return (
    <>
      <div
        aria-hidden="true"
        className="fixed inset-0 z-[119] bg-[#091e42]/40"
        onClick={(event) => event.stopPropagation()}
      />
      <div
        ref={menuRef}
        className="fixed inset-x-0 bottom-0 z-[120] flex max-h-[75dvh] flex-col overflow-hidden rounded-t-2xl bg-white px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 shadow-[0_-8px_24px_rgba(9,30,66,0.18)]"
      >
        <div className="flex h-11 shrink-0 items-center justify-between gap-2 pl-1">
          <span className="min-w-0 truncate text-[15px] font-semibold text-[#172b4d]">{title}</span>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#44546f] active:bg-[#f4f5f7]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </div>
    </>
  );
}
