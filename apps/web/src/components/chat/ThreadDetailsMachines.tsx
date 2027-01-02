import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { LinkedMachineConfig } from "@t3tools/contracts/linkedMachine";
import type {
  LinkedMachineUsage,
  MachineUsageSnapshot,
} from "@t3tools/contracts/resourceTelemetry";
import type { ClientSettings } from "@t3tools/contracts/settings";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import { MonitorIcon, PlusIcon, XIcon } from "lucide-react";
import { use, useId, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";

import { updateClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { isPageInView, subscribePageInView } from "../../lib/documentActivity";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { useEnvironments } from "../../state/environments";
import { environmentHostPressureAtom } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { HiddenThreadContext } from "./backgroundThread";
import { ThreadDetailsCollapsible } from "./ThreadDetailsCollapsible";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { MachineLoadRows } from "./ThreadDetailsMachineLoad";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS,
} from "./threadDetailsPanelStyles";

const IDLE_MACHINE_USAGE_ATOM = Atom.make(AsyncResult.initial<MachineUsageSnapshot, never>()).pipe(
  Atom.withLabel("thread-details:machines:idle"),
);

const isLinkedMachineConfig = Schema.is(LinkedMachineConfig);

export function ThreadDetailsViewSwitch({
  view,
}: {
  readonly view: ClientSettings["threadDetailsView"];
}) {
  const gt = useGT();
  return (
    <div className="px-2 pt-2">
      <ToggleGroup
        aria-label={gt`Show in thread details`}
        className="w-full *:flex-1"
        value={[view]}
        onValueChange={(next) => {
          const value = next[0];
          if (value === "usage" || value === "project") {
            updateClientSettings({ threadDetailsView: value });
          }
        }}
      >
        <Toggle value="usage">
          <T context="thread details view: load of the computers">Usage</T>
        </Toggle>
        <Toggle value="project">
          <T context="thread details view: checkout, branch and repositories">Project</T>
        </Toggle>
      </ToggleGroup>
    </div>
  );
}

function Machine({
  settingKey,
  name,
  note,
  onRemove,
  add,
  children,
}: {
  readonly settingKey: string;
  readonly name: string;
  readonly note: string | null;
  readonly onRemove?: (() => void) | undefined;
  /** The button that adds a computer, on the last row only. */
  readonly add?: ReactNode;
  /** Null leaves a plain row with nothing to fold. */
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const label = (
    <>
      <MonitorIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
      <span className="min-w-0 truncate">{name}</span>
    </>
  );
  const value =
    note !== null ? (
      <span
        className={cn(
          "shrink-0 text-xs font-normal text-muted-foreground",
          // Makes room for the remove button that covers it.
          onRemove &&
            children !== null &&
            "group-hover/machine:opacity-0 group-focus-within/machine:opacity-0 pointer-coarse:me-7 pointer-coarse:opacity-100!",
          add && children !== null && (onRemove ? "me-7 pointer-coarse:me-14" : "me-7"),
        )}
      >
        {note}
      </span>
    ) : null;
  const remove = onRemove ? (
    <span className="flex opacity-0 group-hover/machine:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
      <ThreadDetailsControl
        part="icon"
        variant="ghost"
        tone="muted"
        aria-label={gt`Remove ${{ name }}`}
        onClick={onRemove}
      >
        <XIcon className="size-3.5" aria-hidden />
      </ThreadDetailsControl>
    </span>
  ) : null;
  return (
    <section aria-label={name} className="group/machine flex flex-col">
      {children === null ? (
        <div className={cn("flex items-center", THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS)}>
          {label}
          <span className="ms-auto flex shrink-0 items-center">
            {value}
            {remove}
            {add}
          </span>
        </div>
      ) : (
        <ThreadDetailsCollapsible
          settingKey={settingKey}
          label={label}
          value={value}
          action={
            remove || add ? (
              <>
                {remove}
                {add}
              </>
            ) : null
          }
        >
          {children}
        </ThreadDetailsCollapsible>
      )}
    </section>
  );
}

function LinkedMachine({
  environmentId,
  machine,
  onRemove,
  add,
}: {
  readonly environmentId: EnvironmentId;
  readonly machine: LinkedMachineUsage;
  readonly onRemove?: (() => void) | undefined;
  readonly add?: ReactNode;
}) {
  const gt = useGT();
  return (
    <Machine
      settingKey={`machine:${environmentId}:${machine.sshHost}`}
      name={machine.name}
      onRemove={onRemove}
      add={add}
      note={
        machine.status === "online"
          ? null
          : machine.status === "connecting"
            ? gt`Connecting`
            : gt({ context: "a computer that is off or unreachable" })`Offline`
      }
    >
      {machine.resources || machine.detail ? (
        <>
          {machine.resources ? <MachineLoadRows snapshot={machine.resources} /> : null}
          {machine.detail ? (
            <p className="px-2.5 pb-1 text-xs break-words text-muted-foreground">
              {machine.detail}
            </p>
          ) : null}
        </>
      ) : null}
    </Machine>
  );
}

function useSaveLinkedMachines(environmentId: EnvironmentId) {
  const gt = useGT();
  const m = useMessages();
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  /** Returns what went wrong, or null once saved. */
  return async (linkedMachines: ReadonlyArray<LinkedMachineConfig>): Promise<string | null> => {
    if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) {
      return gt`This connection cannot change settings.`;
    }
    const saved = await update({ environmentId, input: { patch: { linkedMachines } } });
    if (saved._tag === "Success") return null;
    const error = Cause.squash(saved.cause);
    return error instanceof Error
      ? (thrownErrorMessage(error, m) ?? error.message)
      : gt`The settings could not be saved.`;
  };
}

function EnvironmentMachines({
  environmentId,
  label,
  connected,
  active,
  linkedConfigs,
  add,
}: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connected: boolean;
  readonly active: boolean;
  readonly linkedConfigs: ReadonlyArray<LinkedMachineConfig>;
  readonly add: ReactNode;
}) {
  const gt = useGT();
  const save = useSaveLinkedMachines(environmentId);
  const result = useAtomValue(
    active && connected
      ? serverEnvironment.machineUsage({ environmentId, input: {} })
      : IDLE_MACHINE_USAGE_ATOM,
  );
  const pressure = useAtomValue(environmentHostPressureAtom, (pressures) =>
    pressures.get(environmentId),
  );
  const usage = result._tag === "Success" ? result.value : null;
  const [removeError, setRemoveError] = useState<string | null>(null);
  return (
    <>
      <Machine
        settingKey={`machine:${environmentId}`}
        name={label}
        add={connected && linkedConfigs.length > 0 ? null : add}
        note={
          !connected
            ? gt({ context: "a computer that is off or unreachable" })`Offline`
            : result._tag === "Failure"
              ? gt`Unavailable`
              : null
        }
      >
        {usage ? <MachineLoadRows snapshot={usage.host} pressure={pressure} /> : null}
      </Machine>
      {connected
        ? linkedConfigs.map((config, index) => (
            <LinkedMachine
              key={config.sshHost}
              environmentId={environmentId}
              add={index === linkedConfigs.length - 1 ? add : null}
              machine={
                usage?.linked.find((machine) => machine.sshHost === config.sshHost) ?? {
                  ...config,
                  status: "connecting",
                  resources: null,
                }
              }
              onRemove={() =>
                void save(linkedConfigs.filter((other) => other.sshHost !== config.sshHost)).then(
                  setRemoveError,
                )
              }
            />
          ))
        : null}
      {removeError ? (
        <p role="alert" className="px-2.5 pb-1 text-xs text-error-foreground">
          {removeError}
        </p>
      ) : null}
    </>
  );
}

function AddMachineDialog({
  environmentId,
  environmentLabel,
  linkedConfigs,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly linkedConfigs: ReadonlyArray<LinkedMachineConfig>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const id = useId();
  const save = useSaveLinkedMachines(environmentId);
  const [name, setName] = useState("");
  const [sshHost, setSshHost] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const machine = { name: name.trim(), sshHost: sshHost.trim() };
    if (linkedConfigs.some((other) => other.sshHost === machine.sshHost)) {
      setError(gt`This computer is already in the list.`);
      return;
    }
    if (!isLinkedMachineConfig(machine)) {
      setError(gt`Enter a name and an SSH host such as user@192.168.0.10.`);
      return;
    }
    setBusy(true);
    const failure = await save([...linkedConfigs, machine]);
    setBusy(false);
    if (failure === null) onClose();
    else setError(failure);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup>
        <form className="flex min-h-0 flex-col" onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>
              <T>Add a computer</T>
            </DialogTitle>
            <DialogDescription>
              {gt`${{ server: environmentLabel }} reads its load over SSH. It needs Linux and a key that works without a password.`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-name`}>
                  <T context="name of a computer">Name</T>
                </Label>
                <Input
                  id={`${id}-name`}
                  autoFocus
                  required
                  value={name}
                  disabled={busy}
                  onChange={(event) => {
                    setName(event.target.value);
                    setError(null);
                  }}
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-host`}>
                  <T>SSH host</T>
                </Label>
                <Input
                  id={`${id}-host`}
                  dir="ltr"
                  required
                  value={sshHost}
                  disabled={busy}
                  placeholder={gt`user@host or SSH alias`}
                  onChange={(event) => {
                    setSshHost(event.target.value);
                    setError(null);
                  }}
                />
              </div>
              {error ? (
                <p role="alert" className="text-sm text-error-foreground">
                  {error}
                </p>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={busy}>
              <T context="verb">Add</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/** The load of every connected environment and of the computers each one reads over SSH. */
export function ThreadDetailsMachines({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const hiddenThread = use(HiddenThreadContext);
  const view = useOwnerWindow();
  const inView = useSyncExternalStore(
    (listener) => subscribePageInView(listener, view),
    () => isPageInView(view),
  );
  const { environments } = useEnvironments();
  const [adding, setAdding] = useState(false);
  // The thread's own machine leads.
  const ordered = environments.toSorted(
    (left, right) =>
      Number(right.environmentId === environmentId) - Number(left.environmentId === environmentId),
  );
  const own = ordered.find((environment) => environment.environmentId === environmentId);
  const linkedOf = (environment: (typeof environments)[number]) =>
    environment.serverConfig?.settings.linkedMachines ?? [];
  const add =
    own?.connection.phase === "connected" ? (
      <ThreadDetailsControl
        part="icon"
        variant="ghost"
        tone="muted"
        aria-label={gt`Add a computer`}
        title={gt`Add a computer`}
        onClick={() => setAdding(true)}
      >
        <PlusIcon className="size-3.5" aria-hidden />
      </ThreadDetailsControl>
    ) : null;
  return (
    <div
      role="group"
      aria-label={gt`Machine load`}
      data-thread-details-machines
      className="flex flex-col gap-1.5 px-2 pt-1.5 pb-2"
    >
      {ordered.map((environment, index) => (
        <EnvironmentMachines
          key={environment.environmentId}
          environmentId={environment.environmentId}
          label={environment.label}
          connected={environment.connection.phase === "connected"}
          active={!hiddenThread && inView}
          linkedConfigs={linkedOf(environment)}
          add={index === ordered.length - 1 ? add : null}
        />
      ))}
      {adding && own ? (
        <AddMachineDialog
          environmentId={environmentId}
          environmentLabel={own.label}
          linkedConfigs={linkedOf(own)}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </div>
  );
}
