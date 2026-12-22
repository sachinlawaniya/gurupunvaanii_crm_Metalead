"use client";

import React, { useState } from "react";

export interface CircleSlice {
  label: string;
  value: number;
  color: string;
}

const DEFAULT_COLORS = [
  "#D97D16",
  "#2E3133",
  "#059669",
  "#666A6E",
  "#2563EB",
  "#E11D48",
  "#7C3AED",
  "#0D9488",
];

export function getPaletteColor(index: number): string {
  return DEFAULT_COLORS[index % DEFAULT_COLORS.length];
}

export function CircleChart({
  title,
  subtitle,
  slices,
  centerLabel = "Total",
  emptyText = "No data in selected range",
}: {
  title: string;
  subtitle?: string;
  slices: CircleSlice[];
  centerLabel?: string;
  emptyText?: string;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const nonZero = slices.filter((s) => s.value > 0);
  const total = nonZero.reduce((sum, s) => sum + s.value, 0);

  const radius = 56;
  const circumference = 2 * Math.PI * radius;

  let cumulativeOffset = 0;
  const arcs = nonZero.map((slice, idx) => {
    const pct = total > 0 ? slice.value / total : 0;
    const dashLen = pct * circumference;
    const dashOffset = -cumulativeOffset;
    cumulativeOffset += dashLen;
    return {
      ...slice,
      idx,
      pct: Math.round(pct * 100),
      dashLen,
      dashOffset,
    };
  });

  const activeSlice = hoveredIdx !== null ? arcs[hoveredIdx] ?? null : null;

  return (
    <div className="flex flex-col rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-[0_1px_2px_rgba(46,49,51,0.04)]">
      <div className="mb-3">
        <h3 className="text-sm font-semibold text-[#2E3133]">{title}</h3>
        {subtitle && <p className="mt-0.5 text-xs text-[#666A6E]">{subtitle}</p>}
      </div>

      {total === 0 ? (
        <div className="flex flex-1 items-center justify-center py-10 text-xs text-[#666A6E]">
          {emptyText}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
          <div className="relative h-40 w-40 shrink-0">
            <svg viewBox="0 0 160 160" className="h-full w-full -rotate-90">
              <circle
                cx="80"
                cy="80"
                r={radius}
                fill="transparent"
                stroke="#F9F8F6"
                strokeWidth="22"
              />
              {arcs.map((arc, i) => {
                const isHovered = hoveredIdx === i;
                return (
                  <circle
                    key={arc.label}
                    cx="80"
                    cy="80"
                    r={radius}
                    fill="transparent"
                    stroke={arc.color}
                    strokeWidth={isHovered ? 26 : 22}
                    strokeDasharray={`${arc.dashLen} ${circumference}`}
                    strokeDashoffset={arc.dashOffset}
                    className="cursor-pointer transition-all duration-150"
                    onMouseEnter={() => setHoveredIdx(i)}
                    onMouseLeave={() => setHoveredIdx(null)}
                  />
                );
              })}
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
              <span className="max-w-[84px] truncate text-[10px] font-medium uppercase tracking-wide text-[#666A6E]">
                {activeSlice ? activeSlice.label : centerLabel}
              </span>
              <span className="text-xl font-bold text-[#2E3133]">
                {activeSlice ? activeSlice.value : total}
              </span>
              {activeSlice && (
                <span className="text-[11px] font-semibold text-[#D97D16]">
                  {activeSlice.pct}%
                </span>
              )}
            </div>
          </div>

          <div className="w-full flex-1 space-y-2 overflow-y-auto max-h-44 pr-1">
            {arcs.map((arc, i) => (
              <div
                key={arc.label}
                onMouseEnter={() => setHoveredIdx(i)}
                onMouseLeave={() => setHoveredIdx(null)}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs transition-colors ${
                  hoveredIdx === i ? "bg-[#FFF5E8]" : "hover:bg-[#FAF8F3]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: arc.color }}
                  />
                  <span className="truncate font-medium text-[#2E3133]" title={arc.label}>
                    {arc.label}
                  </span>
                </div>
                <div className="shrink-0 font-mono text-[11px] text-[#666A6E]">
                  <strong className="text-[#2E3133]">{arc.value}</strong>{" "}
                  <span className="text-[#666A6E]">({arc.pct}%)</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
