import { NextResponse } from "next/server";
import { getSecurityEvents } from "@/lib/security-prisma";
export const runtime = "nodejs";
export async function GET() { return NextResponse.json({ events: await getSecurityEvents() }); }
