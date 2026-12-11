import { NextResponse } from "next/server";
import { getBlockchainView } from "@/lib/network";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export async function GET() { const { state, controlledTest } = await getBlockchainView(); const transactions = state.blocks.flatMap((block) => block.transactions.map((transaction) => ({ ...transaction, blockIndex: block.index }))).sort((a, b) => b.timestamp.localeCompare(a.timestamp)); return NextResponse.json({ transactions, controlledTest }, { headers: { "Cache-Control": "no-store" } }); }
