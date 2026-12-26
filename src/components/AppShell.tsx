"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  BarChart3,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  FileSpreadsheet,
  IndianRupee,
  LayoutDashboard,
  Link2,
  LogOut,
  Menu,
  Radio,
  Share2,
  ShieldCheck,
  Target,
  TrendingUp,
  Users,
  Webhook,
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

interface NavChildItem {
  href: string;
  label: string;
  tabKey: "forms" | "cross-pitch";
}

interface NavItem {
  href: string;
  matchPaths?: string[];
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  iconIdleClass: string;
  iconActiveClass: string;
  children?: NavChildItem[];
}

const WORKSPACE_NAV: NavItem[] = [
  {
    href: "/",
    label: "Overview",
    icon: LayoutDashboard,
    iconIdleClass: "bg-amber-50 text-[#D97D16] ring-1 ring-amber-200/70",
    iconActiveClass: "bg-[#D97D16] text-white shadow-xs",
  },
  {
    href: "/lead-dashboard",
    matchPaths: ["/lead-dashboard", "/lead-pipeline"],
    label: "Lead Dashboard",
    icon: Users,
    iconIdleClass: "bg-sky-50 text-sky-600 ring-1 ring-sky-200/70",
    iconActiveClass: "bg-sky-600 text-white shadow-xs",
  },
  {
    href: "/capi-feedback",
    label: "CAPI & ERP Status",
    icon: Radio,
    iconIdleClass: "bg-fuchsia-50 text-fuchsia-600 ring-1 ring-fuchsia-200/70",
    iconActiveClass: "bg-fuchsia-600 text-white shadow-xs",
  },
  {
    href: "/campaign-performance",
    label: "Campaign Performance",
    icon: TrendingUp,
    iconIdleClass: "bg-emerald-50 text-emerald-600 ring-1 ring-emerald-200/70",
    iconActiveClass: "bg-emerald-600 text-white shadow-xs",
  },
  {
    href: "/meta-campaigns",
    label: "Meta Ads & Targeting",
    icon: Target,
    iconIdleClass: "bg-amber-50 text-[#B8660C] ring-1 ring-amber-200/70",
    iconActiveClass: "bg-[#D97D16] text-white shadow-xs",
  },
  {
    href: "/form-mapping",
    matchPaths: ["/form-mapping", "/cross-pitch-mapping"],
    label: "Form Mapping",
    icon: FileSpreadsheet,
    iconIdleClass: "bg-violet-50 text-violet-600 ring-1 ring-violet-200/70",
    iconActiveClass: "bg-violet-600 text-white shadow-xs",
    children: [
      { href: "/form-mapping", label: "Meta Form Mapping", tabKey: "forms" },
      {
        href: "/form-mapping?tab=cross-pitch",
        label: "Cross-Pitch Mapping",
        tabKey: "cross-pitch",
      },
    ],
  },
  {
    href: "/reports",
    label: "Reports",
    icon: BarChart3,
    iconIdleClass: "bg-indigo-50 text-indigo-600 ring-1 ring-indigo-200/70",
    iconActiveClass: "bg-indigo-600 text-white shadow-xs",
  },
  {
    href: "/spend-analytics",
    label: "Spend & ROI",
    icon: IndianRupee,
    iconIdleClass: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/70",
    iconActiveClass: "bg-emerald-700 text-white shadow-xs",
  },
  {
    href: "/social-audit",
    label: "Social Audit",
    icon: Share2,
    iconIdleClass: "bg-pink-50 text-pink-600 ring-1 ring-pink-200/70",
    iconActiveClass: "bg-pink-600 text-white shadow-xs",
  },
];

const INTEGRATION_NAV: NavItem[] = [
  {
    href: "/connected-apps",
    matchPaths: ["/connected-apps", "/mappings", "/login"],
    label: "Connected Apps",
    icon: Link2,
    iconIdleClass: "bg-cyan-50 text-cyan-600 ring-1 ring-cyan-200/70",
    iconActiveClass: "bg-cyan-600 text-white shadow-xs",
  },
  {
    href: "/providers",
    label: "Provider Webhooks",
    icon: Webhook,
    iconIdleClass: "bg-violet-50 text-violet-600 ring-1 ring-violet-200/70",
    iconActiveClass: "bg-violet-600 text-white shadow-xs",
  },
  {
    href: "/sync-monitor",
    matchPaths: ["/sync-monitor", "/monitoring"],
    label: "Sync Monitor",
    icon: Activity,
    iconIdleClass: "bg-teal-50 text-teal-600 ring-1 ring-teal-200/70",
    iconActiveClass: "bg-teal-600 text-white shadow-xs",
  },
  {
    href: "/error-queue",
    label: "Error Queue",
    icon: AlertOctagon,
    iconIdleClass: "bg-rose-50 text-rose-600 ring-1 ring-rose-200/70",
    iconActiveClass: "bg-rose-600 text-white shadow-xs",
  },
  {
    href: "/audit-logs",
    label: "Audit Logs",
    icon: ClipboardList,
    iconIdleClass: "bg-orange-50 text-orange-600 ring-1 ring-orange-200/70",
    iconActiveClass: "bg-orange-600 text-white shadow-xs",
  },
];

const BREADCRUMBS: Record<string, { group: string; page: string }> = {
  "/": { group: "Workspace", page: "Overview" },
  "/lead-dashboard": { group: "Workspace", page: "Lead Dashboard" },
  "/lead-pipeline": { group: "Workspace", page: "Lead Dashboard" },
  "/capi-feedback": { group: "Workspace", page: "CAPI & ERP Status" },
  "/campaign-performance": { group: "Workspace", page: "Campaign Performance" },
  "/meta-campaigns": { group: "Workspace", page: "Meta Ads & Targeting" },
  "/form-mapping": { group: "Workspace", page: "Form Mapping" },
  "/reports": { group: "Workspace", page: "Reports" },
  "/spend-analytics": { group: "Workspace", page: "Spend & ROI" },
  "/social-audit": { group: "Workspace", page: "Social Media Audit" },
  "/connected-apps": { group: "Integration", page: "Connected Apps" },
  "/providers": { group: "Integration", page: "Provider Webhooks" },
  "/mappings": { group: "Integration", page: "Connected Apps" },
  "/sync-monitor": { group: "Integration", page: "Sync Monitor" },
  "/monitoring": { group: "Integration", page: "Sync Monitor" },
  "/error-queue": { group: "Integration", page: "Error Queue" },
  "/audit-logs": { group: "Integration", page: "Audit Logs" },
  "/login": { group: "Integration", page: "Meta Authentication" },
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const isEmbedRoute = pathname === "/embed" || pathname.startsWith("/embed/");
  const [health, setHealth] = useState<HealthSummary | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [lastSyncLabel, setLastSyncLabel] = useState<string | null>(null);
  const [selectedPlatform, setSelectedPlatform] = useState<string>("");
  const [formMenuOpen, setFormMenuOpen] = useState<boolean>(
    pathname === "/form-mapping" || pathname === "/cross-pitch-mapping"
  );
  const [formMappingTab, setFormMappingTab] = useState<"forms" | "cross-pitch">("forms");

  useEffect(() => {
    const syncFormTab = () => {
      if (pathname === "/cross-pitch-mapping") {
        setFormMenuOpen(true);
        setFormMappingTab("cross-pitch");
        return;
      }
      if (pathname === "/form-mapping") {
        setFormMenuOpen(true);
        try {
          const t = new URLSearchParams(window.location.search).get("tab");
          setFormMappingTab(t === "cross-pitch" ? "cross-pitch" : "forms");
        } catch {
          setFormMappingTab("forms");
        }
      }
    };
    syncFormTab();
    const onTabEvent = (ev: Event) => {
      const custom = ev as CustomEvent<{ tab?: "forms" | "cross-pitch" }>;
      if (custom.detail?.tab) {
        setFormMappingTab(custom.detail.tab);
      }
    };
    window.addEventListener("leadflow:form-mapping-tab", onTabEvent);
    return () => window.removeEventListener("leadflow:form-mapping-tab", onTabEvent);
  }, [pathname]);

  useEffect(() => {
    const syncPlatformState = () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const urlPlat = params.get("platform");
        if (urlPlat !== null) {
          setSelectedPlatform(urlPlat);
          window.localStorage.setItem("leadflow:platform", urlPlat);
          return;
        }
        const saved = window.localStorage.getItem("leadflow:platform") ?? "";
        setSelectedPlatform(saved);
      } catch {
        // Ignore storage errors
      }
    };
    syncPlatformState();
    const onPlatformChange = (ev: Event) => {
      const custom = ev as CustomEvent<{ platform?: string }>;
      setSelectedPlatform(custom.detail?.platform ?? "");
    };
    window.addEventListener("leadflow:platform", onPlatformChange);
    return () => window.removeEventListener("leadflow:platform", onPlatformChange);
  }, [pathname]);

  const handleHeaderPlatformChange = (nextPlat: string) => {
    setSelectedPlatform(nextPlat);
    try {
      window.localStorage.setItem("leadflow:platform", nextPlat);
    } catch {
      // Ignore storage errors
    }
    window.dispatchEvent(
      new CustomEvent("leadflow:platform", { detail: { platform: nextPlat } })
    );
    const supportsInlineSwitch =
      pathname === "/" || pathname === "/lead-dashboard" || pathname === "/lead-pipeline";
    if (!supportsInlineSwitch) {
      router.push(
        nextPlat ? `/lead-dashboard?platform=${encodeURIComponent(nextPlat)}` : "/lead-dashboard"
      );
    }
  };

  useEffect(() => {
    if (isEmbedRoute) {
      return;
    }
    let active = true;
    fetch("/api/meta/health")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: HealthSummary | null) => {
        if (active && data) {
          setHealth(data);
        }
      })
      .catch(() => { });
    return () => {
      active = false;
    };
  }, [isEmbedRoute, pathname]);

  useEffect(() => {
    const onUpdated = (ev: Event) => {
      const custom = ev as CustomEvent<{ at?: string }>;
      if (custom.detail?.at) {
        setLastSyncLabel(custom.detail.at);
      } else {
        setLastSyncLabel(
          new Date().toLocaleTimeString("en-IN", {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          })
        );
      }
    };
    window.addEventListener("leadflow:updated", onUpdated);
    return () => window.removeEventListener("leadflow:updated", onUpdated);
  }, []);

  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  const primaryConn = health?.loggedInUser ?? health?.connections?.[0];
  const tokenHealthy =
    Boolean(health?.metaConnected) &&
    primaryConn?.healthStatus === "HEALTHY";
  const dbUp = health?.services?.database === "UP";
  const crumb =
    pathname === "/form-mapping" && formMappingTab === "cross-pitch"
      ? { group: "Workspace", page: "Cross-Pitch Mapping" }
      : (BREADCRUMBS[pathname] ?? { group: "Workspace", page: "LeadFlow" });

  const handleLogout = async () => {
    await fetch("/api/meta/oauth/logout", { method: "POST" });
    window.location.href = "/connected-apps";
  };

  const renderNavSection = (heading: string, items: NavItem[]) => (
    <div className="space-y-1">
      <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[#666A6E]">
        {heading}
      </div>
      {items.map((item) => {
        const Icon = item.icon;
        const active = item.matchPaths
          ? item.matchPaths.includes(pathname)
          : pathname === item.href;

        if (item.children && item.children.length > 0) {
          return (
            <div key={item.href} className="space-y-1">
              <button
                type="button"
                aria-expanded={formMenuOpen}
                onClick={() => setFormMenuOpen((prev) => !prev)}
                className={`group flex w-full items-center justify-between rounded-[10px] border px-3 py-2 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D97D16] ${active
                  ? "border-[#F0CFA3] bg-[#FFF5E8] font-semibold text-[#B8660C] shadow-[0_1px_2px_rgba(217,125,22,0.08)]"
                  : "border-transparent text-[#666A6E] hover:bg-[#F4F1EA] hover:text-[#2E3133]"
                  }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-all ${active
                      ? item.iconActiveClass
                      : `${item.iconIdleClass} group-hover:scale-105`
                      }`}
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="truncate">{item.label}</span>
                </div>
                {formMenuOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#D97D16]" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#666A6E]" />
                )}
              </button>

              {formMenuOpen && (
                <div className="ml-5 space-y-1 border-l border-[#E5E0D5] pl-3.5">
                  {item.children.map((child) => {
                    const childActive = active && formMappingTab === child.tabKey;
                    return (
                      <Link
                        key={child.href}
                        href={child.href}
                        onClick={() => {
                          setFormMappingTab(child.tabKey);
                          window.dispatchEvent(
                            new CustomEvent("leadflow:form-mapping-tab", {
                              detail: { tab: child.tabKey },
                            })
                          );
                        }}
                        className={`relative flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${childActive
                          ? "bg-[#FFF5E8] font-semibold text-[#B8660C]"
                          : "font-medium text-[#666A6E] hover:bg-[#F4F1EA] hover:text-[#2E3133]"
                          }`}
                      >
                        <span
                          aria-hidden="true"
                          className="absolute -left-[19px] top-1/2 flex h-2.5 w-2.5 -translate-y-1/2 items-center justify-center"
                        >
                          <span
                            className={`absolute inline-flex h-full w-full animate-ping rounded-full ${
                              childActive
                                ? "bg-[#D97D16] opacity-75"
                                : "bg-[#B6893B] opacity-40"
                            }`}
                          />
                          <span
                            className={`relative inline-flex h-2 w-2 rounded-full ring-2 ring-white ${
                              childActive ? "bg-[#D97D16]" : "bg-[#B6893B]"
                            }`}
                          />
                        </span>
                        <span className="truncate">{child.label}</span>
                        {childActive && (
                          <span className="h-1.5 w-1.5 rounded-full bg-[#D97D16]" />
                        )}
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        }

        return (
          <Link
            key={item.href}
            href={item.href}
            className={`group flex items-center justify-between rounded-[10px] border px-3 py-2 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D97D16] ${active
              ? "border-[#F0CFA3] bg-[#FFF5E8] font-semibold text-[#B8660C] shadow-[0_1px_2px_rgba(217,125,22,0.08)]"
              : "border-transparent text-[#666A6E] hover:bg-[#F4F1EA] hover:text-[#2E3133]"
              }`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-all ${active
                  ? item.iconActiveClass
                  : `${item.iconIdleClass} group-hover:scale-105`
                  }`}
              >
                <Icon className="h-4 w-4" />
              </span>
              <span className="truncate">{item.label}</span>
            </div>
            {active && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#D97D16]" />}
          </Link>
        );
      })}
    </div>
  );

  const sidebarContent = (
    <div className="flex h-full flex-col overflow-hidden bg-white">
      {/* Brand Header - Fixed at top */}
      <div className="shrink-0 border-b border-[#E5E0D5] bg-white px-4 py-3.5">
        <Link href="/" className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/img-element */}
          <img
            src="/images/guru-punvaanii-logo.png"
            alt="Guru Punvaanii - Fair Policy | Fair Property"
            width={280}
            height={163}
            className="h-14 w-auto shrink-0 object-contain"
          />
          <div className="min-w-0 border-l border-[#E5E0D5] pl-3">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#B6893B]">
              LeadFlow
            </div>
            <div className="text-[10px] font-medium text-[#666A6E]">
              Meta &amp; StrategicERP
            </div>
          </div>
        </Link>
      </div>

      {/* Scrollable Menu & Footer Area */}
      <div className="erp-scroll flex min-h-0 flex-1 flex-col justify-between overflow-y-auto">
        {/* Navigation Links */}
        <nav aria-label="Primary navigation" className="space-y-6 px-3 py-5">
          {renderNavSection("Workspace", WORKSPACE_NAV)}
          {renderNavSection("Integration", INTEGRATION_NAV)}
        </nav>

        {/* Sidebar Footer: Profile & Token Health (never exposes raw token) */}
        <div className="shrink-0 border-t border-[#E5E0D5] bg-[#FAF8F3] p-3.5 space-y-2.5">
        {health ? (
          <Link
            href={health.metaConnected ? "/connected-apps" : "/login"}
            className={`flex items-start gap-2.5 rounded-xl border p-2.5 text-xs transition-colors ${tokenHealthy
              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669] hover:bg-[#D1FAE5]"
              : health.metaConnected
                ? "border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C] hover:bg-[#FDE6C4]"
                : "border-[#FECDD3] bg-[#FFF1F2] text-[#E11D48] hover:bg-[#FFE4E6]"
              }`}
          >
            {tokenHealthy ? (
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#059669]" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold text-[#2E3133]">
                {!health.metaConnected
                  ? "Connect Meta Business"
                  : primaryConn?.metaUserName ?? "Meta Account"}
              </div>
              <div className="mt-0.5 text-[11px]">
                {!health.metaConnected
                  ? "Authorization required"
                  : primaryConn?.daysRemaining !== null
                    ? `${primaryConn?.healthStatus ?? "TOKEN"} • ${primaryConn?.daysRemaining}d left`
                    : `Token: ${primaryConn?.healthStatus ?? "Stored"}`}
              </div>
              <div className="mt-0.5 text-[10px] text-[#666A6E]">
                {health.metaConnected
                  ? "Open Connected Apps to verify API"
                  : "Sign in via Facebook OAuth"}
              </div>
            </div>
          </Link>
        ) : (
          <div className="h-16 animate-pulse rounded-xl border border-[#E5E0D5] bg-white" />
        )}

        <div className="flex items-center justify-between px-1 text-[11px] text-[#666A6E]">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <span
              className={`h-2 w-2 rounded-full ${dbUp ? "bg-[#059669]" : health ? "bg-[#E11D48]" : "bg-[#666A6E]"
                }`}
            />
            DB: {health?.services?.database ?? "Checking"}
          </span>
          {health?.loggedInUser && (
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1 font-semibold text-[#666A6E] hover:text-[#2E3133]"
            >
              <LogOut className="h-3 w-3" />
              Switch
            </button>
          )}
        </div>
      </div>
      </div>
    </div>
  );

  if (isEmbedRoute) {
    return (
      <div className="min-h-screen bg-[#F9F8F6] text-[#2E3133]">
        <main className="mx-auto w-full max-w-[1440px] px-4 py-5 sm:px-6">
          {children}
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F9F8F6] text-[#2E3133] lg:flex">
      {/* Desktop Fixed Left Sidebar (272px, brand fixed + scrollable nav) */}
      <aside className="no-print hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-40 lg:block lg:w-[272px] lg:overflow-hidden lg:border-r lg:border-[#E5E0D5]">
        {sidebarContent}
      </aside>

      {/* Mobile Slide-Over Sidebar */}
      {mobileNavOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#2E3133]/40 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative z-10 h-full w-72 overflow-hidden border-r border-[#E5E0D5] bg-white shadow-xl">
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation"
              className="absolute right-3 top-4 z-20 rounded-lg p-1.5 text-[#666A6E] hover:bg-[#F9F8F6] hover:text-[#2E3133]"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Workspace Area (min-w-0 prevents flex children from blowing past viewport on zoom) */}
      <div className="flex min-h-screen min-w-0 flex-1 flex-col lg:pl-[272px]">
        {/* Top Context Header */}
        <header className="no-print sticky top-0 z-30 border-b border-[#E5E0D5] bg-white">
          <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation"
                className="rounded-lg border border-[#E5E0D5] bg-white p-1.5 text-[#2E3133] hover:bg-[#F9F8F6] lg:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs">
                <span className="font-medium text-[#666A6E]">{crumb.group}</span>
                <span className="text-[#666A6E]">/</span>
                <span className="truncate font-semibold text-[#2E3133]">{crumb.page}</span>
              </nav>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
              {/* Global Platform Switcher in Header */}
              <div className="flex items-center gap-1.5 rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-2.5 py-1">
                <span className="hidden text-[10px] font-bold uppercase tracking-wider text-[#B8660C] sm:inline">
                  Platform:
                </span>
                <select
                  aria-label="Select platform"
                  value={selectedPlatform}
                  onChange={(e) => handleHeaderPlatformChange(e.target.value)}
                  className="cursor-pointer bg-transparent text-xs font-bold text-[#2E3133] focus:outline-none"
                >
                  <option value="">All Platforms</option>
                  <option value="META_LEAD_ADS">Meta — Lead Ads</option>
                  <option value="SEO">SEO — Website</option>
                  <option value="META_WEBSITE">Meta — Website (UTM)</option>
                  <option value="GOOGLE_ADS">Google Ads — Website</option>
                  <option value="PROVIDERS">Providers (Kenyt / MCube / Partner)</option>
                  {selectedPlatform.startsWith("PROVIDER:") && (
                    <option value={selectedPlatform}>
                      Provider — {selectedPlatform.slice(9)}
                    </option>
                  )}
                </select>
              </div>

              <div
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${dbUp && health?.metaConnected
                  ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
                  : health && !dbUp
                    ? "border-[#FECDD3] bg-[#FFF1F2] text-[#E11D48]"
                    : "border-[#E5E0D5] bg-[#F9F8F6] text-[#666A6E]"
                  }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${dbUp && health?.metaConnected
                    ? "bg-[#059669]"
                    : health && !dbUp
                      ? "bg-[#E11D48]"
                      : "bg-[#666A6E]"
                    }`}
                />
                <span>
                  {!health
                    ? "Checking status"
                    : !dbUp
                      ? "Database unreachable"
                      : health.metaConnected
                        ? "Sync connected"
                        : "Meta disconnected"}
                </span>
              </div>

              {lastSyncLabel && (
                <span className="hidden text-xs font-medium text-[#666A6E] tabular-nums sm:inline">
                  Updated {lastSyncLabel}
                </span>
              )}
            </div>
          </div>
        </header>

        <main className="print-full mx-auto w-full min-w-0 max-w-[1440px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
