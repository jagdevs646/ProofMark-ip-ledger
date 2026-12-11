import { NextResponse } from "next/server";
import { getBlockchainView } from "@/lib/network-prisma";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export async function GET() {
  const { validation, controlledTest } = await getBlockchainView();
  return NextResponse.json({ ...validation, controlledTest, checks: ["hash linkage", "proof of work", "merkle roots", "transaction hashes", "timestamp order"] }, { headers: { "Cache-Control": "no-store" } });
}
