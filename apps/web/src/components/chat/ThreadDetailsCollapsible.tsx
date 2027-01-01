import { ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";

import {
  getClientSettings,
  updateClientSettings,
  useClientSettings,
} from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { THREAD_DETAILS_PANEL_CHEVRON_CLASS } from "./threadDetailsPanelStyles";

/**
 * A card row that folds what follows it. Client settings keep the choice, so it outlives the
 * thread, a restart and an update. `summary` shows only while folded.
 */
export function ThreadDetailsCollapsible({
  settingKey,
  defaultCollapsed = false,
  label,
  value,
  summary,
  action,
  children,
}: {
  /** Stored in client settings, so never rename one. */
  readonly settingKey: string;
  readonly defaultCollapsed?: boolean;
  readonly label: ReactNode;
  readonly value?: ReactNode;
  readonly summary?: ReactNode;
  /** A control over the row's end, outside its button. It covers `value`. */
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  const collapsed = useClientSettings(
    (settings) => settings.threadDetailsCollapsed[settingKey] ?? defaultCollapsed,
  );
  return (
    <Collapsible
      open={!collapsed}
      onOpenChange={(open) =>
        updateClientSettings({
          threadDetailsCollapsed: {
            ...getClientSettings().threadDetailsCollapsed,
            [settingKey]: !open,
          },
        })
      }
      className="min-w-0"
    >
      <div className="relative flex min-w-0 items-center">
        <CollapsibleTrigger
          render={<ThreadDetailsControl />}
          className="group/fold w-auto min-w-0 flex-1 active:scale-100"
        >
          {label}
          <span className="ms-auto flex shrink-0 items-center gap-2">
            {value}
            {summary ? <span className="group-aria-expanded/fold:hidden">{summary}</span> : null}
            <ChevronDownIcon
              aria-hidden
              className={cn(
                THREAD_DETAILS_PANEL_CHEVRON_CLASS,
                "-rotate-90 transition-transform group-aria-expanded/fold:rotate-0 motion-reduce:transition-none rtl:group-aria-[expanded=false]/fold:rotate-90",
              )}
            />
          </span>
        </CollapsibleTrigger>
        {action ? (
          // Left of the chevron, so the chevrons of all rows stay in one column.
          <div className="absolute inset-y-0 end-9 flex items-center">{action}</div>
        ) : null}
      </div>
      <CollapsiblePanel>{children}</CollapsiblePanel>
    </Collapsible>
  );
}
