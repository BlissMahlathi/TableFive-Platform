import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NodeHttpHandler } from "@smithy/node-http-handler";

export class StorageUnavailable extends Error {
  constructor() {
    super("Object storage is not configured");
  }
}

type StorageService = ReturnType<typeof createStorageService>;
let cached: StorageService | null = null;

export function createStorageService(client: S3Client, bucket: string) {
  return {
    async uploadImage(key: string, data: Buffer, width: number, height: number): Promise<void> {
      await client.send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: data,
        ContentLength: data.byteLength,
        ContentType: "image/webp",
        CacheControl: "public, max-age=31536000, immutable",
        Metadata: { width: String(width), height: String(height) },
      }));
    },
    async uploadDocument(key: string, data: Buffer, contentType: string): Promise<void> {
      await client.send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: data,
        ContentLength: data.byteLength,
        ContentType: contentType,
        CacheControl: "private, no-store",
      }));
    },
    async getObject(key: string): Promise<Buffer> {
      const response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if (!response.Body) throw new Error("Stored object has no content");
      return Buffer.from(await response.Body.transformToByteArray());
    },
    async deleteObject(key: string): Promise<void> {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
    async getSignedDownloadUrl(key: string, expiresIn = 120): Promise<string> {
      if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > 600) {
        throw new RangeError("Signed download URLs must expire within 10 minutes");
      }
      return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn });
    },
    async checkStorageConnection(): Promise<void> {
      await client.send(new HeadBucketCommand({ Bucket: bucket }));
    },
  };
}

function storage(): StorageService {
  if (cached) return cached;

  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET_NAME;
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) throw new StorageUnavailable();

  const endpoint = process.env.R2_ENDPOINT || `https://${accountId}.r2.cloudflarestorage.com`;
  let endpointUrl: URL;
  try {
    endpointUrl = new URL(endpoint);
  } catch {
    throw new Error("R2_ENDPOINT must be a valid URL");
  }
  if (endpointUrl.protocol !== "https:" && process.env.NODE_ENV === "production") {
    throw new Error("R2 must use HTTPS in production");
  }

  const client = new S3Client({
    region: "auto",
    endpoint: endpointUrl.toString(),
    forcePathStyle: true,
    maxAttempts: 3,
    requestHandler: new NodeHttpHandler({
      connectionTimeout: 5_000,
      requestTimeout: 15_000,
      socketTimeout: 15_000,
    }),
    credentials: { accessKeyId, secretAccessKey },
  });
  cached = createStorageService(client, bucket);
  return cached;
}

export const uploadImage = (key: string, data: Buffer, width: number, height: number) =>
  storage().uploadImage(key, data, width, height);
export const uploadDocument = (key: string, data: Buffer, contentType: string) =>
  storage().uploadDocument(key, data, contentType);
export const getObject = (key: string) => storage().getObject(key);
export const deleteObject = (key: string) => storage().deleteObject(key);
export const getSignedDownloadUrl = (key: string, expiresIn?: number) =>
  storage().getSignedDownloadUrl(key, expiresIn);
export const checkStorageConnection = () => storage().checkStorageConnection();