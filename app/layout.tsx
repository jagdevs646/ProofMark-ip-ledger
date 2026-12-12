import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "ProofMark | Blockchain IP Records", description: "A hash-only intellectual-property record portal with browser-side fingerprinting and a simulated blockchain ledger" };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
