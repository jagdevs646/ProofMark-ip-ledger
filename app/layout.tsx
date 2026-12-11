import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "ProofMark | IP Integrity Ledger", description: "A simulated distributed ledger for intellectual-property registration and integrity verification" };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
