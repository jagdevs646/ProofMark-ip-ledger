import { NextResponse } from "next/server";
import { IntegrityAssetNotFoundError, IntegrityInputError, restoreStoredAsset } from "@/lib/integrity-prisma";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const result = await restoreStoredAsset(await request.json());
    return NextResponse.json(result, { status: result.restored || result.verification.primary.status === "MATCH" ? 200 : 409 });
  } catch (error) {
    const status = error instanceof IntegrityAssetNotFoundError ? 404 : error instanceof IntegrityInputError ? 400 : 500;
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not restore stored file." }, { status });
  }
}
