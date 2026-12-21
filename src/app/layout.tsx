import type { Metadata } from "next";
import "./globals.css";
import { AppShell } from "@/components/AppShell";

export const metadata: Metadata = {
  title: "Meta Ads Lead Dashboard & Parallel ERP Sync",
  description:
    "Real-time Meta Leadgen Webhook ingestion, parallel ERP sync, and Meta Conversions API (CAPI for CRM) feedback loop.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
