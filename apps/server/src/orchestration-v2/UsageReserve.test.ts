import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as UsageReserve from "./UsageReserve.ts";

const instanceId = ProviderInstanceId.make("claude");
const parentId = ThreadId.make("parent");
const childId = ThreadId.make("child");
const turn = { threadId: childId, instanceId, model: "claude-opus" };
const account = (usedPercent: number): ServerProvider => ({
  instanceId,
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "1970-01-01T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
  usageLimits: {
    checkedAt: "1970-01-01T00:00:00.000Z",
    windows: [
      {
        id: "seven_day",
        kind: "weekly",
        label: "Weekly",
        usedPercent,
        resetsAt: "1970-01-05T00:00:00.000Z",
      },
    ],
  },
});

it.effect(
  "stops a waiting turn when the account's reading or the setting reaches the reserve",
  () =>
    Effect.gen(function* () {
      const providers = yield* SubscriptionRef.make<ReadonlyArray<ServerProvider>>([account(50)]);
      const refreshes = yield* Ref.make(0);
      const ignoredUntil = yield* Ref.make<string | null>(null);
      yield* Effect.gen(function* () {
        const settings = yield* ServerSettings.ServerSettingsService;
        const { reached, awaitReached } = yield* UsageReserve.make;
        const waiting = yield* Effect.forkChild(awaitReached(turn), {
          startImmediately: true,
        });

        // Old readings are not refreshed for nothing while no reserve is set.
        yield* SubscriptionRef.set(providers, [account(95)]);
        yield* TestClock.adjust("10 minutes");
        assert.equal(yield* Ref.get(refreshes), 0);
        assert.isNull(yield* reached(turn));
        assert.isUndefined(waiting.pollUnsafe());

        yield* settings.updateSettings({ usageReserves: { session: 0, weekly: 10 } });
        const failure = yield* Fiber.join(waiting);
        assert.equal(failure.class, "usage_limit");
        assert.equal(failure.resetAt, "1970-01-05T00:00:00.000Z");

        yield* SubscriptionRef.set(providers, [account(50)]);
        const later = yield* Effect.forkChild(awaitReached(turn), {
          startImmediately: true,
        });
        yield* TestClock.adjust("2 minutes");
        assert.isAtLeast(yield* Ref.get(refreshes), 1);
        assert.isUndefined(later.pollUnsafe());
        yield* SubscriptionRef.set(providers, [account(90)]);
        assert.equal((yield* Fiber.join(later)).code, "soft_usage_limit");

        // The user continued the parent anyway: its subagents may go on too, until the reset.
        yield* Ref.set(ignoredUntil, "1970-01-02T00:00:00.000Z");
        assert.isNull(yield* reached(turn));
        yield* TestClock.adjust("2 days");
        assert.isNotNull(yield* reached(turn));
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            ServerSettings.layerTest(),
            Layer.effect(
              ProjectionStore.ProjectionStoreV2,
              Effect.map(ProjectionStore.ProjectionStoreV2, (store) => ({
                ...store,
                getThreadRecords: ((threadId: ThreadId) =>
                  Effect.map(Ref.get(ignoredUntil), (softLimitIgnoredUntil) => ({
                    thread: {
                      id: threadId,
                      lineage:
                        threadId === childId
                          ? { parentThreadId: parentId, relationshipToParent: "subagent" }
                          : { parentThreadId: null, relationshipToParent: null },
                      ...(threadId === parentId ? { softLimitIgnoredUntil } : {}),
                    } as OrchestrationV2AppThread,
                  }))) as typeof store.getThreadRecords,
              })),
            ).pipe(
              Layer.provide(ProjectionStore.layer),
              Layer.provide(NodeCrypto.layerDigest),
              Layer.provide(SqlitePersistence.layerMemory),
            ),
            Layer.effect(
              ProviderRegistry.ProviderRegistry,
              Effect.map(ProviderRegistry.ProviderRegistry, (empty) => ({
                ...empty,
                getProviders: SubscriptionRef.get(providers),
                streamChanges: Stream.drop(SubscriptionRef.changes(providers), 1),
                refreshUsageLimits: () => Ref.update(refreshes, (count) => count + 1),
              })),
            ).pipe(Layer.provide(ProviderRegistry.layerEmpty)),
          ),
        ),
      );
    }),
);
