/**
 * Чистий модуль розрахунку статистики відвідуваності, тренувань, матчів та навантажень (Етап 2).
 * Без серверних імпортів — безпечно виконується на сервері та в unit-тестах.
 */

import {
  BORG_CR10_SCALE,
  SESSION_TYPE_UA,
  type RpeScore,
  type TrainingSessionType,
} from "../types/workload.ts";
import {
  PORTAL_WEEKLY_LOAD_META,
  PORTAL_WEEKLY_LOAD_THRESHOLDS,
  normalizeAbsenceCategory,
  resolvePortalStatsDateRange,
  type PortalStatsPeriod,
  type WeeklyLoadLevel,
} from "./portal-statistics-constants.ts";

export interface NormalizedActivityRecord {
  id: string;
  date: string; // YYYY-MM-DD
  sessionType: TrainingSessionType;
  attendanceStatus: "present" | "absent";
  absenceReason: string | null;
  durationMinutes: number;
  playerRpe: number | null;
  effectiveRpe: number | null;
  sessionSource?: string | null;
}

export interface NormalizedRsvpAbsence {
  date: string;
  status: "attending" | "absent";
  absenceReason: string | null;
}

export interface ActivitySessionPoint {
  id: string;
  date: string;
  label: string; // DD.MM
  sessionType: TrainingSessionType;
  sessionTypeLabel: string;
  sessionTypeIcon: string;
  attendanceStatus: "present" | "absent";
  absenceCategoryLabel: string | null;
  durationMinutes: number;
  playerRpe: number | null;
  rpeLabel: string | null;
  rpeColor: string | null;
}

export interface AbsenceBreakdownItem {
  id: string;
  label: string;
  icon: string;
  count: number;
}

export interface WeeklyLoadSummary {
  level: WeeklyLoadLevel;
  label: string;
  description: string;
  sessionsCount7d: number;
  minutes7d: number;
  reactionSummary: string | null;
}

export interface PortalActivityStatistics {
  period: PortalStatsPeriod;
  dateFrom: string;
  dateTo: string;
  totalRecordedSessions: number;
  presentSessionsCount: number;
  absentSessionsCount: number;
  attendancePct: number | null;
  trainingsCount: number;
  matchesCount: number;
  totalMinutes: number;
  trainingMinutes: number;
  matchMinutes: number;
  avgSessionMinutes: number | null;
  ratedSessionsCount: number;
  avgPlayerRpe: number | null;
  absenceBreakdown: AbsenceBreakdownItem[];
  weeklyLoad: WeeklyLoadSummary;
  points: ActivitySessionPoint[];
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function formatShortDateLabel(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}`;
}

function isRestOrDayOff(s: NormalizedActivityRecord): boolean {
  if (s.absenceReason === "rest_day") return true;
  if (
    s.attendanceStatus === "absent" &&
    s.durationMinutes === 0 &&
    s.sessionType === "recovery" &&
    (!s.absenceReason || s.absenceReason === "recovery")
  ) {
    return true;
  }
  if (
    s.sessionSource === "microcycle_plan" &&
    s.attendanceStatus === "absent" &&
    s.durationMinutes === 0 &&
    !s.absenceReason
  ) {
    return true;
  }
  return false;
}

function isValidRpe(val: number | null | undefined): val is RpeScore {
  return (
    typeof val === "number" &&
    Number.isFinite(val) &&
    val >= 0 &&
    val <= 10
  );
}

function computeWeeklyLoadSummary(
  sessions: NormalizedActivityRecord[],
  today: string
): WeeklyLoadSummary {
  const weekFrom = addDaysIso(today, -6);
  const present7d = sessions.filter(
    (s) =>
      s.date >= weekFrom &&
      s.date <= today &&
      !isRestOrDayOff(s) &&
      s.attendanceStatus === "present"
  );

  if (present7d.length === 0) {
    const meta = PORTAL_WEEKLY_LOAD_META.no_data;
    return {
      level: "no_data",
      label: meta.label,
      description: meta.description,
      sessionsCount7d: 0,
      minutes7d: 0,
      reactionSummary: null,
    };
  }

  const sessionsCount7d = present7d.length;
  const minutes7d = present7d.reduce(
    (acc, s) => acc + Math.max(0, Number(s.durationMinutes) || 0),
    0
  );

  const effRpes = present7d
    .map((s) => s.effectiveRpe)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 10);
  const avgEffRpe =
    effRpes.length > 0
      ? effRpes.reduce((a, b) => a + b, 0) / effRpes.length
      : null;

  const playerRpes = present7d
    .map((s) => s.playerRpe)
    .filter((v): v is number => isValidRpe(v));
  const avgPlayerRpe7d =
    playerRpes.length > 0
      ? playerRpes.reduce((a, b) => a + b, 0) / playerRpes.length
      : null;

  let level: WeeklyLoadLevel = "optimal";
  const t = PORTAL_WEEKLY_LOAD_THRESHOLDS;

  if (
    minutes7d >= t.INTENSIVE_MIN_MINUTES ||
    (avgEffRpe !== null &&
      ((minutes7d >= t.INTENSIVE_HARD_MINUTES &&
        avgEffRpe >= t.INTENSIVE_MIN_AVG_RPE) ||
        avgEffRpe >= t.INTENSIVE_PEAK_AVG_RPE))
  ) {
    level = "intensive";
  } else if (
    minutes7d <= t.CALM_MAX_MINUTES ||
    (minutes7d < t.CALM_SOFT_MINUTES &&
      avgEffRpe !== null &&
      avgEffRpe <= t.CALM_MAX_AVG_RPE)
  ) {
    level = "calm";
  }

  let reactionSummary: string | null = null;
  if (avgPlayerRpe7d !== null) {
    if (avgPlayerRpe7d <= 4) {
      reactionSummary = "Дитина оцінює навантаження як легке.";
    } else if (avgPlayerRpe7d <= 6.5) {
      reactionSummary = "Комфортний робочий темп, організм добре справляється.";
    } else {
      reactionSummary =
        "Відчувається висока інтенсивність — важливі повноцінний сон і відновлення.";
    }
  }

  const meta = PORTAL_WEEKLY_LOAD_META[level];
  return {
    level,
    label: meta.label,
    description: meta.description,
    sessionsCount7d,
    minutes7d,
    reactionSummary,
  };
}

export function buildPortalActivityStatistics(params: {
  sessions: NormalizedActivityRecord[];
  rsvps?: NormalizedRsvpAbsence[];
  period: PortalStatsPeriod;
  today: string;
}): PortalActivityStatistics {
  const { sessions, rsvps = [], period, today } = params;
  const { dateFrom, dateTo } = resolvePortalStatsDateRange(period, today);

  // 1. Відсіюємо майбутні дати та планові вихідні дні
  const validSessions = sessions.filter(
    (s) => Boolean(s?.date) && s.date <= today && !isRestOrDayOff(s)
  );

  // 2. Дати, вже покриті журналом тренера
  const coveredDates = new Set(validSessions.map((s) => s.date));

  // 3. Додаємо пропуски з training_rsvps, якщо на цю дату ще немає запису у журналі
  const rsvpAbsences: NormalizedActivityRecord[] = [];
  for (const r of rsvps) {
    if (!r?.date || r.date > today) continue;
    if (r.status !== "absent") continue;
    if (coveredDates.has(r.date)) continue;
    coveredDates.add(r.date);
    rsvpAbsences.push({
      id: `rsvp_${r.date}`,
      date: r.date,
      sessionType: "training_team",
      attendanceStatus: "absent",
      absenceReason: r.absenceReason || "other",
      durationMinutes: 0,
      playerRpe: null,
      effectiveRpe: null,
      sessionSource: "rsvp",
    });
  }

  const combinedInPeriod = [...validSessions, ...rsvpAbsences]
    .filter((s) => s.date >= dateFrom && s.date <= dateTo)
    .sort((a, b) => a.date.localeCompare(b.date));

  let presentSessionsCount = 0;
  let absentSessionsCount = 0;
  let trainingsCount = 0;
  let matchesCount = 0;
  let trainingMinutes = 0;
  let matchMinutes = 0;

  const rpeValues: number[] = [];
  const absenceCounts = new Map<string, AbsenceBreakdownItem>();

  const points: ActivitySessionPoint[] = combinedInPeriod.map((s) => {
    const typeMeta = SESSION_TYPE_UA[s.sessionType] || SESSION_TYPE_UA.training_team;
    const isPresent = s.attendanceStatus === "present";
    const mins = isPresent ? Math.max(0, Number(s.durationMinutes) || 0) : 0;

    let absenceCategoryLabel: string | null = null;
    if (isPresent) {
      presentSessionsCount++;
      if (s.sessionType === "match") {
        matchesCount++;
        matchMinutes += mins;
      } else {
        trainingsCount++;
        trainingMinutes += mins;
      }
    } else {
      absentSessionsCount++;
      const cat = normalizeAbsenceCategory(s.absenceReason);
      absenceCategoryLabel = cat.label;
      const existing = absenceCounts.get(cat.id);
      if (existing) {
        existing.count += 1;
      } else {
        absenceCounts.set(cat.id, {
          id: cat.id,
          label: cat.label,
          icon: cat.icon,
          count: 1,
        });
      }
    }

    const validPlayerRpe = isPresent && isValidRpe(s.playerRpe) ? s.playerRpe : null;
    if (validPlayerRpe !== null) {
      rpeValues.push(validPlayerRpe);
    }

    const rpeMeta = validPlayerRpe !== null ? BORG_CR10_SCALE[validPlayerRpe] : null;

    return {
      id: s.id,
      date: s.date,
      label: formatShortDateLabel(s.date),
      sessionType: s.sessionType,
      sessionTypeLabel: typeMeta.label,
      sessionTypeIcon: typeMeta.icon,
      attendanceStatus: s.attendanceStatus,
      absenceCategoryLabel,
      durationMinutes: mins,
      playerRpe: validPlayerRpe,
      rpeLabel: rpeMeta ? rpeMeta.label : null,
      rpeColor: rpeMeta ? rpeMeta.color : null,
    };
  });

  const totalRecordedSessions = combinedInPeriod.length;
  const totalMinutes = trainingMinutes + matchMinutes;
  const attendancePct =
    totalRecordedSessions > 0
      ? Math.round((presentSessionsCount / totalRecordedSessions) * 100)
      : null;
  const avgSessionMinutes =
    presentSessionsCount > 0
      ? Math.round(totalMinutes / presentSessionsCount)
      : null;
  const ratedSessionsCount = rpeValues.length;
  const avgPlayerRpe =
    ratedSessionsCount > 0
      ? round1(rpeValues.reduce((a, b) => a + b, 0) / ratedSessionsCount)
      : null;

  const absenceBreakdown = Array.from(absenceCounts.values()).sort(
    (a, b) => b.count - a.count
  );

  const weeklyLoad = computeWeeklyLoadSummary(validSessions, today);

  return {
    period,
    dateFrom,
    dateTo,
    totalRecordedSessions,
    presentSessionsCount,
    absentSessionsCount,
    attendancePct,
    trainingsCount,
    matchesCount,
    totalMinutes,
    trainingMinutes,
    matchMinutes,
    avgSessionMinutes,
    ratedSessionsCount,
    avgPlayerRpe,
    absenceBreakdown,
    weeklyLoad,
    points,
  };
}
