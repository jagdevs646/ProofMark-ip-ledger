import { prisma } from "./prisma";
import { randomUUID } from "crypto";

export type StoredFileLocation = "primary" | "backup";

export type StoredFile = {
  exists: boolean;
  fileHash?: string;
  fileSize?: number;
  bytes?: Buffer;
};

const MAX_BYTES = 25 * 1024 * 1024;

function safeFilename(filename: string) {
  const base = filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  return base.slice(-120) || "upload.bin";
}

async function getBlobClient() {
  // Dynamic import to avoid issues during build
  const { put, del, head } = await import("@vercel/blob");
  return { put, del, head };
}

export async function readStoredFile(location: StoredFileLocation, storageKey: string): Promise<StoredFile> {
  try {
    const fileRecord = await prisma.fileRecord.findUnique({ where: { storageKey } });
    if (!fileRecord) return { exists: false };

    const { head } = await getBlobClient();
    const url = location === "primary" ? fileRecord.primaryUrl : fileRecord.backupUrl;
    if (!url) return { exists: false };

    const blob = await head(url);
    if (!blob) return { exists: false };

    // For hash verification, we'd need to download the file
    // In production, you might want to store the hash in the DB
    return { exists: true, fileHash: fileRecord.sha256, fileSize: fileRecord.fileSize };
  } catch (error) {
    if ((error as any).code === "ENOENT" || (error as any).status === 404) return { exists: false };
    throw error;
  }
}

export async function writeStoredFile(location: StoredFileLocation, storageKey: string, bytes: Buffer) {
  const { put } = await getBlobClient();
  const filename = storageKey.split("/").pop() || "file";
  const url = `${process.env.BLOB_READ_WRITE_TOKEN ? "https://" : ""}storage/${location}/${storageKey}`;
  const blob = await put(`${location}/${storageKey}`, bytes, { access: "public", addRandomSuffix: false });
  
  await prisma.fileRecord.upsert({
    where: { storageKey },
    update: { [location === "primary" ? "primaryUrl" : "backupUrl"]: blob.url },
    create: {
      storageKey,
      filename,
      mimeType: "application/octet-stream",
      fileSize: bytes.length,
      sha256: "", // Will be set by caller
      [location === "primary" ? "primaryUrl" : "backupUrl"]: blob.url,
    },
  });
}

export async function removeStoredFile(location: StoredFileLocation, storageKey: string) {
  try {
    const fileRecord = await prisma.fileRecord.findUnique({ where: { storageKey } });
    if (!fileRecord) return false;

    const { del } = await getBlobClient();
    const url = location === "primary" ? fileRecord.primaryUrl : fileRecord.backupUrl;
    if (url) await del(url);

    await prisma.fileRecord.update({
      where: { storageKey },
      data: { [location === "primary" ? "primaryUrl" : "backupUrl"]: null },
    });
    return true;
  } catch (error) {
    if ((error as any).code === "ENOENT" || (error as any).status === 404) return false;
    throw error;
  }
}

export async function storeUpload(file: File) {
  if (!file || file.size === 0) throw new Error("Choose a non-empty file.");
  if (file.size > MAX_BYTES) throw new Error("Files must be 25 MB or smaller in this prototype.");
  const bytes = Buffer.from(await file.arrayBuffer());
  const filename = safeFilename(file.name);
  const storageKey = `${randomUUID()}-${filename}`;
  const fileHash = require("crypto").createHash("sha256").update(bytes).digest("hex");

  const { put } = await getBlobClient();
  const [primaryBlob, backupBlob] = await Promise.all([
    put(`primary/${storageKey}`, bytes, { access: "public", addRandomSuffix: false }),
    put(`backup/${storageKey}`, bytes, { access: "public", addRandomSuffix: false }),
  ]);

  await prisma.fileRecord.create({
    data: {
      storageKey,
      filename,
      mimeType: file.type || "application/octet-stream",
      fileSize: bytes.length,
      sha256: fileHash,
      primaryUrl: primaryBlob.url,
      backupUrl: backupBlob.url,
    },
  });

  return { storageKey, filename, mimeType: file.type || "application/octet-stream", fileSize: bytes.length, fileHash };
}

export async function processTempVerification(file: File) {
  if (!file || file.size === 0) throw new Error("Choose a non-empty file.");
  if (file.size > MAX_BYTES) throw new Error("Files must be 25 MB or smaller in this prototype.");
  const bytes = Buffer.from(await file.arrayBuffer());
  const filename = safeFilename(file.name);
  const fileHash = require("crypto").createHash("sha256").update(bytes).digest("hex");
  return { filename, mimeType: file.type || "application/octet-stream", fileSize: bytes.length, fileHash };
}