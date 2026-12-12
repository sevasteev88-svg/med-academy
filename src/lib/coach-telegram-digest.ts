import { formatPainLocation } from "./dictionaries.ts";
import {
  DEFAULT_READINESS_THRESHOLDS,
  type ReadinessThresholds,
} from "./readiness-constants.ts";

export const PAIN_SYMPTOM_LABELS_UA: Record<string, string> = {
  sharp_movement: "різкий при русі",
  shooting: "прострілює / коле",
  aching: "ниючий / тягне",
  stiffness: "скутість / спазм",
  pulsing: "пульсуючий",
  impact_contusion: "наслідок удару / стику",
  pain_at_rest: "біль у спокої",
};

export const ILLNESS_SYMPTOM_LABELS_UA: Record<string, string> = {
  sore_throat: "біль у горлі",
  runny_nose: "нежить / закладеність",
  cough: "кашель",
  fever_chills: "озноб / жар",
  body_aches: "ломота в тілі",
  headache: "головний біль",
  nausea_gi: "нудота / розлад",
  weakness: "слабкість",
};

export interface DigestWellnessRecord {
  player_id: string;
  date?: string;
  sleep_quality?: number | null;
  fatigue?: number | null;
  soreness?: number | null;
  stress?: number | null;
  sleep_hours?: number | null;
  pain?: boolean | null;
  pain_vas?: number | null;
  pain_locations?: string[] | null;
  pain_symptoms?: string[] | null;
  pain_comment?: string | null;
  illness?: boolean | null;
  body_temperature?: number | string | null;
  illness_symptoms?: string[] | null;
  illness_comment?: string | null;
  comment?: string | null;
  source?: string | null;
  filled_by?: string | null;
  has_injury_alert?: boolean | null;
}

export interface DigestPlayerInfo {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
}

export interface DigestGroupItem {
  name: string;
  note: string;
}

export function escapeTelegramDigestHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function pickNonEmptyArray(a?: string[] | null, b?: string[] | null): string[] {
  if (Array.isArray(a) && a.length > 0) return a;
  if (Array.isArray(b) && b.length > 0) return b;
  return [];
}

/**
 * Об'єднує запис з wellness_entries та збагачені поля з wellness_surveys / clubs.settings.wellness_entries_store.
 */
export function mergeCoachDigestWellnessEntry(
  base: Partial<DigestWellnessRecord> | undefined,
  incoming: Partial<DigestWellnessRecord>
): DigestWellnessRecord {
  if (!base) {
    return {
      player_id: incoming.player_id || "",
      ...incoming,
    };
  }
  return {
    ...base,
    ...incoming,
    player_id: base.player_id || incoming.player_id || "",
    sleep_quality: base.sleep_quality ?? incoming.sleep_quality ?? null,
    fatigue: base.fatigue ?? incoming.fatigue ?? null,
    soreness: base.soreness ?? incoming.soreness ?? null,
    sleep_hours: base.sleep_hours ?? incoming.sleep_hours ?? null,
    pain: Boolean(base.pain || incoming.pain),
    pain_vas: base.pain_vas ?? incoming.pain_vas ?? null,
    pain_locations: pickNonEmptyArray(base.pain_locations, incoming.pain_locations),
    pain_symptoms: pickNonEmptyArray(base.pain_symptoms, incoming.pain_symptoms),
    pain_comment: base.pain_comment || incoming.pain_comment || null,
    illness: Boolean(base.illness || incoming.illness),
    body_temperature: base.body_temperature ?? incoming.body_temperature ?? null,
    illness_symptoms: pickNonEmptyArray(base.illness_symptoms, incoming.illness_symptoms),
    illness_comment: base.illness_comment || incoming.illness_comment || null,
    comment: base.comment || incoming.comment || null,
    source: base.source || incoming.source || null,
    filled_by: base.filled_by || incoming.filled_by || null,
    has_injury_alert: Boolean(base.has_injury_alert || incoming.has_injury_alert),
  };
}

/**
 * Форматує опис болю для тренера: ВАШ (або факт болю), локалізація, характер болю та уточнення.
 * Приватний загальний коментар гравця (comment) не розкривається тренеру, окрім запису з parent_portal.
 */
export function formatPainDetailSummary(
  w: Partial<DigestWellnessRecord>,
  severity: "red" | "yellow"
): string {
  const rawVas = w.pain_vas != null ? Number(w.pain_vas) : null;
  const painVas = rawVas !== null && Number.isFinite(rawVas) ? rawVas : null;

  let head = "біль";
  if (painVas !== null && painVas > 0) {
    head = severity === "red" ? `біль ВАШ ${painVas}/10` : `біль ${painVas}/10`;
  }

  const locations = Array.from(
    new Set(
      (w.pain_locations || [])
        .map((loc) => formatPainLocation(loc))
        .filter((label) => label && label !== "—")
    )
  );
  if (locations.length > 0) {
    head += `: ${locations.join(", ")}`;
  }

  const symptoms = Array.from(
    new Set(
      (w.pain_symptoms || [])
        .map((s) => PAIN_SYMPTOM_LABELS_UA[s] || s)
        .filter(Boolean)
    )
  );

  const isParentEntry = w.source === "parent_portal" || w.filled_by === "parent";
  const painNote =
    (typeof w.pain_comment === "string" && w.pain_comment.trim()) ||
    (isParentEntry && typeof w.comment === "string" && w.comment.trim()) ||
    "";

  const detailsParts: string[] = [];
  if (symptoms.length > 0) {
    detailsParts.push(symptoms.join(", "));
  }
  if (painNote) {
    detailsParts.push(`«${painNote}»`);
  }

  if (detailsParts.length > 0) {
    head += ` (${detailsParts.join("; ")})`;
  }

  return head;
}

/**
 * Форматує опис нездужання (температура та симптоми ГРВІ).
 */
export function formatIllnessDetailSummary(w: Partial<DigestWellnessRecord>): string {
  const detailsParts: string[] = [];
  if (w.body_temperature !== null && w.body_temperature !== undefined && String(w.body_temperature).trim() !== "") {
    detailsParts.push(`t° ${String(w.body_temperature).trim()}°C`);
  }

  const symptoms = Array.from(
    new Set(
      (w.illness_symptoms || [])
        .map((s) => ILLNESS_SYMPTOM_LABELS_UA[s] || s)
        .filter(Boolean)
    )
  );
  if (symptoms.length > 0) {
    detailsParts.push(symptoms.join(", "));
  }

  return detailsParts.length > 0
    ? `нездужання (${detailsParts.join("; ")})`
    : "нездужання";
}

export function buildCoachMorningDigest(params: {
  teamName: string;
  dateStr: string;
  players: DigestPlayerInfo[];
  wellnessMap: Map<string, DigestWellnessRecord>;
  clubSettings?: Record<string, any> | null;
}): {
  htmlMessage: string;
  redGroup: DigestGroupItem[];
  yellowGroup: DigestGroupItem[];
  greenGroup: string[];
  pendingGroup: string[];
} {
  const thresholds: ReadinessThresholds = {
    ...DEFAULT_READINESS_THRESHOLDS,
    ...(params.clubSettings?.readiness_config?.thresholds || {}),
  };
  const overridesMap = (params.clubSettings?.readiness_overrides || {}) as Record<
    string,
    { status?: string; reason?: string }
  >;

  const redPainThreshold = Number(thresholds.painVasRedThreshold ?? 5);
  const singleRed = Number(thresholds.singleScoreRedThreshold ?? 1);
  const singleYellow = Number(thresholds.singleScoreYellowThreshold ?? 2);

  const redGroup: DigestGroupItem[] = [];
  const yellowGroup: DigestGroupItem[] = [];
  const greenGroup: string[] = [];
  const pendingGroup: string[] = [];

  for (const p of params.players) {
    const pName = `${p.last_name || ""} ${p.first_name ? p.first_name[0] + "." : ""}`.trim();
    const w = params.wellnessMap.get(p.id);
    const override = overridesMap[`${p.id}_${params.dateStr}`];
    const overrideStatus =
      override?.status === "red" || override?.status === "yellow" || override?.status === "green"
        ? override.status
        : null;

    if (!w && !overrideStatus) {
      pendingGroup.push(pName);
      continue;
    }

    const painVas = Number(w?.pain_vas ?? 0);
    const hasPain = Boolean(w?.pain) || painVas > 0;
    const isIll = Boolean(w?.illness);
    const sleepHours = w?.sleep_hours != null ? Number(w.sleep_hours) : null;
    const fatigue = w?.fatigue != null ? Number(w.fatigue) : null;
    const soreness = w?.soreness != null ? Number(w.soreness) : null;
    const sleepQuality = w?.sleep_quality != null ? Number(w.sleep_quality) : null;

    if (overrideStatus) {
      if (overrideStatus === "red") {
        const reasons: string[] = ["рішення лікаря"];
        if (hasPain && w) {
          reasons.push(formatPainDetailSummary(w, painVas >= redPainThreshold ? "red" : "yellow"));
        }
        if (isIll && w) {
          reasons.push(formatIllnessDetailSummary(w));
        }
        redGroup.push({ name: pName, note: reasons.join("; ") });
      } else if (overrideStatus === "yellow") {
        const notes: string[] = ["рішення лікаря"];
        if (hasPain && w) {
          notes.push(formatPainDetailSummary(w, "yellow"));
        }
        yellowGroup.push({ name: pName, note: notes.join("; ") });
      } else {
        greenGroup.push(pName);
      }
      continue;
    }

    if (!w) {
      pendingGroup.push(pName);
      continue;
    }

    const isRedPain = hasPain && painVas >= redPainThreshold;
    const isLowSleepHours = sleepHours !== null && sleepHours <= 5;
    const isCriticalScore =
      (fatigue !== null && fatigue <= singleRed) ||
      (soreness !== null && soreness <= singleRed) ||
      (sleepQuality !== null && sleepQuality <= singleRed);

    if (isRedPain || isIll || isLowSleepHours || Boolean(w.has_injury_alert) || isCriticalScore) {
      const reasons: string[] = [];
      if (isRedPain) reasons.push(formatPainDetailSummary(w, "red"));
      if (isIll) reasons.push(formatIllnessDetailSummary(w));
      if (isLowSleepHours) reasons.push(`сон ${sleepHours} год`);
      if (fatigue !== null && fatigue <= singleRed) reasons.push("критична втома");
      if (soreness !== null && soreness <= singleRed) reasons.push("сильна крепатура");
      if (sleepQuality !== null && sleepQuality <= singleRed) reasons.push("дуже поганий сон");
      redGroup.push({
        name: pName,
        note: reasons.length > 0 ? reasons.join("; ") : "потребує уваги лікаря",
      });
    } else if (
      hasPain ||
      (fatigue !== null && fatigue <= singleYellow) ||
      (soreness !== null && soreness <= singleYellow) ||
      (sleepQuality !== null && sleepQuality <= singleYellow)
    ) {
      const notes: string[] = [];
      if (hasPain) notes.push(formatPainDetailSummary(w, "yellow"));
      if (fatigue !== null && fatigue <= singleYellow) notes.push("підвищена втома");
      if (soreness !== null && soreness <= singleYellow) notes.push("крепатура");
      if (sleepQuality !== null && sleepQuality <= singleYellow) notes.push("низька якість сну");
      yellowGroup.push({
        name: pName,
        note: notes.length > 0 ? notes.join("; ") : "легкий дискомфорт",
      });
    } else {
      greenGroup.push(pName);
    }
  }

  let message = `📋 <b>Ранковий стан команди: ${escapeTelegramDigestHtml(params.teamName)}</b>\n`;
  message += `📅 Дата: <b>${escapeTelegramDigestHtml(params.dateStr)}</b>\n\n`;

  if (redGroup.length > 0) {
    message += `🔴 <b>ОБМЕЖЕННЯ / РИЗИК ТРАВМИ (${redGroup.length}):</b>\n`;
    redGroup.forEach((item) => {
      message += `• <b>${escapeTelegramDigestHtml(item.name)}</b> — ${escapeTelegramDigestHtml(item.note)}\n`;
    });
    message += `<i>Рекомендація: консультація лікаря або індивідуальна робота.</i>\n\n`;
  } else {
    message += `🔴 <b>Обмеження / біль:</b> немає 🎉\n\n`;
  }

  if (yellowGroup.length > 0) {
    message += `🟡 <b>Потребує уваги (${yellowGroup.length}):</b>\n`;
    yellowGroup.forEach((item) => {
      message += `• <b>${escapeTelegramDigestHtml(item.name)}</b> — ${escapeTelegramDigestHtml(item.note)}\n`;
    });
    message += `\n`;
  }

  message += `🟢 <b>Готові до повного навантаження:</b> ${greenGroup.length} із ${params.players.length}\n`;

  if (pendingGroup.length > 0) {
    message += `⚪ <b>Ще не заповнили анкету (${pendingGroup.length}):</b>\n`;
    const preview = pendingGroup.slice(0, 8).map(escapeTelegramDigestHtml).join(", ");
    const suffix = pendingGroup.length > 8 ? ` та ще ${pendingGroup.length - 8}` : "";
    message += `<i>${preview}${suffix}</i>\n`;
  }

  return {
    htmlMessage: message,
    redGroup,
    yellowGroup,
    greenGroup,
    pendingGroup,
  };
}
