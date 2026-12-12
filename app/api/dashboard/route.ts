import { NextResponse } from "next/server";
import { getDashboard } from "@/lib/ledger-prisma";
import { getBlockchainView, getNetworkConsensus } from "@/lib/network-prisma";
import { getSecurityEvents } from "@/lib/security-prisma";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export async function GET() {
  try {
    // Ensure the relational ledger and its initial network replicas exist
    // before concurrent readers inspect/bootstrap them. The previous Promise
    // group could race several first-request seed/bootstrap writes on Vercel.
    const dashboard = await getDashboard();
    const network = await getNetworkConsensus();
    const [view, securityEvents] = await Promise.all([getBlockchainView(), getSecurityEvents()]);
    const { state, stats } = dashboard;
    return NextResponse.json({ stats, validation: view.validation, controlledTest: view.controlledTest, assets: state.assets, blocks: view.state.blocks, licenses: state.licenses, royalties: state.royalties, users: state.users, auditEvents: state.auditEvents, ownershipTransfers: state.ownershipTransfers, difficulty: state.difficulty, network, securityEvents }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    // Keep API failures machine readable so the client can surface the actual
    // database/configuration error instead of masking it as a JSON parse error.
    console.error("GET /api/dashboard failed", error);
    return NextResponse.json({ error: "Dashboard data is unavailable. Check the deployment database connection and schema." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
