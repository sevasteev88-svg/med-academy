import {
  extractFifa11StatusFromSession,
  normalizeFifa11Status,
  type AttendanceStatus,
  type Fifa11Status,
  type PlayerSessionFeedback,
  type RpeScore,
  type SessionRpeEntry,
  type TrainingSessionType,
} from "../types/workload.ts";

export type WorkloadSessionSource =
  | "manual"
  | "microcycle_plan"
  | "telegram_bot"
  | "telegram_miniapp";

const NOTES_TAG_REGEX = /^\[(COACH_SESSION|PLAYER_FEEDBACK|WORKLOAD)\]\s*/;

/**
 * Безпечно парсить структурований JSON із поля workload_sessions.notes,
 * якщо воно містить один із службових маркерів ([COACH_SESSION], [PLAYER_FEEDBACK], [WORKLOAD]).
 */
export function parseWorkloadSessionNotes(notes: unknown): Record<string, any> | null {
  if (typeof notes !== "string") return null;
  const trimmed = notes.trim();
  if (!NOTES_TAG_REGEX.test(trimmed)) return null;
  try {
    const parsed = JSON.parse(trimmed.replace(NOTES_TAG_REGEX, ""));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, any>;
    }
  } catch {}
  return null;
}

/**
 * Витягує попередньо збережену оцінку та відгук гравця з рядка workload_sessions
 * (підтримує як JSON у полі notes, так і legacy-колонку player_rpe у мок-даних).
 */
export function extractExistingPlayerFeedback(row: {
  player_rpe?: number | string | null;
  notes?: unknown;
}): {
  playerRpe: RpeScore | null;
  playerFeedback: PlayerSessionFeedback | null;
} {
  const parsed = parseWorkloadSessionNotes(row.notes);
  const rawPlayerRpe = parsed?.player_rpe ?? row.player_rpe ?? null;

  let playerRpe: RpeScore | null = null;
  if (rawPlayerRpe !== null && rawPlayerRpe !== undefined && rawPlayerRpe !== "") {
    const num = Number(rawPlayerRpe);
    if (Number.isFinite(num)) {
      playerRpe = num as RpeScore;
    }
  }

  const playerFeedback =
    parsed?.player_feedback && typeof parsed.player_feedback === "object"
      ? (parsed.player_feedback as PlayerSessionFeedback)
      : null;

  return { playerRpe, playerFeedback };
}

/**
 * Нормалізує рядок із таблиці workload_sessions, витягуючи віртуальні поля
 * (coach_rpe, player_rpe, attendance_status, absence_reason, session_source, player_feedback)
 * із JSON-маркера [COACH_SESSION] у notes.
 */
export function normalizeWorkloadSessionRow<T extends Record<string, any>>(row: T) {
  const parsed = parseWorkloadSessionNotes(row.notes);
  const isTagged =
    typeof row.notes === "string" && row.notes.trim().startsWith("[COACH_SESSION]");
  const { playerRpe, playerFeedback } = extractExistingPlayerFeedback(row);

  const attendanceStatus: AttendanceStatus =
    parsed?.attendance_status === "absent"
      ? "absent"
      : parsed?.attendance_status === "present"
      ? "present"
      : Number(row.duration_minutes) > 0
      ? "present"
      : "absent";

  return {
    ...row,
    coach_rpe: parsed?.coach_rpe ?? row.coach_rpe ?? row.rpe_score,
    player_rpe: playerRpe,
    attendance_status: attendanceStatus,
    absence_reason: parsed?.absence_reason ?? row.absence_reason ?? null,
    team_id: row.team_id ?? parsed?.team_id ?? null,
    team_session_id: row.team_session_id ?? parsed?.team_session_id ?? null,
    session_type: (parsed?.session_type ?? row.session_type) as TrainingSessionType,
    fifa11_status: extractFifa11StatusFromSession(row),
    session_source: (parsed?.session_source ?? row.session_source ?? "manual") as WorkloadSessionSource,
    player_feedback: playerFeedback,
    cleanNotes: (parsed?.notes ?? (isTagged ? "" : row.notes)) || "",
  };
}

/**
 * Формує зрозумілий підсумок нотаток тренування з Telegram-бота / Mini App.
 */
export function buildTelegramTrainingNotesSummary(draft: {
  surface?: string;
  incident?: string;
  notes?: string;
}): string {
  return [
    draft.surface ? `Покриття: ${draft.surface}` : null,
    draft.incident === "injury" ? "⚠️ Зафіксовано травму на тренуванні" : "Без травм",
    draft.notes ? `Коментар тренера: ${draft.notes}` : null,
  ]
    .filter(Boolean)
    .join(" | ");
}

/**
 * Формує повний payload та DB-рядки для вставки в public.workload_sessions
 * строго відповідно до реальної схеми продакшн-БД:
 * id, club_id, team_id, team_session_id, player_id, date, session_type,
 * duration_minutes, rpe_score (1..10), fifa11_status, workload_au, notes.
 */
export function buildWorkloadSessionRecord(params: {
  id: string;
  clubId: string;
  teamId: string;
  teamSessionId: string;
  playerId: string;
  date: string;
  sessionType: TrainingSessionType;
  durationMinutes: number;
  rpeScore: RpeScore;
  coachRpe?: RpeScore | null;
  isPresent: boolean;
  absenceReason?: string | null;
  fifa11Status?: Fifa11Status;
  sessionSource: WorkloadSessionSource;
  notes?: string | null;
  playerRpe?: RpeScore | null;
  playerFeedback?: PlayerSessionFeedback | null;
  nowIso: string;
}) {
  const duration = params.isPresent ? Math.max(0, Number(params.durationMinutes) || 0) : 0;
  const rpe = params.isPresent
    ? (Math.max(0, Math.min(10, Number(params.rpeScore) || 0)) as RpeScore)
    : (0 as RpeScore);
  const workloadAu = duration * rpe;
  const fifa11Status = normalizeFifa11Status(params.fifa11Status);
  const effectiveCoachRpe = params.coachRpe !== undefined ? params.coachRpe : rpe;

  const sessionPayload: SessionRpeEntry & { player_feedback?: PlayerSessionFeedback | null } = {
    id: params.id,
    club_id: params.clubId,
    team_id: params.teamId,
    team_session_id: params.teamSessionId,
    player_id: params.playerId,
    date: params.date,
    session_type: params.sessionType,
    duration_minutes: duration,
    rpe_score: rpe,
    coach_rpe: effectiveCoachRpe,
    player_rpe: params.playerRpe ?? null,
    attendance_status: params.isPresent ? "present" : "absent",
    absence_reason: !params.isPresent ? params.absenceReason?.trim() || "unspecified" : null,
    fifa11_status: fifa11Status,
    session_source: params.sessionSource,
    workload_au: workloadAu,
    notes: params.notes?.trim() || null,
    created_at: params.nowIso,
    ...(params.playerFeedback ? { player_feedback: params.playerFeedback } : {}),
  };

  const noteJson = `[COACH_SESSION] ${JSON.stringify(sessionPayload)}`;

  const fullRow = {
    id: sessionPayload.id,
    club_id: params.clubId,
    team_id: params.teamId,
    team_session_id: params.teamSessionId,
    player_id: params.playerId,
    date: params.date,
    session_type: params.sessionType,
    duration_minutes: duration,
    rpe_score: Math.max(1, rpe),
    fifa11_status: fifa11Status,
    workload_au: workloadAu,
    notes: noteJson,
  };

  const baseRow = {
    id: sessionPayload.id,
    club_id: params.clubId,
    player_id: params.playerId,
    date: params.date,
    session_type: params.sessionType,
    duration_minutes: duration,
    rpe_score: Math.max(1, rpe),
    workload_au: workloadAu,
    notes: noteJson,
  };

  return { sessionPayload, fullRow, baseRow };
}

/**
 * Формує рядок командної експозиції для public.exposures строго за схемою продакшн-БД.
 */
export function buildTeamExposureRow(params: {
  clubId: string;
  teamId: string;
  date: string;
  sessionType: TrainingSessionType;
  minutes: number;
  playersCount: number;
  notes?: string | null;
}) {
  return {
    club_id: params.clubId,
    team_id: params.teamId,
    date: params.date,
    type: params.sessionType === "match" ? ("match" as const) : ("training" as const),
    minutes: Math.max(0, Number(params.minutes) || 0),
    players_count: Math.max(1, Number(params.playersCount) || 1),
    notes: params.notes?.trim() || null,
  };
}
