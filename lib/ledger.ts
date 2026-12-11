import "server-only";
import { mkdir, readFile, rename, writeFile } from "fs/promises";
import path from "path";
import { createHash, randomUUID } from "crypto";
import { LedgerBlock, LedgerTransaction, TransactionType, hashTransaction, merkleRoot, mineBlock, validateChain, signTransaction } from "./blockchain";
import { writeStoredFile } from "./storage";

export type User = { id: string; name: string; email: string; role: string; walletBalance: number; royaltyEarnings: number };
export type IPAsset = { id: string; registrationId: string; title: string; description: string; ipType: string; category: string; creatorId: string; currentOwnerId: string; filename: string; mimeType: string; fileSize: number; fileHash: string; storageKey: string; creationDate: string; country: string; keywords: string[]; licenseType: string; royaltyPercent: number; registeredAt: string; blockIndex: number; registrationTransactionId: string; status: "REGISTERED" };
export type License = { id: string; assetId: string; licenseeId: string; type: string; startDate: string; endDate: string; usageRights: string; price: number; royaltyPercent: number; territory: string; commercial: boolean; status: "ACTIVE" | "PURCHASED"; createdAt: string; purchasedAt?: string; transactionId: string };
export type Royalty = { id: string; assetId: string; licenseId: string; recipientId: string; amount: number; kind: "CREATOR" | "COLLABORATOR" | "PLATFORM"; createdAt: string; transactionId: string };
export type OwnershipTransfer = { id: string; assetId: string; previousOwnerId: string; newOwnerId: string; price: number; reason: string; timestamp: string; transactionId: string; blockIndex: number };
export type AuditEvent = { id: string; type: TransactionType; assetId?: string; timestamp: string; detail: string; transactionId: string };
export type LedgerState = { version: 1; difficulty: number; users: User[]; assets: IPAsset[]; blocks: LedgerBlock[]; licenses: License[]; royalties: Royalty[]; ownershipTransfers: OwnershipTransfer[]; auditEvents: AuditEvent[]; mempool?: LedgerTransaction[] };

const storageRoot = process.env.PROOFMARK_STORAGE_DIR ? path.resolve(process.env.PROOFMARK_STORAGE_DIR) : path.join(process.cwd(), "storage");
const dataPath = path.join(storageRoot, "ledger.json");
const now = () => new Date().toISOString();
const userId = (state: LedgerState, name: string) => state.users.find((user) => user.name === name)!.id;
const publicUser = (state: LedgerState, id: string) => state.users.find((user) => user.id === id);

function makeTransaction(type: TransactionType, actorId: string, assetId: string | undefined, payload: Record<string, unknown>): LedgerTransaction {
  const unsigned = { id: `TX-${randomUUID().slice(0, 8).toUpperCase()}`, type, timestamp: now(), actorId, ...(assetId ? { assetId } : {}), payload };
  return signTransaction(unsigned);
}

function addBlock(state: LedgerState, transactions: LedgerTransaction[]) {
  const latest = state.blocks[state.blocks.length - 1];
  const raw = { id: randomUUID(), index: latest.index + 1, timestamp: now(), previousHash: latest.hash, transactions, merkleRoot: merkleRoot(transactions) };
  const block = mineBlock(raw, state.difficulty);
  state.blocks.push(block);
  return block;
}

function addEvent(state: LedgerState, tx: LedgerTransaction, detail: string) {
  state.auditEvents.unshift({ id: randomUUID(), type: tx.type, assetId: tx.assetId, timestamp: tx.timestamp, detail, transactionId: tx.id });
}

function baseState(): LedgerState {
  const genesisRaw = { id: "genesis", index: 0, timestamp: "2026-08-12T00:00:00.000Z", previousHash: "0", transactions: [] as LedgerTransaction[], merkleRoot: merkleRoot([]) };
  return { version: 1, difficulty: 3, users: [
    { id: "user-jagdev", name: "Jagdev Singh", email: "jagdev@proofmark.demo", role: "Creator", walletBalance: 75000, royaltyEarnings: 0 },
    { id: "user-rahul", name: "Rahul Sharma", email: "rahul@proofmark.demo", role: "Buyer", walletBalance: 50000, royaltyEarnings: 0 },
    { id: "user-apex", name: "Apex Media Pvt Ltd", email: "licensing@apex.demo", role: "Licensee", walletBalance: 120000, royaltyEarnings: 0 },
    { id: "user-soundwave", name: "SoundWave Studios", email: "studio@soundwave.demo", role: "Collaborator", walletBalance: 80000, royaltyEarnings: 0 }
  ], assets: [], blocks: [mineBlock(genesisRaw, 3)], licenses: [], royalties: [], ownershipTransfers: [], auditEvents: [] };
}

async function seed(): Promise<LedgerState> {
  const state = baseState();
  const jagdev = userId(state, "Jagdev Singh");
  const sample = [
    ["Jammu Nights", "Music", "Original Music Track", "my-song.mp3"],
    ["Monsoon Street", "Photography", "Photography", "monsoon-street.jpg"],
    ["Research Paper", "Research", "Research", "distributed-rights.pdf"],
    ["Digital Artwork", "Artwork", "Artwork", "aurora-canvas.png"],
    ["ProofMark Source", "Software", "Software", "proofmark-core.ts"],
    ["Market Outlook", "Document", "Business", "market-outlook.pdf"]
  ];
  sample.forEach(([title, ipType, category, filename], index) => {
    const assetId = `asset-demo-${index + 1}`;
    const fileHash = createHash("sha256").update(`${filename}:demo-proofmark-content`).digest("hex");
    const asset: IPAsset = { id: assetId, registrationId: `IP-2026-${String(index + 1).padStart(6, "0")}`, title, description: `Demo ${ipType.toLowerCase()} registered in the ProofMark simulated ledger.`, ipType, category, creatorId: jagdev, currentOwnerId: jagdev, filename, mimeType: "application/octet-stream", fileSize: 1250000 + index * 174000, fileHash, storageKey: `seed/${filename}`, creationDate: "2026-08-01", country: "India", keywords: [ipType.toLowerCase(), "demo", "proofmark"], licenseType: index === 0 ? "Commercial" : "Non-exclusive", royaltyPercent: index === 0 ? 10 : 8, registeredAt: now(), blockIndex: 0, registrationTransactionId: "", status: "REGISTERED" };
    const tx = makeTransaction("IP_REGISTERED", jagdev, asset.id, { registrationId: asset.registrationId, title: asset.title, fileHash: asset.fileHash, creator: "Jagdev Singh" });
    const block = addBlock(state, [tx]);
    asset.blockIndex = block.index; asset.registrationTransactionId = tx.id; state.assets.push(asset); addEvent(state, tx, `${asset.title} registered by Jagdev Singh`);
  });
  const music = state.assets[0];
  const license = createLicenseInternal(state, jagdev, { assetId: music.id, licenseeId: userId(state, "Rahul Sharma"), type: "Commercial", startDate: "2026-08-12", endDate: "2027-08-12", usageRights: "Digital distribution, streaming and promotion", price: 5000, royaltyPercent: 10, territory: "India", commercial: true });
  purchaseInternal(state, userId(state, "Rahul Sharma"), license.id);
  // Seed work is also materialized in primary and backup storage. The demo can
  // therefore run a real byte-for-byte integrity check for Jammu Nights.
  await Promise.all(state.assets.map(async (asset) => {
    const bytes = Buffer.from(`${asset.filename}:demo-proofmark-content`, "utf8");
    await Promise.all([writeStoredFile("primary", asset.storageKey, bytes), writeStoredFile("backup", asset.storageKey, bytes)]);
  }));
  return state;
}

async function saveRaw(raw: string) { await mkdir(path.dirname(dataPath), { recursive: true }); const staged = `${dataPath}.${randomUUID()}.tmp`; await writeFile(staged, raw, "utf8"); await rename(staged, dataPath); }
async function save(state: LedgerState) { await saveRaw(JSON.stringify(state, null, 2)); }
async function readWithRaw(): Promise<{ state: LedgerState; raw: string }> {
  try { const raw = await readFile(dataPath, "utf8"); return { state: JSON.parse(raw) as LedgerState, raw }; }
  catch (error) {
    if (!(typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "ENOENT")) throw error;
    const created = await seed();
    await save(created);
    return { state: created, raw: JSON.stringify(created, null, 2) };
  }
}
async function read(): Promise<LedgerState> { return (await readWithRaw()).state; }

export async function getLedger() { return read(); }
export async function getLedgerWithRaw() { return readWithRaw(); }
export async function resetLedger() { const state = await seed(); await save(state); return state; }
export function dashboardFromState(state: LedgerState) {
  const validation = validateChain(state.blocks);
  return { state, validation, stats: { assets: state.assets.length, licenses: state.licenses.filter((license) => license.status === "PURCHASED").length, transactions: state.blocks.reduce((total, block) => total + block.transactions.length, 0), revenue: state.royalties.filter((royalty) => royalty.kind === "CREATOR").reduce((total, royalty) => total + royalty.amount, 0) } };
}
export async function getDashboard() { return dashboardFromState(await read()); }

export async function registerAsset(input: Omit<IPAsset, "id" | "registrationId" | "registeredAt" | "blockIndex" | "registrationTransactionId" | "status">) {
  const state = await read(); const id = randomUUID(); const asset: IPAsset = { ...input, id, registrationId: `IP-${new Date().getFullYear()}-${String(state.assets.length + 1).padStart(6, "0")}`, registeredAt: now(), blockIndex: 0, registrationTransactionId: "", status: "REGISTERED" };
  const creator = publicUser(state, input.creatorId)?.name ?? "Unknown creator";
  const tx = makeTransaction("IP_REGISTERED", input.creatorId, id, { registrationId: asset.registrationId, title: asset.title, fileHash: asset.fileHash, creator });
  const block = addBlock(state, [tx]); asset.blockIndex = block.index; asset.registrationTransactionId = tx.id; state.assets.unshift(asset); addEvent(state, tx, `${asset.title} registered by ${creator}`); await save(state); return { asset, block, transaction: tx };
}

export async function verifyHash(fileHash: string, actorId = "user-jagdev") {
  const state = await read();
  const asset = state.assets.find((candidate) => candidate.fileHash === fileHash);
  const dummyTxId = `TX-${randomUUID().slice(0, 8).toUpperCase()}`;
  state.auditEvents.unshift({
    id: randomUUID(),
    type: "IP_VERIFIED",
    assetId: asset?.id,
    timestamp: now(),
    detail: asset ? `${asset.title} hash matched a registered file (registry lookup)` : "An uploaded file did not match the registry",
    transactionId: dummyTxId,
  });
  await save(state);
  return { asset, matched: Boolean(asset) };
}

export async function recordIntegrityMismatch(assetId: string, expectedHash: string, detectedHash: string, actorId = "user-jagdev") {
  const state = await read();
  const asset = state.assets.find((candidate) => candidate.id === assetId);
  const tx = makeTransaction("IP_VERIFIED", actorId, assetId, {
    registrationId: asset?.registrationId,
    title: asset?.title,
    expectedHash,
    detectedHash,
    status: "MISMATCH",
  });
  const block = addBlock(state, [tx]);
  addEvent(state, tx, `FILE INTEGRITY MISMATCH DETECTED for ${asset?.title ?? assetId}: expected ${expectedHash.slice(0, 8)}, observed ${detectedHash.slice(0, 8)}`);
  await save(state);
  return { block, transaction: tx };
}

export async function recordIntegrityCheckSuccess(assetId: string, actorId = "user-jagdev") {
  const state = await read();
  const asset = state.assets.find((candidate) => candidate.id === assetId);
  if (!asset) return;
  const dummyTxId = `TX-${randomUUID().slice(0, 8).toUpperCase()}`;
  state.auditEvents.unshift({
    id: randomUUID(),
    type: "IP_VERIFIED",
    assetId: asset.id,
    timestamp: now(),
    detail: `Verified file integrity for ${asset.title} (fingerprint matched registered hash)`,
    transactionId: dummyTxId,
  });
  await save(state);
}

function createLicenseInternal(state: LedgerState, actorId: string, input: Omit<License, "id" | "status" | "createdAt" | "transactionId">) {
  const asset = state.assets.find((item) => item.id === input.assetId); if (!asset) throw new Error("Asset not found");
  const tx = makeTransaction("LICENSE_CREATED", actorId, asset.id, { licenseeId: input.licenseeId, type: input.type, price: input.price, territory: input.territory }); const block = addBlock(state, [tx]);
  const license: License = { ...input, id: randomUUID(), status: "ACTIVE", createdAt: now(), transactionId: tx.id }; state.licenses.unshift(license); addEvent(state, tx, `${input.type} license created for ${asset.title}`); return license;
}
export async function createLicense(actorId: string, input: Omit<License, "id" | "status" | "createdAt" | "transactionId">) { const state = await read(); const license = createLicenseInternal(state, actorId, input); await save(state); return { license, state }; }

function purchaseInternal(state: LedgerState, buyerId: string, licenseId: string) {
  const license = state.licenses.find((item) => item.id === licenseId); if (!license) throw new Error("License not found"); if (license.status === "PURCHASED") throw new Error("License is already purchased");
  const buyer = publicUser(state, buyerId); const asset = state.assets.find((item) => item.id === license.assetId); if (!buyer || !asset) throw new Error("Buyer or asset not found"); if (buyer.walletBalance < license.price) throw new Error("Simulated wallet balance is insufficient");
  const purchaseTx = makeTransaction("LICENSE_PURCHASED", buyerId, asset.id, { licenseId, price: license.price, buyer: buyer.name }); const purchaseBlock = addBlock(state, [purchaseTx]); buyer.walletBalance -= license.price; license.status = "PURCHASED"; license.purchasedAt = now(); addEvent(state, purchaseTx, `${buyer.name} purchased a ${license.type} license for ${asset.title}`);
  const creatorShare = Math.round(license.price * (1 - 0.1 - (license.royaltyPercent / 100))); const collaboratorShare = Math.round(license.price * (license.royaltyPercent / 100)); const platformShare = license.price - creatorShare - collaboratorShare;
  const royaltyTx = makeTransaction("ROYALTY_DISTRIBUTED", asset.creatorId, asset.id, { licenseId, total: license.price, creatorShare, collaboratorShare, platformShare }); const royaltyBlock = addBlock(state, [royaltyTx]);
  const payouts: [string, number, Royalty["kind"]][] = [[asset.creatorId, creatorShare, "CREATOR"], [userId(state, "SoundWave Studios"), collaboratorShare, "COLLABORATOR"], ["platform", platformShare, "PLATFORM"]];
  payouts.forEach(([recipientId, amount, kind]) => { state.royalties.unshift({ id: randomUUID(), assetId: asset.id, licenseId, recipientId, amount, kind, createdAt: now(), transactionId: royaltyTx.id }); const recipient = publicUser(state, recipientId); if (recipient) { recipient.walletBalance += amount; recipient.royaltyEarnings += amount; } }); addEvent(state, royaltyTx, `₹${license.price.toLocaleString("en-IN")} distributed for ${asset.title}`);
  return { license, purchaseTx, purchaseBlock, royaltyTx, royaltyBlock, payout: { creatorShare, collaboratorShare, platformShare } };
}
export async function purchaseLicense(buyerId: string, licenseId: string) { const state = await read(); const result = purchaseInternal(state, buyerId, licenseId); await save(state); return result; }

export async function transferOwnership(actorId: string, input: { assetId: string; newOwnerId: string; price: number; reason: string }) { const state = await read(); const asset = state.assets.find((item) => item.id === input.assetId); if (!asset) throw new Error("Asset not found"); if (asset.currentOwnerId !== actorId) throw new Error("Only the current owner can transfer this asset"); const tx = makeTransaction("OWNERSHIP_TRANSFERRED", actorId, asset.id, { previousOwnerId: actorId, newOwnerId: input.newOwnerId, price: input.price, reason: input.reason }); const block = addBlock(state, [tx]); const transfer: OwnershipTransfer = { id: randomUUID(), assetId: asset.id, previousOwnerId: actorId, newOwnerId: input.newOwnerId, price: input.price, reason: input.reason, timestamp: tx.timestamp, transactionId: tx.id, blockIndex: block.index }; asset.currentOwnerId = input.newOwnerId; state.ownershipTransfers.unshift(transfer); addEvent(state, tx, `${asset.title} ownership transferred`); await save(state); return { transfer, block, transaction: tx }; }

export async function tamperLedger(input: { blockIndex?: number; mode?: "hash" | "previousHash" | "transaction" } = {}) {
  const state = await read();
  const target = state.blocks.find((block) => block.index === (input.blockIndex ?? state.blocks.find((block) => block.index > 0)?.index));
  if (!target || target.index === 0) throw new Error("No non-genesis block is available for the controlled integrity test.");
  if (input.mode === "previousHash") target.previousHash = `tampered-${target.previousHash}`;
  else if (input.mode === "transaction") target.transactions[0].payload.demoTamperedValue = "This value was changed without recalculating its transaction hash.";
  else target.hash = `tampered-${target.hash}`;
  await save(state);
  return validateChain(state.blocks);
}

/** Restores historical blocks only from an independently validated canonical snapshot. */
export async function restoreCanonicalBlocks(blocks: LedgerBlock[]) {
  const validation = validateChain(blocks);
  if (!validation.valid) throw new Error("Canonical snapshot is invalid and cannot be used for recovery.");
  const state = await read();
  state.blocks = JSON.parse(JSON.stringify(blocks)) as LedgerBlock[];
  await save(state);
  return { validation: validateChain(state.blocks), blockCount: state.blocks.length };
}

/** Restores a complete, previously validated ledger snapshot without rebuilding historical blocks. */
export async function restoreLedgerSnapshot(snapshot: LedgerState, raw?: string) {
  const validation = validateChain(snapshot.blocks);
  if (!validation.valid) throw new Error("Ledger snapshot is invalid and cannot be used for recovery.");
  const restored = JSON.parse(JSON.stringify(snapshot)) as LedgerState;
  if (raw !== undefined) {
    let parsed: LedgerState;
    try { parsed = JSON.parse(raw) as LedgerState; }
    catch { throw new Error("Ledger snapshot bytes are not valid JSON."); }
    if (JSON.stringify(parsed) !== JSON.stringify(restored)) throw new Error("Ledger snapshot bytes do not match the immutable ledger snapshot.");
    await saveRaw(raw);
  } else {
    await save(restored);
  }
  return { validation: validateChain(restored.blocks), blockCount: restored.blocks.length };
}
export function userById(state: LedgerState, id: string) { return publicUser(state, id); }
