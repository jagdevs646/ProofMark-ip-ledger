import { NextResponse } from "next/server";
import { createDivergentNodeState } from "@/lib/network-prisma";
export const runtime = "nodejs";
export async function POST(request: Request) { try { return NextResponse.json(await createDivergentNodeState(await request.json())); } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not create node integrity test state." }, { status: 400 }); } }
