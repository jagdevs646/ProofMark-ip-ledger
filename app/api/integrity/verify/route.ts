import { NextResponse } from "next/server";
import { IntegrityAssetNotFoundError, IntegrityInputError, verifyStoredAsset } from "@/lib/integrity-prisma";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    return NextResponse.json(await verifyStoredAsset(await request.json()));
  } catch (error) {
    const status = error instanceof IntegrityAssetNotFoundError ? 404 : error instanceof IntegrityInputError ? 400 : 500;
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not verify stored file." }, { status });
  }
}
