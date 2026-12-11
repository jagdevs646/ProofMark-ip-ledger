import { createHash, generateKeyPairSync, sign, verify } from "crypto";

export type TransactionType =
  | "IP_REGISTERED"
  | "IP_VERIFIED"
  | "LICENSE_CREATED"
  | "LICENSE_PURCHASED"
  | "ROYALTY_DISTRIBUTED"
  | "OWNERSHIP_TRANSFERRED";

export type LedgerTransaction = {
  id: string;
  type: TransactionType;
  timestamp: string;
  actorId: string;
  assetId?: string;
  payload: Record<string, unknown>;
  transactionHash: string;
  publicKey?: string;
  signature?: string;
};

export type LedgerBlock = {
  id: string;
  index: number;
  timestamp: string;
  previousHash: string;
  hash: string;
  nonce: number;
  transactions: LedgerTransaction[];
  merkleRoot: string;
  miningTimeMs: number;
};

export const sha256 = (input: string | Buffer) => createHash("sha256").update(input).digest("hex");

/** A deterministic serializer keeps hashes stable across process restarts. */
export function stable(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${stable(object[key])}`).join(",")}}`;
}

export function hashTransaction(transaction: Omit<LedgerTransaction, "transactionHash" | "signature" | "publicKey">) {
  const { signature: _sig, publicKey: _pk, ...payload } = transaction as LedgerTransaction;
  return sha256(stable(payload));
}

const keyCache = new Map<string, { publicKey: string; privateKey: string }>();

export function getOrCreateKeyPair(actorId: string) {
  if (keyCache.has(actorId)) return keyCache.get(actorId)!;
  const { publicKey, privateKey } = generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const pair = { publicKey, privateKey };
  keyCache.set(actorId, pair);
  return pair;
}

export function signTransaction(unsigned: Omit<LedgerTransaction, "transactionHash" | "signature" | "publicKey">): LedgerTransaction {
  const transactionHash = hashTransaction(unsigned);
  const { publicKey, privateKey } = getOrCreateKeyPair(unsigned.actorId);
  const sigBuffer = sign(null, Buffer.from(transactionHash, "utf8"), privateKey);
  const signature = sigBuffer.toString("base64");
  return {
    ...unsigned,
    transactionHash,
    publicKey,
    signature,
  };
}

export function verifyTransaction(transaction: LedgerTransaction): { valid: boolean; reason?: string } {
  const { transactionHash, signature, publicKey, ...unsigned } = transaction;
  const expectedHash = hashTransaction(unsigned);
  const legacyExpected = !("assetId" in transaction) ? hashTransaction({ ...unsigned, assetId: undefined }) : undefined;
  if (transactionHash !== expectedHash && transactionHash !== legacyExpected) {
    return { valid: false, reason: "Transaction payload hash mismatch" };
  }
  if (signature && publicKey) {
    try {
      const isValid = verify(null, Buffer.from(transactionHash, "utf8"), publicKey, Buffer.from(signature, "base64"));
      if (!isValid) return { valid: false, reason: "Invalid digital signature" };
    } catch {
      return { valid: false, reason: "Signature verification failed" };
    }
  }
  return { valid: true };
}

export function merkleRoot(transactions: LedgerTransaction[]): string {
  if (!transactions.length) return sha256("EMPTY_MERKLE_ROOT");
  let layer = transactions.map((transaction) => transaction.transactionHash);
  while (layer.length > 1) {
    const next: string[] = [];
    for (let index = 0; index < layer.length; index += 2) next.push(sha256(layer[index] + (layer[index + 1] ?? layer[index])));
    layer = next;
  }
  return layer[0];
}

export function hashBlock(block: Omit<LedgerBlock, "hash" | "nonce" | "miningTimeMs">, nonce: number) {
  return sha256(stable({ index: block.index, timestamp: block.timestamp, previousHash: block.previousHash, nonce, merkleRoot: block.merkleRoot, transactions: block.transactions.map((tx) => tx.transactionHash) }));
}

export function mineBlock(input: Omit<LedgerBlock, "hash" | "nonce" | "miningTimeMs">, difficulty = 3) {
  const started = Date.now();
  const target = "0".repeat(difficulty);
  let nonce = 0;
  let hash = "";
  do { nonce += 1; hash = hashBlock(input, nonce); } while (!hash.startsWith(target));
  return { ...input, nonce, hash, miningTimeMs: Date.now() - started } as LedgerBlock;
}

export type ValidationProblemCode = "BLOCK_HASH_MISMATCH" | "PREVIOUS_HASH_MISMATCH" | "MERKLE_ROOT_MISMATCH" | "TRANSACTION_HASH_MISMATCH" | "BLOCK_STRUCTURE_INVALID" | "FILE_INTEGRITY_FAILED" | "FILE_NOT_FOUND";
export type ValidationProblem = { code: ValidationProblemCode; message: string; expected?: string; actual?: string; transactionId?: string };
export type BlockValidation = {
  blockIndex: number;
  status: "VALID" | "ROOT_CAUSE" | "CASCADE";
  storedHash: string;
  calculatedHash: string;
  previousHash: string;
  expectedPreviousHash: string;
  transactionTypes: TransactionType[];
  problems: ValidationProblem[];
  rootCauseBlock?: number;
};
export type ValidationResult = {
  valid: boolean;
  checkedAt: string;
  errors: { blockIndex: number; expected?: string; actual?: string; reason: string; code?: ValidationProblemCode; status?: "ROOT_CAUSE" | "CASCADE" }[];
  blocks: BlockValidation[];
  rootCause?: BlockValidation;
  downstreamInvalidBlocks: number[];
};

/**
 * Validates every historical block in order. New appended blocks are ordinary
 * valid state changes: only incompatible stored content or a broken link is a
 * failure. Descendants are labelled CASCADE rather than separate attacks.
 */
export function validateChain(blocks: LedgerBlock[]): ValidationResult {
  const results: BlockValidation[] = [];
  let rootCause: BlockValidation | undefined;
  for (let position = 0; position < blocks.length; position += 1) {
    const block = blocks[position];
    const previous = results[position - 1];
    const expectedPreviousHash = position === 0 ? "0" : previous.calculatedHash;
    const calculatedHash = hashBlock(block, block.nonce);
    const problems: ValidationProblem[] = [];
    if (!block.id || block.index !== position || !block.timestamp || !Array.isArray(block.transactions) || !Number.isInteger(block.nonce)) problems.push({ code: "BLOCK_STRUCTURE_INVALID", message: "Block structure is invalid for its position in the chain." });
    const expectedMerkleRoot = merkleRoot(block.transactions);
    if (block.merkleRoot !== expectedMerkleRoot) problems.push({ code: "MERKLE_ROOT_MISMATCH", message: "Merkle root does not match the transactions in this block.", expected: expectedMerkleRoot, actual: block.merkleRoot });
    for (const transaction of block.transactions) {
      const { transactionHash, ...unsigned } = transaction;
      const expectedTransactionHash = hashTransaction(unsigned);
      // Early prototype records serialized an undefined optional assetId as a
      // literal during hashing. Accept that historical representation only for
      // backwards compatibility; new transactions omit undefined fields.
      const legacyExpected = !("assetId" in transaction) ? hashTransaction({ ...unsigned, assetId: undefined }) : undefined;
      if (transactionHash !== expectedTransactionHash && transactionHash !== legacyExpected) problems.push({ code: "TRANSACTION_HASH_MISMATCH", message: `Transaction ${transaction.id} does not match its stored hash.`, expected: expectedTransactionHash, actual: transactionHash, transactionId: transaction.id });
    }
    if (block.hash !== calculatedHash) problems.push({ code: "BLOCK_HASH_MISMATCH", message: "Stored block hash does not match the recalculated block hash.", expected: calculatedHash, actual: block.hash });
    if (block.previousHash !== expectedPreviousHash) problems.push({ code: "PREVIOUS_HASH_MISMATCH", message: "Recorded previous hash does not match the preceding block's actual hash.", expected: expectedPreviousHash, actual: block.previousHash });
    const followsRootCause = Boolean(rootCause);
    const status: BlockValidation["status"] = followsRootCause ? "CASCADE" : problems.length === 0 ? "VALID" : "ROOT_CAUSE";
    const result: BlockValidation = { blockIndex: block.index, status, storedHash: block.hash, calculatedHash, previousHash: block.previousHash, expectedPreviousHash, transactionTypes: block.transactions.map((transaction) => transaction.type), problems, rootCauseBlock: status === "CASCADE" ? rootCause?.blockIndex : undefined };
    if (!rootCause && status === "ROOT_CAUSE") rootCause = result;
    results.push(result);
  }
  const errors = results.flatMap((result) => result.problems.map((problem) => ({ blockIndex: result.blockIndex, expected: problem.expected, actual: problem.actual, reason: problem.message, code: problem.code, status: result.status === "VALID" ? undefined : result.status })));
  return { valid: !rootCause, checkedAt: new Date().toISOString(), errors, blocks: results, rootCause, downstreamInvalidBlocks: results.filter((result) => result.status === "CASCADE").map((result) => result.blockIndex) };
}
