import { NextResponse } from "next/server";
import { IntegrityAssetNotFoundError, IntegrityInputError, createPrimaryFileDivergence, integrityTestEndpointEnabled } from "@/lib/integrity-prisma";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!integrityTestEndpointEnabled()) {
    return NextResponse.json({ error: "This development-only endpoint is disabled in production." }, { status: 404 });
  }
  try {
    return NextResponse.json(await createPrimaryFileDivergence(await request.json()));
  } catch (error) {
    const status = error instanceof IntegrityAssetNotFoundError ? 404 : error instanceof IntegrityInputError ? 400 : 500;
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not create file divergence." }, { status });
  }
}
