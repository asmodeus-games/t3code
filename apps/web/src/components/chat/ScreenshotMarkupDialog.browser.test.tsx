import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { useComposerDraftStore } from "~/composerDraftStore";
import { ScreenshotMarkupDialog } from "./ScreenshotMarkupDialog";

async function screenshot(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((made) => resolve(made!)));
  const file = new File([blob], "shot.png", { type: "image/png" });
  return {
    file,
    src: URL.createObjectURL(file),
    pageUrl: "http://localhost:5173/login",
    pageTitle: "Login",
  };
}

// Each test writes to its own thread, so no draft carries over.
const thread = (id: string) => scopeThreadRef(EnvironmentId.make("env"), ThreadId.make(id));
const draft = (id: string) => useComposerDraftStore.getState().getComposerDraft(thread(id));

async function markedPixels(file: File) {
  const bitmap = await createImageBitmap(file);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d")!;
  context.drawImage(bitmap, 0, 0);
  const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
  let marked = 0;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index]! < 250 || data[index + 1]! < 250 || data[index + 2]! < 250) marked++;
  }
  return { marked, width: bitmap.width, height: bitmap.height };
}

describe("ScreenshotMarkupDialog", () => {
  it("puts the drawing and the comment into the composer", async () => {
    const onClose = vi.fn();
    await using _screen = await render(
      <ScreenshotMarkupDialog
        threadRef={thread("drawn")}
        capture={await screenshot(800, 500)}
        onClose={onClose}
      />,
      { router: false },
    );
    const surface = page.getByRole("img", { name: /Draw on/ });
    await expect.element(surface).toBeVisible();
    await userEvent.dragAndDrop(surface, surface, {
      sourcePosition: { x: 100, y: 100 },
      targetPosition: { x: 300, y: 200 },
    });
    // The drawing tools' letter shortcuts must not swallow what is typed here.
    const comment = page.getByRole("textbox", { name: "Comment for the agent" });
    await userEvent.type(comment, "date text a bit larger");
    await userEvent.click(page.getByRole("button", { name: "Add to chat" }));

    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    const { images, previewAnnotations, prompt } = draft("drawn")!;
    expect(images).toHaveLength(1);
    expect(previewAnnotations).toMatchObject([
      {
        id: images[0]!.id,
        comment: "date text a bit larger",
        pageUrl: "http://localhost:5173/login",
        pageTitle: "Login",
      },
    ]);
    expect(prompt).toContain("date text a bit larger");
    const saved = await markedPixels(images[0]!.file!);
    expect(saved).toMatchObject({ width: 800, height: 500 });
    expect(saved.marked).toBeGreaterThan(100);
  });

  it.each([
    ["box", "B"],
    ["circle", "C"],
    ["line", "L"],
  ])("draws a %s and erases it again", async (shape, key) => {
    const onClose = vi.fn();
    await using _screen = await render(
      <ScreenshotMarkupDialog
        threadRef={thread(shape)}
        capture={await screenshot(800, 500)}
        onClose={onClose}
      />,
      { router: false },
    );
    const surface = page.getByRole("img", { name: /Draw on/ });
    const undo = page.getByRole("button", { name: "Undo" });
    const drag = () =>
      userEvent.dragAndDrop(surface, surface, {
        sourcePosition: { x: 100, y: 100 },
        targetPosition: { x: 300, y: 200 },
      });
    await userEvent.click(page.getByRole("button", { name: `Draw a ${shape} (${key})` }));
    await drag();
    expect(surface.element().querySelectorAll("path")).toHaveLength(1);

    await userEvent.click(page.getByRole("button", { name: "Erase a stroke (E)" }));
    await userEvent.click(surface, { position: { x: 200, y: 150 } });
    expect(surface.element().querySelectorAll("path")).toHaveLength(0);

    await userEvent.click(undo);
    await userEvent.click(page.getByRole("button", { name: "Add to chat" }));
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect((await markedPixels(draft(shape)!.images[0]!.file!)).marked).toBeGreaterThan(100);
  });

  it("adds an undrawn screenshot when Enter is pressed in the comment", async () => {
    const onClose = vi.fn();
    await using _screen = await render(
      <ScreenshotMarkupDialog
        threadRef={thread("undrawn")}
        capture={await screenshot(800, 500)}
        onClose={onClose}
      />,
      { router: false },
    );
    await userEvent.type(
      page.getByRole("textbox", { name: "Comment for the agent" }),
      "Looks off{Enter}",
    );
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(draft("undrawn")?.images).toHaveLength(1);
    expect(draft("undrawn")?.previewAnnotations[0]?.comment).toBe("Looks off");
  });

  it.each([
    { name: "a phone screenshot in a desktop window", window: [1280, 800], shot: [1080, 2400] },
    { name: "a page in a phone window", window: [390, 844], shot: [1280, 800] },
    { name: "a phone screenshot in a phone window", window: [390, 844], shot: [1080, 2400] },
  ] as const)("keeps every control on screen for $name", async ({ window: view, shot }) => {
    await page.viewport(view[0], view[1]);
    await using _screen = await render(
      <ScreenshotMarkupDialog
        threadRef={thread("layout")}
        capture={await screenshot(shot[0], shot[1])}
        onClose={vi.fn()}
      />,
      { router: false },
    );
    const add = page.getByRole("button", { name: "Add to chat" });
    await expect.element(add).toBeVisible();
    const boxes = [
      add,
      page.getByRole("textbox", { name: "Comment for the agent" }),
      page.getByRole("button", { name: "Discard screenshot" }),
      page.getByRole("img", { name: /Draw on/ }),
      page
        .getByRole("radiogroup", { name: "Drawing tool" })
        .or(page.getByRole("group", { name: "Drawing tool" })),
    ].map((locator) => locator.element().getBoundingClientRect());
    for (const box of boxes) {
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.bottom).toBeLessThanOrEqual(view[1]);
      expect(box.right).toBeLessThanOrEqual(view[0]);
    }
    const [addBox, commentBox, closeBox, imageBox] = boxes;
    expect(imageBox!.height).toBeGreaterThan(150);
    expect(addBox!.bottom).toBeLessThanOrEqual(imageBox!.top);
    expect(commentBox!.top).toBeGreaterThanOrEqual(imageBox!.bottom);
    const overlaps =
      closeBox!.left < addBox!.right &&
      closeBox!.right > addBox!.left &&
      closeBox!.top < addBox!.bottom &&
      closeBox!.bottom > addBox!.top;
    expect(overlaps).toBe(false);
  });
});
