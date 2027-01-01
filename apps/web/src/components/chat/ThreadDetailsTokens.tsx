import { formatTokens } from "@t3tools/shared/usageFormat";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { useGT } from "gt-react";
import { CoinsIcon } from "lucide-react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { useThreadShell } from "../../state/entities";
import { ThreadDetailsCollapsible } from "./ThreadDetailsCollapsible";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "./threadDetailsPanelStyles";

/** Everything the thread has used so far. Renders nothing until a turn reported its usage. */
export function ThreadDetailsTokens({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const totals = useThreadShell(threadRef)?.tokenTotals;
  return totals === undefined ? null : <TokenTotals totals={totals} />;
}

export function TokenTotals({
  totals,
}: {
  readonly totals: NonNullable<OrchestrationV2ThreadShell["tokenTotals"]>;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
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
      <ThreadDetailsCollapsible
        settingKey="tokens"
        label={
          <>
            <CoinsIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
            <span className={THREAD_DETAILS_PANEL_LABEL_CLASS}>{gt`Tokens`}</span>
          </>
        }
        value={
          <span className="text-foreground tabular-nums">
            {formatTokens(totals.inputTokens + totals.outputTokens, locale)}
          </span>
        }
      >
        <dl className="flex flex-col gap-1 ps-9 pe-2.5 pb-1 text-xs text-muted-foreground">
          {parts.map((part) => (
            <div key={part.label} className="flex justify-between gap-3">
              <dt>{part.label}</dt>
              <dd className="tabular-nums">{formatTokens(part.value, locale)}</dd>
            </div>
          ))}
        </dl>
      </ThreadDetailsCollapsible>
    </ThreadDetailsSection>
  );
}
