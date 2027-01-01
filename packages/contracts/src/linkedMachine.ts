import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/** A computer without T3 Code whose load this server reads over SSH. */
export const LinkedMachineConfig = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(60)),
  /** A host alias from the server's SSH config, or `user@host`. Never starts with a dash. */
  sshHost: TrimmedNonEmptyString.check(
    Schema.isMaxLength(255),
    Schema.isPattern(/^[A-Za-z0-9_][A-Za-z0-9_.@:%-]*$/),
  ),
});
export type LinkedMachineConfig = typeof LinkedMachineConfig.Type;

export const LinkedMachineConfigs = Schema.Array(LinkedMachineConfig).check(
  Schema.isMaxLength(16),
  Schema.makeFilter(
    (machines: ReadonlyArray<{ readonly sshHost: string }>) =>
      new Set(machines.map((machine) => machine.sshHost)).size === machines.length ||
      "SSH hosts must be unique.",
  ),
);
