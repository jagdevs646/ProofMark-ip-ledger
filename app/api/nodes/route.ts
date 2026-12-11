import { NextResponse } from "next/server";
import { getNetworkConsensus, registerNode } from "@/lib/network-prisma";
export const runtime = "nodejs";
export async function GET() { return NextResponse.json(await getNetworkConsensus()); }
export async function POST(request: Request) { try { return NextResponse.json(await registerNode(await request.json()), { status: 201 }); } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not register node." }, { status: 400 }); } }
