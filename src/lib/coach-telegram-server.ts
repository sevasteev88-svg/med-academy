import { createAdminClient } from "@/utils/supabase/admin";
import { getClubTelegramConfig } from "@/lib/club-telegram";
import { getClubMedicalTelegramConfig } from "@/lib/medical-telegram";
import { getClubDate, getClubHour, getClubTimezone, getPreviousDateStr } from "@/lib/club-timezone";
import { memoryCoachSessions } from "@/lib/coach-telegram-state";
import {
  buildCoachMorningDigest,
  mergeCoachDigestWellnessEntry,
  summarizeYesterdayTeamWorkload,
  type DigestMedicalCase,
  type DigestWellnessRecord,
} from "@/lib/coach-telegram-digest";
import { hasConsentBatch } from "@/lib/consents";
import { sendPostSessionRemindersInternal } from "@/lib/telegram-reminders-server";
import { getTeamTrainingRsvpsForDate } from "@/lib/training-rsvp-server";
import {
  resolveTeamTrainingAttendance,
  shouldSendImmediatePostSessionPush,
  type TrainingAttendanceInjury,
} from "@/lib/training-attendance-helper";
import type { TrainingRsvpRecord } from "@/types/training-rsvp";
import {
  buildTeamExposureRow,
  buildTelegramTrainingNotesSummary,
  buildWorkloadSessionRecord,
  extractExistingPlayerFeedback,
} from "@/lib/workload-session-utils";
import type { CoachTelegramSessionDraft } from "@/types/telegram";
import { SESSION_TYPE_UA, type PlayerSessionFeedback, type RpeScore } from "@/types/workload";
import {
  computeDoctorExamVasProgress,
  type DoctorExamVasPoint,
} from "@/lib/coach-restrictions";
import { loadActiveCoachRestrictionsMap } from "@/actions/coach-restrictions-action";
import {
  computeClubInjuryRisks,
  persistDailyRiskSnapshotsInternal,
} from "@/lib/injury-risk-server";
import {
  buildMedicalRiskMorningDigest,
  prepareMedicalDigestAiPrompt,
} from "@/lib/medical-risk-digest";
import { getPlayersConsentStatusBatch } from "@/lib/consents";
import { callAI } from "@/lib/ai";
import { getClubAIConfig, resolveCallAIOverrides } from "@/lib/ai/club-ai-config";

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
  const yesterdayDate = getPreviousDateStr(dateStr);

  const [weRes, wsRes, teamClubRes, injuriesRes, yesterdayWorkloadRes, restrictionsMap] = await Promise.all([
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
                "id, player_id, status, case_category, injury_type, location, side, date_of_injury, expected_return_date, osiics_code, vas_score, initial_vas_score, description"
              )
              .eq("club_id", clubId)
              .in("player_id", playerIds)
              .in("status", ["active", "rehabilitation"])
              .order("date_of_injury", { ascending: false });

            if (
              res.error &&
              (res.error.message?.includes("case_category") ||
                res.error.message?.includes("initial_vas_score"))
            ) {
              const fb = await supabase
                .from("injuries")
                .select(
                  "id, player_id, status, injury_type, location, side, date_of_injury, expected_return_date, osiics_code, vas_score, description"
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
    playerIds.length > 0
      ? (async () => {
          try {
            return await supabase
              .from("workload_sessions")
              .select("player_id, date, session_type, duration_minutes, rpe_score, notes, created_at")
              .in("player_id", playerIds)
              .eq("date", yesterdayDate);
          } catch {
            return { data: [] as any[] };
          }
        })()
      : Promise.resolve({ data: [] as any[] }),
    playerIds.length > 0
      ? loadActiveCoachRestrictionsMap({
          clubId,
          playerIds,
          targetDate: dateStr,
          forCoach: true,
        })
      : Promise.resolve(new Map()),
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

  const openInjuryIds = Array.from(
    new Set(((injuriesRes as any[]) || []).map((inj: any) => inj?.id).filter(Boolean))
  ) as string[];
  const examsByInjury = new Map<string, DoctorExamVasPoint[]>();
  if (openInjuryIds.length > 0) {
    try {
      const { data: exData } = await supabase
        .from("injury_examinations")
        .select("injury_id, date, vas_score, created_at")
        .eq("club_id", clubId)
        .in("injury_id", openInjuryIds)
        .order("date", { ascending: true })
        .order("created_at", { ascending: true });
      for (const row of exData || []) {
        const list = examsByInjury.get(row.injury_id) || [];
        list.push({
          date: row.date,
          vas_score: row.vas_score,
          created_at: row.created_at,
        });
        examsByInjury.set(row.injury_id, list);
      }
    } catch {}
  }

  const activeInjuriesMap = new Map<string, DigestMedicalCase[]>();
  for (const inj of (injuriesRes as any[]) || []) {
    if (!inj?.player_id) continue;
    const vas_progress = computeDoctorExamVasProgress({
      initialVasScore: inj.initial_vas_score ?? null,
      currentInjuryVas: inj.vas_score ?? null,
      exams: examsByInjury.get(inj.id) || [],
    });
    const list = activeInjuriesMap.get(inj.player_id) || [];
    list.push({ ...(inj as DigestMedicalCase), vas_progress });
    activeInjuriesMap.set(inj.player_id, list);
  }

  const yesterdayRpeSummary = summarizeYesterdayTeamWorkload({
    date: yesterdayDate,
    players: teamPlayers,
    workloadRows: (yesterdayWorkloadRes as any)?.data || [],
  });

  const digest = buildCoachMorningDigest({
    teamName: team.name,
    dateStr,
    players: teamPlayers,
    wellnessMap,
    activeInjuriesMap,
    restrictionsMap,
    clubSettings,
    yesterdayRpeSummary,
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
 * Надсилає окремий ранковий риск-дайджест у закритий медичний Telegram-чат лікаря клубу.
 * Використовує єдиний рушій ризику (ACWR, wearables HRV/RHR, тренд ВАШ, велнес Z-score, PHV, RPE),
 * кешує щоденні знімки в БД та за налаштуванням додає знеособлене ШІ-резюме.
 */
export async function sendClubMedicalMorningDigestInternal(params: {
  clubId: string;
  targetDate?: string;
  appUrl?: string;
  deliveredKeys?: Set<string>;
}) {
  try {
    const {
      botToken,
      medicalChatId,
      medicalDigestAiSummaryEnabled,
    } = await getClubMedicalTelegramConfig(params.clubId);
    if (!botToken || !medicalChatId) {
      return { success: true, sentCount: 0, skipped: true };
    }

    const dedupKey = `${params.clubId}:medical_risk_digest:${medicalChatId.trim()}`;
    if (params.deliveredKeys?.has(dedupKey)) {
      return { success: true, sentCount: 0, skipped: true };
    }

    const timezone = await getClubTimezone(params.clubId);
    const dateStr = params.targetDate || getClubDate(timezone);

    const riskResult = await computeClubInjuryRisks({
      clubId: params.clubId,
      targetDate: dateStr,
    });

    if (riskResult.assessments.length === 0) {
      return { success: true, sentCount: 0, skipped: true };
    }

    // Опціональне ШІ-резюме (лише якщо ввімкнено в налаштуваннях клубу та є гравці у зоні ризику)
    let aiSummaryText: string | null = null;
    const atRisk = riskResult.assessments.filter(
      (a) => a.riskLevel === "high" || a.riskLevel === "moderate"
    );

    if (medicalDigestAiSummaryEnabled && atRisk.length > 0) {
      try {
        const consentMap = await getPlayersConsentStatusBatch({
          playerIds: atRisk.map((a) => a.playerId),
          clubId: params.clubId,
          scope: "ai_processing",
        });
        const allowedAiPlayerIds = new Set<string>();
        for (const [pid, state] of consentMap.entries()) {
          if (state.allowed) allowedAiPlayerIds.add(pid);
        }

        const prepared = prepareMedicalDigestAiPrompt({
          assessments: riskResult.assessments,
          allowedAiPlayerIds,
          clubName: riskResult.clubName,
          dateStr,
        });

        if (prepared) {
          const clubAiConfig = await getClubAIConfig(params.clubId);
          const aiOverrides = resolveCallAIOverrides(clubAiConfig);
          const aiRes = await callAI({
            prompt: prepared.prompt,
            system: prepared.system,
            provider: aiOverrides.provider,
            model: aiOverrides.model,
            maxTokens: 600,
            thinkingLevel: "low",
          });
          if (aiRes.text && aiRes.text.trim()) {
            aiSummaryText = prepared.anonymizer.restoreText(aiRes.text.trim());
          }
        }
      } catch (aiErr: any) {
        console.warn(
          "[sendClubMedicalMorningDigestInternal] AI summary skipped:",
          aiErr?.message || aiErr
        );
      }
    }

    // Зберігаємо щоденні знімки ризику в БД (fail-safe)
    await persistDailyRiskSnapshotsInternal({
      clubId: params.clubId,
      snapshotDate: dateStr,
      assessments: riskResult.assessments,
      aiSummary: aiSummaryText,
    });

    const activeInjuriesCount = riskResult.activeInjuries.filter(
      (i) => i.status === "active"
    ).length;
    const rehabCount = riskResult.activeInjuries.filter(
      (i) => i.status === "rehabilitation"
    ).length;

    const assessmentById = new Map(
      riskResult.assessments.map((a) => [a.playerId, a])
    );
    const todayMs = Date.parse(`${dateStr}T00:00:00Z`);
    const overdueRtpItems = riskResult.activeInjuries
      .filter((i) => i.expected_return_date && i.expected_return_date < dateStr)
      .map((i) => {
        const pl = assessmentById.get(i.player_id);
        const expMs = Date.parse(`${i.expected_return_date}T00:00:00Z`);
        return {
          playerName: pl?.playerName || "Гравець",
          teamName: pl?.teamName || "Команда",
          daysOver: Math.max(1, Math.floor((todayMs - expMs) / 86400000)),
        };
      });

    const { messages } = buildMedicalRiskMorningDigest({
      clubName: riskResult.clubName,
      dateStr,
      assessments: riskResult.assessments,
      activeInjuriesCount,
      rehabCount,
      overdueRtpItems,
      aiSummaryText,
    });

    let replyMarkup:
      | { inline_keyboard: Array<Array<{ text: string; url: string }>> }
      | undefined;

    if (params.appUrl && /^https:\/\/.+/i.test(params.appUrl)) {
      try {
        const parsed = new URL(params.appUrl);
        if (parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
          const baseApp = params.appUrl.replace(/\/+$/, "");
          replyMarkup = {
            inline_keyboard: [
              [
                {
                  text: "📊 Відкрити Готовність",
                  url: `${baseApp}/team/readiness`,
                },
                {
                  text: "⏱️ Навантаження (ACWR)",
                  url: `${baseApp}/workload`,
                },
              ],
            ],
          };
        }
      } catch {}
    }

    let sentCount = 0;

    for (let idx = 0; idx < messages.length; idx++) {
      const isLast = idx === messages.length - 1;
      const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: medicalChatId,
          text: messages[idx],
          parse_mode: "HTML",
          ...(isLast && replyMarkup ? { reply_markup: replyMarkup } : {}),
        }),
        signal: AbortSignal.timeout(15000),
      });

      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        sentCount++;
      }
    }

    if (sentCount > 0) {
      params.deliveredKeys?.add(dedupKey);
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
  explicitClubId?: string,
  source: "telegram_bot" | "telegram_miniapp" = "telegram_bot"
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

    const assignedTeamIds = (assignmentsRes.data || [])
      .map((a: any) => a.team_id)
      .filter(Boolean) as string[];

    const teamId =
      draft.team_id ||
      coachClubMember.team_id ||
      assignedTeamIds[0] ||
      profileRes.data?.team_id ||
      null;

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
      const allowedTeams = new Set(
        [
          ...assignedTeamIds,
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
      .select("id, first_name, last_name, position, club_id, date_of_birth")
      .eq("club_id", clubId)
      .eq("team_id", teamId)
      .is("archived_at", null);

    const teamPlayers = players || [];
    const playerIds = teamPlayers.map((p) => p.id);
    const dobMap = new Map<string, string>();
    for (const p of teamPlayers) {
      if (p.date_of_birth) dobMap.set(p.id, p.date_of_birth);
    }

    const gpsConsentMap =
      playerIds.length > 0
        ? await hasConsentBatch(playerIds, "gps", clubId, dobMap)
        : new Map<string, boolean>();

    const eligiblePlayers = teamPlayers.filter(
      (p) => gpsConsentMap.get(p.id) !== false
    );
    const eligiblePlayerIds = eligiblePlayers.map((p) => p.id);

    const teamSessionId = `tg_sess_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const nowIso = new Date().toISOString();
    const notesSummary = buildTelegramTrainingNotesSummary(draft);

    const presentPlayerIds: string[] = [];
    let absentCount = 0;

    if (eligiblePlayers.length > 0) {
      const [rsvpMap, openInjuries, existingEntriesRes] = await Promise.all([
        getTeamTrainingRsvpsForDate({
          clubId,
          teamId,
          playerIds: eligiblePlayerIds,
          date: targetDate,
        }).catch(() => new Map<string, TrainingRsvpRecord>()),
        (async () => {
          try {
            const res = await supabase
              .from("injuries")
              .select(
                "id, player_id, status, case_category, injury_type, location, date_of_injury, expected_return_date, osiics_code, description, vas_score"
              )
              .eq("club_id", clubId)
              .in("player_id", eligiblePlayerIds)
              .in("status", ["active", "rehabilitation"])
              .order("date_of_injury", { ascending: false });

            if (res.error && res.error.message?.includes("case_category")) {
              const fb = await supabase
                .from("injuries")
                .select(
                  "id, player_id, status, injury_type, location, date_of_injury, expected_return_date, osiics_code, description, vas_score"
                )
                .eq("club_id", clubId)
                .in("player_id", eligiblePlayerIds)
                .in("status", ["active", "rehabilitation"])
                .order("date_of_injury", { ascending: false });
              return (fb.data ?? []) as TrainingAttendanceInjury[];
            }

            return (res.data ?? []) as TrainingAttendanceInjury[];
          } catch {
            return [] as TrainingAttendanceInjury[];
          }
        })(),
        (async () => {
          try {
            return await supabase
              .from("workload_sessions")
              .select("player_id, notes")
              .in("player_id", eligiblePlayerIds)
              .eq("date", targetDate);
          } catch {
            return { data: [] as any[] };
          }
        })(),
      ]);

      let rtpLogs: Array<{ injury_id?: string | null; note?: string | null }> = [];
      const openInjuryIds = openInjuries.map((inj) => inj.id).filter(Boolean);
      if (openInjuryIds.length > 0) {
        try {
          const { data: logs } = await supabase
            .from("injury_logs")
            .select("injury_id, note, created_at")
            .eq("club_id", clubId)
            .in("injury_id", openInjuryIds)
            .like("note", "[RTP_PHASE]%")
            .order("created_at", { ascending: false })
            .limit(300);
          rtpLogs = logs || [];
        } catch {}
      }

      const attendanceMap = resolveTeamTrainingAttendance({
        players: eligiblePlayers,
        injuries: openInjuries,
        rtpLogs,
        rsvpMap,
        targetDate,
      });

      const existingFeedbackMap = new Map<
        string,
        { playerRpe: RpeScore | null; playerFeedback: PlayerSessionFeedback | null }
      >();

      for (const entry of existingEntriesRes.data || []) {
        if (!entry.player_id) continue;
        const extracted = extractExistingPlayerFeedback(entry);
        if (extracted.playerRpe !== null || extracted.playerFeedback) {
          existingFeedbackMap.set(entry.player_id, extracted);
        }
      }

      try {
        await supabase
          .from("workload_sessions")
          .delete()
          .in("player_id", eligiblePlayerIds)
          .eq("date", targetDate);
      } catch {}

      const fullRows: any[] = [];
      const baseRows: any[] = [];

      for (const player of eligiblePlayers) {
        const decision = attendanceMap.get(player.id);
        const isAutoAbsent = Boolean(decision?.autoAbsent);
        const isPresent = !isAutoAbsent;

        if (isPresent) {
          presentPlayerIds.push(player.id);
        } else {
          absentCount++;
        }

        const playerDuration =
          isPresent &&
          decision?.availabilityStatus === "restricted" &&
          decision.maxMinutes &&
          decision.maxMinutes > 0
            ? Math.min(duration, decision.maxMinutes)
            : duration;

        const prev = existingFeedbackMap.get(player.id);
        const { fullRow, baseRow } = buildWorkloadSessionRecord({
          id: `tg_rpe_${Date.now()}_${player.id.slice(0, 4)}_${Math.random().toString(36).substring(2, 6)}`,
          clubId,
          teamId,
          teamSessionId,
          playerId: player.id,
          date: targetDate,
          sessionType,
          durationMinutes: isPresent ? playerDuration : 0,
          rpeScore: isPresent ? rpe : (0 as RpeScore),
          isPresent,
          absenceReason: isPresent ? null : decision?.absenceReason || "unspecified",
          fifa11Status: "none",
          sessionSource: source,
          notes: notesSummary,
          playerRpe: prev?.playerRpe ?? null,
          playerFeedback: prev?.playerFeedback ?? null,
          nowIso,
        });
        fullRows.push(fullRow);
        baseRows.push(baseRow);
      }

      const { error: wErr } = await supabase.from("workload_sessions").insert(fullRows as any);

      if (wErr) {
        const { error: baseErr } = await supabase.from("workload_sessions").insert(baseRows as any);

        if (baseErr) {
          throw new Error(`Помилка запису в БД: ${baseErr.message || wErr.message}`);
        }
      }
    }

    // Синхронізація командної експозиції у таблицю exposures (лише присутні)
    try {
      await supabase
        .from("exposures")
        .delete()
        .eq("club_id", clubId)
        .eq("team_id", teamId)
        .eq("date", targetDate);

      if (presentPlayerIds.length > 0) {
        const exposureRow = buildTeamExposureRow({
          clubId,
          teamId,
          date: targetDate,
          sessionType,
          minutes: duration,
          playersCount: presentPlayerIds.length,
          notes: notesSummary,
        });
        const { error: expErr } = await supabase.from("exposures").insert(exposureRow as any);
        if (expErr) {
          console.error("[finalizeCoachTrainingSession] exposures insert error:", expErr.message);
        }
      }
    } catch (expErr) {
      console.error("[finalizeCoachTrainingSession] exposures sync error:", expErr);
    }

    // Журнал аудиту дій
    try {
      await supabase.from("audit_log").insert({
        club_id: clubId,
        user_id: coachUserId,
        action: "create_team_training",
        entity: "workload_sessions",
        entity_id: teamSessionId,
        meta: {
          teamId,
          sessionType,
          date: targetDate,
          defaultMinutes: duration,
          defaultRpe: rpe,
          fifa11Status: "none",
          totalPlayers: teamPlayers.length,
          savedCount: eligiblePlayers.length,
          presentCount: presentPlayerIds.length,
          absentCount,
          source,
          surface: draft.surface || null,
          incident: draft.incident || "none",
        },
      });
    } catch (auditErr) {
      console.warn("[finalizeCoachTrainingSession] audit_log warning:", auditErr);
    }

    // Автоматичні Telegram-сповіщення присутнім гравцям та батькам (< 19 років)
    let telegramSentCount = 0;
    let telegramSentToPlayersCount = 0;
    let telegramSentToParentsCount = 0;
    const pushGuard = shouldSendImmediatePostSessionPush({
      targetDate,
      clubToday: getClubDate(timezone),
      clubHour: getClubHour(timezone),
      sessionSource: source,
    });

    if (presentPlayerIds.length > 0 && pushGuard.allowed) {
      try {
        const sessionTypeName =
          SESSION_TYPE_UA[sessionType]?.label || "Командне тренування";
        const tgRes = await sendPostSessionRemindersInternal({
          clubId,
          teamId,
          date: targetDate,
          sessionType: sessionTypeName,
          defaultMinutes: duration,
          playerIds: presentPlayerIds,
          includeParents: true,
          onlyPresent: true,
          triggerSource: source,
          triggeredByUserId: coachUserId,
        });
        if (tgRes.success) {
          telegramSentCount = tgRes.sentCount;
          telegramSentToPlayersCount = tgRes.sentToPlayersCount;
          telegramSentToParentsCount = tgRes.sentToParentsCount;
        }
      } catch (tgErr) {
        console.warn("[finalizeCoachTrainingSession] post-session reminders warning:", tgErr);
      }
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

      const tgLine =
        telegramSentCount > 0
          ? telegramSentToParentsCount > 0
            ? `📲 *Сповіщення:* надіслано ${telegramSentToPlayersCount} гравцям + ${telegramSentToParentsCount} батькам для оцінки навантаження\n`
            : `📲 *Сповіщення гравцям:* надіслано ${telegramSentToPlayersCount} футболістам для оцінки навантаження\n`
          : !pushGuard.allowed && presentPlayerIds.length > 0
          ? `⏰ _Нагадування гравцям надійде автоматично о 20:00 у день заняття._\n`
          : "";

      const successText =
        `✅ *Тренування успішно зафіксовано!*\n\n` +
        `📌 *Тип:* ${typeLabels[sessionType] || sessionType}\n` +
        `⏱️ *Тривалість:* ${duration} хв\n` +
        `⚡ *Навантаження (RPE):* ${rpe}/10 (Об'єм: ${duration * rpe} AU)\n` +
        `👥 *Присутніх:* ${presentPlayerIds.length}\n` +
        `🚫 *Відсутніх (травма/RSVP):* ${absentCount}\n` +
        tgLine +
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

    return {
      success: true,
      teamSessionId,
      playersCount: presentPlayerIds.length,
      presentCount: presentPlayerIds.length,
      absentCount,
      telegramSentCount,
    };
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
