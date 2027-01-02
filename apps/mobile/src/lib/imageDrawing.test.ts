import { describe, expect, it } from "vite-plus/test";

import {
  drawnImageFile,
  eraseMark,
  finishMark,
  fitImage,
  type ImageMark,
  moveMark,
  pinchImage,
  startMark,
  toImagePoint,
} from "./imageDrawing";

const image = { width: 2000, height: 1000 };
const screen = { width: 400, height: 800 };
const fitted = fitImage(image, screen);

const drag = (
  kind: ImageMark["kind"],
  from: readonly [number, number],
  to: readonly [number, number],
  id = 1,
) =>
  finishMark(
    moveMark(startMark(kind, { x: from[0], y: from[1] }, "#ef4444", fitted), {
      x: to[0],
      y: to[1],
    }),
    image,
    id,
  );

describe("image drawing", () => {
  it("centres the whole image and never enlarges a small one", () => {
    expect(fitted).toEqual({ scale: 0.2, x: 0, y: 300 });
    expect(fitImage({ width: 100, height: 100 }, screen)).toEqual({ scale: 1, x: 150, y: 350 });
  });

  it("keeps the image point between the fingers in place while zooming", () => {
    const from = [
      { x: 150, y: 400 },
      { x: 250, y: 400 },
    ] as const;
    const to = [
      { x: 0, y: 400 },
      { x: 400, y: 400 },
    ] as const;
    const zoomed = pinchImage(fitted, from, to, image, screen);
    expect(zoomed.scale).toBeCloseTo(0.8);
    expect(toImagePoint({ x: 200, y: 400 }, zoomed)).toEqual(
      toImagePoint({ x: 200, y: 400 }, fitted),
    );
  });

  it("limits the zoom and never moves the image off the screen", () => {
    const near = [
      { x: 199, y: 400 },
      { x: 201, y: 400 },
    ] as const;
    const far = [
      { x: 0, y: 400 },
      { x: 400, y: 400 },
    ] as const;
    const closest = pinchImage(fitted, near, far, image, screen);
    expect(closest.scale).toBeCloseTo(1.6);
    expect(pinchImage(closest, far, near, image, screen)).toEqual(fitted);
    const shift = (by: number) =>
      [
        { x: far[0].x + by, y: 400 },
        { x: far[1].x + by, y: 400 },
      ] as const;
    expect(pinchImage(closest, far, shift(99_999), image, screen).x).toBe(0);
    expect(pinchImage(closest, far, shift(-99_999), image, screen).x).toBeCloseTo(400 - 3200);
  });

  it("draws finer lines the closer you are", () => {
    const at = { x: 0, y: 0 };
    expect(startMark("draw", at, "#000000", fitted).width).toBeCloseTo(20);
    expect(startMark("draw", at, "#000000", { ...fitted, scale: 1.6 }).width).toBeCloseTo(2.5);
  });

  it("ignores a tap that draws nothing", () => {
    expect(drag("box", [100, 100], [101, 101])).toBeNull();
    expect(finishMark(startMark("draw", { x: 1, y: 1 }, "#000000", fitted), image, 1)).toBeNull();
  });

  it("erases what the finger hits, inner marks before the box around them", () => {
    const line = drag("line", [300, 300], [600, 600], 1)!;
    const box = drag("box", [100, 100], [1500, 900], 2)!;
    const marks = [line, box];
    expect(eraseMark(marks, { x: 450, y: 460 }, fitted)).toEqual([box]);
    // Inside the line's bounds, but far from the line itself.
    expect(eraseMark(marks, { x: 590, y: 310 }, fitted)).toEqual([line]);
    expect(eraseMark(marks, { x: 1900, y: 950 }, fitted)).toBe(marks);
  });

  it("names the copy after its format", () => {
    expect(drawnImageFile("photo.jpg", "image/jpeg")).toEqual({
      name: "photo.jpg",
      mimeType: "image/jpeg",
    });
    expect(drawnImageFile("shot.v2.webp", "image/webp")).toEqual({
      name: "shot.v2.png",
      mimeType: "image/png",
    });
  });
});
