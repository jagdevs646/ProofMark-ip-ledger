import { prisma } from "./prisma";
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

export async function getSecurityEvents(): Promise<SecurityEvent[]> {
  const events = await prisma.securityEvent.findMany({ orderBy: { timestamp: "desc" } });
  return events.map((e) => ({
    id: e.id,
    type: e.type as SecurityEventType,
    nodeId: e.nodeId ?? undefined,
    ipAssetId: e.ipAssetId ?? undefined,
    expectedHash: e.expectedHash ?? undefined,
    detectedHash: e.detectedHash ?? undefined,
    description: e.description,
    timestamp: e.timestamp.toISOString(),
    resolution: e.resolution ?? undefined,
    status: e.status as SecurityEventStatus,
  }));
}

export async function recordSecurityEvent(input: Omit<SecurityEvent, "id" | "timestamp" | "status"> & { status?: SecurityEventStatus }) {
  const event = await prisma.securityEvent.create({
    data: {
      id: randomUUID(),
      type: input.type,
      nodeId: input.nodeId,
      ipAssetId: input.ipAssetId,
      expectedHash: input.expectedHash,
      detectedHash: input.detectedHash,
      description: input.description,
      timestamp: new Date(),
      status: input.status ?? "OPEN",
      resolution: input.resolution,
    },
  });
  return {
    id: event.id,
    type: event.type as SecurityEventType,
    nodeId: event.nodeId ?? undefined,
    ipAssetId: event.ipAssetId ?? undefined,
    expectedHash: event.expectedHash ?? undefined,
    detectedHash: event.detectedHash ?? undefined,
    description: event.description,
    timestamp: event.timestamp.toISOString(),
    resolution: event.resolution ?? undefined,
    status: event.status as SecurityEventStatus,
  };
}

export async function resolveSecurityEvents(filter: Pick<SecurityEvent, "type"> & Partial<Pick<SecurityEvent, "nodeId" | "ipAssetId">>, resolution: string) {
  const events = await prisma.securityEvent.findMany({ where: { type: filter.type, status: "OPEN" } });
  let changed = false;
  for (const event of events) {
    if (filter.nodeId && event.nodeId !== filter.nodeId) continue;
    if (filter.ipAssetId && event.ipAssetId !== filter.ipAssetId) continue;
    await prisma.securityEvent.update({ where: { id: event.id }, data: { status: "RECOVERED", resolution } });
    changed = true;
  }
  return getSecurityEvents();
}

export async function resolveSecurityEvent(eventId: string, resolution: string) {
  const event = await prisma.securityEvent.findUnique({ where: { id: eventId } });
  if (event && event.status !== "RECOVERED") {
    await prisma.securityEvent.update({ where: { id: eventId }, data: { status: "RECOVERED", resolution } });
  }
  return getSecurityEvents().then((events) => events.find((e) => e.id === eventId));
}