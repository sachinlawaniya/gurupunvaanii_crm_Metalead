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
      <div className="rounded-xl border border-[#E5E0D5] bg-white p-8 shadow-[0_1px_2px_rgba(46,49,51,0.04)]">
        <div className="flex flex-col items-center text-center">
          {/* eslint-disable-next-line @next/next/img-element */}
          <img
            src="/images/guru-punvaanii-logo.png"
            alt="Guru Punvaanii - Fair Policy | Fair Property"
            className="h-20 w-auto object-contain"
          />
          <h1 className="mt-4 text-xl font-bold text-[#2E3133]">
            Connect Meta Business
          </h1>
          <p className="mt-1 text-xs text-[#666A6E]">
            Authorize your Meta Business account for LeadFlow by Guru Punvaanii
          </p>
        </div>

        {errorMsg && (
          <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-3.5 text-xs text-[#E11D48]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#E11D48]" />
            <div>
              <div className="font-semibold">Setup / OAuth Notice</div>
              <div className="mt-0.5">{errorMsg}</div>
              {errorMsg.includes("META_APP_ID") && (
                <div className="mt-1.5 text-[#E11D48]">
                  Copy <code className="rounded bg-white px-1">.env.example</code> to{" "}
                  <code className="rounded bg-white px-1">.env</code>, add{" "}
                  <code className="rounded bg-white px-1">META_APP_ID</code> &amp;{" "}
                  <code className="rounded bg-white px-1">META_APP_SECRET</code>, then restart the server.
                </div>
              )}
            </div>
          </div>
        )}

        {connectedUser && (
          <div className="mt-5 flex items-center justify-between rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-3.5 text-xs text-[#059669]">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-[#059669]" />
              <span>
                Currently signed in as <strong className="text-[#2E3133]">{connectedUser}</strong>
              </span>
            </div>
            <Link
              href="/connected-apps"
              className="inline-flex items-center gap-1 font-semibold text-[#D97D16] hover:underline"
            >
              Go to Connected Apps <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        )}

        <div className="mt-6 space-y-2.5 rounded-xl border border-[#E5E0D5] bg-[#FAF8F3] p-4">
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
            className="flex w-full items-center justify-center gap-2.5 rounded-xl bg-[#D97D16] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#B8660C]"
          >
            Continue with Facebook
            <ArrowRight className="h-4 w-4" />
          </a>
          <p className="text-center text-[11px] text-[#666A6E]">
            After Facebook approval, you will be automatically redirected to Connected Apps.
          </p>
        </div>
      </div>
    </div>
  );
}
