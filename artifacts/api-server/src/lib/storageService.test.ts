import assert from "node:assert/strict";
import test from "node:test";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { createStorageService } from "../services/storage.service";

test("stores public image variants as immutable WebP and documents as private originals", async () => {
  const commands: unknown[] = [];
  const client = {
    async send(command: unknown) {
      commands.push(command);
      if (command instanceof GetObjectCommand) {
        return { Body: { transformToByteArray: async () => Uint8Array.from([1, 2, 3]) } };
      }
      return {};
    },
  } as unknown as S3Client;
  const storage = createStorageService(client, "tablefive-media");

  await storage.uploadImage("food-images/store-1/photo.webp", Buffer.from([1]), 64, 32);
  await storage.uploadDocument("vendor-applications/2/document", Buffer.from([2]), "application/pdf");
  assert.deepEqual(await storage.getObject("vendor-applications/2/document"), Buffer.from([1, 2, 3]));
  await storage.deleteObject("vendor-applications/2/document");
  await storage.checkStorageConnection();

  const image = commands[0] as PutObjectCommand;
  assert.equal(image.input.ContentType, "image/webp");
  assert.equal(image.input.CacheControl, "public, max-age=31536000, immutable");
  assert.equal(image.input.ACL, undefined);
  const document = commands[1] as PutObjectCommand;
  assert.equal(document.input.ContentType, "application/pdf");
  assert.equal(document.input.CacheControl, "private, no-store");
  assert.equal(commands[2] instanceof GetObjectCommand, true);
  assert.equal(commands[3] instanceof DeleteObjectCommand, true);
  assert.equal(commands[4] instanceof HeadBucketCommand, true);
});

test("surfaces storage connection failures", async () => {
  const client = {
    async send() {
      throw new Error("mock R2 outage");
    },
  } as unknown as S3Client;
  const storage = createStorageService(client, "tablefive-media");
  await assert.rejects(storage.checkStorageConnection(), /mock R2 outage/);
});

test("signs short-lived private downloads and rejects long expirations", async () => {
  const client = new S3Client({
    region: "auto",
    endpoint: "https://account.r2.cloudflarestorage.com",
    forcePathStyle: true,
    credentials: { accessKeyId: "test-key", secretAccessKey: "test-secret" },
  });
  try {
    const storage = createStorageService(client, "tablefive-media");
    const url = await storage.getSignedDownloadUrl("vendor-applications/2/document", 120);
    assert.match(url, /^https:\/\/account\.r2\.cloudflarestorage\.com\//);
    assert.match(url, /X-Amz-Expires=120/);
    await assert.rejects(storage.getSignedDownloadUrl("document", 601), RangeError);
  } finally {
    client.destroy();
  }
});