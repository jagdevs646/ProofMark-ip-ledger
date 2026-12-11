import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import test, { after, before } from "node:test";

async function unusedPort() {
  const server = createServer();
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const storage = await mkdtemp(path.join(tmpdir(), "proofmark-integrity-"));
const port = await unusedPort();
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["./node_modules/next/dist/bin/next", "dev", "-p", String(port)], {
  cwd: process.cwd(),
  env: { ...process.env, PROOFMARK_STORAGE_DIR: storage, PROOFMARK_ENABLE_INTEGRITY_TESTS: "true" },
  stdio: "ignore",
});

async function waitForServer() {
  let lastError;
  for (let index = 0; index < 80; index += 1) {
    try { const response = await fetch(`${base}/api/dashboard`); if (response.ok) return; } catch (error) { lastError = error; }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw lastError ?? new Error("Next.js test server did not start.");
}

async function json(url, options = {}) {
  const response = await fetch(`${base}${url}`, options);
  const body = await response.json();
  assert.ok(response.ok, body.error ?? `${url} failed`);
  return body;
}

before(async () => { await waitForServer(); });
after(async () => { server.kill("SIGTERM"); await once(server, "exit").catch(() => undefined); await rm(storage, { recursive: true, force: true }); });

test("file and replica tampering are detected and recovered from independent trusted state", async () => {
  const form = new FormData();
  form.set("file", new Blob(["Original copyrighted test work\n"], { type: "text/plain" }), "integrity-test.txt");
  form.set("title", "Integrity E2E Work");
  form.set("ipType", "Document");
  form.set("category", "Test");
  form.set("creatorId", "user-jagdev");
  const registration = await json("/api/ip/register", { method: "POST", body: form });
  const assetId = registration.asset.id;

  const initialBlocks = (await json("/api/blockchain")).blocks.length;

  // Verify Work lookup must NOT create any new blockchain blocks.
  const matchingUpload = new FormData();
  matchingUpload.set("file", new Blob(["Original copyrighted test work\n"], { type: "text/plain" }), "integrity-test.txt");
  await json("/api/ip/verify", { method: "POST", body: matchingUpload });
  const unknownUpload = new FormData();
  unknownUpload.set("file", new Blob(["A different unregistered file"], { type: "text/plain" }), "unregistered.txt");
  await json("/api/ip/verify", { method: "POST", body: unknownUpload });

  const blocksAfterVerifyWork = (await json("/api/blockchain")).blocks.length;
  assert.equal(blocksAfterVerifyWork, initialBlocks, "Verify Work lookups must NOT create blockchain blocks");

  // Integrity Lab check on an intact file must NOT create a blockchain block.
  const original = await json("/api/integrity/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId }) });
  assert.equal(original.healthy, true, "original stored bytes must match the registered SHA-256");

  const blocksAfterValidIntegrityCheck = (await json("/api/blockchain")).blocks.length;
  assert.equal(blocksAfterValidIntegrityCheck, initialBlocks, "Successful integrity checks must NOT create blockchain blocks");

  await json("/api/integrity/test-file-divergence", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId, action: "tamper" }) });
  const altered = await json("/api/integrity/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId }) });
  assert.equal(altered.primary.status, "MISMATCH", "modified file must produce FILE INTEGRITY FAILED");
  assert.notEqual(altered.primary.fileHash, altered.expectedHash);

  const restoredFile = await json("/api/integrity/restore", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId }) });
  assert.equal(restoredFile.verification.healthy, true, "only a backup matching the canonical fingerprint may restore primary storage");

  await json("/api/network/diverge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nodeId: "NODE-E", assetId }) });
  const compromised = await json("/api/network/verify", { method: "POST" });
  assert.equal(compromised.consensusAchieved, true);
  assert.equal(compromised.agreement, 4, "four healthy replicas establish the canonical state");
  assert.equal(compromised.compromisedNodes, 1, "one divergent replica must be rejected as DATABASE RECORD COMPROMISED");

  const recovered = await json("/api/network/restore", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nodeId: "NODE-E", restoreFile: true }) });
  assert.deepEqual(recovered.transitions, ["COMPROMISED", "RECOVERING", "RECOVERED", "HEALTHY"]);
  const healthyNetwork = await json("/api/network/verify", { method: "POST" });
  assert.equal(healthyNetwork.compromisedNodes, 0);
  assert.equal(healthyNetwork.networkState, "SYNCHRONIZED");

  await json("/api/integrity/test-file-divergence", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId, action: "delete" }) });
  const missing = await json("/api/integrity/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId }) });
  assert.equal(missing.primary.status, "MISSING", "deleted file must report FILE NOT FOUND");
  const recoveredMissing = await json("/api/integrity/restore", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId }) });
  assert.equal(recoveredMissing.verification.healthy, true);

  // Combined attack: altered file plus altered node record must be independently visible.
  await json("/api/integrity/test-file-divergence", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId, action: "tamper" }) });
  await json("/api/network/diverge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nodeId: "NODE-E", assetId }) });
  const bothFile = await json("/api/integrity/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId }) });
  const bothNode = await json("/api/network/verify", { method: "POST" });
  assert.equal(bothFile.healthy, false);
  assert.equal(bothNode.compromisedNodes, 1);
  await json("/api/integrity/restore", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId }) });
  await json("/api/network/restore", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nodeId: "NODE-E", restoreFile: false }) });

  // Historical block corruption has one root cause and cascade descendants.
  const chainBeforeTamper = await json("/api/blockchain");
  const rootIndex = chainBeforeTamper.blocks.find((block) => block.index > 0).index;
  await json("/api/blockchain/tamper-test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ blockIndex: rootIndex, mode: "hash" }) });
  const invalid = await json("/api/blockchain/validate");
  assert.equal(invalid.valid, false);
  assert.equal(invalid.rootCause.blockIndex, rootIndex, "the exact altered historical block must be identified");
  assert.equal(invalid.rootCause.problems[0].code, "BLOCK_HASH_MISMATCH");
  assert.ok(invalid.downstreamInvalidBlocks.length > 0, "later blocks must be reported as cascade effects");
  assert.ok(invalid.blocks.filter((block) => block.status === "ROOT_CAUSE").length === 1, "descendants must not be recorded as independent tampering events");
  const recoveredChain = await json("/api/blockchain/recover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nodeId: "NODE-LOCAL" }) });
  assert.equal(recoveredChain.recovery.validation.valid, true, "canonical recovery must restore a valid blockchain without rewriting hashes");
  const postRecovery = await json("/api/blockchain/validate");
  assert.equal(postRecovery.valid, true);
  await json("/api/blockchain/tamper-test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ blockIndex: rootIndex, mode: "previousHash" }) });
  const brokenLink = await json("/api/blockchain/validate");
  assert.equal(brokenLink.rootCause.blockIndex, rootIndex, "the exact previous-hash break must be identified");
  assert.equal(brokenLink.rootCause.problems[0].code, "BLOCK_HASH_MISMATCH", "changing previousHash also changes the stored block hash evidence");
  assert.ok(brokenLink.rootCause.problems.some((problem) => problem.code === "PREVIOUS_HASH_MISMATCH"));
  await json("/api/blockchain/recover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nodeId: "NODE-LOCAL" }) });
  assert.equal((await json("/api/blockchain/validate")).valid, true);

  // Controlled block test performs a 100% read-only real blockchain + file integrity audit.
  // Multiple consecutive audit runs must remain valid and must not modify any blocks.
  for (let run = 0; run < 3; run += 1) {
    const audit = await json("/api/blockchain/controlled-test", { method: "POST" });
    assert.equal(audit.valid, true, "read-only audit on clean system must be valid");
    assert.equal(audit.blockchainValid, true, "all blocks and chain links must be valid");
    assert.equal(audit.filesValid, true, "all registered files must match fingerprints");
    assert.ok(audit.summary.blocksChecked > 0, "blocks must be audited");
    assert.ok(audit.summary.filesChecked > 0, "registered files must be audited");
  }

  // Modifying a file produces a FILE INTEGRITY FAILED report while block hashes remain valid.
  await json("/api/integrity/test-file-divergence", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId, action: "tamper" }) });
  const tamperedFileAudit = await json("/api/blockchain/controlled-test", { method: "POST" });
  assert.equal(tamperedFileAudit.valid, false, "tampered file must cause overall audit to fail");
  assert.equal(tamperedFileAudit.filesValid, false, "filesValid must be false for tampered file");
  assert.equal(tamperedFileAudit.blockchainValid, true, "blockchain blocks remain valid when only file content was changed");
  assert.equal(tamperedFileAudit.fileFailures[0].fileAudit.status, "MISMATCH");

  // Restoring the file returns the audit to 100% valid.
  await json("/api/integrity/restore", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId }) });
  const restoredAudit = await json("/api/blockchain/controlled-test", { method: "POST" });
  assert.equal(restoredAudit.valid, true, "restored file must return audit to valid");
});
