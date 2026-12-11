import { NextResponse } from "next/server";
import { purchaseLicense } from "@/lib/ledger-prisma";
import { commitCanonicalLedgerMutation } from "@/lib/network-prisma";
export const runtime = "nodejs";
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) { try { const payload = await request.json().catch(() => ({})); const { id } = await params; return NextResponse.json(await commitCanonicalLedgerMutation(() => purchaseLicense(String(payload.buyerId || "user-rahul"), id))); } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Purchase failed" }, { status: 400 }); } }
