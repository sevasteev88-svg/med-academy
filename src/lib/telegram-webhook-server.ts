import crypto from "crypto";
import { createAdminClient } from "@/utils/supabase/admin";
import { DEFAULT_CLUB_ID } from "@/lib/auth";
import { getPlayerConsentSummary } from "@/lib/consents";
import { logAudit } from "@/lib/audit";
import { getClubTelegramConfig } from "@/lib/club-telegram";
import { getClubMedicalTelegramConfig, escapeTelegramHtml, sendClubMedicalChatAlert } from "@/lib/medical-telegram";
import {
  handleMedicalChatCallbackQuery,
  handleMedicalChatTextReply,
} from "@/lib/medical-parent-contact";
import {
  buildPostSessionRpeAcceptedKeyboard,
  buildPostSessionRpeInlineKeyboard,
  evaluateRpeDiscrepancy,
  hashTokenSha256,
  hashParentTelegramToken,
  checkTelegramEligibility,
  parsePlayerRpeCallbackData,
  unlinkTelegramByChatIdInMemory,
  memoryTelegramTokens,
  memoryTelegramBindings,
} from "@/lib/telegram-auth";
import { notifyRpeOverloadDiscrepancyInternal } from "@/lib/telegram-reminders-server";
import {
  buildWorkloadSessionRecord,
  normalizeWorkloadSessionRow,
} from "@/lib/workload-session-utils";
import type { RpeScore, TrainingSessionType } from "@/types/workload";
import {
  type TelegramWebhookUpdate,
  type CoachTelegramBinding,
} from "@/types/telegram";
import {
  processCoachCallbackQuery,
  processCoachTextMessage,
  sendCoachMainMenu,
} from "@/lib/coach-telegram-bot";
import {
  memoryCoachTokens,
  memoryCoachBindings,
} from "@/lib/coach-telegram-state";

/**
 * Серверний обробник вхідного Telegram Webhook від бота (не є Server Action):
 * - /start <token> — одноразова прив'язка гравця або тренера
 * - /stop або /unbind — відписка в один клік
 * - /status — перевірка статусу
 * - вільне текстове повідомлення — відповідь лікарю або повідомлення тренера
 */
export async function processTelegramWebhookUpdate(
  update: TelegramWebhookUpdate,
  overrideClubId?: string
): Promise<{ success: boolean; replyText?: string; error?: string }> {
  try {
    const supabase = createAdminClient();
    const scopedClubId = overrideClubId || DEFAULT_CLUB_ID;

    // 0. ОБРОБКА ІНЛАЙН-КНОПОК (callback_query)
    if (update.callback_query) {
      const cb = update.callback_query;

      // 0a. Відповідь батькам через бота з закритого мед-чату
      if (cb.data === "mrp_cancel" || cb.data?.startsWith("mrp:")) {
        const medConfig = await getClubMedicalTelegramConfig(scopedClubId);
        await handleMedicalChatCallbackQuery({
          callbackQuery: cb,
          clubId: scopedClubId,
          medConfig,
        });
        return { success: true };
      }

      const cbChatId = String(cb.message?.chat.id || cb.from.id);

      // 0b. Швидка 1-клік оцінка RPE футболістом прямо в Telegram (prpe:<date>:<score> / prpe_edit:<date>)
      if (cb.data?.startsWith("prpe:") || cb.data?.startsWith("prpe_edit:")) {
        const parsedRpe = parsePlayerRpeCallbackData(cb.data);
        const { botToken: cbBotToken } = await getClubTelegramConfig(scopedClubId);

        const answerCb = async (text: string, showAlert = false) => {
          if (!cbBotToken) return;
          try {
            await fetch(`https://api.telegram.org/bot${cbBotToken}/answerCallbackQuery`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                callback_query_id: cb.id,
                text,
                show_alert: showAlert,
              }),
              signal: AbortSignal.timeout(15000),
            });
          } catch {}
        };

        const editCbMessage = async (
          text: string,
          replyMarkup?: Record<string, unknown>
        ) => {
          if (!cbBotToken || !cb.message?.message_id) return;
          try {
            await fetch(`https://api.telegram.org/bot${cbBotToken}/editMessageText`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                chat_id: cbChatId,
                message_id: cb.message.message_id,
                text,
                ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
              }),
              signal: AbortSignal.timeout(15000),
            });
          } catch {}
        };

        if (!parsedRpe) {
          await answerCb("Некоректна оцінка. Спробуйте ще раз.", true);
          return { success: false, error: "Invalid prpe callback data" };
        }

        let boundPlayerId: string | null = null;
        let resolvedClubId = scopedClubId;

        try {
          const { data: bRow } = await supabase
            .from("player_telegram_bindings")
            .select("player_id, club_id")
            .eq("club_id", scopedClubId)
            .eq("telegram_chat_id", cbChatId)
            .eq("status", "active")
            .limit(1)
            .maybeSingle();
          if (bRow?.player_id) {
            boundPlayerId = bRow.player_id;
            if (bRow.club_id) resolvedClubId = bRow.club_id;
          }
        } catch {}

        if (!boundPlayerId) {
          try {
            const { data: clubRow } = await supabase
              .from("clubs")
              .select("settings")
              .eq("id", scopedClubId)
              .maybeSingle();
            const tBindings = ((clubRow?.settings as any)?.telegram_bindings || {}) as Record<string, any>;
            for (const [pId, b] of Object.entries(tBindings)) {
              if (String(b?.chatId || "").trim() === cbChatId && b?.status === "active") {
                boundPlayerId = pId;
                break;
              }
            }
          } catch {}
        }

        if (!boundPlayerId) {
          for (const b of memoryTelegramBindings.values()) {
            if (String(b.telegram_chat_id).trim() === cbChatId && b.status === "active") {
              boundPlayerId = b.player_id;
              if (b.club_id) resolvedClubId = b.club_id;
              break;
            }
          }
        }

        if (!boundPlayerId) {
          await answerCb("Ваш Telegram не прив'язано до профілю гравця.", true);
          return { success: false, error: "Player binding not found" };
        }

        const { data: playerRow } = await supabase
          .from("players")
          .select("id, club_id, team_id, first_name, last_name, portal_token, teams(name)")
          .eq("id", boundPlayerId)
          .maybeSingle();

        const baseUrl =
          process.env.NEXT_PUBLIC_APP_URL || "https://med-academy-alpha.vercel.app";
        const portalUrl = (playerRow as any)?.portal_token
          ? `${baseUrl.replace(/\/$/, "")}/rehab-portal?token=${(playerRow as any).portal_token}`
          : `${baseUrl.replace(/\/$/, "")}/rehab-portal`;

        if (parsedRpe.type === "edit") {
          await answerCb("Оберіть нову оцінку 1–10");
          await editCbMessage(
            `⚽ Оберіть нову оцінку важкості заняття (1–10)\n📅 Дата: ${parsedRpe.date}`,
            buildPostSessionRpeInlineKeyboard({ date: parsedRpe.date, portalUrl })
          );
          return { success: true };
        }

        const rpeScore = parsedRpe.score as RpeScore;
        const nowIso = new Date().toISOString();
        const playerClubId = (playerRow as any)?.club_id || resolvedClubId;
        const playerTeamId = (playerRow as any)?.team_id || "";
        const playerName = playerRow
          ? `${(playerRow as any).last_name || ""} ${(playerRow as any).first_name || ""}`.trim() ||
            "Гравець"
          : "Гравець";
        const teamName = (playerRow as any)?.teams?.name || "";

        let existingRaw: any = null;
        try {
          const { data: ex } = await supabase
            .from("workload_sessions")
            .select("*")
            .eq("player_id", boundPlayerId)
            .eq("date", parsedRpe.date)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          existingRaw = ex;
        } catch {}

        const existing = existingRaw ? normalizeWorkloadSessionRow(existingRaw) : null;
        const rawExistingCoachRpe =
          existing && existing.attendance_status !== "absent" ? Number(existing.coach_rpe) : NaN;
        const preservedCoachRpe =
          Number.isFinite(rawExistingCoachRpe) && rawExistingCoachRpe > 0
            ? (rawExistingCoachRpe as RpeScore)
            : null;
        const durationMinutes =
          existing && Number(existing.duration_minutes) > 0
            ? Number(existing.duration_minutes)
            : 75;
        const sessionType: TrainingSessionType =
          (existing?.session_type as TrainingSessionType) || "training_team";
        const teamSessionId =
          existing?.team_session_id || `tg_prpe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const mergedFeedback = {
          ...(existing?.player_feedback || {}),
          submittedAt: nowIso,
        };

        const { fullRow, baseRow } = buildWorkloadSessionRecord({
          id:
            existingRaw?.id ||
            `rpe_tg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          clubId: playerClubId,
          teamId: existing?.team_id || playerTeamId,
          teamSessionId,
          playerId: boundPlayerId,
          date: parsedRpe.date,
          sessionType,
          durationMinutes,
          rpeScore: (preservedCoachRpe ?? rpeScore) as RpeScore,
          coachRpe: preservedCoachRpe,
          isPresent: true,
          fifa11Status: existing?.fifa11_status || "none",
          sessionSource: existing?.session_source || "telegram_bot",
          notes: existing?.cleanNotes || null,
          playerRpe: rpeScore,
          playerFeedback: mergedFeedback,
          nowIso,
        });

        try {
          if (existingRaw?.id) {
            await supabase
              .from("workload_sessions")
              .update({
                duration_minutes: fullRow.duration_minutes,
                rpe_score: fullRow.rpe_score,
                workload_au: fullRow.workload_au,
                notes: fullRow.notes,
              })
              .eq("id", existingRaw.id);
          } else {
            const { error: insErr } = await supabase
              .from("workload_sessions")
              .insert(fullRow as any);
            if (insErr) {
              await supabase.from("workload_sessions").insert(baseRow as any);
            }
          }
        } catch (saveErr) {
          console.error("[telegram-webhook] prpe save error:", saveErr);
          await answerCb("Не вдалося зберегти оцінку. Спробуйте ще раз.", true);
          return { success: false, error: "Failed to save RPE" };
        }

        const discrepancy = evaluateRpeDiscrepancy(preservedCoachRpe, rpeScore);
        if (discrepancy.hasDiscrepancy && discrepancy.coachRpe !== null && discrepancy.absDiff !== null) {
          try {
            await logAudit({
              action: "rpe_discrepancy_detected",
              entity: "workload_sessions",
              entityId: boundPlayerId,
              playerId: boundPlayerId,
              userId: null,
              clubId: playerClubId,
              allowPublic: true,
              meta: {
                playerId: boundPlayerId,
                date: parsedRpe.date,
                coachRpe: discrepancy.coachRpe,
                playerRpe: rpeScore,
                diff: discrepancy.absDiff,
                sessionType,
                source: "telegram_inline_rpe",
              },
            });
          } catch {}

          if (discrepancy.isOverloadAlert) {
            try {
              await notifyRpeOverloadDiscrepancyInternal({
                clubId: playerClubId,
                teamId: existing?.team_id || playerTeamId || null,
                playerId: boundPlayerId,
                playerName,
                teamName,
                date: parsedRpe.date,
                coachRpe: discrepancy.coachRpe,
                playerRpe: rpeScore,
                sessionType,
              });
            } catch {}
          }
        }

        await answerCb(`✅ Оцінку RPE ${rpeScore}/10 прийнято!`);
        await editCbMessage(
          `✅ Оцінку прийнято: RPE ${rpeScore}/10 · Дякуємо!\n📅 Дата: ${parsedRpe.date}`,
          buildPostSessionRpeAcceptedKeyboard({ date: parsedRpe.date, portalUrl })
        );
        return { success: true };
      }

      let coachBinding: CoachTelegramBinding | null = null;
      try {
        const { data } = await supabase
          .from("coach_telegram_bindings")
          .select("*")
          .eq("club_id", scopedClubId)
          .eq("telegram_chat_id", cbChatId)
          .eq("status", "active")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (data) coachBinding = data as CoachTelegramBinding;
      } catch {}

      if (!coachBinding) {
        for (const b of memoryCoachBindings.values()) {
          if (
            b.telegram_chat_id === cbChatId &&
            b.club_id === scopedClubId &&
            b.status === "active"
          ) {
            coachBinding = b;
            break;
          }
        }
      }

      if (coachBinding || (cb.data && (cb.data.startsWith("coach_") || cb.data.startsWith("cstep_")))) {
        await processCoachCallbackQuery(
          cb,
          coachBinding ||
            ({
              coach_user_id: "",
              club_id: scopedClubId,
              telegram_chat_id: cbChatId,
              status: "active",
            } as any),
          scopedClubId
        );
        return { success: true };
      }

      return { success: true };
    }

    const message = update.message;
    if (!message) {
      return { success: true };
    }

    const text = (
      message.text ||
      message.caption ||
      (message.voice ? "🎙️ [Голосове повідомлення]" : "") ||
      (message.photo ? "📷 [Фотографія]" : "")
    ).trim();

    if (!text) {
      return { success: true };
    }
    const chatId = String(message.chat.id);
    const username = message.from?.username || message.chat.username || null;
    const telegramName =
      [message.from?.first_name, message.from?.last_name]
        .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
        .map((part) => part.trim())
        .join(" ")
        .trim() || null;
    const { botToken } = await getClubTelegramConfig(overrideClubId);

    async function reply(replyMsg: string) {
      if (botToken) {
        try {
          await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chat_id: chatId,
              text: replyMsg,
              parse_mode: "Markdown",
            }),
            signal: AbortSignal.timeout(15000),
          });
        } catch {}
      }
    }

    // 1. Команда прив'язки: /start <token>
    if (text.startsWith("/start")) {
      const parts = text.split(/\s+/);
      const rawToken = parts[1];

      if (!rawToken) {
        const helpMsg =
          "👋 Вітаємо в системі спортивного та медичного моніторингу!\n\n" +
          "Для прив'язки вашого акаунту відскануйте персональний QR-код або перейдіть за персональним посиланням.";
        await reply(helpMsg);
        return { success: true, replyText: helpMsg };
      }

      // ПРИВ'ЯЗКА ТРЕНЕРА (/start coach_<token>)
      if (rawToken.startsWith("coach_")) {
        const actualCoachToken = rawToken.replace(/^coach_/, "");
        const tokenHash = hashTokenSha256(actualCoachToken);
        const nowIso = new Date().toISOString();

        let coachUserId: string | null = null;
        let clubId: string = overrideClubId || DEFAULT_CLUB_ID;

        try {
          const { data: tokRec } = await supabase
            .from("coach_telegram_tokens")
            .select("*")
            .eq("token_hash", tokenHash)
            .maybeSingle();

          if (tokRec) {
            if (tokRec.used_at) {
              await reply("⚠️ Цей одноразовий токен прив'язки тренера вже був використаний.");
              return { success: false, replyText: "Token already used" };
            }
            if (new Date() > new Date(tokRec.expires_at)) {
              await reply("⏳ Термін дії токена минув. Зверніться до адміністратора клубу.");
              return { success: false, replyText: "Token expired" };
            }
            if (overrideClubId && tokRec.club_id && tokRec.club_id !== overrideClubId) {
              await reply("❌ Це посилання належить іншому клубу. Відкрийте бота вашого клубу.");
              return { success: false, replyText: "Cross-club token mismatch" };
            }
            coachUserId = tokRec.coach_user_id;
            clubId = tokRec.club_id || overrideClubId || DEFAULT_CLUB_ID;

            await supabase
              .from("coach_telegram_tokens")
              .update({ used_at: nowIso })
              .eq("id", tokRec.id);
          }
        } catch {}

        if (!coachUserId) {
          const mem = memoryCoachTokens.get(tokenHash);
          if (mem) {
            if (mem.used_at) {
              await reply("⚠️ Цей одноразовий токен прив'язки тренера вже був використаний.");
              return { success: false, replyText: "Token already used" };
            }
            if (overrideClubId && mem.club_id && mem.club_id !== overrideClubId) {
              await reply("❌ Це посилання належить іншому клубу. Відкрийте бота вашого клубу.");
              return { success: false, replyText: "Cross-club token mismatch" };
            }
            coachUserId = mem.coach_user_id;
            clubId = mem.club_id;
            mem.used_at = nowIso;
          }
        }

        if (!coachUserId) {
          await reply("❌ Недійсний або прострочений токен тренера. Отримайте нове посилання в кабінеті клубу.");
          return { success: false, replyText: "Invalid coach token" };
        }

        const { data: coachProf } = await supabase
          .from("profiles")
          .select("full_name")
          .eq("id", coachUserId)
          .maybeSingle();

        const coachName = coachProf?.full_name || "Тренер";

        const bindingRecord: CoachTelegramBinding = {
          id: crypto.randomUUID(),
          coach_user_id: coachUserId,
          club_id: clubId,
          telegram_chat_id: chatId,
          telegram_username: username,
          status: "active",
          morning_report_time: "09:00",
          receive_morning_report: true,
          created_at: nowIso,
          unlinked_at: null,
        };

        try {
          await supabase.from("coach_telegram_bindings").upsert(
            {
              coach_user_id: coachUserId,
              club_id: clubId,
              telegram_chat_id: chatId,
              telegram_username: username,
              status: "active",
              created_at: nowIso,
              unlinked_at: null,
            },
            { onConflict: "coach_user_id,telegram_chat_id" }
          );
        } catch {}

        memoryCoachBindings.set(`${clubId}:${chatId}`, bindingRecord);

        await sendCoachMainMenu(chatId, undefined, coachName, clubId);
        return { success: true };
      }

      // ПРИВ'ЯЗКА БАТЬКІВ (/start parent_<token>)
      if (rawToken.startsWith("parent_")) {
        const actualParentToken = rawToken.replace(/^parent_/, "").trim();
        const tokenHash = hashParentTelegramToken(actualParentToken);
        const nowIso = new Date().toISOString();

        const { data: tokenRecord } = await supabase
          .from("player_telegram_tokens")
          .select("*, players ( id, first_name, last_name, club_id )")
          .eq("token_hash", tokenHash)
          .maybeSingle();

        let playerId: string | undefined = tokenRecord?.player_id;
        const playerName = tokenRecord
          ? `${(tokenRecord as any)?.players?.last_name || ""} ${(tokenRecord as any)?.players?.first_name || ""}`.trim()
          : "";
        let resolvedClubId =
          overrideClubId ||
          tokenRecord?.club_id ||
          (tokenRecord as any)?.players?.club_id ||
          DEFAULT_CLUB_ID;

        if (!playerId) {
          const memToken = memoryTelegramTokens.get(tokenHash);
          if (!memToken) {
            const failMsg =
              "❌ Недійсний або прострочений токен прив'язки. Натисніть кнопку підключення у Сімейному кабінеті ще раз.";
            await reply(failMsg);
            return { success: false, replyText: failMsg };
          }
          if (memToken.used_at) {
            const usedMsg = "⚠️ Це посилання для прив'язки вже було використано. Згенеруйте нове в Сімейному кабінеті.";
            await reply(usedMsg);
            return { success: false, replyText: usedMsg };
          }
          if (new Date() > new Date(memToken.expires_at)) {
            const expMsg = "⏳ Термін дії посилання минув. Натисніть кнопку підключення в Сімейному кабінеті ще раз.";
            await reply(expMsg);
            return { success: false, replyText: expMsg };
          }
          if (overrideClubId && memToken.club_id && memToken.club_id !== overrideClubId) {
            await reply("❌ Це посилання належить іншому клубу. Відкрийте бота вашого клубу.");
            return { success: false, replyText: "Cross-club token mismatch" };
          }
          playerId = memToken.player_id;
          resolvedClubId = overrideClubId || memToken.club_id || resolvedClubId;
        } else if (tokenRecord) {
          if (overrideClubId && tokenRecord.club_id && tokenRecord.club_id !== overrideClubId) {
            await reply("❌ Це посилання належить іншому клубу. Відкрийте бота вашого клубу.");
            return { success: false, replyText: "Cross-club token mismatch" };
          }
          if (tokenRecord.used_at) {
            const usedMsg = "⚠️ Це посилання для прив'язки вже було використано. Згенеруйте нове в Сімейному кабінеті.";
            await reply(usedMsg);
            return { success: false, replyText: usedMsg };
          }
          if (new Date() > new Date(tokenRecord.expires_at)) {
            const expMsg = "⏳ Термін дії посилання минув. Натисніть кнопку підключення в Сімейному кабінеті ще раз.";
            await reply(expMsg);
            return { success: false, replyText: expMsg };
          }
        }

        await supabase
          .from("player_telegram_tokens")
          .update({ used_at: nowIso })
          .eq("token_hash", tokenHash);

        const mem = memoryTelegramTokens.get(tokenHash);
        if (mem) mem.used_at = nowIso;

        // Зберігаємо прив'язку батьків у clubs.settings.parent_telegram_bindings (масив по playerId — підтримує обох батьків)
        try {
          const { data: latestClub } = await supabase
            .from("clubs")
            .select("id, settings")
            .eq("id", resolvedClubId)
            .maybeSingle();

          if (latestClub) {
            const s = (latestClub.settings as any) || {};
            const pBindings = { ...(s.parent_telegram_bindings || {}) };
            const existingList: any[] = Array.isArray(pBindings[playerId!])
              ? [...pBindings[playerId!]]
              : [];
            const idx = existingList.findIndex(
              (item) => String(item?.chatId || "").trim() === chatId
            );
            const entry = {
              chatId,
              username,
              name: telegramName,
              boundAt: nowIso,
              status: "active",
            };
            if (idx >= 0) {
              existingList[idx] = {
                ...existingList[idx],
                ...entry,
                username: username ?? existingList[idx]?.username ?? null,
                name: telegramName ?? existingList[idx]?.name ?? null,
              };
            } else {
              existingList.push(entry);
            }
            pBindings[playerId!] = existingList;

            await supabase
              .from("clubs")
              .update({
                settings: {
                  ...s,
                  parent_telegram_bindings: pBindings,
                },
              })
              .eq("id", latestClub.id);
          }
        } catch {}

        // Оновлюємо telegram_chat_id у першого законного представника (guardians), у якого ще немає прив'язаного chat_id або він збігається
        try {
          const { data: guardianRows } = await supabase
            .from("guardians")
            .select("id, telegram_chat_id")
            .eq("player_id", playerId!)
            .order("is_primary", { ascending: false })
            .order("created_at", { ascending: true });

          const list = Array.isArray(guardianRows) ? guardianRows : [];
          const targetGuardian =
            list.find((g: any) => String(g?.telegram_chat_id || "").trim() === chatId) ||
            list.find((g: any) => !String(g?.telegram_chat_id || "").trim());

          if (targetGuardian?.id) {
            await supabase
              .from("guardians")
              .update({ telegram_chat_id: chatId })
              .eq("id", targetGuardian.id);
          }
        } catch {}

        const parentSuccessMsg =
          `✅ *Вітаємо! Сімейний Telegram-бот підключено.*\n\n` +
          `👤 Гравець: *${playerName || "ваш спортсмен"}*\n\n` +
          `Тут ви будете отримувати:\n` +
          `• персональні рекомендації спортивного лікаря;\n` +
          `• делікатні нагадування про ранковий чекін (для гравців до 19 років);\n` +
          `• сповіщення щодо підписки.\n\n` +
          `Ви також можете написати сюди текстове повідомлення — лікар побачить його в системі.\n` +
          `Щоб відписатися будь-коли, надішліть /stop.`;

        await reply(parentSuccessMsg);
        return { success: true, replyText: parentSuccessMsg };
      }

      // ПРИВ'ЯЗКА ФУТБОЛІСТА
      const tokenHash = hashTokenSha256(rawToken);
      const nowIso = new Date().toISOString();

      const { data: tokenRecord } = await supabase
        .from("player_telegram_tokens")
        .select("*, players ( id, first_name, last_name, date_of_birth, club_id )")
        .eq("token_hash", tokenHash)
        .maybeSingle();

      let playerId = tokenRecord?.player_id;
      const playerDob = (tokenRecord as any)?.players?.date_of_birth;
      let playerName = tokenRecord
        ? `${(tokenRecord as any)?.players?.last_name || ""} ${(tokenRecord as any)?.players?.first_name || ""}`.trim()
        : "";

      const lookupClubId =
        overrideClubId ||
        tokenRecord?.club_id ||
        (tokenRecord as any)?.players?.club_id ||
        DEFAULT_CLUB_ID;

      // Перевірка в clubs.settings.telegram_tokens
      let matchedClubToken: any = null;
      try {
        const { data: c } = await supabase
          .from("clubs")
          .select("id, settings")
          .eq("id", lookupClubId)
          .maybeSingle();
        const clubTokens = (c?.settings as any)?.telegram_tokens || {};
        if (clubTokens[rawToken.trim()]) {
          matchedClubToken = clubTokens[rawToken.trim()];
          if (!playerId) {
            playerId = matchedClubToken.playerId;
            playerName = matchedClubToken.playerName || "";
          }
        }
      } catch {}

      let resolvedClubId =
        overrideClubId ||
        tokenRecord?.club_id ||
        (tokenRecord as any)?.players?.club_id ||
        DEFAULT_CLUB_ID;

      if (!playerId) {
        const memToken = memoryTelegramTokens.get(tokenHash);
        if (!memToken) {
          const failMsg =
            "❌ Недійсний або прострочений токен прив'язки. Будь ласка, зверніться до медичного штабу клубу.";
          await reply(failMsg);
          return { success: false, replyText: failMsg };
        }
        if (memToken.used_at) {
          const usedMsg = "⚠️ Цей одноразовий токен вже був використаний.";
          await reply(usedMsg);
          return { success: false, replyText: usedMsg };
        }
        if (new Date() > new Date(memToken.expires_at)) {
          const expMsg = "⏳ Термін дії токена минув.";
          await reply(expMsg);
          return { success: false, replyText: expMsg };
        }
        playerId = memToken.player_id;
        resolvedClubId = overrideClubId || memToken.club_id || resolvedClubId;
      } else if (tokenRecord) {
        if (overrideClubId && tokenRecord.club_id && tokenRecord.club_id !== overrideClubId) {
          await reply("❌ Це посилання належить іншому клубу. Відкрийте бота вашого клубу.");
          return { success: false, replyText: "Cross-club token mismatch" };
        }
        if (tokenRecord.used_at) {
          const usedMsg = "⚠️ Цей одноразовий токен вже був використаний.";
          await reply(usedMsg);
          return { success: false, replyText: usedMsg };
        }
        if (new Date() > new Date(tokenRecord.expires_at)) {
          const expMsg = "⏳ Термін дії токена минув.";
          await reply(expMsg);
          return { success: false, replyText: expMsg };
        }
      }

      const consentSummary = await getPlayerConsentSummary(playerId!);
      const eligibility = checkTelegramEligibility({
        id: playerId!,
        date_of_birth: playerDob,
        hasParentConsent:
          !consentSummary.isMinor ||
          Boolean(consentSummary.scopes["data_processing"]?.status === "granted"),
      });

      if (!eligibility.eligible) {
        const consentErr = `⛔ ${eligibility.reason}`;
        await reply(consentErr);
        return { success: false, replyText: consentErr };
      }

      await supabase
        .from("player_telegram_tokens")
        .update({ used_at: nowIso })
        .eq("token_hash", tokenHash);

      const mem = memoryTelegramTokens.get(tokenHash);
      if (mem) mem.used_at = nowIso;

      // Збереження прив'язки в clubs.settings
      try {
        const { data: latestClub } = await supabase
          .from("clubs")
          .select("id, settings")
          .eq("id", resolvedClubId)
          .maybeSingle();

        if (latestClub) {
          const s = (latestClub.settings as any) || {};
          const tBindings = s.telegram_bindings || {};
          tBindings[playerId!] = {
            chatId,
            username,
            boundAt: nowIso,
            status: "active",
          };
          const tTokens = s.telegram_tokens || {};
          if (tTokens[rawToken.trim()]) {
            tTokens[rawToken.trim()].used = true;
            tTokens[rawToken.trim()].usedAt = nowIso;
          }
          await supabase
            .from("clubs")
            .update({
              settings: {
                ...s,
                telegram_bindings: tBindings,
                telegram_tokens: tTokens,
              },
            })
            .eq("id", latestClub.id);
        }
      } catch {}

      try {
        await supabase.from("player_telegram_bindings").upsert(
          {
            player_id: playerId,
            club_id: resolvedClubId,
            telegram_chat_id: chatId,
            telegram_username: username,
            status: "active",
            created_at: nowIso,
            unlinked_at: null,
          },
          { onConflict: "player_id,telegram_chat_id" }
        );
      } catch {}

      memoryTelegramBindings.set(`${playerId}:${chatId}`, {
        id: crypto.randomUUID(),
        player_id: playerId!,
        club_id: resolvedClubId,
        telegram_chat_id: chatId,
        telegram_username: username,
        status: "active",
        created_at: nowIso,
      });

      const successMsg =
        `✅ *Привіт, ${playerName || "гравець"}!*\n\n` +
        `Твій акаунт успішно підключено до медичного штабу клубу.\n\n` +
        `Тут ти отримуватимеш персональні вказівки лікаря, рекомендації за результатами ранкової анкети та оперативний зв'язок.\n` +
        `Щоб відписатися будь-коли, надішліть команду /stop.`;

      await reply(successMsg);
      return { success: true, replyText: successMsg };
    }

    // 2. Команда відписки: /stop або /unbind
    if (text === "/stop" || text === "/unbind") {
      const nowIso = new Date().toISOString();

      await supabase
        .from("player_telegram_bindings")
        .update({ status: "unlinked", unlinked_at: nowIso })
        .eq("club_id", scopedClubId)
        .eq("telegram_chat_id", chatId)
        .eq("status", "active");

      try {
        await supabase
          .from("guardians")
          .update({ telegram_chat_id: null })
          .eq("club_id", scopedClubId)
          .eq("telegram_chat_id", chatId);
      } catch {}

      try {
        const { data: clubRow } = await supabase
          .from("clubs")
          .select("id, settings")
          .eq("id", scopedClubId)
          .maybeSingle();

        if (clubRow) {
          const s = (clubRow.settings as any) || {};
          let changed = false;

          const tBindings = { ...(s.telegram_bindings || {}) };
          for (const [pId, b] of Object.entries(tBindings)) {
            if (
              String((b as any)?.chatId || "").trim() === chatId &&
              (b as any)?.status === "active"
            ) {
              tBindings[pId] = { ...(b as any), status: "unlinked", unlinkedAt: nowIso };
              changed = true;
            }
          }

          const pBindings = { ...(s.parent_telegram_bindings || {}) };
          for (const [pId, arr] of Object.entries(pBindings)) {
            if (!Array.isArray(arr)) continue;
            pBindings[pId] = arr.map((item: any) => {
              if (String(item?.chatId || "").trim() === chatId && item?.status === "active") {
                changed = true;
                return { ...item, status: "unlinked", unlinkedAt: nowIso };
              }
              return item;
            });
          }

          if (changed) {
            await supabase
              .from("clubs")
              .update({
                settings: {
                  ...s,
                  telegram_bindings: tBindings,
                  parent_telegram_bindings: pBindings,
                },
              })
              .eq("id", clubRow.id);
          }
        }
      } catch {}

      unlinkTelegramByChatIdInMemory(chatId);

      const unlinkedMsg =
        "🔕 *Прив'язку успішно скасовано.*\n\n" +
        "Ви більше не отримуватимете сповіщення. Щоб відновити прив'язку, натисніть кнопку підключення у вашому кабінеті.";

      await reply(unlinkedMsg);
      return { success: true, replyText: unlinkedMsg };
    }

    // 2.2. Перевірка чи повідомлення є відповіддю лікаря батькам із закритого мед-чату
    try {
      const medConfig = await getClubMedicalTelegramConfig(scopedClubId);
      const medReplyResult = await handleMedicalChatTextReply({
        message,
        text,
        clubId: scopedClubId,
        medConfig,
      });
      if (medReplyResult.handled) {
        return { success: true, replyText: medReplyResult.replyText };
      }
    } catch {}

    // 2.5. Перевірка чи повідомлення від підключеного ТРЕНЕРА
    let coachBinding: CoachTelegramBinding | null = null;
    try {
      const { data } = await supabase
        .from("coach_telegram_bindings")
        .select("*")
        .eq("club_id", scopedClubId)
        .eq("telegram_chat_id", chatId)
        .eq("status", "active")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (data) coachBinding = data as CoachTelegramBinding;
    } catch {}

    if (!coachBinding) {
      for (const b of memoryCoachBindings.values()) {
        if (
          b.telegram_chat_id === chatId &&
          b.club_id === scopedClubId &&
          b.status === "active"
        ) {
          coachBinding = b;
          break;
        }
      }
    }

    if (coachBinding) {
      await processCoachTextMessage(message, coachBinding, scopedClubId);
      return { success: true };
    }

    // 3. Команда статусу: /status
    if (text === "/status") {
      let playerActive = false;
      let parentActive = false;

      for (const b of memoryTelegramBindings.values()) {
        if (String(b.telegram_chat_id).trim() === chatId && b.status === "active") {
          playerActive = true;
          break;
        }
      }

      if (!playerActive) {
        try {
          const { data: pb } = await supabase
            .from("player_telegram_bindings")
            .select("id")
            .eq("club_id", scopedClubId)
            .eq("telegram_chat_id", chatId)
            .eq("status", "active")
            .limit(1);
          if (pb && pb.length > 0) playerActive = true;
        } catch {}
      }

      try {
        const { data: clubRow } = await supabase
          .from("clubs")
          .select("settings")
          .eq("id", scopedClubId)
          .maybeSingle();
        const s = (clubRow?.settings as any) || {};
        if (!playerActive) {
          for (const b of Object.values(s.telegram_bindings || {})) {
            if (String((b as any)?.chatId || "").trim() === chatId && (b as any)?.status === "active") {
              playerActive = true;
              break;
            }
          }
        }
        for (const arr of Object.values(s.parent_telegram_bindings || {})) {
          if (
            Array.isArray(arr) &&
            arr.some((item: any) => String(item?.chatId || "").trim() === chatId && item?.status === "active")
          ) {
            parentActive = true;
            break;
          }
        }
      } catch {}

      if (!parentActive) {
        try {
          const { data: gRow } = await supabase
            .from("guardians")
            .select("id")
            .eq("club_id", scopedClubId)
            .eq("telegram_chat_id", chatId)
            .limit(1);
          if (gRow && gRow.length > 0) parentActive = true;
        } catch {}
      }

      const statusMsg =
        playerActive && parentActive
          ? "🟢 Ваш Telegram підключено до кабінету гравця та Сімейного кабінету батьків."
          : playerActive
          ? "🟢 Ваш Telegram успішно підключено до профілю гравця."
          : parentActive
          ? "🟢 Ваш Telegram успішно підключено до Сімейного кабінету батьків."
          : "⚪ У вас немає активної прив'язки. Натисніть кнопку «Підключити Telegram-бота» у вашому кабінеті.";
      await reply(statusMsg);
      return { success: true, replyText: statusMsg };
    }

    // 4. Вільне повідомлення / відповідь гравця або батьків лікарю
    const nowIso = new Date().toISOString();
    let boundPlayerId: string | null = null;
    let boundClubId: string = overrideClubId || DEFAULT_CLUB_ID;
    let isParentSender = false;

    // 4a. Пошук у таблиці player_telegram_bindings (мультиклубний пріоритет)
    try {
      let bQuery = supabase
        .from("player_telegram_bindings")
        .select("player_id, club_id")
        .eq("telegram_chat_id", String(chatId).trim())
        .eq("status", "active");
      if (overrideClubId) {
        bQuery = bQuery.eq("club_id", overrideClubId);
      }
      const { data: bRow } = await bQuery.limit(1).maybeSingle();
      if (bRow?.player_id) {
        boundPlayerId = bRow.player_id;
        if (bRow.club_id) boundClubId = bRow.club_id;
      }
    } catch {}

    // 4b. Пошук у clubs.settings.telegram_bindings та clubs.settings.parent_telegram_bindings
    const { data: club } = await supabase
      .from("clubs")
      .select("id, settings")
      .eq("id", boundClubId)
      .maybeSingle();

    const clubSettings = (club?.settings as any) || {};
    if (!boundPlayerId) {
      const tBindings = clubSettings.telegram_bindings || {};
      for (const [pId, b] of Object.entries(tBindings)) {
        if (
          String((b as any)?.chatId || "").trim() === String(chatId).trim() &&
          (b as any)?.status === "active"
        ) {
          boundPlayerId = pId;
          break;
        }
      }
    }

    // 4c. Пошук в in-memory
    if (!boundPlayerId) {
      for (const b of memoryTelegramBindings.values()) {
        if (String(b.telegram_chat_id).trim() === String(chatId).trim() && b.status === "active") {
          boundPlayerId = b.player_id;
          if (b.club_id) boundClubId = b.club_id;
          break;
        }
      }
    }

    // 4d. Пошук серед прив'язаних батьків (clubs.settings.parent_telegram_bindings або guardians)
    if (!boundPlayerId) {
      const pBindings = clubSettings.parent_telegram_bindings || {};
      for (const [pId, arr] of Object.entries(pBindings)) {
        if (
          Array.isArray(arr) &&
          arr.some(
            (item: any) =>
              String(item?.chatId || "").trim() === String(chatId).trim() &&
              item?.status === "active"
          )
        ) {
          boundPlayerId = pId;
          isParentSender = true;
          break;
        }
      }
    }

    if (!boundPlayerId) {
      try {
        let gQuery = supabase
          .from("guardians")
          .select("player_id, club_id")
          .eq("telegram_chat_id", String(chatId).trim());
        if (overrideClubId) {
          gQuery = gQuery.eq("club_id", overrideClubId);
        }
        const { data: gRow } = await gQuery.limit(1).maybeSingle();
        if (gRow?.player_id) {
          boundPlayerId = gRow.player_id;
          if (gRow.club_id) boundClubId = gRow.club_id;
          isParentSender = true;
        }
      } catch {}
    }

    if (!boundPlayerId) {
      const notBoundMsg =
        "ℹ️ Ваш акаунт Telegram ще не прив'язано до медичної картки гравця.\n\n" +
        "Будь ласка, натисніть кнопку «Підключити Telegram-бота» у кабінеті гравця або в Сімейному кабінеті батьків.";
      await reply(notBoundMsg);
      return { success: true, replyText: notBoundMsg };
    }

    const kyivDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" }).format(new Date());
    const store = clubSettings.wellness_entries_store || {};
    const todayKey = `${boundPlayerId}_${kyivDate}`;
    const todayEntry = store[todayKey] || {};
    const todayRec = todayEntry.doctor_recommendation || {};

    const replyItem = {
      text,
      receivedAt: nowIso,
      source: "telegram" as const,
      username: isParentSender
        ? username
          ? `@${username} (батьки)`
          : "Батьки"
        : username
        ? `@${username}`
        : null,
    };

    if (isParentSender) {
      // Ліниве оновлення username/name батьків у parent_telegram_bindings, щоб прямі кнопки завжди мали актуальні дані
      if (username || telegramName) {
        try {
          const pBindings = { ...(clubSettings.parent_telegram_bindings || {}) };
          const list: any[] = Array.isArray(pBindings[boundPlayerId])
            ? [...pBindings[boundPlayerId]]
            : [];
          const idx = list.findIndex(
            (item) => String(item?.chatId || "").trim() === String(chatId).trim()
          );
          if (idx >= 0) {
            const current = list[idx] || {};
            const nextUsername = username || current.username || null;
            const nextName = telegramName || current.name || null;
            if (nextUsername !== current.username || nextName !== current.name) {
              list[idx] = { ...current, username: nextUsername, name: nextName };
              pBindings[boundPlayerId] = list;
              clubSettings.parent_telegram_bindings = pBindings;
              await supabase
                .from("clubs")
                .update({
                  settings: {
                    ...clubSettings,
                    parent_telegram_bindings: pBindings,
                  },
                })
                .eq("id", club?.id || boundClubId);
            }
          }
        } catch {}
      }

      try {
        await supabase.from("parent_messages").insert({
          club_id: club?.id || boundClubId,
          player_id: boundPlayerId,
          category: "question",
          message: text,
          is_read_by_staff: false,
        });
      } catch {}

      try {
        const { data: pl } = await supabase
          .from("players")
          .select("first_name, last_name, teams(name)")
          .eq("id", boundPlayerId)
          .maybeSingle();
        const pLabel = pl ? `${pl.last_name} ${pl.first_name}`.trim() : "Гравець";
        const tLabel = (pl as any)?.teams?.name || "";
        await sendClubMedicalChatAlert({
          clubId: club?.id || boundClubId,
          playerId: boundPlayerId,
          htmlText:
            `💬 <b>Повідомлення від батьків у Telegram-боті</b>\n` +
            `👤 <b>${escapeTelegramHtml(pLabel)}</b>${tLabel ? ` (${escapeTelegramHtml(tLabel)})` : ""}\n\n` +
            `«${escapeTelegramHtml(text)}»`,
        });
      } catch {}
    }

    const existingReplies = Array.isArray(todayRec.replies) ? [...todayRec.replies] : [];
    existingReplies.push(replyItem);

    todayEntry.doctor_recommendation = {
      ...todayRec,
      playerReply: replyItem,
      replies: existingReplies,
    };
    store[todayKey] = todayEntry;

    const otherKeys = Object.keys(store)
      .filter((k) => k.startsWith(`${boundPlayerId}_`) && k !== todayKey)
      .sort()
      .reverse();

    for (const ok of otherKeys) {
      const otherEntry = store[ok];
      if (
        otherEntry?.doctor_recommendation?.text ||
        (Array.isArray(otherEntry?.doctor_recommendation?.sentHistory) &&
          otherEntry.doctor_recommendation.sentHistory.length > 0)
      ) {
        const oRec = otherEntry.doctor_recommendation;
        const oReplies = Array.isArray(oRec.replies) ? [...oRec.replies] : [];
        oReplies.push(replyItem);
        store[ok] = {
          ...otherEntry,
          doctor_recommendation: {
            ...oRec,
            playerReply: replyItem,
            replies: oReplies,
          },
        };
        break;
      }
    }

    await supabase
      .from("clubs")
      .update({
        settings: {
          ...clubSettings,
          wellness_entries_store: store,
        },
      })
      .eq("id", club?.id || boundClubId);

    try {
      await logAudit({
        action: "receive_telegram_player_reply",
        entity: "wellness_entries",
        playerId: boundPlayerId,
        clubId: club?.id || boundClubId,
        allowPublic: true,
        meta: {
          textLength: text.length,
          source: "telegram",
          chatId,
        },
      });
    } catch {}

    const medTg = await getClubMedicalTelegramConfig(club?.id || boundClubId);
    const contactLines =
      (medTg.doctorPhone ? `📞 *Телефон лікаря:* \`${medTg.doctorPhone}\`\n` : "") +
      (medTg.doctorTelegramUrl
        ? `💬 *Telegram лікаря:* [Натисніть для зв'язку](${medTg.doctorTelegramUrl})\n`
        : "");

    const ackMsg =
      `✅ *Вашу відповідь отримано та збережено в медичній картці!*\n\n` +
      `💬 _«${text}»_\n\n` +
      `👨‍⚕️ Лікар бачить ваше повідомлення в системі.\n` +
      (contactLines
        ? `${contactLines}\nЯкщо потрібна термінова консультація або посилився біль, зателефонуйте або напишіть лікарю в особисті повідомлення${medTg.doctorTelegramUrl ? " за кнопкою нижче" : ""}:`
        : "");

    if (botToken) {
      try {
        const bodyPayload: Record<string, any> = {
          chat_id: chatId,
          text: ackMsg,
          parse_mode: "Markdown",
        };
        if (medTg.doctorTelegramUrl) {
          bodyPayload.reply_markup = {
            inline_keyboard: [
              [
                {
                  text: "💬 Написати лікарю в Telegram",
                  url: medTg.doctorTelegramUrl,
                },
              ],
            ],
          };
        }

        await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(bodyPayload),
          signal: AbortSignal.timeout(15000),
        });
      } catch {}
    }

    return { success: true, replyText: ackMsg };
  } catch (err: any) {
    return { success: false, error: err?.message };
  }
}
