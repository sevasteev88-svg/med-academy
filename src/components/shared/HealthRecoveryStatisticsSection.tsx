"use client";

import React, { useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { PortalStatsAudience } from "@/lib/portal-statistics";
import type {
  PortalHealthStatistics,
  VasTrendPoint,
} from "@/lib/portal-health-statistics";

interface Props {
  audience: PortalStatsAudience;
  stats: PortalHealthStatistics;
}

function formatDateUk(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

export default function HealthRecoveryStatisticsSection({
  audience,
  stats,
}: Props) {
  const [selectedVasDate, setSelectedVasDate] = useState<string | null>(null);

  const journey = stats.recoveryJourney;
  const vasPoints = useMemo(() => journey?.vasPoints ?? [], [journey]);

  const selectedVasPoint: VasTrendPoint | null = useMemo(() => {
    if (vasPoints.length === 0) return null;
    if (selectedVasDate) {
      const found = vasPoints.find((p) => p.date === selectedVasDate);
      if (found) return found;
    }
    return vasPoints[vasPoints.length - 1];
  }, [vasPoints, selectedVasDate]);

  const handleVasChartClick = (chartState: any) => {
    const clickedDate = chartState?.activePayload?.[0]?.payload?.date;
    if (typeof clickedDate === "string") {
      setSelectedVasDate(clickedDate);
    }
  };

  const screeningLabel = (() => {
    const s = stats.screening;
    if (s.status === "missing") return "Немає даних";
    if (s.daysLeft === null) return "Немає даних";
    if (s.status === "expired") {
      return `Протерміновано на ${Math.abs(s.daysLeft)} дн.`;
    }
    if (s.daysLeft === 0) return "Спливає сьогодні";
    return `Залишилось ${s.daysLeft} дн.`;
  })();

  const screeningColorClass =
    stats.screening.status === "expired"
      ? "text-rose-300"
      : stats.screening.status === "expiring_soon"
      ? "text-amber-300"
      : stats.screening.status === "valid"
      ? "text-emerald-300"
      : "text-slate-400";

  return (
    <div className="space-y-4 pt-2">
      {/* БЛОК 1 ДЛЯ БАТЬКІВ: Доступність за сезон, медогляд і хронологія */}
      {audience === "parent" && (
        <>
          <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
            <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
              <span>🛡️</span>
              <span>Доступність за сезон та медогляд</span>
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Сезон: {formatDateUk(stats.seasonDateFrom)} —{" "}
              {formatDateUk(stats.seasonDateTo)}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                🟢 У строю за сезон
              </div>
              <div className="text-base sm:text-lg font-black text-white">
                {stats.availabilityPct}%
              </div>
              <div className="text-[11px] text-emerald-300 font-semibold">
                {stats.availableDaysInSeason} з {stats.seasonTotalDays} дн.
              </div>
            </div>

            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                🩺 Плановий медогляд
              </div>
              <div className={`text-base sm:text-lg font-black ${screeningColorClass}`}>
                {screeningLabel}
              </div>
              <div className="text-[11px] text-slate-400">
                {stats.screening.validUntil
                  ? `Дійсний до ${formatDateUk(stats.screening.validUntil)}`
                  : "Очікує внесення"}
              </div>
            </div>

            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                📋 Випадки за сезон
              </div>
              <div className="text-base sm:text-lg font-black text-white">
                {stats.injuriesCountInSeason + stats.illnessesCountInSeason === 0
                  ? "Без випадків"
                  : `${stats.injuriesCountInSeason + stats.illnessesCountInSeason}`}
              </div>
              <div className="text-[11px] text-slate-400">
                Травми: {stats.injuriesCountInSeason} · Хвороби:{" "}
                {stats.illnessesCountInSeason}
              </div>
            </div>
          </div>

          <section className="rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-5 space-y-2.5">
            <h3 className="text-sm font-black text-white flex items-center gap-1.5">
              <span>📅</span> Хронологія здоров&apos;я в сезоні
            </h3>

            {stats.seasonTimeline.length === 0 ? (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-300 font-semibold">
                ✓ У цьому сезоні травм та лікарняних не зафіксовано.
              </div>
            ) : (
              <div className="space-y-2">
                {stats.seasonTimeline.slice(0, 6).map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm shrink-0">
                        {item.caseCategory === "illness" ? "🤒" : "🩹"}
                      </span>
                      <div className="min-w-0">
                        <div className="font-bold text-white truncate">
                          {item.label}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {formatDateUk(item.dateOfInjury)}
                          {item.endDate ? ` — ${formatDateUk(item.endDate)}` : ""}
                          {item.daysMissed !== null
                            ? ` · ${item.daysMissed} дн.`
                            : ""}
                        </div>
                      </div>
                    </div>

                    <span
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border shrink-0 ${
                        item.status === "closed"
                          ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                          : "bg-amber-500/15 text-amber-200 border-amber-500/30"
                      }`}
                    >
                      {item.statusLabel}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {/* ДЛЯ ГРАВЦЯ БЕЗ АКТИВНОЇ ЧИ НЕДАВНЬОЇ ТРАВМИ */}
      {audience === "player" && !journey && (
        <div className="rounded-2xl bg-slate-900 border border-emerald-500/25 p-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <span className="text-xl">🟢</span>
            <div>
              <div className="text-xs sm:text-sm font-black text-white">
                Доступність у цьому сезоні: {stats.availabilityPct}%
              </div>
              <div className="text-[11px] text-slate-400">
                {stats.availableDaysInSeason} з {stats.seasonTotalDays} днів у строю
              </div>
            </div>
          </div>
        </div>
      )}

      {/* БЛОК 2 (ДЛЯ ОБОХ КАБІНЕТІВ): «Шлях до повернення» */}
      {journey && (
        <section className="rounded-2xl bg-slate-900 border border-sky-500/30 p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-2 flex-wrap">
            <div>
              <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-1.5">
                <span>🔄</span> Шлях до повернення
              </h2>
              <p className="text-xs text-sky-300 font-semibold mt-0.5">
                {journey.label} · з {formatDateUk(journey.dateOfInjury)}
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-xl bg-slate-950 border border-slate-800 text-[11px] font-bold text-slate-200">
              {journey.returnEstimateLabel}
            </span>
          </div>

          {/* 5-фазова шкала RTP */}
          <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between text-xs gap-2 flex-wrap">
              <span className="font-bold text-white">{journey.phaseTitle}</span>
              <span className="font-mono font-bold text-sky-300">
                {journey.progressPct}%
              </span>
            </div>
            <p className="text-[11px] text-slate-400 leading-snug">
              {journey.phaseTagline}
            </p>
            <div className="flex gap-1.5 pt-1">
              {[1, 2, 3, 4, 5].map((step) => (
                <div
                  key={step}
                  className={`flex-1 h-2 rounded-full transition-all ${
                    step < journey.currentRtpPhase
                      ? "bg-emerald-400"
                      : step === journey.currentRtpPhase
                      ? "bg-sky-400"
                      : "bg-slate-800"
                  }`}
                />
              ))}
            </div>
          </div>

          {/* Виконання домашнього ЛФК */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-0.5">
              <div className="text-[10px] font-bold uppercase text-slate-400">
                🏋️ Днів з ЛФК
              </div>
              <div className="text-base font-black text-white">
                {journey.lfkTrackedDays > 0
                  ? `${journey.lfkCompletedDays} з ${journey.lfkTrackedDays}`
                  : "Немає даних"}
              </div>
              <div className="text-[11px] text-emerald-300 font-semibold">
                {journey.lfkAdherencePct !== null
                  ? `${journey.lfkAdherencePct}% виконання`
                  : "Ще немає відміток"}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-0.5">
              <div className="text-[10px] font-bold uppercase text-slate-400">
                📉 Динаміка болю (ВАШ)
              </div>
              <div className="text-base font-black text-white">
                {journey.latestVas !== null
                  ? `${journey.latestVas} / 10`
                  : "Немає даних"}
              </div>
              <div className="text-[11px] text-slate-400">
                {journey.vasDelta !== null && journey.initialVas !== null
                  ? journey.vasDelta < 0
                    ? `Знизився з ${journey.initialVas}/10`
                    : journey.vasDelta === 0
                    ? `Без змін (${journey.initialVas}/10)`
                    : `Було ${journey.initialVas}/10`
                  : "Очікує оцінок болю"}
              </div>
            </div>
          </div>

          {/* Графік зниження болю (VAS 0-10) */}
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-200">
              Графік рівня болю (0 — без болю, 10 — сильний біль)
            </div>

            {vasPoints.length === 0 ? (
              <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-xs text-slate-400">
                Поки що немає щоденних оцінок болю (ВАШ).
              </div>
            ) : vasPoints.length === 1 ? (
              <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-xs text-slate-300">
                Перша оцінка болю ({formatDateUk(vasPoints[0].date)}):{" "}
                <strong className="text-white">{vasPoints[0].vasScore} / 10</strong>
              </div>
            ) : (
              <>
                <div className="h-44 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={vasPoints}
                      margin={{ top: 10, right: 10, left: -24, bottom: 0 }}
                      onClick={handleVasChartClick}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: "#94a3b8", fontSize: 10 }}
                        stroke="#334155"
                      />
                      <YAxis
                        domain={[0, 10]}
                        ticks={[0, 2, 4, 6, 8, 10]}
                        tick={{ fill: "#94a3b8", fontSize: 10 }}
                        stroke="#334155"
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#0f172a",
                          borderColor: "#334155",
                          borderRadius: "12px",
                          fontSize: "12px",
                          color: "#f8fafc",
                        }}
                        formatter={(value: any) => [`${value} / 10`, "Біль (ВАШ)"]}
                        labelFormatter={(label: any, payload: any) =>
                          payload?.[0]?.payload?.date
                            ? formatDateUk(payload[0].payload.date)
                            : String(label)
                        }
                      />
                      <Area
                        type="monotone"
                        dataKey="vasScore"
                        stroke="#38bdf8"
                        fill="#38bdf8"
                        fillOpacity={0.18}
                        strokeWidth={2}
                        dot={{ r: 3.5 }}
                        activeDot={{ r: 5.5 }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>

                {selectedVasPoint && (
                  <div className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 flex items-center justify-between text-xs">
                    <span className="text-slate-400">
                      Дата: {formatDateUk(selectedVasPoint.date)}
                    </span>
                    <span className="font-bold text-sky-300">
                      Біль (ВАШ): {selectedVasPoint.vasScore} / 10
                    </span>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
