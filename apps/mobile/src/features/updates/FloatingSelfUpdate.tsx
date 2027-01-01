import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react-native";
import { useEffect } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import {
  clearProtectionReminder,
  hasAutoBlocker,
  openProtectionSettings,
  protectionReminderDue,
  runSelfUpdate,
  selfUpdateAtom,
} from "./selfUpdate";

/** Shows only while this build's own server has a newer APK. One tap downloads and installs it. */
export function FloatingSelfUpdate() {
  const update = useAtomValue(selfUpdateAtom);
  const insets = useSafeAreaInsets();
  const { fabClearance } = useAndroidControlSizing();
  const gt = useGT();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks once per launch to switch a protection back on after the update it was switched off for
  useEffect(() => {
    if (!protectionReminderDue()) return;
    Dialog.alert(
      gt`Switch the protection back on`,
      gt`You opened the protection settings for an update. Check that the protection is on again.`,
      [
        { text: gt`Later`, style: "cancel" },
        { text: gt`Open settings`, onPress: () => void openProtectionSettings(!hasAutoBlocker()) },
        { text: gt`It is on`, onPress: clearProtectionReminder },
      ],
    );
  }, [gt]);

  if (update === null) return null;
  const downloading = update.phase === "downloading";

  const run = () =>
    void runSelfUpdate().catch((error: unknown) =>
      Dialog.alert(
        gt`Could not update`,
        error instanceof Error ? error.message : gt`Check your connection and try again.`,
      ),
    );

  const showBlockedHelp = () =>
    Dialog.alert(
      gt`Installation blocked?`,
      gt`If your phone shows a warning, first try "More details" and then "Install anyway". If that is missing, switch the protection off, install the update, and switch it back on.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        ...(hasAutoBlocker()
          ? [{ text: gt`Open Auto Blocker`, onPress: () => void openProtectionSettings(false) }]
          : []),
        { text: gt`Open Play Protect`, onPress: () => void openProtectionSettings(true) },
      ],
    );

  const press = () => {
    if (update.phase !== "ready") return run();
    void Dialog.choose(gt`Update ${{ version: update.manifest.version }}`, [
      { text: gt`Install`, onPress: run },
      { text: gt`Installation blocked?`, onPress: showBlockedHelp },
    ]);
  };

  return (
    <View
      pointerEvents="box-none"
      className="absolute"
      style={{ right: insets.right + 16, bottom: insets.bottom + fabClearance + 16 }}
    >
      <Pressable
        accessibilityLabel={gt`Update to ${{ version: update.manifest.version }}`}
        accessibilityRole="button"
        accessibilityState={{ busy: downloading }}
        className="size-14 items-center justify-center rounded-full bg-primary shadow-lg shadow-black/25 active:opacity-80"
        disabled={downloading}
        onPress={press}
      >
        {downloading ? (
          <Text className="text-sm font-semibold text-primary-foreground">
            {Math.floor(update.progress * 100)}%
          </Text>
        ) : (
          <SymbolView
            name="arrow.down.circle"
            size={26}
            tintColorClassName="accent-primary-foreground"
            type="monochrome"
          />
        )}
      </Pressable>
    </View>
  );
}
