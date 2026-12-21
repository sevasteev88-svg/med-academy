import {
  AVAILABILITY_RULES,
  calculatePlayerAvailability,
  type AvailabilityStatus,
} from "./availability-rules.ts";
import { isIllnessCase, type MedicalCaseLabelInput } from "./dictionaries.ts";
import {
  mapRsvpToCoachView,
  shouldApplyRsvpToTrainingRow,
  type CoachTrainingRsvpView,
  type TrainingRsvpRecord,
} from "../types/training-rsvp.ts";
import {
  extractExistingPlayerFeedback,
  normalizeWorkloadSessionRow,
} from "./workload-session-utils.ts";
import type { RpeScore } from "../types/workload.ts";

export interface TrainingAttendanceInjury extends MedicalCaseLabelInput {
  id: string;
  player_id: string;
  status: string;
  vas_score?: number | null;
  date_of_injury?: string;
  expected_return_date?: string | null;
}

export interface TrainingAttendanceDecision {
  playerId: string;
  availabilityStatus: AvailabilityStatus;
  maxMinutes: number | null;
  autoAbsent: boolean;
  absenceReason: string | null;
  autoAbsentSource: "medical" | "rsvp" | null;
  rsvp: CoachTrainingRsvpView | null;
}

/**
 * Парсить останні логи [RTP_PHASE] для кожної травми (очікує масив від найновіших до старіших).
 */
export function parseLatestRtpByInjury(
  logs: Array<{ injury_id?: string | null; note?: string | null }>
): Record<string, { phase: number; max_minutes?: number }> {
  const result: Record<string, { phase: number; max_minutes?: number }> = {};
  for (const log of logs || []) {
    if (typeof log?.note !== "string") continue;
    const trimmed = log.note.trim();
    if (!trimmed.startsWith("[RTP_PHASE]")) continue;
    try {
      const parsed = JSON.parse(trimmed.replace(/^\[RTP_PHASE\]\s*/, ""));
      const injuryId = String(parsed?.injury_id || log.injury_id || "").trim();
      if (!injuryId || result[injuryId]) continue;
      const phase = Number(parsed?.phase);
      if (!Number.isFinite(phase)) continue;
      const maxMinutes =
        parsed?.max_minutes !== undefined && parsed?.max_minutes !== null
          ? Number(parsed.max_minutes)
          : undefined;
      result[injuryId] = {
        phase,
        ...(Number.isFinite(maxMinutes) ? { max_minutes: maxMinutes } : {}),
      };
    } catch {}
  }
  return result;
}

/**
 * Чистий хелпер визначення статусу присутності на тренуванні з урахуванням
 * медичної доступності (лазарет / хвороба / RTP 1–4) та RSVP батьків/гравця.
 */
export function resolveTeamTrainingAttendance(params: {
  players: Array<{
    id: string;
    first_name?: string | null;
    last_name?: string | null;
    position?: string | null;
  }>;
  injuries: TrainingAttendanceInjury[];
  rtpLogs?: Array<{ injury_id?: string | null; note?: string | null }>;
  rsvpMap?: Map<string, TrainingRsvpRecord>;
  targetDate: string;
}): Map<string, TrainingAttendanceDecision> {
  const result = new Map<string, TrainingAttendanceDecision>();
  const rtpLogsByInjury = parseLatestRtpByInjury(params.rtpLogs || []);

  const openInjuriesByPlayer = new Map<string, TrainingAttendanceInjury[]>();
  for (const inj of params.injuries || []) {
    if (!inj?.player_id) continue;
    if (inj.status !== "active" && inj.status !== "rehabilitation") continue;
    const list = openInjuriesByPlayer.get(inj.player_id) || [];
    list.push(inj);
    openInjuriesByPlayer.set(inj.player_id, list);
  }

  for (const p of params.players || []) {
    const openInjuries = openInjuriesByPlayer.get(p.id) || [];
    const availability = calculatePlayerAvailability(
      {
        id: p.id,
        first_name: p.first_name || "",
        last_name: p.last_name || "",
        position: p.position || "—",
        injuries: openInjuries.map((inj) => ({
          id: inj.id,
          status: inj.status,
          injury_type: inj.injury_type ?? undefined,
          location: inj.location ?? undefined,
          vas_score: inj.vas_score ?? null,
          date_of_injury: inj.date_of_injury,
          expected_return_date: inj.expected_return_date ?? null,
          description: inj.description ?? null,
        })),
      },
      {
        date: params.targetDate,
        rtpLogsByInjury,
        requireScreening: false,
      }
    );

    const rawRsvp = params.rsvpMap?.get(p.id) ?? null;
    const coachRsvp = rawRsvp ? mapRsvpToCoachView(rawRsvp) : null;

    if (availability.status === "unavailable") {
      const onlyIllness =
        openInjuries.length > 0 && openInjuries.every((inj) => isIllnessCase(inj));
      result.set(p.id, {
        playerId: p.id,
        availabilityStatus: "unavailable",
        maxMinutes: 0,
        autoAbsent: true,
        absenceReason: onlyIllness ? "illness" : "injury",
        autoAbsentSource: "medical",
        rsvp: coachRsvp,
      });
      continue;
    }

    if (availability.status === "restricted") {
      const maxMinutes =
        availability.max_minutes > 0
          ? availability.max_minutes
          : AVAILABILITY_RULES.DEFAULT_RESTRICTED_MAX_MINUTES;
      if (coachRsvp?.status === "absent") {
        result.set(p.id, {
          playerId: p.id,
          availabilityStatus: "restricted",
          maxMinutes,
          autoAbsent: true,
          absenceReason: coachRsvp.workloadReasonId || "unspecified",
          autoAbsentSource: "rsvp",
          rsvp: coachRsvp,
        });
      } else {
        result.set(p.id, {
          playerId: p.id,
          availabilityStatus: "restricted",
          maxMinutes,
          autoAbsent: false,
          absenceReason: null,
          autoAbsentSource: null,
          rsvp: coachRsvp,
        });
      }
      continue;
    }

    if (coachRsvp?.status === "absent") {
      result.set(p.id, {
        playerId: p.id,
        availabilityStatus: "available",
        maxMinutes: null,
        autoAbsent: true,
        absenceReason: coachRsvp.workloadReasonId || "unspecified",
        autoAbsentSource: "rsvp",
        rsvp: coachRsvp,
      });
    } else {
      result.set(p.id, {
        playerId: p.id,
        availabilityStatus: "available",
        maxMinutes: null,
        autoAbsent: false,
        absenceReason: null,
        autoAbsentSource: null,
        rsvp: coachRsvp,
      });
    }
  }

  return result;
}

/**
 * Обчислює початкові значення рядка гравця на веб-екрані /training з урахуванням пріоритету:
 * 1) Явна ручна сесія тренера зберігається (окрім новішої відмітки RSVP "absent").
 * 2) Для нових сесій та сесій з microcycle_plan застосовується авто-предзаповнення (лазарет / обмеження / RSVP).
 */
export function resolveWebTrainingPlayerRow(params: {
  decision: TrainingAttendanceDecision;
  rawRsvp: TrainingRsvpRecord | null;
  existing: any | null;
  defaultMinutes?: number;
  defaultRpe?: RpeScore;
}): {
  isPresent: boolean;
  absenceReason: string;
  minutes: number;
  rpeScore: RpeScore;
} {
  const { decision, rawRsvp, existing } = params;
  const fallbackMinutes = params.defaultMinutes ?? 75;
  const fallbackRpe = (params.defaultRpe ?? 6) as RpeScore;
  const coachRsvp = decision.rsvp;

  const isManualExisting = Boolean(existing) && existing.session_source !== "microcycle_plan";

  if (isManualExisting) {
    let mappedReason = existing.absence_reason || "";
    if (mappedReason === "Без пояснення") mappedReason = "unspecified";
    else if (mappedReason === "Вихідний день") mappedReason = "rest_day";
    else if (mappedReason === "Планове відновлення") mappedReason = "recovery";

    let isPresent = existing.attendance_status !== "absent";
    let minutes = Number(existing.duration_minutes ?? fallbackMinutes);
    let rpeScore = (existing.coach_rpe ?? existing.rpe_score ?? fallbackRpe) as RpeScore;

    const applyRsvp = Boolean(
      coachRsvp &&
        shouldApplyRsvpToTrainingRow({
          hasExistingCoachSession: true,
          existingSessionSource: existing.session_source,
          existingSessionCreatedAt: existing.created_at,
          rsvpUpdatedAt: rawRsvp?.updatedAt,
        })
    );

    if (applyRsvp && coachRsvp && coachRsvp.status === "absent") {
      isPresent = false;
      mappedReason = coachRsvp.workloadReasonId || "unspecified";
      minutes = 0;
      rpeScore = 0;
    }

    return {
      isPresent,
      absenceReason: isPresent ? "" : mappedReason,
      minutes: isPresent ? minutes : 0,
      rpeScore: isPresent ? rpeScore : 0,
    };
  }

  // Нова сесія або чернетка з microcycle_plan
  if (decision.autoAbsent) {
    return {
      isPresent: false,
      absenceReason: decision.absenceReason || "unspecified",
      minutes: 0,
      rpeScore: 0,
    };
  }

  const isMicrocycleDayOff =
    Boolean(existing) &&
    existing.session_source === "microcycle_plan" &&
    existing.attendance_status === "absent" &&
    coachRsvp?.status !== "attending";

  if (isMicrocycleDayOff) {
    let mappedReason = existing.absence_reason || "rest_day";
    if (mappedReason === "Вихідний день") mappedReason = "rest_day";
    else if (mappedReason === "Без пояснення") mappedReason = "unspecified";
    else if (mappedReason === "Планове відновлення") mappedReason = "recovery";
    return {
      isPresent: false,
      absenceReason: mappedReason,
      minutes: 0,
      rpeScore: 0,
    };
  }

  const rawBaseMinutes =
    existing && Number(existing.duration_minutes) > 0
      ? Number(existing.duration_minutes)
      : fallbackMinutes;
  const baseRpe = existing
    ? ((existing.coach_rpe ?? existing.rpe_score ?? fallbackRpe) as RpeScore)
    : fallbackRpe;

  const finalMinutes =
    decision.availabilityStatus === "restricted" &&
    decision.maxMinutes !== null &&
    decision.maxMinutes > 0
      ? Math.min(rawBaseMinutes, decision.maxMinutes)
      : rawBaseMinutes;

  return {
    isPresent: true,
    absenceReason: "",
    minutes: finalMinutes,
    rpeScore: baseRpe,
  };
}

/**
 * Захист від «ранніх пушів»: якщо тренер вніс тренування на майбутню дату
 * або вранці до 13:00 за клубним часом, відкладаємо сповіщення до вечірнього крона.
 */
export function shouldSendImmediatePostSessionPush(params: {
  targetDate: string;
  clubToday: string;
  clubHour?: number | null;
}): { allowed: boolean; reason: "ok" | "future_date" | "too_early_today" } {
  if (params.targetDate > params.clubToday) {
    return { allowed: false, reason: "future_date" };
  }
  if (
    params.targetDate === params.clubToday &&
    typeof params.clubHour === "number" &&
    Number.isFinite(params.clubHour) &&
    params.clubHour < 13
  ) {
    return { allowed: false, reason: "too_early_today" };
  }
  return { allowed: true, reason: "ok" };
}

/**
 * Фільтрує список отримувачів пост-тренувального нагадування:
 * - виключає тих, хто вже поставив оцінку player_rpe;
 * - коли onlyPresent !== false, виключає відсутніх у workload_sessions та RSVP "absent".
 */
export function filterPostSessionReminderTargets<T extends { id: string }>(params: {
  players: T[];
  workloadRows: Array<Record<string, any>>;
  rsvpMap?: Map<string, TrainingRsvpRecord>;
  onlyPresent?: boolean;
}): {
  eligiblePlayers: T[];
  skippedAlreadyRatedIds: string[];
  skippedAbsentIds: string[];
} {
  const onlyPresent = params.onlyPresent !== false;
  const latestByPlayer = new Map<string, ReturnType<typeof normalizeWorkloadSessionRow>>();

  for (const row of params.workloadRows || []) {
    const playerId = String(row?.player_id || "");
    if (!playerId) continue;
    const normalized = normalizeWorkloadSessionRow(row);
    const prev = latestByPlayer.get(playerId);
    if (!prev) {
      latestByPlayer.set(playerId, normalized);
      continue;
    }
    const prevTs = prev.created_at ? Date.parse(String(prev.created_at)) : 0;
    const curTs = normalized.created_at ? Date.parse(String(normalized.created_at)) : 0;
    if (Number.isFinite(curTs) && (!Number.isFinite(prevTs) || curTs >= prevTs)) {
      latestByPlayer.set(playerId, normalized);
    } else {
      // Якщо created_at відсутній/однаковий, зберігаємо вже наявний player_rpe
      const curFeedback = extractExistingPlayerFeedback(row);
      const prevFeedback = extractExistingPlayerFeedback(prev);
      if (curFeedback.playerRpe !== null && prevFeedback.playerRpe === null) {
        latestByPlayer.set(playerId, normalized);
      }
    }
  }

  const eligiblePlayers: T[] = [];
  const skippedAlreadyRatedIds: string[] = [];
  const skippedAbsentIds: string[] = [];

  for (const player of params.players || []) {
    const row = latestByPlayer.get(player.id);
    if (row) {
      const { playerRpe } = extractExistingPlayerFeedback(row);
      if (playerRpe !== null && playerRpe !== undefined) {
        skippedAlreadyRatedIds.push(player.id);
        continue;
      }
      if (onlyPresent && row.attendance_status === "absent") {
        skippedAbsentIds.push(player.id);
        continue;
      }
    }

    if (onlyPresent && params.rsvpMap?.get(player.id)?.status === "absent") {
      skippedAbsentIds.push(player.id);
      continue;
    }

    eligiblePlayers.push(player);
  }

  return {
    eligiblePlayers,
    skippedAlreadyRatedIds,
    skippedAbsentIds,
  };
}
