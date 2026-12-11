import { NextResponse } from "next/server";
import { runBlockchainIntegrityAudit } from "@/lib/network-prisma";

export const runtime = "nodejs";

export async function POST() {
  try {
    const audit = await runBlockchainIntegrityAudit();
    return NextResponse.json(audit);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Blockchain integrity audit failed." }, { status: 400 });
  }
}

