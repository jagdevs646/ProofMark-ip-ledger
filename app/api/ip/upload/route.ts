import { NextResponse } from "next/server";
import { storeUpload } from "@/lib/storage-prisma";
export const runtime = "nodejs";
export async function POST(request: Request) { try { const form = await request.formData(); const file = form.get("file"); if (!(file instanceof File)) return NextResponse.json({ error: "A file is required." }, { status: 400 }); return NextResponse.json(await storeUpload(file)); } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Upload failed" }, { status: 400 }); } }
