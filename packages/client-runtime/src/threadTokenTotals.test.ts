import { describe, expect, it } from "vite-plus/test";

import { formatTokenCount, threadTotalTokens } from "./threadTokenTotals.ts";

describe("threadTokenTotals", () => {
  it("does not count cached input twice", () => {
    expect(
      threadTotalTokens({ inputTokens: 1_000, cachedInputTokens: 900, outputTokens: 50 }),
    ).toBe(1_050);
  });

  it.each([
    [0, "0"],
    [950, "950"],
    [4_230, "4.2k"],
    [35_400, "35k"],
    [999_600, "1M"],
    [13_307_512, "13M"],
    [1_547_980_041, "1.5B"],
  ])("formats %d as %s", (value, text) => {
    expect(formatTokenCount(value, "en")).toBe(text);
  });

  it("uses the decimal mark of the language", () => {
    expect(formatTokenCount(1_547_980_041, "de")).toBe("1,5B");
  });
});
