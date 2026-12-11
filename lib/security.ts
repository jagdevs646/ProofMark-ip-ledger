import "server-only";

import { mkdir, readFile, rename, writeFile } from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";

export type SecurityEventType =
  | "FILE_INTEGRITY_FAILED"
  | "DATABASE_RECORD_COMPROMISED"
  | "NODE_OUT_OF_SYNC"
  | "CONTROLLED_BLOCK_TEST"
  | "BLOCKCHAIN_RESTORED"
  | "FILE_RESTORED";

export type SecurityEventStatus = "OPEN" | "RECOVERING" | "RECOVERED";

export type SecurityEvent = {
  id: string;
  type: SecurityEventType;
  nodeId?: string;
  ipAssetId?: string;
  expectedHash?: string;
  detectedHash?: string;
  description: string;
  timestamp: string;
  resolution?: string;
  status: SecurityEventStatus;
};

const storageRoot = process.env.PROOFMARK_STORAGE_DIR ? path.resolve(process.env.PROOFMARK_STORAGE_DIR) : path.join(process.cwd(), "storage");
const eventsPath = path.join(storageRoot, "security-events.json");

async function readEvents(): Promise<SecurityEvent[]> {
  try { return JSON.parse(await readFile(eventsPath, "utf8")) as SecurityEvent[]; }
  catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "ENOENT") return [];
    throw error;
  }
}

async function saveEvents(events: SecurityEvent[]) {
  await mkdir(path.dirname(eventsPath), { recursive: true });
  const staged = `${eventsPath}.${randomUUID()}.tmp`;
  await writeFile(staged, JSON.stringify(events, null, 2), "utf8");
  await rename(staged, eventsPath);
}

export async function getSecurityEvents() { return readEvents(); }

export async function recordSecurityEvent(input: Omit<SecurityEvent, "id" | "timestamp" | "status"> & { status?: SecurityEventStatus }) {
  const events = await readEvents();
  const event: SecurityEvent = { id: randomUUID(), timestamp: new Date().toISOString(), status: input.status ?? "OPEN", ...input };
  events.unshift(event);
  await saveEvents(events);
  return event;
}

export async function resolveSecurityEvents(filter: Pick<SecurityEvent, "type"> & Partial<Pick<SecurityEvent, "nodeId" | "ipAssetId">>, resolution: string) {
  const events = await readEvents();
  let changed = false;
  for (const event of events) {
    if (event.status !== "OPEN" || event.type !== filter.type) continue;
    if (filter.nodeId && event.nodeId !== filter.nodeId) continue;
    if (filter.ipAssetId && event.ipAssetId !== filter.ipAssetId) continue;
    event.status = "RECOVERED";
    event.resolution = resolution;
    changed = true;
  }
  if (changed) await saveEvents(events);
  return events;
}

/** Resolve one precise event so historic controlled demonstrations remain auditable. */
export async function resolveSecurityEvent(eventId: string, resolution: string) {
  const events = await readEvents();
  const event = events.find((candidate) => candidate.id === eventId);
  if (event && event.status !== "RECOVERED") {
    event.status = "RECOVERED";
    event.resolution = resolution;
    await saveEvents(events);
  }
  return event;
}
