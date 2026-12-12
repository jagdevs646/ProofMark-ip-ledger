import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import test, { after, before } from "node:test";

async function unusedPort() {
  const server = createServer();
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const port = await unusedPort();
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["./node_modules/next/dist/bin/next", "dev", "-p", String(port)], {
  cwd: process.cwd(),
  env: { ...process.env },
  stdio: "ignore",
});

async function waitForServer() {
  let lastError;
  for (let index = 0; index < 100; index += 1) {
    try {
      const response = await fetch(base);
      if (response.ok) return;
    } catch (error) { lastError = error; }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw lastError ?? new Error("Next.js test server did not start.");
}

before(async () => { await waitForServer(); });
after(async () => { server.kill("SIGTERM"); await once(server, "exit").catch(() => undefined); });

test("file upload and stored-file APIs are permanently disabled", async () => {
  const form = new FormData();
  form.set("file", new Blob(["Private work that must not be retained"], { type: "text/plain" }), "private-work.txt");

  const uploadResponse = await fetch(`${base}/api/ip/upload`, { method: "POST", body: form });
  assert.equal(uploadResponse.status, 410);
  assert.match((await uploadResponse.json()).error, /uploads are disabled/i);

  for (const endpoint of ["/api/integrity/verify", "/api/integrity/restore", "/api/integrity/test-file-divergence"]) {
    const response = await fetch(`${base}${endpoint}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId: "asset-demo-1" }) });
    assert.equal(response.status, 410, `${endpoint} must not access stored-file features`);
  }
});

test("registration and verification reject file-bearing multipart requests", async () => {
  for (const endpoint of ["/api/ip/register", "/api/ip/verify"]) {
    const form = new FormData();
    form.set("file", new Blob(["File bytes stay in the browser"], { type: "text/plain" }), "work.txt");
    form.set("title", "Hash-only record");
    const response = await fetch(`${base}${endpoint}`, { method: "POST", body: form });
    assert.equal(response.status, 415, `${endpoint} must accept JSON fingerprints only`);
    assert.match((await response.json()).error, /fingerprint only/i);
  }
});

test("registration and verification validate a SHA-256 fingerprint before database access", async () => {
  const invalid = "a".repeat(63);
  const registration = await fetch(`${base}/api/ip/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Invalid hash", fileHash: invalid }),
  });
  assert.equal(registration.status, 400);
  assert.match((await registration.json()).error, /64-character SHA-256/i);

  const verification = await fetch(`${base}/api/ip/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fileHash: invalid }),
  });
  assert.equal(verification.status, 400);
  assert.match((await verification.json()).error, /64-character SHA-256/i);
});
