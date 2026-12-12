"use client";

import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Activity, ArrowRight, BadgeIndianRupee, Blocks, CheckCircle2, Copy, Database, FileCheck2, Fingerprint, GitBranch, Landmark, LayoutDashboard, Loader2, Menu, Network, ReceiptText, RefreshCcw, Search, Server, ShieldAlert, ShieldCheck, ShoppingBag, UserRound, X } from "lucide-react";

type User = { id: string; name: string; email: string; role: string; walletBalance: number; royaltyEarnings: number };
type Asset = { id: string; registrationId: string; title: string; description: string; ipType: string; category: string; creatorId: string; currentOwnerId: string; filename: string; fileSize: number; fileHash: string; creationDate: string; country: string; keywords: string[]; licenseType: string; royaltyPercent: number; registeredAt: string; blockIndex: number; registrationTransactionId: string };
type Tx = { id: string; type: string; timestamp: string; actorId: string; assetId?: string; transactionHash: string; payload: Record<string, unknown> };
type Block = { index: number; timestamp: string; previousHash: string; hash: string; nonce: number; merkleRoot: string; transactions: Tx[]; miningTimeMs: number };
type License = { id: string; assetId: string; licenseeId: string; type: string; price: number; royaltyPercent: number; territory: string; status: string; createdAt: string; usageRights: string };
type Node = { id: string; nodeId: string; status: "HEALTHY" | "COMPROMISED" | "RECOVERING" | "RECOVERED" | "OUT_OF_SYNC"; chainHeight: number; latestBlockHash: string; stateHash: string; lastSeen: string; createdAt: string; updatedAt: string; consensus: "AGREE" | "REJECT" };
type NetworkState = { canonicalStateHash: string; chainHeight: number; latestBlockHash: string; totalNodes: number; healthyNodes: number; compromisedNodes: number; agreement: number; requiredAgreement: number; consensusAchieved: boolean; networkState: "SYNCHRONIZED" | "ALERT" | "NO_QUORUM"; nodes: Node[] };
type SecurityEvent = { id: string; type: string; nodeId?: string; ipAssetId?: string; expectedHash?: string; detectedHash?: string; description: string; timestamp: string; resolution?: string; status: "OPEN" | "RECOVERING" | "RECOVERED" };
type HashCopy = (value: string) => Promise<void>;
type BlockCheck = { blockIndex: number; status: "VALID" | "ROOT_CAUSE" | "CASCADE"; storedHash: string; calculatedHash: string; previousHash: string; expectedPreviousHash: string; transactionTypes: string[]; problems: { code: string; message: string; expected?: string; actual?: string }[]; rootCauseBlock?: number };
type Dashboard = { stats: { assets: number; licenses: number; transactions: number; revenue: number }; validation: { valid: boolean; errors: { blockIndex: number; expected?: string; actual?: string; reason: string; code?: string; status?: string }[]; blocks: BlockCheck[]; rootCause?: BlockCheck; downstreamInvalidBlocks: number[] }; assets: Asset[]; blocks: Block[]; licenses: License[]; royalties: { id: string; assetId: string; amount: number; kind: string; createdAt: string }[]; users: User[]; auditEvents: { id: string; type: string; assetId?: string; timestamp: string; detail: string }[]; ownershipTransfers: { assetId: string; previousOwnerId: string; newOwnerId: string; timestamp: string; reason: string; blockIndex: number }[]; difficulty: number; network: NetworkState; securityEvents: SecurityEvent[] };

const views = [
  ["dashboard", "Dashboard", LayoutDashboard], ["register", "Register IP", Fingerprint], ["assets", "My IP", Fingerprint], ["verify", "Verify Work", FileCheck2], ["marketplace", "Marketplace", ShoppingBag], ["blockchain", "Blockchain", Blocks], ["transactions", "Transactions", ReceiptText], ["integrity", "Ledger Audit", ShieldCheck], ["network", "Node Network", Network], ["profile", "Profile", UserRound]
] as const;
const short = (value?: string) => value ? `${value.slice(0, 10)}…${value.slice(-8)}` : "—";
const currency = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);
const format = (value: string) => new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
const MAX_LOCAL_HASH_BYTES = 25 * 1024 * 1024;

async function hashLocalFile(file: File): Promise<string> {
  if (file.size > MAX_LOCAL_HASH_BYTES) throw new Error("Choose a file smaller than 25 MB for in-browser hashing.");
  if (!globalThis.crypto?.subtle) throw new Error("Secure browser hashing is unavailable. Open ProofMark over HTTPS or localhost and try again.");
  const digest = await globalThis.crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...options, headers: { "Cache-Control": "no-store", ...options?.headers } });
  const responseText = await response.text();
  let body: { error?: string } & Record<string, unknown> = {};
  if (responseText) {
    try {
      body = JSON.parse(responseText) as typeof body;
    } catch {
      const contentType = response.headers.get("content-type") || "unknown content type";
      throw new Error(response.ok
        ? `The server returned an unreadable response (${contentType}).`
        : `Request failed (${response.status}); the server returned ${contentType} instead of JSON.`);
    }
  }
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status}).`);
  if (!responseText) throw new Error("The server returned an empty response.");
  return body as T;
}

export default function ProofMarkApp({ initialView = "dashboard" }: { initialView?: string }) {
  const [view, setView] = useState(initialView); const [data, setData] = useState<Dashboard | null>(null); const [loading, setLoading] = useState(true); const [notice, setNotice] = useState(""); const [error, setError] = useState(""); const [menuOpen, setMenuOpen] = useState(false); const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null); const [registerOpen, setRegisterOpen] = useState(false); const [licenseOpen, setLicenseOpen] = useState(false); const [transferOpen, setTransferOpen] = useState(false); const [busy, setBusy] = useState(false); const [verifyResult, setVerifyResult] = useState<{ asset?: Asset; fileHash: string; matched: boolean } | null>(null); const [selectedNodeId, setSelectedNodeId] = useState("NODE-E"); const [browserNodeId, setBrowserNodeId] = useState("");
  const registerFile = useRef<HTMLInputElement>(null); const verifyFileRef = useRef<HTMLInputElement>(null);
  const refresh = async () => { setLoading(true); try { setData(await api<Dashboard>("/api/dashboard")); } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load the ledger"); } finally { setLoading(false); } };
  useEffect(() => { refresh(); }, []);
  useEffect(() => { const saved = window.localStorage.getItem("proofmark-node-id"); if (saved) { setBrowserNodeId(saved); return; } const id = `NODE-${Math.random().toString(16).slice(2, 8).toUpperCase()}`; window.localStorage.setItem("proofmark-node-id", id); setBrowserNodeId(id); }, []);
  const currentUser = data?.users.find((user) => user.id === "user-jagdev"); const selectedAsset = data?.assets.find((asset) => asset.id === selectedAssetId) ?? data?.assets[0];
  const go = (target: string) => { setView(target); setMenuOpen(false); window.history.pushState({}, "", target === "dashboard" ? "/dashboard" : `/${target}`); };
  const user = (id: string) => data?.users.find((item) => item.id === id)?.name || (id === "platform" ? "ProofMark platform" : "Unknown");
  const asset = (id?: string) => data?.assets.find((item) => item.id === id);

  const submitRegistration = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = registerFile.current?.files?.[0];
    const suppliedHash = String(form.get("fileHash") ?? "").trim().toLowerCase();
    if (file && suppliedHash) { setError("Choose a work to hash locally or paste its fingerprint, not both."); return; }
    if (!file && !suppliedHash) { setError("Select a work for local hashing or enter its SHA-256 fingerprint."); return; }
    setBusy(true);
    try {
      const fileHash = file ? await hashLocalFile(file) : suppliedHash;
      if (!/^[a-f0-9]{64}$/.test(fileHash)) throw new Error("Enter a valid 64-character SHA-256 fingerprint.");
      const payload = Object.fromEntries(form.entries());
      const result = await api<{ asset: Asset; block: Block }>("/api/ip/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, fileHash }),
      });
      setSelectedAssetId(result.asset.id);
      setRegisterOpen(false);
      setNotice(`${result.asset.title} is registered in block #${result.block.index}. Only its fingerprint and IP metadata were recorded; the file was not uploaded.`);
      await refresh();
      go("assets");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Registration failed"); }
    finally { setBusy(false); }
  };
  const handleVerifyFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setVerifyResult(null);
    try {
      const fileHash = await hashLocalFile(file);
      const result = await api<{ asset?: Asset; fileHash: string; matched: boolean }>("/api/ip/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileHash }),
      });
      setVerifyResult(result);
      await refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Verification failed"); }
    finally { setBusy(false); event.target.value = ""; }
  };
  const purchase = async (license: License) => { setBusy(true); try { const result = await api<{ payout: { creatorShare: number; collaboratorShare: number; platformShare: number } }>(`/api/licenses/${license.id}/purchase`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ buyerId: "user-rahul" }) }); setNotice(`License purchased. ${currency(result.payout.creatorShare)} creator royalty distributed.`); await refresh(); } catch (caught) { setError(caught instanceof Error ? caught.message : "Purchase failed"); } finally { setBusy(false); } };
  const createLicense = async (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); const form = new FormData(event.currentTarget); setBusy(true); try { await api("/api/licenses", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(form)) }); setLicenseOpen(false); setNotice("License created and anchored to a new ledger block."); await refresh(); } catch (caught) { setError(caught instanceof Error ? caught.message : "License creation failed"); } finally { setBusy(false); } };
  const transfer = async (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); const form = new FormData(event.currentTarget); setBusy(true); try { await api("/api/ownership/transfer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(form)) }); setTransferOpen(false); setNotice("Ownership transfer recorded permanently in the chain."); await refresh(); } catch (caught) { setError(caught instanceof Error ? caught.message : "Transfer failed"); } finally { setBusy(false); } };
  const integrityAction = async (reset = false) => {
    setBusy(true);
    try {
      if (reset) {
        const result = await api<{ message?: string }>("/api/blockchain/reset", { method: "POST" });
        setNotice(result.message ?? "Canonical blockchain restored.");
      } else {
        await api<{ valid: boolean }>("/api/blockchain/controlled-test", { method: "POST" });
        setNotice("Read-only ledger audit complete — no IP records were changed.");
      }
      await refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Ledger audit failed"); }
    finally { setBusy(false); }
  };
  const networkAction = async (path: string, payload: Record<string, unknown> = {}) => { setBusy(true); try { const result = await api<{ node?: Node; consensus?: NetworkState }>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }); const state = result.consensus ?? (await api<NetworkState>("/api/network/verify", { method: "POST" })); setNotice(path.includes("diverge") ? "Node Integrity Test created a divergent replica. Run the network check to identify it." : path.includes("restore") || path.includes("sync") ? "Node restored from the canonical majority state." : state.consensusAchieved ? "Network consensus achieved." : "Network needs additional agreeing nodes."); await refresh(); } catch (caught) { setError(caught instanceof Error ? caught.message : "Network action failed"); } finally { setBusy(false); } };
  const recoverBlockchain = async () => { setBusy(true); try { const result = await api<{ message: string; rootCause?: BlockCheck }>("/api/blockchain/recover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nodeId: "NODE-LOCAL" }) }); setNotice(`${result.message}${result.rootCause ? ` — restored from canonical Block #${result.rootCause.blockIndex}.` : ""}`); await refresh(); } catch (caught) { setError(caught instanceof Error ? caught.message : "Blockchain recovery failed"); } finally { setBusy(false); } };
  const registerBrowserNode = async () => { if (!browserNodeId) return; await networkAction("/api/nodes/register", { nodeId: browserNodeId }); };
  const copyToClipboard = async (text: string): Promise<boolean> => {
    if (!text) return false;
    if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try { await navigator.clipboard.writeText(text); return true; } catch { /* Fall through to fallback */ }
    }
    try {
      const textArea = document.createElement("textarea");
      textArea.value = text;
      textArea.style.position = "fixed";
      textArea.style.top = "-9999px";
      textArea.style.left = "-9999px";
      textArea.style.opacity = "0";
      textArea.setAttribute("readonly", "");
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      const successful = document.execCommand("copy");
      document.body.removeChild(textArea);
      return successful;
    } catch {
      return false;
    }
  };
  const copy: HashCopy = async (value) => { const success = await copyToClipboard(value); if (success) { setError(""); setNotice("Hash copied to clipboard."); } else { setNotice(""); setError("Failed to copy hash. Please try again."); } };

  const content = useMemo(() => {
    if (!data) return null;
    const assetLicenses = selectedAsset ? data.licenses.filter((license) => license.assetId === selectedAsset.id) : [];
    if (view === "blockchain") return <BlockchainExplorer blocks={data.blocks} validation={data.validation} assets={data.assets} busy={busy} onRecover={recoverBlockchain} onCopy={copy} />;
    if (view === "integrity") return <LedgerIntegrityLab validation={data.validation} busy={busy} onAudit={() => integrityAction(false)} onRecover={() => integrityAction(true)} onCopy={copy} />;
    if (view === "network") return <NodeNetworkView network={data.network} events={data.securityEvents} selectedNodeId={selectedNodeId} browserNodeId={browserNodeId} busy={busy} onSelectNode={setSelectedNodeId} onVerify={() => networkAction("/api/network/verify")} onDiverge={() => networkAction("/api/network/diverge", { nodeId: selectedNodeId, assetId: selectedAsset?.id })} onRestore={() => networkAction("/api/network/restore", { nodeId: selectedNodeId })} onRegister={registerBrowserNode} onCopy={copy} />;
    if (view === "register") return <section className="page-grid"><Hero eyebrow="New IP record" title="Register a verifiable proof." text="Choose a work to hash locally, add its IP metadata, and anchor the fingerprint in the blockchain record. The work itself never leaves your browser." action="Create IP record" onAction={() => setRegisterOpen(true)} icon={<Fingerprint />} /><Workflow /><InfoCard title="What ProofMark records" items={["IP title, description, creator and rights metadata.", "The work's SHA-256 fingerprint, calculated locally in your browser.", "No original files, copies, or backups are uploaded or stored.", "This is a proof-of-record prototype, not official copyright registration."]} /></section>;
    if (view === "verify") return <section className="page-grid"><Hero eyebrow="Local fingerprint check" title="Check a work against the IP ledger." text="The selected work is hashed in this browser. Only its SHA-256 fingerprint is sent for a registry lookup; the file stays on your device." action={busy ? "Hashing locally…" : "Choose a work to verify"} onAction={() => verifyFileRef.current?.click()} icon={<Search />} /><input ref={verifyFileRef} className="hidden" type="file" onChange={handleVerifyFile} />{verifyResult && <div className={`result-card ${verifyResult.asset ? "match" : "miss"}`}>{verifyResult.asset ? <><CheckCircle2 /><div><p className="eyebrow">Fingerprint match</p><h2>{verifyResult.asset.title}</h2><p>This work matches {verifyResult.asset.registrationId}, registered to {user(verifyResult.asset.currentOwnerId)} in block #{verifyResult.asset.blockIndex}.</p></div></> : <><ShieldAlert /><div><p className="eyebrow">No ledger match</p><h2>Fingerprint not found</h2><p>This SHA-256 fingerprint is not in the prototype registry. This does not determine legal copyright ownership.</p></div></>}<HashLine label="Locally calculated SHA-256" value={verifyResult.fileHash} onCopy={copy} /></div>}<InfoCard title="Privacy by design" items={["Hashing happens locally in this browser.", "Only a 64-character fingerprint is sent to the registry.", "The original work is never uploaded, stored, or backed up by ProofMark."]} /></section>;
    if (view === "assets") return <section className="page-grid"><Hero eyebrow="My intellectual property" title="Every rights record, in one place." text="Inspect registration proofs, fingerprints, ownership history, licenses, and royalty activity. Original works stay with their owners." action="Register new work" onAction={() => setRegisterOpen(true)} icon={<Fingerprint />} /><div className="content-grid"><div className="panel table-panel"><div className="panel-head"><h2>Registered IP records</h2><span>{data.assets.length} records</span></div><div className="table-wrap"><table><thead><tr><th>Work</th><th>Registration</th><th>Owner</th><th>Status</th></tr></thead><tbody>{data.assets.map((item) => <tr key={item.id} onClick={() => setSelectedAssetId(item.id)} className={selectedAsset?.id === item.id ? "selected" : ""}><td><strong>{item.title}</strong><small>{item.ipType} · {item.category}</small></td><td className="mono">{item.registrationId}</td><td>{user(item.currentOwnerId)}</td><td><Status>REGISTERED</Status></td></tr>)}</tbody></table></div></div>{selectedAsset && <AssetDetail asset={selectedAsset} data={data} user={user} licenses={assetLicenses} onCreateLicense={() => setLicenseOpen(true)} onTransfer={() => setTransferOpen(true)} onCertificate={() => window.print()} onCopy={copy} />}</div></section>;
    if (view === "marketplace") return <section className="page-grid"><Hero eyebrow="Simulated marketplace" title="License registered work without real payments." text={`Rahul Sharma has a simulated wallet balance of ${currency(data.users.find((u) => u.id === "user-rahul")?.walletBalance ?? 0)}. Purchases add license, payment and royalty events to the ledger.`} icon={<ShoppingBag />} /><div className="market-grid">{data.licenses.filter((license) => license.status === "ACTIVE").map((license) => { const item = asset(license.assetId); return <article className="market-card" key={license.id}><span className="asset-icon"><Fingerprint /></span><p className="eyebrow">{license.type} license</p><h2>{item?.title || "Registered work"}</h2><p className="muted">Creator: {item ? user(item.creatorId) : "—"}</p><div className="market-meta"><span>{currency(license.price)}</span><span>{license.royaltyPercent}% collaborator royalty</span><span>{license.territory}</span></div><button className="primary" disabled={busy} onClick={() => purchase(license)}>Purchase license <ArrowRight /></button></article>; })}{!data.licenses.some((license) => license.status === "ACTIVE") && <InfoCard title="No active licenses" items={["Create a license from the My IP page to list it here."]} />}</div><RoyaltyStrip data={data} /></section>;
    if (view === "transactions") { const allTx = data.blocks.flatMap((block) => block.transactions.map((tx) => ({ ...tx, blockIndex: block.index }))).sort((a, b) => b.timestamp.localeCompare(a.timestamp)); return <section className="page-grid"><Hero eyebrow="Audit trail" title="Every important action becomes a transaction." text="The transaction hash and timestamp make the registration, verification, licensing, purchase, royalty and ownership history inspectable." icon={<ReceiptText />} /><div className="panel table-panel"><div className="table-wrap"><table><thead><tr><th>Transaction</th><th>Type</th><th>Asset</th><th>Block</th><th>Timestamp</th></tr></thead><tbody>{allTx.map((tx) => <tr key={tx.id}><td className="mono">{tx.id}<small>{short(tx.transactionHash)}</small></td><td><Status>{tx.type.replaceAll("_", " ")}</Status></td><td>{asset(tx.assetId)?.title || "Ledger event"}</td><td className="mono">#{tx.blockIndex}</td><td>{format(tx.timestamp)}</td></tr>)}</tbody></table></div></div></section>; }
    if (view === "profile") return <section className="page-grid"><Hero eyebrow="Demo user profile" title={currentUser?.name || "Jagdev Singh"} text="A mock identity for testing the creator-side IP lifecycle. No wallet authentication, cryptocurrency or real payment rails are used." icon={<UserRound />} /><div className="profile-grid"><InfoCard title="Profile" items={[`User ID: ${currentUser?.id}`, `Role: ${currentUser?.role}`, `Registered IP: ${data.assets.filter((item) => item.creatorId === currentUser?.id).length}`, `Royalty earnings: ${currency(currentUser?.royaltyEarnings ?? 0)}`]} /><InfoCard title="Demo accounts" items={data.users.map((item) => `${item.name} — ${item.role} — wallet ${currency(item.walletBalance)}`)} /></div></section>;
    return <><DashboardView data={data} user={user} go={go} onRegister={() => setRegisterOpen(true)} onSelectAsset={(id) => { setSelectedAssetId(id); go("assets"); }} /><NetworkDashboardCard network={data.network} events={data.securityEvents} go={go} /></>;
  }, [data, view, busy, selectedAsset, verifyResult, selectedNodeId, browserNodeId]);

  return <main className="app-shell">
    <aside className={`sidebar ${menuOpen ? "open" : ""}`}>
      <div className="brand"><span><Fingerprint /></span><div><strong>ProofMark</strong><small>HASH-ONLY IP LEDGER</small></div><button className="mobile-close" onClick={() => setMenuOpen(false)}><X /></button></div>
      <nav>{views.map(([id, label, Icon]) => <button key={id} className={view === id ? "active" : ""} onClick={() => go(id)}><Icon />{label}</button>)}</nav>
      <div className="legal-mini"><span className="online" /> Demo chain online<br />IP records only · no file storage</div>
    </aside>
    <div className="main-area">
      <header><button className="menu-button" onClick={() => setMenuOpen(true)}><Menu /></button><div><p className="eyebrow">ProofMark / {view}</p><h1>{view === "dashboard" ? "Blockchain IP record portal." : views.find(([id]) => id === view)?.[1]}</h1></div><div className="header-user"><span>JS</span><div><strong>Jagdev Singh</strong><small>Creator · Demo account</small></div></div></header>
      <div className="content">{loading ? <div className="loading"><Loader2 /> Loading the simulated ledger…</div> : content}</div>
      <footer>This prototype records IP metadata and SHA-256 fingerprints only; original works stay with their owners. Blockchain registration alone does not establish legal copyright ownership, and this application is not an official copyright registry or legal authority.</footer>
    </div>
    {registerOpen && <Modal title="Create an IP record" onClose={() => setRegisterOpen(false)}>
      <form onSubmit={submitRegistration} className="form-grid">
        <label className="file-input">Hash a work on this device (optional)<input ref={registerFile} type="file" /><span>Local hashing only · max 25 MB · nothing is uploaded or retained</span></label>
        <label>SHA-256 fingerprint (if not selecting a work)<input name="fileHash" maxLength={64} minLength={64} placeholder="64 hexadecimal characters" autoComplete="off" /></label>
        <input name="title" placeholder="Work title" required />
        <select name="ipType" defaultValue="Music"><option>Copyright</option><option>Music</option><option>Photography</option><option>Video</option><option>Literature</option><option>Software</option><option>Artwork</option><option>Research</option><option>Document</option><option>Other</option></select>
        <input name="category" placeholder="Category" defaultValue="Creative work" />
        <textarea name="description" placeholder="Describe this work" />
        <input name="creationDate" type="date" defaultValue="2026-08-12" />
        <input name="country" defaultValue="India" />
        <input name="keywords" placeholder="Keywords, comma separated" />
        <select name="licenseType" defaultValue="Non-exclusive"><option>Non-exclusive</option><option>Commercial</option><option>Exclusive</option><option>Personal</option></select>
        <input name="royaltyPercent" type="number" min="0" max="100" defaultValue="10" />
        <input name="creatorId" type="hidden" value="user-jagdev" readOnly />
        <button className="primary" disabled={busy}>{busy ? "Hashing locally & recording…" : "Register hash-only IP record"}<ArrowRight /></button>
      </form>
    </Modal>}
    {licenseOpen && selectedAsset && <Modal title={`Create a license for ${selectedAsset.title}`} onClose={() => setLicenseOpen(false)}><form onSubmit={createLicense} className="form-grid"><input name="assetId" type="hidden" value={selectedAsset.id} readOnly /><input name="actorId" type="hidden" value="user-jagdev" readOnly /><select name="licenseeId" defaultValue="user-rahul"><option value="user-rahul">Rahul Sharma</option><option value="user-apex">Apex Media Pvt Ltd</option></select><select name="type"><option>Commercial</option><option>Personal</option><option>Exclusive</option><option>Non-exclusive</option><option>Distribution</option><option>Synchronization</option><option>Software License</option></select><input name="price" type="number" min="1" defaultValue="5000" /><input name="royaltyPercent" type="number" min="0" max="100" defaultValue={selectedAsset.royaltyPercent} /><input name="territory" defaultValue="India" /><input name="startDate" type="date" defaultValue="2026-08-12" /><input name="endDate" type="date" defaultValue="2027-08-12" /><textarea name="usageRights" defaultValue="Digital distribution, streaming and promotion" /><input name="commercial" type="hidden" value="true" /><button className="primary" disabled={busy}>Create blockchain license <ArrowRight /></button></form></Modal>}
    {transferOpen && selectedAsset && <Modal title={`Transfer ${selectedAsset.title}`} onClose={() => setTransferOpen(false)}><form onSubmit={transfer} className="form-grid"><input name="assetId" type="hidden" value={selectedAsset.id} readOnly /><input name="actorId" type="hidden" value="user-jagdev" readOnly /><select name="newOwnerId" defaultValue="user-apex"><option value="user-apex">Apex Media Pvt Ltd</option><option value="user-rahul">Rahul Sharma</option><option value="user-soundwave">SoundWave Studios</option></select><input name="price" type="number" min="0" defaultValue="25000" /><textarea name="reason" placeholder="Reason for transfer" defaultValue="Simulated rights acquisition" /><button className="primary" disabled={busy}>Record ownership transfer <ArrowRight /></button></form></Modal>}
    {(notice || error) && <div className={`toast ${error ? "error" : ""}`}><span>{error ? <ShieldAlert /> : <CheckCircle2 />}</span><p>{error || notice}</p><button onClick={() => { setNotice(""); setError(""); }}><X /></button></div>}
  </main>;
}

function DashboardView({ data, user, go, onRegister, onSelectAsset }: { data: Dashboard; user: (id: string) => string; go: (view: string) => void; onRegister: () => void; onSelectAsset: (id: string) => void }) {
  return <section className="page-grid">
    <Hero eyebrow="Blockchain IP record portal" title="Register. Prove. Track rights." text="Create a tamper-evident record for your work. ProofMark anchors its SHA-256 fingerprint and IP metadata; your original file stays on your device." action="Register an IP record" onAction={onRegister} icon={<Fingerprint />} />
    <div className="metric-grid"><Metric label="IP records" value={String(data.stats.assets)} icon={<Fingerprint />} /><Metric label="Active licenses" value={String(data.stats.licenses)} icon={<ReceiptText />} /><Metric label="Royalty revenue" value={currency(data.stats.revenue)} icon={<BadgeIndianRupee />} /><Metric label="Chain transactions" value={String(data.stats.transactions)} icon={<GitBranch />} /></div>
    <div className="content-grid">
      <div className="panel table-panel"><div className="panel-head"><div><h2>Recent IP records</h2><p>Registered works, their fingerprints, and current owners.</p></div><button className="text-button" onClick={() => go("assets")}>View all <ArrowRight /></button></div><div className="table-wrap"><table><thead><tr><th>Work</th><th>SHA-256 fingerprint</th><th>Block</th><th>Owner</th></tr></thead><tbody>{data.assets.slice(0, 5).map((asset) => <tr key={asset.id} onClick={() => onSelectAsset(asset.id)}><td><strong>{asset.title}</strong><small>{asset.ipType} · {asset.registrationId}</small></td><td className="mono">{short(asset.fileHash)}</td><td className="mono">#{asset.blockIndex}</td><td>{user(asset.currentOwnerId)}</td></tr>)}</tbody></table></div></div>
      <div className="panel lifecycle"><div className="panel-head"><div><h2>How the record is anchored</h2><p>Proof without storing the original work.</p></div><Landmark /></div>{["Select work on your device", "Hash locally in browser", "Create IP record", "Build Merkle root", "Anchor linked block", "Track rights history"].map((step, index) => <div className="flow-step" key={step}><span>{index + 1}</span><div><strong>{step}</strong><p>{index < 2 ? "The work stays in your browser; only its fingerprint is submitted." : index === 5 ? "Ownership and licensing events remain inspectable." : "The IP record is committed to the simulated ledger."}</p></div></div>)}</div>
    </div>
    <div className="audit-bar"><Activity /><div><strong>Latest audit events</strong><span>{data.auditEvents.slice(0, 3).map((event) => event.detail).join(" · ")}</span></div><button className="text-button" onClick={() => go("transactions")}>View audit trail <ArrowRight /></button></div>
  </section>;
}

function Hero({ eyebrow, title, text, action, onAction, icon }: { eyebrow: string; title: string; text: string; action?: string; onAction?: () => void; icon: ReactNode }) { return <section className="hero"><div><p className="eyebrow">{eyebrow}</p><h2>{title}</h2><p>{text}</p>{action && <button className="primary" onClick={onAction}>{action}<ArrowRight /></button>}</div><div className="hero-icon">{icon}<span>SHA-256<br />LINKED LEDGER</span></div></section>; }
function Metric({ label, value, icon }: { label: string; value: string; icon: ReactNode }) { return <article className="metric"><div>{icon}</div><small>{label}</small><strong>{value}</strong><span>Live prototype data</span></article>; }
function Status({ children, ok }: { children: ReactNode; ok?: boolean }) { return <span className={`status ${ok === false ? "bad" : ""}`}><i />{children}</span>; }
function HashLine({ label, value, onCopy }: { label: string; value: string; onCopy: HashCopy }) { return <div className="hash-line"><small>{label}</small><button onClick={() => { void onCopy(value); }} title="Copy full hash"><code>{short(value)}</code><Copy /></button></div>; }
function Workflow() { return <div className="workflow">{["IP DETAILS", "LOCAL HASH", "RECORD", "TRANSACTION", "BLOCK", "CHAIN"].map((item, index) => <div key={item}><span>{item}</span>{index < 5 && <ArrowRight />}</div>)}</div>; }
function InfoCard({ title, items }: { title: string; items: string[] }) { return <section className="info-card"><ShieldCheck /><div><h2>{title}</h2>{items.map((item) => <p key={item}>• {item}</p>)}</div></section>; }
function RoyaltyStrip({ data }: { data: Dashboard }) { const creator = data.royalties.filter((item) => item.kind === "CREATOR").reduce((sum, item) => sum + item.amount, 0); const collaborator = data.royalties.filter((item) => item.kind === "COLLABORATOR").reduce((sum, item) => sum + item.amount, 0); return <section className="royalty-strip"><BadgeIndianRupee /><div><p className="eyebrow">Royalty engine</p><h2>Creator {currency(creator)} <span>→</span> Collaborator {currency(collaborator)} <span>→</span> Platform fee is recorded separately</h2></div></section>; }
function AssetDetail({ asset, data, user, licenses, onCreateLicense, onTransfer, onCertificate, onCopy }: { asset: Asset; data: Dashboard; user: (id: string) => string; licenses: License[]; onCreateLicense: () => void; onTransfer: () => void; onCertificate: () => void; onCopy: HashCopy }) { const block = data.blocks.find((item) => item.index === asset.blockIndex); const transfers = data.ownershipTransfers.filter((item) => item.assetId === asset.id); const assetRoyalties = data.royalties.filter((item) => item.assetId === asset.id); return <article className="asset-detail"><div className="detail-top"><div><p className="eyebrow">{asset.registrationId}</p><h2>{asset.title}</h2><p>{asset.description}</p></div><Status>REGISTERED</Status></div><div className="button-row"><button className="secondary" onClick={onCertificate}><ReceiptText /> Print certificate</button><button className="secondary" onClick={onCreateLicense}>Create license</button><button className="secondary" onClick={onTransfer}>Transfer ownership</button></div><div className="detail-grid"><section><h3>IP record</h3><dl><dt>Creator</dt><dd>{user(asset.creatorId)}</dd><dt>Current owner</dt><dd>{user(asset.currentOwnerId)}</dd><dt>Original work</dt><dd>Not retained — fingerprint only</dd><dt>Type</dt><dd>{asset.ipType} · {asset.country}</dd></dl></section><section><h3>Blockchain proof</h3><HashLine label="SHA-256 fingerprint" value={asset.fileHash} onCopy={onCopy} /><HashLine label="Transaction" value={asset.registrationTransactionId} onCopy={onCopy} /><HashLine label="Block hash" value={block?.hash || ""} onCopy={onCopy} /><p className="block-note">Block #{asset.blockIndex} · previous {short(block?.previousHash)}</p></section><section><h3>Ownership history</h3><div className="timeline"><p><strong>{format(asset.registeredAt)}</strong>{user(asset.creatorId)} — original creator</p>{transfers.map((transfer) => <p key={transfer.timestamp}><strong>{format(transfer.timestamp)}</strong>{user(transfer.newOwnerId)} — {transfer.reason}</p>)}</div></section><section><h3>Licenses & royalties</h3>{licenses.map((license) => <p className="license-line" key={license.id}><strong>{license.type}</strong>{license.status} · {currency(license.price)} · {license.territory}</p>)}{assetRoyalties.length > 0 && <p className="license-line"><strong>Royalty events</strong>{assetRoyalties.length} payout records in the chain</p>}{!licenses.length && !assetRoyalties.length && <p className="muted">No licenses have been created yet.</p>}</section></div></article>; }
function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) { return <div className="modal-backdrop" role="dialog" aria-modal="true"><section className="modal"><div className="modal-head"><h2>{title}</h2><button onClick={onClose}><X /></button></div>{children}</section></div>; }

function BlockchainExplorer({ blocks, validation, assets, busy, onRecover, onCopy }: { blocks: Block[]; validation: Dashboard["validation"]; assets: Asset[]; busy: boolean; onRecover: () => void; onCopy: HashCopy }) {
  const root = validation.rootCause;
  const rootAssetId = blocks.find((block) => block.index === root?.blockIndex)?.transactions[0]?.assetId;
  const rootAsset = assets.find((asset) => asset.id === rootAssetId);
  const detail = root?.problems[0];
  return <section className="page-grid">
    <Hero eyebrow="Simulated blockchain explorer" title="Inspect each linked block." text="New registration and verification blocks are valid normal state changes. The validator only flags stored historical inconsistencies, broken links, or invalid transactions." icon={<Blocks />} />
    {!validation.valid && root ? <section className="blockchain-failure"><ShieldAlert /><div><p className="eyebrow">Blockchain integrity failure</p><h2>Root Cause: Block #{root.blockIndex}</h2><p>{detail?.code.replaceAll("_", " ")} — {detail?.message}</p><div className="failure-meta"><span>Node: NODE-LOCAL</span><span>Asset: {rootAsset?.title ?? "Ledger event"}</span><span>Affected descendants: {validation.downstreamInvalidBlocks.length ? validation.downstreamInvalidBlocks.map((index) => `#${index}`).join(", ") : "None"}</span></div><HashLine label="Stored hash" value={root.storedHash} onCopy={onCopy} /><HashLine label="Calculated hash" value={root.calculatedHash} onCopy={onCopy} /></div><div className="button-row"><button className="primary" disabled={busy} onClick={onRecover}><RefreshCcw /> Recover blockchain</button></div></section> : <div className="chain-status"><Status ok={validation.valid}>{validation.valid ? "VALID — ALL LINKS VERIFIED" : "INVALID — TAMPERING DETECTED"}</Status><span>{blocks.length} blocks</span><span>Each appended verification event was validated normally.</span></div>}
    <div className="block-list">{[...blocks].reverse().map((block) => { const check = validation.blocks.find((item) => item.blockIndex === block.index); const status = check?.status ?? "VALID"; const statusText = status === "ROOT_CAUSE" ? "ROOT CAUSE" : status === "CASCADE" ? `CASCADE FROM #${check?.rootCauseBlock}` : "VALID"; return <article className={`block-card block-${status.toLowerCase()}`} key={block.index}><div className="block-top"><div><p className="eyebrow">{block.index === 0 ? "Genesis block" : `Block #${block.index}`}</p><h2>{format(block.timestamp)}</h2></div><Status ok={status === "VALID"}>{statusText}</Status></div><div className="hash-grid"><HashLine label="Previous hash" value={block.previousHash} onCopy={onCopy} /><HashLine label="Block hash" value={block.hash} onCopy={onCopy} /><HashLine label="Merkle root" value={block.merkleRoot} onCopy={onCopy} /><div><small>Proof of work</small><strong>nonce {block.nonce.toLocaleString()} · {block.miningTimeMs} ms</strong></div></div>{status !== "VALID" && <div className="block-problems">{check?.problems.map((problem) => <p key={problem.code}><strong>{problem.code}</strong> — {problem.message}</p>)}</div>}<div className="tx-pills">{block.transactions.length ? block.transactions.map((tx) => <span key={tx.id}>{tx.type.replaceAll("_", " ")} · {tx.id}</span>) : <span>Chain initialized</span>}</div></article>; })}</div>
  </section>;
}

function LedgerIntegrityLab({ validation, busy, onAudit, onRecover, onCopy }: { validation: Dashboard["validation"]; busy: boolean; onAudit: () => void; onRecover: () => void; onCopy: HashCopy }) {
  const root = validation.rootCause;
  const cause = root?.problems[0];
  return <section className="page-grid">
    <Hero eyebrow="Blockchain proof validation" title="Audit the IP record chain." text="Recalculate transaction hashes, Merkle roots, block hashes, and previous-block links. This audit checks ledger records only; it never reads or stores work files." icon={<ShieldCheck />} />
    <div className={`integrity-card ${validation.valid ? "valid" : "invalid"}`}>
      <div>{validation.valid ? <ShieldCheck /> : <ShieldAlert />}</div>
      <div><p className="eyebrow">Ledger status</p><h2>{validation.valid ? "VALID — ALL LINKED BLOCKS VERIFIED" : `INVALID — ROOT CAUSE: BLOCK #${root?.blockIndex ?? "?"}`}</h2><p>{validation.valid ? "All IP registration records, transaction fingerprints, Merkle roots, and linked block hashes are consistent." : cause?.message ?? validation.errors[0]?.reason}</p>
        {!validation.valid && root && <><HashLine label="Stored hash" value={root.storedHash} onCopy={onCopy} /><HashLine label="Calculated hash" value={root.calculatedHash} onCopy={onCopy} /></>}
        {!validation.valid && <p className="block-note">Affected descendant blocks: {validation.downstreamInvalidBlocks.length ? validation.downstreamInvalidBlocks.map((index) => `#${index}`).join(", ") : "None"}</p>}
      </div>
    </div>
    <div className="button-row"><button className="secondary" disabled={busy} onClick={onAudit}>{busy ? "Checking ledger…" : "Run read-only ledger audit"}</button>{!validation.valid && <button className="primary" disabled={busy} onClick={onRecover}><RefreshCcw /> Recover blockchain</button>}</div>
    <InfoCard title="Hash-only IP records" items={["The original work stays with its owner; ProofMark never stores a copy.", "Only IP metadata and a SHA-256 fingerprint are anchored in the ledger.", "Registration creates a verifiable record, but does not establish legal ownership or replace official copyright registration."]} />
  </section>;
}

function NodeNetworkView({ network, events, selectedNodeId, browserNodeId, busy, onSelectNode, onVerify, onDiverge, onRestore, onRegister, onCopy }: { network: NetworkState; events: SecurityEvent[]; selectedNodeId: string; browserNodeId: string; busy: boolean; onSelectNode: (id: string) => void; onVerify: () => void; onDiverge: () => void; onRestore: () => void; onRegister: () => void; onCopy: HashCopy }) {
  const selected = network.nodes.find((node) => node.nodeId === selectedNodeId);
  const compromised = network.compromisedNodes > 0;
  return <section className="page-grid">
    <Hero eyebrow="Simulated distributed network" title="Replicas agree before a state is trusted." text="This educational prototype models replication and majority consensus. It is not a production public blockchain or peer-to-peer network." icon={<Network />} />
    <div className="network-stat-grid"><Metric label="Connected nodes" value={String(network.totalNodes)} icon={<Server />} /><Metric label="Healthy nodes" value={`${network.healthyNodes} / ${network.totalNodes}`} icon={<ShieldCheck />} /><Metric label="Consensus" value={`${network.agreement} / ${network.totalNodes}`} icon={<GitBranch />} /><Metric label="Network state" value={network.networkState} icon={<Database />} /></div>
    <section className={`network-summary ${compromised ? "network-alert" : ""}`}><div><p className="eyebrow">Canonical ledger</p><h2>{compromised ? "DATABASE RECORD COMPROMISED" : "SYNCHRONIZED — CONSENSUS ACHIEVED"}</h2><p>{compromised ? `${network.compromisedNodes} node is rejected because its deterministic state hash differs from the canonical majority.` : `Quorum requirement: ${network.requiredAgreement}. Matching replicas establish the accepted state.`}</p></div><HashLine label="Canonical state hash" value={network.canonicalStateHash} onCopy={onCopy} /><button className="primary" disabled={busy} onClick={onVerify}>Run network integrity check</button></section>
    <section className="panel table-panel"><div className="panel-head"><div><h2>Replica comparison</h2><p>Each simulated node maintains a ledger snapshot and deterministic state hash.</p></div><Status ok={!compromised}>{compromised ? "ALERT" : "SYNCHRONIZED"}</Status></div><div className="table-wrap"><table><thead><tr><th>Node</th><th>Status</th><th>Height</th><th>Latest block</th><th>State hash</th><th>Consensus</th></tr></thead><tbody>{network.nodes.map((node) => <tr key={node.id} className={node.nodeId === selectedNodeId ? "selected" : ""} onClick={() => onSelectNode(node.nodeId)}><td><strong>{node.nodeId}</strong><small>{node.nodeId === browserNodeId ? "This browser node" : "Simulated ledger replica"}</small></td><td><Status ok={node.status === "HEALTHY"}>{node.status}</Status></td><td>#{node.chainHeight}</td><td className="mono">{short(node.latestBlockHash)}</td><td className="mono">{short(node.stateHash)}</td><td><Status ok={node.consensus === "AGREE"}>{node.consensus}</Status></td></tr>)}</tbody></table></div></section>
    <section className="node-test-grid"><div className="panel node-test"><div className="panel-head"><div><p className="eyebrow">Development only</p><h2>Node Integrity Test</h2></div><ShieldAlert /></div><p>Create a divergent blockchain/database record on one replica. This never changes the canonical ledger.</p><label className="select-label">Select node<select value={selectedNodeId} onChange={(event) => onSelectNode(event.target.value)}>{network.nodes.map((node) => <option key={node.id} value={node.nodeId}>{node.nodeId}</option>)}</select></label><div className="button-row"><button className="danger" disabled={busy} onClick={onDiverge}>Create divergent state</button><button className="secondary" disabled={busy} onClick={onVerify}>Run integrity check</button>{selected && selected.status !== "HEALTHY" && <button className="primary" disabled={busy} onClick={onRestore}><RefreshCcw /> Restore node</button>}</div></div><div className="panel your-node"><div className="panel-head"><div><p className="eyebrow">Your node</p><h2>{browserNodeId || "Creating identity..."}</h2></div><Server /></div><p>Browser identity is stored only for this session environment. The backend's canonical ledger remains authoritative.</p><div className="button-row"><Status ok={network.nodes.some((node) => node.nodeId === browserNodeId)}> {network.nodes.some((node) => node.nodeId === browserNodeId) ? "CONNECTED" : "NOT REGISTERED"}</Status><button className="secondary" disabled={busy || network.nodes.some((node) => node.nodeId === browserNodeId)} onClick={onRegister}>Register this browser node</button></div></div></section>
    <SecurityEvents events={events.slice(0, 8)} onCopy={onCopy} />
  </section>;
}

function SecurityEvents({ events, onCopy }: { events: SecurityEvent[]; onCopy: HashCopy }) { return <section className="security-events"><div className="panel-head"><div><p className="eyebrow">Persistent security history</p><h2>Security events</h2></div><ShieldAlert /></div>{events.length ? <div className="event-list">{events.map((event) => <article key={event.id} className={event.status === "RECOVERED" ? "event recovered" : "event"}><div><Status ok={event.status === "RECOVERED"}>{event.status}</Status><strong>{event.type.replaceAll("_", " ")}</strong><p>{event.description}</p><small>{format(event.timestamp)}{event.nodeId ? ` · ${event.nodeId}` : ""}</small></div><div>{event.expectedHash && <HashLine label="Expected" value={event.expectedHash} onCopy={onCopy} />}{event.detectedHash && <HashLine label="Detected" value={event.detectedHash} onCopy={onCopy} />}{event.resolution && <p className="event-resolution">{event.resolution}</p>}</div></article>)}</div> : <div className="empty-events">No security events have been recorded. Verified and recovery events will persist here.</div>}</section>; }

function NetworkDashboardCard({ network, events, go }: { network: NetworkState; events: SecurityEvent[]; go: (view: string) => void }) { return <section className={`dashboard-network ${network.compromisedNodes ? "network-alert" : ""}`}><div><p className="eyebrow">Network integrity</p><h2>{network.compromisedNodes ? "Network integrity alert" : "Prototype distributed ledger synchronized"}</h2><p>{network.compromisedNodes ? `${network.compromisedNodes} node is reporting a state different from the canonical network.` : `${network.agreement} / ${network.totalNodes} nodes agree. The blockchain and replica state are valid.`}</p></div><div className="network-kpis"><span><strong>{network.totalNodes}</strong>Connected nodes</span><span><strong>{network.healthyNodes}</strong>Healthy nodes</span><span><strong>{network.compromisedNodes}</strong>Compromised</span><span><strong>{network.agreement}/{network.totalNodes}</strong>Consensus</span></div><div className="button-row"><Status ok={!network.compromisedNodes && network.consensusAchieved}>{network.networkState}</Status><button className="secondary" onClick={() => go("network")}>Inspect node network <ArrowRight /></button></div>{events.some((event) => event.status === "OPEN") && <small className="security-note">Security event recorded — recovery actions remain visible in the audit history.</small>}</section>; }
