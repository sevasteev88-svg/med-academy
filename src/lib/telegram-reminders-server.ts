import { createAdminClient } from "@/utils/supabase/admin";
import { DEFAULT_CLUB_ID } from "@/lib/auth";
import { getClubDate } from "@/lib/club-timezone";
import { sendClubMessage } from "@/lib/messaging-adapter";
import { logAudit } from "@/lib/audit";
import { calculatePlayerAge } from "@/lib/consent-constants";
import { isParentWellnessAllowedForAge } from "@/types/parent-portal";
import {
  buildPostSessionRpeInlineKeyboard,
  evaluateRpeDiscrepancy,
  formatMorningWellnessReminder,
  formatParentMorningWellnessReminder,
  formatParentPostSessionReminder,
  formatPostSessionReminder,
  memoryTelegramBindings,
} from "@/lib/telegram-auth";
import { formatMorningReminderMessage } from "@/lib/morning-reminder-summary";
import { extractExistingPlayerFeedback } from "@/lib/workload-session-utils";
import { filterPostSessionReminderTargets } from "@/lib/training-attendance-helper";
import { getTeamTrainingRsvpsForDate } from "@/lib/training-rsvp-server";
import { getClubTelegramConfig } from "@/lib/club-telegram";
import { sendClubMedicalChatAlert } from "@/lib/medical-telegram";
import {
  formatRpeOverloadCoachAlertHtml,
  formatRpeOverloadDoctorAlertHtml,
} from "@/lib/coach-telegram-digest";
import type { TrainingRsvpRecord } from "@/types/training-rsvp";

/**
 * Серверний внутрішній хелпер ранкових нагадувань «Заповни анкету самопочуття».
 * Викликається з cron-роуту, Telegram-бота або авторизованого Server Action.
 */
export async function sendMorningWellnessRemindersInternal(options?: {
  clubId?: string;
  teamId?: string;
  baseUrl?: string;
  triggerSource?: string;
  triggeredByUserId?: string | null;
}) {
  try {
    const supabase = createAdminClient();
    const baseUrl =
      options?.baseUrl ||
      process.env.NEXT_PUBLIC_APP_URL ||
      "https://med.fc-chornomorets.com";

    // Визначаємо clubId: явний, або з команди teamId, або фолбэк для legacy-крона
    let resolvedClubId = options?.clubId || "";
    if (!resolvedClubId && options?.teamId) {
      const { data: teamRow } = await supabase
        .from("teams")
        .select("club_id")
        .eq("id", options.teamId)
        .maybeSingle();
      if (teamRow?.club_id) {
        resolvedClubId = teamRow.club_id;
      }
    }
    if (!resolvedClubId) {
      resolvedClubId = DEFAULT_CLUB_ID;
    }

    // 1–3. Паралельно отримуємо клубні налаштування, активних гравців, Telegram-прив'язки та батьків
    let playersQuery = supabase
      .from("players")
      .select("id, first_name, last_name, date_of_birth, team_id, club_id")
      .eq("club_id", resolvedClubId)
      .is("archived_at", null);

    if (options?.teamId) {
      playersQuery = playersQuery.eq("team_id", options.teamId);
    }

    const [clubRes, teamPlayersRes, tableBindingsRes, guardiansRes] = await Promise.all([
      supabase
        .from("clubs")
        .select("id, name, settings")
        .eq("id", resolvedClubId)
        .maybeSingle(),
      playersQuery,
      supabase
        .from("player_telegram_bindings")
        .select("player_id, telegram_chat_id, status")
        .eq("club_id", resolvedClubId)
        .eq("status", "active"),
      supabase
        .from("guardians")
        .select("player_id, telegram_chat_id")
        .eq("club_id", resolvedClubId)
        .not("telegram_chat_id", "is", null),
    ]);

    const club = clubRes.data;
    const clubSettings = (club?.settings as any) || {};
    const clubBindings = clubSettings.telegram_bindings || {};
    const parentClubBindings = clubSettings.parent_telegram_bindings || {};
    const store = clubSettings.wellness_entries_store || {};
    const today = getClubDate(clubSettings.timezone || "Europe/Kyiv");

    const playersList = teamPlayersRes.data || [];
    const totalPlayers = playersList.length;
    const playerIds = playersList.map((p) => p.id);

    const tableBindingsMap = new Map<string, string[]>();
    for (const b of tableBindingsRes.data || []) {
      if (b.player_id && b.telegram_chat_id) {
        const list = tableBindingsMap.get(b.player_id) || [];
        const cId = String(b.telegram_chat_id).trim();
        if (!list.includes(cId)) list.push(cId);
        tableBindingsMap.set(b.player_id, list);
      }
    }

    const guardianChatsByPlayer = new Map<string, string[]>();
    for (const g of guardiansRes.data || []) {
      if (g.player_id && g.telegram_chat_id) {
        const list = guardianChatsByPlayer.get(g.player_id) || [];
        const cId = String(g.telegram_chat_id).trim();
        if (!list.includes(cId)) list.push(cId);
        guardianChatsByPlayer.set(g.player_id, list);
      }
    }

    // 4. Отримуємо список тих, хто вже заповнив сьогодні анкету (паралельно з обох таблиць та JSON-store)
    const filledPlayerIds = new Set<string>();

    if (playerIds.length > 0) {
      const [todayEntriesRes, todaySurveysRes] = await Promise.all([
        (async () => {
          try {
            return await supabase
              .from("wellness_entries")
              .select("player_id")
              .eq("date", today)
              .in("player_id", playerIds);
          } catch {
            return { data: [] as any[] };
          }
        })(),
        (async () => {
          try {
            return await supabase
              .from("wellness_surveys")
              .select("player_id")
              .eq("date", today)
              .in("player_id", playerIds);
          } catch {
            return { data: [] as any[] };
          }
        })(),
      ]);

      for (const e of todayEntriesRes.data || []) {
        if (e.player_id) filledPlayerIds.add(e.player_id);
      }
      for (const s of todaySurveysRes.data || []) {
        if (s.player_id) filledPlayerIds.add(s.player_id);
      }
    }

    for (const k of Object.keys(store)) {
      if (k.endsWith(`_${today}`)) {
        const pId = k.slice(0, k.indexOf(`_${today}`));
        if (pId) filledPlayerIds.add(pId);
      }
    }

    const skippedCount = playersList.filter((p) => filledPlayerIds.has(p.id)).length;
    const notFilledPlayers = playersList.filter((p) => !filledPlayerIds.has(p.id));
    const notFilledCount = notFilledPlayers.length;

    if (notFilledCount === 0) {
      try {
        await logAudit({
          allowPublic: true,
          clubId: resolvedClubId,
          userId: options?.triggeredByUserId ?? null,
          action: "telegram_morning_wellness_reminder",
          entity: "telegram_reminder",
          entityId: `${options?.teamId || resolvedClubId}_${today}`,
          meta: {
            triggerSource: options?.triggerSource || "manual_button",
            date: today,
            teamId: options?.teamId || null,
            deliveryMode: "none",
            totalPlayers,
            notFilledCount: 0,
            skippedAlreadyFilled: skippedCount,
            targetedPlayerChats: 0,
            targetedParentChats: 0,
            deliveredToPlayers: 0,
            deliveredToParents: 0,
            remindedPlayersCount: 0,
            totalDelivered: 0,
            stubbedCount: 0,
            failedCount: 0,
            unboundCount: 0,
            sampleErrors: [],
          },
        });
      } catch {}

      return {
        success: true,
        sentCount: 0,
        remindedPlayersCount: 0,
        sentToPlayersCount: 0,
        sentToParentsCount: 0,
        totalMessagesSent: 0,
        notFilledCount: 0,
        skippedCount,
        unboundCount: 0,
        failedCount: 0,
        stubbedCount: 0,
        deliveryMode: "none" as const,
        totalPlayers,
        message: formatMorningReminderMessage({
          totalPlayers,
          notFilledCount: 0,
          skippedCount,
          remindedPlayersCount: 0,
          sentToPlayersCount: 0,
          sentToParentsCount: 0,
          totalMessagesSent: 0,
          unboundCount: 0,
          failedCount: 0,
        }),
      };
    }

    // 5. Визначаємо активні прив'язки тільки для незаповнивших гравців та їхніх батьків (< 19 років)
    const toSend: Array<{
      player_id: string;
      telegram_chat_id: string;
      first_name?: string;
    }> = [];
    const parentReminders: Array<{
      player_id: string;
      telegram_chat_id: string;
      first_name?: string;
    }> = [];

    let unboundCount = 0;

    for (const p of notFilledPlayers) {
      const playerChatIds = new Set<string>();
      const fromClub = clubBindings[p.id];
      if (fromClub?.status === "active" && fromClub.chatId) {
        playerChatIds.add(String(fromClub.chatId).trim());
      }
      for (const tChatId of tableBindingsMap.get(p.id) || []) {
        playerChatIds.add(tChatId);
      }
      for (const mem of memoryTelegramBindings.values()) {
        if (mem.player_id === p.id && mem.status === "active" && mem.telegram_chat_id) {
          playerChatIds.add(String(mem.telegram_chat_id).trim());
        }
      }

      for (const chatId of playerChatIds) {
        toSend.push({
          player_id: p.id,
          telegram_chat_id: chatId,
          first_name: p.first_name,
        });
      }

      // Для гравців до 19 років також готуємо делікатне нагадування батькам, якщо ще не заповнено
      const parentChatIds = new Set<string>();
      const age = p.date_of_birth ? calculatePlayerAge(p.date_of_birth) : 20;
      if (isParentWellnessAllowedForAge(age)) {
        const storedList = parentClubBindings[p.id];
        if (Array.isArray(storedList)) {
          for (const item of storedList) {
            if (item?.status === "active" && item?.chatId) {
              const cId = String(item.chatId).trim();
              if (!playerChatIds.has(cId)) parentChatIds.add(cId);
            }
          }
        }
        for (const gChatId of guardianChatsByPlayer.get(p.id) || []) {
          if (!playerChatIds.has(gChatId)) parentChatIds.add(gChatId);
        }
        for (const chatId of parentChatIds) {
          parentReminders.push({
            player_id: p.id,
            telegram_chat_id: chatId,
            first_name: p.first_name,
          });
        }
      }

      if (playerChatIds.size === 0 && parentChatIds.size === 0) {
        unboundCount++;
      }
    }

    if (toSend.length === 0 && parentReminders.length === 0) {
      try {
        await logAudit({
          allowPublic: true,
          clubId: resolvedClubId,
          userId: options?.triggeredByUserId ?? null,
          action: "telegram_morning_wellness_reminder",
          entity: "telegram_reminder",
          entityId: `${options?.teamId || resolvedClubId}_${today}`,
          meta: {
            triggerSource: options?.triggerSource || "manual_button",
            date: today,
            teamId: options?.teamId || null,
            deliveryMode: "none",
            totalPlayers,
            notFilledCount,
            skippedAlreadyFilled: skippedCount,
            targetedPlayerChats: 0,
            targetedParentChats: 0,
            deliveredToPlayers: 0,
            deliveredToParents: 0,
            remindedPlayersCount: 0,
            totalDelivered: 0,
            stubbedCount: 0,
            failedCount: 0,
            unboundCount,
            sampleErrors: [],
          },
        });
      } catch {}

      return {
        success: true,
        sentCount: 0,
        remindedPlayersCount: 0,
        sentToPlayersCount: 0,
        sentToParentsCount: 0,
        totalMessagesSent: 0,
        notFilledCount,
        skippedCount,
        unboundCount,
        failedCount: 0,
        stubbedCount: 0,
        deliveryMode: "none" as const,
        totalPlayers,
        message: formatMorningReminderMessage({
          totalPlayers,
          notFilledCount,
          skippedCount,
          remindedPlayersCount: 0,
          sentToPlayersCount: 0,
          sentToParentsCount: 0,
          totalMessagesSent: 0,
          unboundCount,
          failedCount: 0,
        }),
      };
    }

    const remindedPlayerIds = new Set<string>();
    const sentPlayerIds = new Set<string>();
    let sentToParentsCount = 0;
    let totalMessagesSent = 0;
    let stubbedCount = 0;
    let deliveryFailedMessages = 0;
    const sampleErrorsSet = new Set<string>();

    const recordError = (err: unknown) => {
      if (sampleErrorsSet.size >= 5) return;
      const raw = err instanceof Error ? err.message : String(err || "Unknown error");
      const concise = raw.trim().slice(0, 140);
      if (concise) sampleErrorsSet.add(concise);
    };

    const CHUNK_SIZE = 5;
    for (let i = 0; i < toSend.length; i += CHUNK_SIZE) {
      const chunk = toSend.slice(i, i + CHUNK_SIZE);
      const settled = await Promise.allSettled(
        chunk.map((b) => {
          const reminderText = formatMorningWellnessReminder({
            playerName: b.first_name,
            clubName: club?.name || undefined,
            wellnessUrl: `${baseUrl}/rehab-portal`,
          });
          return sendClubMessage({
            clubId: resolvedClubId,
            channel: "telegram",
            recipient: b.telegram_chat_id,
            text: reminderText,
          });
        })
      );
      settled.forEach((res, idx) => {
        if (res.status === "fulfilled" && res.value.success && !res.value.isStub) {
          sentPlayerIds.add(chunk[idx].player_id);
          remindedPlayerIds.add(chunk[idx].player_id);
          totalMessagesSent++;
        } else if (res.status === "fulfilled" && res.value.isStub) {
          stubbedCount++;
        } else {
          deliveryFailedMessages++;
          recordError(res.status === "rejected" ? res.reason : res.value.error);
        }
      });
    }

    for (let i = 0; i < parentReminders.length; i += CHUNK_SIZE) {
      const chunk = parentReminders.slice(i, i + CHUNK_SIZE);
      const settled = await Promise.allSettled(
        chunk.map((b) => {
          const reminderText = formatParentMorningWellnessReminder({
            playerName: b.first_name,
            clubName: club?.name || undefined,
            parentPortalUrl: `${baseUrl}/parent`,
          });
          return sendClubMessage({
            clubId: resolvedClubId,
            channel: "telegram",
            recipient: b.telegram_chat_id,
            text: reminderText,
          });
        })
      );
      settled.forEach((res, idx) => {
        if (res.status === "fulfilled" && res.value.success && !res.value.isStub) {
          remindedPlayerIds.add(chunk[idx].player_id);
          sentToParentsCount++;
          totalMessagesSent++;
        } else if (res.status === "fulfilled" && res.value.isStub) {
          stubbedCount++;
        } else {
          deliveryFailedMessages++;
          recordError(res.status === "rejected" ? res.reason : res.value.error);
        }
      });
    }

    const remindedPlayersCount = remindedPlayerIds.size;
    const sentToPlayersCount = sentPlayerIds.size;
    const failedCount = Math.max(0, notFilledCount - unboundCount - remindedPlayersCount);
    const sentCount = remindedPlayersCount;
    const deliveryMode: "live" | "stub" | "mixed" | "none" =
      totalMessagesSent > 0 && stubbedCount > 0
        ? "mixed"
        : totalMessagesSent > 0
        ? "live"
        : stubbedCount > 0
        ? "stub"
        : "none";

    try {
      await logAudit({
        allowPublic: true,
        clubId: resolvedClubId,
        userId: options?.triggeredByUserId ?? null,
        action: "telegram_morning_wellness_reminder",
        entity: "telegram_reminder",
        entityId: `${options?.teamId || resolvedClubId}_${today}`,
        meta: {
          triggerSource: options?.triggerSource || "manual_button",
          date: today,
          teamId: options?.teamId || null,
          deliveryMode,
          totalPlayers,
          notFilledCount,
          skippedAlreadyFilled: skippedCount,
          targetedPlayerChats: toSend.length,
          targetedParentChats: parentReminders.length,
          deliveredToPlayers: sentToPlayersCount,
          deliveredToParents: sentToParentsCount,
          remindedPlayersCount,
          totalDelivered: totalMessagesSent,
          stubbedCount,
          failedCount,
          deliveryFailedMessages,
          unboundCount,
          sampleErrors: Array.from(sampleErrorsSet),
        },
      });
    } catch {}

    const resultMsg = formatMorningReminderMessage({
      totalPlayers,
      notFilledCount,
      skippedCount,
      remindedPlayersCount,
      sentToPlayersCount,
      sentToParentsCount,
      totalMessagesSent,
      unboundCount,
      failedCount,
    });

    return {
      success: true,
      sentCount,
      remindedPlayersCount,
      sentToPlayersCount,
      sentToParentsCount,
      totalMessagesSent,
      notFilledCount,
      skippedCount,
      unboundCount,
      failedCount,
      stubbedCount,
      deliveryMode,
      totalPlayers,
      message: resultMsg,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Помилка відправки нагадувань",
    };
  }
}

/**
 * Серверний внутрішній хелпер сповіщень футболістам після збереження тренування або матчу.
 */
export async function sendPostSessionRemindersInternal(options: {
  clubId?: string;
  teamId: string;
  date?: string;
  sessionType?: string;
  defaultMinutes?: number;
  playerIds?: string[];
  includeParents?: boolean;
  onlyPresent?: boolean;
  baseUrl?: string;
  triggerSource?: string;
  triggeredByUserId?: string | null;
}) {
  try {
    const supabase = createAdminClient();
    const baseUrl =
      options.baseUrl ||
      process.env.NEXT_PUBLIC_APP_URL ||
      "https://med-academy-alpha.vercel.app";
    const includeParents = options.includeParents !== false;
    const onlyPresent = options.onlyPresent !== false;

    let resolvedClubId = options.clubId || "";
    if (!resolvedClubId && options.teamId) {
      const { data: teamRow } = await supabase
        .from("teams")
        .select("club_id")
        .eq("id", options.teamId)
        .maybeSingle();
      if (teamRow?.club_id) {
        resolvedClubId = teamRow.club_id;
      }
    }
    if (!resolvedClubId) {
      resolvedClubId = DEFAULT_CLUB_ID;
    }

    // 1–3. Паралельно отримуємо клубні налаштування, гравців команди та активні прив'язки Telegram
    let playersQuery = supabase
      .from("players")
      .select("id, first_name, last_name, date_of_birth, team_id, portal_token")
      .eq("club_id", resolvedClubId)
      .eq("team_id", options.teamId)
      .is("archived_at", null);

    if (options.playerIds && options.playerIds.length > 0) {
      playersQuery = playersQuery.in("id", options.playerIds);
    }

    const [clubRes, playersRes, tableBindingsRes, guardiansRes] = await Promise.all([
      supabase
        .from("clubs")
        .select("id, name, settings")
        .eq("id", resolvedClubId)
        .maybeSingle(),
      playersQuery,
      supabase
        .from("player_telegram_bindings")
        .select("player_id, telegram_chat_id, status")
        .eq("club_id", resolvedClubId)
        .eq("status", "active"),
      includeParents
        ? supabase
            .from("guardians")
            .select("player_id, telegram_chat_id")
            .eq("club_id", resolvedClubId)
            .not("telegram_chat_id", "is", null)
        : Promise.resolve({ data: [] as any[] }),
    ]);

    const club = clubRes.data;
    const clubSettings = (club?.settings as any) || {};
    const clubBindings = clubSettings.telegram_bindings || {};
    const parentClubBindings = clubSettings.parent_telegram_bindings || {};
    const clubName = club?.name || "Академія";
    const today = options.date || getClubDate(clubSettings.timezone || "Europe/Kyiv");

    const playersList = playersRes.data || [];
    const targetPlayerIds = playersList.map((p) => p.id);

    const tableBindingsMap = new Map<string, string[]>();
    for (const b of tableBindingsRes.data || []) {
      if (b.player_id && b.telegram_chat_id) {
        const list = tableBindingsMap.get(b.player_id) || [];
        const cId = String(b.telegram_chat_id).trim();
        if (!list.includes(cId)) list.push(cId);
        tableBindingsMap.set(b.player_id, list);
      }
    }

    const guardianChatsByPlayer = new Map<string, string[]>();
    for (const g of guardiansRes.data || []) {
      if (g.player_id && g.telegram_chat_id) {
        const list = guardianChatsByPlayer.get(g.player_id) || [];
        const cId = String(g.telegram_chat_id).trim();
        if (!list.includes(cId)) list.push(cId);
        guardianChatsByPlayer.set(g.player_id, list);
      }
    }

    // 4. Отримуємо workload_sessions та RSVP за дату паралельно
    let workloadRows: any[] = [];
    let rsvpMap = new Map<string, TrainingRsvpRecord>();
    if (targetPlayerIds.length > 0) {
      const [wSessionsRes, fetchedRsvps] = await Promise.all([
        (async () => {
          try {
            return await supabase
              .from("workload_sessions")
              .select("player_id, duration_minutes, notes, created_at")
              .eq("date", today)
              .in("player_id", targetPlayerIds);
          } catch {
            return { data: [] as any[] };
          }
        })(),
        onlyPresent
          ? getTeamTrainingRsvpsForDate({
              clubId: resolvedClubId,
              teamId: options.teamId,
              playerIds: targetPlayerIds,
              date: today,
            }).catch(() => new Map<string, TrainingRsvpRecord>())
          : Promise.resolve(new Map<string, TrainingRsvpRecord>()),
      ]);

      workloadRows = wSessionsRes.data || [];
      rsvpMap = fetchedRsvps;
    }

    // Гарантуємо сумісність перевірки вилучення player_rpe через extractExistingPlayerFeedback
    const alreadyEvaluated = new Set<string>();
    for (const w of workloadRows) {
      const { playerRpe } = extractExistingPlayerFeedback(w);
      if (playerRpe !== null && playerRpe !== undefined) {
        alreadyEvaluated.add(w.player_id);
      }
    }

    const { eligiblePlayers, skippedAlreadyRatedIds, skippedAbsentIds } =
      filterPostSessionReminderTargets({
        players: playersList,
        workloadRows,
        rsvpMap,
        onlyPresent,
      });

    let sentToPlayersCount = 0;
    let sentToParentsCount = 0;
    let unboundCount = 0;
    const skippedCount =
      Math.max(skippedAlreadyRatedIds.length, alreadyEvaluated.size > 0 ? skippedAlreadyRatedIds.length : 0) +
      skippedAbsentIds.length;

    const sessionTypeTitle = options.sessionType || "Командне тренування";
    const duration = options.defaultMinutes || 75;
    const toSend: Array<{ player: (typeof playersList)[number]; chatId: string }> = [];
    const parentToSend: Array<{ player: (typeof playersList)[number]; chatId: string }> = [];

    for (const p of eligiblePlayers) {
      const playerChatIds = new Set<string>();
      if (clubBindings[p.id]?.status === "active" && clubBindings[p.id]?.chatId) {
        playerChatIds.add(String(clubBindings[p.id].chatId).trim());
      }
      for (const tChatId of tableBindingsMap.get(p.id) || []) {
        playerChatIds.add(tChatId);
      }
      for (const mem of memoryTelegramBindings.values()) {
        if (mem.player_id === p.id && mem.status === "active" && mem.telegram_chat_id) {
          playerChatIds.add(String(mem.telegram_chat_id).trim());
        }
      }

      for (const chatId of playerChatIds) {
        toSend.push({ player: p, chatId });
      }

      const parentChatIds = new Set<string>();
      if (includeParents) {
        const age = p.date_of_birth ? calculatePlayerAge(p.date_of_birth) : 20;
        if (isParentWellnessAllowedForAge(age)) {
          const storedList = parentClubBindings[p.id];
          if (Array.isArray(storedList)) {
            for (const item of storedList) {
              if (item?.status === "active" && item?.chatId) {
                const cId = String(item.chatId).trim();
                if (!playerChatIds.has(cId)) parentChatIds.add(cId);
              }
            }
          }
          for (const gChatId of guardianChatsByPlayer.get(p.id) || []) {
            if (!playerChatIds.has(gChatId)) parentChatIds.add(gChatId);
          }
          for (const chatId of parentChatIds) {
            parentToSend.push({ player: p, chatId });
          }
        }
      }

      if (playerChatIds.size === 0 && parentChatIds.size === 0) {
        unboundCount++;
      }
    }

    let stubbedCount = 0;
    let failedCount = 0;
    const sampleErrorsSet = new Set<string>();
    const recordError = (err: unknown) => {
      if (sampleErrorsSet.size >= 5) return;
      const raw = err instanceof Error ? err.message : String(err || "Unknown error");
      const concise = raw.trim().slice(0, 140);
      if (concise) sampleErrorsSet.add(concise);
    };

    const CHUNK_SIZE = 5;
    for (let i = 0; i < toSend.length; i += CHUNK_SIZE) {
      const chunk = toSend.slice(i, i + CHUNK_SIZE);
      const settled = await Promise.allSettled(
        chunk.map(({ player: p, chatId }) => {
          const portalUrl = p.portal_token
            ? `${baseUrl}/rehab-portal?token=${p.portal_token}`
            : `${baseUrl}/rehab-portal`;

          const msgText = formatPostSessionReminder({
            playerName: p.first_name,
            clubName,
            sessionType: sessionTypeTitle,
            durationMinutes: duration,
            date: today,
            portalUrl,
          });

          const replyMarkup = buildPostSessionRpeInlineKeyboard({
            date: today,
            portalUrl,
          });

          return sendClubMessage({
            clubId: club?.id || resolvedClubId,
            channel: "telegram",
            recipient: chatId,
            text: msgText,
            parseMode: "Markdown",
            replyMarkup,
          });
        })
      );
      for (const res of settled) {
        if (res.status === "fulfilled" && res.value.success && !res.value.isStub) {
          sentToPlayersCount++;
        } else if (res.status === "fulfilled" && res.value.isStub) {
          stubbedCount++;
        } else {
          failedCount++;
          recordError(res.status === "rejected" ? res.reason : res.value.error);
        }
      }
    }

    for (let i = 0; i < parentToSend.length; i += CHUNK_SIZE) {
      const chunk = parentToSend.slice(i, i + CHUNK_SIZE);
      const settled = await Promise.allSettled(
        chunk.map(({ player: p, chatId }) => {
          const msgText = formatParentPostSessionReminder({
            playerName: p.first_name,
            clubName,
            sessionType: sessionTypeTitle,
            durationMinutes: duration,
            date: today,
            parentPortalUrl: `${baseUrl}/parent`,
          });

          return sendClubMessage({
            clubId: club?.id || resolvedClubId,
            channel: "telegram",
            recipient: chatId,
            text: msgText,
          });
        })
      );
      for (const res of settled) {
        if (res.status === "fulfilled" && res.value.success && !res.value.isStub) {
          sentToParentsCount++;
        } else if (res.status === "fulfilled" && res.value.isStub) {
          stubbedCount++;
        } else {
          failedCount++;
          recordError(res.status === "rejected" ? res.reason : res.value.error);
        }
      }
    }

    const sentCount = sentToPlayersCount + sentToParentsCount;
    const deliveryMode: "live" | "stub" | "mixed" | "none" =
      sentCount > 0 && stubbedCount > 0
        ? "mixed"
        : sentCount > 0
        ? "live"
        : stubbedCount > 0
        ? "stub"
        : "none";

    try {
      await logAudit({
        allowPublic: true,
        clubId: club?.id || resolvedClubId,
        userId: options.triggeredByUserId ?? null,
        action: "telegram_post_session_reminder",
        entity: "telegram_reminder",
        entityId: `${options.teamId}_${today}`,
        meta: {
          triggerSource: options.triggerSource || "manual_button",
          date: today,
          teamId: options.teamId,
          sessionType: sessionTypeTitle,
          durationMinutes: duration,
          includeParents,
          deliveryMode,
          totalPlayers: playersList.length,
          eligiblePlayersCount: eligiblePlayers.length,
          skippedAlreadyRated: skippedAlreadyRatedIds.length,
          skippedAbsent: skippedAbsentIds.length,
          targetedPlayerChats: toSend.length,
          targetedParentChats: parentToSend.length,
          deliveredToPlayers: sentToPlayersCount,
          deliveredToParents: sentToParentsCount,
          totalDelivered: sentCount,
          stubbedCount,
          failedCount,
          unboundCount,
          sampleErrors: Array.from(sampleErrorsSet),
        },
      });
    } catch {}

    return {
      success: true,
      sentCount,
      sentToPlayersCount,
      sentToParentsCount,
      skippedCount,
      unboundCount,
      failedCount,
      stubbedCount,
      deliveryMode,
      totalPlayers: playersList.length,
    };
  } catch (err: any) {
    return {
      success: false,
      sentCount: 0,
      sentToPlayersCount: 0,
      sentToParentsCount: 0,
      skippedCount: 0,
      unboundCount: 0,
      failedCount: 0,
      stubbedCount: 0,
      deliveryMode: "none" as const,
      totalPlayers: 0,
      error: err?.message || "Помилка відправки Telegram-сповіщень",
    };
  }
}

/**
 * Миттєвий алерт тренерам команди (та в мед-чат лікаря при скаргах/забоях),
 * коли гравець відчув тренування значно важче за план (playerRpe - coachRpe >= 3).
 * Fail-safe: ніколи не кидає помилок і не блокує збереження оцінки.
 */
export async function notifyRpeOverloadDiscrepancyInternal(params: {
  clubId: string;
  teamId?: string | null;
  playerId: string;
  playerName?: string | null;
  teamName?: string | null;
  date: string;
  coachRpe: number | null | undefined;
  playerRpe: number;
  sessionType?: string;
  hasContusion?: boolean;
  sorenessLocations?: string[];
  notes?: string;
}): Promise<{ sentToCoaches: number; sentToDoctor: boolean; skipped?: boolean }> {
  try {
    const evaluation = evaluateRpeDiscrepancy(params.coachRpe, params.playerRpe);
    if (!evaluation.isOverloadAlert || evaluation.coachRpe === null) {
      return { sentToCoaches: 0, sentToDoctor: false, skipped: true };
    }

    const supabase = createAdminClient();
    let playerName = params.playerName?.trim() || "";
    let teamId = params.teamId || null;
    let teamName = params.teamName?.trim() || "";

    if (!playerName || !teamId || !teamName) {
      const { data: playerRow } = await supabase
        .from("players")
        .select("first_name, last_name, team_id, teams(name)")
        .eq("id", params.playerId)
        .maybeSingle();

      if (playerRow) {
        if (!playerName) {
          playerName =
            `${(playerRow as any).last_name || ""} ${(playerRow as any).first_name || ""}`.trim() ||
            "Гравець";
        }
        if (!teamId && (playerRow as any).team_id) {
          teamId = (playerRow as any).team_id;
        }
        if (!teamName && (playerRow as any).teams?.name) {
          teamName = (playerRow as any).teams.name;
        }
      }
    }

    if (!playerName) playerName = "Гравець";

    let sentToCoaches = 0;
    const { botToken } = await getClubTelegramConfig(params.clubId);

    if (botToken && teamId) {
      const [assignmentsRes, memberCoachesRes, bindingsRes] = await Promise.all([
        supabase
          .from("coach_team_assignments")
          .select("coach_user_id")
          .eq("club_id", params.clubId)
          .eq("team_id", teamId),
        supabase
          .from("club_members")
          .select("user_id")
          .eq("club_id", params.clubId)
          .eq("team_id", teamId)
          .eq("role", "coach"),
        supabase
          .from("coach_telegram_bindings")
          .select("coach_user_id, telegram_chat_id")
          .eq("club_id", params.clubId)
          .eq("status", "active"),
      ]);

      const coachUserIds = new Set<string>();
      for (const a of assignmentsRes.data || []) {
        if ((a as any).coach_user_id) coachUserIds.add((a as any).coach_user_id);
      }
      for (const m of memberCoachesRes.data || []) {
        if ((m as any).user_id) coachUserIds.add((m as any).user_id);
      }

      const coachChatIds = Array.from(
        new Set(
          (bindingsRes.data || [])
            .filter(
              (b: any) =>
                b.telegram_chat_id && coachUserIds.has(String(b.coach_user_id || ""))
            )
            .map((b: any) => String(b.telegram_chat_id).trim())
        )
      );

      if (coachChatIds.length > 0) {
        const coachHtml = formatRpeOverloadCoachAlertHtml({
          playerName,
          teamName,
          date: params.date,
          coachRpe: evaluation.coachRpe,
          playerRpe: params.playerRpe,
        });

        const settled = await Promise.allSettled(
          coachChatIds.map((chatId) =>
            fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                chat_id: chatId,
                text: coachHtml,
                parse_mode: "HTML",
              }),
              signal: AbortSignal.timeout(15000),
            }).then(async (res) => {
              const data = await res.json().catch(() => null);
              return Boolean(res.ok && data?.ok);
            })
          )
        );
        for (const r of settled) {
          if (r.status === "fulfilled" && r.value) sentToCoaches++;
        }
      }
    }

    let sentToDoctor = false;
    const hasMedicalSignals =
      Boolean(params.hasContusion) ||
      Boolean(params.sorenessLocations && params.sorenessLocations.length > 0);
    if (hasMedicalSignals) {
      const doctorHtml = formatRpeOverloadDoctorAlertHtml({
        playerName,
        teamName,
        date: params.date,
        coachRpe: evaluation.coachRpe,
        playerRpe: params.playerRpe,
        hasContusion: params.hasContusion,
        sorenessLocations: params.sorenessLocations,
        notes: params.notes,
      });
      const docRes = await sendClubMedicalChatAlert({
        clubId: params.clubId,
        playerId: params.playerId,
        htmlText: doctorHtml,
      });
      sentToDoctor = Boolean(docRes.sent);
    }

    return { sentToCoaches, sentToDoctor };
  } catch (err) {
    console.warn("[notifyRpeOverloadDiscrepancyInternal] warning:", err);
    return { sentToCoaches: 0, sentToDoctor: false };
  }
}
