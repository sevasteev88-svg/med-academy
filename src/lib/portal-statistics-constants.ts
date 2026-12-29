/**
 * Константи та вікові норми для статистики кабінетів батьків та гравців.
 * Усі пороги зосереджені в одному файлі з посиланням на джерело.
 */

export type PortalStatsPeriod = "7d" | "30d" | "season";

export const TEEN_PRIVACY_MIN_AGE = 14;

export const PORTAL_STATS_PERIODS: Array<{
  id: PortalStatsPeriod;
  label: string;
}> = [
  { id: "7d", label: "7 днів" },
  { id: "30d", label: "30 днів" },
  { id: "season", label: "Сезон" },
];

export interface SleepNormRange {
  minHours: number;
  maxHours: number;
  label: string;
}

/**
 * Джерело: American Academy of Sleep Medicine (AASM) Consensus Statement, 2016
 * (endorsed by American Academy of Pediatrics — AAP):
 * - Діти 6–12 років: 9–12 год/добу
 * - Підлітки 13–17 (13–18) років: 8–10 год/добу
 * - Дорослі 18+ років: 7–9 год/добу
 * Потребує перевірки лікарем клубу для індивідуальної корекції.
 */
export const SLEEP_NORMS_BY_AGE: Record<"child" | "teen" | "adult", SleepNormRange> = {
  child: { minHours: 9, maxHours: 12, label: "9–12 год" },
  teen: { minHours: 8, maxHours: 10, label: "8–10 год" },
  adult: { minHours: 7, maxHours: 9, label: "7–9 год" },
};

export const SLEEP_NORM_DISCLAIMER_UA =
  "Орієнтовна вікова норма сну (AASM/AAP) — індивідуальну норму уточнює лікар клубу.";

export function getSleepNormForAge(age: number): SleepNormRange {
  if (!Number.isFinite(age) || age <= 0) {
    return SLEEP_NORMS_BY_AGE.teen;
  }
  if (age < 13) {
    return SLEEP_NORMS_BY_AGE.child;
  }
  if (age < 18) {
    return SLEEP_NORMS_BY_AGE.teen;
  }
  return SLEEP_NORMS_BY_AGE.adult;
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function diffDaysInclusive(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = toIso.split("-").map(Number);
  const fromMs = Date.UTC(fy, (fm || 1) - 1, fd || 1);
  const toMs = Date.UTC(ty, (tm || 1) - 1, td || 1);
  const diff = Math.floor((toMs - fromMs) / 86400000) + 1;
  return Math.max(1, Math.min(365, diff));
}

/**
 * Обчислює діапазон дат (YYYY-MM-DD) для обраного періоду.
 * Сезон у футболі починається 1 липня поточного або попереднього року.
 */
export function resolvePortalStatsDateRange(
  period: PortalStatsPeriod,
  today: string
): { dateFrom: string; dateTo: string; totalDays: number } {
  const dateTo = today;

  if (period === "7d") {
    return {
      dateFrom: addDaysIso(today, -6),
      dateTo,
      totalDays: 7,
    };
  }

  if (period === "30d") {
    return {
      dateFrom: addDaysIso(today, -29),
      dateTo,
      totalDays: 30,
    };
  }

  // Сезон: з 1 липня
  const [yearStr, monthStr] = today.split("-");
  const year = Number(yearStr) || new Date().getUTCFullYear();
  const month = Number(monthStr) || 1;
  const seasonStartYear = month >= 7 ? year : year - 1;
  const rawStart = `${seasonStartYear}-07-01`;
  const maxDaysStart = addDaysIso(today, -364);
  const dateFrom = rawStart < maxDaysStart ? maxDaysStart : rawStart;

  return {
    dateFrom,
    dateTo,
    totalDays: diffDaysInclusive(dateFrom, dateTo),
  };
}

/**
 * Емпіричні орієнтири тижневого навантаження для детско-юнацьких академій
 * (без клінічних індексів ACWR/Z-score, зрозумілою мовою для батьків).
 * Потребує уточнення тренером/лікарем клубу відповідно до вікової групи.
 */
export const PORTAL_WEEKLY_LOAD_THRESHOLDS = {
  CALM_MAX_MINUTES: 180,
  CALM_SOFT_MINUTES: 240,
  CALM_MAX_AVG_RPE: 4.5,
  INTENSIVE_MIN_MINUTES: 360,
  INTENSIVE_HARD_MINUTES: 270,
  INTENSIVE_MIN_AVG_RPE: 6.5,
  INTENSIVE_PEAK_AVG_RPE: 7.5,
} as const;

export type WeeklyLoadLevel = "no_data" | "calm" | "optimal" | "intensive";

export const PORTAL_WEEKLY_LOAD_META: Record<
  WeeklyLoadLevel,
  {
    label: string;
    description: string;
    badgeClass: string;
  }
> = {
  no_data: {
    label: "Немає даних",
    description: "За останні 7 днів ще не зафіксовано тренувань або матчів.",
    badgeClass: "bg-slate-800 text-slate-300 border-slate-700",
  },
  calm: {
    label: "Спокійний тиждень",
    description: "Полегшений режим занять — хороший час для відновлення та технічної роботи.",
    badgeClass: "bg-sky-500/15 text-sky-300 border-sky-500/35",
  },
  optimal: {
    label: "Оптимальний тиждень",
    description: "Збалансоване поєднання тренувань та відновлення відповідно до вікового ритму.",
    badgeClass: "bg-emerald-500/15 text-emerald-300 border-emerald-500/35",
  },
  intensive: {
    label: "Інтенсивний тиждень",
    description: "Підвищений обсяг або інтенсивність занять — вдома особливо важливі сон і харчування.",
    badgeClass: "bg-amber-500/15 text-amber-300 border-amber-500/35",
  },
};

export type PortalAbsenceCategoryId =
  | "illness"
  | "injury"
  | "school"
  | "personal"
  | "other";

export const PORTAL_ABSENCE_CATEGORIES: Record<
  PortalAbsenceCategoryId,
  { id: PortalAbsenceCategoryId; label: string; icon: string }
> = {
  illness: { id: "illness", label: "Хвороба / застуда", icon: "🤒" },
  injury: { id: "injury", label: "Травма / відновлення", icon: "🩹" },
  school: { id: "school", label: "Навчання / школа", icon: "📚" },
  personal: { id: "personal", label: "Сімейні / особисті", icon: "👨‍👩‍👦" },
  other: { id: "other", label: "Інше / без причини", icon: "📝" },
};

export function normalizeAbsenceCategory(reason?: string | null): {
  id: PortalAbsenceCategoryId;
  label: string;
  icon: string;
} {
  const clean = (reason || "").trim().toLowerCase();
  if (clean === "illness") return PORTAL_ABSENCE_CATEGORIES.illness;
  if (clean === "injury") return PORTAL_ABSENCE_CATEGORIES.injury;
  if (clean === "school") return PORTAL_ABSENCE_CATEGORIES.school;
  if (clean === "personal") return PORTAL_ABSENCE_CATEGORIES.personal;
  return PORTAL_ABSENCE_CATEGORIES.other;
}

export type PortalGrowthPhaseKey = "pre_phv" | "phv" | "post_phv";

/**
 * Метадані фаз біологічного дозрівання (PHV — Peak Height Velocity).
 * Джерело методики: Mirwald et al. (2002), Moore et al. (2015).
 * Потребує перевірки лікарем клубу для індивідуального супроводу гравця.
 */
export const PORTAL_GROWTH_PHASE_META: Record<
  PortalGrowthPhaseKey,
  {
    stepIndex: 0 | 1 | 2;
    shortLabel: string;
    title: string;
    parentAdvice: string;
    playerAdvice: string;
  }
> = {
  pre_phv: {
    stepIndex: 0,
    shortLabel: "Pre-PHV",
    title: "До стрибка росту",
    parentAdvice:
      "Організм розвивається рівномірно. Основний фокус зараз — координація, гнучкість, техніка рухів та ігрове задоволення без перевантаження.",
    playerAdvice:
      "Ти зараз на етапі рівномірного розвитку. Найкраще працювати над спритністю, технікою з м'ячем та отримувати задоволення від гри.",
  },
  phv: {
    stepIndex: 1,
    shortLabel: "PHV (пік)",
    title: "Активний стрибок росту",
    parentAdvice:
      "Кістки ростуть швидше, ніж м'язи та сухожилля. У клубі адаптують стрибкові навантаження; вдома особливо важливі сон 9+ год, білок і кальцій.",
    playerAdvice:
      "Зараз твоє тіло активно росте! Обов'язково роби якісну розминку, висипайся і чесно відмічай в анкеті, якщо з'являється дискомфорт у колінах або п'ятах.",
  },
  post_phv: {
    stepIndex: 2,
    shortLabel: "Post-PHV",
    title: "Після піку росту",
    parentAdvice:
      "Стрибок росту позаду, скелет зміцнюється. Поступово додається силова та швидкісна робота під контролем штабу.",
    playerAdvice:
      "Скелет зміцнів після стрибка росту — чудовий час для розвитку сили, витривалості та швидкості під наглядом тренера.",
  },
};

export const GROWTH_DISCLAIMER_UA =
  "Дані антропометрії та фази росту (PHV) є орієнтовними — індивідуальну інтерпретацію надає лікар клубу.";
