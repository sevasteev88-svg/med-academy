import { createAdminClient } from "@/utils/supabase/admin";
import { getClubTelegramConfig } from "@/lib/club-telegram";
import { escapeTelegramHtml, getClubMedicalTelegramConfig } from "@/lib/medical-telegram";

/**
 * Надсилає сповіщення про оплату (або нерозпізнане поповнення) лікарю/адміну клубу в Telegram.
 * Пріоритет chat_id: TELEGRAM_BILLING_CHAT_ID -> медичний чат клубу -> загальний чат клубу.
 * Безпечний (fail-safe): ніколи не кидає виключень.
 */
export async function sendBillingAdminTelegramAlert(params: {
  clubId?: string | null;
  htmlText: string;
}): Promise<{ sent: boolean; reason?: string }> {
  try {
    const [clubTg, medTg] = await Promise.all([
      getClubTelegramConfig(params.clubId),
      getClubMedicalTelegramConfig(params.clubId),
    ]);

    const botToken = clubTg.botToken || medTg.botToken;
    const chatId =
      (process.env.TELEGRAM_BILLING_CHAT_ID || "").trim() ||
      medTg.medicalChatId ||
      clubTg.chatId ||
      "";

    if (!botToken || !chatId) {
      return { sent: false, reason: "not_configured" };
    }

    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: params.htmlText,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(3000),
    });

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      return { sent: false, reason: data?.description || `http_${res.status}` };
    }
    return { sent: true };
  } catch (err: any) {
    console.warn("[billing-telegram] Admin alert failed:", err?.message || err);
    return { sent: false, reason: "fetch_error" };
  }
}

/**
 * Надсилає батькам підтвердження успішної оплати та активації Паспорта здоров'я у Telegram.
 * Безпечний (fail-safe): ніколи не кидає виключень.
 */
export async function sendBillingParentTelegramConfirmation(params: {
  clubId: string;
  playerId: string;
  playerName: string;
  planName: string;
  amountUah: number;
  periodEndIso: string;
}): Promise<{ sentCount: number }> {
  try {
    const { botToken } = await getClubTelegramConfig(params.clubId);
    if (!botToken) {
      return { sentCount: 0 };
    }

    const supabase = createAdminClient();
    const [{ data: bindings }, { data: guardians }] = await Promise.all([
      supabase
        .from("player_telegram_bindings")
        .select("telegram_chat_id")
        .eq("club_id", params.clubId)
        .eq("player_id", params.playerId)
        .eq("status", "active"),
      supabase
        .from("guardians")
        .select("telegram_chat_id, is_primary")
        .eq("club_id", params.clubId)
        .eq("player_id", params.playerId)
        .order("is_primary", { ascending: false }),
    ]);

    const chatIds = new Set<string>();
    for (const row of bindings || []) {
      const id = row?.telegram_chat_id ? String(row.telegram_chat_id).trim() : "";
      if (id) chatIds.add(id);
    }
    for (const row of guardians || []) {
      const id = row?.telegram_chat_id ? String(row.telegram_chat_id).trim() : "";
      if (id) chatIds.add(id);
    }

    if (chatIds.size === 0) {
      return { sentCount: 0 };
    }

    const periodEndFormatted = new Date(params.periodEndIso).toLocaleDateString("uk-UA");
    const htmlText = [
      `✅ <b>Оплату отримано! Паспорт здоров&apos;я активовано</b>`,
      "",
      `👤 Гравець: <b>${escapeTelegramHtml(params.playerName)}</b>`,
      `📦 Тариф: ${escapeTelegramHtml(params.planName)} (${Math.round(params.amountUah)} грн)`,
      `📅 Доступ відкрито до: <b>${escapeTelegramHtml(periodEndFormatted)}</b>`,
      "",
      `Доступ автоматично відкрито як у кабінеті гравця, так і в сімейному кабінеті батьків. Дякуємо!`,
    ].join("\n");

    let sentCount = 0;
    await Promise.allSettled(
      Array.from(chatIds).map(async (chatId) => {
        const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            text: htmlText,
            parse_mode: "HTML",
            disable_web_page_preview: true,
          }),
          signal: AbortSignal.timeout(3000),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.ok) {
          sentCount++;
        }
      })
    );

    return { sentCount };
  } catch (err: any) {
    console.warn("[billing-telegram] Parent confirmation failed:", err?.message || err);
    return { sentCount: 0 };
  }
}
