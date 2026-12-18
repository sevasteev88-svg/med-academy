import { createAdminClient } from "@/utils/supabase/admin";
import { getClubTelegramConfig } from "@/lib/club-telegram";
import { getClubMedicalTelegramConfig } from "@/lib/medical-telegram";
import { getClubDate, getClubTimezone } from "@/lib/club-timezone";
import { memoryCoachSessions } from "@/lib/coach-telegram-state";
import {
  buildCoachMorningDigest,
  mergeCoachDigestWellnessEntry,
  type DigestMedicalCase,
  type DigestWellnessRecord,
} from "@/lib/coach-telegram-digest";
import type { CoachTelegramSessionDraft } from "@/types/telegram";
import type { RpeScore } from "@/types/workload";

async function loadTeamMorningDigest(
  supabase: ReturnType<typeof createAdminClient>,
  params: {
    clubId: string;
    team: { id: string; name: string };
    dateStr: string;
  }
) {
  const { clubId, team, dateStr } = params;

  const { data: players } = await supabase
    .from("players")
    .select("id, first_name, last_name, archived_at")
    .eq("club_id", clubId)
    .eq("team_id", team.id)
    .is("archived_at", null)
    .order("last_name", { ascending: true });

  const teamPlayers = players || [];
  const playerIds = teamPlayers.map((p) => p.id);

  const [weRes, wsRes, teamClubRes, injuriesRes] = await Promise.all([
    playerIds.length > 0
      ? supabase
          .from("wellness_entries")
          .select("*")
          .in("player_id", playerIds)
          .eq("date", dateStr)
      : Promise.resolve({ data: [] as any[] }),
    playerIds.length > 0
      ? supabase
          .from("wellness_surveys")
          .select("*")
          .in("player_id", playerIds)
          .eq("date", dateStr)
      : Promise.resolve({ data: [] as any[] }),
    supabase
      .from("clubs")
      .select("settings")
      .eq("id", clubId)
      .maybeSingle(),
    playerIds.length > 0
      ? (async () => {
          try {
            const res = await supabase
              .from("injuries")
              .select(
                "id, player_id, status, case_category, injury_type, location, side, date_of_injury, expected_return_date, osiics_code, description"
              )
              .eq("club_id", clubId)
              .in("player_id", playerIds)
              .in("status", ["active", "rehabilitation"])
              .order("date_of_injury", { ascending: false });

            if (res.error && res.error.message?.includes("case_category")) {
              const fb = await supabase
                .from("injuries")
                .select(
                  "id, player_id, status, injury_type, location, side, date_of_injury, expected_return_date, osiics_code, description"
                )
                .eq("club_id", clubId)
                .in("player_id", playerIds)
                .in("status", ["active", "rehabilitation"])
                .order("date_of_injury", { ascending: false });
              return fb.data ?? [];
            }

            return res.data ?? [];
          } catch {
            return [] as any[];
          }
        })()
      : Promise.resolve([] as any[]),
  ]);

  const wellnessMap = new Map<string, DigestWellnessRecord>();
  (weRes.data || []).forEach((w: any) => {
    wellnessMap.set(
      w.player_id,
      mergeCoachDigestWellnessEntry(wellnessMap.get(w.player_id), w)
    );
  });

  for (const s of wsRes.data || []) {
    let extra: any = {};
    if (s.notes && typeof s.notes === "string" && s.notes.startsWith("{")) {
      try {
        extra = JSON.parse(s.notes);
      } catch {}
    }
    const surveyEntry: DigestWellnessRecord = {
      player_id: s.player_id,
      date: s.date,
      sleep_quality: s.sleep_quality,
      fatigue: s.fatigue_level,
      soreness: s.muscle_soreness,
      stress: s.stress_level,
      sleep_hours: extra.sleep_hours ?? null,
      pain: Boolean(extra.pain),
      pain_vas: extra.pain_vas ?? null,
      pain_locations:
        extra.pain_locations || (s.soreness_location ? [s.soreness_location] : []),
      pain_symptoms: extra.pain_symptoms || extra.painSymptoms || [],
      pain_comment: extra.pain_comment || extra.painComment || null,
      illness: Boolean(extra.illness),
      body_temperature: extra.body_temperature ?? extra.temperature ?? null,
      illness_symptoms: extra.illness_symptoms || extra.illnessSymptoms || [],
      illness_comment: extra.illness_comment || extra.illnessComment || null,
      comment: extra.comment || (s.notes?.startsWith("{") ? null : s.notes),
      source: extra.source || null,
      filled_by: s.filled_by || extra.filled_by || null,
    };
    wellnessMap.set(
      s.player_id,
      mergeCoachDigestWellnessEntry(wellnessMap.get(s.player_id), surveyEntry)
    );
  }

  const clubSettings = ((teamClubRes.data as any)?.settings || {}) as Record<string, any>;
  const storedMap = (clubSettings.wellness_entries_store || {}) as Record<string, any>;
  for (const entry of Object.values(storedMap)) {
    if (
      entry?.date === dateStr &&
      entry?.player_id &&
      playerIds.includes(entry.player_id)
    ) {
      wellnessMap.set(
        entry.player_id,
        mergeCoachDigestWellnessEntry(wellnessMap.get(entry.player_id), entry)
      );
    }
  }

  const activeInjuriesMap = new Map<string, DigestMedicalCase[]>();
  for (const inj of (injuriesRes as any[]) || []) {
    if (!inj?.player_id) continue;
    const list = activeInjuriesMap.get(inj.player_id) || [];
    list.push(inj as DigestMedicalCase);
    activeInjuriesMap.set(inj.player_id, list);
  }

  const digest = buildCoachMorningDigest({
    teamName: team.name,
    dateStr,
    players: teamPlayers,
    wellnessMap,
    activeInjuriesMap,
    clubSettings,
  });

  return {
    teamPlayers,
    ...digest,
  };
}

/**
 * Внутрішня серверна функція відправки ранкового світлофора (Morning Digest) тренеру.
 * Використовується cron-джобом, Telegram-ботом та серверним екшеном після перевірки прав.
 */
export async function sendCoachMorningDigestInternal(params: {
  coachUserId: string;
  chatId?: string;
  targetDate?: string;
  clubId?: string;
  teamId?: string;
  deliveredKeys?: Set<string>;
}) {
  const supabase = createAdminClient();

  try {
    // 1. Отримуємо членство тренера та прив'язку
    let memberQuery = supabase
      .from("club_members")
      .select("club_id, role, team_id")
      .eq("user_id", params.coachUserId);
    if (params.clubId) {
      memberQuery = memberQuery.eq("club_id", params.clubId);
    }
    const { data: coachClubMember } = await memberQuery.limit(1).maybeSingle();

    if (!coachClubMember?.club_id) {
      return { success: false, error: "Тренер не прив'язаний до жодного клубу" };
    }
    const clubId = coachClubMember.club_id;
    const timezone = await getClubTimezone(clubId);
    const dateStr = params.targetDate || getClubDate(timezone);

    let chatId = params.chatId;
    if (!chatId) {
      const { data: binding } = await supabase
        .from("coach_telegram_bindings")
        .select("telegram_chat_id")
        .eq("coach_user_id", params.coachUserId)
        .eq("club_id", clubId)
        .eq("status", "active")
        .maybeSingle();

      chatId = binding?.telegram_chat_id;
    }

    if (!chatId) {
      return { success: false, error: "Тренер не підключений до Telegram" };
    }

    // 2. Знаходимо команди, призначені тренеру в межах його клубу
    const { data: assignments } = await supabase
      .from("coach_team_assignments")
      .select("team_id, teams ( id, name, club_id )")
      .eq("coach_user_id", params.coachUserId)
      .eq("club_id", clubId);

    let assignedTeams: { id: string; name: string }[] = [];
    let isAllTeamsFallback = false;
    if (assignments && assignments.length > 0) {
      assignedTeams = assignments
        .filter((a: any) => a.teams && a.teams.club_id === clubId)
        .map((a: any) => ({ id: a.teams.id, name: a.teams.name }));
    } else if (coachClubMember.team_id) {
      const { data: memberTeam } = await supabase
        .from("teams")
        .select("id, name")
        .eq("id", coachClubMember.team_id)
        .eq("club_id", clubId)
        .maybeSingle();

      if (memberTeam) {
        assignedTeams = [{ id: memberTeam.id, name: memberTeam.name }];
      }
    }

    if (
      assignedTeams.length === 0 &&
      (coachClubMember.role === "doctor" || coachClubMember.role === "admin")
    ) {
      const { data: clubTeams } = await supabase
        .from("teams")
        .select("id, name")
        .eq("club_id", clubId)
        .order("name", { ascending: true });

      if (clubTeams && clubTeams.length > 0) {
        assignedTeams = clubTeams.map((t: any) => ({ id: t.id, name: t.name }));
        isAllTeamsFallback = true;
      }
    }

    if (assignedTeams.length === 0) {
      return { success: false, error: "Тренеру не призначено жодної команди." };
    }

    if (params.teamId) {
      const matched = assignedTeams.filter((t) => t.id === params.teamId);
      if (matched.length > 0) {
        assignedTeams = matched;
      } else if (coachClubMember.role === "doctor" || coachClubMember.role === "admin") {
        const { data: specificTeam } = await supabase
          .from("teams")
          .select("id, name")
          .eq("id", params.teamId)
          .eq("club_id", clubId)
          .maybeSingle();
        if (specificTeam) {
          assignedTeams = [{ id: specificTeam.id, name: specificTeam.name }];
        }
      }
    }

    const { botToken } = await getClubTelegramConfig(clubId);
    if (!botToken) {
      return { success: false, error: "TELEGRAM_BOT_TOKEN не налаштовано" };
    }

    let sentCount = 0;

    // 3. Формуємо зведення для кожної команди
    for (const team of assignedTeams) {
      const dedupKey = `${clubId}:${team.id}:${String(chatId).trim()}`;
      if (params.deliveredKeys?.has(dedupKey)) {
        continue;
      }

      const { teamPlayers, htmlMessage, pendingGroup } = await loadTeamMorningDigest(
        supabase,
        { clubId, team, dateStr }
      );

      if (isAllTeamsFallback && teamPlayers.length === 0) {
        continue;
      }

      const inlineKeyboard: any[][] = [
        [
          { text: "🔄 Оновити дані", callback_data: `coach_refresh_digest:${team.id}` },
          { text: "⏱️ Записати тренування", callback_data: `coach_start_training:${team.id}` },
        ],
      ];

      if (pendingGroup.length > 0) {
        inlineKeyboard.push([
          { text: `📣 Нагадати не заповнившим (${pendingGroup.length})`, callback_data: `coach_remind_wellness:${team.id}` },
        ]);
      }

      inlineKeyboard.push([
        { text: "🏠 Головне меню", callback_data: "coach_main_menu" },
      ]);

      const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: htmlMessage,
          parse_mode: "HTML",
          reply_markup: { inline_keyboard: inlineKeyboard },
        }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        params.deliveredKeys?.add(dedupKey);
        sentCount++;
      }
    }

    return { success: true, sentCount };
  } catch (err: any) {
    return { success: false, error: err?.message || "Помилка відправки ранкового дайджесту" };
  }
}

/**
 * Надсилає ранковий звіт стану команд у закритий медичний Telegram-чат лікаря клубу.
 */
export async function sendClubMedicalMorningDigestInternal(params: {
  clubId: string;
  targetDate?: string;
  appUrl?: string;
  deliveredKeys?: Set<string>;
}) {
  try {
    const { botToken, medicalChatId } = await getClubMedicalTelegramConfig(params.clubId);
    if (!botToken || !medicalChatId) {
      return { success: true, sentCount: 0, skipped: true };
    }

    const supabase = createAdminClient();
    const timezone = await getClubTimezone(params.clubId);
    const dateStr = params.targetDate || getClubDate(timezone);

    const { data: teams } = await supabase
      .from("teams")
      .select("id, name")
      .eq("club_id", params.clubId)
      .order("name", { ascending: true });

    let replyMarkup:
      | { inline_keyboard: Array<Array<{ text: string; url: string }>> }
      | undefined;

    if (params.appUrl && /^https:\/\/.+/i.test(params.appUrl)) {
      try {
        const parsed = new URL(params.appUrl);
        if (parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
          replyMarkup = {
            inline_keyboard: [
              [
                {
                  text: "📊 Відкрити Готовність",
                  url: `${params.appUrl.replace(/\/+$/, "")}/readiness`,
                },
              ],
            ],
          };
        }
      } catch {}
    }

    let sentCount = 0;

    for (const team of teams || []) {
      const dedupKey = `${params.clubId}:${team.id}:${medicalChatId.trim()}`;
      if (params.deliveredKeys?.has(dedupKey)) {
        continue;
      }

      const { teamPlayers, htmlMessage } = await loadTeamMorningDigest(supabase, {
        clubId: params.clubId,
        team,
        dateStr,
      });

      if (teamPlayers.length === 0) {
        continue;
      }

      const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: medicalChatId,
          text: htmlMessage,
          parse_mode: "HTML",
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        }),
        signal: AbortSignal.timeout(15000),
      });

      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        params.deliveredKeys?.add(dedupKey);
        sentCount++;
      }
    }

    return { success: true, sentCount };
  } catch (err: any) {
    return {
      success: false,
      sentCount: 0,
      error: err?.message || "Помилка відправки ранкового дайджесту лікарю",
    };
  }
}

/**
 * Обробка покрокового збереження тренування в БД (workload_sessions + exposures)
 */
export async function finalizeCoachTrainingSession(
  coachUserId: string,
  chatId: string,
  draft: CoachTelegramSessionDraft,
  explicitClubId?: string
) {
  const supabase = createAdminClient();
  let memberQuery = supabase
    .from("club_members")
    .select("club_id, role, team_id")
    .eq("user_id", coachUserId);
  if (explicitClubId) {
    memberQuery = memberQuery.eq("club_id", explicitClubId);
  }
  const { data: coachClubMember } = await memberQuery.limit(1).maybeSingle();

  const clubId = coachClubMember?.club_id;
  const { botToken } = await getClubTelegramConfig(clubId);

  try {
    if (!clubId) {
      throw new Error("Користувача не знайдено у штабі клубу");
    }

    const timezone = await getClubTimezone(clubId);
    const targetDate = draft.date || getClubDate(timezone);
    const duration = draft.duration_minutes || 90;
    const rpe = (draft.rpe_score ?? 5) as RpeScore;
    const sessionType = draft.session_type || "training_team";

    const teamId = draft.team_id || coachClubMember.team_id;
    if (!teamId) {
      throw new Error("Не знайдено команду тренера");
    }

    const { data: teamRow } = await supabase
      .from("teams")
      .select("id, club_id")
      .eq("id", teamId)
      .eq("club_id", clubId)
      .maybeSingle();

    if (!teamRow) {
      throw new Error("Команда не належить вашому клубу");
    }

    if (coachClubMember.role === "coach") {
      const [assignmentsRes, profileRes] = await Promise.all([
        supabase
          .from("coach_team_assignments")
          .select("team_id")
          .eq("coach_user_id", coachUserId)
          .eq("club_id", clubId),
        supabase
          .from("profiles")
          .select("team_id")
          .eq("id", coachUserId)
          .maybeSingle(),
      ]);
      const allowedTeams = new Set(
        [
          ...(assignmentsRes.data || []).map((a: any) => a.team_id),
          coachClubMember.team_id,
          profileRes.data?.team_id,
        ].filter(Boolean)
      );
      if (!allowedTeams.has(teamId)) {
        throw new Error("Недостатньо прав доступу до цієї команди");
      }
    }

    const { data: players } = await supabase
      .from("players")
      .select("id, first_name, last_name, club_id")
      .eq("club_id", clubId)
      .eq("team_id", teamId)
      .is("archived_at", null);

    const teamPlayers = players || [];
    const teamSessionId = `tg_sess_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;

    const notesSummary = [
      draft.surface ? `Покриття: ${draft.surface}` : null,
      draft.incident === "injury" ? "⚠️ Зафіксовано травму на тренуванні" : "Без травм",
      draft.notes ? `Коментар тренера: ${draft.notes}` : null,
    ]
      .filter(Boolean)
      .join(" | ");

    const workloadRows = teamPlayers.map((player) => ({
      club_id: clubId,
      player_id: player.id,
      team_id: teamId,
      date: targetDate,
      duration_minutes: duration,
      rpe_score: rpe,
      coach_rpe: rpe,
      session_type: sessionType,
      team_session_id: teamSessionId,
      attendance_status: "present",
      notes: notesSummary,
    }));

    const exposureRows = teamPlayers.map((player) => ({
      club_id: clubId,
      player_id: player.id,
      team_id: teamId,
      date: targetDate,
      type: sessionType === "match" ? "match" : "training",
      exposure_type: sessionType === "match" ? "match" : "training",
      minutes: duration,
      workload_session_id: teamSessionId,
      notes: notesSummary,
    }));

    if (teamPlayers.length > 0) {
      await Promise.all([
        supabase.from("workload_sessions").insert(workloadRows),
        supabase.from("exposures").insert(exposureRows),
      ]);
    }

    await resetCoachSession(coachUserId, chatId);

    if (botToken) {
      const typeLabels: Record<string, string> = {
        training_team: "🏃 Командне тренування",
        match: "⚽ Офіційний матч",
        gym_strength: "🏋️ Силовий зал",
        recovery: "🧘 Відновлювальне заняття",
        individual_rehab: "🩹 Реабілітація",
      };

      const successText =
        `✅ *Тренування успішно зафіксовано!*\n\n` +
        `📌 *Тип:* ${typeLabels[sessionType] || sessionType}\n` +
        `⏱️ *Тривалість:* ${duration} хв\n` +
        `⚡ *Навантаження (RPE):* ${rpe}/10 (Об'єм: ${duration * rpe} AU)\n` +
        `👥 *Гравців у складі:* ${teamPlayers.length}\n` +
        (draft.surface ? `🌱 *Покриття:* ${draft.surface}\n` : "") +
        (draft.notes ? `📝 *Замітка:* ${draft.notes}\n` : "") +
        `\n_Дані автоматично синхронізовано з кабінетом аналітики та лікаря клубу._`;

      await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: successText,
          parse_mode: "Markdown",
          reply_markup: {
            inline_keyboard: [
              [{ text: "📋 Переглянути стан команди", callback_data: `coach_refresh_digest:${teamId}` }],
              [{ text: "🏠 Головне меню", callback_data: "coach_main_menu" }],
            ],
          },
        }),
        signal: AbortSignal.timeout(15000),
      });
    }

    return { success: true, teamSessionId, playersCount: teamPlayers.length };
  } catch (err: any) {
    if (botToken) {
      await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: `❌ Не вдалося зберегти тренування: ${err?.message || "Помилка"}. Будь ласка, спробуйте знову.`,
          reply_markup: {
            inline_keyboard: [[{ text: "🏠 Головне меню", callback_data: "coach_main_menu" }]],
          },
        }),
        signal: AbortSignal.timeout(15000),
      });
    }
    return { success: false, error: err?.message };
  }
}

export async function getCoachSession(coachUserId: string, chatId: string) {
  const supabase = createAdminClient();
  try {
    const { data } = await supabase
      .from("coach_telegram_sessions")
      .select("*")
      .eq("coach_user_id", coachUserId)
      .maybeSingle();

    if (data) {
      return {
        current_step: data.current_step,
        session_draft: (data.session_draft || {}) as CoachTelegramSessionDraft,
      };
    }
  } catch {}

  const mem = memoryCoachSessions.get(chatId);
  return mem || { current_step: "idle", session_draft: {} };
}

export async function updateCoachSession(
  coachUserId: string,
  chatId: string,
  step: string,
  draftUpdates: Partial<CoachTelegramSessionDraft>
) {
  const supabase = createAdminClient();
  const current = await getCoachSession(coachUserId, chatId);
  const updatedDraft = { ...current.session_draft, ...draftUpdates };

  try {
    await supabase.from("coach_telegram_sessions").upsert(
      {
        coach_user_id: coachUserId,
        telegram_chat_id: chatId,
        current_step: step,
        session_draft: updatedDraft,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "telegram_chat_id" }
    );
  } catch {}

  memoryCoachSessions.set(chatId, {
    current_step: step,
    session_draft: updatedDraft,
  });

  return { current_step: step, session_draft: updatedDraft };
}

export async function resetCoachSession(coachUserId: string, chatId: string) {
  const supabase = createAdminClient();
  try {
    await supabase
      .from("coach_telegram_sessions")
      .delete()
      .eq("telegram_chat_id", chatId);
  } catch {}

  memoryCoachSessions.delete(chatId);
}
