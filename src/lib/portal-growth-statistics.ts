/**
 * Чистий модуль розрахунку статистики росту, ваги та фази розвитку (PHV) (Етап 3).
 * Для кабінету гравця вага не передається та не відображається (турбота про психологію підлітків).
 */

import type { GrowthPhase } from "../types/database.ts";
import { calcHeightVelocity } from "./phv-calculator.ts";
import {
  GROWTH_DISCLAIMER_UA,
  PORTAL_GROWTH_PHASE_META,
} from "./portal-statistics-constants.ts";
import type { PortalStatsAudience } from "./portal-statistics.ts";

export { GROWTH_DISCLAIMER_UA };

export interface NormalizedAnthropometryRecord {
  id: string;
  date: string; // YYYY-MM-DD
  height: number;
  weight: number | null;
  growthPhase: GrowthPhase | null;
  heightVelocity: number | null;
}

export interface GrowthMeasurementPoint {
  id: string;
  date: string;
  label: string; // DD.MM.YY
  height: number;
  weight: number | null; // Завжди null для audience === "player"
}

export interface PortalGrowthStatistics {
  measurementsCount: number;
  firstMeasurementDate: string | null;
  latestMeasurementDate: string | null;
  latestHeightCm: number | null;
  latestWeightKg: number | null;
  heightChangeTotalCm: number | null;
  heightVelocityCmPerYear: number | null;
  weightChangeKg: number | null;
  growthPhase: GrowthPhase | null;
  phaseTitle: string | null;
  phaseAdvice: string | null;
  points: GrowthMeasurementPoint[];
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function formatShortDateWithYear(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}.${parts[0].slice(2)}`;
}

function isValidHeight(val: unknown): val is number {
  return typeof val === "number" && Number.isFinite(val) && val > 50 && val < 250;
}

function sanitizeWeight(val: unknown, audience: PortalStatsAudience): number | null {
  if (audience === "player") return null;
  if (typeof val !== "number" || !Number.isFinite(val)) return null;
  if (val <= 10 || val >= 200) return null;
  return round1(val);
}

function daysBetween(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = toIso.split("-").map(Number);
  const fromMs = Date.UTC(fy, (fm || 1) - 1, fd || 1);
  const toMs = Date.UTC(ty, (tm || 1) - 1, td || 1);
  return Math.floor((toMs - fromMs) / 86400000);
}

export function buildPortalGrowthStatistics(params: {
  measurements: NormalizedAnthropometryRecord[];
  fallbackGrowthPhase?: GrowthPhase | null;
  audience: PortalStatsAudience;
}): PortalGrowthStatistics {
  const { measurements, fallbackGrowthPhase = null, audience } = params;

  const valid = measurements
    .filter((m) => Boolean(m?.date) && isValidHeight(m.height))
    .sort((a, b) => a.date.localeCompare(b.date));

  const points: GrowthMeasurementPoint[] = valid.map((m) => ({
    id: m.id,
    date: m.date,
    label: formatShortDateWithYear(m.date),
    height: round1(m.height),
    weight: sanitizeWeight(m.weight, audience),
  }));

  const count = points.length;
  const firstPoint = count > 0 ? points[0] : null;
  const latestPoint = count > 0 ? points[count - 1] : null;
  const prevPoint = count >= 2 ? points[count - 2] : null;
  const latestRaw = count > 0 ? valid[count - 1] : null;

  const heightChangeTotalCm =
    count >= 2 && firstPoint && latestPoint
      ? round1(latestPoint.height - firstPoint.height)
      : null;

  let heightVelocityCmPerYear: number | null = null;
  if (prevPoint && latestPoint) {
    const days = daysBetween(prevPoint.date, latestPoint.date);
    if (days >= 30) {
      heightVelocityCmPerYear = calcHeightVelocity(
        prevPoint.height,
        prevPoint.date,
        latestPoint.height,
        latestPoint.date
      );
    } else if (
      latestRaw?.heightVelocity != null &&
      Number.isFinite(latestRaw.heightVelocity) &&
      latestRaw.heightVelocity > 0
    ) {
      heightVelocityCmPerYear = round1(latestRaw.heightVelocity);
    }
  } else if (
    latestRaw?.heightVelocity != null &&
    Number.isFinite(latestRaw.heightVelocity) &&
    latestRaw.heightVelocity > 0
  ) {
    heightVelocityCmPerYear = round1(latestRaw.heightVelocity);
  }

  const latestWeightKg = latestPoint ? latestPoint.weight : null;
  const weightChangeKg =
    audience === "parent" &&
    prevPoint?.weight != null &&
    latestPoint?.weight != null
      ? round1(latestPoint.weight - prevPoint.weight)
      : null;

  // Найактуальніша фаза PHV
  let growthPhase: GrowthPhase | null = null;
  for (let i = valid.length - 1; i >= 0; i--) {
    if (valid[i].growthPhase) {
      growthPhase = valid[i].growthPhase;
      break;
    }
  }
  if (!growthPhase && fallbackGrowthPhase) {
    growthPhase = fallbackGrowthPhase;
  }

  const phaseMeta = growthPhase ? PORTAL_GROWTH_PHASE_META[growthPhase] : null;

  return {
    measurementsCount: count,
    firstMeasurementDate: firstPoint ? firstPoint.date : null,
    latestMeasurementDate: latestPoint ? latestPoint.date : null,
    latestHeightCm: latestPoint ? latestPoint.height : null,
    latestWeightKg,
    heightChangeTotalCm,
    heightVelocityCmPerYear,
    weightChangeKg,
    growthPhase,
    phaseTitle: phaseMeta ? phaseMeta.title : null,
    phaseAdvice: phaseMeta
      ? audience === "parent"
        ? phaseMeta.parentAdvice
        : phaseMeta.playerAdvice
      : null,
    points,
  };
}
