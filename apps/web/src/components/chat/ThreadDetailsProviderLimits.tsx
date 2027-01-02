import { useAtomValue } from "@effect/atom-react";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UsageLimitSourceSnapshots } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { useGT, useMessages } from "gt-react";
import { GaugeIcon, SlidersHorizontalIcon } from "lucide-react";
import { useRef, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import {
  getClientSettings,
  updateClientSettings,
  useClientSettings,
} from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { providerClients } from "../settings/providerDriverMeta";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuTrigger,
} from "../ui/menu";
import { RefreshIcon } from "../ui/refresh-icon";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ThreadDetailsCollapsible } from "./ThreadDetailsCollapsible";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
  THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS,
} from "./threadDetailsPanelStyles";
import { limitReading, LimitRows, limitValueColor, UsageAccessRow } from "./ThreadDetailsUsage";
import { resolveProviderLimits } from "./ThreadDetailsUsage.logic";

export function ThreadDetailsProviderLimits({
  environmentId,
  sources,
  cwd,
}: {
  readonly environmentId: EnvironmentId;
  readonly sources: UsageLimitSourceSnapshots;
  readonly cwd: string | null;
}) {
  const providers = resolveProvidersForCwd(
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS,
    cwd,
  );
  return <ProviderLimits environmentId={environmentId} providers={providers} sources={sources} />;
}

/** The limits of every provider in use, each one foldable and hideable. */
export function ProviderLimits({
  environmentId,
  providers,
  sources,
}: {
  readonly environmentId: EnvironmentId;
  readonly providers: readonly ServerProvider[];
  readonly sources: UsageLimitSourceSnapshots;
}) {
  const gt = useGT();
  const m = useMessages();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const hidden = useClientSettings((settings) => settings.threadDetailsHiddenLimits);
  const anchor = useRef<HTMLDivElement>(null);
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const entries = resolveProviderLimits(providers, sources, now).map((entry) => ({
    ...entry,
    label:
      entry.provider.displayName?.trim() ||
      (providerClients.get(entry.provider.driver)?.label ?? entry.provider.driver),
  }));
  if (entries.length === 0) return null;
  return (
    <section
      ref={anchor}
      aria-label={gt`Usage limits`}
      data-thread-details-provider-limits
      className="flex flex-col border-t border-border/65 px-2 pt-2 pb-2.5"
    >
      <div className={cn("flex items-center", THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS)}>
        <GaugeIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
        <span className={THREAD_DETAILS_PANEL_LABEL_CLASS}>{gt`Usage limits`}</span>
        <RefreshLimitsButton environmentId={environmentId} />
        <Menu>
          <MenuTrigger
            render={
              <ThreadDetailsControl
                part="icon"
                tone="muted"
                className="-me-1"
                aria-label={gt`Choose providers`}
              />
            }
          >
            <SlidersHorizontalIcon className="size-3.5" aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuGroup>
              <MenuGroupLabel>{gt`Show limits for`}</MenuGroupLabel>
              {entries.map(({ provider, label }) => (
                <MenuCheckboxItem
                  key={provider.instanceId}
                  checked={!hidden.includes(provider.instanceId)}
                  onCheckedChange={(checked) => {
                    const others = getClientSettings().threadDetailsHiddenLimits.filter(
                      (id) => id !== provider.instanceId,
                    );
                    updateClientSettings({
                      threadDetailsHiddenLimits: checked
                        ? others
                        : [...others, provider.instanceId],
                    });
                  }}
                >
                  {label}
                </MenuCheckboxItem>
              ))}
            </MenuGroup>
          </MenuPopup>
        </Menu>
      </div>
      {entries
        .filter(({ provider }) => !hidden.includes(provider.instanceId))
        .map(({ provider, label, unreadable, windows }) => {
          const limits = windows.map(({ key, accountLabel, window }) => {
            const own = "members" in window ? window.members[0]?.window : window;
            const hours =
              own && "windowDurationMins" in own ? Number(own.windowDurationMins ?? 0) / 60 : 0;
            // The agents' own name for it, "Session", does not say how long it lasts.
            const label =
              window.label === "Session" && hours >= 1 && Number.isInteger(hours)
                ? gt({ context: "length of a usage limit window, such as 5h" })`${{ hours }}h`
                : window.label;
            return {
              key,
              accountLabel,
              reading: limitReading({ ...window, label }, now, showUsed),
            };
          });
          return (
            <ThreadDetailsCollapsible
              key={provider.instanceId}
              settingKey={`limits:${provider.instanceId}`}
              defaultCollapsed
              label={
                <>
                  <ProviderInstanceIcon
                    driverKind={provider.driver}
                    displayName={label}
                    accentColor={provider.accentColor}
                    iconClassName="size-4"
                  />
                  <span className="min-w-0 truncate">{label}</span>
                </>
              }
              summary={
                <span className="flex items-center gap-3 text-xs tabular-nums">
                  {limits.length === 0 ? (
                    <span className="font-normal text-muted-foreground">{gt`Unavailable`}</span>
                  ) : (
                    limits.slice(0, 2).map(({ key, reading }) => (
                      <span key={key} className={limitValueColor(reading.tone)}>
                        <span className="sr-only">{reading.window.label} </span>
                        {reading.displayed}%
                      </span>
                    ))
                  )}
                  {limits.length > 0 ? (
                    <span className="sr-only">
                      {showUsed
                        ? gt({ context: "consumed usage" })`Used`
                        : gt({ context: "remaining usage" })`Left`}
                    </span>
                  ) : null}
                </span>
              }
            >
              {unreadable?.needsUsageAccess ? (
                <div className="grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 text-xs">
                  <UsageAccessRow
                    environmentId={environmentId}
                    instanceId={provider.instanceId}
                    providers={providers}
                  />
                </div>
              ) : unreadable ? (
                <p className="px-2.5 pb-1 text-xs wrap-anywhere text-muted-foreground">
                  {limitsNotice(unreadable, m)}
                </p>
              ) : (
                <LimitRows limits={limits} anchor={anchor} now={now} showUsed={showUsed} />
              )}
            </ThreadDetailsCollapsible>
          );
        })}
    </section>
  );
}

/** Asks every provider for its limits again, like the button on the usage page. */
function RefreshLimitsButton({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [refreshing, setRefreshing] = useState(false);
  return (
    <ThreadDetailsControl
      part="icon"
      tone="muted"
      className="ms-auto"
      aria-label={gt`Refresh limits`}
      aria-busy={refreshing}
      disabled={refreshing}
      onClick={() => {
        setRefreshing(true);
        // A limit that could not be read says so in its own row.
        void refreshUsageLimits(environmentId, () =>
          refreshProviders({ environmentId, input: { limitsOnly: true, fresh: true } }),
        )
          .catch(() => undefined)
          .finally(() => setRefreshing(false));
      }}
    >
      <RefreshIcon size="sm" refreshing={refreshing} />
    </ThreadDetailsControl>
  );
}
