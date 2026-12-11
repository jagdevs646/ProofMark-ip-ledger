import { NextResponse } from "next/server";
import { getBlockchainView } from "@/lib/network-prisma";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export async function GET() { const { state, controlledTest } = await getBlockchainView(); const transactions = state.blocks.flatMap((block: any) => block.transactions.map((transaction: any) => ({ ...transaction, blockIndex: block.index }))).sort((a: any, b: any) => b.timestamp.localeCompare(a.timestamp)); return NextResponse.json({ transactions, controlledTest }, { headers: { "Cache-Control": "no-store" } }); }
