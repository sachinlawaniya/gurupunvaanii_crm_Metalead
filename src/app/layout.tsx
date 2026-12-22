import type { Metadata } from "next";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { AppShell } from "@/components/AppShell";

const jakartaSans = Plus_Jakarta_Sans({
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
  title: "Guru Punvaanii LeadCRM | Meta Ads & StrategicERP Hub",
  description:
    "Executive Meta Lead Ads ingestion, Form Mapping, StrategicERP sync, Analytics & CAPI CRM feedback platform.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${jakartaSans.variable} ${jetbrainsMono.variable}`}>
      <body className="antialiased selection:bg-[#FFF5E8] selection:text-[#B8660C]">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
