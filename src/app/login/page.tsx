"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowRight, CheckCircle2, ShieldCheck } from "lucide-react";

const SCOPES = [
  { name: "leads_retrieval", desc: "Fetch real-time Lead Ads submissions" },
  { name: "pages_show_list", desc: "Discover your Facebook Pages" },
  { name: "pages_read_engagement", desc: "Read Page metadata & lead forms" },
  { name: "pages_manage_metadata", desc: "Auto-subscribe Pages to leadgen webhooks" },
  { name: "ads_read", desc: "View Ad Accounts, Campaigns & Ad Sets" },
  { name: "ads_management", desc: "Sync CRM Conversions (CAPI) back to Meta" },
];

export default function LoginPage() {
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [connectedUser, setConnectedUser] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const err = params.get("error");
    if (err) setErrorMsg(err);

    fetch("/api/meta/health")
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (h: { loggedInUser?: { metaUserName?: string | null; metaUserId?: string } | null } | null) => {
          if (h?.loggedInUser) {
            setConnectedUser(
              h.loggedInUser.metaUserName ?? h.loggedInUser.metaUserId ?? "Facebook User"
            );
          }
        }
      )
      .catch(() => {});
  }, []);

  return (
    <div className="mx-auto flex min-h-[75vh] max-w-xl flex-col justify-center">
      <div className="rounded-2xl border border-[#E5E0D5] bg-white p-8 shadow-lg shadow-[#D97D16]/5">
        <div className="flex flex-col items-center text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/guru-punvaanii-logo.png"
            alt="Guru Punvaanii - Fair Policy | Fair Property"
            className="h-20 w-auto object-contain"
          />
          <h1 className="mt-4 text-xl font-semibold text-[#2E3133]">
            Sign in with Facebook
          </h1>
          <p className="mt-1 text-xs text-[#666A6E]">
            Connect any Meta Business account to auto-load &amp; assign Pages, Forms &amp; Leads
          </p>
        </div>

        {errorMsg && (
          <div className="mt-5 flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <div>
              <div className="font-semibold">Setup / OAuth Notice</div>
              <div className="mt-0.5">{errorMsg}</div>
              {errorMsg.includes("META_APP_ID") && (
                <div className="mt-1.5 text-rose-700">
                  Copy <code className="rounded bg-rose-100 px-1">.env.example</code> to{" "}
                  <code className="rounded bg-rose-100 px-1">.env</code>, add{" "}
                  <code className="rounded bg-rose-100 px-1">META_APP_ID</code> &amp;{" "}
                  <code className="rounded bg-rose-100 px-1">META_APP_SECRET</code>, then restart{" "}
                  <code className="rounded bg-rose-100 px-1">npm run dev</code>.
                </div>
              )}
            </div>
          </div>
        )}

        {connectedUser && (
          <div className="mt-5 flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-700" />
              <span>
                Currently signed in as <strong>{connectedUser}</strong>
              </span>
            </div>
            <Link
              href="/mappings"
              className="inline-flex items-center gap-1 font-semibold text-[#D97D16] hover:underline"
            >
              Go to Assign Page <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        )}

        <div className="mt-6 space-y-2.5 rounded-xl border border-[#E5E0D5] bg-[#F9F8F6] p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#2E3133]">
            <ShieldCheck className="h-4 w-4 text-[#D97D16]" />
            Permissions Requested (Encrypted AES-256 Vault)
          </div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {SCOPES.map((s) => (
              <div key={s.name} className="text-[11px]">
                <span className="font-mono font-medium text-[#B8660C]">{s.name}</span>
                <div className="text-[#666A6E]">{s.desc}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-6 space-y-3">
          <a
            href="/api/meta/oauth/login"
            className="flex w-full items-center justify-center gap-2.5 rounded-xl bg-[#D97D16] px-5 py-3 text-sm font-semibold text-white shadow-md shadow-[#D97D16]/20 transition hover:bg-[#B8660C]"
          >
            Continue with Facebook
            <ArrowRight className="h-4 w-4" />
          </a>
          <p className="text-center text-[11px] text-[#666A6E]">
            After Facebook approval, you will be automatically redirected to the Page &amp; Form Assign screen.
          </p>
        </div>
      </div>
    </div>
  );
}
