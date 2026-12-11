import { NextResponse } from "next/server";
import { transferOwnership } from "@/lib/ledger-prisma";
import { commitCanonicalLedgerMutation } from "@/lib/network-prisma";
export const runtime = "nodejs";
export async function POST(request: Request) { try { const input = await request.json(); return NextResponse.json(await commitCanonicalLedgerMutation(() => transferOwnership(String(input.actorId || "user-jagdev"), { assetId: String(input.assetId), newOwnerId: String(input.newOwnerId), price: Number(input.price || 0), reason: String(input.reason || "Simulated ownership transfer") }))); } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Transfer failed" }, { status: 400 }); } }
