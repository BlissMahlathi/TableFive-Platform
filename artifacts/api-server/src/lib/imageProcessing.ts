import sharp from "sharp";

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_IMAGE_PIXELS = 40_000_000;
export const MAX_IMAGE_EDGE = 1600;

export class InvalidImage extends Error {
  constructor(message = "Upload a valid JPEG, PNG, WebP or AVIF image") {
    super(message);
  }
}

export type ProcessedImage = {
  data: Buffer;
  width: number;
  height: number;
  originalSizeBytes: number;
};

export async function processImage(data: Buffer, quality: 84 | 85 = 84): Promise<ProcessedImage> {
  if (data.byteLength < 16 || data.byteLength > MAX_IMAGE_BYTES) {
    throw new InvalidImage("The image is empty or over the 8 MB limit");
  }

  try {
    const source = sharp(data, {
      failOn: "error",
      limitInputPixels: MAX_IMAGE_PIXELS,
      sequentialRead: true,
    });
    const metadata = await source.metadata();
    // AVIF is reported as "heif" with av1 compression by sharp 0.35+, so the
    // explicit "avif" alias no longer exists in the format union.
    const supportedFormat = metadata.format === "jpeg" || metadata.format === "png" || metadata.format === "webp" ||
      (metadata.format === "heif" && metadata.compression === "av1");
    if (!supportedFormat || !metadata.width || !metadata.height ||
      metadata.width > 10_000 || metadata.height > 10_000 ||
      metadata.width * metadata.height > MAX_IMAGE_PIXELS) {
      throw new InvalidImage();
    }

    // Sharp drops input metadata by default; rotate applies EXIF orientation before stripping it.
    const output = await sharp(data, {
      failOn: "error",
      limitInputPixels: MAX_IMAGE_PIXELS,
      sequentialRead: true,
    })
      .rotate()
      .resize({ width: MAX_IMAGE_EDGE, height: MAX_IMAGE_EDGE, fit: "inside", withoutEnlargement: true })
      .webp({ quality, effort: 4, smartSubsample: true })
      .toBuffer({ resolveWithObject: true });

    return {
      data: output.data,
      width: output.info.width,
      height: output.info.height,
      originalSizeBytes: data.byteLength,
    };
  } catch (error) {
    if (error instanceof InvalidImage) throw error;
    throw new InvalidImage();
  }
}
