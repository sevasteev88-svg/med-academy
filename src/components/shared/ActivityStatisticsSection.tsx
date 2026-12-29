"use client";

import React, { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { PortalStatsAudience } from "@/lib/portal-statistics";
import type {
  ActivitySessionPoint,
  PortalActivityStatistics,
} from "@/lib/portal-activity-statistics";
import { PORTAL_WEEKLY_LOAD_META } from "@/lib/portal-statistics-constants";
import { BORG_CR10_SCALE, type RpeScore } from "@/types/workload";

interface Props {
  audience: PortalStatsAudience;
  stats: PortalActivityStatistics;
}

function formatDateUk(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

function formatMinutesUk(mins: number): string {
  if (!Number.isFinite(mins) || mins <= 0) return "0 хв";
  if (mins < 60) return `${Math.round(mins)} хв`;
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return m > 0 ? `${h} год ${m} хв` : `${h} год`;
}

export default function ActivityStatisticsSection({ audience, stats }: Props) {
  const rpePoints = useMemo(
    () =>
      stats.points.filter(
        (p) => p.attendanceStatus === "present" && p.playerRpe !== null
      ),
    [stats.points]
  );

  const [selectedRpePointId, setSelectedRpePointId] = useState<string | null>(
    null
  );

  const selectedRpePoint: ActivitySessionPoint | null = useMemo(() => {
    if (rpePoints.length === 0) return null;
    if (selectedRpePointId) {
      const found = rpePoints.find((p) => p.id === selectedRpePointId);
      if (found) return found;
    }
    return rpePoints[rpePoints.length - 1];
  }, [rpePoints, selectedRpePointId]);

  const weeklyMeta = PORTAL_WEEKLY_LOAD_META[stats.weeklyLoad.level];
  const recentHistory = useMemo(
    () => [...stats.points].reverse().slice(0, 8),
    [stats.points]
  );

  const handleRpeChartClick = (chartState: any) => {
    const clickedId = chartState?.activePayload?.[0]?.payload?.id;
    if (typeof clickedId === "string") {
      setSelectedRpePointId(clickedId);
    }
  };

  return (
    <div className="space-y-4 pt-2">
      {/* Заголовок секції */}
      <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
        <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
          <span>⚽</span>
          <span>
            {audience === "parent"
              ? "Відвідуваність, тренування та навантаження"
              : "Мої тренування та матчі"}
          </span>
        </h2>
        <p className="text-[11px] text-slate-400 mt-0.5">
          Період: {formatDateUk(stats.dateFrom)} — {formatDateUk(stats.dateTo)}
        </p>
      </div>

      {/* Сітка 4 KPI-карток */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            🏃 Тренування
          </div>
          <div className="text-base sm:text-lg font-black text-white">
            {stats.totalRecordedSessions > 0
              ? `${stats.trainingsCount}`
              : "Немає даних"}
          </div>
          <div className="text-[11px] text-sky-300 font-semibold">
            {stats.trainingsCount > 0
              ? formatMinutesUk(stats.trainingMinutes)
              : "Занять ще немає"}
          </div>
        </div>

        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            ⚽ Матчі
          </div>
          <div className="text-base sm:text-lg font-black text-white">
            {stats.totalRecordedSessions > 0
              ? `${stats.matchesCount}`
              : "Немає даних"}
          </div>
          <div className="text-[11px] text-emerald-300 font-semibold">
            {stats.matchesCount > 0
              ? formatMinutesUk(stats.matchMinutes)
              : "Матчів ще немає"}
          </div>
        </div>

        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            {audience === "parent" ? "⏱️ Загальний час" : "⏱️ Активність"}
          </div>
          <div className="text-base sm:text-lg font-black text-white">
            {stats.presentSessionsCount > 0
              ? formatMinutesUk(stats.totalMinutes)
              : "Немає даних"}
          </div>
          <div className="text-[11px] text-slate-400">
            {stats.avgSessionMinutes !== null
              ? `~${stats.avgSessionMinutes} хв / заняття`
              : "Очікує записів"}
          </div>
        </div>

        {audience === "parent" ? (
          <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              ✅ Відвідуваність
            </div>
            <div className="text-base sm:text-lg font-black text-white">
              {stats.attendancePct !== null
                ? `${stats.attendancePct}%`
                : "Немає даних"}
            </div>
            <div className="text-[11px] text-slate-400">
              {stats.totalRecordedSessions > 0
                ? `${stats.presentSessionsCount} з ${stats.totalRecordedSessions} занять`
                : "Без відміток"}
            </div>
          </div>
        ) : (
          <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              🔥 Середня важкість
            </div>
            <div className="text-base sm:text-lg font-black text-white">
              {stats.avgPlayerRpe !== null
                ? `${stats.avgPlayerRpe} / 10`
                : "Немає даних"}
            </div>
            <div className="text-[11px] text-slate-400">
              {stats.ratedSessionsCount > 0
                ? `Оцінено: ${stats.ratedSessionsCount} занять`
                : "Оцінок ще немає"}
            </div>
          </div>
        )}
      </div>

      {/* Блоки для БАТЬКІВ */}
      {audience === "parent" && (
        <>
          {/* Рівень навантаження за останні 7 днів */}
          <section className="rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-sm font-black text-white flex items-center gap-1.5">
                <span>⚡</span> Рівень навантаження за останні 7 днів
              </h3>
              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${weeklyMeta.badgeClass}`}
              >
                {stats.weeklyLoad.label}
              </span>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              {stats.weeklyLoad.description}
            </p>

            {stats.weeklyLoad.sessionsCount7d > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 pt-1">
                <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 font-semibold">
                  Занять за тиждень: {stats.weeklyLoad.sessionsCount7d}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 font-semibold">
                  Разом: {formatMinutesUk(stats.weeklyLoad.minutes7d)}
                </span>
              </div>
            )}

            {stats.weeklyLoad.reactionSummary && (
              <div className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 text-xs text-sky-200">
                💬 {stats.weeklyLoad.reactionSummary}
              </div>
            )}
          </section>

          {/* Причини пропусків */}
          <section className="rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-5 space-y-2.5">
            <h3 className="text-sm font-black text-white flex items-center gap-1.5">
              <span>📅</span> Причини пропусків
            </h3>

            {stats.totalRecordedSessions === 0 ? (
              <p className="text-xs text-slate-400">
                Немає даних про відвідуваність за обраний період.
              </p>
            ) : stats.absentSessionsCount === 0 ? (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-300 font-semibold">
                ✓ За обраний період пропусків не зафіксовано.
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {stats.absenceBreakdown.map((item) => (
                  <span
                    key={item.id}
                    className="px-2.5 py-1 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-slate-200 font-semibold"
                  >
                    {item.icon} {item.label} · {item.count}
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* Останні заняття */}
          <section className="rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-5 space-y-2.5">
            <h3 className="text-sm font-black text-white flex items-center gap-1.5">
              <span>📋</span> Останні заняття
            </h3>

            {recentHistory.length === 0 ? (
              <p className="text-xs text-slate-400">
                За обраний період занять ще не зафіксовано.
              </p>
            ) : (
              <div className="space-y-2">
                {recentHistory.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm shrink-0">
                        {item.sessionTypeIcon}
                      </span>
                      <div className="min-w-0">
                        <div className="font-bold text-white truncate">
                          {item.sessionTypeLabel}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {formatDateUk(item.date)}
                        </div>
                      </div>
                    </div>

                    {item.attendanceStatus === "present" ? (
                      <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-bold text-[11px] shrink-0">
                        {item.durationMinutes > 0
                          ? formatMinutesUk(item.durationMinutes)
                          : "Був(ла)"}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-200 font-semibold text-[11px] shrink-0">
                        Пропуск
                        {item.absenceCategoryLabel
                          ? ` · ${item.absenceCategoryLabel}`
                          : ""}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {/* Блок для ГРАВЦЯ: графік RPE 0-10 */}
      {audience === "player" && (
        <section className="rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-5 space-y-3">
          <div>
            <h3 className="text-sm font-black text-white flex items-center gap-1.5">
              <span>🔥</span> Оцінка важкості тренувань і матчів (0–10)
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Натисни на стовпчик, щоб переглянути деталі заняття
            </p>
          </div>

          {rpePoints.length === 0 ? (
            <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 text-xs text-slate-400 leading-relaxed">
              Поки що немає твоїх оцінок важкості за обраний період. Після
              тренування чи матчу оцінюй навантаження — тут з&apos;явиться твій
              графік ритму.
            </div>
          ) : (
            <>
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={rpePoints}
                    margin={{ top: 10, right: 8, left: -24, bottom: 0 }}
                    onClick={handleRpeChartClick}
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
                      formatter={(value: any) => [`${value} / 10`, "Важкість"]}
                      labelFormatter={(label: any, payload: any) =>
                        payload?.[0]?.payload?.date
                          ? formatDateUk(payload[0].payload.date)
                          : String(label)
                      }
                    />
                    <Bar dataKey="playerRpe" radius={[6, 6, 0, 0]} maxBarSize={28}>
                      {rpePoints.map((pt) => (
                        <Cell
                          key={pt.id}
                          fill={pt.rpeColor || "#38bdf8"}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              {selectedRpePoint && selectedRpePoint.playerRpe !== null && (
                <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-bold text-white flex items-center gap-1.5">
                      <span>{selectedRpePoint.sessionTypeIcon}</span>
                      <span>
                        {selectedRpePoint.sessionTypeLabel} ·{" "}
                        {formatDateUk(selectedRpePoint.date)}
                      </span>
                    </span>
                    <span className="text-xs font-mono font-bold text-amber-300">
                      {selectedRpePoint.playerRpe} / 10
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-300">
                    Тривалість:{" "}
                    <strong>
                      {formatMinutesUk(selectedRpePoint.durationMinutes)}
                    </strong>
                    {" · "}
                    {
                      BORG_CR10_SCALE[selectedRpePoint.playerRpe as RpeScore]
                        ?.label
                    }
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
