# ProofMark — simulated IP ledger

ProofMark is a full-stack educational prototype for blockchain-inspired intellectual-property registration, file integrity, replicated ledgers, consensus, and recovery. It never connects to Ethereum, wallets, cryptocurrency, a public blockchain, or real payment rails.

> This prototype demonstrates blockchain-based registration, verification, licensing and ownership tracking. Blockchain registration alone does not establish legal copyright ownership, and this application is not an official copyright registry or legal authority.

## Start locally

```powershell
cd "C:\Users\jagde\OneDrive\Documents\ChatGPT\Blockchain"
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). One Next.js process serves both the React frontend and backend API routes.

Run the production build or the isolated end-to-end test suite with:

```powershell
npm run build
npm test
```

`npm test` starts a temporary isolated app storage area, so it does not alter your normal ledger or uploads.

## Persistence and storage

The default provider writes durable prototype state locally:

```text
storage/
  ledger.json              registered assets, blocks, transactions, licenses
  node-network.json        simulated node replicas and canonical state
  security-events.json     persistent detection and recovery history
  uploads/                 primary file copies
  backups/                 independently verified backup copies
```

When a work is registered, the original bytes are stored in both `uploads/` and `backups/`; the SHA-256 hash is written to the blockchain record. The Integrity Lab reads the actual primary bytes again, hashes them, and compares that fresh result to the registered fingerprint. It never relies on the filename or file size.

The backup is not blindly trusted: it is eligible for restoration only when its newly calculated hash also matches the canonical registered fingerprint.

`PROOFMARK_STORAGE_DIR` can point the app at a different storage root for testing or an isolated environment. `PROOFMARK_ENABLE_INTEGRITY_TESTS=true` enables the development-only file-divergence endpoint outside `next dev`.

## Integrity Lab

Use **Integrity Lab** to select a registered work and click **Verify Work Integrity**.

- Matching bytes show `FILE INTEGRITY VERIFIED`.
- Changed bytes show `FILE INTEGRITY FAILED`.
- A missing primary file shows `FILE NOT FOUND`.
- **Restore verified copy** appears only when the backup independently matches the blockchain fingerprint. The recovery and the original security event remain in persistent security history.

The seeded `Jammu Nights` work includes physical primary and backup demo copies so this can be demonstrated immediately on a fresh run.

## Simulated node network

The **Node Network** page is explicitly labeled a **simulated distributed ledger / consensus prototype**. It starts with five replicas (`NODE-A` through `NODE-E`) and calculates a deterministic state hash from blocks, transactions, asset fingerprints, ownership, and licenses.

The network groups equal state hashes, requires a simple majority quorum, and selects the majority snapshot as canonical. A divergent replica displays the exact message:

```text
DATABASE RECORD COMPROMISED
```

The controlled **Node Integrity Test** can create a divergent state on a selected replica. A network check identifies it without trusting that node's local record. **Restore node** copies the canonical majority snapshot back to the affected replica and records the state progression:

```text
COMPROMISED → RECOVERING → RECOVERED → HEALTHY
```

You can optionally register the current browser's generated logical node ID. This does not claim that another browser is a real peer-to-peer blockchain node; it models an application-backed replica identity only.

## Architecture

```text
Next.js UI + route handlers
  ├─ lib/storage.ts       primary and backup local file providers
  ├─ lib/integrity.ts     fresh file re-hash and verified backup recovery
  ├─ lib/blockchain.ts    SHA-256, Merkle roots, proof-of-work, chain validation
  ├─ lib/ledger.ts        assets, blocks, licensing, royalties, ownership
  ├─ lib/network.ts       replicas, quorum consensus, canonical-node recovery
  └─ lib/security.ts      persistent security-event audit history
```

Blocks contain fingerprints and metadata, not the original uploaded bytes. The mining difficulty is intentionally low (`000`) so the demonstration remains responsive.

## API surface

Core endpoints:

- `POST /api/ip/register`, `POST /api/ip/upload`, `POST /api/ip/verify`
- `POST /api/integrity/verify`, `POST /api/integrity/restore`
- `GET|POST /api/nodes`, `POST /api/nodes/register`
- `GET /api/nodes/:id/state`, `POST /api/nodes/:id/sync`
- `GET|POST /api/network/consensus`, `POST /api/network/verify`
- `POST /api/network/diverge`, `POST /api/network/restore`
- `GET /api/security-events`, `GET /api/blockchain`, `GET /api/transactions`

The divergence endpoint is a controlled development test, not the main integrity workflow.

## Database setup

The application uses PostgreSQL so the ledger and network state persist across Vercel function instances. For local development, start the included PostgreSQL service with Docker Compose, then set `DATABASE_URL` from `.env.example`.

```powershell
docker compose up -d db
npx prisma db push
npm run dev
```

Vercel deployments run `prisma db push` before the Next.js build. Add `DATABASE_URL` in the Vercel project's Settings → Environment Variables as a PostgreSQL connection string, and enable it for the environments you deploy (Production and Preview as needed). Do not use a SQLite `file:` URL for deployment. Add `BLOB_READ_WRITE_TOKEN` there as well if you use IP uploads or file recovery. These values must be configured in Vercel; they are intentionally not stored in `vercel.json` or the repository. Redeploy after changing environment variables.

For a real production system, add authentication and authorization, malware scanning, encrypted object storage, backup retention, rate limiting, background jobs, legal workflows, and an audited distributed-ledger provider. This prototype demonstrates the principles—not the security guarantees—of a mature public blockchain.
