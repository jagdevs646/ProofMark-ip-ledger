import "server-only";
import { mkdir, readFile, rename, unlink, writeFile } from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { sha256 } from "./blockchain";

const storageRoot = process.env.PROOFMARK_STORAGE_DIR ? path.resolve(process.env.PROOFMARK_STORAGE_DIR) : path.join(process.cwd(), "storage");
const uploadDir = path.join(storageRoot, "uploads");
const backupDir = path.join(storageRoot, "backups");
const maxBytes = 25 * 1024 * 1024;

export type StoredFileLocation = "primary" | "backup";

export type StoredFile = {
  exists: boolean;
  fileHash?: string;
  fileSize?: number;
  bytes?: Buffer;
};

function storageDirectory(location: StoredFileLocation) {
  return location === "primary" ? uploadDir : backupDir;
}

/**
 * Storage keys are created server-side, but checking them here also keeps an
 * integrity request from ever escaping the managed storage directories.
 */
function pathForStorageKey(location: StoredFileLocation, storageKey: string) {
  const directory = path.resolve(storageDirectory(location));
  const candidate = path.resolve(directory, storageKey);
  if (!storageKey || candidate === directory || !candidate.startsWith(`${directory}${path.sep}`)) {
    throw new Error("Invalid storage key.");
  }
  return candidate;
}

export async function readStoredFile(location: StoredFileLocation, storageKey: string): Promise<StoredFile> {
  try {
    const bytes = await readFile(pathForStorageKey(location, storageKey));
    return { exists: true, bytes, fileHash: sha256(bytes), fileSize: bytes.byteLength };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { exists: false };
    throw error;
  }
}

export async function writeStoredFile(location: StoredFileLocation, storageKey: string, bytes: Buffer) {
  const target = pathForStorageKey(location, storageKey);
  await mkdir(path.dirname(target), { recursive: true });
  const staged = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
  try {
    await writeFile(staged, bytes);
    await rename(staged, target);
  } catch (error) {
    await unlink(staged).catch(() => undefined);
    throw error;
  }
}

export async function removeStoredFile(location: StoredFileLocation, storageKey: string) {
  try {
    await unlink(pathForStorageKey(location, storageKey));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export function safeFilename(filename: string) {
  const base = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, "_");
  return base.slice(-120) || "upload.bin";
}

const tempDir = path.join(storageRoot, "temp");

export async function storeUpload(file: File) {
  if (!file || file.size === 0) throw new Error("Choose a non-empty file.");
  if (file.size > maxBytes) throw new Error("Files must be 25 MB or smaller in this prototype.");
  const bytes = Buffer.from(await file.arrayBuffer());
  const filename = safeFilename(file.name);
  const storageKey = `${randomUUID()}-${filename}`;
  // A backup is written alongside every accepted upload before the record is
  // returned to the registration flow. Both copies use the same opaque key.
  await writeStoredFile("backup", storageKey, bytes);
  await writeStoredFile("primary", storageKey, bytes);
  return { storageKey, filename, mimeType: file.type || "application/octet-stream", fileSize: bytes.length, fileHash: sha256(bytes) };
}

/**
 * Processes files uploaded solely for "Verify Work" verification.
 * Saves to a temporary directory, calculates SHA-256, and immediately purges
 * the file so no storage space is consumed or polluted in uploads/backups.
 */
export async function processTempVerification(file: File) {
  if (!file || file.size === 0) throw new Error("Choose a non-empty file.");
  if (file.size > maxBytes) throw new Error("Files must be 25 MB or smaller in this prototype.");
  const bytes = Buffer.from(await file.arrayBuffer());
  const filename = safeFilename(file.name);
  const fileHash = sha256(bytes);

  await mkdir(tempDir, { recursive: true });
  const tempKey = `${randomUUID()}-${filename}.tmp`;
  const tempPath = path.join(tempDir, tempKey);

  try {
    await writeFile(tempPath, bytes);
  } finally {
    await unlink(tempPath).catch(() => undefined);
  }

  return {
    filename,
    mimeType: file.type || "application/octet-stream",
    fileSize: bytes.length,
    fileHash,
  };
}
