import { NextResponse } from "next/server";
import { verifyHash } from "@/lib/ledger-prisma";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return NextResponse.json({ error: "Verification accepts a SHA-256 fingerprint only. Files are hashed in your browser and are never uploaded." }, { status: 415 });
  }

  try {
    const body = await request.json();
    const fileHash = typeof body.fileHash === "string" ? body.fileHash.trim().toLowerCase() : "";
    if (!/^[a-f0-9]{64}$/.test(fileHash)) {
      return NextResponse.json({ error: "A valid 64-character SHA-256 fingerprint is required." }, { status: 400 });
    }
    const result = await verifyHash(fileHash);
    return NextResponse.json({ ...result, fileHash });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Verification failed." }, { status: 400 });
  }
}
