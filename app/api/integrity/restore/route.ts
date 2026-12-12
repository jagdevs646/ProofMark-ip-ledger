import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json({ error: "File recovery is disabled because ProofMark does not retain original work files." }, { status: 410 });
}
