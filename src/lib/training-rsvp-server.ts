import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/utils/supabase/admin";
import { logAudit } from "@/lib/audit";
import { escapeTelegramHtml, sendClubMedicalChatAlert } from "@/lib/medical-telegram";
import type { ParentMessageCategory, ParentMessageRecord } from "@/types/parent-portal";
import {
  buildDoctorAbsenceTelegramHtml,
  formatRsvpDateUk,
  getRsvpAbsenceReasonMeta,
  mapRsvpToCoachView,
  selectNextTrainingTarget,
  shouldNotifyDoctorOnRsvp,
  type CoachTrainingRsvpView,
  type RsvpAbsenceReasonId,
  type RsvpStatus,
  type RsvpSubmittedBy,
  type TrainingRsvpRecord,
  type UpcomingTrainingTarget,
} from "@/types/training-rsvp";

function isMissingTableError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || "");
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table")
  );
}

function mapRowToRsvpRecord(row: any): TrainingRsvpRecord {
  return {
    id: row.id,
    playerId: String(row.player_id),
    teamId: row.team_id ? String(row.team_id) : null,
    date: String(row.date),
    status: row.status as RsvpStatus,
    absenceReason: (row.absence_reason || null) as RsvpAbsenceReasonId | null,
    note: row.note ?? null,
    submittedBy: row.submitted_by as RsvpSubmittedBy,
    updatedAt: String(row.updated_at || row.created_at || new Date().toISOString()),
  };
}

async function readClubSettings(clubId: string): Promise<Record<string, any>> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("clubs")
    .select("settings")
    .eq("id", clubId)
    .maybeSingle();
  return ((data as any)?.settings || {}) as Record<string, any>;
}

async function readFallbackRsvp(
  clubId: string,
  playerId: string,
  date: string
): Promise<TrainingRsvpRecord | null> {
  const settings = await readClubSettings(clubId);
  const map = (settings.training_rsvps || {}) as Record<string, any>;
  const raw = map[`${playerId}_${date}`];
  if (!raw || typeof raw !== "object") return null;
  return {
    playerId,
    teamId: raw.teamId ?? null,
    date,
    status: raw.status as RsvpStatus,
    absenceReason: (raw.absenceReason || null) as RsvpAbsenceReasonId | null,
    note: raw.note ?? null,
    submittedBy: raw.submittedBy as RsvpSubmittedBy,
    updatedAt: String(raw.updatedAt || new Date().toISOString()),
  };
}

async function writeFallbackRsvp(
  clubId: string,
  record: TrainingRsvpRecord
): Promise<void> {
  const admin = createAdminClient();
  const settings = await readClubSettings(clubId);
  const prevMap = (settings.training_rsvps || {}) as Record<string, any>;
  const nextMap = {
    ...prevMap,
    [`${record.playerId}_${record.date}`]: record,
  };
  await admin
    .from("clubs")
    .update({
      settings: {
        ...settings,
        training_rsvps: nextMap,
      },
    })
    .eq("id", clubId);
}

export async function getPlayerNextTrainingAndRsvp(params: {
  clubId: string;
  playerId: string;
  teamId?: string | null;
  today: string;
  clubSettings?: Record<string, any> | null;
}): Promise<{
  target: UpcomingTrainingTarget;
  upcomingSessions: Array<{
    id: string;
    date: string;
    sessionType: string;
    title: string;
    matchdayLabel?: string | null;
    minutes?: number | null;
  }>;
  currentRsvp: TrainingRsvpRecord | null;
}> {
  const admin = createAdminClient();
  const settings = params.clubSettings ?? (await readClubSettings(params.clubId));
  const microcyclePlans = (settings.microcycle_plans || {}) as Record<string, any>;

  let workloadSessions: Array<{
    id?: string;
    date: string;
    session_type?: string | null;
    duration_minutes?: number | null;
    notes?: string | null;
  }> = [];

  if (params.teamId) {
    const { data: rows } = await admin
      .from("workload_sessions")
      .select("id, date, session_type, duration_minutes, notes")
      .eq("team_id", params.teamId)
      .gte("date", params.today)
      .order("date", { ascending: true })
      .limit(20);
    workloadSessions = rows || [];
  }

  const { target, upcomingSessions } = selectNextTrainingTarget({
    today: params.today,
    teamId: params.teamId,
    microcyclePlans,
    workloadSessions,
  });

  let currentRsvp: TrainingRsvpRecord | null = null;
  const { data: rsvpRow, error } = await admin
    .from("training_rsvps")
    .select("*")
    .eq("player_id", params.playerId)
    .eq("date", target.date)
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error)) {
      currentRsvp = await readFallbackRsvp(params.clubId, params.playerId, target.date);
    }
  } else if (rsvpRow) {
    currentRsvp = mapRowToRsvpRecord(rsvpRow);
  }

  return {
    target,
    upcomingSessions,
    currentRsvp,
  };
}

export async function upsertTrainingRsvp(params: {
  clubId: string;
  playerId: string;
  teamId?: string | null;
  date: string;
  status: RsvpStatus;
  absenceReason?: RsvpAbsenceReasonId | null;
  note?: string | null;
  submittedBy: RsvpSubmittedBy;
  tokenId?: string | null;
}): Promise<{
  success?: boolean;
  rsvp?: TrainingRsvpRecord;
  messageRecord?: ParentMessageRecord;
  error?: string;
}> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(params.date)) {
    return { error: "Некоректна дата тренування." };
  }
  if (params.status !== "attending" && params.status !== "absent") {
    return { error: "Некоректний статус присутності." };
  }

  let validatedReason: RsvpAbsenceReasonId | null = null;
  let cleanNote: string | null = null;

  if (params.status === "absent") {
    const meta = getRsvpAbsenceReasonMeta(params.absenceReason);
    if (!meta) {
      return { error: "Будь ласка, оберіть причину відсутності зі списку." };
    }
    validatedReason = meta.id;
    cleanNote = params.note?.trim().slice(0, 400) || null;
  }

  const admin = createAdminClient();
  const nowIso = new Date().toISOString();

  let savedRsvp: TrainingRsvpRecord = {
    playerId: params.playerId,
    teamId: params.teamId ?? null,
    date: params.date,
    status: params.status,
    absenceReason: validatedReason,
    note: cleanNote,
    submittedBy: params.submittedBy,
    updatedAt: nowIso,
  };

  const { data: upserted, error: upsertError } = await admin
    .from("training_rsvps")
    .upsert(
      {
        club_id: params.clubId,
        player_id: params.playerId,
        team_id: params.teamId ?? null,
        date: params.date,
        status: params.status,
        absence_reason: validatedReason,
        note: cleanNote,
        submitted_by: params.submittedBy,
        updated_at: nowIso,
      },
      { onConflict: "player_id,date" }
    )
    .select("*")
    .single();

  if (upsertError) {
    if (isMissingTableError(upsertError)) {
      await writeFallbackRsvp(params.clubId, savedRsvp);
    } else {
      return { error: `Помилка збереження відмітки: ${upsertError.message}` };
    }
  } else if (upserted) {
    savedRsvp = mapRowToRsvpRecord(upserted);
  }

  await logAudit({
    action: "training_rsvp",
    entity: "training_rsvps",
    entityId: savedRsvp.id || `${params.playerId}_${params.date}`,
    playerId: params.playerId,
    clubId: params.clubId,
    allowPublic: true,
    meta: {
      date: params.date,
      status: params.status,
      absenceReason: validatedReason,
      submittedBy: params.submittedBy,
    },
  });

  let messageRecord: ParentMessageRecord | undefined;

  if (shouldNotifyDoctorOnRsvp(params.status) && validatedReason) {
    const meta = getRsvpAbsenceReasonMeta(validatedReason)!;
    const { data: playerInfo } = await admin
      .from("players")
      .select("first_name, last_name, teams ( name )")
      .eq("id", params.playerId)
      .maybeSingle();

    const fullName = playerInfo
      ? `${(playerInfo as any).last_name || ""} ${(playerInfo as any).first_name || ""}`.trim() ||
        "Гравець"
      : "Гравець";
    const teamName = (playerInfo as any)?.teams?.name || "";

    const messageCategory: ParentMessageCategory =
      validatedReason === "illness"
        ? "illness"
        : validatedReason === "injury"
        ? "home_injury"
        : "absence";

    const whoText = params.submittedBy === "parent" ? "батьки" : "гравець";
    const msgBody = `[ВІДМІТКА: НЕ БУДЕ (${formatRsvpDateUk(
      params.date
    )}, ${whoText})] Причина: ${meta.label}.${
      cleanNote ? ` Деталі: ${cleanNote}` : ""
    }`.slice(0, 600);

    try {
      const { data: insertedMsg } = await admin
        .from("parent_messages")
        .insert({
          club_id: params.clubId,
          player_id: params.playerId,
          token_id: params.tokenId || null,
          category: messageCategory,
          message: msgBody,
          is_read_by_staff: false,
          is_read_by_coach: false,
        })
        .select(
          "id, player_id, category, message, is_read_by_staff, is_read_by_coach, created_at"
        )
        .single();

      if (insertedMsg) {
        messageRecord = insertedMsg as ParentMessageRecord;
      }
    } catch {}

    try {
      const htmlText = buildDoctorAbsenceTelegramHtml({
        playerName: fullName,
        teamName,
        date: params.date,
        absenceReason: validatedReason,
        note: cleanNote,
        submittedBy: params.submittedBy,
        escapeHtml: escapeTelegramHtml,
      });

      await sendClubMedicalChatAlert({
        clubId: params.clubId,
        playerId: params.playerId,
        htmlText,
      });
    } catch {}
  }

  revalidatePath("/training");
  revalidatePath("/coach-briefing");
  revalidatePath("/team/readiness");
  revalidatePath("/rehab-portal");
  revalidatePath(`/players/${params.playerId}`);

  return {
    success: true,
    rsvp: savedRsvp,
    messageRecord,
  };
}

export async function getTeamTrainingRsvpsForDate(params: {
  clubId: string;
  teamId?: string | null;
  playerIds: string[];
  date: string;
}): Promise<Map<string, TrainingRsvpRecord>> {
  const result = new Map<string, TrainingRsvpRecord>();
  if (!params.playerIds || params.playerIds.length === 0) return result;

  const admin = createAdminClient();
  const { data: rows, error } = await admin
    .from("training_rsvps")
    .select("*")
    .eq("club_id", params.clubId)
    .eq("date", params.date)
    .in("player_id", params.playerIds);

  if (error) {
    if (isMissingTableError(error)) {
      const settings = await readClubSettings(params.clubId);
      const map = (settings.training_rsvps || {}) as Record<string, any>;
      for (const pid of params.playerIds) {
        const raw = map[`${pid}_${params.date}`];
        if (raw && typeof raw === "object") {
          result.set(pid, {
            playerId: pid,
            teamId: raw.teamId ?? params.teamId ?? null,
            date: params.date,
            status: raw.status as RsvpStatus,
            absenceReason: (raw.absenceReason || null) as RsvpAbsenceReasonId | null,
            note: raw.note ?? null,
            submittedBy: raw.submittedBy as RsvpSubmittedBy,
            updatedAt: String(raw.updatedAt || new Date().toISOString()),
          });
        }
      }
    }
    return result;
  }

  for (const row of rows || []) {
    const rec = mapRowToRsvpRecord(row);
    result.set(rec.playerId, rec);
  }
  return result;
}

export async function getCoachBriefingRsvps(params: {
  clubId: string;
  teamIds: string[];
  today: string;
}): Promise<{
  byPlayerId: Record<
    string,
    CoachTrainingRsvpView & { date: string; sessionTitle: string }
  >;
  targetByTeamId: Record<string, UpcomingTrainingTarget>;
}> {
  const byPlayerId: Record<
    string,
    CoachTrainingRsvpView & { date: string; sessionTitle: string }
  > = {};
  const targetByTeamId: Record<string, UpcomingTrainingTarget> = {};

  if (!params.teamIds || params.teamIds.length === 0) {
    return { byPlayerId, targetByTeamId };
  }

  const admin = createAdminClient();
  const settings = await readClubSettings(params.clubId);
  const microcyclePlans = (settings.microcycle_plans || {}) as Record<string, any>;

  const { data: upcomingWorkload } = await admin
    .from("workload_sessions")
    .select("id, team_id, date, session_type, duration_minutes, notes")
    .in("team_id", params.teamIds)
    .gte("date", params.today)
    .order("date", { ascending: true })
    .limit(100);

  const sessionsByTeam = new Map<string, any[]>();
  for (const s of upcomingWorkload || []) {
    const tid = (s as any).team_id;
    if (!tid) continue;
    const list = sessionsByTeam.get(tid) || [];
    list.push(s);
    sessionsByTeam.set(tid, list);
  }

  const uniqueDates = new Set<string>();
  for (const tid of params.teamIds) {
    const { target } = selectNextTrainingTarget({
      today: params.today,
      teamId: tid,
      microcyclePlans,
      workloadSessions: sessionsByTeam.get(tid) || [],
    });
    targetByTeamId[tid] = target;
    uniqueDates.add(target.date);
  }

  const dateList = Array.from(uniqueDates);
  if (dateList.length === 0) {
    return { byPlayerId, targetByTeamId };
  }

  const { data: playersRows } = await admin
    .from("players")
    .select("id, team_id")
    .eq("club_id", params.clubId)
    .in("team_id", params.teamIds)
    .is("archived_at", null);

  const playerTeamMap = new Map<string, string>();
  const playerIds: string[] = [];
  for (const p of playersRows || []) {
    if ((p as any).id && (p as any).team_id) {
      playerTeamMap.set((p as any).id, (p as any).team_id);
      playerIds.push((p as any).id);
    }
  }

  if (playerIds.length === 0) {
    return { byPlayerId, targetByTeamId };
  }

  const { data: rsvpRows, error } = await admin
    .from("training_rsvps")
    .select("*")
    .eq("club_id", params.clubId)
    .in("date", dateList)
    .in("player_id", playerIds);

  const rawRecords: TrainingRsvpRecord[] = [];
  if (error) {
    if (isMissingTableError(error)) {
      const fallbackMap = (settings.training_rsvps || {}) as Record<string, any>;
      for (const pid of playerIds) {
        const tid = playerTeamMap.get(pid);
        const target = tid ? targetByTeamId[tid] : null;
        if (!target) continue;
        const raw = fallbackMap[`${pid}_${target.date}`];
        if (raw && typeof raw === "object") {
          rawRecords.push({
            playerId: pid,
            teamId: tid ?? null,
            date: target.date,
            status: raw.status as RsvpStatus,
            absenceReason: (raw.absenceReason || null) as RsvpAbsenceReasonId | null,
            note: raw.note ?? null,
            submittedBy: raw.submittedBy as RsvpSubmittedBy,
            updatedAt: String(raw.updatedAt || new Date().toISOString()),
          });
        }
      }
    }
  } else {
    for (const row of rsvpRows || []) {
      rawRecords.push(mapRowToRsvpRecord(row));
    }
  }

  for (const rec of rawRecords) {
    const tid = playerTeamMap.get(rec.playerId) || rec.teamId;
    const target = tid ? targetByTeamId[tid] : null;
    if (!target || rec.date !== target.date) continue;

    byPlayerId[rec.playerId] = {
      ...mapRsvpToCoachView(rec),
      date: target.date,
      sessionTitle: target.title,
    };
  }

  return { byPlayerId, targetByTeamId };
}
