import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json({ error: "Stored-file integrity checks have been retired. Hash the work locally and use IP fingerprint verification." }, { status: 410 });
}
