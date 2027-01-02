import type { LinkedMachineConfig } from "@t3tools/contracts/linkedMachine";
import type {
  HostGpuSnapshot,
  HostResourcesSnapshot,
  LinkedMachineUsage,
} from "@t3tools/contracts/resourceTelemetry";
import { baseSshArgs } from "@t3tools/ssh/command";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { ServerSettingsService } from "../serverSettings.ts";
import { createMachineReader, MACHINE_PROBE_COMMAND, readHostGpus } from "./machineProbe.ts";

/** Clients ask every 5 s while a card shows the machines; after this pause nobody is looking. */
const UNWATCHED_MS = 20_000;
const SILENT_AFTER = "15 seconds";

export class LinkedMachines extends Context.Service<
  LinkedMachines,
  {
    /** The latest reading of each linked machine. Connects while somebody keeps asking. */
    readonly read: Effect.Effect<ReadonlyArray<LinkedMachineUsage>>;
    /** The graphics cards of the machine this server runs on. */
    readonly hostGpus: Effect.Effect<ReadonlyArray<HostGpuSnapshot>>;
  }
>()("t3/resourceTelemetry/LinkedMachines") {}

interface Watch {
  lastAskedAt: number;
  status: LinkedMachineUsage["status"];
  detail: string | null;
  resources: HostResourcesSnapshot | null;
  fiber: Fiber.Fiber<void> | null;
}

const sshArgs = (sshHost: string) => [
  ...baseSshArgs(
    { alias: sshHost, hostname: sshHost, username: null, port: null },
    { batchMode: "yes" },
  ),
  // Reading load needs none of what the user's SSH config may forward or share.
  ...["ClearAllForwardings=yes", "ControlPath=none", "ForwardAgent=no", "LogLevel=ERROR"].flatMap(
    (option) => ["-o", option],
  ),
  "-T",
  "--",
  sshHost,
  MACHINE_PROBE_COMMAND,
];

const make = Effect.gen(function* () {
  const settings = yield* ServerSettingsService;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const scope = yield* Scope.Scope;
  const hostGpus = yield* readHostGpus(yield* HostProcess.Platform).pipe(
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    // Several open cards share one reading.
    Effect.cachedWithTTL("4 seconds"),
  );
  const watches = new Map<string, Watch>();

  const connectOnce = Effect.fnUntraced(function* (sshHost: string, watch: Watch) {
    const reader = createMachineReader();
    const child = yield* spawner.spawn(
      ChildProcess.make("ssh", sshArgs(sshHost), { stdin: "ignore" }),
    );
    yield* child.all.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      // A PC that loses power never closes the connection.
      Stream.timeout(SILENT_AFTER),
      Stream.runForEach((line) =>
        Effect.gen(function* () {
          const resources = reader(line, yield* Clock.currentTimeMillis);
          if (resources) {
            watch.resources = resources;
            watch.status = "online";
            watch.detail = null;
          } else if (!line.startsWith("t3|") && line.trim() !== "") {
            watch.detail = line.trim().slice(0, 300);
          }
        }),
      ),
    );
  }, Effect.scoped);

  const watchMachine = Effect.fnUntraced(function* (sshHost: string, watch: Watch) {
    const keepConnected = connectOnce(sshHost, watch).pipe(
      Effect.ignoreCause,
      Effect.andThen(
        Effect.sync(() => {
          watch.status = "offline";
          watch.resources = null;
        }),
      ),
      Effect.andThen(Effect.sleep("15 seconds")),
      Effect.forever,
    );
    const untilUnwatched = Effect.gen(function* () {
      while ((yield* Clock.currentTimeMillis) - watch.lastAskedAt < UNWATCHED_MS) {
        yield* Effect.sleep("5 seconds");
      }
    });
    yield* Effect.raceFirst(keepConnected, untilUnwatched);
  });

  const ask = Effect.fnUntraced(function* (machine: LinkedMachineConfig) {
    const now = yield* Clock.currentTimeMillis;
    let watch = watches.get(machine.sshHost);
    if (watch) {
      watch.lastAskedAt = now;
    } else {
      const started: Watch = {
        lastAskedAt: now,
        status: "connecting",
        detail: null,
        resources: null,
        fiber: null,
      };
      watch = started;
      watches.set(machine.sshHost, started);
      started.fiber = yield* watchMachine(machine.sshHost, started).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (watches.get(machine.sshHost) === started) watches.delete(machine.sshHost);
          }),
        ),
        Effect.forkIn(scope),
      );
    }
    return {
      name: machine.name,
      sshHost: machine.sshHost,
      status: watch.status,
      ...(watch.status === "offline" && watch.detail !== null ? { detail: watch.detail } : {}),
      resources: watch.resources,
    } satisfies LinkedMachineUsage;
  });

  const read = Effect.gen(function* () {
    const machines = yield* settings.getSettings.pipe(
      Effect.map((current) => current.linkedMachines),
      Effect.orElseSucceed((): ReadonlyArray<LinkedMachineConfig> => []),
    );
    for (const [sshHost, watch] of watches) {
      if (machines.some((machine) => machine.sshHost === sshHost)) continue;
      watches.delete(sshHost);
      if (watch.fiber) yield* Fiber.interrupt(watch.fiber);
    }
    return yield* Effect.forEach(machines, ask);
  });

  return LinkedMachines.of({ read, hostGpus });
});

export const layer = Layer.effect(LinkedMachines, make);
