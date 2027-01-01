import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import { apkUrl, decodeSelfUpdateManifest } from "./selfUpdateManifest";

describe("self-update manifest", () => {
  const manifest = { version: "1.2.3-custom.1", versionCode: 7, file: "t3-7.apk", size: 10 };

  it("takes the APK from its own folder", () => {
    const decoded = Option.getOrThrow(decodeSelfUpdateManifest(manifest));
    expect(apkUrl("https://host.test/u/key/android.json", decoded)).toBe(
      "https://host.test/u/key/t3-7.apk",
    );
  });

  it.each(["https://other.test/a.apk", "../a.apk", "//other.test/a.apk", "a.zip"])(
    "refuses %s",
    (file) => {
      expect(Option.isNone(decodeSelfUpdateManifest({ ...manifest, file }))).toBe(true);
    },
  );
});
