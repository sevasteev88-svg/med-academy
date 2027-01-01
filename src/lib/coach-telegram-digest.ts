import {
  formatMedicalCaseLocation,
  formatMedicalCaseType,
  formatPainLocation,
  isIllnessCase,
} from "./dictionaries.ts";
import {
  DEFAULT_READINESS_THRESHOLDS,
  type ReadinessThresholds,
} from "./readiness-constants.ts";
import { normalizeWorkloadSessionRow } from "./workload-session-utils.ts";
import {
  formatRestrictionSummaryLine,
  formatVasProgressLabel,
  type DoctorExamVasProgress,
  type PlayerCoachRestriction,
} from "./coach-restrictions.ts";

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

export interface DigestMedicalCase {
  id?: string;
  player_id: string;
  status: string; // "active" | "rehabilitation"
  case_category?: string | null;
  injury_type?: string | null;
  location?: string | null;
  side?: string | null;
  date_of_injury?: string | null;
  expected_return_date?: string | null;
  osiics_code?: string | null;
  description?: string | null; // використовується лише всередині isIllnessCase/formatMedicalCaseLocation, не виводиться тренеру
  vas_progress?: DoctorExamVasProgress | null;
}

export interface DigestMedicalGroupItem {
  name: string;
  status: "active" | "rehabilitation";
  note: string;
}

export interface YesterdayRpeDiscrepancyItem {
  name: string;
  coachRpe: number;
  playerRpe: number;
  signedDiff: number;
}

export interface YesterdayTrainingRpeSummary {
  date: string;
  presentCount: number;
  ratedCount: number;
  discrepancies: YesterdayRpeDiscrepancyItem[];
}

/**
 * Узагальнює оцінки вчорашнього тренування для ранкового дайджесту тренера.
 * Повертає null, якщо вчора не було командного заняття або був вихідний день.
 */
export function summarizeYesterdayTeamWorkload(params: {
  date: string;
  players: DigestPlayerInfo[];
  workloadRows: Array<Record<string, any>>;
}): YesterdayTrainingRpeSummary | null {
  const rows = params.workloadRows || [];
  if (rows.length === 0) return null;

  const playerMap = new Map<string, DigestPlayerInfo>();
  for (const p of params.players || []) {
    playerMap.set(p.id, p);
  }

  const latestByPlayer = new Map<string, ReturnType<typeof normalizeWorkloadSessionRow>>();
  for (const raw of rows) {
    const pid = String(raw?.player_id || "");
    if (!pid || !playerMap.has(pid)) continue;
    const norm = normalizeWorkloadSessionRow(raw);
    const prev = latestByPlayer.get(pid);
    if (!prev) {
      latestByPlayer.set(pid, norm);
      continue;
    }
    const prevTs = prev.created_at ? Date.parse(String(prev.created_at)) : 0;
    const curTs = norm.created_at ? Date.parse(String(norm.created_at)) : 0;
    if (Number.isFinite(curTs) && (!Number.isFinite(prevTs) || curTs >= prevTs)) {
      latestByPlayer.set(pid, norm);
    }
  }

  if (latestByPlayer.size === 0) return null;

  const isAllDayOff = Array.from(latestByPlayer.values()).every(
    (w) => Number(w.duration_minutes) === 0 && w.session_type === "recovery"
  );
  if (isAllDayOff) return null;

  let presentCount = 0;
  let ratedCount = 0;
  const discrepancies: YesterdayRpeDiscrepancyItem[] = [];

  for (const [pid, w] of latestByPlayer.entries()) {
    if (w.attendance_status === "absent") continue;
    presentCount++;

    if (w.player_rpe !== null && w.player_rpe !== undefined) {
      const playerRpe = Number(w.player_rpe);
      if (Number.isFinite(playerRpe)) {
        ratedCount++;
        const coachRpe = Number(w.coach_rpe);
        if (Number.isFinite(coachRpe) && coachRpe > 0) {
          const signedDiff = playerRpe - coachRpe;
          if (Math.abs(signedDiff) >= 2) {
            const p = playerMap.get(pid);
            const name = p
              ? `${p.last_name || ""} ${p.first_name ? p.first_name[0] + "." : ""}`.trim() || "Гравець"
              : "Гравець";
            discrepancies.push({ name, coachRpe, playerRpe, signedDiff });
          }
        }
      }
    }
  }

  if (presentCount === 0) return null;

  discrepancies.sort((a, b) => {
    const absDiff = Math.abs(b.signedDiff) - Math.abs(a.signedDiff);
    if (absDiff !== 0) return absDiff;
    return b.signedDiff - a.signedDiff;
  });

  return {
    date: params.date,
    presentCount,
    ratedCount,
    discrepancies: discrepancies.slice(0, 5),
  };
}

/**
 * Форматує миттєвий алерт тренеру про значне перевантаження гравця (playerRpe - coachRpe >= 3).
 * Не містить медичних діагнозів чи клінічних деталей (збереження медичної таємниці).
 */
export function formatRpeOverloadCoachAlertHtml(params: {
  playerName: string;
  teamName?: string | null;
  date: string;
  coachRpe: number;
  playerRpe: number;
}): string {
  const diff = params.playerRpe - params.coachRpe;
  const teamPart = params.teamName ? ` (${escapeTelegramDigestHtml(params.teamName)})` : "";
  return [
    "⚠️ <b>Підвищене сприйняття навантаження</b>",
    `👤 <b>Гравець:</b> ${escapeTelegramDigestHtml(params.playerName)}${teamPart}`,
    `📅 <b>Дата:</b> ${escapeTelegramDigestHtml(params.date)}`,
    `📊 Оцінка тренера: <b>${params.coachRpe}/10</b> · Відчуття гравця: <b>${params.playerRpe}/10</b> (+${diff})`,
    "<i>Рекомендація: звернути увагу на відновлення та самопочуття перед наступним заняттям.</i>",
  ].join("\n");
}

/**
 * Форматує алерт у закритий медичний чат клубу при перевантаженні (+3) зі скаргами на біль/забій.
 */
export function formatRpeOverloadDoctorAlertHtml(params: {
  playerName: string;
  teamName?: string | null;
  date: string;
  coachRpe: number;
  playerRpe: number;
  hasContusion?: boolean;
  sorenessLocations?: string[];
  notes?: string;
}): string {
  const diff = params.playerRpe - params.coachRpe;
  const teamPart = params.teamName ? ` (${escapeTelegramDigestHtml(params.teamName)})` : "";
  const lines = [
    "🚨 <b>Перевантаження + скарги після тренування</b>",
    `👤 <b>Гравець:</b> ${escapeTelegramDigestHtml(params.playerName)}${teamPart}`,
    `📅 <b>Дата:</b> ${escapeTelegramDigestHtml(params.date)}`,
    `📊 Оцінка тренера: <b>${params.coachRpe}/10</b> · Відчуття гравця: <b>${params.playerRpe}/10</b> (+${diff})`,
  ];
  if (params.hasContusion) {
    lines.push("🩹 <b>Контактний забій / удар</b>");
  }
  if (params.sorenessLocations && params.sorenessLocations.length > 0) {
    const locs = params.sorenessLocations.map((l) => formatPainLocation(l)).join(", ");
    lines.push(`🦵 <b>Локалізація дискомфорту:</b> ${escapeTelegramDigestHtml(locs)}`);
  }
  if (params.notes?.trim()) {
    lines.push(`💬 <b>Коментар гравця:</b> ${escapeTelegramDigestHtml(params.notes.trim())}`);
  }
  return lines.join("\n");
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

export function calcMedicalCaseDays(
  dateOfInjury: string | null | undefined,
  dateStr: string
): number | null {
  const start = typeof dateOfInjury === "string" ? dateOfInjury.slice(0, 10) : "";
  const end = typeof dateStr === "string" ? dateStr.slice(0, 10) : "";
  const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/;
  const m1 = datePattern.exec(start);
  const m2 = datePattern.exec(end);
  if (!m1 || !m2) return null;

  const utcStart = Date.UTC(Number(m1[1]), Number(m1[2]) - 1, Number(m1[3]));
  const utcEnd = Date.UTC(Number(m2[1]), Number(m2[2]) - 1, Number(m2[3]));
  const diffDays = Math.floor((utcEnd - utcStart) / 86400000);
  return diffDays >= 0 ? diffDays : null;
}

/**
 * Форматує опис активної травми або захворювання для блоку «Лазарет / Реабілітація».
 * Не виводить сирий клінічний опис (description) тренеру.
 */
export function formatMedicalCaseDigestSummary(
  cases: DigestMedicalCase[],
  dateStr: string
): string {
  return cases
    .filter((c) => c.status === "active" || c.status === "rehabilitation")
    .map((c) => {
      const illness = isIllnessCase(c);
      const isRehab = c.status === "rehabilitation";
      const prefix = isRehab
        ? "🏃 Реабілітація (RTP): "
        : illness
          ? "🤒 "
          : "🩹 ";
      const label = `${formatMedicalCaseType(c)} · ${formatMedicalCaseLocation(c)}`;
      const vasLabel = formatVasProgressLabel(c.vas_progress);
      const vasSuffix = vasLabel ? ` · ${vasLabel}` : "";
      const days = calcMedicalCaseDays(c.date_of_injury, dateStr);
      const durationSuffix =
        days === 0 ? " (сьогодні)" : days !== null && days > 0 ? ` (${days} дн.)` : "";
      return `${prefix}${label}${vasSuffix}${durationSuffix}`;
    })
    .join("; ");
}

function evaluateDigestWellnessFlags(
  w: DigestWellnessRecord,
  thresholds: {
    redPainThreshold: number;
    singleRed: number;
    singleYellow: number;
  }
): { zone: "red" | "yellow" | "green"; notes: string[] } {
  const { redPainThreshold, singleRed, singleYellow } = thresholds;
  const painVas = Number(w.pain_vas ?? 0);
  const hasPain = Boolean(w.pain) || painVas > 0;
  const isIll = Boolean(w.illness);
  const sleepHours = w.sleep_hours != null ? Number(w.sleep_hours) : null;
  const fatigue = w.fatigue != null ? Number(w.fatigue) : null;
  const soreness = w.soreness != null ? Number(w.soreness) : null;
  const sleepQuality = w.sleep_quality != null ? Number(w.sleep_quality) : null;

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
    return { zone: "red", notes: reasons };
  }

  if (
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
    return { zone: "yellow", notes };
  }

  return { zone: "green", notes: [] };
}

export function buildCoachMorningDigest(params: {
  teamName: string;
  dateStr: string;
  players: DigestPlayerInfo[];
  wellnessMap: Map<string, DigestWellnessRecord>;
  activeInjuriesMap?: Map<string, DigestMedicalCase[]>;
  restrictionsMap?: Map<string, PlayerCoachRestriction>;
  clubSettings?: Record<string, any> | null;
  yesterdayRpeSummary?: YesterdayTrainingRpeSummary | null;
}): {
  htmlMessage: string;
  medicalGroup: DigestMedicalGroupItem[];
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

  const medicalGroup: DigestMedicalGroupItem[] = [];
  const redGroup: DigestGroupItem[] = [];
  const yellowGroup: DigestGroupItem[] = [];
  const greenGroup: string[] = [];
  const pendingGroup: string[] = [];

  for (const p of params.players) {
    const pName = `${p.last_name || ""} ${p.first_name ? p.first_name[0] + "." : ""}`.trim();
    const w = params.wellnessMap.get(p.id);
    const activeRestriction = params.restrictionsMap?.get(p.id) || null;
    const restrictionSummary = activeRestriction
      ? formatRestrictionSummaryLine(activeRestriction)
      : "";
    const openCases = (params.activeInjuriesMap?.get(p.id) || []).filter(
      (c) => c.status === "active" || c.status === "rehabilitation"
    );

    if (openCases.length > 0) {
      const medStatus: "active" | "rehabilitation" = openCases.some(
        (c) => c.status === "active"
      )
        ? "active"
        : "rehabilitation";
      let note = formatMedicalCaseDigestSummary(openCases, params.dateStr);
      if (restrictionSummary) {
        note += ` · 🛡️ ${restrictionSummary}`;
      }
      if (w) {
        const evalRes = evaluateDigestWellnessFlags(w, {
          redPainThreshold,
          singleRed,
          singleYellow,
        });
        if ((evalRes.zone === "red" || evalRes.zone === "yellow") && evalRes.notes.length > 0) {
          note += ` · анкета: ${evalRes.notes.join("; ")}`;
        }
      }
      medicalGroup.push({
        name: pName,
        status: medStatus,
        note,
      });
      continue;
    }

    const override = overridesMap[`${p.id}_${params.dateStr}`];
    const overrideStatus =
      override?.status === "red" || override?.status === "yellow" || override?.status === "green"
        ? override.status
        : null;

    if (!overrideStatus && activeRestriction) {
      if (activeRestriction.status === "red") {
        redGroup.push({
          name: pName,
          note: restrictionSummary || "індивідуальний режим (рішення лікаря)",
        });
        continue;
      }
      if (activeRestriction.status === "yellow") {
        yellowGroup.push({
          name: pName,
          note: restrictionSummary || "обмеження від лікаря",
        });
        continue;
      }
    }

    if (!w && !overrideStatus) {
      pendingGroup.push(pName);
      continue;
    }

    const painVas = Number(w?.pain_vas ?? 0);
    const hasPain = Boolean(w?.pain) || painVas > 0;
    const isIll = Boolean(w?.illness);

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

    const evalRes = evaluateDigestWellnessFlags(w, {
      redPainThreshold,
      singleRed,
      singleYellow,
    });

    if (evalRes.zone === "red") {
      redGroup.push({
        name: pName,
        note: evalRes.notes.length > 0 ? evalRes.notes.join("; ") : "потребує уваги лікаря",
      });
    } else if (evalRes.zone === "yellow") {
      yellowGroup.push({
        name: pName,
        note: evalRes.notes.length > 0 ? evalRes.notes.join("; ") : "легкий дискомфорт",
      });
    } else {
      greenGroup.push(pName);
    }
  }

  medicalGroup.sort((a, b) => {
    if (a.status === b.status) return 0;
    return a.status === "active" ? -1 : 1;
  });

  let message = `📋 <b>Ранковий стан команди: ${escapeTelegramDigestHtml(params.teamName)}</b>\n`;
  message += `📅 Дата: <b>${escapeTelegramDigestHtml(params.dateStr)}</b>\n\n`;

  if (medicalGroup.length > 0) {
    message += `🏥 <b>ЛАЗАРЕТ / РЕАБІЛІТАЦІЯ (${medicalGroup.length}):</b>\n`;
    medicalGroup.forEach((item) => {
      message += `• <b>${escapeTelegramDigestHtml(item.name)}</b> — ${escapeTelegramDigestHtml(item.note)}\n`;
    });
    message += `\n`;
  }

  if (redGroup.length > 0) {
    const redHeading =
      medicalGroup.length > 0
        ? `🔴 <b>ОБМЕЖЕННЯ ЗА АНКЕТОЮ (${redGroup.length}):</b>\n`
        : `🔴 <b>ОБМЕЖЕННЯ / РИЗИК ТРАВМИ (${redGroup.length}):</b>\n`;
    message += redHeading;
    redGroup.forEach((item) => {
      message += `• <b>${escapeTelegramDigestHtml(item.name)}</b> — ${escapeTelegramDigestHtml(item.note)}\n`;
    });
    message += `<i>Рекомендація: консультація лікаря або індивідуальна робота.</i>\n\n`;
  } else {
    message +=
      medicalGroup.length > 0
        ? `🔴 <b>Обмеження за анкетою:</b> немає 🎉\n\n`
        : `🔴 <b>Обмеження / біль:</b> немає 🎉\n\n`;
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

  if (params.yesterdayRpeSummary && params.yesterdayRpeSummary.presentCount > 0) {
    const { ratedCount, presentCount, discrepancies } = params.yesterdayRpeSummary;
    message += `\n📊 <b>Вчорашнє заняття оцінили:</b> ${ratedCount} із ${presentCount} присутніх\n`;
    if (discrepancies.length > 0) {
      discrepancies.slice(0, 5).forEach((d) => {
        const sign = d.signedDiff > 0 ? `+${d.signedDiff}` : `${d.signedDiff}`;
        message += `• <b>${escapeTelegramDigestHtml(d.name)}</b>: тренер ${d.coachRpe} → гравець ${d.playerRpe} (${sign})\n`;
      });
    }
  }

  return {
    htmlMessage: message,
    medicalGroup,
    redGroup,
    yellowGroup,
    greenGroup,
    pendingGroup,
  };
}
