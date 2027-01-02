import { createCanvas } from "./imageCanvas";
import { encodeCanvas } from "./imageCompression";

// A vector file often reports a tiny default size; drawing on it needs real pixels.
const MIN_VECTOR_SIDE = 2048;

async function rasterizeSvg(file: File): Promise<File | null> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const side = Math.max(image.naturalWidth, image.naturalHeight);
    if (side <= 0) return null;
    const scale = Math.max(1, MIN_VECTOR_SIDE / side);
    const surface = createCanvas(
      Math.round(image.naturalWidth * scale),
      Math.round(image.naturalHeight * scale),
      "srgb",
    );
    if (!surface) return null;
    surface.context.drawImage(image, 0, 0, surface.canvas.width, surface.canvas.height);
    const blob = await encodeCanvas(surface.canvas, "srgb", 1, "image/png");
    return blob && new File([blob], file.name, { type: "image/png" });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The pixels a drawing is painted onto, or `null` when this browser cannot decode the file. */
export async function drawableImageFile(file: File): Promise<File | null> {
  if (file.type === "image/svg+xml") return rasterizeSvg(file).catch(() => null);
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return null;
  bitmap.close();
  return file;
}
