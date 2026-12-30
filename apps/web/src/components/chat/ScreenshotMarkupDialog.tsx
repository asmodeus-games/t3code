import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useRef, useState } from "react";

import { type ComposerImageAttachment, useComposerDraftStore } from "~/composerDraftStore";
import { isContextMenuOpen } from "~/contextMenuFallback";

import { randomUUID } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import {
  type EditedImage,
  type ImageAnnotationHandle,
  ImageAnnotationOverlay,
} from "./ImageAnnotationOverlay";
import { readComposerImageBytes } from "./composerAttachmentFiles";
import { composerFloatingLayerProps } from "./composerEventScope";
import { ZoomableImage } from "./ZoomableImage";

export interface ScreenshotMarkupCapture {
  readonly file: File;
  /** An object URL of `file`, made by whoever opens the dialog. */
  readonly src: string;
  /** What the screenshot shows, for the agent: a page address, or a device. */
  readonly pageUrl: string;
  readonly pageTitle: string | null;
}

/** Draw on a screenshot, write what should change, and put both into the thread's composer. */
export function ScreenshotMarkupDialog({
  threadRef,
  capture,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly capture: ScreenshotMarkupCapture;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const overlayRef = useRef<ImageAnnotationHandle>(null);
  const addPreviewAnnotation = useComposerDraftStore((store) => store.addPreviewAnnotation);
  const addImage = useComposerDraftStore((store) => store.addImage);

  // The dialog owns the capture's URL, and every way out ends here.
  const close = () => {
    URL.revokeObjectURL(capture.src);
    onClose();
  };

  const attach = async (file: File): Promise<EditedImage | null> => {
    const id = randomUUID();
    await readComposerImageBytes(file);
    // The composer owns this URL and releases it with the attachment.
    const previewUrl = URL.createObjectURL(file);
    const image = {
      type: "image",
      id,
      name: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      previewUrl,
      file,
    } satisfies ComposerImageAttachment;
    // The store drops an image over the attachment limit, and releases its URL.
    if (!addImage(threadRef, image)) {
      toastManager.add({
        type: "error",
        title: gt`Could not add the screenshot`,
        description: gt`Remove an attachment from the message and try again.`,
      });
      return null;
    }
    const size = { width: 0, height: 0 };
    addPreviewAnnotation(threadRef, {
      id,
      pageUrl: capture.pageUrl,
      pageTitle: capture.pageTitle,
      comment: comment.trim(),
      elements: [],
      regions: [],
      strokes: [],
      styleChanges: [],
      screenshot: { dataUrl: "", ...size, cropRect: { x: 0, y: 0, ...size } },
      createdAt: new Date().toISOString(),
    });
    return { src: previewUrl, file };
  };

  return (
    <Dialog
      open
      onOpenChange={(open, eventDetails) => {
        if (open) return;
        // A stray click beside the image must not throw the drawing away.
        if (
          saving ||
          eventDetails.reason === "outside-press" ||
          (eventDetails.reason === "escape-key" && isContextMenuOpen())
        ) {
          eventDetails.cancel();
          return;
        }
        close();
      }}
    >
      <DialogPopup
        {...composerFloatingLayerProps}
        variant="media"
        mediaControlsPlacement="inside"
        showCloseButton={false}
        bottomStickOnMobile={false}
        className="row-start-1 h-full max-h-[92vh] w-[92vw] max-w-[92vw] items-center justify-center overflow-visible [--media-width:92vw] [--media-height:min(calc((100vh-var(--native-titlebar-height,0px))*0.86),calc(100vh-var(--native-titlebar-height,0px)-160px))] sm:[--media-width:calc(92vw-96px)]"
      >
        <DialogTitle className="sr-only">{gt`Mark up screenshot`}</DialogTitle>
        <div className="absolute end-0 top-0 z-20">
          <Button
            type="button"
            size="icon"
            variant="media-action"
            disabled={saving}
            onClick={close}
            aria-label={gt`Discard screenshot`}
          >
            <XIcon aria-hidden="true" />
          </Button>
        </div>
        <div className="relative isolate z-10 mt-10 flex max-h-full max-w-[var(--media-width)] flex-col items-center gap-3">
          <ZoomableImage
            src={capture.src}
            name={capture.file.name}
            mimeType={capture.file.type}
            onError={() => {
              toastManager.add({ type: "error", title: gt`The screenshot could not be shown.` });
              close();
            }}
            overlay={
              <ImageAnnotationOverlay
                ref={overlayRef}
                target={{
                  file: capture.file,
                  name: capture.file.name,
                  mimeType: capture.file.type,
                  save: attach,
                }}
                doneLabel={gt`Add to chat`}
                onStatusChange={(status) => setSaving(status.saving)}
                onSaved={close}
                // Done without a drawing: the screenshot and comment are still worth adding.
                onExit={() => {
                  if (saving) return;
                  setSaving(true);
                  void attach(capture.file)
                    .catch(() => null)
                    .then((added) => {
                      if (added) close();
                      else setSaving(false);
                    });
                }}
              />
            }
          />
          <div className="w-[min(32rem,var(--media-width))] rounded-lg bg-popover shadow-lg">
            <Input
              aria-label={gt`Comment for the agent`}
              placeholder={gt`What should change?`}
              dir={textDirection(comment)}
              value={comment}
              disabled={saving}
              onChange={(event) => setComment(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key !== "Enter") return;
                event.preventDefault();
                event.stopPropagation();
                overlayRef.current?.done();
              }}
            />
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
