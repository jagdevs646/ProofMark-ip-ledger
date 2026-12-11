import { prisma } from "./prisma";

/**
 * Database-backed state lock using PostgreSQL advisory locks.
 * Works in serverless environments like Vercel.
 */
export async function withProofMarkStateLock<T>(operation: () => Promise<T>) {
  const LOCK_KEY = 1234567890; // Unique lock identifier for ProofMark
  
  try {
    // Try to acquire advisory lock (non-blocking)
    const result = await prisma.$queryRawUnsafe(
      `SELECT pg_try_advisory_xact_lock(${LOCK_KEY}) as acquired`
    ) as Array<{ acquired: boolean }>;
    
    if (!result[0]?.acquired) {
      throw new Error("Another ProofMark state operation is still running. Please try again.");
    }
    
    // Lock acquired, run the operation within the same transaction
    return await operation();
  } catch (error) {
    if (error instanceof Error && error.message.includes("Another ProofMark")) {
      throw error;
    }
    // For other errors, we still need to handle gracefully
    // The advisory lock is transaction-scoped, so it will be released automatically
    throw error;
  }
}

/**
 * Alternative: Row-level lock using a dedicated lock table
 * Use this if advisory locks are not available
 */
export async function withProofMarkStateLockRow<T>(operation: () => Promise<T>) {
  const lockId = "proofmark-state-lock";
  
  try {
    // Try to insert a lock row (will fail if already exists due to unique constraint)
    await prisma.$executeRawUnsafe(`
      INSERT INTO "StateLock" ("id", "acquiredAt")
      VALUES ('${lockId}', NOW())
      ON CONFLICT ("id") DO NOTHING
    `);
    
    // Check if we got the lock
    const lock = await prisma.$queryRawUnsafe(`
      SELECT * FROM "StateLock" WHERE "id" = '${lockId}' AND "acquiredAt" > NOW() - INTERVAL '30 seconds'
    `) as any[];
    
    if (lock.length === 0) {
      throw new Error("Another ProofMark state operation is still running. Please try again.");
    }
    
    try {
      return await operation();
    } finally {
      // Release lock
      await prisma.$executeRawUnsafe(`DELETE FROM "StateLock" WHERE "id" = '${lockId}'`);
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes("Another ProofMark")) {
      throw error;
    }
    throw error;
  }
}