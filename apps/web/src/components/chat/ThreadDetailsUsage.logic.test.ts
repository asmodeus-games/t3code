import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageLimits,
  UsageLimitSourceSnapshot,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { UsageLimitSourceId } from "@t3tools/contracts/usageLimitSourceId";
import { describe, expect, it } from "vite-plus/test";

import {
  poolSources,
  resolveProviderLimits,
  resolveThreadDetailsLimits,
} from "./ThreadDetailsUsage.logic";

const now = Date.parse("2026-10-30T12:00:00.000Z");
const checkedAt = "2026-10-30T11:59:00.000Z";
const claude = ProviderDriverKind.make("claudeAgent");
const codex = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("claudeAgent");

function limitsAt(usedPercent: number): ServerProviderUsageLimits {
  return {
    checkedAt,
    windows: [
      {
        id: "five_hour",
        kind: "session",
        label: "Session",
        usedPercent,
        windowDurationMins: 300,
        resetsAt: "2026-10-30T13:17:00.000Z",
      },
    ],
  };
}

const unsupported: ServerProviderUsageLimits = {
  checkedAt,
  windows: [],
  unavailable: { reason: "unsupported" },
};

function claudeInstance(usageLimits: ServerProviderUsageLimits): ServerProvider {
  return {
    instanceId,
    driver: claude,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: {
      status: "authenticated",
      type: "customEndpoint",
      label: "Custom API endpoint",
      endpoint: "http://127.0.0.1:8317",
    },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits,
  };
}

interface HubAccountInput {
  readonly id: string;
  readonly driver?: ProviderDriverKind;
  readonly models?: readonly string[];
  readonly limits: ServerProviderUsageLimits;
}

function hub(
  label: string,
  accounts: readonly HubAccountInput[],
  origin = "http://127.0.0.1:8317",
): UsageLimitSourceSnapshot {
  return {
    id: UsageLimitSourceId.make(label),
    kind: "cliproxy",
    label,
    origin,
    checkedAt,
    accounts: accounts.map((account) => ({
      id: account.id,
      driver: account.driver ?? claude,
      ...(account.models ? { models: account.models } : {}),
      usageLimits: account.limits,
    })),
  };
}

function shown(
  own: ServerProviderUsageLimits,
  sources: readonly UsageLimitSourceSnapshot[],
  model: string | null,
) {
  const resolved = resolveThreadDetailsLimits(
    instanceId,
    model,
    [claudeInstance(own)],
    sources,
    now,
  );
  if (resolved?.kind !== "pool") return resolved;
  return {
    kind: resolved.kind,
    rows: resolved.windows.map((window) => ({
      label: window.label,
      left: window.remainingPercent,
      accounts: window.members.length,
      from: poolSources(window),
    })),
  };
}

describe("resolveThreadDetailsLimits", () => {
  it("pools only the accounts the hub routes the model to, even of another driver", () => {
    const sources = [
      hub("Hub", [
        { id: "a.json", models: ["claude-opus-5-5"], limits: limitsAt(10) },
        { id: "c.json", driver: codex, models: ["gpt-5.6-sol"], limits: limitsAt(30) },
      ]),
    ];
    expect(shown(unsupported, sources, "gpt-5.6-sol[1m]")).toEqual({
      kind: "pool",
      rows: [{ label: "Session", left: 70, accounts: 1, from: { hubs: ["Hub"], signedIn: false } }],
    });
  });
});

describe("resolveProviderLimits", () => {
  const limitWindow = (id: string, kind: "session" | "weekly" | "monthly") => ({
    id,
    kind,
    label: id,
    usedPercent: 20,
  });
  const provider = (
    id: string,
    usageLimits: ServerProviderUsageLimits | undefined,
    changes: Partial<ServerProvider> = {},
  ): ServerProvider => {
    const { usageLimits: _own, ...base } = claudeInstance(unsupported);
    return {
      ...base,
      instanceId: ProviderInstanceId.make(id),
      driver: ProviderDriverKind.make(id),
      auth: { status: "authenticated" },
      ...(usageLimits ? { usageLimits } : {}),
      ...changes,
    };
  };
  const ids = (providers: readonly ServerProvider[]) =>
    resolveProviderLimits(providers, [], now).map((entry) => [
      String(entry.provider.instanceId),
      entry.windows.map(({ window }) => window.id),
    ]);

  it("lists the 5-hour and weekly limits of every provider in use", () => {
    const limits = {
      checkedAt,
      windows: [
        limitWindow("five", "session"),
        limitWindow("week", "weekly"),
        limitWindow("month", "monthly"),
      ],
    };
    expect(
      ids([
        provider("claudeAgent", limits),
        provider("antigravity", limits),
        provider("disabled", limits, { enabled: false }),
        provider("missing", limits, { installed: false }),
        provider("silent", undefined),
        provider("unsupported", unsupported),
      ]),
    ).toEqual([
      ["claudeAgent", ["five", "week"]],
      ["antigravity", ["five", "week"]],
    ]);
  });

  it("keeps a monthly limit when the provider has no shorter one", () => {
    const limits = { checkedAt, windows: [limitWindow("month", "monthly")] };
    expect(ids([provider("cursor", limits)])).toEqual([["cursor", ["month"]]]);
  });

  it("keeps a provider whose limits still need access or could not be read", () => {
    const needsAccess = { checkedAt, windows: [], needsUsageAccess: true } as const;
    const failed = { checkedAt, windows: [], unavailable: { reason: "probeFailed" } } as const;
    expect(
      resolveProviderLimits(
        [provider("claudeAgent", needsAccess), provider("codex", failed)],
        [],
        now,
      ).map(({ unreadable }) => unreadable),
    ).toMatchObject([{ needsUsageAccess: true }, { unavailable: { reason: "probeFailed" } }]);
  });
});
