import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json({ error: "File-tampering demonstrations are disabled because ProofMark does not retain original work files." }, { status: 410 });
}
