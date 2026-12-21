"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Activity, Gauge, Play, RefreshCw, ShieldAlert } from "lucide-react";

interface MonitoringPayload {
  webhookLogs: Array<{
    id: string;
    source: string;
    eventType: string;
    leadgenId: string | null;
    pageId: string | null;
    signatureValid: boolean;
    status: string;
    httpStatus: number;
    latencyMs: number | null;
    errorMessage: string | null;
    receivedAt: string;
  }>;
  latestRateLimit: {
    endpoint: string;
    callCount: number;
    totalCputime: number;
    totalTime: number;
    recordedAt: string;
  } | null;
  dlqLeads: Array<{
    id: string;
    leadgenId: string;
    name: string | null;
    erpInDlq: boolean;
    erpLastError: string | null;
    capiInDlq: boolean;
    capiLastError: string | null;
  }>;
  queueStats: {
    available: boolean;
    leadIngestion?: Record<string, number>;
    erpSync?: Record<string, number>;
    erpDlq?: Record<string, number>;
    capiSync?: Record<string, number>;
    capiDlq?: Record<string, number>;
  };
}

function UsageBar({ label, pct }: { label: string; pct: number }) {
  const color =
    pct >= 80 ? "bg-rose-600" : pct >= 50 ? "bg-[#D97D16]" : "bg-[#2E3133]";
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs">
        <span className="font-medium text-[#3A3D3F]">{label}</span>
        <span className="font-mono text-[#666A6E]">{pct}%</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-[#EAE6DC]">
        <div className={`h-full ${color}`} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
    </div>
  );
}

export default function MonitoringPage() {
  const [data, setData] = useState<MonitoringPayload | null>(null);
  const [reconciling, setReconciling] = useState(false);
  const [reconcileResult, setReconcileResult] = useState<string | null>(null);

  const loadMonitoring = useCallback(async () => {
    const res = await fetch("/api/monitoring");
    if (res.ok) {
      setData((await res.json()) as MonitoringPayload);
    }
  }, []);

  useEffect(() => {
    void loadMonitoring();
  }, [loadMonitoring]);

  const handleRunReconciliation = async () => {
    setReconciling(true);
    setReconcileResult(null);
    try {
      const res = await fetch("/api/reconciliation/run", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-dashboard-trigger": "true",
        },
        body: JSON.stringify({ lookbackHours: 48 }),
      });
      const json = (await res.json()) as { summary?: unknown; error?: string };
      setReconcileResult(JSON.stringify(json.summary ?? json, null, 2));
      await loadMonitoring();
    } finally {
      setReconciling(false);
    }
  };

  const handleRetryDlq = async (leadId: string) => {
    await fetch(`/api/leads/${leadId}/resync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target: "BOTH" }),
    });
    await loadMonitoring();
  };

  const latest = data?.latestRateLimit;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[#2E3133]">
            Webhook Logs, Rate-Limit Monitor &amp; Reconciliation
          </h1>
          <p className="text-sm text-[#666A6E]">
            Inspect raw Meta/ERP webhooks, `X-App-Usage` API quota pressure, DLQ items, and run 48h backfill.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => void handleRunReconciliation()}
            disabled={reconciling}
            className="inline-flex items-center gap-2 rounded-lg bg-[#D97D16] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            {reconciling ? "Reconciling..." : "Run 48h Reconciliation"}
          </button>
          <button
            onClick={() => void loadMonitoring()}
            className="inline-flex items-center gap-2 rounded-lg border border-[#DCD6CA] bg-white px-3.5 py-2 text-xs font-medium text-[#2E3133] hover:bg-[#F3F0E8]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {reconcileResult && (
        <pre className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4 text-xs text-[#2E3133]">
          {reconcileResult}
        </pre>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Meta Rate Limit Monitor */}
        <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs space-y-4">
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 text-[#D97D16]" />
            <h2 className="text-sm font-semibold text-[#2E3133]">
              Meta Graph API Rate Limits (`X-App-Usage`)
            </h2>
          </div>
          {latest ? (
            <div className="space-y-3">
              <UsageBar label="Call Count" pct={latest.callCount} />
              <UsageBar label="Total CPU Time" pct={latest.totalCputime} />
              <UsageBar label="Total Time" pct={latest.totalTime} />
              <div className="text-[11px] text-[#6B7075]">
                Last sampled from `{latest.endpoint}` at{" "}
                {new Date(latest.recordedAt).toLocaleString()}
              </div>
            </div>
          ) : (
            <div className="text-xs text-[#787D82]">
              No Graph API `X-App-Usage` headers captured yet.
            </div>
          )}
        </div>

        {/* BullMQ Queue Status */}
        <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs space-y-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#2E3133]" />
            <h2 className="text-sm font-semibold text-[#2E3133]">BullMQ / Redis Queue Health</h2>
          </div>
          {!data?.queueStats.available ? (
            <div className="text-xs font-medium text-[#B8660C]">
              Redis queue metrics unavailable (verify Redis is running).
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 text-xs">
              {[
                { name: "Lead Ingestion", stats: data.queueStats.leadIngestion },
                { name: "ERP Sync", stats: data.queueStats.erpSync },
                { name: "Meta CAPI Sync", stats: data.queueStats.capiSync },
                { name: "ERP + CAPI DLQ", stats: data.queueStats.erpDlq },
              ].map((q) => (
                <div
                  key={q.name}
                  className="rounded-lg border border-[#E5E0D5] bg-[#F9F8F6] p-3"
                >
                  <div className="font-semibold text-[#2E3133]">{q.name}</div>
                  <div className="mt-1 text-[#666A6E]">
                    wait: {q.stats?.waiting ?? 0} | active: {q.stats?.active ?? 0} | failed:{" "}
                    {q.stats?.failed ?? 0}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* DLQ Section */}
      <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs">
        <div className="mb-3 flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-[#D97D16]" />
          <h2 className="text-sm font-semibold text-[#2E3133]">Dead Letter Queue (DLQ) Leads</h2>
        </div>
        {(data?.dlqLeads ?? []).length === 0 ? (
          <div className="text-xs text-[#787D82]">Zero leads in DLQ. All pipelines healthy.</div>
        ) : (
          <div className="space-y-2">
            {data?.dlqLeads.map((lead) => (
              <div
                key={lead.id}
                className="flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs"
              >
                <div>
                  <div className="font-semibold text-[#2E3133]">
                    {lead.name ?? lead.leadgenId}{" "}
                    <span className="font-mono text-[#6B7075]">({lead.leadgenId})</span>
                  </div>
                  <div className="mt-0.5 text-rose-700">
                    {lead.erpLastError ?? lead.capiLastError}
                  </div>
                </div>
                <button
                  onClick={() => void handleRetryDlq(lead.id)}
                  className="rounded-lg border border-[#F0CFA3] bg-[#FFF6E9] px-3 py-1 font-medium text-[#B8660C] hover:bg-[#FDE6C4]"
                >
                  Re-Sync
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Webhook Logs */}
      <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs">
        <h2 className="mb-3 text-sm font-semibold text-[#2E3133]">Recent Webhook Logs</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E5E0D5] bg-[#F9F8F6] uppercase text-[#666A6E]">
              <tr>
                <th className="px-3 py-2">Time</th>
                <th className="px-3 py-2">Source</th>
                <th className="px-3 py-2">Leadgen ID</th>
                <th className="px-3 py-2">HMAC Valid</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Latency</th>
                <th className="px-3 py-2">Error</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAE6DC]">
              {(data?.webhookLogs ?? []).length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-[#787D82]">
                    No webhook requests logged yet.
                  </td>
                </tr>
              ) : (
                data?.webhookLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-[#FAF8F3]">
                    <td className="px-3 py-2.5 text-[#666A6E]">
                      {new Date(log.receivedAt).toLocaleString()}
                    </td>
                    <td className="px-3 py-2.5 font-medium text-[#2E3133]">{log.source}</td>
                    <td className="px-3 py-2.5 font-mono text-[#3A3D3F]">
                      {log.leadgenId ?? "—"}
                    </td>
                    <td className="px-3 py-2.5">
                      {log.signatureValid ? (
                        <span className="font-semibold text-[#2E3133]">VALID</span>
                      ) : (
                        <span className="font-semibold text-rose-600">INVALID</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-[#2E3133]">{log.status}</td>
                    <td className="px-3 py-2.5 font-mono text-[#666A6E]">
                      {log.latencyMs !== null ? `${log.latencyMs}ms` : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-rose-600">{log.errorMessage ?? "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
