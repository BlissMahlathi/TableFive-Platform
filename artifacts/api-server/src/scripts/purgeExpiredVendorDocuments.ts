import { eq, lt } from "drizzle-orm";
import { db, pool, vendorApplicationDocumentsTable } from "@workspace/db";
import { deleteObject } from "../services/storage.service";
import { logger } from "../lib/logger";

async function run(): Promise<void> {
  const expired = await db.select({ id: vendorApplicationDocumentsTable.id, objectKey: vendorApplicationDocumentsTable.objectKey })
    .from(vendorApplicationDocumentsTable)
    .where(lt(vendorApplicationDocumentsTable.expiresAt, new Date()));
  let failures = 0;
  for (const document of expired) {
    try {
      await deleteObject(document.objectKey);
      await db.delete(vendorApplicationDocumentsTable).where(eq(vendorApplicationDocumentsTable.id, document.id));
    } catch (error) {
      failures += 1;
      logger.error({ documentId: document.id, err: error }, "Could not purge expired vendor document");
    }
  }
  logger.info({ expired: expired.length, failures }, "Expired vendor document purge finished");
  if (failures) process.exitCode = 1;
}

run().finally(() => pool.end()).catch((error) => {
  logger.error({ err: error }, "Expired vendor document purge failed");
  process.exitCode = 1;
});
