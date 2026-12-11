import { NextResponse } from "next/server";
import { verifyNetworkIntegrity } from "@/lib/network-prisma";
export const runtime = "nodejs";
export async function POST() { return NextResponse.json(await verifyNetworkIntegrity()); }
