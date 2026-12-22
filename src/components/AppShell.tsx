"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  ChevronRight,
  FileSpreadsheet,
  GitMerge,
  LayoutDashboard,
  LogOut,
  Menu,
  ShieldCheck,
  X,
} from "lucide-react";

interface HealthSummary {
  ok: boolean;
  services?: {
    database?: string;
    redis?: string;
  };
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

const PRIMARY_NAV = [
  {
    href: "/",
    label: "Lead Dashboard",
    sub: "Live funnel & CRM sync",
    icon: LayoutDashboard,
  },
  {
    href: "/form-mapping",
    label: "Form Mapping",
    sub: "Meta forms → ERP map",
    icon: FileSpreadsheet,
  },
  {
    href: "/reports",
    label: "Reports & Deck",
    sub: "Charts, Pivot & exports",
    icon: BarChart3,
  },
];

const OPS_NAV = [
  {
    href: "/mappings",
    label: "Meta OAuth & Fields",
    sub: "Pages, tokens & schema",
    icon: GitMerge,
  },
  {
    href: "/monitoring",
    label: "Logs & Reconciliation",
    sub: "Webhooks, API & DLQ",
    icon: Activity,
  },
];

const PAGE_TITLES: Record<string, { title: string; badge: string }> = {
  "/": { title: "Lead Operations Center", badge: "Live Pipeline" },
  "/form-mapping": { title: "ERP Form Mapping", badge: "Meta → StrategicERP" },
  "/reports": { title: "Executive Reports & Analytics", badge: "BI & Visual Deck" },
  "/mappings": { title: "Meta OAuth & Field Mapper", badge: "System Setup" },
  "/monitoring": { title: "System Health & Logs", badge: "Diagnostics" },
  "/login": { title: "Meta Business Authentication", badge: "OAuth Vault" },
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [health, setHealth] = useState<HealthSummary | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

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

  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  const primaryConn = health?.loggedInUser ?? health?.connections?.[0];
  const isHealthy = health?.metaConnected && primaryConn?.healthStatus !== "EXPIRING_SOON";
  const pageMeta = PAGE_TITLES[pathname] ?? { title: "LeadCRM Workspace", badge: "CRM" };

  const handleLogout = async () => {
    await fetch("/api/meta/oauth/logout", { method: "POST" });
    window.location.href = "/mappings";
  };

  const renderNavSection = (
    heading: string,
    items: Array<{
      href: string;
      label: string;
      sub: string;
      icon: React.ComponentType<{ className?: string }>;
    }>
  ) => (
    <div className="space-y-1">
      <div className="px-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-[#8C8474]">
        {heading}
      </div>
      {items.map((item) => {
        const Icon = item.icon;
        const active = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`group flex items-center justify-between rounded-xl px-3 py-2.5 transition-all ${
              active
                ? "border border-[#F0CFA3] bg-[#FFF5E8] shadow-[0_1px_2px_rgba(217,125,22,0.08)]"
                : "border border-transparent hover:bg-[#F4F1EA]"
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors ${
                  active
                    ? "bg-[#D97D16] text-white shadow-xs"
                    : "bg-[#F4EFE4] text-[#585C60] group-hover:bg-[#EAE3D2] group-hover:text-[#2E3133]"
                }`}
              >
                <Icon className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div
                  className={`truncate text-xs font-semibold ${
                    active ? "text-[#B8660C]" : "text-[#2E3133]"
                  }`}
                >
                  {item.label}
                </div>
                <div className="truncate text-[10px] text-[#787D82]">{item.sub}</div>
              </div>
            </div>
            {active && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#D97D16]" />}
          </Link>
        );
      })}
    </div>
  );

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-white">
      <div>
        {/* Brand Header */}
        <div className="border-b border-[#E5E0D5] px-4 py-4">
          <Link href="/" className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/guru-punvaanii-logo.png"
              alt="Guru Punvaanii - Fair Policy | Fair Property"
              className="h-10 w-auto object-contain"
            />
            <div className="border-l border-[#E5E0D5] pl-3">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#B6893B]">
                LeadCRM Hub
              </div>
              <div className="text-[10px] font-medium text-[#666A6E]">
                Meta &amp; StrategicERP
              </div>
            </div>
          </Link>
        </div>

        {/* Navigation Links */}
        <nav className="space-y-5 px-3 py-5">
          {renderNavSection("Workspace", PRIMARY_NAV)}
          {renderNavSection("Integrations & Ops", OPS_NAV)}
        </nav>
      </div>

      {/* Bottom Connection & Status Card */}
      <div className="border-t border-[#E5E0D5] bg-[#FAF8F3] p-3.5 space-y-2.5">
        {health && (
          <Link
            href={health.metaConnected ? "/mappings" : "/login"}
            className={`flex items-center gap-2.5 rounded-xl border p-2.5 text-xs transition-colors ${
              isHealthy
                ? "border-emerald-200 bg-emerald-50/80 text-emerald-900 hover:bg-emerald-50"
                : "border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C] hover:bg-[#FDE6C4]"
            }`}
          >
            {isHealthy ? (
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#D97D16]" />
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold">
                {!health.metaConnected
                  ? "Connect Facebook"
                  : primaryConn?.metaUserName ?? "Meta Connected"}
              </div>
              <div className="text-[10px] opacity-80">
                {health.metaConnected && primaryConn?.daysRemaining !== null
                  ? `Token valid • ${primaryConn?.daysRemaining}d left`
                  : health.metaConnected
                    ? `Status: ${primaryConn?.healthStatus ?? "Active"}`
                    : "Click to authorize"}
              </div>
            </div>
          </Link>
        )}

        <div className="flex items-center justify-between px-1 text-[10px] text-[#6B7075]">
          <span className="inline-flex items-center gap-1.5">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                health?.services?.database === "UP" ? "bg-emerald-500" : "bg-[#D97D16]"
              }`}
            />
            DB: {health?.services?.database ?? "..."}
          </span>
          {health?.loggedInUser && (
            <button
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1 font-semibold text-[#585C60] hover:text-[#D97D16]"
            >
              <LogOut className="h-3 w-3" />
              Switch
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F9F8F6] text-[#2E3133] lg:flex">
      {/* Desktop Fixed Left Sidebar */}
      <aside className="no-print hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-40 lg:block lg:w-64 lg:border-r lg:border-[#E5E0D5]">
        {sidebarContent}
      </aside>

      {/* Mobile Slide-Over Sidebar */}
      {mobileNavOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#2E3133]/40 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative z-10 h-full w-72 border-r border-[#E5E0D5] bg-white shadow-2xl">
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation"
              className="absolute right-3 top-4 rounded-lg p-1.5 text-[#585C60] hover:bg-[#F4F1EA]"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-h-screen flex-1 flex-col lg:pl-64">
        {/* Slim Executive Top Bar */}
        <header className="no-print sticky top-0 z-30 border-b border-[#E5E0D5] bg-white/90 backdrop-blur-md">
          <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation"
                className="rounded-lg border border-[#DCD6CA] bg-white p-1.5 text-[#2E3133] hover:bg-[#F4F1EA] lg:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="flex items-center gap-2.5">
                <span className="text-sm font-semibold text-[#2E3133]">{pageMeta.title}</span>
                <span className="hidden rounded-full border border-[#F0CFA3] bg-[#FFF5E8] px-2.5 py-0.5 text-[10px] font-semibold text-[#B8660C] sm:inline-flex">
                  {pageMeta.badge}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <Link
                href="/reports"
                className="hidden items-center gap-1.5 rounded-lg border border-[#DCD6CA] bg-[#FAF8F3] px-3 py-1.5 text-xs font-semibold text-[#2E3133] transition-colors hover:border-[#D97D16] hover:bg-[#FFF5E8] hover:text-[#B8660C] sm:inline-flex"
              >
                <BarChart3 className="h-3.5 w-3.5 text-[#D97D16]" />
                Executive Reports
              </Link>
              {health && (
                <Link
                  href={health.metaConnected ? "/mappings" : "/login"}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                    isHealthy
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C]"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isHealthy ? "bg-emerald-600" : "bg-[#D97D16]"
                    }`}
                  />
                  <span className="hidden sm:inline">
                    {health.metaConnected
                      ? primaryConn?.metaUserName ?? "Meta Active"
                      : "Connect Meta"}
                  </span>
                </Link>
              )}
            </div>
          </div>
        </header>

        <main className="print-full mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
