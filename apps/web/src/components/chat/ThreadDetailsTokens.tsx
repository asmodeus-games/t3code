import { formatTokens } from "@t3tools/shared/usageFormat";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { CoinsIcon } from "lucide-react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { cn } from "../../lib/utils";
import { useThreadShell } from "../../state/entities";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
  THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS,
} from "./threadDetailsPanelStyles";

/** Everything the thread has used so far. Renders nothing until a turn reported its usage. */
export function ThreadDetailsTokens({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const totals = useThreadShell(threadRef)?.tokenTotals;
  if (totals === undefined) return null;
  const parts = [
    {
      label: gt({ context: "input tokens not read from the cache" })`New input`,
      value: Math.max(0, totals.inputTokens - totals.cachedInputTokens),
    },
    { label: gt`Cached input`, value: totals.cachedInputTokens },
    { label: gt({ context: "output tokens" })`Output`, value: totals.outputTokens },
  ];
  return (
    <ThreadDetailsSection
      headingId="thread-details-tokens-heading"
      title={gt`Token usage`}
      showHeading={false}
    >
      <div className="flex flex-col pb-1">
        <div className={cn("flex items-center", THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS)}>
          <CoinsIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
          <span className={THREAD_DETAILS_PANEL_LABEL_CLASS}>{gt`Tokens`}</span>
          <span className="ms-auto shrink-0 text-foreground tabular-nums">
            {formatTokens(totals.inputTokens + totals.outputTokens, locale)}
          </span>
        </div>
        <dl className="flex flex-col gap-1 ps-9 pe-2.5 text-xs text-muted-foreground">
          {parts.map((part) => (
            <div key={part.label} className="flex justify-between gap-3">
              <dt>{part.label}</dt>
              <dd className="tabular-nums">{formatTokens(part.value, locale)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </ThreadDetailsSection>
  );
}
