import { useSyncExternalStore } from "react";

/**
 * A phone: a narrow screen (portrait), or a short touch screen (a phone turned
 * sideways is 667–932px wide but only ~320–430px tall). Same condition as the
 * `max-md:` variant redefined in globals.css and the phone `@media` rules in
 * the .css files — change all of them together.
 */
export const PHONE_QUERY = "(max-width: 767px), (pointer: coarse) and (max-height: 500px)";

function subscribe(onChange: () => void) {
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** Same breakpoint as Tailwind's `max-md:`. The server always renders the desktop layout. */
export function useIsPhone(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(PHONE_QUERY).matches,
    () => false,
  );
}

/** For event handlers that run outside React rendering. */
export function isPhoneViewport(): boolean {
  return typeof window !== "undefined" && window.matchMedia(PHONE_QUERY).matches;
}
