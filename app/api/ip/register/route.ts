import { NextResponse } from "next/server";
import { registerAsset } from "@/lib/ledger-prisma";
import { commitCanonicalLedgerMutation } from "@/lib/network-prisma";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return NextResponse.json({ error: "Registration accepts IP metadata and a SHA-256 fingerprint only. File uploads are disabled." }, { status: 415 });
  }

  try {
    const body = await request.json();
    const fileHash = typeof body.fileHash === "string" ? body.fileHash.trim().toLowerCase() : "";
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title) return NextResponse.json({ error: "A work title is required." }, { status: 400 });
    if (!/^[a-f0-9]{64}$/.test(fileHash)) return NextResponse.json({ error: "A valid 64-character SHA-256 fingerprint is required." }, { status: 400 });

    const creatorId = typeof body.creatorId === "string" && body.creatorId ? body.creatorId : "user-jagdev";
    const royaltyPercent = Number(body.royaltyPercent ?? 10);
    if (!Number.isInteger(royaltyPercent) || royaltyPercent < 0 || royaltyPercent > 100) {
      return NextResponse.json({ error: "Royalty percent must be between 0 and 100." }, { status: 400 });
    }

    const result = await commitCanonicalLedgerMutation(() => registerAsset({
      title,
      description: typeof body.description === "string" ? body.description.trim() : "",
      ipType: typeof body.ipType === "string" ? body.ipType : "Copyright",
      category: typeof body.category === "string" ? body.category : "Other",
      creatorId,
      currentOwnerId: creatorId,
      // Legacy metadata columns remain for database compatibility. No original
      // filename, MIME type, bytes, or storage URL is retained for new records.
      filename: "Content not stored",
      mimeType: "application/octet-stream",
      fileSize: 0,
      fileHash,
      storageKey: `fingerprint/${fileHash}`,
      creationDate: typeof body.creationDate === "string" && body.creationDate ? body.creationDate : new Date().toISOString().slice(0, 10),
      country: typeof body.country === "string" ? body.country : "India",
      keywords: typeof body.keywords === "string" ? body.keywords.split(",").map((item: string) => item.trim()).filter(Boolean) : [],
      licenseType: typeof body.licenseType === "string" ? body.licenseType : "Non-exclusive",
      royaltyPercent,
    }));

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Registration failed." }, { status: 400 });
  }
}
