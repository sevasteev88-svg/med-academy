/**
 * Єдиний серверний рушій оцінки ризиків травм (Zone7-lite, Етап 2а).
 *
 * Чистий детермінований модуль (без БД та Next-залежностей, придатний для unit-тестів).
 * Політика «чесних індикаторів»:
 * - Жодних псевдо-відсотків ймовірності травм.
 * - Прозорі якісні категорії (low / moderate / high / insufficient_data) та конкретні сигнали.
 * - Суворе розділення ролей: тренер ніколи не бачить wearables, VAS, stress та клінічні деталі.
 */

import { calculateAcwr, type AcwrRiskZone } from "../types/workload.ts";
import type { WearableEntry, WearableDeviceType, HrvMetricType } from "../types/wearables.ts";
import {
  calculateMean,
  calculatePhysicalComposite,
  calculateStdDev,
  calculateZScore,
} from "./readiness.ts";
import type { ReadinessThresholds } from "./readiness-constants.ts";
import { calculateWearableBaseline } from "./wearables-baseline.ts";
import {
  INJURY_RISK_CLINICAL_NOTE_UA,
  INJURY_RISK_DISCLAIMER_UA,
  INJURY_RISK_LEVEL_META,
  INJURY_RISK_THRESHOLDS,
} from "./injury-risk-constants.ts";

export type InjuryRiskLevel = "low" | "moderate" | "high" | "insufficient_data";

export type InjuryRiskDomain =
  | "acwr"
  | "wearables"
  | "vas_trend"
  | "wellness"
  | "phv"
  | "rpe_discrepancy";

export type InjuryRiskSignalSeverity = "warning" | "critical";

export interface InjuryRiskSignal {
  id: string;
  domain: InjuryRiskDomain;
  severity: InjuryRiskSignalSeverity;
  titleUa: string;
  metricLabel: string;
  explanationUa: string;
  recommendationUa: string;
  /** Чи дозволено показувати цей сигнал тренеру (без розкриття медтаємниці) */
  coachSafe: boolean;
  rawMetrics?: Record<string, number | string | null>;
}

export interface RiskWorkloadSessionInput {
  date: string;
  workload_au: number;
  attendance_status?: "present" | "absent" | string | null;
  coach_rpe?: number | null;
  player_rpe?: number | null;
  created_at?: string | null;
}

export interface RiskWellnessEntryInput {
  date: string;
  sleep_quality: number;
  fatigue: number;
  soreness: number;
  pain?: boolean | null;
  pain_vas?: number | null;
  illness?: boolean | null;
  pain_locations?: string[] | null;
}

export interface RiskActiveInjuryInput {
  id: string;
  status: string;
  location?: string | null;
  injury_type?: string | null;
  vas_score?: number | null;
  expected_return_date?: string | null;
}

export interface RiskMaturationInput {
  riskZone?: string | null;
  growthPhase?: string | null;
}

export interface VasTrendResult {
  hasRisingTrend: boolean;
  severity: InjuryRiskSignalSeverity | null;
  points: Array<{ date: string; vas: number }>;
  delta: number;
  firstVas: number | null;
  lastVas: number | null;
  formattedSequence: string | null;
}

export interface PlayerInjuryRiskInput {
  playerId: string;
  playerName: string;
  teamId?: string | null;
  teamName?: string | null;
  position?: string | null;
  todayDate: string; // YYYY-MM-DD
  workloadSessions: RiskWorkloadSessionInput[];
  wearableEntries: WearableEntry[];
  wellnessEntries: RiskWellnessEntryInput[];
  maturation?: RiskMaturationInput | null;
  activeInjuries?: RiskActiveInjuryInput[];
  readinessThresholds?: Partial<ReadinessThresholds> | null;
}

export interface PlayerInjuryRiskMetrics {
  acwr: number | null;
  acwrZone: AcwrRiskZone;
  acuteLoad7d: number;
  weeklyChronicLoad: number;
  workloadDaysMonitored: number;
  hrvZScore: number | null;
  rhrZScore: number | null;
  hrvMs: number | null;
  restingHrBpm: number | null;
  wearableDeviceType: WearableDeviceType | null;
  wearableHrvMetric: HrvMetricType | null;
  wellnessZScore: number | null;
  wellnessCompositeToday: number | null;
  vasTrendSequence: string | null;
  vasLatest: number | null;
  rpeDiff: number | null;
  coachRpe: number | null;
  playerRpe: number | null;
  phvRiskZone: string | null;
}

export interface PlayerInjuryRiskDataCoverage {
  acwrReady: boolean;
  wearablesReady: boolean;
  wellnessReady: boolean;
  vasPointsInWindow: number;
  hasAnySufficientData: boolean;
  missingDomainsUa: string[];
}

export interface PlayerInjuryRiskAssessment {
  playerId: string;
  playerName: string;
  teamId: string | null;
  teamName: string;
  position: string;
  date: string;
  riskLevel: InjuryRiskLevel;
  riskLabelUa: string;
  disclaimerUa: string;
  signals: InjuryRiskSignal[];
  criticalCount: number;
  warningCount: number;
  triggeredDomains: InjuryRiskDomain[];
  metrics: PlayerInjuryRiskMetrics;
  dataCoverage: PlayerInjuryRiskDataCoverage;
}

export interface MappedRiskAlertItem {
  id: string;
  type:
    | "acwr"
    | "wearable"
    | "phv"
    | "pain"
    | "vas_trend"
    | "wellness"
    | "rpe_discrepancy"
    | "composite_risk"
    | "hydration"
    | "overdue"
    | "pharmacy";
  severity: "critical" | "warning";
  playerId: string;
  playerName: string;
  teamName: string;
  position: string;
  title: string;
  metric: string;
  mechanism: string;
  actionRequired: string;
  timestamp: string;
}

function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function diffCalendarDays(earlierDate: string, laterDate: string): number {
  const [y1, m1, d1] = earlierDate.slice(0, 10).split("-").map(Number);
  const [y2, m2, d2] = laterDate.slice(0, 10).split("-").map(Number);
  const t1 = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
  const t2 = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
  return Math.floor((t2 - t1) / 86400000);
}

/**
 * 1. Розрахунок ACWR з історії тренувань (Gabbett 2016 + правило >= 28 днів).
 */
export function computePlayerAcwrFromSessions(
  sessions: RiskWorkloadSessionInput[],
  todayDate: string
): {
  acwr: number | null;
  riskZone: AcwrRiskZone;
  isInsufficientData: boolean;
  acuteLoad7d: number;
  chronicLoad28d: number;
  weeklyChronicLoad: number;
  chronicSessionsCount: number;
  daysMonitored: number;
} {
  const d7Start = shiftIsoDate(todayDate, -6);
  const d28Start = shiftIsoDate(todayDate, -27);

  const validUpToToday = (sessions || []).filter(
    (s) => s.date && s.date <= todayDate
  );

  let daysMonitored = 0;
  if (validUpToToday.length > 0) {
    const earliest = validUpToToday
      .map((s) => s.date.slice(0, 10))
      .sort()[0];
    daysMonitored = Math.max(0, diffCalendarDays(earliest, todayDate) + 1);
  }

  const presentSessions = validUpToToday.filter(
    (s) => s.attendance_status !== "absent"
  );

  const acuteSessions = presentSessions.filter((s) => s.date >= d7Start);
  const chronicSessions = presentSessions.filter((s) => s.date >= d28Start);

  const acuteLoad7d = acuteSessions.reduce(
    (sum, s) => sum + (Number(s.workload_au) || 0),
    0
  );
  const chronicLoad28d = chronicSessions.reduce(
    (sum, s) => sum + (Number(s.workload_au) || 0),
    0
  );
  const weeklyChronicLoad = Math.round(chronicLoad28d > 0 ? chronicLoad28d / 4 : 0);

  const acwrCalc = calculateAcwr(acuteLoad7d, chronicLoad28d, {
    chronicSessionsCount: chronicSessions.length,
    daysMonitored,
  });

  return {
    acwr: acwrCalc.acwr,
    riskZone: acwrCalc.riskZone,
    isInsufficientData: acwrCalc.isInsufficientData,
    acuteLoad7d,
    chronicLoad28d,
    weeklyChronicLoad,
    chronicSessionsCount: chronicSessions.length,
    daysMonitored,
  };
}

/**
 * 2. Розрахунок 28-денного бейслайну Wearables строго для найактуальнішого пристрою та метрики HRV.
 */
export function computeLatestWearablesReportForPlayer(
  wearableEntries: WearableEntry[],
  playerId: string,
  todayDate: string
) {
  if (!wearableEntries || wearableEntries.length === 0) {
    return null;
  }

  const sorted = [...wearableEntries]
    .filter((e) => e.date && e.date <= todayDate)
    .sort((a, b) => b.date.localeCompare(a.date));

  if (sorted.length === 0) {
    return null;
  }

  const latest = sorted[0];
  return calculateWearableBaseline({
    entries: sorted,
    targetDeviceType: latest.device_type,
    targetHrvMetric: latest.hrv_metric,
    todayDate,
    windowDays: INJURY_RISK_THRESHOLDS.wearablesBaselineWindowDays,
    requiredEntries: INJURY_RISK_THRESHOLDS.wearablesBaselineMinEntries,
    playerId,
  });
}

/**
 * 3. Детекція висхідного тренду болю ВАШ за останні 3–5 днів.
 *
 * Правило:
 * - Вікно 5 календарних днів [todayDate - 4 .. todayDate].
 * - Мінімум 3 зафіксовані дні (pain_vas або pain === false -> 0).
 * - Послідовність не падає (кожен наступний >= попереднього) і має щонайменше
 *   2 кроки зростання, при цьому delta = lastVas - firstVas >= 2 та lastVas >= 3.
 */
export function detectRisingVasTrend(
  wellnessEntries: RiskWellnessEntryInput[],
  todayDate: string
): VasTrendResult {
  const windowStart = shiftIsoDate(
    todayDate,
    -(INJURY_RISK_THRESHOLDS.vasTrendWindowDays - 1)
  );

  const byDate = new Map<string, number>();
  for (const entry of wellnessEntries || []) {
    if (!entry.date) continue;
    const d = entry.date.slice(0, 10);
    if (d < windowStart || d > todayDate) continue;

    let vas: number | null = null;
    if (entry.pain_vas !== null && entry.pain_vas !== undefined) {
      const n = Number(entry.pain_vas);
      if (Number.isFinite(n)) vas = Math.max(0, Math.min(10, n));
    } else if (entry.pain === false) {
      vas = 0;
    }

    if (vas !== null) {
      const prev = byDate.get(d);
      byDate.set(d, prev !== undefined ? Math.max(prev, vas) : vas);
    }
  }

  const points = Array.from(byDate.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, vas]) => ({ date, vas }));

  if (points.length < INJURY_RISK_THRESHOLDS.vasTrendMinPoints) {
    return {
      hasRisingTrend: false,
      severity: null,
      points,
      delta: 0,
      firstVas: points[0]?.vas ?? null,
      lastVas: points[points.length - 1]?.vas ?? null,
      formattedSequence: null,
    };
  }

  // Перевіряємо максимально довгий безперервний незменшуваний суфікс із кінця (від сьогоднішнього дня)
  let suffixStart = points.length - 1;
  while (
    suffixStart > 0 &&
    points[suffixStart].vas >= points[suffixStart - 1].vas
  ) {
    suffixStart--;
  }

  const risingSlice = points.slice(suffixStart);
  let strictIncreaseSteps = 0;
  for (let i = 1; i < risingSlice.length; i++) {
    if (risingSlice[i].vas > risingSlice[i - 1].vas) {
      strictIncreaseSteps++;
    }
  }

  const firstVas = risingSlice[0].vas;
  const lastVas = risingSlice[risingSlice.length - 1].vas;
  const delta = lastVas - firstVas;

  const isRising =
    risingSlice.length >= INJURY_RISK_THRESHOLDS.vasTrendMinPoints &&
    strictIncreaseSteps >= 2 &&
    delta >= INJURY_RISK_THRESHOLDS.vasTrendMinDeltaWarning &&
    lastVas >= 3;

  if (!isRising) {
    return {
      hasRisingTrend: false,
      severity: null,
      points,
      delta,
      firstVas: points[0].vas,
      lastVas: points[points.length - 1].vas,
      formattedSequence: null,
    };
  }

  const severity: InjuryRiskSignalSeverity =
    lastVas >= INJURY_RISK_THRESHOLDS.vasTrendCriticalVasThreshold ||
    (delta >= 3 && lastVas >= 4)
      ? "critical"
      : "warning";

  return {
    hasRisingTrend: true,
    severity,
    points: risingSlice,
    delta,
    firstVas,
    lastVas,
    formattedSequence: risingSlice.map((p) => p.vas).join(" → "),
  };
}

/**
 * 4. Детекція різкої розбіжності player_rpe - coach_rpe за останні 48 годин.
 */
export function detectRecentRpeDiscrepancy(
  sessions: RiskWorkloadSessionInput[],
  todayDate: string
): {
  severity: InjuryRiskSignalSeverity | null;
  diff: number | null;
  coachRpe: number | null;
  playerRpe: number | null;
  date: string | null;
} {
  const minDate = shiftIsoDate(
    todayDate,
    -INJURY_RISK_THRESHOLDS.rpeDiscrepancyLookbackDays
  );

  const candidates = (sessions || [])
    .filter(
      (s) =>
        s.date &&
        s.date >= minDate &&
        s.date <= todayDate &&
        s.attendance_status !== "absent" &&
        s.coach_rpe != null &&
        Number(s.coach_rpe) > 0 &&
        s.player_rpe != null
    )
    .sort((a, b) => {
      const dateCmp = b.date.localeCompare(a.date);
      if (dateCmp !== 0) return dateCmp;
      return String(b.created_at || "").localeCompare(String(a.created_at || ""));
    });

  if (candidates.length === 0) {
    return {
      severity: null,
      diff: null,
      coachRpe: null,
      playerRpe: null,
      date: null,
    };
  }

  const latest = candidates[0];
  const coachRpe = Number(latest.coach_rpe);
  const playerRpe = Number(latest.player_rpe);
  const diff = playerRpe - coachRpe;

  let severity: InjuryRiskSignalSeverity | null = null;
  if (diff >= INJURY_RISK_THRESHOLDS.rpeDiscrepancyCriticalDiff) {
    severity = "critical";
  } else if (diff >= INJURY_RISK_THRESHOLDS.rpeDiscrepancyWarningDiff) {
    severity = "warning";
  }

  return {
    severity,
    diff,
    coachRpe,
    playerRpe,
    date: latest.date,
  };
}

/**
 * 5. Головна функція єдиного рушія ризику травм по одному гравцю.
 */
export function evaluatePlayerInjuryRisk(
  input: PlayerInjuryRiskInput
): PlayerInjuryRiskAssessment {
  const signals: InjuryRiskSignal[] = [];
  const missingDomainsUa: string[] = [];

  // ── Домен 1: ACWR ────────────────────────────────────────────────────────────
  const acwrRes = computePlayerAcwrFromSessions(
    input.workloadSessions,
    input.todayDate
  );
  const acwrReady = !acwrRes.isInsufficientData && acwrRes.acwr !== null;

  if (!acwrReady) {
    missingDomainsUa.push(
      `Навантаження ACWR: потрібно ≥ ${INJURY_RISK_THRESHOLDS.acwrMinDaysMonitored} днів моніторингу (наявно ${acwrRes.daysMonitored} дн.)`
    );
  } else if (acwrRes.acwr !== null) {
    if (acwrRes.acwr >= INJURY_RISK_THRESHOLDS.acwrCriticalThreshold) {
      signals.push({
        id: `acwr-${input.playerId}`,
        domain: "acwr",
        severity: "critical",
        titleUa: "Різкий стрибок навантаження (ACWR у червоній зоні)",
        metricLabel: `ACWR ${acwrRes.acwr.toFixed(2)}`,
        explanationUa: `Гостре тижневе навантаження (${acwrRes.acuteLoad7d} AU) суттєво перевищує хронічну базу (${acwrRes.weeklyChronicLoad} AU/тиж.).`,
        recommendationUa:
          "Обмежити високоінтенсивні спринти та обсяг заняття на 30–40%; узгодити корекцію з лікарем.",
        coachSafe: true,
        rawMetrics: {
          acwr: acwrRes.acwr,
          acuteLoad7d: acwrRes.acuteLoad7d,
          weeklyChronicLoad: acwrRes.weeklyChronicLoad,
        },
      });
    } else if (acwrRes.acwr > INJURY_RISK_THRESHOLDS.acwrWarningThreshold) {
      signals.push({
        id: `acwr-${input.playerId}`,
        domain: "acwr",
        severity: "warning",
        titleUa: "Підвищене співвідношення навантаження (ACWR > 1.3)",
        metricLabel: `ACWR ${acwrRes.acwr.toFixed(2)}`,
        explanationUa: `Тижневе навантаження (${acwrRes.acuteLoad7d} AU) виходить за межі оптимального коридору 0.8–1.3.`,
        recommendationUa:
          "Моніторинг відновлення та контроль обсягу швидкісної роботи на найближчому тренуванні.",
        coachSafe: true,
        rawMetrics: {
          acwr: acwrRes.acwr,
          acuteLoad7d: acwrRes.acuteLoad7d,
          weeklyChronicLoad: acwrRes.weeklyChronicLoad,
        },
      });
    }
  }

  // ── Домен 2: Wearables (HRV / RHR Z-score) ──────────────────────────────────
  const wearablesReport = computeLatestWearablesReportForPlayer(
    input.wearableEntries,
    input.playerId,
    input.todayDate
  );
  const wearablesReady = Boolean(
    wearablesReport &&
      wearablesReport.status === "ready" &&
      wearablesReport.todayEntry !== null
  );

  const hrvZ = wearablesReport?.todayHrvZScore ?? null;
  const rhrZ = wearablesReport?.todayRestingHrZScore ?? null;

  if (!wearablesReady) {
    const count = wearablesReport?.entriesCount ?? 0;
    missingDomainsUa.push(
      `Wearables: потрібно ≥ ${INJURY_RISK_THRESHOLDS.wearablesBaselineMinEntries} днів одного пристрою (наявно ${count})`
    );
  } else {
    const hrvCrit =
      hrvZ !== null && hrvZ <= INJURY_RISK_THRESHOLDS.hrvZCriticalThreshold;
    const hrvWarn =
      !hrvCrit &&
      hrvZ !== null &&
      hrvZ <= INJURY_RISK_THRESHOLDS.hrvZWarningThreshold;
    const rhrCrit =
      rhrZ !== null && rhrZ >= INJURY_RISK_THRESHOLDS.rhrZCriticalThreshold;
    const rhrWarn =
      !rhrCrit &&
      rhrZ !== null &&
      rhrZ >= INJURY_RISK_THRESHOLDS.rhrZWarningThreshold;

    if (hrvCrit || hrvWarn || rhrCrit || rhrWarn) {
      const severity: InjuryRiskSignalSeverity =
        hrvCrit || rhrCrit ? "critical" : "warning";
      const metricParts: string[] = [];
      const mechParts: string[] = [];

      if (hrvCrit || hrvWarn) {
        metricParts.push(`HRV Z ${hrvZ!.toFixed(2)}`);
        mechParts.push(
          `HRV (${wearablesReport!.todayEntry?.hrv_ms ?? "—"} мс, ${wearablesReport!.hrvMetric.toUpperCase()}) знизився відносно 28-дн. норми`
        );
      }
      if (rhrCrit || rhrWarn) {
        metricParts.push(`RHR Z +${rhrZ!.toFixed(2)}`);
        mechParts.push(
          `пульс спокою (${wearablesReport!.todayEntry?.resting_hr_bpm ?? "—"} уд/хв) підвищений відносно норми`
        );
      }

      signals.push({
        id: `wearable-${input.playerId}`,
        domain: "wearables",
        severity,
        titleUa:
          severity === "critical"
            ? "Виражене вегетативне пригнічення (Wearables)"
            : "Зниження відновлення за біометрією (Wearables)",
        metricLabel: metricParts.join(" · "),
        explanationUa: `${mechParts.join("; ")}. Ознаки накопиченої втоми ВНС.`,
        recommendationUa: `Провести клінічну оцінку самопочуття перед навантаженням (${INJURY_RISK_CLINICAL_NOTE_UA}).`,
        coachSafe: false,
        rawMetrics: {
          hrvZ,
          rhrZ,
          deviceType: wearablesReport?.deviceType ?? null,
          hrvMetric: wearablesReport?.hrvMetric ?? null,
        },
      });
    }
  }

  // ── Домен 3: Висхідний тренд болю ВАШ (3–5 днів) ─────────────────────────────
  const vasTrend = detectRisingVasTrend(input.wellnessEntries, input.todayDate);
  if (vasTrend.hasRisingTrend && vasTrend.severity) {
    signals.push({
      id: `vas-trend-${input.playerId}`,
      domain: "vas_trend",
      severity: vasTrend.severity,
      titleUa:
        vasTrend.severity === "critical"
          ? "Висхідний тренд болю ВАШ (ризик прогресування)"
          : "Наростання болю за ВАШ за останні дні",
      metricLabel: `ВАШ ${vasTrend.formattedSequence} ↑`,
      explanationUa: `Зафіксовано послідовне зростання больових відчуттів на +${vasTrend.delta} бали за останні дні.`,
      recommendationUa: `Обов'язковий огляд спортивного лікаря до допуску на поле (${INJURY_RISK_CLINICAL_NOTE_UA}).`,
      coachSafe: false,
      rawMetrics: {
        sequence: vasTrend.formattedSequence,
        delta: vasTrend.delta,
        lastVas: vasTrend.lastVas,
      },
    });
  }

  // ── Домен 4: Велнес Z-score (28 днів) ────────────────────────────────────────
  const wellnessWindowStart = shiftIsoDate(
    input.todayDate,
    -(INJURY_RISK_THRESHOLDS.wellnessBaselineWindowDays - 1)
  );
  const wellnessMap = new Map<string, RiskWellnessEntryInput>();
  for (const w of input.wellnessEntries || []) {
    if (!w.date) continue;
    const d = w.date.slice(0, 10);
    if (d >= wellnessWindowStart && d <= input.todayDate) {
      wellnessMap.set(d, w);
    }
  }

  const minWellnessDays =
    input.readinessThresholds?.baselineRequiredDays ??
    INJURY_RISK_THRESHOLDS.wellnessBaselineMinDays;
  const zWarnThreshold =
    input.readinessThresholds?.zScoreYellowThreshold ??
    INJURY_RISK_THRESHOLDS.wellnessZWarningThreshold;
  const zCritThreshold =
    input.readinessThresholds?.zScoreRedThreshold ??
    INJURY_RISK_THRESHOLDS.wellnessZCriticalThreshold;

  const todayWellness = wellnessMap.get(input.todayDate) || null;
  const wellnessReady =
    wellnessMap.size >= minWellnessDays && todayWellness !== null;

  let wellnessZScore: number | null = null;
  let wellnessCompositeToday: number | null = null;

  if (!wellnessReady) {
    missingDomainsUa.push(
      `Велнес: потрібно ≥ ${minWellnessDays} анкет за 28 днів і сьогоднішня анкета (наявно ${wellnessMap.size})`
    );
  } else if (todayWellness) {
    const composites = Array.from(wellnessMap.values()).map((w) =>
      calculatePhysicalComposite(w)
    );
    wellnessCompositeToday = calculatePhysicalComposite(todayWellness);
    const mean = calculateMean(composites);
    const stdDev = calculateStdDev(composites, mean);
    wellnessZScore = calculateZScore(wellnessCompositeToday, mean, stdDev);

    if (wellnessZScore <= zCritThreshold) {
      signals.push({
        id: `wellness-${input.playerId}`,
        domain: "wellness",
        severity: "critical",
        titleUa: "Різке падіння суб'єктивної готовності (Велнес)",
        metricLabel: `Wellness Z ${wellnessZScore.toFixed(2)}`,
        explanationUa: `Сьогоднішній фізичний композит (${wellnessCompositeToday}/15) суттєво нижчий за 28-денну норму гравця (${mean}/15).`,
        recommendationUa: `Бесіда з гравцем та оцінка лікаря щодо корекції навантаження (${INJURY_RISK_CLINICAL_NOTE_UA}).`,
        coachSafe: false,
        rawMetrics: {
          wellnessZScore,
          todayComposite: wellnessCompositeToday,
          mean,
        },
      });
    } else if (wellnessZScore <= zWarnThreshold) {
      signals.push({
        id: `wellness-${input.playerId}`,
        domain: "wellness",
        severity: "warning",
        titleUa: "Помірне зниження самопочуття (Велнес)",
        metricLabel: `Wellness Z ${wellnessZScore.toFixed(2)}`,
        explanationUa: `Фізичний композит (${wellnessCompositeToday}/15) нижчий за особисту норму гравця (${mean}/15).`,
        recommendationUa:
          "Звернути увагу на якість сну, відновлення та реакцію на розминку.",
        coachSafe: false,
        rawMetrics: {
          wellnessZScore,
          todayComposite: wellnessCompositeToday,
          mean,
        },
      });
    }
  }

  // ── Домен 5: PHV Red Zone ────────────────────────────────────────────────────
  const phvRiskZone = input.maturation?.riskZone ?? null;
  const isPhvRed = phvRiskZone === INJURY_RISK_THRESHOLDS.phvRiskZoneRed;
  const hasActiveInjury = (input.activeInjuries || []).some(
    (inj) => inj.status === "active" || inj.status === "rehabilitation"
  );

  if (isPhvRed) {
    const hasAmplifier =
      hasActiveInjury ||
      (acwrRes.acwr !== null &&
        acwrRes.acwr > INJURY_RISK_THRESHOLDS.phvAmplifiesAcwrThreshold) ||
      vasTrend.hasRisingTrend;

    if (hasAmplifier) {
      const reasons: string[] = [];
      if (hasActiveInjury) reasons.push("активна травма");
      if (acwrRes.acwr !== null && acwrRes.acwr > 1.3) {
        reasons.push(`ACWR ${acwrRes.acwr.toFixed(2)}`);
      }
      if (vasTrend.hasRisingTrend && vasTrend.formattedSequence) {
        reasons.push(`ВАШ ${vasTrend.formattedSequence} ↑`);
      }

      signals.push({
        id: `phv-${input.playerId}`,
        domain: "phv",
        severity: "critical",
        titleUa: "Пік росту PHV Red Zone у поєднанні з фактором ризику",
        metricLabel: `PHV Red · ${reasons[0] || "навантаження"}`,
        explanationUa: `Вразливість зон росту апофізів накладається на додатковий стрес (${reasons.join(", ")}).`,
        recommendationUa: `Виключити ударне осьове та пліометричне навантаження до огляду лікаря (${INJURY_RISK_CLINICAL_NOTE_UA}).`,
        coachSafe: false,
        rawMetrics: { phvRiskZone, reasons: reasons.join(", ") },
      });
    } else if (acwrRes.acuteLoad7d > 0) {
      signals.push({
        id: `phv-${input.playerId}`,
        domain: "phv",
        severity: "warning",
        titleUa: "Гравець у фазі пікового росту (PHV Red Zone)",
        metricLabel: "PHV Red Zone",
        explanationUa:
          "Період швидкого росту скелета підвищує ризик апофізитів (Осгуд-Шлаттера, Севера).",
        recommendationUa:
          "Контролювати обсяг стрибків, різких гальмувань та дотримуватися розминки FIFA 11+.",
        coachSafe: false,
        rawMetrics: { phvRiskZone },
      });
    }
  }

  // ── Домен 6: Розбіжність player_rpe - coach_rpe ──────────────────────────────
  const rpeDisc = detectRecentRpeDiscrepancy(
    input.workloadSessions,
    input.todayDate
  );
  if (rpeDisc.severity && rpeDisc.diff !== null) {
    signals.push({
      id: `rpe-diff-${input.playerId}`,
      domain: "rpe_discrepancy",
      severity: rpeDisc.severity,
      titleUa: "Суб'єктивне перевантаження (розбіжність RPE)",
      metricLabel: `RPE +${rpeDisc.diff} (${rpeDisc.playerRpe}/${rpeDisc.coachRpe})`,
      explanationUa: `Гравець оцінив важкість заняття (${rpeDisc.playerRpe}/10) значно вище за оцінку тренера (${rpeDisc.coachRpe}/10).`,
      recommendationUa:
        "З'ясувати причину надмірної втоми перед наступним тренуванням та знизити інтенсивність.",
      coachSafe: true,
      rawMetrics: {
        diff: rpeDisc.diff,
        coachRpe: rpeDisc.coachRpe,
        playerRpe: rpeDisc.playerRpe,
        date: rpeDisc.date,
      },
    });
  }

  // Сортування: спочатку critical, далі warning
  signals.sort((a, b) => {
    if (a.severity === b.severity) return 0;
    return a.severity === "critical" ? -1 : 1;
  });

  const criticalCount = signals.filter((s) => s.severity === "critical").length;
  const warningCount = signals.filter((s) => s.severity === "warning").length;
  const triggeredDomains = Array.from(new Set(signals.map((s) => s.domain)));
  const warningDomains = new Set(
    signals.filter((s) => s.severity === "warning").map((s) => s.domain)
  );

  const hasAnySufficientData =
    acwrReady ||
    wearablesReady ||
    wellnessReady ||
    vasTrend.points.length >= INJURY_RISK_THRESHOLDS.vasTrendMinPoints ||
    rpeDisc.diff !== null ||
    signals.length > 0;

  let riskLevel: InjuryRiskLevel = "insufficient_data";
  if (
    criticalCount >= 1 ||
    warningDomains.size >= INJURY_RISK_THRESHOLDS.warningDomainsForHighRisk
  ) {
    riskLevel = "high";
  } else if (warningCount >= 1) {
    riskLevel = "moderate";
  } else if (hasAnySufficientData) {
    riskLevel = "low";
  }

  return {
    playerId: input.playerId,
    playerName: input.playerName,
    teamId: input.teamId ?? null,
    teamName: input.teamName || "Команда",
    position: input.position || "—",
    date: input.todayDate,
    riskLevel,
    riskLabelUa: INJURY_RISK_LEVEL_META[riskLevel].labelUa,
    disclaimerUa: INJURY_RISK_DISCLAIMER_UA,
    signals,
    criticalCount,
    warningCount,
    triggeredDomains,
    metrics: {
      acwr: acwrRes.acwr,
      acwrZone: acwrRes.riskZone,
      acuteLoad7d: acwrRes.acuteLoad7d,
      weeklyChronicLoad: acwrRes.weeklyChronicLoad,
      workloadDaysMonitored: acwrRes.daysMonitored,
      hrvZScore: hrvZ,
      rhrZScore: rhrZ,
      hrvMs: wearablesReport?.todayEntry?.hrv_ms ?? null,
      restingHrBpm: wearablesReport?.todayEntry?.resting_hr_bpm ?? null,
      wearableDeviceType: wearablesReport?.deviceType ?? null,
      wearableHrvMetric: wearablesReport?.hrvMetric ?? null,
      wellnessZScore,
      wellnessCompositeToday,
      vasTrendSequence: vasTrend.formattedSequence,
      vasLatest: vasTrend.lastVas,
      rpeDiff: rpeDisc.diff,
      coachRpe: rpeDisc.coachRpe,
      playerRpe: rpeDisc.playerRpe,
      phvRiskZone,
    },
    dataCoverage: {
      acwrReady,
      wearablesReady,
      wellnessReady,
      vasPointsInWindow: vasTrend.points.length,
      hasAnySufficientData,
      missingDomainsUa,
    },
  };
}

/**
 * 6. Санітизація оцінки ризику для ролі тренера:
 *    видаляє wearables (HRV/RHR), VAS, wellness Z-score та PHV;
 *    залишає лише тренувальні сигнали (ACWR, розбіжність RPE).
 */
export function sanitizeRiskAssessmentForCoach(
  assessment: PlayerInjuryRiskAssessment
): PlayerInjuryRiskAssessment {
  const coachSignals = assessment.signals.filter((s) => s.coachSafe);
  const criticalCount = coachSignals.filter((s) => s.severity === "critical").length;
  const warningCount = coachSignals.filter((s) => s.severity === "warning").length;
  const warningDomains = new Set(
    coachSignals.filter((s) => s.severity === "warning").map((s) => s.domain)
  );

  let riskLevel: InjuryRiskLevel = "insufficient_data";
  if (
    criticalCount >= 1 ||
    warningDomains.size >= INJURY_RISK_THRESHOLDS.warningDomainsForHighRisk
  ) {
    riskLevel = "high";
  } else if (warningCount >= 1) {
    riskLevel = "moderate";
  } else if (assessment.dataCoverage.acwrReady || assessment.metrics.rpeDiff !== null) {
    riskLevel = "low";
  }

  return {
    ...assessment,
    riskLevel,
    riskLabelUa: INJURY_RISK_LEVEL_META[riskLevel].labelUa,
    signals: coachSignals,
    criticalCount,
    warningCount,
    triggeredDomains: Array.from(new Set(coachSignals.map((s) => s.domain))),
    metrics: {
      ...assessment.metrics,
      hrvZScore: null,
      rhrZScore: null,
      hrvMs: null,
      restingHrBpm: null,
      wearableDeviceType: null,
      wearableHrvMetric: null,
      wellnessZScore: null,
      wellnessCompositeToday: null,
      vasTrendSequence: null,
      vasLatest: null,
      phvRiskZone: null,
    },
  };
}

/**
 * 7. Перетворює масив оцінок у картки для RiskAlertsCenter з урахуванням ролі користувача.
 */
export function mapRiskAssessmentsToAlerts(
  assessments: PlayerInjuryRiskAssessment[],
  options: {
    forRole: "doctor" | "admin" | "coach";
    todayDate: string;
  }
): MappedRiskAlertItem[] {
  const isCoach = options.forRole === "coach";
  const alerts: MappedRiskAlertItem[] = [];

  for (const raw of assessments) {
    const a = isCoach ? sanitizeRiskAssessmentForCoach(raw) : raw;
    if (a.signals.length === 0) continue;

    // Якщо 2+ жовтих сигнали з різних доменів ескалювали до "high" без окремого critical-сигналу —
    // додаємо зведену картку мультифакторного ризику
    if (
      a.riskLevel === "high" &&
      a.criticalCount === 0 &&
      a.warningCount >= INJURY_RISK_THRESHOLDS.warningDomainsForHighRisk
    ) {
      alerts.push({
        id: `composite-${a.playerId}`,
        type: "composite_risk",
        severity: "critical",
        playerId: a.playerId,
        playerName: a.playerName,
        teamName: a.teamName,
        position: a.position,
        title: "Мультифакторний ризик перевантаження",
        metric: `${a.warningCount} сигнали`,
        mechanism: a.signals
          .map((s) => `${s.metricLabel} (${s.titleUa})`)
          .join("; "),
        actionRequired: isCoach
          ? "Зменшити інтенсивність та узгодити навантаження з лікарем команди."
          : `Комплексна оцінка лікарем перед навантаженням (${INJURY_RISK_CLINICAL_NOTE_UA}).`,
        timestamp: options.todayDate,
      });
    }

    for (const sig of a.signals) {
      const typeMap: Record<InjuryRiskDomain, MappedRiskAlertItem["type"]> = {
        acwr: "acwr",
        wearables: "wearable",
        vas_trend: "vas_trend",
        wellness: "wellness",
        phv: "phv",
        rpe_discrepancy: "rpe_discrepancy",
      };

      alerts.push({
        id: sig.id,
        type: typeMap[sig.domain],
        severity: sig.severity,
        playerId: a.playerId,
        playerName: a.playerName,
        teamName: a.teamName,
        position: a.position,
        title: sig.titleUa,
        metric: sig.metricLabel,
        mechanism: sig.explanationUa,
        actionRequired: sig.recommendationUa,
        timestamp: options.todayDate,
      });
    }
  }

  return alerts;
}
