import { NextResponse } from "next/server";
import { getNodeState } from "@/lib/network-prisma";
export const runtime = "nodejs";
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) { try { const { id } = await params; return NextResponse.json(await getNodeState(id)); } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not get node state." }, { status: 404 }); } }
