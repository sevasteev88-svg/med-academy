import type {
  InjuryLocation,
  InjuryMechanism,
  InjuryOnset,
  InjuryOccurrence,
  InjurySeverity,
  InjurySide,
  InjuryType,
  MedicalCaseCategory,
} from "@/types/database";

export interface PrefillInjuryInitialValues {
  injuryType?: InjuryType;
  location?: InjuryLocation;
  side?: InjurySide;
  severity?: InjurySeverity;
  mechanism?: InjuryMechanism;
  vasScore?: number;
  dateOfInjury?: string;
  description?: string;
  onset?: InjuryOnset;
  occurrence?: InjuryOccurrence;
  osiicsCode?: string;
  isIllness?: boolean;
  caseCategory?: MedicalCaseCategory;
}

export interface MedicalAlertQuickAction {
  text: string;
  path: string;
}

export const PAIN_SYMPTOM_LABELS_PREFILL_UA: Record<string, string> = {
  sharp_movement: "⚡ Різкий при русі",
  shooting: "🎯 Прострілює / коле",
  aching: "🌊 Ниючий / тягне",
  stiffness: "🧱 Скутість / спазм",
  pulsing: "💥 Пульсуючий",
  impact_contusion: "🤕 Наслідок удару / стику",
  pain_at_rest: "🛏️ Біль у спокої",
};

export const ILLNESS_SYMPTOM_LABELS_PREFILL_UA: Record<string, string> = {
  sore_throat: "🗣️ Біль у горлі",
  runny_nose: "🤧 Нежить / закладеність",
  cough: "😮‍💨 Кашель",
  fever_chills: "🌡️ Озноб / жар",
  body_aches: "🦴 Ломота в тілі",
  headache: "🤕 Головний біль",
  nausea_gi: "🤢 Нудота / розлад",
  weakness: "🥱 Слабкість",
};

const ALLOWED_RETURN_PREFIXES = [
  "/team/readiness",
  "/coach-briefing",
  "/players",
  "/injuries",
  "/availability",
];

/**
 * Безпечно перевіряє `returnTo` шлях, дозволяючи лише відносні маршрути кабінету.
 */
export function sanitizeReturnToPath(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (trimmed.includes("\\") || /[\r\n]/.test(trimmed)) return null;

  const isAllowed = ALLOWED_RETURN_PREFIXES.some(
    (prefix) =>
      trimmed === prefix ||
      trimmed.startsWith(`${prefix}?`) ||
      trimmed.startsWith(`${prefix}/`) ||
      trimmed.startsWith(`${prefix}#`)
  );

  return isAllowed ? trimmed : null;
}

/**
 * Безпечно перевіряє `next` шлях після логіну, відхиляючи відкриті редіректи та /login, /register, /api/.
 */
export function sanitizeLoginNextPath(raw?: string | null): string {
  if (!raw || typeof raw !== "string") return "/";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return "/";
  if (trimmed.includes("\\") || /[\r\n]/.test(trimmed)) return "/";

  if (
    trimmed === "/login" ||
    trimmed.startsWith("/login?") ||
    trimmed.startsWith("/login/") ||
    trimmed === "/register" ||
    trimmed.startsWith("/register?") ||
    trimmed.startsWith("/register/") ||
    trimmed.startsWith("/api/")
  ) {
    return "/";
  }

  return trimmed;
}

/**
 * Перетворює локалізацію болю з ранкової анкети в параметри форми травми.
 */
export function mapPainLocationToInjuryDefaults(
  painLocations?: string[] | null
): {
  location: InjuryLocation;
  side: InjurySide;
  injuryType: InjuryType;
} {
  let location: InjuryLocation = "other";
  let side: InjurySide = "left";
  let injuryType: InjuryType = "muscular";

  const rawLoc = painLocations?.[0]?.toLowerCase() || "";
  if (rawLoc.includes("knee")) {
    location = "knee";
    injuryType = "ligament";
    if (rawLoc.includes("left")) side = "left";
    if (rawLoc.includes("right")) side = "right";
  } else if (
    rawLoc.includes("ankle") ||
    rawLoc.includes("achilles") ||
    rawLoc.includes("foot_ankle")
  ) {
    location = "ankle";
    injuryType = rawLoc.includes("achilles") ? "tendon" : "ligament";
  } else if (rawLoc.includes("foot")) {
    location = "foot";
    injuryType = "bone";
  } else if (
    rawLoc.includes("thigh") ||
    rawLoc.includes("hamstring") ||
    rawLoc.includes("quadriceps")
  ) {
    location = "thigh";
    injuryType = "muscular";
  } else if (rawLoc.includes("calf") || rawLoc.includes("shin")) {
    location = "calf";
    injuryType = "muscular";
  } else if (rawLoc.includes("groin") || rawLoc.includes("adductor")) {
    location = "groin";
    injuryType = "muscular";
  } else if (
    rawLoc.includes("spine") ||
    rawLoc.includes("back") ||
    rawLoc.includes("lumbar")
  ) {
    location = "spine";
    injuryType = "muscular";
  } else if (rawLoc.includes("shoulder")) {
    location = "shoulder";
    injuryType = "muscular";
  } else if (rawLoc.includes("head")) {
    location = "head";
    injuryType = "concussion";
  }

  return { location, side, injuryType };
}

export function buildInjuryInitialValuesFromWellness(params: {
  kind: "injury" | "illness";
  date: string;
  entry: {
    pain?: boolean;
    pain_vas?: number | null;
    pain_locations?: string[] | null;
    pain_symptoms?: string[] | null;
    pain_comment?: string | null;
    illness?: boolean;
    body_temperature?: number | string | null;
    illness_symptoms?: string[] | null;
    illness_comment?: string | null;
    comment?: string | null;
  };
}): PrefillInjuryInitialValues {
  const { kind, date, entry } = params;

  if (kind === "illness") {
    const tempStr = entry.body_temperature ? `${entry.body_temperature}°C` : "підвищена";
    const symptomsDesc =
      entry.illness_symptoms && entry.illness_symptoms.length > 0
        ? `Симптоми: ${entry.illness_symptoms
            .map((s) => ILLNESS_SYMPTOM_LABELS_PREFILL_UA[s] || s)
            .join(", ")}. `
        : "";
    const commentParts = [entry.illness_comment, entry.comment]
      .filter((v): v is string => Boolean(v && v.trim()))
      .map((v) => v.trim());
    const commentDesc = commentParts.length > 0 ? `Коментар: ${commentParts.join(" · ")}. ` : "";

    return {
      isIllness: true,
      caseCategory: "illness",
      injuryType: "other",
      location: "other",
      side: "bilateral",
      vasScore: 0,
      dateOfInjury: date,
      onset: "gradual",
      mechanism: "non_contact",
      osiicsCode: "INFC",
      description: `Захворювання / ГРВІ за ранковим звітом (${date}). Температура: ${tempStr}. ${symptomsDesc}${commentDesc}Призначено домашній / лікарняний режим.`.trim(),
    };
  }

  const mapped = mapPainLocationToInjuryDefaults(entry.pain_locations);
  const symptomsDesc =
    entry.pain_symptoms && entry.pain_symptoms.length > 0
      ? `Симптоми: ${entry.pain_symptoms
          .map((s) => PAIN_SYMPTOM_LABELS_PREFILL_UA[s] || s)
          .join(", ")}. `
      : "";
  const commentParts = [entry.pain_comment, entry.comment]
    .filter((v): v is string => Boolean(v && v.trim()))
    .map((v) => v.trim());
  const commentDesc = commentParts.length > 0 ? `Коментар: ${commentParts.join(" · ")}. ` : "";

  return {
    isIllness: false,
    caseCategory: "injury",
    injuryType: mapped.injuryType,
    location: mapped.location,
    side: mapped.side,
    vasScore: entry.pain_vas ?? 5,
    dateOfInjury: date,
    onset: "acute",
    description: `Зафіксовано з ранкового звіту Hooper (${date}). ${symptomsDesc}${commentDesc}`.trim(),
  };
}

export function buildInjuryInitialValuesFromParentMessage(params: {
  kind: "injury" | "illness";
  date: string;
  message: string;
}): PrefillInjuryInitialValues {
  const cleanMsg = (params.message || "").trim();
  const description = cleanMsg
    ? `Повідомлення батьків (${params.date}): ${cleanMsg}`
    : `Повідомлення батьків (${params.date})`;

  if (params.kind === "illness") {
    return {
      isIllness: true,
      caseCategory: "illness",
      injuryType: "other",
      location: "other",
      side: "bilateral",
      vasScore: 0,
      dateOfInjury: params.date,
      onset: "gradual",
      mechanism: "non_contact",
      osiicsCode: "INFC",
      description,
    };
  }

  return {
    isIllness: false,
    caseCategory: "injury",
    injuryType: "muscular",
    location: "other",
    side: "left",
    vasScore: 5,
    dateOfInjury: params.date,
    onset: "acute",
    description,
  };
}

/**
 * Формує безпечні (без медінформації в URL) короткі кнопки швидкої фіксації для Telegram-алертів.
 */
export function buildMedicalAlertQuickActions(params: {
  playerId: string;
  date: string;
  hasPain?: boolean;
  hasIllness?: boolean;
  parentMessageId?: string | null;
  parentMessageCategory?: string | null;
}): MedicalAlertQuickAction[] {
  const encodedPlayer = encodeURIComponent(params.playerId);
  const encodedDate = encodeURIComponent(params.date);

  if (params.parentMessageId) {
    const encodedMsg = encodeURIComponent(params.parentMessageId);
    if (params.parentMessageCategory === "home_injury") {
      return [
        {
          text: "🚑 Зафіксувати травму",
          path: `/injuries/new?playerId=${encodedPlayer}&date=${encodedDate}&fromParentMsg=${encodedMsg}&kind=injury`,
        },
      ];
    }
    if (params.parentMessageCategory === "illness") {
      return [
        {
          text: "🤒 Оформити лікарняний",
          path: `/injuries/new?playerId=${encodedPlayer}&date=${encodedDate}&fromParentMsg=${encodedMsg}&kind=illness`,
        },
      ];
    }
    return [];
  }

  const actions: MedicalAlertQuickAction[] = [];
  if (params.hasPain) {
    actions.push({
      text: "🚑 Зафіксувати травму",
      path: `/injuries/new?playerId=${encodedPlayer}&date=${encodedDate}&fromWellness=1&kind=injury`,
    });
  }
  if (params.hasIllness) {
    actions.push({
      text: "🤒 Оформити лікарняний",
      path: `/injuries/new?playerId=${encodedPlayer}&date=${encodedDate}&fromWellness=1&kind=illness`,
    });
  }
  return actions;
}
