import { createHourlyCheck } from "@t3tools/client-runtime/app-store";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import { requireNativeModule } from "expo";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { Directory, File, Paths } from "expo-file-system";
import { Platform } from "react-native";

import { subscribeAppActive } from "../../lib/appState";
import { whenLaunchSettled } from "../../lib/launchSettled";
import { appAtomRegistry } from "../../state/atom-registry";
import { apkUrl, decodeSelfUpdateManifest, type SelfUpdateManifest } from "./selfUpdateManifest";

const nativeUpdater = () =>
  requireNativeModule<{
    readonly readApkVersionCode: (path: string) => Promise<number | null>;
    readonly canInstall: () => boolean;
    readonly openInstallPermission: () => Promise<void>;
    readonly install: (contentUri: string) => Promise<void>;
    readonly hasAutoBlocker: () => boolean;
    readonly openProtectionSettings: (playProtect: boolean) => Promise<void>;
  }>("T3SelfUpdate");

/** Set only in a fork's own build, which no store updates. */
const manifestUrl: string | undefined =
  Platform.OS === "android" ? Constants.expoConfig?.extra?.["selfUpdateUrl"] : undefined;

export interface SelfUpdate {
  readonly manifest: SelfUpdateManifest;
  /** `ready`: downloaded, and Android's installer was opened at least once. */
  readonly phase: "available" | "downloading" | "ready";
  /** Downloaded part, from 0 to 1. */
  readonly progress: number;
}

export const selfUpdateAtom = Atom.make<SelfUpdate | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:self-update"),
);

const installedVersionCode = () => Number(Application.nativeBuildVersion ?? 0);
const updatesDirectory = () => new Directory(Paths.cache, "updates");
const apkFile = (versionCode: number) => new File(updatesDirectory(), `t3-${versionCode}.apk`);
/** Remembers that someone went to switch a protection off, so the app can ask to switch it on. */
const protectionMarker = () => new File(Paths.document, "update-protection-opened");

const readVersionCode = (file: File) =>
  file.exists
    ? nativeUpdater().readApkVersionCode(decodeURI(file.uri.replace(/^file:\/\//, "")))
    : Promise.resolve(null);

async function check(url: string): Promise<void> {
  const response = await fetch(url, { headers: { "cache-control": "no-cache" } });
  if (!response.ok) throw new Error(`The update check failed with ${response.status}.`);
  const manifest = Option.getOrThrow(decodeSelfUpdateManifest(await response.json()));
  const current = appAtomRegistry.get(selfUpdateAtom);
  if (manifest.versionCode <= installedVersionCode()) {
    appAtomRegistry.set(selfUpdateAtom, null);
    const directory = updatesDirectory();
    if (directory.exists) directory.delete();
    return;
  }
  if (current?.phase === "downloading") return;
  if (current?.manifest.versionCode === manifest.versionCode) return;
  appAtomRegistry.set(selfUpdateAtom, { manifest, phase: "available", progress: 0 });
}

async function download(url: string, manifest: SelfUpdateManifest): Promise<File> {
  const target = apkFile(manifest.versionCode);
  if ((await readVersionCode(target)) === manifest.versionCode) return target;
  const directory = updatesDirectory();
  // Leftovers are older versions and downloads that stopped halfway.
  if (directory.exists) directory.delete();
  directory.create({ intermediates: true });
  const part = new File(directory, "download.part");
  let shown = 0;
  await File.downloadFileAsync(apkUrl(url, manifest), part, {
    idempotent: true,
    onProgress: ({ bytesWritten }) => {
      const progress = Math.min(1, bytesWritten / manifest.size);
      if (progress - shown < 0.01) return;
      shown = progress;
      appAtomRegistry.set(selfUpdateAtom, { manifest, phase: "downloading", progress });
    },
  });
  if (part.size !== manifest.size) throw new Error("The download is incomplete.");
  if ((await readVersionCode(part)) !== manifest.versionCode) {
    throw new Error("The downloaded file is not this update.");
  }
  await part.move(target);
  return apkFile(manifest.versionCode);
}

let waitsForPermission = false;

async function install(versionCode: number): Promise<void> {
  const updater = nativeUpdater();
  if (!updater.canInstall()) {
    waitsForPermission = true;
    await updater.openInstallPermission();
    return;
  }
  waitsForPermission = false;
  await updater.install(apkFile(versionCode).contentUri);
}

/** Downloads the offered APK unless it is already here, then opens Android's installer. */
export async function runSelfUpdate(): Promise<void> {
  const update = appAtomRegistry.get(selfUpdateAtom);
  if (manifestUrl === undefined || update === null || update.phase === "downloading") return;
  const { manifest } = update;
  appAtomRegistry.set(selfUpdateAtom, { manifest, phase: "downloading", progress: 0 });
  try {
    await download(manifestUrl, manifest);
  } catch (error) {
    appAtomRegistry.set(selfUpdateAtom, { manifest, phase: "available", progress: 0 });
    throw error;
  }
  appAtomRegistry.set(selfUpdateAtom, { manifest, phase: "ready", progress: 1 });
  await install(manifest.versionCode);
}

export const hasAutoBlocker = () => nativeUpdater().hasAutoBlocker();

export async function openProtectionSettings(playProtect: boolean): Promise<void> {
  protectionMarker().write(String(installedVersionCode()));
  await nativeUpdater().openProtectionSettings(playProtect);
}

/** Whether the app was updated since someone went to switch a protection off. */
export function protectionReminderDue(): boolean {
  if (manifestUrl === undefined) return false;
  const marker = protectionMarker();
  return marker.exists && Number(marker.textSync()) < installedVersionCode();
}

export function clearProtectionReminder(): void {
  const marker = protectionMarker();
  if (marker.exists) marker.delete();
}

export function installSelfUpdateChecks(): () => void {
  if (manifestUrl === undefined) return () => {};
  const hourlyCheck = createHourlyCheck(() => check(manifestUrl));
  void whenLaunchSettled().then(hourlyCheck);
  return subscribeAppActive(() => {
    const update = appAtomRegistry.get(selfUpdateAtom);
    // Back from the permission screen: go on without another tap.
    if (waitsForPermission && update?.phase === "ready" && nativeUpdater().canInstall()) {
      void install(update.manifest.versionCode).catch(() => {});
    }
    void whenLaunchSettled().then(hourlyCheck);
  });
}
