import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ProviderFailure,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import { reservedUsageWindow, SOFT_USAGE_LIMIT_CODE } from "@t3tools/shared/usageLimits";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

/** Older percentages are read again while a turn runs, for providers that do not report them. */
const USAGE_MAX_AGE_MS = 3 * 60_000;

export interface ReservedTurn {
  readonly threadId: ThreadId;
  readonly instanceId: ProviderInstanceId;
  readonly model: string;
}

export interface UsageReserveShape {
  /** The failure for a turn on this account and model, or null while it may run. */
  readonly reached: (turn: ReservedTurn) => Effect.Effect<OrchestrationV2ProviderFailure | null>;
  /** Waits until `reached` has a failure. */
  readonly awaitReached: (turn: ReservedTurn) => Effect.Effect<OrchestrationV2ProviderFailure>;
}

/**
 * The user's soft limits: a share of the 5-hour and weekly allowance that agents leave alone.
 * Reaching one fails a turn as the provider's own limit would, so waiting and resuming work alike.
 * Continuing the stopped run by hand lets its thread pass until that limit resets.
 */
export class UsageReserve extends Context.Reference<UsageReserveShape>(
  "t3/orchestration-v2/UsageReserve",
  {
    defaultValue: () => ({ reached: () => Effect.succeed(null), awaitReached: () => Effect.never }),
  },
) {}

/** @public */
export const make = Effect.gen(function* () {
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const askedAt = new Map<ProviderInstanceId, number>();

  const readReserves = settings.getSettings.pipe(
    Effect.map(({ usageReserves }) => usageReserves),
    Effect.orElseSucceed(() => ({ session: 0, weekly: 0 })),
  );
  const readProvider = (instanceId: ProviderInstanceId) =>
    Effect.map(providers.getProviders, (all) =>
      all.find((provider) => provider.instanceId === instanceId),
    );

  /** Whether the user let this thread, or one that it works for, go past the soft limits. */
  const isIgnored = Effect.fn("UsageReserve.isIgnored")(
    function* (threadId: ThreadId, now: number) {
      const visited = new Set<ThreadId>();
      let next: ThreadId | null = threadId;
      while (next !== null && !visited.has(next)) {
        visited.add(next);
        const records: { readonly thread: OrchestrationV2AppThread } =
          yield* projections.getThreadRecords(next, []);
        const { lineage, softLimitIgnoredUntil } = records.thread;
        if (Date.parse(softLimitIgnoredUntil ?? "") > now) return true;
        next = lineage.relationshipToParent === "subagent" ? lineage.parentThreadId : null;
      }
      return false;
    },
    Effect.orElseSucceed(() => false),
  );

  const reached = Effect.fn("UsageReserve.reached")(function* ({
    threadId,
    instanceId,
    model,
  }: ReservedTurn) {
    const reserves = yield* readReserves;
    if (reserves.session === 0 && reserves.weekly === 0) return null;
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const window = reservedUsageWindow(yield* readProvider(instanceId), reserves, now, model);
    if (window === undefined || (yield* isIgnored(threadId, now))) return null;
    const reserve = window.kind === "session" ? reserves.session : reserves.weekly;
    return makeProviderFailure({
      class: "usage_limit",
      code: SOFT_USAGE_LIMIT_CODE,
      message: `Soft limit reached: you keep ${reserve}% of this limit (${window.label}) free, and ${Math.floor(100 - window.usedPercent)}% is left. Change it in Settings under Usage limits.`,
      resetAt: window.resetsAt ?? null,
    });
  });

  const refreshOld = Effect.fn("UsageReserve.refreshOld")(function* (
    instanceId: ProviderInstanceId,
  ) {
    const reserves = yield* readReserves;
    if (reserves.session === 0 && reserves.weekly === 0) return;
    const limits = (yield* readProvider(instanceId))?.usageLimits;
    if (!limits?.windows.length) return;
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const newest = Math.max(Date.parse(limits.checkedAt) || 0, askedAt.get(instanceId) ?? 0);
    if (now - newest < USAGE_MAX_AGE_MS) return;
    // Turns on one account share the reading.
    askedAt.set(instanceId, now);
    yield* providers.refreshUsageLimits(instanceId);
  });

  const awaitReached = (turn: ReservedTurn) =>
    Stream.mergeAll(
      [
        Stream.map(providers.streamChanges, () => undefined),
        Stream.map(settings.streamChanges, () => undefined),
        Stream.tick("1 minute").pipe(Stream.mapEffect(() => refreshOld(turn.instanceId))),
      ],
      { concurrency: "unbounded" },
    ).pipe(
      Stream.mapEffect(() => reached(turn)),
      Stream.filter((failure) => failure !== null),
      Stream.runHead,
      Effect.flatMap(Option.match({ onNone: () => Effect.never, onSome: Effect.succeed })),
    );

  return { reached, awaitReached };
});

export const layer = Layer.effect(UsageReserve, make);
