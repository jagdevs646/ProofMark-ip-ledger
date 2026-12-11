// This script is run after `prisma generate`, when PrismaClient is emitted.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PrismaClient } = require("@prisma/client");
import { merkleRoot, mineBlock } from "../lib/blockchain";

// This seed is intentionally minimal: the application automatically creates the
// richer demo ledger on first run. It provides a Prisma-compatible genesis record
// when the optional SQLite schema is migrated.
const prisma = new PrismaClient();
async function main() {
  await prisma.blockchainState.upsert({ where: { id: 1 }, update: {}, create: { id: 1, difficulty: 3 } });
  const existing = await prisma.block.findUnique({ where: { index: 0 } });
  if (!existing) {
    const raw = { id: "genesis", index: 0, timestamp: "2026-08-12T00:00:00.000Z", previousHash: "0", transactions: [], merkleRoot: merkleRoot([]) };
    const block = mineBlock(raw, 3);
    await prisma.block.create({ data: { id: block.id, index: block.index, timestamp: new Date(block.timestamp), previousHash: block.previousHash, hash: block.hash, nonce: block.nonce, merkleRoot: block.merkleRoot, miningTimeMs: block.miningTimeMs } });
  }
}
main().finally(() => prisma.$disconnect());
