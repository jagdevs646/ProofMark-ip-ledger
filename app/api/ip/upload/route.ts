import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json({ error: "File uploads are disabled. ProofMark stores IP record metadata and SHA-256 fingerprints only." }, { status: 410 });
}
