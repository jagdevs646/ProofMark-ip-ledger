import { NextResponse } from "next/server";
import { restoreNodeFromCanonical } from "@/lib/network-prisma";
export const runtime = "nodejs";
export async function POST(request: Request) { try { return NextResponse.json(await restoreNodeFromCanonical(await request.json())); } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not restore node." }, { status: 400 }); } }
