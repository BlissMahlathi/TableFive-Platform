import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { InvalidImage, MAX_IMAGE_BYTES, processImage } from "./imageProcessing";

async function fixture(format: "jpeg" | "png" | "webp", width = 64, height = 32): Promise<Buffer> {
  const image = sharp({
    create: { width, height, channels: 3, background: { r: 220, g: 90, b: 45 } },
  });
  if (format === "jpeg") return image.jpeg().toBuffer();
  if (format === "png") return image.png().toBuffer();
  return image.webp().toBuffer();
}

for (const format of ["jpeg", "png", "webp"] as const) {
  test(`converts ${format.toUpperCase()} to WebP and keeps small dimensions`, async () => {
    const processed = await processImage(await fixture(format));
    const metadata = await sharp(processed.data).metadata();
    assert.equal(metadata.format, "webp");
    assert.equal(processed.width, 64);
    assert.equal(processed.height, 32);
    assert.equal(processed.originalSizeBytes > 0, true);
    assert.equal(processed.data.byteLength > 0, true);
    assert.equal(metadata.exif, undefined);
  });
}

test("resizes large images to the configured maximum edge without changing aspect ratio", async () => {
  const processed = await processImage(await fixture("png", 1800, 900));
  assert.deepEqual([processed.width, processed.height], [1600, 800]);
});

test("rejects malformed, unsupported and oversized files", async () => {
  await assert.rejects(processImage(Buffer.from("%PDF-1.7 document")), InvalidImage);
  await assert.rejects(processImage(Buffer.alloc(MAX_IMAGE_BYTES + 1)), InvalidImage);
  await assert.rejects(processImage(Buffer.from("not an image")), InvalidImage);
});

test("rejects images with excessive dimensions", async () => {
  await assert.rejects(processImage(await fixture("png", 10_001, 2)), InvalidImage);
});