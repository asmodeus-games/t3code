import type { HostGpuSnapshot, HostResourcesSnapshot } from "@t3tools/contracts/resourceTelemetry";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const PREFIX = "t3|";
const MIB = 1024 ** 2;
const NVIDIA_ARGS = [
  "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu",
  "--format=csv,noheader,nounits",
];

// The scripts travel inside single quotes, so they must not contain any.
const GPU_SCRIPT = `
if command -v nvidia-smi >/dev/null 2>&1; then
  nvidia-smi ${NVIDIA_ARGS.join(" ")} 2>/dev/null | while IFS= read -r line; do echo "t3|nvidia|$line"; done
fi
for d in /sys/class/drm/card[0-9]*/device; do
  [ -r "$d/gpu_busy_percent" ] || continue
  temp=$(cat "$d"/hwmon/hwmon*/temp1_input 2>/dev/null | head -n 1)
  echo "t3|amd|$(cat "$d/gpu_busy_percent" 2>/dev/null)|$(cat "$d/mem_info_vram_used" 2>/dev/null)|$(cat "$d/mem_info_vram_total" 2>/dev/null)|$temp"
done`;

/** Names the remote process, so an idle check there can tell it from somebody using the machine. */
export const MACHINE_PROBE_NAME = "t3-usage-probe";

const MACHINE_SCRIPT = `
pause=1
while :; do
  echo "t3|cpu|$(head -n 1 /proc/stat)"
  echo "t3|cpus|$(grep -c ^processor /proc/cpuinfo)"
  while read -r key value _; do
    case $key in MemTotal:|MemAvailable:) echo "t3|mem|$key|$value";; esac
  done </proc/meminfo
  echo "t3|disk|$(df -Pk / | tail -n 1)"
  ${GPU_SCRIPT}
  echo "t3|end" || exit
  sleep $pause
  pause=4
done`;

export const MACHINE_PROBE_COMMAND = `exec sh -c '${MACHINE_SCRIPT}' ${MACHINE_PROBE_NAME}`;

const numberOf = (text: string | undefined): number | null => {
  const trimmed = text?.trim() ?? "";
  if (trimmed === "") return null;
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0 ? value : null;
};
const share = (percent: number | null) => (percent === null ? null : Math.min(1, percent / 100));
const bytes = (value: number | null, unit = 1) =>
  value === null ? null : Math.round(value * unit);

function parseGpu(kind: string, rest: string): HostGpuSnapshot | null {
  if (kind === "nvidia") {
    const [name, busy, used, total, temperature] = rest.split(",").map((field) => field.trim());
    return {
      ...(name ? { name } : {}),
      utilization: share(numberOf(busy)),
      memoryUsedBytes: bytes(numberOf(used), MIB),
      memoryTotalBytes: bytes(numberOf(total), MIB),
      temperatureCelsius: numberOf(temperature),
    };
  }
  if (kind !== "amd") return null;
  const [busy, used, total, temperature] = rest.split("|");
  const milliDegrees = numberOf(temperature);
  return {
    utilization: share(numberOf(busy)),
    memoryUsedBytes: bytes(numberOf(used)),
    memoryTotalBytes: bytes(numberOf(total)),
    temperatureCelsius: milliDegrees === null ? null : milliDegrees / 1000,
  };
}

function splitProbeLine(line: string): readonly [kind: string, rest: string] | null {
  if (!line.startsWith(PREFIX)) return null;
  const end = line.indexOf("|", PREFIX.length);
  return end === -1
    ? [line.slice(PREFIX.length), ""]
    : [line.slice(PREFIX.length, end), line.slice(end + 1)];
}

const parseGpus = (output: string): ReadonlyArray<HostGpuSnapshot> =>
  output.split(/\r?\n/).flatMap((line) => {
    const parts = splitProbeLine(line);
    const gpu = parts && parseGpu(...parts);
    return gpu ? [gpu] : [];
  });

/** The graphics cards of the machine this server runs on; empty when none can be read. */
export const readHostGpus = Effect.fnUntraced(function* (platform: NodeJS.Platform) {
  if (platform !== "linux" && platform !== "win32") return [];
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const options = { stdin: "ignore", stderr: "ignore" } as const;
  const output = yield* spawner
    .string(
      platform === "linux"
        ? ChildProcess.make("sh", ["-c", GPU_SCRIPT], options)
        : ChildProcess.make("nvidia-smi", NVIDIA_ARGS, options),
    )
    .pipe(
      Effect.timeout("2 seconds"),
      Effect.orElseSucceed(() => ""),
    );
  return parseGpus(
    platform === "linux"
      ? output
      : output
          .split(/\r?\n/)
          .filter((line) => line.trim() !== "")
          .map((line) => `${PREFIX}nvidia|${line}`)
          .join("\n"),
  );
});

/** Collects the remote script's lines; returns a snapshot at the end of each round. */
export function createMachineReader() {
  interface CpuTime {
    readonly idle: number;
    readonly total: number;
  }
  let previousCpu: CpuTime | null = null;
  let cpu: CpuTime | null = null;
  let cpuCount = 0;
  let memoryTotal: number | null = null;
  let memoryAvailable: number | null = null;
  let disk: { readonly total: number; readonly free: number } | null = null;
  let gpus: HostGpuSnapshot[] = [];

  const finish = (now: number): HostResourcesSnapshot | null => {
    const before = previousCpu;
    previousCpu = cpu;
    const found = gpus;
    gpus = [];
    if (memoryTotal === null || memoryAvailable === null) return null;
    const totalDelta = before && cpu ? cpu.total - before.total : 0;
    return {
      sampledAt: now,
      cpuUtilization:
        before && cpu && totalDelta > 0
          ? Math.min(1, Math.max(0, 1 - (cpu.idle - before.idle) / totalDelta))
          : null,
      cpuCount,
      availableMemoryBytes: Math.min(memoryTotal, memoryAvailable),
      totalMemoryBytes: memoryTotal,
      diskFreeBytes: disk?.free ?? null,
      diskTotalBytes: disk?.total ?? null,
      ...(found.length > 0 ? { gpus: found } : {}),
    };
  };

  return (line: string, now: number): HostResourcesSnapshot | null => {
    const parts = splitProbeLine(line);
    if (!parts) return null;
    const [kind, rest] = parts;
    switch (kind) {
      case "cpu": {
        // cpu user nice system idle iowait irq softirq steal
        const fields = rest.trim().split(/\s+/).slice(1, 9).map(Number);
        const idle = (fields[3] ?? 0) + (fields[4] ?? 0);
        const total = fields.reduce((sum, field) => sum + field, 0);
        cpu = total > 0 ? { idle, total } : null;
        return null;
      }
      case "cpus":
        cpuCount = Math.round(numberOf(rest) ?? 0);
        return null;
      case "mem": {
        const [key, value] = rest.split("|");
        if (key === "MemTotal:") memoryTotal = bytes(numberOf(value), 1024);
        if (key === "MemAvailable:") memoryAvailable = bytes(numberOf(value), 1024);
        return null;
      }
      case "disk": {
        // filesystem 1024-blocks used available capacity mount
        const fields = rest.trim().split(/\s+/);
        const total = bytes(numberOf(fields[1]), 1024);
        const free = bytes(numberOf(fields[3]), 1024);
        disk = total !== null && free !== null ? { total, free: Math.min(total, free) } : null;
        return null;
      }
      case "end":
        return finish(now);
      default: {
        const gpu = parseGpu(kind, rest);
        if (gpu) gpus.push(gpu);
        return null;
      }
    }
  };
}
