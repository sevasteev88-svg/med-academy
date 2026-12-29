/**
 * Чистий модуль розрахунку статистики кабінетів батьків та гравців (Етап 1).
 * Не містить серверних імпортів і безпечно виконується як на сервері, так і в unit-тестах.
 */

import { PAIN_LOCATIONS_LIST } from "../types/wellness.ts";
import {
  TEEN_PRIVACY_MIN_AGE,
  getSleepNormForAge,
  resolvePortalStatsDateRange,
  type PortalStatsPeriod,
  type SleepNormRange,
} from "./portal-statistics-constants.ts";

export type { PortalStatsPeriod, SleepNormRange };

export type PortalStatsAudience = "parent" | "player";

export interface NormalizedWellnessRecord {
  date: string; // YYYY-MM-DD
  sleepQuality: number | null;
  sleepHours: number | null;
  fatigue: number | null;
  soreness: number | null;
  stress: number | null;
  readinessStatus: "optimal" | "warning" | "risk" | null;
  pain: boolean;
  painLocations: string[];
  illness: boolean;
  source: "player" | "parent_portal" | "kiosk" | "staff";
}

export interface WellnessStatsPoint {
  date: string;
  label: string; // DD.MM
  sleepQuality: number | null;
  sleepHours: number | null;
  fatigue: number | null;
  soreness: number | null;
  stress: number | null;
  avgScore: number | null;
  readinessStatus: "optimal" | "warning" | "risk" | null;
  pain: boolean;
  painLocations: string[];
  painLocationLabels: string[];
  illness: boolean;
  source: "player" | "parent_portal" | "kiosk" | "staff";
}

export interface PainLocationSummaryItem {
  id: string;
  label: string;
  icon: string;
  count: number;
}

export interface SleepWellnessCorrelation {
  sufficientData: boolean;
  goodSleepThreshold: number;
  avgWellnessGoodSleep: number | null;
  avgWellnessShortSleep: number | null;
  goodSleepDays: number;
  shortSleepDays: number;
  delta: number | null;
}

export interface PortalWellnessStatistics {
  period: PortalStatsPeriod;
  dateFrom: string;
  dateTo: string;
  totalDaysInPeriod: number;
  filledDays: number;
  compliancePct: number;
  streakDays: number;
  playerAge: number;
  isPrivacyProtected: boolean;
  sleepNorm: SleepNormRange;
  averages: {
    sleepHours: number | null;
    sleepQuality: number | null;
    fatigue: number | null;
    soreness: number | null;
    stress: number | null;
    avgScore: number | null;
  };
  sleepNormDaysCount: number;
  sleepTrackedDaysCount: number;
  painDaysCount: number;
  illnessDaysCount: number;
  topPainLocations: PainLocationSummaryItem[];
  points: WellnessStatsPoint[];
  sleepCorrelation: SleepWellnessCorrelation;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function avgOrNull(values: Array<number | null | undefined>): number | null {
  const valid = values.filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v)
  );
  if (valid.length === 0) return null;
  const sum = valid.reduce((acc, cur) => acc + cur, 0);
  return round1(sum / valid.length);
}

function sanitizeSleepHours(val: number | null | undefined): number | null {
  if (typeof val !== "number" || !Number.isFinite(val)) return null;
  if (val <= 0 || val > 24) return null;
  return round1(val);
}

function sanitizeScore(val: number | null | undefined): number | null {
  if (typeof val !== "number" || !Number.isFinite(val)) return null;
  if (val < 1 || val > 5) return null;
  return val;
}

function formatShortDateLabel(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}`;
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function resolvePainLocationMeta(idOrName: string): {
  id: string;
  label: string;
  icon: string;
} {
  const found = PAIN_LOCATIONS_LIST.find((item) => item.id === idOrName);
  if (found) {
    return { id: found.id, label: found.label, icon: found.icon };
  }
  return {
    id: idOrName,
    label: idOrName,
    icon: "📍",
  };
}

function computeStreakDays(entries: NormalizedWellnessRecord[], today: string): number {
  const filledDates = new Set(entries.map((e) => e.date));
  let streak = 0;
  const startOffset = filledDates.has(today) ? 0 : -1;
  for (let i = startOffset; i > -365; i--) {
    const checkDate = addDaysIso(today, i);
    if (filledDates.has(checkDate)) {
      streak++;
    } else {
      break;
    }
  }
  return streak;
}

export function buildPortalWellnessStatistics(params: {
  entries: NormalizedWellnessRecord[];
  period: PortalStatsPeriod;
  today: string;
  playerAge: number;
  audience: PortalStatsAudience;
}): PortalWellnessStatistics {
  const { entries, period, today, playerAge, audience } = params;

  const isPrivacyProtected =
    audience === "parent" &&
    Number.isFinite(playerAge) &&
    playerAge >= TEEN_PRIVACY_MIN_AGE;

  const sleepNorm = getSleepNormForAge(playerAge);
  const { dateFrom, dateTo, totalDays } = resolvePortalStatsDateRange(period, today);

  // Дедуплікація за датою (якщо раптом прийшли дублі) та фільтрація за періодом
  const byDate = new Map<string, NormalizedWellnessRecord>();
  for (const entry of entries) {
    if (!entry?.date) continue;
    byDate.set(entry.date, entry);
  }

  const allUniqueEntries = Array.from(byDate.values());
  const periodEntries = allUniqueEntries
    .filter((e) => e.date >= dateFrom && e.date <= dateTo)
    .sort((a, b) => a.date.localeCompare(b.date));

  const painLocCounts = new Map<string, PainLocationSummaryItem>();
  let painDaysCount = 0;
  let illnessDaysCount = 0;
  let sleepNormDaysCount = 0;
  let sleepTrackedDaysCount = 0;

  const points: WellnessStatsPoint[] = periodEntries.map((entry) => {
    const sleepQuality = sanitizeScore(entry.sleepQuality);
    const fatigue = sanitizeScore(entry.fatigue);
    const soreness = sanitizeScore(entry.soreness);
    const stress = isPrivacyProtected ? null : sanitizeScore(entry.stress);
    const sleepHours = sanitizeSleepHours(entry.sleepHours);

    if (sleepHours !== null) {
      sleepTrackedDaysCount++;
      if (sleepHours >= sleepNorm.minHours) {
        sleepNormDaysCount++;
      }
    }

    if (entry.pain) {
      painDaysCount++;
    }
    if (entry.illness) {
      illnessDaysCount++;
    }

    const painLocations = Array.isArray(entry.painLocations)
      ? entry.painLocations.filter((x) => typeof x === "string" && x.trim().length > 0)
      : [];

    const painLocationLabels: string[] = [];
    for (const loc of painLocations) {
      const meta = resolvePainLocationMeta(loc);
      painLocationLabels.push(meta.label);
      const existing = painLocCounts.get(meta.id);
      if (existing) {
        existing.count += 1;
      } else {
        painLocCounts.set(meta.id, {
          id: meta.id,
          label: meta.label,
          icon: meta.icon,
          count: 1,
        });
      }
    }

    const scoreParts = isPrivacyProtected
      ? [sleepQuality, fatigue, soreness]
      : [sleepQuality, fatigue, soreness, stress];
    const avgScore = avgOrNull(scoreParts);

    return {
      date: entry.date,
      label: formatShortDateLabel(entry.date),
      sleepQuality,
      sleepHours,
      fatigue,
      soreness,
      stress,
      avgScore,
      readinessStatus: entry.readinessStatus || null,
      pain: Boolean(entry.pain),
      painLocations,
      painLocationLabels,
      illness: Boolean(entry.illness),
      source: entry.source || "player",
    };
  });

  const topPainLocations = Array.from(painLocCounts.values()).sort(
    (a, b) => b.count - a.count
  );

  const filledDays = points.length;
  const compliancePct = Math.min(100, Math.round((filledDays / totalDays) * 100));
  const streakDays = computeStreakDays(allUniqueEntries, today);

  const averages = {
    sleepHours: avgOrNull(points.map((p) => p.sleepHours)),
    sleepQuality: avgOrNull(points.map((p) => p.sleepQuality)),
    fatigue: avgOrNull(points.map((p) => p.fatigue)),
    soreness: avgOrNull(points.map((p) => p.soreness)),
    stress: isPrivacyProtected ? null : avgOrNull(points.map((p) => p.stress)),
    avgScore: avgOrNull(points.map((p) => p.avgScore)),
  };

  // Кореляція «Сон ↔ Самопочуття»
  const goodSleepScores: number[] = [];
  const shortSleepScores: number[] = [];
  for (const pt of points) {
    if (pt.sleepHours !== null && pt.avgScore !== null) {
      if (pt.sleepHours >= sleepNorm.minHours) {
        goodSleepScores.push(pt.avgScore);
      } else {
        shortSleepScores.push(pt.avgScore);
      }
    }
  }

  const sufficientData = goodSleepScores.length >= 2 && shortSleepScores.length >= 2;
  const avgGood = avgOrNull(goodSleepScores);
  const avgShort = avgOrNull(shortSleepScores);
  const delta =
    sufficientData && avgGood !== null && avgShort !== null
      ? round1(avgGood - avgShort)
      : null;

  return {
    period,
    dateFrom,
    dateTo,
    totalDaysInPeriod: totalDays,
    filledDays,
    compliancePct,
    streakDays,
    playerAge,
    isPrivacyProtected,
    sleepNorm,
    averages,
    sleepNormDaysCount,
    sleepTrackedDaysCount,
    painDaysCount,
    illnessDaysCount,
    topPainLocations,
    points,
    sleepCorrelation: {
      sufficientData,
      goodSleepThreshold: sleepNorm.minHours,
      avgWellnessGoodSleep: avgGood,
      avgWellnessShortSleep: avgShort,
      goodSleepDays: goodSleepScores.length,
      shortSleepDays: shortSleepScores.length,
      delta,
    },
  };
}
