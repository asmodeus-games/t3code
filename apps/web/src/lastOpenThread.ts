import type { RouterHistory } from "@tanstack/react-router";

import { resolveThreadRouteTarget } from "./threadRoutes";

const LAST_OPEN_THREAD_STORAGE_KEY = "t3code:last-open-thread:v1";

interface ThreadRouter {
  readonly state: {
    readonly location: { readonly pathname: string };
    readonly matches: readonly { readonly params: object }[];
  };
  readonly subscribe: (event: "onResolved", listener: () => void) => () => void;
}

/**
 * Opens the app on the chat or draft that was open when it closed. Only for a start without a
 * page of its own; a chat that is gone by now leads home, like any other link to it.
 */
export function restoreLastOpenThread(history: RouterHistory, storage: Storage): void {
  if (history.location.pathname !== "/" || history.location.search !== "") return;
  try {
    const pathname = storage.getItem(LAST_OPEN_THREAD_STORAGE_KEY);
    if (pathname !== null && /^\/[^/]+\/[^/]+$/.test(pathname)) history.replace(pathname);
  } catch {
    // Storage can be blocked; the app then starts on its home page.
  }
}

/** Remembers the open chat or draft. Pages such as settings keep the one opened before them. */
export function rememberOpenThread(router: ThreadRouter, storage: Storage): () => void {
  return router.subscribe("onResolved", () => {
    if (!resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {})) return;
    try {
      storage.setItem(LAST_OPEN_THREAD_STORAGE_KEY, router.state.location.pathname);
    } catch {
      // Blocked or full storage only costs the next start its place.
    }
  });
}
