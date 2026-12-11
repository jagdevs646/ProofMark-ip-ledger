import { NextResponse } from "next/server";
import { recoverBlockchainFromCanonical } from "@/lib/network-prisma";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    const payload = await request.json().catch(() => ({}));
    return NextResponse.json(await recoverBlockchainFromCanonical(payload));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Blockchain reset failed." }, { status: 400 });
  }
}
