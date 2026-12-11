import { NextResponse } from "next/server";
import { getNetworkConsensus } from "@/lib/network";
export const runtime = "nodejs";
export async function GET() { return NextResponse.json(await getNetworkConsensus()); }
export async function POST() { return NextResponse.json(await getNetworkConsensus()); }
