/**
 * coach-restrictions.ts — Константи та чиста бізнес-логіка модуля «Перекладач» (лікар ↔ тренер).
 *
 * Відповідає за:
 * 1) Структуровані тренувальні обмеження від лікаря зі строком дії (до дати або до зняття).
 * 2) Розрахунок чесної динаміки болю (ВАШ) суворо за клінічними оглядами лікаря.
 * 3) Безпечне форматування структурованого діагнозу для тренера без медичної таємниці.
 */

import {
  isIllnessCase,
  formatMedicalCaseLocation,
  formatMedicalCaseType,
  formatSide,
} from "./dictionaries.ts";

/**
 * Довідник стандартних тренувальних обмежень для футбольної академії.
 * Джерело: клініко-методичний консенсус медичного штабу (UEFA / FIFA Return-to-Play).
 * Застосовується виключно як підказка для тренера; фінальне рішення приймає лікар разом із тренером.
 */
export const COACH_RESTRICTION_TAGS = {
  no_sprints: {
    id: "no_sprints",
    label: "Без спринтів",
    shortLabel: "Без спринтів",
    icon: "🚫",
  },
  no_kicking: {
    id: "no_kicking",
    label: "Без ударів по м'ячу",
    shortLabel: "Без ударів",
    icon: "⚽",
  },
  no_contact: {
    id: "no_contact",
    label: "Без контактних єдиноборств",
    shortLabel: "Без контакту",
    icon: "🛡️",
  },
  no_jumping: {
    id: "no_jumping",
    label: "Без стрибків та пліометрики",
    shortLabel: "Без стрибків",
    icon: "⬇️",
  },
  no_heading: {
    id: "no_heading",
    label: "Без гри головою",
    shortLabel: "Без голови",
    icon: "🧠",
  },
  individual_warmup: {
    id: "individual_warmup",
    label: "Індивідуальна розминка",
    shortLabel: "Інд. розминка",
    icon: "🔥",
  },
  non_contact_joker: {
    id: "non_contact_joker",
    label: "Нейтральний гравець (жовта маніжка)",
    shortLabel: "Жовта маніжка",
    icon: "🦺",
  },
  gym_only: {
    id: "gym_only",
    label: "Тільки зал / індивідуальна робота",
    shortLabel: "Тільки зал",
    icon: "🏋️",
  },
} as const;

export type CoachRestrictionTagId = keyof typeof COACH_RESTRICTION_TAGS;

export const COACH_RESTRICTION_TAG_LIST = Object.values(COACH_RESTRICTION_TAGS);

export const MAX_MINUTES_PRESETS = [15, 30, 45, 60, 75, 90] as const;

export type CoachRestrictionStatus = "green" | "yellow" | "red";

export interface PlayerCoachRestriction {
  id: string;
  club_id: string;
  player_id: string;
  injury_id?: string | null;
  status: CoachRestrictionStatus;
  restriction_tags: CoachRestrictionTagId[];
  max_minutes: number | null;
  coach_note: string | null;
  /** Приховано для тренера (null при санітизації). */
  clinical_reason?: string | null;
  valid_from: string; // YYYY-MM-DD
  /** NULL означає «до ручного зняття лікарем». */
  valid_until: string | null;
  is_active: boolean;
  set_by?: string | null;
  set_by_name?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface DoctorExamVasPoint {
  date: string;
  vas_score: number | null;
  created_at?: string | null;
}

export interface DoctorExamVasProgress {
  initialVas: number | null;
  currentVas: number | null;
  previousVas: number | null;
  /** currentVas - initialVas (від'ємне значення = біль зменшився). */
  delta: number | null;
  direction: "down" | "flat" | "up" | "single" | "none";
  lastExamDate: string | null;
  examsCount: number;
}

/**
 * Нормалізує масив тегів до валідних значень довідника.
 */
export function normalizeRestrictionTags(tags: unknown): CoachRestrictionTagId[] {
  if (!Array.isArray(tags)) return [];
  const validKeys = new Set<string>(Object.keys(COACH_RESTRICTION_TAGS));
  const seen = new Set<CoachRestrictionTagId>();
  for (const raw of tags) {
    if (typeof raw === "string" && validKeys.has(raw)) {
      seen.add(raw as CoachRestrictionTagId);
    }
  }
  return Array.from(seen);
}

/**
 * Перевіряє, чи активне обмеження на конкретну дату (YYYY-MM-DD).
 * valid_until = null означає безстроково до зняття лікарем.
 */
export function isRestrictionActiveOnDate(
  restriction: Pick<PlayerCoachRestriction, "is_active" | "valid_from" | "valid_until">,
  targetDate: string
): boolean {
  if (!restriction.is_active) return false;
  if (!restriction.valid_from || restriction.valid_from > targetDate) return false;
  if (restriction.valid_until && restriction.valid_until < targetDate) return false;
  return true;
}

/**
 * Повертає найсвіжіше активне обмеження гравця на вказану дату.
 */
export function pickActiveRestrictionForDate(
  restrictions: PlayerCoachRestriction[] | null | undefined,
  targetDate: string
): PlayerCoachRestriction | null {
  if (!restrictions || restrictions.length === 0) return null;

  const active = restrictions.filter((r) => isRestrictionActiveOnDate(r, targetDate));
  if (active.length === 0) return null;

  active.sort((a, b) => {
    const fromCmp = (b.valid_from || "").localeCompare(a.valid_from || "");
    if (fromCmp !== 0) return fromCmp;
    return (b.updated_at || b.created_at || "").localeCompare(
      a.updated_at || a.created_at || ""
    );
  });

  return active[0];
}

/**
 * Очищає обмеження для ролі тренера: прибирає конфіденційну clinical_reason.
 */
export function sanitizeRestrictionForCoach(
  restriction: PlayerCoachRestriction | null | undefined
): PlayerCoachRestriction | null {
  if (!restriction) return null;
  return {
    ...restriction,
    clinical_reason: null,
  };
}

/**
 * Повертає україномовні назви тегів обмежень.
 */
export function formatRestrictionTagsUa(
  tags: string[] | null | undefined,
  options?: { short?: boolean }
): string[] {
  if (!Array.isArray(tags) || tags.length === 0) return [];
  const useShort = Boolean(options?.short);
  const out: string[] = [];
  for (const id of tags) {
    const def = COACH_RESTRICTION_TAGS[id as CoachRestrictionTagId];
    if (!def) continue;
    out.push(useShort ? def.shortLabel : def.label);
  }
  return out;
}

export function formatShortRestrictionDate(dateStr?: string | null): string {
  if (!dateStr) return "до зняття";
  const parts = dateStr.split("-");
  if (parts.length !== 3) return dateStr;
  return `до ${parts[2]}.${parts[1]}`;
}

/**
 * Формує стислий рядок обмежень для тренера.
 */
export function formatRestrictionSummaryLine(
  restriction: PlayerCoachRestriction | null | undefined
): string {
  if (!restriction) return "";
  const parts: string[] = [];
  if (restriction.max_minutes !== null && restriction.max_minutes !== undefined) {
    parts.push(`Ліміт ${restriction.max_minutes} хв`);
  }
  const tagLabels = formatRestrictionTagsUa(restriction.restriction_tags, { short: true });
  if (tagLabels.length > 0) {
    parts.push(tagLabels.join(", "));
  }
  if (restriction.coach_note?.trim()) {
    parts.push(restriction.coach_note.trim());
  }
  parts.push(formatShortRestrictionDate(restriction.valid_until));
  return parts.join(" · ");
}

function isValidVas(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 10;
}

/**
 * Розраховує динаміку болю ВАШ (0–10) СУВОРО за оглядами лікаря та початковим ВАШ травми.
 * Суб'єктивні щоденні анкети гравця не враховуються.
 */
export function computeDoctorExamVasProgress(params: {
  initialVasScore?: number | null;
  currentInjuryVas?: number | null;
  exams?: DoctorExamVasPoint[];
}): DoctorExamVasProgress {
  const validExams = (params.exams || [])
    .filter((e) => e && e.date && isValidVas(e.vas_score))
    .slice()
    .sort((a, b) => {
      const dateCmp = a.date.localeCompare(b.date);
      if (dateCmp !== 0) return dateCmp;
      return (a.created_at || "").localeCompare(b.created_at || "");
    });

  const initialSeed = isValidVas(params.initialVasScore) ? params.initialVasScore : null;
  const fallbackCurrent = isValidVas(params.currentInjuryVas) ? params.currentInjuryVas : null;

  if (validExams.length > 0) {
    const firstExam = validExams[0];
    const latestExam = validExams[validExams.length - 1];
    const currentVas = latestExam.vas_score as number;
    const initialVas = initialSeed ?? (firstExam.vas_score as number);
    const previousVas =
      validExams.length >= 2
        ? (validExams[validExams.length - 2].vas_score as number)
        : initialSeed !== null
          ? initialSeed
          : null;

    const hasComparison = validExams.length >= 2 || initialSeed !== null;
    if (hasComparison) {
      const delta = currentVas - initialVas;
      const direction: DoctorExamVasProgress["direction"] =
        delta < 0 ? "down" : delta > 0 ? "up" : "flat";
      return {
        initialVas,
        currentVas,
        previousVas,
        delta,
        direction,
        lastExamDate: latestExam.date,
        examsCount: validExams.length,
      };
    }

    return {
      initialVas,
      currentVas,
      previousVas: null,
      delta: null,
      direction: "single",
      lastExamDate: latestExam.date,
      examsCount: validExams.length,
    };
  }

  const singleVal = initialSeed ?? fallbackCurrent;
  if (singleVal !== null) {
    return {
      initialVas: singleVal,
      currentVas: singleVal,
      previousVas: null,
      delta: null,
      direction: "single",
      lastExamDate: null,
      examsCount: 0,
    };
  }

  return {
    initialVas: null,
    currentVas: null,
    previousVas: null,
    delta: null,
    direction: "none",
    lastExamDate: null,
    examsCount: 0,
  };
}

/**
 * Форматує динаміку ВАШ для відображення тренеру та лікарю (наприклад, «ВАШ 7 → 3 ↓»).
 */
export function formatVasProgressLabel(
  progress: DoctorExamVasProgress | null | undefined
): string | null {
  if (!progress || progress.direction === "none" || progress.currentVas === null) {
    return null;
  }
  if (progress.direction === "down" && progress.initialVas !== null) {
    return `ВАШ ${progress.initialVas} → ${progress.currentVas} ↓`;
  }
  if (progress.direction === "up" && progress.initialVas !== null) {
    return `ВАШ ${progress.initialVas} → ${progress.currentVas} ↑`;
  }
  if (progress.direction === "flat" && progress.initialVas !== null) {
    return `ВАШ ${progress.initialVas} → ${progress.currentVas} →`;
  }
  return `ВАШ ${progress.currentVas}/10`;
}

/**
 * Форматує безпечний структурований діагноз для тренера без клінічних нотаток.
 */
export function formatCoachStructuredDiagnosis(params: {
  case_category?: string | null;
  injury_type?: string | null;
  location?: string | null;
  side?: string | null;
  osiics_code?: string | null;
}): string {
  if (isIllnessCase(params)) {
    return "Захворювання / ГРВІ";
  }
  const typeLabel = formatMedicalCaseType(params);
  const locLabel = formatMedicalCaseLocation(params);
  const sideText =
    params.side && params.side !== "bilateral" ? ` (${formatSide(params.side).toLowerCase()})` : "";
  return `${typeLabel} · ${locLabel}${sideText}`;
}
