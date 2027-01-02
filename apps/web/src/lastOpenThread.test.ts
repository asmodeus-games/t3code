import { createMemoryHistory } from "@tanstack/react-router";
import { expect, it } from "vite-plus/test";

import { rememberOpenThread, restoreLastOpenThread } from "./lastOpenThread";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => void values.set(key, value),
  };
}

/** Visits each page in turn, as one run of the app does. */
function visit(storage: Storage, pages: readonly (readonly [string, object])[]) {
  let resolved = () => {};
  const state = { location: { pathname: "/" }, matches: [{ params: {} }] };
  rememberOpenThread(
    {
      state,
      subscribe: (_event, listener) => {
        resolved = listener;
        return () => {};
      },
    },
    storage,
  );
  for (const [pathname, params] of pages) {
    state.location = { pathname };
    state.matches = [{ params }];
    resolved();
  }
}

function startAt(storage: Storage, url: string) {
  const history = createMemoryHistory({ initialEntries: [url] });
  restoreLastOpenThread(history, storage);
  return history.location.href;
}

const first = ["/server/mcp%3Aone", { environmentId: "server", threadId: "mcp:one" }] as const;
const second = ["/server/two", { environmentId: "server", threadId: "two" }] as const;
const draft = ["/draft/d1", { draftId: "d1" }] as const;

it("starts on the chat that was open last, also after visiting settings", () => {
  const storage = memoryStorage();
  expect(startAt(storage, "/")).toBe("/");
  visit(storage, [second, first, ["/settings/general", {}]]);
  expect(startAt(storage, "/")).toBe("/server/mcp%3Aone");
  visit(storage, [draft]);
  expect(startAt(storage, "/")).toBe("/draft/d1");
});

it("keeps a start that names its own page", () => {
  const storage = memoryStorage();
  visit(storage, [first]);
  expect(startAt(storage, "/usage")).toBe("/usage");
  expect(startAt(storage, "/?pair=1")).toBe("/?pair=1");
});

it("starts at home when the saved value is not a chat or storage is blocked", () => {
  const storage = memoryStorage();
  storage.setItem("t3code:last-open-thread:v1", "//elsewhere.example/x");
  expect(startAt(storage, "/")).toBe("/");
  const blocked = {
    ...memoryStorage(),
    getItem: () => {
      throw new Error("blocked");
    },
  };
  expect(startAt(blocked, "/")).toBe("/");
});
