import { prisma } from "./prisma";
import {
  LedgerBlock,
  LedgerTransaction,
  TransactionType,
  hashTransaction,
  merkleRoot,
  mineBlock,
  validateChain,
  signTransaction,
  sha256,
  stable,
} from "./blockchain";
import { randomUUID, createHash } from "crypto";

const now = () => new Date();

export type User = {
  id: string;
  name: string;
  email: string;
  role: string;
  walletBalance: number;
  royaltyEarnings: number;
};

export type IPAsset = {
  id: string;
  registrationId: string;
  title: string;
  description: string;
  ipType: string;
  category: string;
  creatorId: string;
  currentOwnerId: string;
  filename: string;
  mimeType: string;
  fileSize: number;
  fileHash: string;
  storageKey: string;
  creationDate: string;
  country: string;
  keywords: string[];
  licenseType: string;
  royaltyPercent: number;
  registeredAt: string;
  blockIndex: number;
  registrationTransactionId: string;
  status: "REGISTERED";
};

export type License = {
  id: string;
  assetId: string;
  licenseeId: string;
  type: string;
  startDate: string;
  endDate: string;
  usageRights: string;
  price: number;
  royaltyPercent: number;
  territory: string;
  commercial: boolean;
  status: "ACTIVE" | "PURCHASED";
  createdAt: string;
  purchasedAt?: string;
  transactionId: string;
};

export type Royalty = {
  id: string;
  assetId: string;
  licenseId: string;
  recipientId: string;
  amount: number;
  kind: "CREATOR" | "COLLABORATOR" | "PLATFORM";
  createdAt: string;
  transactionId: string;
};

export type OwnershipTransfer = {
  id: string;
  assetId: string;
  previousOwnerId: string;
  newOwnerId: string;
  price: number;
  reason: string;
  timestamp: string;
  transactionId: string;
  blockIndex: number;
};

export type AuditEvent = {
  id: string;
  type: TransactionType;
  assetId?: string;
  timestamp: string;
  detail: string;
  transactionId: string;
};

export type LedgerState = {
  version: 1;
  difficulty: number;
  users: User[];
  assets: IPAsset[];
  blocks: LedgerBlock[];
  licenses: License[];
  royalties: Royalty[];
  ownershipTransfers: OwnershipTransfer[];
  auditEvents: AuditEvent[];
  mempool?: LedgerTransaction[];
};

function toUser(u: any): User {
  return {
    id: u.id,
    name: u.displayName,
    email: u.email,
    role: u.role,
    walletBalance: u.walletBalance,
    royaltyEarnings: u.royaltyEarnings,
  };
}

function toAsset(a: any): IPAsset {
  return {
    id: a.id,
    registrationId: a.registrationId,
    title: a.title,
    description: a.description,
    ipType: a.ipType,
    category: a.category,
    creatorId: a.creatorId,
    currentOwnerId: a.currentOwnerId,
    filename: a.filename,
    mimeType: a.mimeType,
    fileSize: a.fileSize,
    fileHash: a.fileHash,
    storageKey: a.storageKey,
    creationDate: a.creationDate.toISOString(),
    country: a.country,
    keywords: a.keywords.split(",").filter(Boolean),
    licenseType: a.licenseType,
    royaltyPercent: a.royaltyPercent,
    registeredAt: a.registeredAt.toISOString(),
    blockIndex: a.blockIndex,
    registrationTransactionId: a.registrationTransactionId,
    status: "REGISTERED" as const,
  };
}

function toLicense(l: any): License {
  return {
    id: l.id,
    assetId: l.assetId,
    licenseeId: l.licenseeId,
    type: l.type,
    startDate: l.startDate.toISOString(),
    endDate: l.endDate.toISOString(),
    usageRights: l.usageRights,
    price: l.price,
    royaltyPercent: l.royaltyPercent,
    territory: l.territory,
    commercial: l.commercial,
    status: l.status as "ACTIVE" | "PURCHASED",
    createdAt: l.createdAt.toISOString(),
    purchasedAt: l.purchasedAt?.toISOString(),
    transactionId: l.transactionId,
  };
}

function toRoyalty(r: any): Royalty {
  return {
    id: r.id,
    assetId: r.assetId,
    licenseId: r.licenseId,
    recipientId: r.recipientId,
    amount: r.amount,
    kind: r.kind as "CREATOR" | "COLLABORATOR" | "PLATFORM",
    createdAt: r.createdAt.toISOString(),
    transactionId: r.transactionId,
  };
}

function toTransfer(t: any): OwnershipTransfer {
  return {
    id: t.id,
    assetId: t.assetId,
    previousOwnerId: t.previousOwnerId,
    newOwnerId: t.newOwnerId,
    price: t.price,
    reason: t.reason,
    timestamp: t.timestamp.toISOString(),
    transactionId: t.transactionId,
    blockIndex: t.blockIndex,
  };
}

function toAuditEvent(e: any): AuditEvent {
  return {
    id: e.id,
    type: e.type as TransactionType,
    assetId: e.assetId,
    timestamp: e.timestamp.toISOString(),
    detail: e.detail,
    transactionId: e.transactionId,
  };
}

function toBlock(b: any): LedgerBlock {
  return {
    id: b.id,
    index: b.index,
    timestamp: b.timestamp.toISOString(),
    previousHash: b.previousHash,
    hash: b.hash,
    nonce: b.nonce,
    merkleRoot: b.merkleRoot,
    miningTimeMs: b.miningTimeMs,
    transactions: b.transactions.map((tx: any) => ({
      id: tx.id,
      type: tx.type as TransactionType,
      timestamp: tx.timestamp.toISOString(),
      actorId: tx.actorId,
      assetId: tx.assetId,
      payload: JSON.parse(tx.payload),
      transactionHash: tx.transactionHash,
      publicKey: tx.publicKey,
      signature: tx.signature,
    })),
  };
}

async function getDifficulty(): Promise<number> {
  let state = await prisma.blockchainState.findUnique({ where: { id: 1 } });
  if (!state) {
    state = await prisma.blockchainState.create({ data: { id: 1, difficulty: 3 } });
  }
  return state.difficulty;
}

async function setDifficulty(difficulty: number) {
  await prisma.blockchainState.upsert({
    where: { id: 1 },
    update: { difficulty },
    create: { id: 1, difficulty },
  });
}

export async function getLedger(): Promise<LedgerState> {
  const [users, assets, blocks, licenses, royalties, transfers, auditEvents, difficulty] = await Promise.all([
    prisma.user.findMany(),
    prisma.iPAsset.findMany({ orderBy: { registeredAt: "desc" } }),
    prisma.block.findMany({ orderBy: { index: "asc" }, include: { transactions: { orderBy: { timestamp: "asc" } } } }),
    prisma.license.findMany({ orderBy: { createdAt: "desc" } }),
    prisma.royalty.findMany({ orderBy: { createdAt: "desc" } }),
    prisma.ownershipTransfer.findMany({ orderBy: { timestamp: "desc" } }),
    prisma.auditEvent.findMany({ orderBy: { timestamp: "desc" } }),
    getDifficulty(),
  ]);

  return {
    version: 1,
    difficulty,
    users: users.map(toUser),
    assets: assets.map(toAsset),
    blocks: blocks.map(toBlock),
    licenses: licenses.map(toLicense),
    royalties: royalties.map(toRoyalty),
    ownershipTransfers: transfers.map(toTransfer),
    auditEvents: auditEvents.map(toAuditEvent),
  };
}

function makeTransaction(type: TransactionType, actorId: string, assetId: string | undefined, payload: Record<string, unknown>): LedgerTransaction {
  const unsigned = { id: `TX-${randomUUID().slice(0, 8).toUpperCase()}`, type, timestamp: new Date().toISOString(), actorId, ...(assetId ? { assetId } : {}), payload };
  return signTransaction(unsigned);
}

function addBlock(state: LedgerState, transactions: LedgerTransaction[]): LedgerBlock {
  const latest = state.blocks[state.blocks.length - 1];
  const raw = { id: randomUUID(), index: latest.index + 1, timestamp: new Date().toISOString(), previousHash: latest.hash, transactions, merkleRoot: merkleRoot(transactions) };
  return mineBlock(raw, state.difficulty);
}

function addEvent(state: LedgerState, tx: LedgerTransaction, detail: string) {
  state.auditEvents.unshift({ id: randomUUID(), type: tx.type, assetId: tx.assetId, timestamp: tx.timestamp, detail, transactionId: tx.id });
}

async function seedLedger(): Promise<LedgerState> {
  // Check if already seeded
  const existingUsers = await prisma.user.count();
  if (existingUsers > 0) {
    return getLedger();
  }

  const difficulty = 3;
  await setDifficulty(difficulty);

  // Create demo users
  const users = await Promise.all([
    prisma.user.create({
      data: { id: "user-jagdev", email: "jagdev@proofmark.demo", passwordHash: "demo", displayName: "Jagdev Singh", role: "Creator", walletBalance: 75000, royaltyEarnings: 0 },
    }),
    prisma.user.create({
      data: { id: "user-rahul", email: "rahul@proofmark.demo", passwordHash: "demo", displayName: "Rahul Sharma", role: "Buyer", walletBalance: 50000, royaltyEarnings: 0 },
    }),
    prisma.user.create({
      data: { id: "user-apex", email: "licensing@apex.demo", passwordHash: "demo", displayName: "Apex Media Pvt Ltd", role: "Licensee", walletBalance: 120000, royaltyEarnings: 0 },
    }),
    prisma.user.create({
      data: { id: "user-soundwave", email: "studio@soundwave.demo", passwordHash: "demo", displayName: "SoundWave Studios", role: "Collaborator", walletBalance: 80000, royaltyEarnings: 0 },
    }),
  ]);

  const userMap = new Map(users.map(u => [u.displayName, u.id]));
  const jagdevId = userMap.get("Jagdev Singh")!;

  // Create genesis block
  const genesisRaw = { id: "genesis", index: 0, timestamp: "2026-08-12T00:00:00.000Z", previousHash: "0", transactions: [] as LedgerTransaction[], merkleRoot: merkleRoot([]) };
  const genesisBlock = mineBlock(genesisRaw, difficulty);

  await prisma.block.create({
    data: {
      id: genesisBlock.id,
      index: genesisBlock.index,
      timestamp: new Date(genesisBlock.timestamp),
      previousHash: genesisBlock.previousHash,
      hash: genesisBlock.hash,
      nonce: genesisBlock.nonce,
      merkleRoot: genesisBlock.merkleRoot,
      miningTimeMs: genesisBlock.miningTimeMs,
    },
  });

  const sampleAssets = [
    ["Jammu Nights", "Music", "Original Music Track"],
    ["Monsoon Street", "Photography", "Photography"],
    ["Research Paper", "Research", "Research"],
    ["Digital Artwork", "Artwork", "Artwork"],
    ["ProofMark Source", "Software", "Software"],
    ["Market Outlook", "Document", "Business"],
  ];

  const createdAssets: any[] = [];
  const createdBlocks: any[] = [];

  for (let index = 0; index < sampleAssets.length; index++) {
    const [title, ipType, category] = sampleAssets[index];
    const assetId = `asset-demo-${index + 1}`;
    const registrationId = `IP-2026-${String(index + 1).padStart(6, "0")}`;
    const fileHash = createHash("sha256").update(`ProofMark demo IP record:${registrationId}:${title}`).digest("hex");
    const storageKey = `fingerprint/${fileHash}`;

    const asset = await prisma.iPAsset.create({
      data: {
        id: assetId,
        registrationId,
        title,
        description: `Demo ${ipType.toLowerCase()} registered in the ProofMark simulated ledger.`,
        ipType,
        category,
        creationDate: new Date("2026-08-01"),
        country: "India",
        keywords: `${ipType.toLowerCase()},demo,proofmark`,
        licenseType: index === 0 ? "Commercial" : "Non-exclusive",
        royaltyPercent: index === 0 ? 10 : 8,
        status: "REGISTERED",
        registeredAt: new Date(),
        creatorId: jagdevId,
        currentOwnerId: jagdevId,
        registrationTransactionId: "",
        blockIndex: 0,
        fileHash,
        storageKey,
        filename: "Content not stored",
        mimeType: "application/octet-stream",
        fileSize: 0,
      },
    });

    const tx = makeTransaction("IP_REGISTERED", jagdevId, asset.id, { registrationId: asset.registrationId, title: asset.title, fileHash: asset.fileHash, creator: "Jagdev Singh" });
    const block = addBlock({ blocks: [genesisBlock], difficulty } as LedgerState, [tx]);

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
          create: block.transactions.map((t) => ({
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

    await prisma.iPAsset.update({
      where: { id: asset.id },
      data: { blockIndex: block.index, registrationTransactionId: tx.id },
    });

    await prisma.auditEvent.create({
      data: { id: randomUUID(), type: tx.type, assetId: asset.id, timestamp: new Date(tx.timestamp), detail: `${asset.title} registered by Jagdev Singh`, transactionId: tx.id },
    });

    createdAssets.push({ ...asset, blockIndex: block.index, registrationTransactionId: tx.id });
    createdBlocks.push(block);
  }

  // Create sample license
  const musicAsset = createdAssets[0];
  const rahulId = userMap.get("Rahul Sharma")!;
  const apexId = userMap.get("Apex Media Pvt Ltd")!;

  const licenseTx = makeTransaction("LICENSE_CREATED", jagdevId, musicAsset.id, { licenseeId: rahulId, type: "Commercial", price: 5000, territory: "India" });
  const licenseBlock = addBlock({ blocks: [genesisBlock, ...createdBlocks], difficulty } as LedgerState, [licenseTx]);

  await prisma.block.create({
    data: {
      id: licenseBlock.id,
      index: licenseBlock.index,
      timestamp: new Date(licenseBlock.timestamp),
      previousHash: licenseBlock.previousHash,
      hash: licenseBlock.hash,
      nonce: licenseBlock.nonce,
      merkleRoot: licenseBlock.merkleRoot,
      miningTimeMs: licenseBlock.miningTimeMs,
      transactions: {
        create: licenseBlock.transactions.map((t) => ({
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

  const license = await prisma.license.create({
    data: {
      id: randomUUID(),
      assetId: musicAsset.id,
      licenseeId: rahulId,
      type: "Commercial",
      startDate: new Date("2026-08-12"),
      endDate: new Date("2027-08-12"),
      usageRights: "Digital distribution, streaming and promotion",
      price: 5000,
      royaltyPercent: 10,
      territory: "India",
      commercial: true,
      status: "ACTIVE",
      createdAt: new Date(),
      transactionId: licenseTx.id,
    },
  });

  // Purchase license
  await purchaseLicenseInternal(rahulId, license.id);

  return getLedger();
}

async function purchaseLicenseInternal(buyerId: string, licenseId: string) {
  const license = await prisma.license.findUnique({ where: { id: licenseId }, include: { asset: true } });
  if (!license) throw new Error("License not found");
  if (license.status === "PURCHASED") throw new Error("License is already purchased");

  const buyer = await prisma.user.findUnique({ where: { id: buyerId } });
  const asset = license.asset;
  if (!buyer || !asset) throw new Error("Buyer or asset not found");
  if (buyer.walletBalance < license.price) throw new Error("Insufficient wallet balance");

  const purchaseTx = makeTransaction("LICENSE_PURCHASED", buyerId, asset.id, { licenseId, price: license.price, buyer: buyer.displayName });
  const purchaseBlock = addBlock(await getLedger(), [purchaseTx]);

  await prisma.block.create({
    data: {
      id: purchaseBlock.id,
      index: purchaseBlock.index,
      timestamp: new Date(purchaseBlock.timestamp),
      previousHash: purchaseBlock.previousHash,
      hash: purchaseBlock.hash,
      nonce: purchaseBlock.nonce,
      merkleRoot: purchaseBlock.merkleRoot,
      miningTimeMs: purchaseBlock.miningTimeMs,
      transactions: {
        create: purchaseBlock.transactions.map((t) => ({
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

  await prisma.user.update({ where: { id: buyerId }, data: { walletBalance: { decrement: license.price } } });
  await prisma.license.update({ where: { id: licenseId }, data: { status: "PURCHASED", purchasedAt: new Date() } });

  await prisma.auditEvent.create({
    data: { id: randomUUID(), type: purchaseTx.type, assetId: asset.id, timestamp: new Date(purchaseTx.timestamp), detail: `${buyer.displayName} purchased a ${license.type} license for ${asset.title}`, transactionId: purchaseTx.id },
  });

  // Royalty distribution
  const creatorShare = Math.round(license.price * (1 - 0.1 - (license.royaltyPercent / 100)));
  const collaboratorShare = Math.round(license.price * (license.royaltyPercent / 100));
  const platformShare = license.price - creatorShare - collaboratorShare;

  const royaltyTx = makeTransaction("ROYALTY_DISTRIBUTED", asset.creatorId, asset.id, { licenseId, total: license.price, creatorShare, collaboratorShare, platformShare });
  const royaltyBlock = addBlock(await getLedger(), [royaltyTx]);

  await prisma.block.create({
    data: {
      id: royaltyBlock.id,
      index: royaltyBlock.index,
      timestamp: new Date(royaltyBlock.timestamp),
      previousHash: royaltyBlock.previousHash,
      hash: royaltyBlock.hash,
      nonce: royaltyBlock.nonce,
      merkleRoot: royaltyBlock.merkleRoot,
      miningTimeMs: royaltyBlock.miningTimeMs,
      transactions: {
        create: royaltyBlock.transactions.map((t) => ({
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

  const soundwaveId = userMap.get("SoundWave Studios")!;

  const payouts = [
    { recipientId: asset.creatorId, amount: creatorShare, kind: "CREATOR" as const },
    { recipientId: soundwaveId, amount: collaboratorShare, kind: "COLLABORATOR" as const },
    { recipientId: "platform", amount: platformShare, kind: "PLATFORM" as const },
  ];

  for (const payout of payouts) {
    const royalty = await prisma.royalty.create({
      data: { id: randomUUID(), assetId: asset.id, licenseId, recipientId: payout.recipientId === "platform" ? null : payout.recipientId, amount: payout.amount, kind: payout.kind, createdAt: new Date(), transactionId: royaltyTx.id },
    });

    if (payout.recipientId !== "platform") {
      await prisma.user.update({
        where: { id: payout.recipientId },
        data: { walletBalance: { increment: payout.amount }, royaltyEarnings: { increment: payout.amount } },
      });
    }
  }

  await prisma.auditEvent.create({
    data: { id: randomUUID(), type: royaltyTx.type, assetId: asset.id, timestamp: new Date(royaltyTx.timestamp), detail: `₹${license.price.toLocaleString("en-IN")} distributed for ${asset.title}`, transactionId: royaltyTx.id },
  });
}

export async function registerAsset(input: Omit<IPAsset, "id" | "registrationId" | "registeredAt" | "blockIndex" | "registrationTransactionId" | "status">) {
  await seedLedger();
  const state = await getLedger();
  const assetId = randomUUID();
  const registrationId = `IP-${new Date().getFullYear()}-${String(state.assets.length + 1).padStart(6, "0")}`;
  const asset: IPAsset = { ...input, id: assetId, registrationId, registeredAt: new Date().toISOString(), blockIndex: 0, registrationTransactionId: "", status: "REGISTERED" };

  const creator = state.users.find((u) => u.id === input.creatorId)?.name ?? "Unknown creator";
  const tx = makeTransaction("IP_REGISTERED", input.creatorId, assetId, { registrationId: asset.registrationId, title: asset.title, fileHash: asset.fileHash, creator });
  const block = addBlock(state, [tx]);
  asset.blockIndex = block.index;
  asset.registrationTransactionId = tx.id;

  // Keep the registry row, block, transaction, and audit record in one commit.
  // A failed blockchain write must not leave a partially registered IP record.
  await prisma.$transaction(async (db) => {
    await db.iPAsset.create({
      data: {
        id: asset.id,
        registrationId: asset.registrationId,
        title: asset.title,
        description: asset.description,
        ipType: asset.ipType,
        category: asset.category,
        creationDate: new Date(asset.creationDate),
        country: asset.country,
        keywords: asset.keywords.join(","),
        licenseType: asset.licenseType,
        royaltyPercent: asset.royaltyPercent,
        status: asset.status,
        registeredAt: new Date(asset.registeredAt),
        creatorId: asset.creatorId,
        currentOwnerId: asset.currentOwnerId,
        registrationTransactionId: asset.registrationTransactionId,
        blockIndex: asset.blockIndex,
        fileHash: asset.fileHash,
        storageKey: asset.storageKey,
        filename: asset.filename,
        mimeType: asset.mimeType,
        fileSize: asset.fileSize,
      },
    });

    await db.block.create({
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
          create: block.transactions.map((t) => ({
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

    await db.auditEvent.create({
      data: { id: randomUUID(), type: tx.type, assetId: asset.id, timestamp: new Date(tx.timestamp), detail: `${asset.title} registered by ${creator}`, transactionId: tx.id },
    });
  });

  return { asset, block, transaction: tx };
}

export async function verifyHash(fileHash: string, actorId = "user-jagdev") {
  await seedLedger();
  const state = await getLedger();
  const asset = state.assets.find((candidate) => candidate.fileHash === fileHash);
  const dummyTxId = `TX-${randomUUID().slice(0, 8).toUpperCase()}`;
  const auditEvent: AuditEvent = {
    id: randomUUID(),
    type: "IP_VERIFIED",
    assetId: asset?.id,
    timestamp: new Date().toISOString(),
    detail: asset ? `${asset.title} fingerprint matched a registered IP record` : "A locally calculated fingerprint did not match the registry",
    transactionId: dummyTxId,
  };
  await prisma.auditEvent.create({ data: auditEvent });
  return { asset, matched: Boolean(asset) };
}

export async function recordIntegrityMismatch(assetId: string, expectedHash: string, detectedHash: string, actorId = "user-jagdev") {
  await seedLedger();
  const state = await getLedger();
  const asset = state.assets.find((candidate) => candidate.id === assetId);
  const tx = makeTransaction("IP_VERIFIED", actorId, assetId, {
    registrationId: asset?.registrationId,
    title: asset?.title,
    expectedHash,
    detectedHash,
    status: "MISMATCH",
  });
  const block = addBlock(state, [tx]);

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
        create: block.transactions.map((t) => ({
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

  await prisma.auditEvent.create({
    data: { id: randomUUID(), type: tx.type, assetId, timestamp: new Date(tx.timestamp), detail: `FILE INTEGRITY MISMATCH DETECTED for ${asset?.title ?? assetId}: expected ${expectedHash.slice(0, 8)}, observed ${detectedHash.slice(0, 8)}`, transactionId: tx.id },
  });

  return { block, transaction: tx };
}

export async function recordIntegrityCheckSuccess(assetId: string, actorId = "user-jagdev") {
  await seedLedger();
  const state = await getLedger();
  const asset = state.assets.find((candidate) => candidate.id === assetId);
  if (!asset) return;
  const dummyTxId = `TX-${randomUUID().slice(0, 8).toUpperCase()}`;
  const auditEvent: AuditEvent = {
    id: randomUUID(),
    type: "IP_VERIFIED",
    assetId: asset.id,
    timestamp: new Date().toISOString(),
    detail: `Verified file integrity for ${asset.title} (fingerprint matched registered hash)`,
    transactionId: dummyTxId,
  };
  await prisma.auditEvent.create({ data: auditEvent });
}

export async function createLicense(actorId: string, input: Omit<License, "id" | "status" | "createdAt" | "transactionId">) {
  await seedLedger();
  const state = await getLedger();
  const asset = state.assets.find((item) => item.id === input.assetId);
  if (!asset) throw new Error("Asset not found");
  const tx = makeTransaction("LICENSE_CREATED", actorId, asset.id, { licenseeId: input.licenseeId, type: input.type, price: input.price, territory: input.territory });
  const block = addBlock(state, [tx]);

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
        create: block.transactions.map((t) => ({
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

  const license = await prisma.license.create({
    data: {
      id: randomUUID(),
      assetId: input.assetId,
      licenseeId: input.licenseeId,
      type: input.type,
      startDate: new Date(input.startDate),
      endDate: new Date(input.endDate),
      usageRights: input.usageRights,
      price: input.price,
      royaltyPercent: input.royaltyPercent,
      territory: input.territory,
      commercial: input.commercial,
      status: "ACTIVE",
      createdAt: new Date(),
      transactionId: tx.id,
    },
  });

  await prisma.auditEvent.create({
    data: { id: randomUUID(), type: tx.type, assetId: asset.id, timestamp: new Date(tx.timestamp), detail: `${input.type} license created for ${asset.title}`, transactionId: tx.id },
  });

  return { license, state: await getLedger() };
}

export async function purchaseLicense(buyerId: string, licenseId: string) {
  await seedLedger();
  return purchaseLicenseInternal(buyerId, licenseId);
}

export async function transferOwnership(actorId: string, input: { assetId: string; newOwnerId: string; price: number; reason: string }) {
  await seedLedger();
  const state = await getLedger();
  const asset = state.assets.find((item) => item.id === input.assetId);
  if (!asset) throw new Error("Asset not found");
  if (asset.currentOwnerId !== actorId) throw new Error("Only the current owner can transfer this asset");
  const tx = makeTransaction("OWNERSHIP_TRANSFERRED", actorId, asset.id, { previousOwnerId: actorId, newOwnerId: input.newOwnerId, price: input.price, reason: input.reason });
  const block = addBlock(state, [tx]);
  const transfer: OwnershipTransfer = { id: randomUUID(), assetId: asset.id, previousOwnerId: actorId, newOwnerId: input.newOwnerId, price: input.price, reason: input.reason, timestamp: tx.timestamp, transactionId: tx.id, blockIndex: block.index };
  asset.currentOwnerId = input.newOwnerId;

  await prisma.iPAsset.update({ where: { id: asset.id }, data: { currentOwnerId: input.newOwnerId } });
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
        create: block.transactions.map((t) => ({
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

  await prisma.ownershipTransfer.create({
    data: { id: transfer.id, assetId: transfer.assetId, previousOwnerId: transfer.previousOwnerId, newOwnerId: transfer.newOwnerId, price: transfer.price, reason: transfer.reason, timestamp: new Date(transfer.timestamp), transactionId: transfer.transactionId, blockIndex: transfer.blockIndex },
  });

  await prisma.auditEvent.create({
    data: { id: randomUUID(), type: tx.type, assetId: asset.id, timestamp: new Date(tx.timestamp), detail: `${asset.title} ownership transferred`, transactionId: tx.id },
  });

  return { transfer, block, transaction: tx };
}

export async function tamperLedger(input: { blockIndex?: number; mode?: "hash" | "previousHash" | "transaction" } = {}) {
  await seedLedger();
  const state = await getLedger();
  const target = state.blocks.find((block) => block.index === (input.blockIndex ?? state.blocks.find((block) => block.index > 0)?.index));
  if (!target || target.index === 0) throw new Error("No non-genesis block is available for the controlled integrity test.");
  if (input.mode === "previousHash") target.previousHash = `tampered-${target.previousHash}`;
  else if (input.mode === "transaction") target.transactions[0].payload.demoTamperedValue = "This value was changed without recalculating its transaction hash.";
  else target.hash = `tampered-${target.hash}`;

  // Update in DB
  await prisma.block.update({
    where: { id: target.id },
    data: { hash: target.hash, previousHash: target.previousHash },
  });

  return validateChain(state.blocks);
}

export async function restoreCanonicalBlocks(blocks: LedgerBlock[]) {
  const validation = validateChain(blocks);
  if (!validation.valid) throw new Error("Canonical snapshot is invalid and cannot be used for recovery.");
  const state = await getLedger();
  state.blocks = JSON.parse(JSON.stringify(blocks)) as LedgerBlock[];

  // Replace all blocks in DB
  await prisma.block.deleteMany({ where: { index: { gt: 0 } } });
  for (const block of state.blocks.slice(1)) {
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
          create: block.transactions.map((t) => ({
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
  return { validation: validateChain(state.blocks), blockCount: state.blocks.length };
}

export async function resetLedger() {
  // Delete all data and reseed
  await prisma.auditEvent.deleteMany();
  await prisma.royalty.deleteMany();
  await prisma.license.deleteMany();
  await prisma.ownershipTransfer.deleteMany();
  await prisma.iPAsset.deleteMany();
  await prisma.transaction.deleteMany();
  await prisma.block.deleteMany();
  await prisma.user.deleteMany();
  await prisma.blockchainState.deleteMany();
  return seedLedger();
}

export async function getDashboard() {
  await seedLedger();
  const state = await getLedger();
  const validation = validateChain(state.blocks);
  return {
    state,
    validation,
    stats: {
      assets: state.assets.length,
      licenses: state.licenses.filter((license) => license.status === "PURCHASED").length,
      transactions: state.blocks.reduce((total, block) => total + block.transactions.length, 0),
      revenue: state.royalties.filter((royalty) => royalty.kind === "CREATOR").reduce((total, royalty) => total + royalty.amount, 0),
    },
  };
}

export function userById(state: LedgerState, id: string) {
  return state.users.find((u) => u.id === id);
}

// User map for internal use
const userMap = new Map([
  ["Jagdev Singh", "user-jagdev"],
  ["Rahul Sharma", "user-rahul"],
  ["Apex Media Pvt Ltd", "user-apex"],
  ["SoundWave Studios", "user-soundwave"],
]);
