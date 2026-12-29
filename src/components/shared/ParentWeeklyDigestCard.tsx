"use client";

import React from "react";
import type { ParentWeeklyDigest } from "@/lib/portal-insights-statistics";

interface Props {
  digest: ParentWeeklyDigest;
}

function formatDateUk(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}`;
}

export default function ParentWeeklyDigestCard({ digest }: Props) {
  return (
    <section className="rounded-2xl bg-gradient-to-br from-sky-950/70 via-slate-900 to-slate-900 border border-sky-500/35 p-4 sm:p-5 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
          <span>✨</span>
          <span>Підсумок тижня</span>
        </h2>
        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-sky-500/15 text-sky-300 border border-sky-500/30">
          {formatDateUk(digest.dateFrom)} — {formatDateUk(digest.dateTo)}
        </span>
      </div>

      <p className="text-xs sm:text-sm font-semibold text-slate-100 leading-relaxed">
        {digest.headline}
      </p>

      {digest.hasData && digest.bullets.length > 0 && (
        <div className="space-y-2 pt-0.5">
          {digest.bullets.map((b) => {
            const boxStyle =
              b.tone === "positive"
                ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-100"
                : b.tone === "attention"
                ? "bg-amber-500/10 border-amber-500/30 text-amber-100"
                : "bg-slate-950/80 border-slate-800 text-slate-200";
            return (
              <div
                key={b.id}
                className={`p-2.5 rounded-xl border text-xs leading-relaxed flex items-start gap-2 ${boxStyle}`}
              >
                <span className="text-sm shrink-0">{b.icon}</span>
                <span>{b.text}</span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
