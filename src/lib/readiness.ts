/**
 * Модуль розрахунку ранкового світлофора готовності гравця (8.4)
 */

import type { WellnessEntry, CoachWellnessEntry } from "../types/wellness.ts";
import type { WearableBaselineReport } from "../types/wearables.ts";
import {
  DEFAULT_READINESS_THRESHOLDS,
  DEFAULT_COACH_CATEGORY_VISIBILITY,
  READINESS_DISCLAIMER_TEXT,
  type ReadinessThresholds,
  type CoachCategoryVisibility,
  type ClubReadinessConfig,
} from "./readiness-constants.ts";
import {
  formatRestrictionSummaryLine,
  isRestrictionActiveOnDate,
  sanitizeRestrictionForCoach,
  type DoctorExamVasProgress,
  type PlayerCoachRestriction,
} from "./coach-restrictions.ts";

export type ReadinessColor = "green" | "yellow" | "red" | "gray";

export type ManualReadinessColor = "green" | "yellow" | "red";

export type ReadinessMedicalCaseKind = "injury" | "illness";

export interface ReadinessMedicalCase {
  id: string;
  kind: ReadinessMedicalCaseKind;
  status: "active" | "rehabilitation" | "closed";
  dateOfInjury: string;
  actualReturnDate: string | null;
  expectedReturnDate: string | null;
  location: string;
  side: string;
  injuryType: string;
  osiicsCode: string | null;
  structuredDiagnosis?: string | null;
  vasProgress?: DoctorExamVasProgress | null;
}

export interface ReadinessOverride {
  status: ManualReadinessColor;
  reason: string;
  overriddenByName?: string | null;
  overriddenById?: string | null;
  overriddenAt: string;
}

export type ReadinessGrayReason =
  | "no_consent" // Неповнолітній без згоди на обробку даних
  | "no_device" // Пристрій не активовано
  | "no_entry_today" // Сьогодні не заповнив анкету
  | "collecting_baseline" // Менше 14 відповідей за 28 днів
  | "pending_subscription"; // Очікує оплати підписки (B2B2C)

export type PhysicalFlagCategory = "біль" | "втома" | "сон" | "нездужання";

export interface ReadinessTrendPoint {
  date: string;
  compositeScore: number | null; // 3-15 (сон + втома + крепатура)
  status: ReadinessColor;
  label: string;
  isAcknowledged?: boolean;
  reviewedByRole?: "coach" | "doctor" | "admin" | null;
  reviewedAt?: string | null;
  details?: {
    pain: boolean;
    painVas: number | null;
    painLocations: string[] | null;
    painSymptoms?: string[] | null;
    painComment?: string | null;
    illness: boolean;
    temperature?: number | string | null;
    illnessSymptoms?: string[] | null;
    illnessComment?: string | null;
    stress: number | null;
    comment: string | null;
    sleepHours: number | null;
    sleepQuality: number;
    fatigue: number;
    soreness: number;
    doctorRecommendation?: {
      text: string;
      template?: string | null;
      doctor?: string | null;
      doctorPhone?: string | null;
      sentAt: string;
      sentToTelegram?: boolean;
      playerReply?: {
        text: string;
        receivedAt: string;
        source: "telegram" | "web";
        username?: string | null;
      } | null;
      replies?: Array<{
        text: string;
        receivedAt: string;
        source: "telegram" | "web";
        username?: string | null;
      }>;
    } | null;
  } | null;
}

export interface PlayerReadinessResult {
  playerId: string;
  playerName?: string;
  teamId?: string;
  teamName?: string;
  position?: string;
  date: string; // Сьогоднішня дата
  status: ReadinessColor;
  statusLabel: string; // "Оптимально", "Потребує уваги", "Поговорити з гравцем / повідомити лікаря", "Збір даних" тощо
  actionPrompt: string; // Коротка підказка до дії
  disclaimer: string; // Фіксований текст для тренера
  grayReason?: ReadinessGrayReason | null;
  hasEntryToday?: boolean;
  
  // Базові метрики норми (особиста норма гравця за 28 днів)
  baselineDaysCount: number; // Кількість днів із заповненими анкетами за останні 28 днів
  isBaselineReady: boolean; // >= 14 днів
  personalMean: number | null; // Середнє значення фізичного композиту
  personalStdDev: number | null; // Стандартне відхилення
  todayComposite: number | null; // Сьогоднішній фізичний композит
  zScore: number | null; // Z-score відхилення від особистої норми

  // Фізичні прапорці
  flagCategories: PhysicalFlagCategory[]; // Дозволені до показу категорії прапорців
  
  // 7-денний тренд для міні-графіка
  trendLast7Days: ReadinessTrendPoint[];

  // 8.5 Статистика заповнення та дисципліна (Compliance)
  compliance7Days: number; // 0 - 100% за останні 7 днів
  compliance28Days: number; // 0 - 100% за останні 28 днів
  currentStreakDays: number; // Серия заповнення поспіль

  // 8.5 Зворотний зв'язок (Відмітка перегляду штабом)
  isAcknowledged: boolean;
  reviewedByRole: "coach" | "doctor" | "admin" | null;
  reviewedAt: string | null;

  // 8.5 Детекція монотонних однакових відповідей (ВИДНО ТІЛЬКИ ЛІКАРЮ ТА АДМІНУ!)
  hasMonotony: boolean;
  monotonyDays: number;
  monotonyPrompt?: string | null;

  // Активні або нещодавно закриті травми / лікарняні гравця
  medicalCases?: ReadinessMedicalCase[];

  // Активні структуровані обмеження від лікаря зі строком дії
  activeRestriction?: PlayerCoachRestriction | null;

  // Ручна корекція світлофора лікарем (вихідний розрахунок збережено в originalStatus)
  manualOverride?: {
    status: ManualReadinessColor;
    originalStatus: ReadinessColor;
    originalStatusLabel: string;
    reason?: string | null; // Приховано від тренера в sanitizeReadinessForCoach
    overriddenByName?: string | null;
    overriddenAt: string;
  } | null;

  // ДЕТАЛІ ДЛЯ ЛІКАРЯ (Суворо null або undefined для тренера!)
  doctorDetails?: {
    pain: boolean;
    painVas: number | null;
    painLocations: string[] | null;
    painSymptoms?: string[] | null;
    painComment?: string | null;
    illness: boolean;
    temperature?: number | string | null;
    illnessSymptoms?: string[] | null;
    illnessComment?: string | null;
    stress: number | null;
    comment: string | null;
    sleepHours: number | null;
    sleepQuality: number;
    fatigue: number;
    soreness: number;
    doctorRecommendation?: {
      text: string;
      template?: string | null;
      doctor?: string | null;
      doctorPhone?: string | null;
      sentAt: string;
      sentToTelegram?: boolean;
      playerReply?: {
        text: string;
        receivedAt: string;
        source: "telegram" | "web";
        username?: string | null;
      } | null;
      replies?: Array<{
        text: string;
        receivedAt: string;
        source: "telegram" | "web";
        username?: string | null;
      }>;
    } | null;
    wearables?: {
      deviceType: string;
      hrvMetric: string;
      restingHrBpm: number | null;
      hrvMs: number | null;
      sleepDurationMin: number | null;
      deviceScore: number | null;
      deviceScoreName: string | null;
      restingHrZScore: number | null;
      hrvZScore: number | null;
      baselineStatus: string;
      disclaimer: string;
    } | null;
  } | null;
}

export interface CalculateReadinessOptions {
  todayDate: string; // YYYY-MM-DD
  hasConsent: boolean; // Наявність згоди
  hasActiveDevice: boolean; // Наявність активованого пристрою
  isSubscriptionLocked?: boolean; // Чи заблоковано за несплату підписки (B2B2C)
  entriesLast28Days: WellnessEntry[]; // Анкети за останні 28 днів включно із сьогоднішньою
  thresholds?: ReadinessThresholds;
  visibility?: CoachCategoryVisibility;
  forRole?: "coach" | "doctor" | "admin";
  playerInfo?: {
    id: string;
    name?: string;
    teamId?: string;
    teamName?: string;
    position?: string;
  };
  wearablesReport?: WearableBaselineReport | null;
  manualOverride?: ReadinessOverride | null;
  activeRestriction?: PlayerCoachRestriction | null;
  medicalCases?: ReadinessMedicalCase[];
}

/**
 * Розраховує фізичний композит: Сон + Втома + Крепатура (без стресу).
 * Діапазон: 3-15 (де 15 - ідеальний стан, 3 - сильне виснаження / біль / поганий сон).
 */
export function calculatePhysicalComposite(entry: {
  sleep_quality: number;
  fatigue: number;
  soreness: number;
}): number {
  return entry.sleep_quality + entry.fatigue + entry.soreness;
}

/**
 * Розраховує середнє арифметичне.
 */
export function calculateMean(values: number[]): number {
  if (values.length === 0) return 0;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return Number((sum / values.length).toFixed(2));
}

/**
 * Розраховує вибіркове стандартне відхилення (Sample Standard Deviation).
 */
export function calculateStdDev(values: number[], mean: number): number {
  if (values.length < 2) return 0;
  const variance =
    values.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) /
    (values.length - 1);
  return Number(Math.sqrt(variance).toFixed(2));
}

/**
 * Розраховує Z-score (на скільки стандартних відхилень сьогоднішнє значення відрізняється від норми).
 */
export function calculateZScore(
  value: number,
  mean: number,
  stdDev: number
): number {
  if (stdDev <= 0.0001) {
    if (value < mean) return -2.0; // Значне погіршення при нульовій варіації
    if (value > mean) return 1.0;
    return 0;
  }
  return Number(((value - mean) / stdDev).toFixed(2));
}

/**
 * Накладає ручне перевизначення статусу світлофора лікарем,
 * зберігаючи вихідний розрахунок за анкетою в `manualOverride.originalStatus`.
 */
export function applyReadinessOverride(
  result: PlayerReadinessResult,
  override?: ReadinessOverride | null,
  isDoctorRole: boolean = true
): PlayerReadinessResult {
  if (
    !override ||
    (override.status !== "green" && override.status !== "yellow" && override.status !== "red")
  ) {
    return result;
  }

  const labels: Record<ManualReadinessColor, { statusLabel: string; actionPrompt: string }> = {
    green: {
      statusLabel: "Оптимально",
      actionPrompt: "Допущено лікарем до планового навантаження",
    },
    yellow: {
      statusLabel: "Потребує уваги",
      actionPrompt: "Можливе коригування навантаження за рішенням лікаря",
    },
    red: {
      statusLabel: "Поговорити з гравцем / повідомити лікаря",
      actionPrompt: "Обмеження навантаження за рішенням лікаря",
    },
  };

  return {
    ...result,
    status: override.status,
    statusLabel: labels[override.status].statusLabel,
    actionPrompt: labels[override.status].actionPrompt,
    grayReason: null,
    manualOverride: {
      status: override.status,
      originalStatus: result.status,
      originalStatusLabel: result.statusLabel,
      reason: isDoctorRole ? override.reason : null,
      overriddenByName: override.overriddenByName ?? null,
      overriddenAt: override.overriddenAt,
    },
  };
}

/**
 * Оновлює стан підтвердження («Взято до уваги») для конкретної дати у результаті гравця:
 * - позначає відповідну точку в `trendLast7Days`;
 * - оновлює верхньорівневі поля `isAcknowledged` / `reviewedByRole` / `reviewedAt`
 *   лише тоді, коли `date === player.date`.
 */
export function applyAcknowledgeToPlayerResult(
  player: PlayerReadinessResult,
  date: string,
  reviewedByRole: "coach" | "doctor" | "admin",
  reviewedAt: string
): PlayerReadinessResult {
  const updatedTrend = Array.isArray(player.trendLast7Days)
    ? player.trendLast7Days.map((pt) =>
        pt.date === date
          ? {
              ...pt,
              isAcknowledged: true,
              reviewedByRole,
              reviewedAt,
            }
          : pt
      )
    : player.trendLast7Days;

  if (date === player.date) {
    return {
      ...player,
      isAcknowledged: true,
      reviewedByRole,
      reviewedAt,
      trendLast7Days: updatedTrend,
    };
  }

  return {
    ...player,
    trendLast7Days: updatedTrend,
  };
}

/**
 * Головна серверна функція розрахунку готовності гравця за алгоритмом 8.4
 */
export function evaluatePlayerReadiness(
  options: CalculateReadinessOptions
): PlayerReadinessResult {
  const isDoctorRole = options.forRole === "doctor" || options.forRole === "admin";
  const base = evaluateBasePlayerReadiness(options);
  const restriction =
    options.activeRestriction &&
    isRestrictionActiveOnDate(options.activeRestriction, options.todayDate)
      ? options.activeRestriction
      : null;

  let withRestriction: PlayerReadinessResult = {
    ...base,
    activeRestriction: restriction
      ? isDoctorRole
        ? restriction
        : sanitizeRestrictionForCoach(restriction)
      : null,
  };

  if (restriction && !options.manualOverride) {
    const summaryLine = formatRestrictionSummaryLine(restriction);
    const restrictionActionPrompt =
      summaryLine ||
      (restriction.status === "red"
        ? "Індивідуальна робота / реабілітація за рішенням лікаря"
        : restriction.status === "yellow"
          ? "Допуск із тренувальними обмеженнями від лікаря"
          : "Повний допуск за рішенням лікаря");

    const statusLabelMap: Record<"green" | "yellow" | "red", string> = {
      green: "Оптимально",
      yellow: "Потребує уваги",
      red: "Поговорити з гравцем / повідомити лікаря",
    };

    withRestriction = {
      ...withRestriction,
      status: restriction.status,
      statusLabel: statusLabelMap[restriction.status],
      actionPrompt: restrictionActionPrompt,
      grayReason: null,
    };
  }

  return applyReadinessOverride(withRestriction, options.manualOverride, isDoctorRole);
}

function evaluateBasePlayerReadiness(
  options: CalculateReadinessOptions
): PlayerReadinessResult {
  const {
    todayDate,
    hasConsent,
    hasActiveDevice,
    entriesLast28Days,
    thresholds = DEFAULT_READINESS_THRESHOLDS,
    visibility = DEFAULT_COACH_CATEGORY_VISIBILITY,
    forRole = "coach",
    playerInfo,
  } = options;

  const isDoctorRole = forRole === "doctor" || forRole === "admin";
  const hasEntryToday = entriesLast28Days.some((entry) => entry.date === todayDate);

  // Базовий каркас відповіді
  const baseResult: PlayerReadinessResult = {
    playerId: playerInfo?.id || "",
    playerName: playerInfo?.name,
    teamId: playerInfo?.teamId,
    teamName: playerInfo?.teamName,
    position: playerInfo?.position,
    date: todayDate,
    status: "gray",
    statusLabel: "Немає даних",
    actionPrompt: "Очікується інформація",
    disclaimer: READINESS_DISCLAIMER_TEXT,
    grayReason: null,
    hasEntryToday,
    baselineDaysCount: 0,
    isBaselineReady: false,
    personalMean: null,
    personalStdDev: null,
    todayComposite: null,
    zScore: null,
    flagCategories: [],
    trendLast7Days: [],
    compliance7Days: 0,
    compliance28Days: 0,
    currentStreakDays: 0,
    isAcknowledged: false,
    reviewedByRole: null,
    reviewedAt: null,
    hasMonotony: false,
    monotonyDays: 0,
    monotonyPrompt: null,
    medicalCases: options.medicalCases ?? [],
    doctorDetails: null,
  };

  // 1. ПЕРЕВІРКА ЗГОДИ ТА ПРИСТРОЮ
  if (!hasConsent) {
    return {
      ...baseResult,
      status: "gray",
      grayReason: "no_consent",
      statusLabel: "Немає згоди",
      actionPrompt: "Потрібна згода батьків на обробку даних",
    };
  }

  if (!hasActiveDevice) {
    return {
      ...baseResult,
      status: "gray",
      grayReason: "no_device",
      statusLabel: "Не активовано",
      actionPrompt: "Гравець ще не активував пристрій по QR-коду",
    };
  }

  if (options.isSubscriptionLocked) {
    return {
      ...baseResult,
      status: "gray",
      grayReason: "pending_subscription",
      statusLabel: "Очікує оплати",
      actionPrompt: "Підписка на паспорт здоров'я очікує оплати батьками",
    };
  }

  // 2. СОРТУВАННЯ ТА ПОШУК СЬОГОДНІШНЬОЇ АНКЕТИ
  const dateMap = new Map<string, WellnessEntry>();
  for (const entry of entriesLast28Days) {
    dateMap.set(entry.date, entry);
  }

  const todayEntry = dateMap.get(todayDate) || null;

  // Рахуємо кількість заповнених днів за останні 28 днів
  const totalDaysFilled = dateMap.size;
  baseResult.baselineDaysCount = totalDaysFilled;
  baseResult.isBaselineReady = totalDaysFilled >= thresholds.baselineRequiredDays;

  // Формуємо 7-денний тренд
  baseResult.trendLast7Days = generate7DayTrend(todayDate, dateMap, isDoctorRole);

  // 8.5 Розрахунок дисципліни заповнення (Compliance) та серій заповнення (Streaks)
  const { compliance7, compliance28 } = calculateComplianceRates(todayDate, dateMap);
  const streak = calculateStreakDays(todayDate, dateMap);
  baseResult.compliance7Days = compliance7;
  baseResult.compliance28Days = compliance28;
  baseResult.currentStreakDays = streak;

  // 8.5 Детекція монотонних однакових відповідей N днів поспіль
  const monotonyThreshold = thresholds.monotonyThresholdDays || 7;
  const monotony = detectMonotonousAnswers(entriesLast28Days, monotonyThreshold);
  baseResult.hasMonotony = monotony.isMonotonous;
  baseResult.monotonyDays = monotony.consecutiveDays;
  baseResult.monotonyPrompt = monotony.messageForPlayer;

  // 8.5 Перевірка статусу перегляду (acknowledgement)
  if (todayEntry) {
    baseResult.isAcknowledged = Boolean(todayEntry.acknowledged || todayEntry.reviewed_at);
    baseResult.reviewedByRole = todayEntry.reviewed_by_role || null;
    baseResult.reviewedAt = todayEntry.reviewed_at || null;
  }

  // Якщо сьогодні анкету ще не заповнено
  if (!todayEntry) {
    return {
      ...baseResult,
      status: "gray",
      grayReason: "no_entry_today",
      statusLabel: "Не заповнив",
      actionPrompt: "Очікується ранкове заповнення анкети",
    };
  }

  // Сьогоднішній композит
  const todayComposite = calculatePhysicalComposite(todayEntry);
  baseResult.todayComposite = todayComposite;

  // Заповнюємо деталі анкети (сон, втома, крепатура, біль, ГРВІ, коментарі)
  if (todayEntry) {
    baseResult.doctorDetails = {
      pain: todayEntry.pain,
      painVas: todayEntry.pain_vas,
      painLocations: todayEntry.pain_locations,
      painSymptoms: todayEntry.pain_symptoms || (todayEntry as any).painSymptoms || [],
      painComment: todayEntry.pain_comment || (todayEntry as any).painComment || null,
      illness: todayEntry.illness,
      temperature: todayEntry.body_temperature || (todayEntry as any).temperature || null,
      illnessSymptoms: todayEntry.illness_symptoms || (todayEntry as any).illnessSymptoms || [],
      illnessComment: todayEntry.illness_comment || (todayEntry as any).illnessComment || null,
      stress: isDoctorRole ? todayEntry.stress : null,
      comment: todayEntry.comment,
      sleepHours: todayEntry.sleep_hours,
      sleepQuality: todayEntry.sleep_quality,
      fatigue: todayEntry.fatigue,
      soreness: todayEntry.soreness,
      doctorRecommendation: todayEntry.doctor_recommendation || (todayEntry as any).doctorRecommendation || null,
      wearables: isDoctorRole && options.wearablesReport?.todayEntry
        ? {
            deviceType: options.wearablesReport.deviceType,
            hrvMetric: options.wearablesReport.hrvMetric,
            restingHrBpm: options.wearablesReport.todayEntry.resting_hr_bpm,
            hrvMs: options.wearablesReport.todayEntry.hrv_ms,
            sleepDurationMin: options.wearablesReport.todayEntry.sleep_duration_min,
            deviceScore: options.wearablesReport.todayEntry.device_score,
            deviceScoreName: options.wearablesReport.todayEntry.device_score_name,
            restingHrZScore: options.wearablesReport.todayRestingHrZScore,
            hrvZScore: options.wearablesReport.todayHrvZScore,
            baselineStatus: options.wearablesReport.status,
            disclaimer: options.wearablesReport.disclaimer,
          }
        : null,
    };
  }

  // 3. РЕЖИМ 1: «ЗБІР БАЗОВИХ ДАНИХ» (< 14 відповідей за останні 28 днів)
  if (totalDaysFilled < thresholds.baselineRequiredDays) {
    // Статус сірий, порівняння з нормою НЕ рахується
    return {
      ...baseResult,
      status: "gray",
      grayReason: "collecting_baseline",
      statusLabel: `Збір даних (${totalDaysFilled}/${thresholds.baselineRequiredDays})`,
      actionPrompt: `Триває збір базової норми (заповнено ${totalDaysFilled} з ${thresholds.baselineRequiredDays} днів)`,
    };
  }

  // 4. РЕЖИМ 2: ДОСТАТНЬО ДАНИХ (>= 14 відповідей)
  // Розрахунок особистої норми гравця за всіма записами за останні 28 днів (виключаючи сьогоднішній для чистоти або включно)
  const historicalComposites: number[] = [];
  dateMap.forEach((entry, date) => {
    // Для базової норми беремо всі наявні дні періоду
    historicalComposites.push(calculatePhysicalComposite(entry));
  });

  const mean = calculateMean(historicalComposites);
  const stdDev = calculateStdDev(historicalComposites, mean);
  const zScore = calculateZScore(todayComposite, mean, stdDev);

  baseResult.personalMean = mean;
  baseResult.personalStdDev = stdDev;
  baseResult.zScore = zScore;

  // 5. ПРАВИЛА ЧЕРВОНИХ ТА ЖОВТИХ ПРАПОРЦІВ
  const redReasons: string[] = [];
  const yellowReasons: string[] = [];
  const categories: Set<PhysicalFlagCategory> = new Set();

  // Правило 1: "Хворію" (illness === true) -> ЗАВЖДИ ЧЕРВОНИЙ
  if (todayEntry.illness) {
    redReasons.push("Гравець повідомив про хворобу / нездужання");
    if (visibility.showIllnessCategory) categories.add("нездужання");
  }

  // Правило 2: Біль із ВАШ
  if (todayEntry.pain) {
    const vas = todayEntry.pain_vas ?? 0;
    if (vas >= thresholds.painVasRedThreshold) {
      redReasons.push(`Високий рівень болю`);
      if (visibility.showPainCategory) categories.add("біль");
    } else if (vas >= thresholds.painVasYellowThreshold) {
      yellowReasons.push(`Помірний біль`);
      if (visibility.showPainCategory) categories.add("біль");
    }
  }

  // Правило 3: Різке погіршення відносно особистої норми (Z-score)
  if (zScore <= thresholds.zScoreRedThreshold) {
    redReasons.push("Різке падіння фізичного стану відносно особистої норми");
  } else if (zScore <= thresholds.zScoreYellowThreshold) {
    yellowReasons.push("Зниження фізичного стану нижче особистої норми");
  }

  // Правило 4: Окремі компоненти (сон, втома, крепатура)
  if (todayEntry.sleep_quality <= thresholds.singleScoreRedThreshold) {
    redReasons.push("Критично низька якість сну");
    if (visibility.showSleepCategory) categories.add("сон");
  } else if (todayEntry.sleep_quality <= thresholds.singleScoreYellowThreshold) {
    yellowReasons.push("Низька якість сну");
    if (visibility.showSleepCategory) categories.add("сон");
  }

  if (todayEntry.fatigue <= thresholds.singleScoreRedThreshold) {
    redReasons.push("Сильне виснаження");
    if (visibility.showFatigueCategory) categories.add("втома");
  } else if (todayEntry.fatigue <= thresholds.singleScoreYellowThreshold) {
    yellowReasons.push("Підвищена втома");
    if (visibility.showFatigueCategory) categories.add("втома");
  }

  if (todayEntry.soreness <= thresholds.singleScoreRedThreshold) {
    redReasons.push("Сильна крепатура або м'язовий біль");
    if (visibility.showPainCategory) categories.add("біль");
  } else if (todayEntry.soreness <= thresholds.singleScoreYellowThreshold) {
    yellowReasons.push("Відчутна крепатура");
    if (visibility.showPainCategory) categories.add("біль");
  }

  // Правило 5 (8.8): Wearable-дані як додатковий фізіологічний сигнал
  // Можуть вплинути на світлофор тільки як додатковий сигнал і ніколи не замінюють анкету
  if (options.wearablesReport && options.wearablesReport.status === "ready") {
    const hrvZ = options.wearablesReport.todayHrvZScore;
    const rhrZ = options.wearablesReport.todayRestingHrZScore;

    // Сильне падіння HRV (Z <= -2.0) або суттєвий стрибок пульсу спокою (Z >= 2.0)
    if (hrvZ !== null && hrvZ <= -2.0) {
      yellowReasons.push("Фізіологічний сигнал: значне падіння HRV нижче індивідуальної норми");
      if (visibility.showFatigueCategory) categories.add("втома");
    } else if (rhrZ !== null && rhrZ >= 2.0) {
      yellowReasons.push("Фізіологічний сигнал: підвищений пульс спокою вище індивідуальної норми");
      if (visibility.showFatigueCategory) categories.add("втома");
    }
  }

  baseResult.flagCategories = Array.from(categories);

  // 6. ВИЗНАЧЕННЯ ФІНАЛЬНОГО СТАТУСУ
  if (redReasons.length > 0) {
    baseResult.status = "red";
    baseResult.statusLabel = "Поговорити з гравцем / повідомити лікаря";
    baseResult.actionPrompt =
      "Рекомендується бесіда перед тренуванням та консультація лікаря";
    return baseResult;
  }

  if (yellowReasons.length > 0) {
    baseResult.status = "yellow";
    baseResult.statusLabel = "Потребує уваги";
    baseResult.actionPrompt =
      "Зверніть увагу під час розминки / можливе коригування навантаження";
    return baseResult;
  }

  // Якщо немає прапорців і показники стабільні
  baseResult.status = "green";
  baseResult.statusLabel = "Оптимально";
  baseResult.actionPrompt = "Готовий до планового навантаження";

  return baseResult;
}

/**
 * Допоміжна функція генерації 7-денного тренду для міні-графіка
 */
function generate7DayTrend(
  todayDate: string,
  dateMap: Map<string, WellnessEntry>,
  isDoctorRole: boolean = true
): ReadinessTrendPoint[] {
  const points: ReadinessTrendPoint[] = [];
  const baseDate = new Date(todayDate);

  for (let i = 6; i >= 0; i--) {
    const d = new Date(baseDate);
    d.setDate(d.getDate() - i);
    const dateStr = d.toISOString().split("T")[0];

    const entry = dateMap.get(dateStr);
    if (!entry) {
      points.push({
        date: dateStr,
        compositeScore: null,
        status: "gray",
        label: "Пропуск",
        isAcknowledged: false,
        details: null,
      });
      continue;
    }

    const comp = calculatePhysicalComposite(entry);
    let st: ReadinessColor = "green";
    if (entry.illness || (entry.pain && (entry.pain_vas ?? 0) >= 5) || comp <= 6) {
      st = "red";
    } else if ((entry.pain && (entry.pain_vas ?? 0) >= 3) || comp <= 9) {
      st = "yellow";
    }

    points.push({
      date: dateStr,
      compositeScore: comp,
      status: st,
      label: `${comp}/15`,
      isAcknowledged: Boolean(entry.acknowledged || entry.reviewed_at),
      reviewedByRole: entry.reviewed_by_role || null,
      reviewedAt: entry.reviewed_at || null,
      details: {
        pain: entry.pain,
        painVas: entry.pain_vas,
        painLocations: entry.pain_locations,
        painSymptoms: entry.pain_symptoms || (entry as any).painSymptoms || [],
        painComment: entry.pain_comment || (entry as any).painComment || null,
        illness: entry.illness,
        temperature: entry.body_temperature || (entry as any).temperature || null,
        illnessSymptoms: entry.illness_symptoms || (entry as any).illnessSymptoms || [],
        illnessComment: entry.illness_comment || (entry as any).illnessComment || null,
        stress: isDoctorRole ? entry.stress : null,
        comment: entry.comment,
        sleepHours: entry.sleep_hours,
        sleepQuality: entry.sleep_quality,
        fatigue: entry.fatigue,
        soreness: entry.soreness,
        doctorRecommendation: entry.doctor_recommendation || (entry as any).doctorRecommendation || null,
      },
    });
  }

  return points;
}

/**
 * Розраховує відсоток заповнення за 7 та 28 днів
 */
export function calculateComplianceRates(
  todayDate: string,
  dateMap: Map<string, WellnessEntry>
): { compliance7: number; compliance28: number } {
  const baseDate = new Date(todayDate);

  let count7 = 0;
  for (let i = 0; i < 7; i++) {
    const d = new Date(baseDate);
    d.setDate(d.getDate() - i);
    const dateStr = d.toISOString().split("T")[0];
    if (dateMap.has(dateStr)) {
      count7++;
    }
  }

  let count28 = 0;
  for (let i = 0; i < 28; i++) {
    const d = new Date(baseDate);
    d.setDate(d.getDate() - i);
    const dateStr = d.toISOString().split("T")[0];
    if (dateMap.has(dateStr)) {
      count28++;
    }
  }

  return {
    compliance7: Math.round((count7 / 7) * 100),
    compliance28: Math.round((count28 / 28) * 100),
  };
}

/**
 * Розраховує серію заповнених днів поспіль (Streaks).
 * Нагороджує виключно за факт заповнення, не за бали!
 */
export function calculateStreakDays(
  todayDate: string,
  dateMap: Map<string, WellnessEntry>
): number {
  const baseDate = new Date(todayDate);
  let streak = 0;

  // Якщо сьогодні вже заповнено, починаємо відсьогодні
  // Якщо сьогодні ще ні, перевіряємо від учора, щоб серія не обривалася завчасно
  const hasToday = dateMap.has(todayDate);
  const startOffset = hasToday ? 0 : 1;

  for (let i = startOffset; i < 120; i++) {
    const d = new Date(baseDate);
    d.setDate(d.getDate() - i);
    const dateStr = d.toISOString().split("T")[0];
    if (dateMap.has(dateStr)) {
      streak++;
    } else {
      break;
    }
  }

  return streak;
}

/**
 * Детекція однакових відповідей N днів поспіль (за замовчуванням 7).
 * При збігу повертає прапорець для лікаря та м'яку підказку для гравця.
 * Не карає та не блокує.
 */
export function detectMonotonousAnswers(
  entries: WellnessEntry[],
  thresholdDays: number = 7
): {
  isMonotonous: boolean;
  consecutiveDays: number;
  messageForPlayer?: string | null;
} {
  if (entries.length < thresholdDays) {
    return { isMonotonous: false, consecutiveDays: 0, messageForPlayer: null };
  }

  // Сортуємо хронологічно від найстаріших до найновіших
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));

  // Беремо останній запис як еталон
  const latest = sorted[sorted.length - 1];
  let consecutiveSame = 0;

  for (let i = sorted.length - 1; i >= 0; i--) {
    const cur = sorted[i];
    const isSame =
      cur.sleep_quality === latest.sleep_quality &&
      cur.fatigue === latest.fatigue &&
      cur.soreness === latest.soreness &&
      cur.stress === latest.stress &&
      cur.pain === latest.pain &&
      cur.illness === latest.illness;

    if (isSame) {
      consecutiveSame++;
    } else {
      break;
    }
  }

  if (consecutiveSame >= thresholdDays) {
    return {
      isMonotonous: true,
      consecutiveDays: consecutiveSame,
      messageForPlayer: "Все гаразд? Можна додати нотатку або обговорити з лікарем",
    };
  }

  return {
    isMonotonous: false,
    consecutiveDays: consecutiveSame,
    messageForPlayer: null,
  };
}

/**
 * Фільтрація для тренера: приховує психологічний стрес (stress), біометрію годинників (wearables),
 * приватні текстові коментарі гравця до лікаря та рекомендації лікаря.
 * Спортивні показники (сон, втома, крепатура), факт болю/ВАШ та статус здоров'я залишаються доступними.
 * ВИМОГА 8.5: Тренер бачить відсоток заповнення, але НЕ бачить мітку монотонності (видно тільки doctor/admin)!
 */
export function sanitizeReadinessForCoach(
  result: PlayerReadinessResult
): PlayerReadinessResult {
  const coachDetails = result.doctorDetails
    ? {
        ...result.doctorDetails,
        stress: null, // Приховано від тренера (тільки лікар)
        wearables: null, // Біометрія з носимих пристроїв тільки для медштабу
        comment: null, // Приватні текстові коментарі приховані від тренера
        painComment: null,
        illnessComment: null,
        doctorRecommendation: null,
      }
    : null;

  return {
    ...result,
    hasMonotony: false,
    monotonyDays: 0,
    monotonyPrompt: null,
    medicalCases: result.medicalCases ?? [],
    activeRestriction: sanitizeRestrictionForCoach(result.activeRestriction),
    manualOverride: result.manualOverride
      ? {
          ...result.manualOverride,
          reason: null, // Медична причина прихована від тренера
        }
      : null,
    doctorDetails: coachDetails,
    trendLast7Days: result.trendLast7Days.map((pt) => ({
      date: pt.date,
      compositeScore: pt.compositeScore,
      status: pt.status,
      label: pt.label,
      isAcknowledged: pt.isAcknowledged,
      reviewedByRole: pt.reviewedByRole,
      reviewedAt: pt.reviewedAt,
      details: pt.details
        ? {
            ...pt.details,
            stress: null, // Приховано від тренера (тільки лікар)
            comment: null,
            painComment: null,
            illnessComment: null,
            doctorRecommendation: null,
          }
        : null,
    })),
  };
}

/**
 * Класифікує випадок із таблиці injuries як захворювання/ГРВІ ("illness") або травму ("injury").
 */
export function classifyMedicalCaseKind(row: {
  osiics_code?: string | null;
  injury_type?: string | null;
  location?: string | null;
}): ReadinessMedicalCaseKind {
  const code = (row.osiics_code || "").trim().toUpperCase();
  if (code === "INFC") {
    return "illness";
  }
  if (row.injury_type === "other" && row.location === "other") {
    return "illness";
  }
  return "injury";
}

/**
 * Пошук травми або захворювання, яке покриває вибраний день у світлофорі/модалці.
 * Для поточного дня (isCurrentDay = true) закриті випадки ніколи не повертаються,
 * щоб після закриття лікарняного/травми можна було одразу зафіксувати новий.
 * Для архівних днів закриті випадки враховуються за інтервалом [dateOfInjury, actualReturnDate].
 */
export function findCoveringMedicalCase(
  cases: ReadinessMedicalCase[] | undefined,
  kind: ReadinessMedicalCaseKind,
  targetDate: string,
  isCurrentDay: boolean = false
): ReadinessMedicalCase | null {
  if (!cases || cases.length === 0) return null;

  const sameKind = cases.filter((c) => c.kind === kind);
  if (sameKind.length === 0) return null;

  const openMatches = sameKind
    .filter(
      (c) =>
        (c.status === "active" || c.status === "rehabilitation") &&
        (isCurrentDay || c.dateOfInjury <= targetDate)
    )
    .sort((a, b) => b.dateOfInjury.localeCompare(a.dateOfInjury));

  if (openMatches.length > 0) {
    return openMatches[0];
  }

  if (isCurrentDay) {
    return null;
  }

  const closedMatches = sameKind
    .filter(
      (c) =>
        c.status === "closed" &&
        c.dateOfInjury <= targetDate &&
        Boolean(c.actualReturnDate) &&
        targetDate <= (c.actualReturnDate as string)
    )
    .sort((a, b) => b.dateOfInjury.localeCompare(a.dateOfInjury));

  return closedMatches.length > 0 ? closedMatches[0] : null;
}

function mapPainTokenToInjuryLocations(rawLower: string): string[] {
  if (rawLower.includes("knee")) return ["knee"];
  if (rawLower.includes("foot_ankle")) return ["foot", "ankle"];
  if (rawLower.includes("achilles")) return ["ankle", "calf"];
  if (rawLower.includes("ankle")) return ["ankle"];
  if (rawLower.includes("foot")) return ["foot"];
  if (
    rawLower.includes("thigh") ||
    rawLower.includes("hamstring") ||
    rawLower.includes("quadriceps")
  ) {
    return ["thigh"];
  }
  if (rawLower.includes("calf") || rawLower.includes("shin")) return ["calf"];
  if (rawLower.includes("groin") || rawLower.includes("adductor")) return ["groin"];
  if (rawLower.includes("neck_shoulder")) return ["shoulder", "spine"];
  if (
    rawLower.includes("back") ||
    rawLower.includes("lumbar") ||
    rawLower.includes("spine") ||
    rawLower.includes("neck")
  ) {
    return ["spine"];
  }
  if (rawLower.includes("shoulder")) return ["shoulder"];
  if (rawLower.includes("elbow")) return ["elbow"];
  if (rawLower.includes("wrist")) return ["wrist"];
  if (rawLower.includes("head")) return ["head"];
  return [];
}

/**
 * Перевіряє, чи вказав гравець в анкеті біль у іншій анатомічній зоні або з іншого боку,
 * ніж поточна відкрита травма (щоб лікар не пропустив друге ушкодження під час реабілітації).
 */
export function hasPainLocationMismatch(
  painLocations: string[] | null | undefined,
  activeCase: ReadinessMedicalCase | null | undefined
): boolean {
  if (
    !painLocations ||
    painLocations.length === 0 ||
    !activeCase ||
    activeCase.kind !== "injury" ||
    !activeCase.location ||
    activeCase.location === "other"
  ) {
    return false;
  }

  for (const raw of painLocations) {
    const rawLower = (raw || "").toLowerCase();
    const mapped = mapPainTokenToInjuryLocations(rawLower);
    if (mapped.length === 0) {
      continue;
    }

    if (!mapped.includes(activeCase.location)) {
      return true;
    }

    if (rawLower.includes("left") && activeCase.side === "right") {
      return true;
    }
    if (rawLower.includes("right") && activeCase.side === "left") {
      return true;
    }
  }

  return false;
}
