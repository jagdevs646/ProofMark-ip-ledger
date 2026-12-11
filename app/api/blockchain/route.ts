import { NextResponse } from "next/server";
import { getBlockchainView } from "@/lib/network-prisma";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export async function GET() { const { state, validation, controlledTest } = await getBlockchainView(); return NextResponse.json({ blocks: state.blocks, validation, difficulty: state.difficulty, controlledTest }, { headers: { "Cache-Control": "no-store" } }); }
