/**
 * Чистий модуль фінального етапу статистики (Етап 5):
 * 1. Бережні досягнення гравця (лише за регулярність та чесність, без рейтингів)
 * 2. Статистика зі смарт-годинників / браслетів за 30 днів
 * 3. Автоматичний «Підсумок тижня» для батьків простою мовою
 */

import type { PortalActivityStatistics } from "./portal-activity-statistics.ts";
import type { PortalHealthStatistics } from "./portal-health-statistics.ts";
import { resolvePortalStatsDateRange } from "./portal-statistics-constants.ts";
import type { PortalWellnessStatistics } from "./portal-statistics.ts";

export interface PlayerHabitBadge {
  id: string;
  icon: string;
  title: string;
  description: string;
  achieved: boolean;
  current: number;
  target: number;
  progressPct: number;
}

export interface NormalizedWearableRecord {
  date: string; // YYYY-MM-DD
  deviceType: string | null;
  restingHrBpm: number | null;
  hrvMs: number | null;
  sleepHours: number | null;
  deviceScore: number | null;
  deviceScoreName: string | null;
}

export interface WearableTrendPoint {
  date: string;
  label: string; // DD.MM
  restingHrBpm: number | null;
  hrvMs: number | null;
  sleepHours: number | null;
  deviceScore: number | null;
}

export interface PortalWearableStatistics {
  entriesCount: number;
  deviceLabel: string;
  averages: {
    restingHrBpm: number | null;
    hrvMs: number | null;
    sleepHours: number | null;
    deviceScore: number | null;
  };
  latest: WearableTrendPoint | null;
  points: WearableTrendPoint[];
}

export interface ParentWeeklyDigestBullet {
  id: string;
  icon: string;
  tone: "positive" | "attention" | "neutral";
  text: string;
}

export interface ParentWeeklyDigest {
  dateFrom: string;
  dateTo: string;
  hasData: boolean;
  headline: string;
  bullets: ParentWeeklyDigestBullet[];
  telegramReadyText: string;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function avgOrNull(values: Array<number | null | undefined>): number | null {
  const valid = values.filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v)
  );
  if (valid.length === 0) return null;
  return round1(valid.reduce((a, b) => a + b, 0) / valid.length);
}

function formatShortDateLabel(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}`;
}

function sanitizeRange(
  val: number | null | undefined,
  min: number,
  max: number
): number | null {
  if (typeof val !== "number" || !Number.isFinite(val)) return null;
  if (val < min || val > max) return null;
  return round1(val);
}

function mapDeviceLabel(deviceType: string | null | undefined): string {
  const clean = (deviceType || "").trim().toLowerCase();
  if (clean === "apple_watch") return "Apple Watch";
  if (clean === "garmin") return "Garmin";
  if (clean === "whoop") return "WHOOP";
  if (clean === "oura") return "Oura Ring";
  return "Смарт-годинник";
}

function makeBadge(params: {
  id: string;
  icon: string;
  title: string;
  description: string;
  current: number;
  target: number;
}): PlayerHabitBadge {
  const safeCurrent = Math.max(0, Math.floor(params.current));
  const safeTarget = Math.max(1, Math.floor(params.target));
  const achieved = safeCurrent >= safeTarget;
  const progressPct = Math.min(100, Math.round((safeCurrent / safeTarget) * 100));
  return {
    id: params.id,
    icon: params.icon,
    title: params.title,
    description: params.description,
    achieved,
    current: safeCurrent,
    target: safeTarget,
    progressPct,
  };
}

/**
 * Досягнення гравця — нагороджують ТІЛЬКИ за регулярність і чесність.
 * Не залежать від високих оцінок самопочуття та не формують рейтингів.
 */
export function buildPlayerHabitBadges(params: {
  streakDays: number;
  ratedSessions30d: number;
  sleepNormDays30d: number;
  sleepNormMinHours: number;
  lfkCompletedDays: number;
  hasRecoveryContext: boolean;
}): PlayerHabitBadge[] {
  const badges: PlayerHabitBadge[] = [
    makeBadge({
      id: "checkin_streak_7",
      icon: "🔥",
      title: "Ритм чесності",
      description: "7 днів ранкових чекінів поспіль",
      current: params.streakDays,
      target: 7,
    }),
    makeBadge({
      id: "checkin_streak_14",
      icon: "⚡",
      title: "Залізна звичка",
      description: "14 днів ранкових чекінів поспіль",
      current: params.streakDays,
      target: 14,
    }),
    makeBadge({
      id: "checkin_streak_30",
      icon: "🏆",
      title: "Майстер дисципліни",
      description: "30 днів ранкових чекінів поспіль",
      current: params.streakDays,
      target: 30,
    }),
    makeBadge({
      id: "rpe_rater_5",
      icon: "⚽",
      title: "Голос поля",
      description: "Оцінив(ла) важкість 5+ занять за 30 днів",
      current: params.ratedSessions30d,
      target: 5,
    }),
    makeBadge({
      id: "sleep_norm_5",
      icon: "😴",
      title: "Режим відновлення",
      description: `5+ ночей зі сном від ${params.sleepNormMinHours} год за 30 днів`,
      current: params.sleepNormDays30d,
      target: 5,
    }),
  ];

  if (params.hasRecoveryContext || params.lfkCompletedDays > 0) {
    badges.push(
      makeBadge({
        id: "lfk_dedicated_5",
        icon: "🏋️",
        title: "Сила відновлення",
        description: "Виконав(ла) домашнє ЛФК 5+ днів",
        current: params.lfkCompletedDays,
        target: 5,
      })
    );
  }

  return badges;
}

export function buildPortalWearableStatistics(params: {
  entries: NormalizedWearableRecord[];
  today: string;
}): PortalWearableStatistics {
  const { entries, today } = params;
  const { dateFrom, dateTo } = resolvePortalStatsDateRange("30d", today);

  const byDate = new Map<string, NormalizedWearableRecord>();
  for (const e of entries) {
    if (!e?.date || e.date < dateFrom || e.date > dateTo) continue;
    byDate.set(e.date, e);
  }

  const sorted = Array.from(byDate.values()).sort((a, b) =>
    a.date.localeCompare(b.date)
  );

  let latestDeviceType: string | null = null;
  const points: WearableTrendPoint[] = sorted.map((e) => {
    if (e.deviceType) latestDeviceType = e.deviceType;
    return {
      date: e.date,
      label: formatShortDateLabel(e.date),
      restingHrBpm: sanitizeRange(e.restingHrBpm, 25, 220),
      hrvMs: sanitizeRange(e.hrvMs, 5, 350),
      sleepHours: sanitizeRange(e.sleepHours, 0.5, 24),
      deviceScore: sanitizeRange(e.deviceScore, 0, 100),
    };
  });

  return {
    entriesCount: points.length,
    deviceLabel: mapDeviceLabel(latestDeviceType),
    averages: {
      restingHrBpm: avgOrNull(points.map((p) => p.restingHrBpm)),
      hrvMs: avgOrNull(points.map((p) => p.hrvMs)),
      sleepHours: avgOrNull(points.map((p) => p.sleepHours)),
      deviceScore: avgOrNull(points.map((p) => p.deviceScore)),
    },
    latest: points.length > 0 ? points[points.length - 1] : null,
    points,
  };
}

/**
 * Автоматичний блок «Підсумок тижня» для батьків (останні 7 днів).
 * Без шкали стресу, особистих нотаток, ACWR та Z-score.
 */
export function buildParentWeeklyDigest(params: {
  wellnessStats: PortalWellnessStatistics;
  activityStats: PortalActivityStatistics;
  healthStats: PortalHealthStatistics;
  today: string;
}): ParentWeeklyDigest {
  const { wellnessStats, activityStats, healthStats, today } = params;
  const { dateFrom, dateTo } = resolvePortalStatsDateRange("7d", today);

  const weekPoints = wellnessStats.points.filter(
    (p) => p.date >= dateFrom && p.date <= dateTo
  );
  const weekSessions = activityStats.points.filter(
    (s) => s.date >= dateFrom && s.date <= dateTo
  );

  const hasData = weekPoints.length > 0 || weekSessions.length > 0;
  if (!hasData) {
    const headline =
      "За останні 7 днів даних ще недостатньо для тижневого підсумку.";
    return {
      dateFrom,
      dateTo,
      hasData: false,
      headline,
      bullets: [],
      telegramReadyText: `📊 Підсумок тижня (${formatShortDateLabel(
        dateFrom
      )}–${formatShortDateLabel(dateTo)})\n${headline}`,
    };
  }

  const bullets: ParentWeeklyDigestBullet[] = [];

  // 1. Сон за 7 днів
  const sleepAvg7d = avgOrNull(weekPoints.map((p) => p.sleepHours));
  if (sleepAvg7d !== null) {
    const normMin = wellnessStats.sleepNorm.minHours;
    if (sleepAvg7d >= normMin) {
      bullets.push({
        id: "sleep",
        icon: "😴",
        tone: "positive",
        text: `Середній сон за тиждень — ${sleepAvg7d} год (у межах вікової норми ${wellnessStats.sleepNorm.label}).`,
      });
    } else {
      bullets.push({
        id: "sleep",
        icon: "😴",
        tone: "attention",
        text: `Середній сон за тиждень — ${sleepAvg7d} год (трохи нижче норми ${wellnessStats.sleepNorm.label}; варто лягати раніше).`,
      });
    }
  }

  // 2. Активність і навантаження за 7 днів
  const load7d = activityStats.weeklyLoad;
  if (load7d.sessionsCount7d > 0) {
    const absent7d = weekSessions.filter(
      (s) => s.attendanceStatus === "absent"
    ).length;
    const absentSuffix = absent7d > 0 ? ` Пропусків: ${absent7d}.` : "";
    bullets.push({
      id: "activity",
      icon: "⚽",
      tone: load7d.level === "intensive" ? "attention" : "positive",
      text: `${load7d.label}: ${load7d.sessionsCount7d} занять (${load7d.minutes7d} хв).${absentSuffix}`,
    });
  }

  // 3. Самопочуття та скарги на біль / нездужання за 7 днів
  if (weekPoints.length > 0) {
    const pain7d = weekPoints.filter((p) => p.pain).length;
    const illness7d = weekPoints.filter((p) => p.illness).length;
    if (pain7d === 0 && illness7d === 0) {
      bullets.push({
        id: "complaints",
        icon: "✅",
        tone: "positive",
        text: "Скарг на біль чи нездужання за тиждень не зафіксовано.",
      });
    } else {
      bullets.push({
        id: "complaints",
        icon: "🩺",
        tone: "attention",
        text: `Відмічено днів із болем: ${pain7d}, з нездужанням: ${illness7d} — важливо приділити увагу відновленню.`,
      });
    }
  }

  // 4. Регулярність анкет + нагадування про медогляд
  const filled7d = weekPoints.length;
  const screeningReminder =
    healthStats.screening.status === "expired"
      ? " Термін планового медогляду минув — варто оновити довідку."
      : healthStats.screening.status === "expiring_soon" &&
        healthStats.screening.daysLeft !== null
      ? ` До завершення дії медогляду залишилось ${healthStats.screening.daysLeft} дн.`
      : "";

  bullets.push({
    id: "regularity",
    icon: "📋",
    tone: filled7d >= 5 ? "positive" : "neutral",
    text: `Ранкову анкету самопочуття заповнено ${filled7d} з 7 днів.${screeningReminder}`,
  });

  const attentionCount = bullets.filter((b) => b.tone === "attention").length;
  const headline =
    attentionCount === 0
      ? "Тиждень пройшов стабільно та без тривожних сигналів."
      : "Тиждень пройшов активно; є кілька моментів, на які варто звернути увагу вдома.";

  const telegramReadyText = [
    `📊 Підсумок тижня (${formatShortDateLabel(dateFrom)}–${formatShortDateLabel(
      dateTo
    )})`,
    headline,
    ...bullets.map((b) => `${b.icon} ${b.text}`),
  ].join("\n");

  return {
    dateFrom,
    dateTo,
    hasData: true,
    headline,
    bullets,
    telegramReadyText,
  };
}
