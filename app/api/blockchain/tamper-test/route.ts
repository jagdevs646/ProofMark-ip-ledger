import { NextResponse } from "next/server";
import { runControlledBlockTest } from "@/lib/network-prisma";
import { tamperLedger } from "@/lib/ledger-prisma";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    if (body && (body.mode || body.blockIndex !== undefined)) {
      const validation = await tamperLedger(body);
      return NextResponse.json({ ...validation, validation });
    }
    return NextResponse.json(await runControlledBlockTest());
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Controlled block test failed" }, { status: 400 });
  }
}

