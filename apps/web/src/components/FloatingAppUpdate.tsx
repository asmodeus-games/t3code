import { useMessages } from "gt-react";
import { useState } from "react";

import { useDesktopUpdateState } from "../state/desktopUpdate";
import {
  getDesktopUpdateButtonTooltip,
  resolveDesktopUpdateButtonAction,
} from "./desktopUpdate.logic";
import { DesktopUpdateStatusIcon } from "./sidebar/DesktopUpdateStatusIcon";
import { confirmAndInstallLocalUpdate, downloadLocalUpdate } from "./sidebar/SidebarUpdatePill";
import { Button } from "./ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";

/** Shows only while the desktop app has an update: one click downloads it, then asks to restart. */
export function FloatingAppUpdate() {
  const state = useDesktopUpdateState();
  const messages = useMessages();
  const [isPending, setIsPending] = useState(false);

  if (!state) return null;
  const isDownloading = state.status === "downloading";
  const action = resolveDesktopUpdateButtonAction(state);
  if (action === "none" && !isDownloading) return null;
  const label = getDesktopUpdateButtonTooltip(state, messages);

  const update = async () => {
    const bridge = window.desktopBridge;
    if (!bridge || isPending || isDownloading) return;
    setIsPending(true);
    try {
      if (action === "download") {
        const version = await downloadLocalUpdate(bridge, { notifyDownloaded: false });
        if (version === null) return;
      }
      await confirmAndInstallLocalUpdate(bridge, await bridge.getUpdateState());
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div
      className="fixed right-4 bottom-4 z-40 rounded-full shadow-lg max-xl:bottom-40"
      data-floating-update=""
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              size="icon-xl-pill"
              aria-label={label}
              aria-disabled={isDownloading || isPending}
              onClick={() => void update()}
            />
          }
        >
          <DesktopUpdateStatusIcon
            status={
              isDownloading ? "downloading" : action === "install" ? "downloaded" : "available"
            }
            downloadPercent={state.downloadPercent}
          />
        </TooltipTrigger>
        <TooltipPopup side="left">{label}</TooltipPopup>
      </Tooltip>
    </div>
  );
}
