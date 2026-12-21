"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, BarChart3, FileSpreadsheet, GitMerge, LayoutDashboard, ShieldCheck, AlertTriangle, LogOut } from "lucide-react";

interface HealthSummary {
  ok: boolean;
  metaConnected: boolean;
  loggedInUser: {
    id: string;
    metaUserName: string | null;
    healthStatus: "HEALTHY" | "EXPIRING_SOON" | "EXPIRED" | "INVALID";
    daysRemaining: number | null;
  } | null;
  connections: Array<{
    id: string;
    metaUserName: string | null;
    healthStatus: "HEALTHY" | "EXPIRING_SOON" | "EXPIRED" | "INVALID";
    daysRemaining: number | null;
  }>;
}

const NAV_ITEMS = [
  { href: "/", label: "Lead Dashboard", icon: LayoutDashboard },
  { href: "/form-mapping", label: "Form Mapping", icon: FileSpreadsheet },
  { href: "/reports", label: "Reports", icon: BarChart3 },
  { href: "/mappings", label: "Assign & Mapping", icon: GitMerge },
  { href: "/monitoring", label: "Logs & Reconciliation", icon: Activity },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [health, setHealth] = useState<HealthSummary | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/meta/health")
      .then((res) => res.json())
      .then((data: HealthSummary) => {
        if (active) setHealth(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [pathname]);

  const primaryConn = health?.loggedInUser ?? health?.connections?.[0];
  const isHealthy = health?.metaConnected && primaryConn?.healthStatus !== "EXPIRING_SOON";

  const handleLogout = async () => {
    await fetch("/api/meta/oauth/logout", { method: "POST" });
    window.location.href = "/mappings";
  };

  return (
    <div className="min-h-screen bg-[#F9F8F6] text-[#2E3133]">
      <header className="sticky top-0 z-30 border-b border-[#E5E0D5] bg-white shadow-xs">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-2.5">
          <div className="flex items-center gap-6">
            <Link href="/" className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/guru-punvaanii-logo.png"
                alt="Guru Punvaanii - Fair Policy | Fair Property"
                className="h-11 w-auto object-contain"
              />
              <div className="hidden border-l border-[#E5E0D5] pl-3 sm:block">
                <div className="text-xs font-semibold uppercase tracking-wider text-[#B6893B]">
                  Meta Ads Lead Hub
                </div>
                <div className="text-[11px] text-[#666A6E]">
                  Parallel ERP &amp; CAPI Sync
                </div>
              </div>
            </Link>

            <nav className="flex items-center gap-1.5">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                      active
                        ? "border border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C]"
                        : "text-[#585C60] hover:bg-[#F4F1EA] hover:text-[#2E3133]"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            {health && (
              <Link
                href={health.metaConnected ? "/mappings" : "/login"}
                className={`flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${
                  isHealthy
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C]"
                }`}
              >
                {isHealthy ? (
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 text-[#D97D16]" />
                )}
                <span>
                  {!health.metaConnected
                    ? "Connect Facebook"
                    : primaryConn?.metaUserName
                      ? `${primaryConn.metaUserName} (${primaryConn.daysRemaining !== null ? `${primaryConn.daysRemaining}d` : primaryConn.healthStatus})`
                      : `Meta ${primaryConn?.healthStatus ?? "Connected"}`}
                </span>
              </Link>
            )}
            {health?.loggedInUser && (
              <button
                onClick={() => void handleLogout()}
                title="Switch Facebook Account"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCD6CA] bg-[#F9F8F6] px-2.5 py-1 text-xs font-medium text-[#4B4F53] hover:bg-[#EFECE4] hover:text-[#2E3133]"
              >
                <LogOut className="h-3.5 w-3.5" />
                Switch Account
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-6">{children}</main>
    </div>
  );
}
