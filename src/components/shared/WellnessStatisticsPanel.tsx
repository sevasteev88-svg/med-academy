"use client";

import React, { useMemo, useState, useTransition } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type {
  PortalStatsAudience,
  PortalStatsPeriod,
  PortalWellnessStatistics,
  WellnessStatsPoint,
} from "@/lib/portal-statistics";
import {
  PORTAL_STATS_PERIODS,
  SLEEP_NORM_DISCLAIMER_UA,
} from "@/lib/portal-statistics-constants";
import type { PortalActivityStatistics } from "@/lib/portal-activity-statistics";
import type { PortalGrowthStatistics } from "@/lib/portal-growth-statistics";
import type { PortalHealthStatistics } from "@/lib/portal-health-statistics";
import type {
  ParentWeeklyDigest,
  PlayerHabitBadge,
  PortalWearableStatistics,
} from "@/lib/portal-insights-statistics";
import ActivityStatisticsSection from "@/components/shared/ActivityStatisticsSection";
import GrowthStatisticsSection from "@/components/shared/GrowthStatisticsSection";
import HealthRecoveryStatisticsSection from "@/components/shared/HealthRecoveryStatisticsSection";
import ParentWeeklyDigestCard from "@/components/shared/ParentWeeklyDigestCard";
import PlayerHabitsAndWearablesSection from "@/components/shared/PlayerHabitsAndWearablesSection";

type MetricFilter = "all" | "sleep" | "fatigue" | "soreness" | "stress";

interface Props {
  audience: PortalStatsAudience;
  initialStats: PortalWellnessStatistics;
  initialActivityStats?: PortalActivityStatistics | null;
  growthStats?: PortalGrowthStatistics | null;
  healthStats?: PortalHealthStatistics | null;
  weeklyDigest?: ParentWeeklyDigest | null;
  habitBadges?: PlayerHabitBadge[] | null;
  wearableStats?: PortalWearableStatistics | null;
  onLoadPeriod: (
    period: PortalStatsPeriod
  ) => Promise<{
    stats?: PortalWellnessStatistics;
    activityStats?: PortalActivityStatistics;
    error?: string;
  }>;
}

function formatDateUk(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

function formatSourceLabel(source: WellnessStatsPoint["source"]): string {
  if (source === "parent_portal") return "Заповнили батьки";
  if (source === "kiosk") return "Клубний кіоск";
  if (source === "staff") return "Медичний штаб";
  return "Заповнив гравець";
}

export default function WellnessStatisticsPanel({
  audience,
  initialStats,
  initialActivityStats = null,
  growthStats = null,
  healthStats = null,
  weeklyDigest = null,
  habitBadges = null,
  wearableStats = null,
  onLoadPeriod,
}: Props) {
  const [stats, setStats] = useState<PortalWellnessStatistics>(initialStats);
  const [activityStats, setActivityStats] =
    useState<PortalActivityStatistics | null>(initialActivityStats);
  const [selectedPeriod, setSelectedPeriod] = useState<PortalStatsPeriod>(
    initialStats.period
  );
  const [activeMetric, setActiveMetric] = useState<MetricFilter>("all");
  const [selectedDayDate, setSelectedDayDate] = useState<string | null>(
    initialStats.points.length > 0
      ? initialStats.points[initialStats.points.length - 1].date
      : null
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const effectiveActiveMetric: MetricFilter =
    stats.isPrivacyProtected && activeMetric === "stress" ? "all" : activeMetric;

  const handlePeriodChange = (period: PortalStatsPeriod) => {
    if (period === selectedPeriod) return;
    setLoadError(null);
    setSelectedPeriod(period);
    startTransition(async () => {
      try {
        const res = await onLoadPeriod(period);
        if (res.error || !res.stats) {
          setLoadError(res.error || "Не вдалося завантажити статистику.");
          return;
        }
        setStats(res.stats);
        if (res.activityStats) {
          setActivityStats(res.activityStats);
        }
        setSelectedDayDate(
          res.stats.points.length > 0
            ? res.stats.points[res.stats.points.length - 1].date
            : null
        );
      } catch {
        setLoadError("Помилка з'єднання при завантаженні статистики.");
      }
    });
  };

  const selectedPoint = useMemo(() => {
    if (stats.points.length === 0) return null;
    if (selectedDayDate) {
      const found = stats.points.find((p) => p.date === selectedDayDate);
      if (found) return found;
    }
    return stats.points[stats.points.length - 1];
  }, [stats.points, selectedDayDate]);

  const sleepChartPoints = useMemo(
    () => stats.points.filter((p) => p.sleepHours !== null),
    [stats.points]
  );

  const metricTabs: Array<{ id: MetricFilter; label: string }> = [
    { id: "all", label: "Усі разом" },
    { id: "sleep", label: "😴 Сон" },
    { id: "fatigue", label: "⚡ Бадьорість" },
    { id: "soreness", label: "🦵 М'язи" },
    ...(!stats.isPrivacyProtected
      ? [{ id: "stress" as const, label: "🧘 Спокій" }]
      : []),
  ];

  const handleChartClick = (chartState: any) => {
    const clickedDate =
      chartState?.activePayload?.[0]?.payload?.date ||
      chartState?.activeLabel;
    if (typeof clickedDate === "string") {
      // Якщо activeLabel — це DD.MM, шукаємо за label, інакше за date
      const byDate = stats.points.find((p) => p.date === clickedDate);
      if (byDate) {
        setSelectedDayDate(byDate.date);
        return;
      }
      const byLabel = stats.points.find((p) => p.label === clickedDate);
      if (byLabel) {
        setSelectedDayDate(byLabel.date);
      }
    }
  };

  return (
    <div className="space-y-4">
      {audience === "parent" && weeklyDigest && (
        <ParentWeeklyDigestCard digest={weeklyDigest} />
      )}

      {/* Шапка + Перемикач періоду */}
      <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
              <span>📊</span>
              <span>
                {audience === "parent"
                  ? "Режим та самопочуття дитини"
                  : "Моя статистика: режим і самопочуття"}
              </span>
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Період: {formatDateUk(stats.dateFrom)} — {formatDateUk(stats.dateTo)}
            </p>
          </div>

          <div className="inline-flex rounded-xl bg-slate-950 p-1 border border-slate-800 self-start sm:self-auto">
            {PORTAL_STATS_PERIODS.map((p) => {
              const active = selectedPeriod === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={isPending}
                  onClick={() => handlePeriodChange(p.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer disabled:opacity-60 ${
                    active
                      ? "bg-sky-600/30 text-white border border-sky-500/40"
                      : "text-slate-400 hover:text-white border border-transparent"
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        {isPending && (
          <div className="text-[11px] text-sky-300 font-semibold">
            Оновлення даних за період...
          </div>
        )}

        {loadError && (
          <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-300">
            {loadError}
          </div>
        )}

        {/* Повідомлення про приватність 14+ для батьків */}
        {audience === "parent" && stats.isPrivacyProtected && (
          <div className="p-3 rounded-xl bg-slate-950/80 border border-sky-500/25 text-[11px] text-slate-300 leading-relaxed flex items-start gap-2">
            <span className="text-sm shrink-0">🔒</span>
            <span>
              Для гравців віком від 14 років шкала емоційного стану (стресу) та особисті текстові нотатки дитини залишаються конфіденційними між гравцем і медичним штабом клубу.
            </span>
          </div>
        )}
      </div>

      {/* Сітка KPI (4 картки) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            📋 Регулярність
          </div>
          <div className="text-base sm:text-lg font-black text-white">
            {stats.filledDays > 0
              ? `${stats.filledDays}/${stats.totalDaysInPeriod} дн.`
              : "Немає даних"}
          </div>
          <div className="text-[11px] text-sky-300 font-semibold">
            {stats.filledDays > 0 ? `${stats.compliancePct}% заповнення` : "Анкет ще немає"}
          </div>
        </div>

        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            😴 Середній сон
          </div>
          <div className="text-base sm:text-lg font-black text-white">
            {stats.averages.sleepHours !== null
              ? `${stats.averages.sleepHours} год`
              : "Немає даних"}
          </div>
          <div className="text-[11px] text-slate-400">
            Норма: <span className="text-emerald-300 font-semibold">{stats.sleepNorm.label}</span>
          </div>
        </div>

        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            ⚡ Самопочуття
          </div>
          <div className="text-base sm:text-lg font-black text-white">
            {stats.averages.avgScore !== null
              ? `${stats.averages.avgScore} / 5`
              : "Немає даних"}
          </div>
          <div className="text-[11px] text-slate-400">
            Середній бал за період
          </div>
        </div>

        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            🩺 Біль / нездужання
          </div>
          <div className="text-base sm:text-lg font-black text-white">
            {stats.filledDays === 0
              ? "Немає даних"
              : stats.painDaysCount + stats.illnessDaysCount === 0
              ? "Без скарг"
              : `${stats.painDaysCount + stats.illnessDaysCount} дн.`}
          </div>
          <div className="text-[11px] text-slate-400">
            {stats.filledDays > 0
              ? `Біль: ${stats.painDaysCount} · Нездуж.: ${stats.illnessDaysCount}`
              : "Очікує відміток"}
          </div>
        </div>
      </div>

      {/* Графік 1: Тривалість сну (години) */}
      <section className="rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-sm font-black text-white flex items-center gap-1.5">
              <span>😴</span> Тривалість сну (години)
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Вікова норма: {stats.sleepNorm.label}
            </p>
          </div>
          {stats.sleepTrackedDaysCount > 0 && (
            <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              У межах норми: {stats.sleepNormDaysCount} з {stats.sleepTrackedDaysCount} дн.
            </span>
          )}
        </div>

        {sleepChartPoints.length === 0 ? (
          <div className="py-8 text-center rounded-xl bg-slate-950/70 border border-slate-800/80 text-xs text-slate-400">
            Немає даних про тривалість сну за обраний період.
          </div>
        ) : (
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={sleepChartPoints}
                margin={{ top: 10, right: 8, left: -20, bottom: 0 }}
                onClick={handleChartClick}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "#94a3b8", fontSize: 10 }}
                  stroke="#334155"
                />
                <YAxis
                  domain={[0, 12]}
                  ticks={[0, 4, 6, 8, 10, 12]}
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
                  formatter={(value: any) => [`${value} год`, "Сон"]}
                  labelFormatter={(label: any, payload: any) =>
                    payload?.[0]?.payload?.date
                      ? formatDateUk(payload[0].payload.date)
                      : String(label)
                  }
                />
                <ReferenceLine
                  y={stats.sleepNorm.minHours}
                  stroke="#34d399"
                  strokeDasharray="4 4"
                  label={{
                    value: `Норма ${stats.sleepNorm.minHours}+ год`,
                    position: "insideTopRight",
                    fill: "#34d399",
                    fontSize: 10,
                  }}
                />
                <Bar dataKey="sleepHours" radius={[6, 6, 0, 0]} maxBarSize={28}>
                  {sleepChartPoints.map((pt) => {
                    const hrs = pt.sleepHours ?? 0;
                    const color =
                      hrs >= stats.sleepNorm.minHours
                        ? "#10b981"
                        : hrs >= stats.sleepNorm.minHours - 1
                        ? "#f59e0b"
                        : "#f43f5e";
                    return <Cell key={pt.date} fill={color} />;
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        <p className="text-[10px] text-slate-500 leading-relaxed">
          {SLEEP_NORM_DISCLAIMER_UA}
        </p>
      </section>

      {/* Графік 2: Динаміка самопочуття (1-5) */}
      <section className="rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-white flex items-center gap-1.5">
              <span>📈</span> Динаміка самопочуття (шкала 1–5)
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Натисніть на точку графіка, щоб переглянути деталі за день
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {metricTabs.map((tab) => {
            const active = effectiveActiveMetric === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveMetric(tab.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                  active
                    ? "bg-sky-500/20 text-sky-200 border-sky-500/40"
                    : "bg-slate-950 text-slate-400 border-slate-800 hover:text-white"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {stats.points.length === 0 ? (
          <div className="py-8 text-center rounded-xl bg-slate-950/70 border border-slate-800/80 text-xs text-slate-400">
            Немає заповнених анкет самопочуття за обраний період.
          </div>
        ) : (
          <>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={stats.points}
                  margin={{ top: 10, right: 10, left: -24, bottom: 0 }}
                  onClick={handleChartClick}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: "#94a3b8", fontSize: 10 }}
                    stroke="#334155"
                  />
                  <YAxis
                    domain={[1, 5]}
                    ticks={[1, 2, 3, 4, 5]}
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
                  {(effectiveActiveMetric === "all" || effectiveActiveMetric === "sleep") && (
                    <Line
                      type="monotone"
                      dataKey="sleepQuality"
                      name="Сон"
                      stroke="#38bdf8"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      activeDot={{ r: 5 }}
                      connectNulls={false}
                    />
                  )}
                  {(effectiveActiveMetric === "all" || effectiveActiveMetric === "fatigue") && (
                    <Line
                      type="monotone"
                      dataKey="fatigue"
                      name="Бадьорість"
                      stroke="#34d399"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      activeDot={{ r: 5 }}
                      connectNulls={false}
                    />
                  )}
                  {(effectiveActiveMetric === "all" || effectiveActiveMetric === "soreness") && (
                    <Line
                      type="monotone"
                      dataKey="soreness"
                      name="М'язи"
                      stroke="#fbbf24"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      activeDot={{ r: 5 }}
                      connectNulls={false}
                    />
                  )}
                  {!stats.isPrivacyProtected &&
                    (effectiveActiveMetric === "all" || effectiveActiveMetric === "stress") && (
                      <Line
                        type="monotone"
                        dataKey="stress"
                        name="Спокій"
                        stroke="#a78bfa"
                        strokeWidth={2}
                        dot={{ r: 3 }}
                        activeDot={{ r: 5 }}
                        connectNulls={false}
                      />
                    )}
                </LineChart>
              </ResponsiveContainer>
            </div>

            {/* Картка деталей обраного дня (зручно на смартфоні без hover) */}
            {selectedPoint && (
              <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-bold text-white">
                    Деталі за {formatDateUk(selectedPoint.date)}
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-900 border border-slate-700 text-slate-300">
                    {formatSourceLabel(selectedPoint.source)}
                  </span>
                </div>

                <div
                  className={`grid gap-2 text-center text-[11px] ${
                    stats.isPrivacyProtected ? "grid-cols-4" : "grid-cols-5"
                  }`}
                >
                  <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <div className="text-slate-400 text-[10px]">Сон (год)</div>
                    <div className="font-bold text-white mt-0.5">
                      {selectedPoint.sleepHours !== null
                        ? `${selectedPoint.sleepHours}`
                        : "—"}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <div className="text-slate-400 text-[10px]">Сон</div>
                    <div className="font-bold text-sky-300 mt-0.5">
                      {selectedPoint.sleepQuality !== null
                        ? `${selectedPoint.sleepQuality}/5`
                        : "—"}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <div className="text-slate-400 text-[10px]">Бадьорість</div>
                    <div className="font-bold text-emerald-300 mt-0.5">
                      {selectedPoint.fatigue !== null
                        ? `${selectedPoint.fatigue}/5`
                        : "—"}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                    <div className="text-slate-400 text-[10px]">М&apos;язи</div>
                    <div className="font-bold text-amber-300 mt-0.5">
                      {selectedPoint.soreness !== null
                        ? `${selectedPoint.soreness}/5`
                        : "—"}
                    </div>
                  </div>
                  {!stats.isPrivacyProtected && (
                    <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                      <div className="text-slate-400 text-[10px]">Спокій</div>
                      <div className="font-bold text-violet-300 mt-0.5">
                        {selectedPoint.stress !== null
                          ? `${selectedPoint.stress}/5`
                          : "—"}
                      </div>
                    </div>
                  )}
                </div>

                {(selectedPoint.pain || selectedPoint.illness) && (
                  <div className="flex flex-wrap gap-1.5 pt-1 text-[11px]">
                    {selectedPoint.pain && (
                      <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-200">
                        🩹 Біль
                        {selectedPoint.painLocationLabels.length > 0
                          ? `: ${selectedPoint.painLocationLabels.join(", ")}`
                          : ""}
                      </span>
                    )}
                    {selectedPoint.illness && (
                      <span className="px-2 py-0.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-200">
                        🤒 Ознаки нездужання
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </section>

      {/* Блок скарг на біль та нездужання */}
      <section className="rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-5 space-y-2.5">
        <h3 className="text-sm font-black text-white flex items-center gap-1.5">
          <span>🩺</span> Скарги на біль та нездужання
        </h3>

        {stats.filledDays === 0 ? (
          <p className="text-xs text-slate-400">
            Немає даних за обраний період.
          </p>
        ) : stats.painDaysCount === 0 && stats.illnessDaysCount === 0 ? (
          <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-300 font-semibold">
            ✓ За обраний період скарг на біль чи нездужання не зафіксовано.
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="text-xs text-slate-300">
              Відмічено днів з болем:{" "}
              <strong className="text-amber-300">{stats.painDaysCount}</strong> · з
              нездужанням:{" "}
              <strong className="text-rose-300">{stats.illnessDaysCount}</strong>
            </div>

            {stats.topPainLocations.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {stats.topPainLocations.map((loc) => (
                  <span
                    key={loc.id}
                    className="px-2.5 py-1 rounded-xl bg-slate-950 border border-amber-500/30 text-[11px] text-amber-200 font-semibold"
                  >
                    {loc.icon} {loc.label} · {loc.count} дн.
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Блок лише для гравця: Зв'язок «Сон ↔ Самопочуття» */}
      {audience === "player" && (
        <section className="rounded-2xl bg-slate-900 border border-sky-500/25 p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-black text-white flex items-center gap-1.5">
            <span>🔗</span> Зв&apos;язок: сон і самопочуття
          </h3>

          {!stats.sleepCorrelation.sufficientData ? (
            <p className="text-xs text-slate-400 leading-relaxed">
              Коли в анкетах буде достатньо днів із різною тривалістю сну (від{" "}
              {stats.sleepCorrelation.goodSleepThreshold} год і менше), тут
              з&apos;явиться твоя особиста закономірність.
            </p>
          ) : (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="p-3 rounded-xl bg-emerald-950/30 border border-emerald-500/30">
                  <div className="text-[10px] font-bold uppercase text-emerald-300">
                    Сон ≥ {stats.sleepCorrelation.goodSleepThreshold} год (
                    {stats.sleepCorrelation.goodSleepDays} дн.)
                  </div>
                  <div className="text-lg font-black text-white mt-0.5">
                    {stats.sleepCorrelation.avgWellnessGoodSleep} / 5
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-amber-950/30 border border-amber-500/30">
                  <div className="text-[10px] font-bold uppercase text-amber-300">
                    Сон &lt; {stats.sleepCorrelation.goodSleepThreshold} год (
                    {stats.sleepCorrelation.shortSleepDays} дн.)
                  </div>
                  <div className="text-lg font-black text-white mt-0.5">
                    {stats.sleepCorrelation.avgWellnessShortSleep} / 5
                  </div>
                </div>
              </div>

              {stats.sleepCorrelation.delta !== null && (
                <p className="text-xs text-slate-300 leading-relaxed">
                  {stats.sleepCorrelation.delta > 0
                    ? `Коли ти спиш ${stats.sleepCorrelation.goodSleepThreshold}+ годин, твоє самопочуття в середньому вище на +${stats.sleepCorrelation.delta} бала.`
                    : "Поки що різниця в балах мінімальна — продовжуй відстежувати сон та самопочуття."}
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {activityStats && (
        <ActivityStatisticsSection audience={audience} stats={activityStats} />
      )}

      {growthStats && (
        <GrowthStatisticsSection audience={audience} stats={growthStats} />
      )}

      {healthStats && (
        <HealthRecoveryStatisticsSection
          audience={audience}
          stats={healthStats}
        />
      )}

      {audience === "player" && (habitBadges || wearableStats) && (
        <PlayerHabitsAndWearablesSection
          badges={habitBadges ?? []}
          wearableStats={wearableStats ?? null}
        />
      )}
    </div>
  );
}
