import { NextResponse } from "next/server";
import { syncNodeFromCanonical } from "@/lib/network-prisma";
export const runtime = "nodejs";
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) { try { const { id } = await params; return NextResponse.json(await syncNodeFromCanonical(id)); } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not synchronize node." }, { status: 400 }); } }
