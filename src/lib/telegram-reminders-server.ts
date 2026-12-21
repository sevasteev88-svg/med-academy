import { createAdminClient } from "@/utils/supabase/admin";
import { DEFAULT_CLUB_ID } from "@/lib/auth";
import { getClubDate } from "@/lib/club-timezone";
import { sendClubMessage } from "@/lib/messaging-adapter";
import { calculatePlayerAge } from "@/lib/consent-constants";
import { isParentWellnessAllowedForAge } from "@/types/parent-portal";
import {
  formatMorningWellnessReminder,
  formatParentMorningWellnessReminder,
  formatPostSessionReminder,
  memoryTelegramBindings,
} from "@/lib/telegram-auth";
import { formatMorningReminderMessage } from "@/lib/morning-reminder-summary";
import { extractExistingPlayerFeedback } from "@/lib/workload-session-utils";

/**
 * Серверний внутрішній хелпер ранкових нагадувань «Заповни анкету самопочуття».
 * Викликається з cron-роуту, Telegram-бота або авторизованого Server Action.
 */
export async function sendMorningWellnessRemindersInternal(options?: {
  clubId?: string;
  teamId?: string;
  baseUrl?: string;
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
        if (res.status === "fulfilled" && res.value.success) {
          sentPlayerIds.add(chunk[idx].player_id);
          remindedPlayerIds.add(chunk[idx].player_id);
          totalMessagesSent++;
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
        if (res.status === "fulfilled" && res.value.success) {
          remindedPlayerIds.add(chunk[idx].player_id);
          sentToParentsCount++;
          totalMessagesSent++;
        }
      });
    }

    const remindedPlayersCount = remindedPlayerIds.size;
    const sentToPlayersCount = sentPlayerIds.size;
    const failedCount = Math.max(0, notFilledCount - unboundCount - remindedPlayersCount);
    const sentCount = remindedPlayersCount;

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
  baseUrl?: string;
}) {
  try {
    const supabase = createAdminClient();
    const baseUrl =
      options.baseUrl ||
      process.env.NEXT_PUBLIC_APP_URL ||
      "https://med-academy-alpha.vercel.app";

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
      .select("id, first_name, last_name, team_id, portal_token")
      .eq("club_id", resolvedClubId)
      .eq("team_id", options.teamId)
      .is("archived_at", null);

    if (options.playerIds && options.playerIds.length > 0) {
      playersQuery = playersQuery.in("id", options.playerIds);
    }

    const [clubRes, playersRes, tableBindingsRes] = await Promise.all([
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
    ]);

    const club = clubRes.data;
    const clubSettings = (club?.settings as any) || {};
    const clubBindings = clubSettings.telegram_bindings || {};
    const clubName = club?.name || "Академія";
    const today = options.date || getClubDate(clubSettings.timezone || "Europe/Kyiv");

    const playersList = playersRes.data || [];

    const tableBindingsMap = new Map<string, string[]>();
    for (const b of tableBindingsRes.data || []) {
      if (b.player_id && b.telegram_chat_id) {
        const list = tableBindingsMap.get(b.player_id) || [];
        const cId = String(b.telegram_chat_id).trim();
        if (!list.includes(cId)) list.push(cId);
        tableBindingsMap.set(b.player_id, list);
      }
    }

    // 4. Отримуємо список тих, хто вже оцінив це тренування
    const alreadyEvaluated = new Set<string>();
    if (playersList.length > 0) {
      try {
        const { data: wSessions } = await supabase
          .from("workload_sessions")
          .select("player_id, notes")
          .eq("date", today)
          .in(
            "player_id",
            playersList.map((p) => p.id)
          );

        for (const w of wSessions || []) {
          const { playerRpe } = extractExistingPlayerFeedback(w);
          if (playerRpe !== null && playerRpe !== undefined) {
            alreadyEvaluated.add(w.player_id);
          }
        }
      } catch {}
    }

    let sentCount = 0;
    let skippedCount = 0;
    let unboundCount = 0;

    const sessionTypeTitle = options.sessionType || "Командне тренування";
    const duration = options.defaultMinutes || 75;
    const toSend: Array<{ player: (typeof playersList)[number]; chatId: string }> = [];

    for (const p of playersList) {
      if (alreadyEvaluated.has(p.id)) {
        skippedCount++;
        continue;
      }

      const chatIds = new Set<string>();
      if (clubBindings[p.id]?.status === "active" && clubBindings[p.id]?.chatId) {
        chatIds.add(String(clubBindings[p.id].chatId).trim());
      }
      for (const tChatId of tableBindingsMap.get(p.id) || []) {
        chatIds.add(tChatId);
      }
      for (const mem of memoryTelegramBindings.values()) {
        if (mem.player_id === p.id && mem.status === "active" && mem.telegram_chat_id) {
          chatIds.add(String(mem.telegram_chat_id).trim());
        }
      }

      if (chatIds.size === 0) {
        unboundCount++;
        continue;
      }

      for (const chatId of chatIds) {
        toSend.push({ player: p, chatId });
      }
    }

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

          return sendClubMessage({
            clubId: club?.id || resolvedClubId,
            channel: "telegram",
            recipient: chatId,
            text: msgText,
          });
        })
      );
      for (const res of settled) {
        if (res.status === "fulfilled" && res.value.success) {
          sentCount++;
        }
      }
    }

    return {
      success: true,
      sentCount,
      skippedCount,
      unboundCount,
      totalPlayers: playersList.length,
    };
  } catch (err: any) {
    return {
      success: false,
      sentCount: 0,
      skippedCount: 0,
      unboundCount: 0,
      totalPlayers: 0,
      error: err?.message || "Помилка відправки Telegram-сповіщень",
    };
  }
}
