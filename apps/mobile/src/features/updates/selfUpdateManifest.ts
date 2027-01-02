import * as Schema from "effect/Schema";

/** `android.json` of a self-hosted release, next to the APK it names. */
const SelfUpdateManifest = Schema.Struct({
  version: Schema.String,
  versionCode: Schema.Int,
  // A plain file name: the APK always comes from the manifest's own folder.
  file: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._-]*\.apk$/)),
  size: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type SelfUpdateManifest = typeof SelfUpdateManifest.Type;

export const decodeSelfUpdateManifest = Schema.decodeUnknownOption(SelfUpdateManifest);

export function apkUrl(manifestUrl: string, manifest: SelfUpdateManifest): string {
  return new URL(manifest.file, manifestUrl).toString();
}
