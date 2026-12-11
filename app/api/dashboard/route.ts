import { NextResponse } from "next/server";
import { dashboardFromState } from "@/lib/ledger";
import { getBlockchainView, getNetworkConsensus } from "@/lib/network";
import { getSecurityEvents } from "@/lib/security";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export async function GET() { const [view, network, securityEvents] = await Promise.all([getBlockchainView(), getNetworkConsensus(), getSecurityEvents()]); const { state, stats } = dashboardFromState(view.state); return NextResponse.json({ stats, validation: view.validation, controlledTest: view.controlledTest, assets: state.assets, blocks: state.blocks, licenses: state.licenses, royalties: state.royalties, users: state.users, auditEvents: state.auditEvents, ownershipTransfers: state.ownershipTransfers, difficulty: state.difficulty, network, securityEvents }, { headers: { "Cache-Control": "no-store" } }); }
