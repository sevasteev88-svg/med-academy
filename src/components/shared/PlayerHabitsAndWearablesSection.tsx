"use client";

import React, { useMemo, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type {
  PlayerHabitBadge,
  PortalWearableStatistics,
  WearableTrendPoint,
} from "@/lib/portal-insights-statistics";

interface Props {
  badges: PlayerHabitBadge[];
  wearableStats: PortalWearableStatistics | null;
}

type WearableMetric = "restingHrBpm" | "deviceScore" | "sleepHours";

function formatDateUk(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

export default function PlayerHabitsAndWearablesSection({
  badges,
  wearableStats,
}: Props) {
  const [wearableMetric, setWearableMetric] =
    useState<WearableMetric>("restingHrBpm");
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const wearablePoints = useMemo(() => {
    if (!wearableStats) return [];
    return wearableStats.points.filter((p) => p[wearableMetric] !== null);
  }, [wearableStats, wearableMetric]);

  const selectedPoint: WearableTrendPoint | null = useMemo(() => {
    if (!wearableStats || wearableStats.points.length === 0) return null;
    if (selectedDate) {
      const found = wearableStats.points.find((p) => p.date === selectedDate);
      if (found) return found;
    }
    return wearableStats.points[wearableStats.points.length - 1];
  }, [wearableStats, selectedDate]);

  const handleChartClick = (chartState: any) => {
    const clickedDate = chartState?.activePayload?.[0]?.payload?.date;
    if (typeof clickedDate === "string") {
      setSelectedDate(clickedDate);
    }
  };

  const achievedCount = badges.filter((b) => b.achieved).length;

  return (
    <div className="space-y-4 pt-2">
      {/* БЛОК 1: Досягнення за регулярність і чесність */}
      {badges.length > 0 && (
        <section className="rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-1.5">
                <span>🏅</span> Мої звички та досягнення
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Нагороди видаються лише за регулярність і чесність — не за високі бали самопочуття.
              </p>
            </div>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
              Відкрито: {achievedCount} з {badges.length}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {badges.map((b) => (
              <div
                key={b.id}
                className={`p-3 rounded-xl border space-y-2 transition ${
                  b.achieved
                    ? "bg-emerald-950/25 border-emerald-500/35"
                    : "bg-slate-950/80 border-slate-800"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-lg shrink-0">{b.icon}</span>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">
                        {b.title}
                      </div>
                      <div className="text-[10px] text-slate-400 leading-snug">
                        {b.description}
                      </div>
                    </div>
                  </div>
                  {b.achieved ? (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 shrink-0">
                      ✓ Отримано
                    </span>
                  ) : (
                    <span className="text-[10px] font-mono font-bold text-slate-400 shrink-0">
                      {b.current}/{b.target}
                    </span>
                  )}
                </div>

                <div className="h-1.5 w-full rounded-full bg-slate-900 overflow-hidden">
                  <div
                    style={{ width: `${b.progressPct}%` }}
                    className={`h-full rounded-full transition-all ${
                      b.achieved ? "bg-emerald-400" : "bg-sky-500"
                    }`}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* БЛОК 2: Показники зі смарт-годинника (30 днів) */}
      <section className="rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-1.5">
              <span>⌚</span> Показники смарт-годинника (30 днів)
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {wearableStats && wearableStats.entriesCount > 0
                ? `${wearableStats.deviceLabel} · Записів: ${wearableStats.entriesCount}`
                : "Apple Watch, Garmin, WHOOP, Oura Ring (опціонально)"}
            </p>
          </div>
        </div>

        {!wearableStats || wearableStats.entriesCount === 0 ? (
          <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 text-xs text-slate-400 leading-relaxed">
            Немає даних зі смарт-годинника за останні 30 днів. Якщо користуєшся
            трекером, додавай показники в щоденній анкеті — тут з&apos;явиться твій
            графік пульсу спокою та відновлення.
          </div>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                <div className="text-[10px] text-slate-400 font-bold uppercase">
                  ❤️ Пульс спокою
                </div>
                <div className="text-sm sm:text-base font-black text-white mt-0.5">
                  {wearableStats.averages.restingHrBpm !== null
                    ? `${wearableStats.averages.restingHrBpm} уд/хв`
                    : "Немає даних"}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                <div className="text-[10px] text-slate-400 font-bold uppercase">
                  ⚡ Відновлення
                </div>
                <div className="text-sm sm:text-base font-black text-white mt-0.5">
                  {wearableStats.averages.deviceScore !== null
                    ? `${wearableStats.averages.deviceScore}%`
                    : "Немає даних"}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                <div className="text-[10px] text-slate-400 font-bold uppercase">
                  😴 Сон з трекера
                </div>
                <div className="text-sm sm:text-base font-black text-white mt-0.5">
                  {wearableStats.averages.sleepHours !== null
                    ? `${wearableStats.averages.sleepHours} год`
                    : "Немає даних"}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "restingHrBpm", label: "❤️ Пульс спокою" },
                  { id: "deviceScore", label: "⚡ Відновлення (%)" },
                  { id: "sleepHours", label: "😴 Сон (год)" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setWearableMetric(tab.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                    wearableMetric === tab.id
                      ? "bg-sky-500/20 text-sky-200 border-sky-500/40"
                      : "bg-slate-950 text-slate-400 border-slate-800 hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {wearablePoints.length === 0 ? (
              <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-xs text-slate-400">
                Немає даних для обраної метрики.
              </div>
            ) : (
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={wearablePoints}
                    margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                    onClick={handleChartClick}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: "#94a3b8", fontSize: 10 }}
                      stroke="#334155"
                    />
                    <YAxis
                      domain={["auto", "auto"]}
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
                      labelFormatter={(label: any, payload: any) =>
                        payload?.[0]?.payload?.date
                          ? formatDateUk(payload[0].payload.date)
                          : String(label)
                      }
                    />
                    <Line
                      type="monotone"
                      dataKey={wearableMetric}
                      stroke={
                        wearableMetric === "restingHrBpm"
                          ? "#f43f5e"
                          : wearableMetric === "deviceScore"
                          ? "#34d399"
                          : "#38bdf8"
                      }
                      strokeWidth={2}
                      dot={{ r: 3.5 }}
                      activeDot={{ r: 5.5 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}

            {selectedPoint && (
              <div className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 flex items-center justify-between gap-2 text-xs flex-wrap">
                <span className="text-slate-400">
                  {formatDateUk(selectedPoint.date)}
                </span>
                <div className="flex items-center gap-3 font-bold">
                  {selectedPoint.restingHrBpm !== null && (
                    <span className="text-rose-300">
                      {selectedPoint.restingHrBpm} уд/хв
                    </span>
                  )}
                  {selectedPoint.deviceScore !== null && (
                    <span className="text-emerald-300">
                      {selectedPoint.deviceScore}%
                    </span>
                  )}
                  {selectedPoint.sleepHours !== null && (
                    <span className="text-sky-300">
                      {selectedPoint.sleepHours} год
                    </span>
                  )}
                </div>
              </div>
            )}

            <p className="text-[10px] text-slate-500 leading-relaxed">
              Дані трекера є орієнтовними та не є медичним діагнозом.
            </p>
          </>
        )}
      </section>
    </div>
  );
}
