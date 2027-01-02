import type { OrchestrationV2ThreadTokenTotals } from "@t3tools/contracts/orchestrationV2";

/** Everything the model read and wrote. Input already includes cached input. */
export function threadTotalTokens(totals: OrchestrationV2ThreadTokenTotals): number {
  return totals.inputTokens + totals.outputTokens;
}

const UNITS = [
  [1_000_000_000, "B"],
  [1_000_000, "M"],
  [1_000, "k"],
] as const;

/** Short enough for a thread row: 950, 4.2k, 35k, 1.5M, 842M, 1.5B. */
export function formatTokenCount(value: number, locale: string | undefined): string {
  for (const [size, suffix] of UNITS) {
    // 999,600 reads as 1M, not 1000k.
    if (value < size * 0.9995) continue;
    const scaled = value / size;
    return `${new Intl.NumberFormat(locale, {
      maximumFractionDigits: scaled < 9.95 ? 1 : 0,
      useGrouping: false,
    }).format(scaled)}${suffix}`;
  }
  return String(Math.round(value));
}
