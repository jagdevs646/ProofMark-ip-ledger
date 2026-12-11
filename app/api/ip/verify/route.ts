import { NextResponse } from "next/server";
import { processTempVerification } from "@/lib/storage-prisma";
import { verifyHash } from "@/lib/ledger-prisma";
import { commitCanonicalLedgerMutation } from "@/lib/network-prisma";
export const runtime = "nodejs";
export async function POST(request: Request) { try { const form = await request.formData(); const file = form.get("file"); if (!(file instanceof File)) return NextResponse.json({ error: "A file is required." }, { status: 400 }); const result = await commitCanonicalLedgerMutation(async () => { const uploaded = await processTempVerification(file); return { ...(await verifyHash(uploaded.fileHash)), uploaded }; }); return NextResponse.json(result); } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Verification failed" }, { status: 400 }); } }
