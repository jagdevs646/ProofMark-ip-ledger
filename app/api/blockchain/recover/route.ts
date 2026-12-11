import { NextResponse } from "next/server";
import { recoverBlockchainFromCanonical } from "@/lib/network-prisma";
export const runtime = "nodejs";
export async function POST(request: Request) { try { return NextResponse.json(await recoverBlockchainFromCanonical(await request.json().catch(() => ({})))); } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Blockchain recovery failed." }, { status: 400 }); } }
