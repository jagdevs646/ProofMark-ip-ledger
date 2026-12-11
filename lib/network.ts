import "server-only";

import { mkdir, readFile, rename, writeFile } from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { LedgerBlock, sha256, stable, validateChain, hashBlock, merkleRoot, hashTransaction, ValidationProblem, ValidationResult } from "./blockchain";
import { getLedger, getLedgerWithRaw, LedgerState, restoreCanonicalBlocks, restoreLedgerSnapshot, IPAsset } from "./ledger";
import { recordSecurityEvent, resolveSecurityEvent, resolveSecurityEvents } from "./security";
import { restoreStoredAsset } from "./integrity";
import { readStoredFile } from "./storage";
import { withProofMarkStateLock } from "./state-lock";

export type FileAuditStatus = "MATCH" | "MISMATCH" | "MISSING";

export type FileAuditItem = {
  assetId: string;
  registrationId: string;
  title: string;
  filename: string;
  storageKey: string;
  registeredHash: string;
  currentHash: string | null;
  status: FileAuditStatus;
  healthy: boolean;
};

export type BlockAuditDetail = {
  blockIndex: number;
  status: "VALID" | "ROOT_CAUSE" | "CASCADE";
  blockHashValid: boolean;
  previousHashValid: boolean;
  merkleRootValid: boolean;
  storedHash: string;
  calculatedHash: string;
  previousHash: string;
  expectedPreviousHash: string;
  transactionTypes: string[];
  fileAudits: FileAuditItem[];
  problems: ValidationProblem[];
  rootCauseBlock?: number;
};

export type AuditSummary = {
  blocksChecked: number;
  filesChecked: number;
  fileFingerprintsMatched: number;
  fileFingerprintsTotal: number;
  blockHashesMatched: number;
  blockHashesTotal: number;
  chainLinksValid: number;
  chainLinksTotal: number;
};

export type BlockchainAuditReport = {
  valid: boolean;
  blockchainValid: boolean;
  filesValid: boolean;
  checkedAt: string;
  summary: AuditSummary;
  blocks: BlockAuditDetail[];
  rootCause?: BlockAuditDetail;
  fileFailures: Array<{ blockIndex: number; fileAudit: FileAuditItem }>;
  errors: Array<{
    blockIndex: number;
    expected?: string;
    actual?: string;
    reason: string;
    code?: string;
    status?: string;
  }>;
  downstreamInvalidBlocks: number[];
  validation: ValidationResult;
};

/**
 * Performs a 100% READ-ONLY real blockchain + file integrity audit.
 * It inspects every block, verifies Merkle roots, transaction hashes, block hashes,
 * previous hash linkages, and reads actual stored files from storage to verify
 * file fingerprints against registered hashes without modifying any data on disk.
 */
export async function runBlockchainIntegrityAudit(): Promise<BlockchainAuditReport> {
  const ledger = await getLedger();
  const blocks = ledger.blocks;
  const assetsMap = new Map<string, IPAsset>();
  for (const asset of ledger.assets) {
    assetsMap.set(asset.id, asset);
  }

  const blockAudits: BlockAuditDetail[] = [];
  let rootCause: BlockAuditDetail | undefined;
  let filesChecked = 0;
  let fileFingerprintsMatched = 0;
  let fileFingerprintsTotal = 0;
  let blockHashesMatched = 0;
  const blockHashesTotal = blocks.length;
  let chainLinksValid = 0;
  const chainLinksTotal = Math.max(0, blocks.length - 1);
  const fileFailures: Array<{ blockIndex: number; fileAudit: FileAuditItem }> = [];

  for (let position = 0; position < blocks.length; position += 1) {
    const block = blocks[position];
    const previous = blockAudits[position - 1];
    const expectedPreviousHash = position === 0 ? "0" : previous.calculatedHash;
    const calculatedHash = hashBlock(block, block.nonce);
    const problems: ValidationProblem[] = [];

    if (!block.id || block.index !== position || !block.timestamp || !Array.isArray(block.transactions) || !Number.isInteger(block.nonce)) {
      problems.push({ code: "BLOCK_STRUCTURE_INVALID", message: "Block structure is invalid for its position in the chain." });
    }

    const expectedMerkleRoot = merkleRoot(block.transactions);
    const merkleRootValid = block.merkleRoot === expectedMerkleRoot;
    if (!merkleRootValid) {
      problems.push({ code: "MERKLE_ROOT_MISMATCH", message: "Merkle root does not match the transactions in this block.", expected: expectedMerkleRoot, actual: block.merkleRoot });
    }

    for (const transaction of block.transactions) {
      const { transactionHash, ...unsigned } = transaction;
      const expectedTransactionHash = hashTransaction(unsigned);
      const legacyExpected = !("assetId" in transaction) ? hashTransaction({ ...unsigned, assetId: undefined }) : undefined;
      if (transactionHash !== expectedTransactionHash && transactionHash !== legacyExpected) {
        problems.push({ code: "TRANSACTION_HASH_MISMATCH", message: `Transaction ${transaction.id} does not match its stored hash.`, expected: expectedTransactionHash, actual: transactionHash, transactionId: transaction.id });
      }
    }

    const blockHashValid = block.hash === calculatedHash;
    if (blockHashValid) {
      blockHashesMatched += 1;
    } else {
      problems.push({ code: "BLOCK_HASH_MISMATCH", message: "Stored block hash does not match recalculated block hash.", expected: calculatedHash, actual: block.hash });
    }

    const previousHashValid = block.previousHash === expectedPreviousHash;
    if (position > 0) {
      if (previousHashValid) {
        chainLinksValid += 1;
      } else {
        problems.push({ code: "PREVIOUS_HASH_MISMATCH", message: "Recorded previous hash does not match preceding block's actual hash.", expected: expectedPreviousHash, actual: block.previousHash });
      }
    }

    // Inspect files associated with this block
    const fileAudits: FileAuditItem[] = [];
    const assetIdsInBlock = new Set<string>();
    for (const tx of block.transactions) {
      if (tx.assetId) assetIdsInBlock.add(tx.assetId);
    }
    for (const asset of ledger.assets) {
      if (asset.blockIndex === block.index) assetIdsInBlock.add(asset.id);
    }

    for (const assetId of assetIdsInBlock) {
      const asset = assetsMap.get(assetId);
      if (!asset) continue;

      fileFingerprintsTotal += 1;
      filesChecked += 1;

      const primaryFile = await readStoredFile("primary", asset.storageKey);
      let status: FileAuditStatus = "MISSING";
      let currentHash: string | null = null;

      if (!primaryFile.exists) {
        status = "MISSING";
        problems.push({
          code: "FILE_NOT_FOUND",
          message: `FILE NOT FOUND: ${asset.title} (${asset.filename}) is missing from primary storage.`,
          expected: asset.fileHash,
          actual: "FILE_MISSING",
        });
      } else {
        currentHash = primaryFile.fileHash ?? null;
        if (currentHash === asset.fileHash) {
          status = "MATCH";
          fileFingerprintsMatched += 1;
        } else {
          status = "MISMATCH";
          problems.push({
            code: "FILE_INTEGRITY_FAILED",
            message: `FILE INTEGRITY FAILED: ${asset.title} (${asset.filename}) content hash does not match registered fingerprint.`,
            expected: asset.fileHash,
            actual: currentHash ?? undefined,
          });
        }
      }

      const fileAudit: FileAuditItem = {
        assetId: asset.id,
        registrationId: asset.registrationId,
        title: asset.title,
        filename: asset.filename,
        storageKey: asset.storageKey,
        registeredHash: asset.fileHash,
        currentHash,
        status,
        healthy: status === "MATCH",
      };

      fileAudits.push(fileAudit);
      if (status !== "MATCH") {
        fileFailures.push({ blockIndex: block.index, fileAudit });
      }
    }

    const followsRootCause = Boolean(rootCause);
    const hasBlockStructureError = problems.some((p) => p.code !== "FILE_INTEGRITY_FAILED" && p.code !== "FILE_NOT_FOUND");
    const status: BlockAuditDetail["status"] = followsRootCause ? "CASCADE" : hasBlockStructureError ? "ROOT_CAUSE" : "VALID";

    const result: BlockAuditDetail = {
      blockIndex: block.index,
      status,
      blockHashValid,
      previousHashValid,
      merkleRootValid,
      storedHash: block.hash,
      calculatedHash,
      previousHash: block.previousHash,
      expectedPreviousHash,
      transactionTypes: block.transactions.map((tx) => tx.type),
      fileAudits,
      problems,
      rootCauseBlock: status === "CASCADE" ? rootCause?.blockIndex : undefined,
    };

    if (!rootCause && status === "ROOT_CAUSE") {
      rootCause = result;
    }
    blockAudits.push(result);
  }

  const blockchainValid = !rootCause;
  const filesValid = fileFailures.length === 0;
  const valid = blockchainValid && filesValid;

  const errors = blockAudits.flatMap((result) =>
    result.problems.map((problem) => ({
      blockIndex: result.blockIndex,
      expected: problem.expected,
      actual: problem.actual,
      reason: problem.message,
      code: problem.code,
      status: result.status === "VALID" ? undefined : result.status,
    }))
  );

  const validation = validateChain(blocks);

  return {
    valid,
    blockchainValid,
    filesValid,
    checkedAt: new Date().toISOString(),
    summary: {
      blocksChecked: blocks.length,
      filesChecked,
      fileFingerprintsMatched,
      fileFingerprintsTotal,
      blockHashesMatched,
      blockHashesTotal,
      chainLinksValid,
      chainLinksTotal,
    },
    blocks: blockAudits,
    rootCause,
    fileFailures,
    errors,
    downstreamInvalidBlocks: blockAudits.filter((b) => b.status === "CASCADE").map((b) => b.blockIndex),
    validation,
  };
}

export async function runControlledBlockTest() {
  return runBlockchainIntegrityAudit();
}

export type NodeStatus = "HEALTHY" | "COMPROMISED" | "RECOVERING" | "RECOVERED" | "OUT_OF_SYNC";
export type LedgerSnapshot = {
  blocks: LedgerBlock[];
  assets: { id: string; registrationId: string; fileHash: string; currentOwnerId: string; registrationTransactionId: string; blockIndex: number }[];
  licenses: { id: string; assetId: string; status: string; transactionId: string }[];
  ownershipTransfers: { id: string; assetId: string; previousOwnerId: string; newOwnerId: string; transactionId: string; blockIndex: number }[];
};

export type SimulatedNode = {
  id: string;
  nodeId: string;
  status: NodeStatus;
  chainHeight: number;
  latestBlockHash: string;
  stateHash: string;
  snapshot: LedgerSnapshot;
  lastSeen: string;
  createdAt: string;
  updatedAt: string;
};

type NetworkState = {
  version: 1;
  canonicalSnapshot: LedgerSnapshot;
  canonicalStateHash: string;
  nodes: SimulatedNode[];
  createdAt: string;
  updatedAt: string;
  activeControlledTest?: ControlledBlockTest;
  lastControlledTest?: PublicControlledBlockTest;
};

type ControlledTestSnapshot = {
  capturedAt: string;
  ledger: LedgerState;
  ledgerHash: string;
  ledgerRaw: string;
  ledgerRawHash: string;
  canonicalSnapshot: LedgerSnapshot;
  canonicalStateHash: string;
  nodes: SimulatedNode[];
};

export type ControlledBlockTest = {
  testId: string;
  demonstration: true;
  status: "ACTIVE" | "RECOVERED";
  nodeId: "NODE-LOCAL";
  blockIndex: number;
  assetId?: string;
  failureType: string;
  storedHash: string;
  calculatedHash: string;
  affectedDescendantBlocks: number[];
  rootCauseBlock: number;
  startedAt: string;
  recoveredAt?: string;
  securityEventId?: string;
  /** Never returned from the API; this is the immutable recovery source. */
  snapshot?: ControlledTestSnapshot;
  /** A persisted display-only corruption; it never touches ledger.json. */
  testBlocks?: LedgerBlock[];
  testChainHash?: string;
};

export type ConsensusReport = {
  canonicalStateHash: string;
  chainHeight: number;
  latestBlockHash: string;
  totalNodes: number;
  healthyNodes: number;
  compromisedNodes: number;
  agreement: number;
  requiredAgreement: number;
  consensusAchieved: boolean;
  networkState: "SYNCHRONIZED" | "ALERT" | "NO_QUORUM";
  nodes: Array<Omit<SimulatedNode, "snapshot"> & { consensus: "AGREE" | "REJECT" }>;
};

const storageRoot = process.env.PROOFMARK_STORAGE_DIR ? path.resolve(process.env.PROOFMARK_STORAGE_DIR) : path.join(process.cwd(), "storage");
const networkPath = path.join(storageRoot, "node-network.json");
const isoNow = () => new Date().toISOString();
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
function snapshotFromLedger(ledger: LedgerState): LedgerSnapshot {
  return {
    blocks: clone(ledger.blocks),
    assets: ledger.assets.map((asset) => ({ id: asset.id, registrationId: asset.registrationId, fileHash: asset.fileHash, currentOwnerId: asset.currentOwnerId, registrationTransactionId: asset.registrationTransactionId, blockIndex: asset.blockIndex })),
    licenses: ledger.licenses.map((license) => ({ id: license.id, assetId: license.assetId, status: license.status, transactionId: license.transactionId })),
    ownershipTransfers: ledger.ownershipTransfers.map((transfer) => ({ id: transfer.id, assetId: transfer.assetId, previousOwnerId: transfer.previousOwnerId, newOwnerId: transfer.newOwnerId, transactionId: transfer.transactionId, blockIndex: transfer.blockIndex })),
  };
}

export function hashLedgerSnapshot(snapshot: LedgerSnapshot) { return sha256(stable(snapshot)); }

function makeNode(nodeId: string, snapshot: LedgerSnapshot, status: NodeStatus = "HEALTHY"): SimulatedNode {
  const latest = snapshot.blocks.at(-1);
  const timestamp = isoNow();
  return { id: randomUUID(), nodeId, status, chainHeight: latest?.index ?? 0, latestBlockHash: latest?.hash ?? "0", stateHash: hashLedgerSnapshot(snapshot), snapshot: clone(snapshot), lastSeen: timestamp, createdAt: timestamp, updatedAt: timestamp };
}

async function readNetwork(): Promise<NetworkState | null> {
  try { return JSON.parse(await readFile(networkPath, "utf8")) as NetworkState; }
  catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "ENOENT") return null;
    throw error;
  }
}

async function saveNetwork(network: NetworkState) {
  await mkdir(path.dirname(networkPath), { recursive: true });
  network.updatedAt = isoNow();
  const staged = `${networkPath}.${randomUUID()}.tmp`;
  await writeFile(staged, JSON.stringify(network, null, 2), "utf8");
  await rename(staged, networkPath);
}

function fromSnapshot(node: SimulatedNode, snapshot: LedgerSnapshot, status: NodeStatus = "HEALTHY") {
  const latest = snapshot.blocks.at(-1);
  node.snapshot = clone(snapshot);
  node.stateHash = hashLedgerSnapshot(snapshot);
  node.chainHeight = latest?.index ?? 0;
  node.latestBlockHash = latest?.hash ?? "0";
  node.status = status;
  node.lastSeen = isoNow();
  node.updatedAt = isoNow();
}

async function bootstrapNetwork(): Promise<NetworkState> {
  const ledger = await getLedger();
  if (!validateChain(ledger.blocks).valid) throw new Error("Cannot bootstrap a canonical network from an invalid ledger.");
  const snapshot = snapshotFromLedger(ledger);
  const canonicalStateHash = hashLedgerSnapshot(snapshot);
  const createdAt = isoNow();
  const network: NetworkState = { version: 1, canonicalSnapshot: snapshot, canonicalStateHash, nodes: ["NODE-A", "NODE-B", "NODE-C", "NODE-D", "NODE-E"].map((nodeId) => makeNode(nodeId, snapshot)), createdAt, updatedAt: createdAt };
  await saveNetwork(network);
  return network;
}

/**
 * Healthy replicas follow a validated current ledger. Divergent node snapshots
 * never overwrite the canonical state on their own.
 */
async function openNetwork() {
  let network = await readNetwork();
  if (!network) return bootstrapNetwork();
  // Remove the previous rotating-target state. A controlled test now always
  // starts from its own frozen canonical snapshot instead of carrying test
  // selection or mutation state into a later run.
  const legacyNetwork = network as NetworkState & { controlledTestSequence?: unknown };
  let migrated = false;
  if ("controlledTestSequence" in legacyNetwork) {
    delete legacyNetwork.controlledTestSequence;
    migrated = true;
  }
  // Previous versions retained the complete test snapshot under the historic
  // record. It is only a recovery source while active, never a cache.
  if (network.lastControlledTest && "snapshot" in network.lastControlledTest) {
    const { snapshot: _snapshot, testBlocks: _testBlocks, testChainHash: _testChainHash, ...last } = network.lastControlledTest as ControlledBlockTest;
    network.lastControlledTest = last;
    migrated = true;
  }
  // Upgrade a test created by the earlier snapshot implementation so it can
  // still be recovered safely instead of leaving a user trapped in an ACTIVE
  // state. New tests always capture the original raw ledger bytes.
  const activeSnap = network.activeControlledTest?.snapshot as (Record<string, unknown> & { ledgerRaw?: string; ledgerRawHash?: string; ledger?: LedgerState }) | undefined;
  if (activeSnap && !activeSnap.ledgerRaw && activeSnap.ledger) {
    activeSnap.ledgerRaw = JSON.stringify(activeSnap.ledger, null, 2);
    activeSnap.ledgerRawHash = sha256(activeSnap.ledgerRaw);
    migrated = true;
  }
  // A controlled test freezes recovery state. Nothing may promote the local
  // demonstration ledger (or any cached replica state) while it is active.
  if (network.activeControlledTest?.status === "ACTIVE") {
    if (migrated) await saveNetwork(network);
    return network;
  }
  if (migrated) await saveNetwork(network);
  return network;
}

function consensusFor(network: NetworkState): { canonicalHash: string; canonicalSnapshot: LedgerSnapshot; agreement: number; requiredAgreement: number; achieved: boolean; nodeIds: Set<string> } {
  const groups = new Map<string, SimulatedNode[]>();
  for (const node of network.nodes) groups.set(node.stateHash, [...(groups.get(node.stateHash) ?? []), node]);
  const largest = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))[0];
  const [canonicalHash, nodes] = largest ?? [network.canonicalStateHash, []];
  const requiredAgreement = Math.floor(network.nodes.length / 2) + 1;
  return { canonicalHash, canonicalSnapshot: nodes[0]?.snapshot ?? network.canonicalSnapshot, agreement: nodes.length, requiredAgreement, achieved: nodes.length >= requiredAgreement, nodeIds: new Set(nodes.map((node) => node.id)) };
}

function report(network: NetworkState): ConsensusReport {
  const consensus = consensusFor(network);
  const latest = consensus.canonicalSnapshot.blocks.at(-1);
  const nodes = network.nodes.map(({ snapshot: _snapshot, ...node }) => ({ ...node, consensus: node.stateHash === consensus.canonicalHash ? "AGREE" as const : "REJECT" as const }));
  const compromisedNodes = nodes.filter((node) => node.consensus === "REJECT").length;
  return {
    canonicalStateHash: consensus.canonicalHash,
    chainHeight: latest?.index ?? 0,
    latestBlockHash: latest?.hash ?? "0",
    totalNodes: nodes.length,
    healthyNodes: nodes.length - compromisedNodes,
    compromisedNodes,
    agreement: consensus.agreement,
    requiredAgreement: consensus.requiredAgreement,
    consensusAchieved: consensus.achieved,
    networkState: !consensus.achieved ? "NO_QUORUM" : compromisedNodes ? "ALERT" : "SYNCHRONIZED",
    nodes,
  };
}

export async function getNetworkConsensus() { return report(await openNetwork()); }

type PublicControlledBlockTest = Omit<ControlledBlockTest, "snapshot" | "testBlocks" | "testChainHash">;
function publicControlledTest(test: ControlledBlockTest): PublicControlledBlockTest {
  const { snapshot: _snapshot, testBlocks: _testBlocks, testChainHash: _testChainHash, ...publicTest } = test;
  return publicTest;
}

function assertSnapshotIntegrity(snapshot: ControlledTestSnapshot) {
  if (sha256(stable(snapshot.ledger)) !== snapshot.ledgerHash) throw new Error("The immutable controlled-test ledger snapshot failed its integrity check.");
  if (sha256(snapshot.ledgerRaw) !== snapshot.ledgerRawHash) throw new Error("The immutable controlled-test ledger bytes failed their integrity check.");
  try {
    if (JSON.stringify(JSON.parse(snapshot.ledgerRaw)) !== JSON.stringify(snapshot.ledger)) throw new Error("mismatch");
  } catch {
    throw new Error("The immutable controlled-test ledger bytes do not match the captured snapshot.");
  }
  if (hashLedgerSnapshot(snapshot.canonicalSnapshot) !== snapshot.canonicalStateHash) throw new Error("The immutable controlled-test canonical snapshot failed its integrity check.");
  if (!validateChain(snapshot.ledger.blocks).valid) throw new Error("The immutable controlled-test ledger snapshot is invalid and cannot be used for recovery.");
}

function makeControlledCorruption(snapshot: LedgerState, testId: string) {
  const blocks = clone(snapshot.blocks);
  // Earliest recorded transaction guarantees that the validator can show both
  // a single root cause and all downstream effects on every clean run.
  const target = blocks.find((block) => block.index > 0);
  if (!target) throw new Error("No non-genesis block is available for the controlled block test.");
  target.hash = `controlled-test-${testId}-${target.hash}`;
  return { blocks, target };
}

/** The active test is a view overlay; normal callers always receive the canonical ledger. */
export async function getBlockchainView() {
  const network = await openNetwork();
  const activeTest = network.activeControlledTest;
  if (activeTest?.status === "ACTIVE" && activeTest.snapshot) {
    assertSnapshotIntegrity(activeTest.snapshot);
    const blocks = activeTest.testBlocks ? clone(activeTest.testBlocks) : clone((await getLedger()).blocks);
    if (activeTest.testBlocks && activeTest.testChainHash && sha256(stable(blocks)) !== activeTest.testChainHash) {
      throw new Error("The controlled test overlay failed its integrity check. Recover the blockchain to clear it.");
    }
    const state = { ...clone(activeTest.snapshot.ledger), blocks };
    return { state, validation: validateChain(blocks), controlledTest: publicControlledTest(activeTest) };
  }
  const state = await getLedger();
  return { state, validation: validateChain(state.blocks), controlledTest: undefined };
}

/** Blocks writes that could otherwise be silently discarded by controlled recovery. */
export async function assertNoActiveControlledTest() {
  const network = await openNetwork();
  if (network.activeControlledTest?.status === "ACTIVE") {
    throw new Error("A controlled blockchain demonstration is active. Recover it before making another ledger or node change.");
  }
}

/**
 * Performs a normal ledger write atomically, then explicitly advances the
 * canonical replicas. Read paths never promote local state to canonical.
 */
export async function commitCanonicalLedgerMutation<T>(operation: () => Promise<T>) {
  return withProofMarkStateLock(async () => {
    const network = await openNetwork();
    if (network.activeControlledTest?.status === "ACTIVE") {
      throw new Error("A controlled blockchain demonstration is active. Recover it before making another ledger or node change.");
    }
    const formerCanonicalHash = network.canonicalStateHash;
    const result = await operation();
    const ledger = await getLedger();
    const validation = validateChain(ledger.blocks);
    if (!validation.valid) throw new Error("A normal ledger mutation produced an invalid blockchain and was not promoted to canonical state.");
    const snapshot = snapshotFromLedger(ledger);
    network.canonicalSnapshot = snapshot;
    network.canonicalStateHash = hashLedgerSnapshot(snapshot);
    for (const node of network.nodes) {
      if (node.stateHash === formerCanonicalHash && node.status !== "COMPROMISED" && node.status !== "OUT_OF_SYNC") {
        fromSnapshot(node, snapshot, "HEALTHY");
      }
    }
    await saveNetwork(network);
    return result;
  });
}



/** Compare every replica, select a quorum state, and flag non-canonical records. */
async function verifyNetworkIntegrityUnlocked() {
  const network = await openNetwork();
  const consensus = consensusFor(network);
  if (consensus.achieved) {
    network.canonicalStateHash = consensus.canonicalHash;
    network.canonicalSnapshot = clone(consensus.canonicalSnapshot);
  }
  for (const node of network.nodes) {
    const agrees = node.stateHash === consensus.canonicalHash;
    if (agrees) {
      if (node.status !== "HEALTHY") { node.status = "HEALTHY"; node.updatedAt = isoNow(); }
      continue;
    }
    const wasCompromised = node.status === "COMPROMISED";
    node.status = "COMPROMISED";
    node.updatedAt = isoNow();
    if (!wasCompromised) {
      const firstDifference = node.snapshot.assets.find((asset, index) => asset.fileHash !== consensus.canonicalSnapshot.assets[index]?.fileHash);
      await recordSecurityEvent({ type: "DATABASE_RECORD_COMPROMISED", nodeId: node.nodeId, ipAssetId: firstDifference?.id, expectedHash: firstDifference ? consensus.canonicalSnapshot.assets.find((asset) => asset.id === firstDifference.id)?.fileHash : consensus.canonicalHash, detectedHash: firstDifference?.fileHash ?? node.stateHash, description: "DATABASE RECORD COMPROMISED", });
    }
  }
  await saveNetwork(network);
  return report(network);
}

export async function verifyNetworkIntegrity() {
  return withProofMarkStateLock(async () => {
    const network = await openNetwork();
    // A controlled demonstration must not alter replica metadata or create
    // unrelated security events while its frozen snapshot is active.
    if (network.activeControlledTest?.status === "ACTIVE") return report(network);
    return verifyNetworkIntegrityUnlocked();
  });
}

export async function registerNode(input: { nodeId?: unknown }) {
  return withProofMarkStateLock(async () => {
    await assertNoActiveControlledTest();
    const candidate = typeof input.nodeId === "string" ? input.nodeId.trim().toUpperCase() : "";
    if (!/^NODE-[A-Z0-9]{4,16}$/.test(candidate)) throw new Error("Node ID must use the format NODE-XXXX.");
    const network = await openNetwork();
    const existing = network.nodes.find((node) => node.nodeId === candidate);
    if (existing) { existing.lastSeen = isoNow(); existing.updatedAt = isoNow(); await saveNetwork(network); return { node: existing, consensus: report(network), created: false }; }
    const node = makeNode(candidate, network.canonicalSnapshot);
    network.nodes.push(node);
    await saveNetwork(network);
    return { node, consensus: report(network), created: true };
  });
}

function findNode(network: NetworkState, nodeId: string) {
  const node = network.nodes.find((candidate) => candidate.nodeId === nodeId.toUpperCase());
  if (!node) throw new Error("Node not found.");
  return node;
}

export async function getNodeState(nodeId: string) {
  const network = await openNetwork();
  const node = findNode(network, nodeId);
  return { node: { ...node, snapshot: undefined }, canonicalStateHash: network.canonicalStateHash, consensus: report(network) };
}

export async function createDivergentNodeState(input: { nodeId?: unknown; assetId?: unknown }) {
  return withProofMarkStateLock(async () => {
    await assertNoActiveControlledTest();
    const nodeId = typeof input.nodeId === "string" ? input.nodeId : "NODE-E";
    const network = await openNetwork();
    const node = findNode(network, nodeId);
    const assetId = typeof input.assetId === "string" ? input.assetId : network.canonicalSnapshot.assets[0]?.id;
    const asset = node.snapshot.assets.find((candidate) => candidate.id === assetId);
    if (!asset) throw new Error("Asset not found in node replica.");
    asset.fileHash = sha256(`${asset.fileHash}:NODE-INTEGRITY-TEST:${randomUUID()}`);
    node.stateHash = hashLedgerSnapshot(node.snapshot);
    node.latestBlockHash = node.snapshot.blocks.at(-1)?.hash ?? "0";
    node.status = "OUT_OF_SYNC";
    node.updatedAt = isoNow();
    await saveNetwork(network);
    return { node: { ...node, snapshot: undefined }, expectedCanonicalHash: network.canonicalSnapshot.assets.find((candidate) => candidate.id === assetId)?.fileHash, detectedNodeHash: asset.fileHash, assetId };
  });
}

export async function restoreNodeFromCanonical(input: { nodeId?: unknown; restoreFile?: unknown }) {
  return withProofMarkStateLock(async () => {
    await assertNoActiveControlledTest();
    const nodeId = typeof input.nodeId === "string" ? input.nodeId : "NODE-E";
    let network = await openNetwork();
    const before = await verifyNetworkIntegrityUnlocked();
    if (!before.consensusAchieved) throw new Error("Canonical recovery is unavailable because the network has no quorum.");
    network = await openNetwork();
    const node = findNode(network, nodeId);
    const divergentAsset = node.snapshot.assets.find((asset) => asset.fileHash !== network.canonicalSnapshot.assets.find((candidate) => candidate.id === asset.id)?.fileHash);
    node.status = "RECOVERING";
    node.updatedAt = isoNow();
    await saveNetwork(network);
    fromSnapshot(node, network.canonicalSnapshot, "RECOVERED");
    let fileRecovery: unknown;
    if (input.restoreFile === true && divergentAsset) fileRecovery = await restoreStoredAsset({ assetId: divergentAsset.id });
    fromSnapshot(node, network.canonicalSnapshot, "HEALTHY");
    await saveNetwork(network);
    await resolveSecurityEvents({ type: "DATABASE_RECORD_COMPROMISED", nodeId: node.nodeId }, "Node ledger restored from the canonical majority state.");
    await recordSecurityEvent({ type: "BLOCKCHAIN_RESTORED", nodeId: node.nodeId, ipAssetId: divergentAsset?.id, expectedHash: network.canonicalStateHash, detectedHash: node.stateHash, description: `Node ${node.nodeId} recovered from canonical network consensus.`, status: "RECOVERED", resolution: "COMPROMISED → RECOVERING → RECOVERED → HEALTHY" });
    return { node: { ...node, snapshot: undefined }, transitions: ["COMPROMISED", "RECOVERING", "RECOVERED", "HEALTHY"], fileRecovery, consensus: report(network) };
  });
}

/** Restore a controlled test from its frozen full snapshot, or a real corruption from quorum. */
export async function recoverBlockchainFromCanonical(input: { nodeId?: unknown } = {}) {
  return withProofMarkStateLock(async () => {
    let network = await openNetwork();
    const activeTest = network.activeControlledTest;
    if (activeTest?.status === "ACTIVE" && activeTest.snapshot) {
      assertSnapshotIntegrity(activeTest.snapshot);
      const overlayValidation = activeTest.testBlocks ? validateChain(activeTest.testBlocks) : undefined;
      const root = overlayValidation?.rootCause;
      const recovery = await restoreLedgerSnapshot(activeTest.snapshot.ledger, activeTest.snapshot.ledgerRaw);
      const restoredLedger = await getLedgerWithRaw();
      if (sha256(stable(restoredLedger.state)) !== activeTest.snapshot.ledgerHash || restoredLedger.raw !== activeTest.snapshot.ledgerRaw) throw new Error("Controlled-test recovery did not restore the exact ledger snapshot.");
      network.canonicalSnapshot = clone(activeTest.snapshot.canonicalSnapshot);
      network.canonicalStateHash = activeTest.snapshot.canonicalStateHash;
      network.nodes = clone(activeTest.snapshot.nodes);
      const { snapshot: _snapshot, testBlocks: _testBlocks, testChainHash: _testChainHash, ...recoveredTest } = activeTest;
      const lastTest: PublicControlledBlockTest = { ...recoveredTest, status: "RECOVERED", recoveredAt: isoNow() };
      network.lastControlledTest = lastTest;
      network.activeControlledTest = undefined;
      if (activeTest.securityEventId) await resolveSecurityEvent(activeTest.securityEventId, `Controlled demonstration/test overlay cleared and exact canonical snapshot restored after root cause Block #${activeTest.rootCauseBlock}.`);
      await saveNetwork(network);
      await recordSecurityEvent({ type: "BLOCKCHAIN_RESTORED", nodeId: typeof input.nodeId === "string" ? input.nodeId : "NODE-LOCAL", expectedHash: activeTest.snapshot.ledgerHash, detectedHash: activeTest.testChainHash, description: `BLOCKCHAIN_RECOVERY: exact immutable controlled-test snapshot restored${root ? ` from root cause Block #${root.blockIndex}` : ""}.`, status: "RECOVERED", resolution: "Controlled overlay cleared; full ledger and replica snapshot restored without regenerating blocks." });
      return { message: "BLOCKCHAIN INTEGRITY RESTORED", rootCause: root, recovery, restoredFromTestSnapshot: true, controlledTest: lastTest, consensus: report(network) };
    }

    const consensus = await verifyNetworkIntegrityUnlocked();
    if (!consensus.consensusAchieved) throw new Error("Blockchain recovery is unavailable because no canonical quorum was achieved.");
    network = await openNetwork();
    const canonicalValidation = validateChain(network.canonicalSnapshot.blocks);
    if (!canonicalValidation.valid) throw new Error("The canonical network snapshot failed validation and cannot be used for recovery.");
    const local = await getLedger();
    const localValidation = validateChain(local.blocks);
    const root = localValidation.rootCause;
    const recovery = await restoreCanonicalBlocks(network.canonicalSnapshot.blocks);
    for (const node of network.nodes) {
      if (node.stateHash !== network.canonicalStateHash || node.status !== "HEALTHY") fromSnapshot(node, network.canonicalSnapshot, "HEALTHY");
    }
    await saveNetwork(network);
    await recordSecurityEvent({ type: "BLOCKCHAIN_RESTORED", nodeId: typeof input.nodeId === "string" ? input.nodeId : "NODE-LOCAL", expectedHash: network.canonicalStateHash, detectedHash: local.blocks.at(-1)?.hash, description: `BLOCKCHAIN_RECOVERY: canonical block snapshot restored${root ? ` from root cause Block #${root.blockIndex}` : ""}.`, status: "RECOVERED", resolution: `Recovery source: canonical network consensus. ${root ? `Root cause: Block #${root.blockIndex}.` : ""}` });
    return { message: "BLOCKCHAIN INTEGRITY RESTORED", rootCause: root, recovery, restoredFromTestSnapshot: false, consensus: report(network) };
  });
}

export async function syncNodeFromCanonical(nodeId: string) { return restoreNodeFromCanonical({ nodeId, restoreFile: false }); }
