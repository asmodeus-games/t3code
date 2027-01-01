import { LinkedMachineConfig } from "@t3tools/contracts/linkedMachine";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "@effect/vitest";

import { createMachineReader } from "./machineProbe.ts";

describe("createMachineReader", () => {
  it("reports CPU use between two rounds, and memory, disk and both kinds of GPU", () => {
    const read = createMachineReader();
    const round = (cpu: string) =>
      [
        "Welcome to the machine",
        `t3|cpu|cpu  ${cpu}`,
        "t3|cpus|16",
        "t3|mem|MemTotal:|1000",
        "t3|mem|MemAvailable:|400",
        "t3|disk|/dev/vda2 2000 500 1500 25% /",
        "t3|nvidia|NVIDIA GeForce RTX 3060, 50, 1024, 12288, 61",
        "t3|amd|7|100|200|45000",
        "t3|end",
      ]
        .map((line) => read(line, 5))
        .at(-1);

    expect(round("100 0 0 100 0 0 0 0")?.cpuUtilization).toBeNull();
    expect(round("130 0 0 110 0 0 0 0")).toEqual({
      sampledAt: 5,
      cpuUtilization: 0.75,
      cpuCount: 16,
      totalMemoryBytes: 1_024_000,
      availableMemoryBytes: 409_600,
      diskTotalBytes: 2_048_000,
      diskFreeBytes: 1_536_000,
      gpus: [
        {
          name: "NVIDIA GeForce RTX 3060",
          utilization: 0.5,
          memoryUsedBytes: 1024 ** 3,
          memoryTotalBytes: 12 * 1024 ** 3,
          temperatureCelsius: 61,
        },
        {
          utilization: 0.07,
          memoryUsedBytes: 100,
          memoryTotalBytes: 200,
          temperatureCelsius: 45,
        },
      ],
    });
  });
});

it("never lets an SSH host be read as an SSH option or a shell word", () => {
  const valid = Schema.is(LinkedMachineConfig);
  expect(valid({ name: "PC", sshHost: "agent@192.168.0.10" })).toBe(true);
  for (const sshHost of ["-oProxyCommand=id", "pc; id", "pc $(id)", "a b"]) {
    expect(valid({ name: "PC", sshHost })).toBe(false);
  }
});
