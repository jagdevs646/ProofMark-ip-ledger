import "server-only";

import { mkdir, open, rm, stat } from "fs/promises";
import path from "path";

const storageRoot = process.env.PROOFMARK_STORAGE_DIR ? path.resolve(process.env.PROOFMARK_STORAGE_DIR) : path.join(process.cwd(), "storage");
const lockPath = path.join(storageRoot, ".proofmark-state.lock");
const lockTimeoutMs = 15_000;
const staleLockMs = 60_000;
let localQueue: Promise<void> = Promise.resolve();

const wait = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
const isCode = (error: unknown, code: string) => typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === code;

async function acquireFilesystemLock() {
  await mkdir(storageRoot, { recursive: true });
  const deadline = Date.now() + lockTimeoutMs;
  while (Date.now() < deadline) {
    try {
      return await open(lockPath, "wx");
    } catch (error) {
      if (!isCode(error, "EEXIST")) throw error;
      try {
        const current = await stat(lockPath);
        if (Date.now() - current.mtimeMs > staleLockMs) await rm(lockPath, { force: true });
      } catch (statError) {
        if (!isCode(statError, "ENOENT")) throw statError;
      }
      await wait(25);
    }
  }
  throw new Error("Another ProofMark state operation is still running. Please try again.");
}

/**
 * Serializes all state-changing blockchain operations in this process and
 * across concurrently running local Next.js servers sharing the same storage.
 */
export async function withProofMarkStateLock<T>(operation: () => Promise<T>) {
  let releaseLocal!: () => void;
  const previous = localQueue;
  localQueue = new Promise<void>((resolve) => { releaseLocal = resolve; });
  await previous;
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await acquireFilesystemLock();
    return await operation();
  } finally {
    try { await handle?.close(); }
    finally {
      if (handle) await rm(lockPath, { force: true });
      releaseLocal();
    }
  }
}
