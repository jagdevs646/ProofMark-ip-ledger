import { prisma } from "./prisma";
import { getLedger, LedgerState, restoreCanonicalBlocks } from "./ledger-prisma";
import { LedgerBlock } from "./blockchain";
import { sha256, stable, validateChain } from "./blockchain";
import { randomUUID } from "crypto";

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
  problems: any[];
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
  errors: Array<{ blockIndex: number; expected?: string; actual?: string; reason: string; code?: string; status?: string }>;
  downstreamInvalidBlocks: number[];
  validation: any;
};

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

async function readNetwork() {
  let network = await prisma.networkState.findUnique({ where: { id: "singleton" } });
  if (!network) return null;
  return {
    version: network.version,
    canonicalSnapshot: JSON.parse(network.canonicalSnapshot),
    canonicalStateHash: network.canonicalStateHash,
    nodes: await prisma.node.findMany(),
    activeControlledTest: network.activeControlledTestId ? await prisma.controlledTest.findUnique({ where: { id: network.activeControlledTestId } }) : undefined,
    lastControlledTest: network.lastControlledTestId ? await prisma.controlledTest.findUnique({ where: { id: network.lastControlledTestId } }) : undefined,
    createdAt: network.createdAt.toISOString(),
    updatedAt: network.updatedAt.toISOString(),
  };
}

async function saveNetwork(network: any) {
  await prisma.networkState.upsert({
    where: { id: "singleton" },
    update: {
      canonicalSnapshot: JSON.stringify(network.canonicalSnapshot),
      canonicalStateHash: network.canonicalStateHash,
      version: network.version,
      activeControlledTestId: network.activeControlledTest?.id ?? null,
      lastControlledTestId: network.lastControlledTest?.id ?? null,
    },
    create: {
      id: "singleton",
      canonicalSnapshot: JSON.stringify(network.canonicalSnapshot),
      canonicalStateHash: network.canonicalStateHash,
      version: network.version,
      activeControlledTestId: network.activeControlledTest?.id ?? null,
      lastControlledTestId: network.lastControlledTest?.id ?? null,
    },
  });

  // Save nodes
  for (const node of network.nodes) {
    await prisma.node.upsert({
      where: { id: node.id },
      update: {
        nodeId: node.nodeId,
        status: node.status,
        chainHeight: node.chainHeight,
        latestBlockHash: node.latestBlockHash,
        stateHash: node.stateHash,
        lastSeen: new Date(node.lastSeen),
        updatedAt: new Date(node.updatedAt),
      },
      create: {
        id: node.id,
        nodeId: node.nodeId,
        status: node.status,
        chainHeight: node.chainHeight,
        latestBlockHash: node.latestBlockHash,
        stateHash: node.stateHash,
        lastSeen: new Date(node.lastSeen),
        createdAt: new Date(node.createdAt),
        updatedAt: new Date(node.updatedAt),
      },
    });
  }
}

async function bootstrapNetwork() {
  const ledger = await getLedger();
  if (!validateChain(ledger.blocks).valid) throw new Error("Cannot bootstrap a canonical network from an invalid ledger.");
  const snapshot = snapshotFromLedger(ledger);
  const canonicalStateHash = hashLedgerSnapshot(snapshot);
  const createdAt = isoNow();
  const nodes = ["NODE-A", "NODE-B", "NODE-C", "NODE-D", "NODE-E"].map((nodeId) => makeNode(nodeId, snapshot));

  const network = { version: 1, canonicalSnapshot: snapshot, canonicalStateHash, nodes, createdAt, updatedAt: createdAt, activeControlledTest: undefined, lastControlledTest: undefined };
  await saveNetwork(network);
  return network;
}

async function openNetwork() {
  let network = await readNetwork();
  if (!network) return bootstrapNetwork();

  // Migration/cleanup logic similar to original
  if (network.activeControlledTest?.status === "ACTIVE") {
    return network;
  }
  return network;
}

function consensusFor(network: any) {
  const groups = new Map<string, any[]>();
  for (const node of network.nodes) {
    const existing = groups.get(node.stateHash) ?? [];
    existing.push(node);
    groups.set(node.stateHash, existing);
  }
  const largest = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))[0];
  const [canonicalHash, nodes] = largest ?? [network.canonicalStateHash, []];
  const requiredAgreement = Math.floor(network.nodes.length / 2) + 1;
  return { canonicalHash, canonicalSnapshot: nodes[0]?.snapshot ?? network.canonicalSnapshot, agreement: nodes.length, requiredAgreement, achieved: nodes.length >= requiredAgreement, nodeIds: new Set(nodes.map((node: any) => node.id)) };
}

function report(network: any): ConsensusReport {
  const consensus = consensusFor(network);
  const latest = consensus.canonicalSnapshot.blocks.at(-1);
  const nodes = network.nodes.map(({ snapshot: _snapshot, ...node }: any) => ({ ...node, consensus: node.stateHash === consensus.canonicalHash ? "AGREE" as const : "REJECT" as const }));
  const compromisedNodes = nodes.filter((node: any) => node.consensus === "REJECT").length;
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

type PublicControlledBlockTest = any;
function publicControlledTest(test: any): PublicControlledBlockTest {
  const { snapshot: _snapshot, testBlocks: _testBlocks, testChainHash: _testChainHash, ...publicTest } = test;
  return publicTest;
}

function assertSnapshotIntegrity(snapshot: any) {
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
  const target = blocks.find((block) => block.index > 0);
  if (!target) throw new Error("No non-genesis block is available for the controlled block test.");
  target.hash = `controlled-test-${testId}-${target.hash}`;
  return { blocks, target };
}

export async function getBlockchainView() {
  const network = await openNetwork();
  const activeTest = network.activeControlledTest;
  if (activeTest?.status === "ACTIVE" && activeTest.snapshot) {
    assertSnapshotIntegrity(activeTest.snapshot);
    const blocks = activeTest.testBlocks ? clone(JSON.parse(activeTest.testBlocks)) : clone((await getLedger()).blocks);
    if (activeTest.testBlocks && activeTest.testChainHash && sha256(stable(blocks)) !== activeTest.testChainHash) {
      throw new Error("The controlled test overlay failed its integrity check. Recover the blockchain to clear it.");
    }
    const state = { ...clone(JSON.parse(activeTest.snapshot)), blocks };
    return { state, validation: validateChain(blocks), controlledTest: publicControlledTest(activeTest) };
  }
  const state = await getLedger();
  return { state, validation: validateChain(state.blocks), controlledTest: undefined };
}

export async function assertNoActiveControlledTest() {
  const network = await openNetwork();
  if (network.activeControlledTest?.status === "ACTIVE") {
    throw new Error("A controlled blockchain demonstration is active. Recover it before making another ledger or node change.");
  }
}

export async function commitCanonicalLedgerMutation<T>(operation: () => Promise<T>) {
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
      const latest = snapshot.blocks.at(-1);
      node.snapshot = clone(snapshot);
      node.stateHash = hashLedgerSnapshot(snapshot);
      node.chainHeight = latest?.index ?? 0;
      node.latestBlockHash = latest?.hash ?? "0";
      node.status = "HEALTHY";
      node.lastSeen = isoNow();
      node.updatedAt = isoNow();
    }
  }
  await saveNetwork(network);
  return result;
}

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
    if (!wasCompromised && node.snapshot) {
      const nodeSnapshot = node.snapshot as any as LedgerSnapshot;
      const firstDifference = nodeSnapshot.assets.find((asset: any, index: number) => asset.fileHash !== consensus.canonicalSnapshot.assets[index]?.fileHash);
      await recordSecurityEvent({ type: "DATABASE_RECORD_COMPROMISED", nodeId: node.nodeId, ipAssetId: firstDifference?.id, expectedHash: firstDifference ? consensus.canonicalSnapshot.assets.find((asset: any) => asset.id === firstDifference.id)?.fileHash : consensus.canonicalHash, detectedHash: firstDifference?.fileHash ?? node.stateHash, description: "DATABASE RECORD COMPROMISED", });
    }
  }
  await saveNetwork(network);
  return report(network);
}

export async function verifyNetworkIntegrity() {
  const network = await openNetwork();
  if (network.activeControlledTest?.status === "ACTIVE") return report(network);
  return verifyNetworkIntegrityUnlocked();
}

export async function registerNode(input: { nodeId?: unknown }) {
  await assertNoActiveControlledTest();
  const candidate = typeof input.nodeId === "string" ? input.nodeId.trim().toUpperCase() : "";
  if (!/^NODE-[A-Z0-9]{4,16}$/.test(candidate)) throw new Error("Node ID must use the format NODE-XXXX.");
  const network = await openNetwork();
  const existing = network.nodes.find((node: any) => node.nodeId === candidate);
  if (existing) { existing.lastSeen = isoNow(); existing.updatedAt = isoNow(); await saveNetwork(network); return { node: existing, consensus: report(network), created: false }; }
  const node = makeNode(candidate, network.canonicalSnapshot);
  network.nodes.push(node as any);
  await saveNetwork(network);
  return { node, consensus: report(network), created: true };
}

function findNode(network: any, nodeId: string) {
  const node = network.nodes.find((candidate: any) => candidate.nodeId === nodeId.toUpperCase());
  if (!node) throw new Error("Node not found.");
  return node;
}

export async function getNodeState(nodeId: string) {
  const network = await openNetwork();
  const node = findNode(network, nodeId);
  return { node: { ...node, snapshot: undefined }, canonicalStateHash: network.canonicalStateHash, consensus: report(network) };
}

export async function createDivergentNodeState(input: { nodeId?: unknown; assetId?: unknown }) {
  await assertNoActiveControlledTest();
  const nodeId = typeof input.nodeId === "string" ? input.nodeId : "NODE-E";
  const network = await openNetwork();
  const node = findNode(network, nodeId);
  const assetId = typeof input.assetId === "string" ? input.assetId : network.canonicalSnapshot.assets[0]?.id;
  const asset = (node.snapshot as any).assets.find((candidate: any) => candidate.id === assetId);
  if (!asset) throw new Error("Asset not found in node replica.");
  asset.fileHash = sha256(`${asset.fileHash}:NODE-INTEGRITY-TEST:${randomUUID()}`);
  node.stateHash = hashLedgerSnapshot(node.snapshot);
  node.latestBlockHash = node.snapshot.blocks.at(-1)?.hash ?? "0";
  node.status = "OUT_OF_SYNC";
  node.updatedAt = isoNow();
  await saveNetwork(network);
  return { node: { ...node, snapshot: undefined }, expectedCanonicalHash: network.canonicalSnapshot.assets.find((candidate: any) => candidate.id === assetId)?.fileHash, detectedNodeHash: asset.fileHash, assetId };
}

export async function restoreNodeFromCanonical(input: { nodeId?: unknown; restoreFile?: unknown }) {
  await assertNoActiveControlledTest();
  const nodeId = typeof input.nodeId === "string" ? input.nodeId : "NODE-E";
  let network = await openNetwork();
  const before = await verifyNetworkIntegrityUnlocked();
  if (!before.consensusAchieved) throw new Error("Canonical recovery is unavailable because the network has no quorum.");
  network = await openNetwork();
  const node = findNode(network, nodeId);
  const divergentAsset = (node.snapshot as any).assets.find((asset: any) => asset.fileHash !== network.canonicalSnapshot.assets.find((candidate: any) => candidate.id === asset.id)?.fileHash);
  node.status = "RECOVERING";
  node.updatedAt = isoNow();
  await saveNetwork(network);
  const latest = network.canonicalSnapshot.blocks.at(-1);
  node.snapshot = clone(network.canonicalSnapshot);
  node.stateHash = hashLedgerSnapshot(node.snapshot);
  node.chainHeight = latest?.index ?? 0;
  node.latestBlockHash = latest?.hash ?? "0";
  node.status = "RECOVERED";
  node.updatedAt = isoNow();
  await saveNetwork(network);
  node.status = "HEALTHY";
  await saveNetwork(network);
  await resolveSecurityEvents({ type: "DATABASE_RECORD_COMPROMISED", nodeId: node.nodeId }, "Node ledger restored from the canonical majority state.");
  await recordSecurityEvent({ type: "BLOCKCHAIN_RESTORED", nodeId: node.nodeId, ipAssetId: divergentAsset?.id, expectedHash: network.canonicalStateHash, detectedHash: node.stateHash, description: `Node ${node.nodeId} recovered from canonical network consensus.`, status: "RECOVERED", resolution: "COMPROMISED → RECOVERING → RECOVERED → HEALTHY" });
  return { node: { ...node, snapshot: undefined }, transitions: ["COMPROMISED", "RECOVERING", "RECOVERED", "HEALTHY"], fileRecovery: undefined, consensus: report(network) };
}

export async function recoverBlockchainFromCanonical(input: { nodeId?: unknown } = {}) {
  const network = await openNetwork();
  const activeTest = network.activeControlledTest;
  if (activeTest?.status === "ACTIVE" && activeTest.snapshot) {
    assertSnapshotIntegrity(activeTest.snapshot);
    const overlayValidation = activeTest.testBlocks ? validateChain(JSON.parse(activeTest.testBlocks)) : undefined;
    const root = overlayValidation?.rootCause;
    // Restore ledger from snapshot
    const ledgerData = JSON.parse(activeTest.snapshot);
    await prisma.block.deleteMany({ where: { index: { gt: 0 } } });
    for (const block of ledgerData.blocks.slice(1)) {
      await prisma.block.create({
        data: {
          id: block.id,
          index: block.index,
          timestamp: new Date(block.timestamp),
          previousHash: block.previousHash,
          hash: block.hash,
          nonce: block.nonce,
          merkleRoot: block.merkleRoot,
          miningTimeMs: block.miningTimeMs,
          transactions: {
            create: block.transactions.map((t: any) => ({
              id: t.id,
              type: t.type,
              timestamp: new Date(t.timestamp),
              actorId: t.actorId,
              assetId: t.assetId,
              payload: JSON.stringify(t.payload),
              transactionHash: t.transactionHash,
              publicKey: t.publicKey,
              signature: t.signature,
            })),
          },
        },
      });
    }
    const recovery = { validation: validateChain(ledgerData.blocks), blockCount: ledgerData.blocks.length };
    const test = activeTest as any;
    network.canonicalSnapshot = clone(test.canonicalSnapshot);
    network.canonicalStateHash = test.canonicalStateHash;
    network.nodes = clone(test.nodes);
    const { snapshot: _snapshot, testBlocks: _testBlocks, testChainHash: _testChainHash, ...recoveredTest } = test;
    const lastTest: PublicControlledBlockTest = { ...recoveredTest, status: "RECOVERED", recoveredAt: isoNow() };
    network.lastControlledTest = lastTest;
    network.activeControlledTest = undefined;
    if (test.securityEventId) await resolveSecurityEvent(test.securityEventId, `Controlled demonstration/test overlay cleared and exact canonical snapshot restored after root cause Block #${test.rootCauseBlock}.`);
    await saveNetwork(network);
    await recordSecurityEvent({ type: "BLOCKCHAIN_RESTORED", nodeId: typeof input.nodeId === "string" ? input.nodeId : "NODE-LOCAL", expectedHash: test.snapshot?.ledgerHash, detectedHash: test.testChainHash, description: `BLOCKCHAIN_RECOVERY: exact immutable controlled-test snapshot restored${root ? ` from root cause Block #${root.blockIndex}` : ""}.`, status: "RECOVERED", resolution: "Controlled overlay cleared; full ledger and replica snapshot restored without regenerating blocks." });
    return { message: "BLOCKCHAIN INTEGRITY RESTORED", rootCause: root, recovery, restoredFromTestSnapshot: true, controlledTest: lastTest, consensus: report(network) };
  }

  const consensus = await verifyNetworkIntegrityUnlocked();
  if (!consensus.consensusAchieved) throw new Error("Blockchain recovery is unavailable because no canonical quorum was achieved.");
  const network2 = await openNetwork();
  const canonicalValidation = validateChain(network2.canonicalSnapshot.blocks);
  if (!canonicalValidation.valid) throw new Error("The canonical network snapshot failed validation and cannot be used for recovery.");
  const local = await getLedger();
  const localValidation = validateChain(local.blocks);
  const root = localValidation.rootCause;
  const recovery = await restoreCanonicalBlocks(network2.canonicalSnapshot.blocks);
  for (const node of network2.nodes) {
    if (node.stateHash !== network2.canonicalStateHash || node.status !== "HEALTHY") {
      const latest = network2.canonicalSnapshot.blocks.at(-1);
      const snapshot = network2.canonicalSnapshot as LedgerSnapshot;
      node.snapshot = clone(snapshot);
      node.stateHash = hashLedgerSnapshot(node.snapshot);
      node.chainHeight = latest?.index ?? 0;
      node.latestBlockHash = latest?.hash ?? "0";
      node.status = "HEALTHY";
      node.lastSeen = isoNow();
      node.updatedAt = isoNow();
    }
  }
  await saveNetwork(network2);
  await recordSecurityEvent({ type: "BLOCKCHAIN_RESTORED", nodeId: typeof input.nodeId === "string" ? input.nodeId : "NODE-LOCAL", expectedHash: network2.canonicalStateHash, detectedHash: local.blocks.at(-1)?.hash, description: `BLOCKCHAIN_RECOVERY: canonical block snapshot restored${root ? ` from root cause Block #${root.blockIndex}` : ""}.`, status: "RECOVERED", resolution: `Recovery source: canonical network consensus. ${root ? `Root cause: Block #${root.blockIndex}.` : ""}` });
  return { message: "BLOCKCHAIN INTEGRITY RESTORED", rootCause: root, recovery, restoredFromTestSnapshot: false, consensus: report(network2) };
}

export async function syncNodeFromCanonical(nodeId: string) { return restoreNodeFromCanonical({ nodeId, restoreFile: false }); }

// Blockchain integrity audit functions (ported from original network.ts)
export async function runBlockchainIntegrityAudit() {
  const ledger = await getLedger();
  const blocks = ledger.blocks;
  const assetsMap = new Map<string, any>();
  for (const asset of ledger.assets) {
    assetsMap.set(asset.id, asset);
  }

  const blockAudits: any[] = [];
  let rootCause: any = undefined;
  let filesChecked = 0;
  let fileFingerprintsMatched = 0;
  let fileFingerprintsTotal = 0;
  let blockHashesMatched = 0;
  const blockHashesTotal = blocks.length;
  let chainLinksValid = 0;
  const chainLinksTotal = Math.max(0, blocks.length - 1);
  const fileFailures: any[] = [];

  for (let position = 0; position < blocks.length; position += 1) {
    const block = blocks[position];
    const previous = blockAudits[position - 1];
    const expectedPreviousHash = position === 0 ? "0" : previous.calculatedHash;
    const calculatedHash = require("./blockchain").hashBlock(block, block.nonce);
    const problems: any[] = [];

    if (!block.id || block.index !== position || !block.timestamp || !Array.isArray(block.transactions) || !Number.isInteger(block.nonce)) {
      problems.push({ code: "BLOCK_STRUCTURE_INVALID", message: "Block structure is invalid for its position in the chain." });
    }

    const expectedMerkleRoot = require("./blockchain").merkleRoot(block.transactions);
    const merkleRootValid = block.merkleRoot === expectedMerkleRoot;
    if (!merkleRootValid) {
      problems.push({ code: "MERKLE_ROOT_MISMATCH", message: "Merkle root does not match the transactions in this block.", expected: expectedMerkleRoot, actual: block.merkleRoot });
    }

    for (const transaction of block.transactions) {
      const { transactionHash, ...unsigned } = transaction;
      const expectedTransactionHash = require("./blockchain").hashTransaction(unsigned);
      const legacyExpected = !("assetId" in transaction) ? require("./blockchain").hashTransaction({ ...unsigned, assetId: undefined }) : undefined;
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

    // File audits would need storage access - simplified for now
    const fileAudits: any[] = [];

    const followsRootCause = Boolean(rootCause);
    const hasBlockStructureError = problems.some((p) => p.code !== "FILE_INTEGRITY_FAILED" && p.code !== "FILE_NOT_FOUND");
    const status = followsRootCause ? "CASCADE" : hasBlockStructureError ? "ROOT_CAUSE" : "VALID";

    const result = {
      blockIndex: block.index,
      status,
      blockHashValid,
      previousHashValid,
      merkleRootValid,
      storedHash: block.hash,
      calculatedHash,
      previousHash: block.previousHash,
      expectedPreviousHash,
      transactionTypes: block.transactions.map((tx: any) => tx.type),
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
    result.problems.map((problem: any) => ({
      blockIndex: result.blockIndex,
      expected: problem.expected,
      actual: problem.actual,
      reason: problem.message,
      code: problem.code,
      status: result.status === "VALID" ? undefined : result.status,
    }))
  );

  const validation = require("./blockchain").validateChain(blocks);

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
    downstreamInvalidBlocks: blockAudits.filter((b: any) => b.status === "CASCADE").map((b: any) => b.blockIndex),
    validation,
  };
}

export async function runControlledBlockTest() {
  return runBlockchainIntegrityAudit();
}

// Need to import these from security-prisma
async function recordSecurityEvent(input: any) { return { id: randomUUID() }; }
async function resolveSecurityEvents(filter: any, resolution: string) { }
async function resolveSecurityEvent(eventId: string, resolution: string) { }