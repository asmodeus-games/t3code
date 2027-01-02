import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope, sessionGrantsScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { formatPercent, formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { isModelCostUnknown, type MergedUsage } from "@t3tools/shared/usageMerge";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT, useLocale } from "gt-react";
import { ArrowRightIcon, PencilIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { environmentSession, readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { planFolderCorrection, type FolderCorrections } from "./usageFolderCorrections";

const FOLDERS_SHOWN = 10;

const correctionsAtom = Atom.make(
  (get) =>
    new Map(
      [...get(environmentPresentations.presentationsAtom)].map(([environmentId, environment]) => {
        const settings = get(serverEnvironment.settingsValueAtom(environmentId));
        const session = AsyncResult.getOrElse(
          get(environmentSession.sessionStateAtom(environmentId)),
          () => null,
        );
        return [
          environmentId,
          {
            label: environment.entry.target.label,
            corrections: settings?.usageFolderCorrections ?? {},
            editable:
              environment.connection.phase === "connected" &&
              settings !== null &&
              session !== null &&
              sessionGrantsScope(session, AuthSettingsWriteScope),
          },
        ] as const;
      }),
    ),
);

function useSaveCorrections() {
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  return async (
    environmentId: EnvironmentId,
    patch: Readonly<Record<string, string | null>>,
  ): Promise<boolean> => {
    if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) return false;
    const saved = await updateSettings({
      environmentId,
      input: { patch: { usageFolderCorrections: patch } },
    });
    return saved._tag === "Success";
  };
}

export function UsageFolderTable({
  folders,
  metric,
  figures,
}: {
  readonly folders: MergedUsage["folders"];
  readonly metric: "tokens" | "cost";
  readonly figures: string;
}) {
  const gt = useGT();
  const locale = useLocale();
  const valueOf = (folder: MergedUsage["folders"][number]) =>
    metric === "tokens" ? folder.totalTokens : folder.costUsd;
  const ranked = folders.toSorted((left, right) => valueOf(right) - valueOf(left));
  const [showAll, setShowAll] = useState(false);
  const environments = useAtomValue(correctionsAtom);
  const [editing, setEditing] = useState<string | null>(null);
  const hiddenCount = showAll ? 0 : Math.max(0, ranked.length - FOLDERS_SHOWN);
  const peak = ranked[0] === undefined ? 0 : valueOf(ranked[0]);
  const namesEnvironment = new Set(folders.map((folder) => folder.environmentId)).size > 1;
  return (
    <>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-right text-xs text-muted-foreground">
            <th className="py-2 pr-3 pl-2 text-left font-normal">#</th>
            <th className="w-full py-2 text-left font-normal">
              <T>Project</T>
            </th>
            <th className="py-2 pl-6 font-normal">
              <T>Cost</T>
            </th>
            <th className="hidden py-2 pl-6 font-normal sm:table-cell">
              <T context="column heading, percentage share">Share</T>
            </th>
            <th className="py-2 pr-2 pl-6 font-normal">
              <T>Tokens</T>
            </th>
          </tr>
        </thead>
        <tbody>
          {ranked.length === 0 ? (
            <tr>
              <td colSpan={5} className="py-6 text-center text-muted-foreground">
                <T>No activity in this window.</T>
              </td>
            </tr>
          ) : (
            ranked.slice(0, ranked.length - hiddenCount).map((folder, index) => {
              const value = valueOf(folder);
              const path = folder.folder;
              const name =
                path === null
                  ? gt`Unknown folder`
                  : (path.split(/[\\/]/).findLast(Boolean) ?? path);
              const detail = [path, namesEnvironment ? folder.environmentLabel : null]
                .filter(Boolean)
                .join(" · ");
              const key = `${folder.environmentId}:${path ?? ""}`;
              const environment = environments.get(folder.environmentId);
              return (
                <tr
                  key={key}
                  className="border-b border-border/50 text-right whitespace-nowrap text-muted-foreground tabular-nums transition-colors hover:bg-muted/50"
                >
                  <td className="py-2.5 pr-3 pl-2 text-left text-xs">{index + 1}</td>
                  <td className="py-2.5 text-left whitespace-normal">
                    <div className="flex items-center gap-1 text-foreground">
                      {name}
                      {path !== null && environment?.editable && editing !== key ? (
                        <Button
                          variant="ghost-muted"
                          size="icon-micro"
                          aria-label={gt`Change the path of ${{ name }}`}
                          onClick={() => setEditing(key)}
                        >
                          <PencilIcon />
                        </Button>
                      ) : null}
                    </div>
                    {path !== null && environment !== undefined && editing === key ? (
                      <FolderPathForm
                        environmentId={folder.environmentId}
                        folder={path}
                        corrections={environment.corrections}
                        onClose={() => setEditing(null)}
                      />
                    ) : detail ? (
                      <div className="text-xs break-all">{detail}</div>
                    ) : null}
                    {value > 0 && peak > 0 ? (
                      <div aria-hidden className={cn("mt-1.5 h-0.5 max-w-48", figures)}>
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{ width: `max(0.5rem, ${(value / peak) * 100}%)` }}
                        />
                      </div>
                    ) : null}
                  </td>
                  <td className={cn("py-2.5 pl-6 text-foreground", figures)}>
                    {isModelCostUnknown(folder) ? (
                      <span className="text-muted-foreground">
                        <T>Unpriced</T>
                      </span>
                    ) : (
                      formatUsd(folder.costUsd, locale)
                    )}
                  </td>
                  <td className={cn("hidden py-2.5 pl-6 sm:table-cell", figures)}>
                    {formatPercent(
                      metric === "tokens" ? folder.tokenShare : folder.costShare,
                      undefined,
                      locale,
                    )}
                  </td>
                  <td className={cn("py-2.5 pr-2 pl-6", figures)}>
                    {formatTokens(folder.totalTokens, locale)}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
      {ranked.length > FOLDERS_SHOWN ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          aria-expanded={showAll}
          onClick={() => setShowAll((current) => !current)}
        >
          {showAll ? gt`Show fewer` : gt`Show ${{ count: hiddenCount }} more`}
        </Button>
      ) : null}
      <CorrectedPaths namesEnvironment={namesEnvironment} />
    </>
  );
}

function FolderPathForm({
  environmentId,
  folder,
  corrections,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly folder: string;
  readonly corrections: FolderCorrections;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const saveCorrections = useSaveCorrections();
  const [value, setValue] = useState(folder);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    const plan = planFolderCorrection(corrections, folder, value);
    if (plan.status === "unchanged") return onClose();
    if (plan.status === "invalid") {
      setError(
        plan.reason === "notAbsolute"
          ? gt`Enter the full path, such as ${{ folder }}.`
          : gt`This path was already corrected. Remove it from the list below first.`,
      );
      return;
    }
    setSaving(true);
    const saved = await saveCorrections(environmentId, plan.patch);
    setSaving(false);
    if (saved) onClose();
    else setError(gt`Could not save. Try again.`);
  };
  return (
    <form
      className="flex max-w-lg flex-col gap-1.5 py-1"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        // Usage is a dialog itself; Escape should only leave the field.
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <Input
          autoFocus
          size="compact"
          font="mono"
          className="min-w-36 flex-1"
          aria-label={gt`Folder path`}
          aria-invalid={error !== null}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setError(null);
          }}
        />
        <Button type="submit" size="compact" disabled={saving}>
          <T>Save</T>
        </Button>
        <Button type="button" size="compact" variant="ghost" onClick={onClose}>
          <T>Cancel</T>
        </Button>
      </div>
      {error === null ? (
        <p className="text-xs">
          <T>
            Shorten the path to count a bigger folder as one project, or add a subfolder to count it
            on its own.
          </T>
        </p>
      ) : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {error}
        </p>
      )}
    </form>
  );
}

/** A correction can leave no row of its own, so every one is listed here to be taken back. */
function CorrectedPaths({ namesEnvironment }: { readonly namesEnvironment: boolean }) {
  const gt = useGT();
  const saveCorrections = useSaveCorrections();
  const [failed, setFailed] = useState(false);
  const entries = [...useAtomValue(correctionsAtom)].flatMap(([environmentId, environment]) =>
    Object.entries(environment.corrections)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([from, to]) => ({ environmentId, environment, from, to })),
  );
  if (entries.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 text-xs text-muted-foreground">
      <h3 className="font-medium text-foreground">
        <T>Corrected paths</T>
      </h3>
      <ul className="flex flex-col">
        {entries.map(({ environmentId, environment, from, to }) => (
          <li key={`${environmentId}:${from}`} className="flex items-center gap-1.5">
            <span className="break-all">{from}</span>
            {from === to ? null : (
              <>
                <ArrowRightIcon
                  role="img"
                  aria-label={gt`counts for`}
                  className="size-3 shrink-0"
                />
                <span className="break-all">{to}</span>
              </>
            )}
            {namesEnvironment ? <span>· {environment.label}</span> : null}
            {environment.editable ? (
              <Button
                variant="ghost"
                size="icon-micro"
                aria-label={gt`Remove the correction for ${{ path: from }}`}
                onClick={async () => {
                  setFailed(!(await saveCorrections(environmentId, { [from]: null })));
                }}
              >
                <XIcon />
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {failed ? (
        <p role="alert" className="text-destructive-foreground">
          <T>Could not save. Try again.</T>
        </p>
      ) : null}
    </div>
  );
}
