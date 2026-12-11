import { NextResponse } from "next/server";
import { getDashboard } from "@/lib/ledger-prisma";
import { getBlockchainView, getNetworkConsensus } from "@/lib/network-prisma";
import { getSecurityEvents } from "@/lib/security-prisma";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export async function GET() { 
  const [view, network, securityEvents, dashboard] = await Promise.all([
    getBlockchainView(), 
    getNetworkConsensus(), 
    getSecurityEvents(),
    getDashboard()
  ]);
  const { state, stats } = dashboard;
  return NextResponse.json({ stats, validation: view.validation, controlledTest: view.controlledTest, assets: state.assets, blocks: state.blocks, licenses: state.licenses, royalties: state.royalties, users: state.users, auditEvents: state.auditEvents, ownershipTransfers: state.ownershipTransfers, difficulty: state.difficulty, network, securityEvents }, { headers: { "Cache-Control": "no-store" } }); 
}
