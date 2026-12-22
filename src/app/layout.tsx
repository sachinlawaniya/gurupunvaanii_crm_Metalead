import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { AppShell } from "@/components/AppShell";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "LeadFlow by Guru Punvaanii | Meta Ads & StrategicERP",
  description:
    "Centralized Meta Lead Ads ingestion, Form Mapping, StrategicERP sync, Executive Reports & CAPI feedback platform.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="antialiased selection:bg-[#FFF5E8] selection:text-[#7A5424]">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
