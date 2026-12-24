"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, MoveHorizontal } from "lucide-react";

export function HorizontalScrollTable({
  children,
  watchKey,
  rightHint = "More columns on right",
}: {
  children: React.ReactNode;
  watchKey?: unknown;
  rightHint?: string;
}) {
  const topScrollRef = useRef<HTMLDivElement | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const syncingRef = useRef(false);
  const [contentWidth, setContentWidth] = useState(1100);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateIndicators = useCallback(() => {
    const el = bodyScrollRef.current;
    if (!el) return;
    setContentWidth(el.scrollWidth);
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateIndicators();
    const rafId = requestAnimationFrame(updateIndicators);
    const el = bodyScrollRef.current;
    const ro = typeof ResizeObserver !== "undefined" && el ? new ResizeObserver(updateIndicators) : null;
    if (el && ro) ro.observe(el);
    window.addEventListener("resize", updateIndicators);
    window.visualViewport?.addEventListener("resize", updateIndicators);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", updateIndicators);
      window.visualViewport?.removeEventListener("resize", updateIndicators);
      ro?.disconnect();
    };
  }, [watchKey, updateIndicators]);

  const handleTopScroll = () => {
    if (syncingRef.current) return;
    const top = topScrollRef.current;
    const body = bodyScrollRef.current;
    if (!top || !body) return;
    syncingRef.current = true;
    body.scrollLeft = top.scrollLeft;
    updateIndicators();
    requestAnimationFrame(() => {
      syncingRef.current = false;
    });
  };

  const handleBodyScroll = () => {
    if (syncingRef.current) return;
    const top = topScrollRef.current;
    const body = bodyScrollRef.current;
    if (!top || !body) return;
    syncingRef.current = true;
    top.scrollLeft = body.scrollLeft;
    updateIndicators();
    requestAnimationFrame(() => {
      syncingRef.current = false;
    });
  };

  const scrollByDelta = (delta: number) => {
    bodyScrollRef.current?.scrollBy({ left: delta, behavior: "smooth" });
  };

  const hasOverflow = canScrollLeft || canScrollRight;

  return (
    <div className="min-w-0 space-y-2">
      {/* Visible Left / Right Scroll Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] px-3 py-1.5 text-xs">
        <div className="flex items-center gap-2 text-[#666A6E]">
          <MoveHorizontal className="h-3.5 w-3.5 text-[#D97D16]" />
          <span>
            {hasOverflow
              ? canScrollRight && !canScrollLeft
                ? rightHint
                : canScrollLeft && canScrollRight
                  ? "Scroll left or right to view all columns"
                  : "Scroll left to return to start"
              : "All columns visible"}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!canScrollLeft}
            onClick={() => scrollByDelta(-320)}
            title="Scroll table left"
            className="inline-flex items-center gap-0.5 rounded-md border border-[#E5E0D5] bg-white px-2.5 py-1 text-xs font-semibold text-[#2E3133] hover:bg-[#FFF5E8] hover:text-[#B8660C] disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            Left
          </button>
          <button
            type="button"
            disabled={!canScrollRight}
            onClick={() => scrollByDelta(320)}
            title="Scroll table right"
            className={`inline-flex items-center gap-0.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors disabled:opacity-40 ${
              canScrollRight
                ? "border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C] hover:bg-[#FDE6C4]"
                : "border-[#E5E0D5] bg-white text-[#666A6E]"
            }`}
          >
            Right
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Top Synced Horizontal Scrollbar */}
      <div
        ref={topScrollRef}
        onScroll={handleTopScroll}
        className="erp-scroll overflow-x-auto rounded border border-[#E5E0D5] bg-[#F9F8F6]"
        aria-label="Top horizontal table scrollbar"
      >
        <div style={{ width: `${contentWidth}px`, height: "1px" }} />
      </div>

      {/* Main Scrollable Table Container with Edge Indicator Shadows */}
      <div className="relative min-w-0 rounded-lg border border-[#E5E0D5]">
        {canScrollLeft && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 z-10 w-4 bg-gradient-to-r from-[#2E3133]/10 to-transparent"
          />
        )}
        {canScrollRight && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 z-10 w-5 bg-gradient-to-l from-[#D97D16]/15 to-transparent"
          />
        )}
        <div
          ref={bodyScrollRef}
          onScroll={handleBodyScroll}
          className="erp-scroll overflow-x-auto"
        >
          {children}
        </div>
      </div>
    </div>
  );
}
