# ProofMark — blockchain IP record portal

ProofMark is an educational prototype for recording intellectual-property metadata, SHA-256 fingerprints, ownership events, and licenses in a simulated blockchain ledger. It does not connect to Ethereum, wallets, cryptocurrency, a public blockchain, or real payment rails.

> ProofMark records evidence and history; it is not an official copyright registry and does not establish legal copyright ownership.

## File privacy model

ProofMark does not upload or retain original work files. If a user selects a work during registration or verification, the browser computes its SHA-256 fingerprint locally with the Web Crypto API. The browser sends only the 64-character fingerprint and IP-record metadata to the server. The file bytes, original filename, and MIME type are not sent to the backend.

The PostgreSQL database stores IP metadata, the fingerprint, transactions, linked blocks, ownership/license history, and audit events. No file uploads, stored copies, backups, or restore operations are part of the active application. The upload endpoint returns `410 Gone`; the retired file-integrity endpoints also return `410 Gone`.

Legacy `FileRecord` schema fields are retained temporarily for compatibility with existing databases; current routes do not read or write them. This code update does not delete files that an earlier version may already have placed in local storage or a Vercel Blob bucket. Those need a separate, explicitly approved cleanup.

## Start locally

```powershell
cd "C:\Users\jagde\OneDrive\Documents\ChatGPT\Blockchain"
npm install
docker compose up -d db
npx prisma db push
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). One Next.js process serves both the UI and backend API routes.

Run checks with:

```powershell
npx tsc --noEmit
npm run build
npm test
```

## Main flows

### Register an IP record

Optionally select a work (up to 25 MB) for local browser hashing, or paste its existing 64-character SHA-256 fingerprint. Submit the IP title, description, type, creator, rights metadata, and fingerprint; the backend records those values in the ledger without receiving the file.

### Verify a work

The browser hashes the selected work locally and sends only the resulting SHA-256 fingerprint. The registry reports whether that exact fingerprint is present. Hash matching verifies byte identity only; it is not a legal ownership determination.

### Audit the ledger and network

The Blockchain and Ledger Audit pages recalculate transaction hashes, Merkle roots, block hashes, and previous-block links. The Node Network page demonstrates simulated replicas and majority consensus. These are ledger-record demonstrations; there is no file storage or file recovery.

## Database setup

The application uses PostgreSQL so IP records and ledger state persist across Vercel function instances. For local development, start the included PostgreSQL service with Docker Compose, set `DATABASE_URL` from `.env.example`, and run `npx prisma db push`.

Vercel deployments run `prisma db push` before the Next.js build. Configure `DATABASE_URL` in the Vercel project settings as a PostgreSQL connection string for each environment you deploy. No Blob token is needed by the current application.

## Prototype limitations

The network and blockchain are simulated, the account is a demo identity, and marketplace values are not real payments. A production registry would need authentication, access controls, a public verification design, legal workflows, and a genuinely distributed ledger.
