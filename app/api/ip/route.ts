import { NextResponse } from "next/server";
import { getLedger } from "@/lib/ledger-prisma";
export const runtime = "nodejs";
export async function GET() { const state = await getLedger(); return NextResponse.json({ assets: state.assets }); }
