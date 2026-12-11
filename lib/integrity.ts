import "server-only";
import { randomUUID } from "crypto";
import { getLedger, IPAsset, recordIntegrityMismatch, recordIntegrityCheckSuccess } from "./ledger";
import { readStoredFile, removeStoredFile, writeStoredFile } from "./storage";
import { recordSecurityEvent, resolveSecurityEvents } from "./security";

export type AssetReference = {
  assetId?: unknown;
  registrationId?: unknown;
};

export type FileCheck = {
  status: "MATCH" | "MISMATCH" | "MISSING";
  fileHash: string | null;
  fileSize: number | null;
};

export type IntegrityReport = {
  asset: {
    id: string;
    registrationId: string;
    title: string;
    filename: string;
    storageKey: string;
  };
  expectedHash: string;
  primary: FileCheck;
  backup: FileCheck;
  status:
    | "VERIFIED"
    | "VERIFIED_BACKUP_MISSING"
    | "VERIFIED_BACKUP_DIVERGED"
    | "PRIMARY_MISSING_RECOVERABLE"
    | "PRIMARY_DIVERGED_RECOVERABLE"
    | "PRIMARY_MISSING_UNRECOVERABLE"
    | "PRIMARY_DIVERGED_UNRECOVERABLE";
  healthy: boolean;
  canRestore: boolean;
  checkedAt: string;
};

export class IntegrityInputError extends Error {}
export class IntegrityAssetNotFoundError extends Error {}

function normalizedReference(input: AssetReference) {
  const assetId = typeof input.assetId === "string" ? input.assetId.trim() : "";
  const registrationId = typeof input.registrationId === "string" ? input.registrationId.trim() : "";
  if (!assetId && !registrationId) throw new IntegrityInputError("Provide an assetId or registrationId.");
  return { assetId, registrationId };
}

async function resolveAsset(input: AssetReference): Promise<IPAsset> {
  const reference = normalizedReference(input);
  const state = await getLedger();
  const asset = state.assets.find((candidate) =>
    (reference.assetId ? candidate.id === reference.assetId : true) &&
    (reference.registrationId ? candidate.registrationId === reference.registrationId : true),
  );
  if (!asset) throw new IntegrityAssetNotFoundError("Registered asset not found.");
  return asset;
}

function fileCheck(file: Awaited<ReturnType<typeof readStoredFile>>, expectedHash: string): FileCheck {
  if (!file.exists) return { status: "MISSING", fileHash: null, fileSize: null };
  return {
    status: file.fileHash === expectedHash ? "MATCH" : "MISMATCH",
    fileHash: file.fileHash ?? null,
    fileSize: file.fileSize ?? null,
  };
}

function reportStatus(primary: FileCheck, backup: FileCheck): IntegrityReport["status"] {
  if (primary.status === "MATCH") {
    if (backup.status === "MATCH") return "VERIFIED";
    return backup.status === "MISSING" ? "VERIFIED_BACKUP_MISSING" : "VERIFIED_BACKUP_DIVERGED";
  }
  if (primary.status === "MISSING") return backup.status === "MATCH" ? "PRIMARY_MISSING_RECOVERABLE" : "PRIMARY_MISSING_UNRECOVERABLE";
  return backup.status === "MATCH" ? "PRIMARY_DIVERGED_RECOVERABLE" : "PRIMARY_DIVERGED_UNRECOVERABLE";
}

async function verifyAsset(asset: IPAsset): Promise<IntegrityReport> {
  const [primaryFile, backupFile] = await Promise.all([
    readStoredFile("primary", asset.storageKey),
    readStoredFile("backup", asset.storageKey),
  ]);
  const primary = fileCheck(primaryFile, asset.fileHash);
  const backup = fileCheck(backupFile, asset.fileHash);
  const status = reportStatus(primary, backup);
  return {
    asset: {
      id: asset.id,
      registrationId: asset.registrationId,
      title: asset.title,
      filename: asset.filename,
      storageKey: asset.storageKey,
    },
    expectedHash: asset.fileHash,
    primary,
    backup,
    status,
    healthy: primary.status === "MATCH",
    canRestore: primary.status !== "MATCH" && backup.status === "MATCH",
    checkedAt: new Date().toISOString(),
  };
}

/** Hash the actual primary and backup bytes against the immutable registered hash. */
export async function verifyStoredAsset(input: AssetReference) {
  const report = await verifyAsset(await resolveAsset(input));
  if (!report.healthy) {
    await recordSecurityEvent({
      type: "FILE_INTEGRITY_FAILED",
      ipAssetId: report.asset.id,
      expectedHash: report.expectedHash,
      detectedHash: report.primary.fileHash ?? "FILE_NOT_FOUND",
      description: report.primary.status === "MISSING"
        ? `FILE NOT FOUND: ${report.asset.title} is missing from primary storage.`
        : `FILE INTEGRITY FAILED: ${report.asset.title} no longer matches its registered blockchain fingerprint.`,
    });
    await recordIntegrityMismatch(report.asset.id, report.expectedHash, report.primary.fileHash ?? "FILE_NOT_FOUND");
  } else {
    await recordIntegrityCheckSuccess(report.asset.id);
  }
  return report;
}

export type RestoreResult = {
  restored: boolean;
  message: string;
  verification: IntegrityReport;
};

/**
 * Restore only from a backup that independently hashes to the registered
 * canonical digest. A missing or altered backup is never copied to primary.
 */
export async function restoreStoredAsset(input: AssetReference): Promise<RestoreResult> {
  const asset = await resolveAsset(input);
  const before = await verifyAsset(asset);

  if (before.primary.status === "MATCH") {
    return { restored: false, message: "The primary file already matches its registered hash.", verification: before };
  }
  if (before.backup.status === "MISSING") {
    return { restored: false, message: "No backup file is available for this asset.", verification: before };
  }
  if (before.backup.status !== "MATCH") {
    return { restored: false, message: "Backup hash does not match the registered hash; restoration was blocked.", verification: before };
  }

  const backup = await readStoredFile("backup", asset.storageKey);
  // Recheck after reading so the exact bytes we write are verified too.
  if (!backup.exists || !backup.bytes || backup.fileHash !== asset.fileHash) {
    const verification = await verifyAsset(asset);
    return { restored: false, message: "Backup verification changed during restoration; no file was written.", verification };
  }

  await writeStoredFile("primary", asset.storageKey, backup.bytes);
  const verification = await verifyAsset(asset);
  if (verification.primary.status === "MATCH") {
    await resolveSecurityEvents({ type: "FILE_INTEGRITY_FAILED", ipAssetId: asset.id }, "Primary file restored from a backup verified against the registered canonical hash.");
    await recordSecurityEvent({ type: "FILE_RESTORED", ipAssetId: asset.id, expectedHash: asset.fileHash, detectedHash: asset.fileHash, description: `Verified file copy restored for ${asset.title}.`, status: "RECOVERED", resolution: "Backup hash matched the registered canonical hash." });
  }
  return {
    restored: verification.primary.status === "MATCH",
    message: verification.primary.status === "MATCH" ? "Primary file restored from a verified backup." : "Primary file could not be verified after restoration.",
    verification,
  };
}

export type IntegrityTestAction = "tamper" | "delete";

/** Development-only helper used by the guarded test API to create real divergence. */
export async function createPrimaryFileDivergence(input: AssetReference & { action?: unknown }) {
  const action = input.action;
  if (action !== "tamper" && action !== "delete") throw new IntegrityInputError("Action must be 'tamper' or 'delete'.");
  const asset = await resolveAsset(input);

  if (action === "delete") {
    const deleted = await removeStoredFile("primary", asset.storageKey);
    return { action, changed: deleted, verification: await verifyAsset(asset) };
  }

  const primary = await readStoredFile("primary", asset.storageKey);
  if (!primary.exists || !primary.bytes) throw new IntegrityInputError("Primary file is missing; use restore before tampering it.");
  const marker = Buffer.from(`\nProofMark integrity test divergence ${randomUUID()}`, "utf8");
  await writeStoredFile("primary", asset.storageKey, Buffer.concat([primary.bytes, marker]));
  return { action, changed: true, verification: await verifyAsset(asset) };
}

/** The mutation endpoint is intentionally unavailable in production by default. */
export function integrityTestEndpointEnabled() {
  return process.env.NODE_ENV !== "production" || process.env.PROOFMARK_ENABLE_INTEGRITY_TESTS === "true";
}
