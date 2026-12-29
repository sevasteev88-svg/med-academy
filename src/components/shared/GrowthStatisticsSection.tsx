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
import type { PortalStatsAudience } from "@/lib/portal-statistics";
import type {
  GrowthMeasurementPoint,
  PortalGrowthStatistics,
} from "@/lib/portal-growth-statistics";
import {
  GROWTH_DISCLAIMER_UA,
  PORTAL_GROWTH_PHASE_META,
  type PortalGrowthPhaseKey,
} from "@/lib/portal-statistics-constants";

interface Props {
  audience: PortalStatsAudience;
  stats: PortalGrowthStatistics;
}

function formatDateUk(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

export default function GrowthStatisticsSection({ audience, stats }: Props) {
  const [chartMetric, setChartMetric] = useState<"height" | "weight">("height");
  const [selectedPointId, setSelectedPointId] = useState<string | null>(null);

  const effectiveMetric: "height" | "weight" =
    audience === "player" ? "height" : chartMetric;

  const selectedPoint: GrowthMeasurementPoint | null = useMemo(() => {
    if (stats.points.length === 0) return null;
    if (selectedPointId) {
      const found = stats.points.find((p) => p.id === selectedPointId);
      if (found) return found;
    }
    return stats.points[stats.points.length - 1];
  }, [stats.points, selectedPointId]);

  const phaseOrder: PortalGrowthPhaseKey[] = ["pre_phv", "phv", "post_phv"];
  const activeStepIndex = stats.growthPhase
    ? PORTAL_GROWTH_PHASE_META[stats.growthPhase].stepIndex
    : null;

  const chartPoints = useMemo(() => {
    if (effectiveMetric === "weight") {
      return stats.points.filter((p) => p.weight !== null);
    }
    return stats.points;
  }, [stats.points, effectiveMetric]);

  const handleChartClick = (chartState: any) => {
    const clickedId = chartState?.activePayload?.[0]?.payload?.id;
    if (typeof clickedId === "string") {
      setSelectedPointId(clickedId);
    }
  };

  return (
    <div className="space-y-4 pt-2">
      {/* Заголовок секції */}
      <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4">
        <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
          <span>📏</span>
          <span>
            {audience === "parent"
              ? "Зріст, вага та розвиток (PHV)"
              : "Мій зріст і розвиток"}
          </span>
        </h2>
        <p className="text-[11px] text-slate-400 mt-0.5">
          {stats.latestMeasurementDate
            ? `Останній вимір у клубі: ${formatDateUk(stats.latestMeasurementDate)}`
            : "Дані планових антропометричних вимірів у клубі"}
        </p>
      </div>

      {/* KPI-картки */}
      <div
        className={`grid gap-2.5 ${
          audience === "parent" ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2"
        }`}
      >
        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            📏 {audience === "parent" ? "Останній зріст" : "Мій зріст"}
          </div>
          <div className="text-base sm:text-lg font-black text-white">
            {stats.latestHeightCm !== null
              ? `${stats.latestHeightCm} см`
              : "Немає даних"}
          </div>
          <div className="text-[11px] text-sky-300 font-semibold">
            {stats.heightChangeTotalCm !== null
              ? `${stats.heightChangeTotalCm >= 0 ? "+" : ""}${stats.heightChangeTotalCm} см за час спостереження`
              : stats.measurementsCount === 1
              ? "Перший зафіксований вимір"
              : "Очікує вимірів"}
          </div>
        </div>

        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            📈 Темп росту
          </div>
          <div className="text-base sm:text-lg font-black text-white">
            {stats.heightVelocityCmPerYear !== null
              ? `${stats.heightVelocityCmPerYear >= 0 ? "+" : ""}${stats.heightVelocityCmPerYear} см/рік`
              : "Немає даних"}
          </div>
          <div className="text-[11px] text-slate-400">
            {stats.heightVelocityCmPerYear !== null
              ? "Орієнтовна швидкість росту"
              : "Потрібно від 2 вимірів"}
          </div>
        </div>

        {audience === "parent" && (
          <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              ⚖️ Остання вага
            </div>
            <div className="text-base sm:text-lg font-black text-white">
              {stats.latestWeightKg !== null
                ? `${stats.latestWeightKg} кг`
                : "Немає даних"}
            </div>
            <div className="text-[11px] text-slate-400">
              {stats.weightChangeKg !== null
                ? `${stats.weightChangeKg >= 0 ? "+" : ""}${stats.weightChangeKg} кг від попереднього`
                : "За плановими вимірами"}
            </div>
          </div>
        )}
      </div>

      {/* Візуальна шкала фази PHV */}
      {stats.growthPhase && stats.phaseTitle && (
        <section className="rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-sm font-black text-white flex items-center gap-1.5">
              <span>🌱</span> {stats.phaseTitle}
            </h3>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-sky-500/15 text-sky-300 border border-sky-500/30">
              {PORTAL_GROWTH_PHASE_META[stats.growthPhase].shortLabel}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {phaseOrder.map((key) => {
              const meta = PORTAL_GROWTH_PHASE_META[key];
              const isCurrent = stats.growthPhase === key;
              const isPassed =
                activeStepIndex !== null && meta.stepIndex < activeStepIndex;
              return (
                <div
                  key={key}
                  className={`p-2 rounded-xl border text-center transition ${
                    isCurrent
                      ? "bg-sky-500/20 border-sky-400 text-white"
                      : isPassed
                      ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                      : "bg-slate-950 border-slate-800 text-slate-500"
                  }`}
                >
                  <div className="text-[11px] font-bold">{meta.shortLabel}</div>
                </div>
              );
            })}
          </div>

          {stats.phaseAdvice && (
            <p className="text-xs text-slate-300 leading-relaxed">
              {stats.phaseAdvice}
            </p>
          )}
        </section>
      )}

      {/* Графік динаміки росту (та ваги лише для батьків) */}
      <section className="rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-white flex items-center gap-1.5">
              <span>📊</span>{" "}
              {effectiveMetric === "weight"
                ? "Динаміка ваги (кг)"
                : "Динаміка росту (см)"}
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {stats.points.length >= 2
                ? "Натисніть на точку, щоб побачити деталі виміру"
                : "Крива з'явиться після накопичення кількох вимірів"}
            </p>
          </div>

          {audience === "parent" && stats.points.length >= 2 && (
            <div className="inline-flex rounded-xl bg-slate-950 p-1 border border-slate-800 self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setChartMetric("height")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  effectiveMetric === "height"
                    ? "bg-sky-500/20 text-sky-200 border border-sky-500/40"
                    : "text-slate-400 hover:text-white border border-transparent"
                }`}
              >
                📏 Зріст (см)
              </button>
              <button
                type="button"
                onClick={() => setChartMetric("weight")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  effectiveMetric === "weight"
                    ? "bg-emerald-500/20 text-emerald-200 border border-emerald-500/40"
                    : "text-slate-400 hover:text-white border border-transparent"
                }`}
              >
                ⚖️ Вага (кг)
              </button>
            </div>
          )}
        </div>

        {stats.measurementsCount === 0 ? (
          <div className="py-6 text-center rounded-xl bg-slate-950/70 border border-slate-800/80 text-xs text-slate-400">
            Немає даних про антропометричні виміри в клубі.
          </div>
        ) : chartPoints.length < 2 ? (
          <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 text-xs text-slate-300">
            Наразі є 1 вимір ({formatDateUk(stats.points[0].date)}):{" "}
            <strong className="text-white">{stats.points[0].height} см</strong>
            {audience === "parent" && stats.points[0].weight !== null
              ? ` · ${stats.points[0].weight} кг`
              : ""}
            . Після наступного планового виміру тут з&apos;явиться графік росту.
          </div>
        ) : (
          <>
            <div className="h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={chartPoints}
                  margin={{ top: 10, right: 12, left: -16, bottom: 0 }}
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
                    formatter={(value: any) => [
                      effectiveMetric === "weight"
                        ? `${value} кг`
                        : `${value} см`,
                      effectiveMetric === "weight" ? "Вага" : "Зріст",
                    ]}
                    labelFormatter={(label: any, payload: any) =>
                      payload?.[0]?.payload?.date
                        ? formatDateUk(payload[0].payload.date)
                        : String(label)
                    }
                  />
                  <Line
                    type="monotone"
                    dataKey={effectiveMetric}
                    stroke={effectiveMetric === "weight" ? "#34d399" : "#38bdf8"}
                    strokeWidth={2.5}
                    dot={{ r: 4 }}
                    activeDot={{ r: 6 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>

            {selectedPoint && (
              <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 flex items-center justify-between gap-2 text-xs flex-wrap">
                <span className="text-slate-300 font-semibold">
                  Вимір від {formatDateUk(selectedPoint.date)}
                </span>
                <div className="flex items-center gap-3 font-bold">
                  <span className="text-sky-300">{selectedPoint.height} см</span>
                  {audience === "parent" && selectedPoint.weight !== null && (
                    <span className="text-emerald-300">
                      {selectedPoint.weight} кг
                    </span>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        <p className="text-[10px] text-slate-500 leading-relaxed">
          {GROWTH_DISCLAIMER_UA}
        </p>
      </section>
    </div>
  );
}
