import { createAdminClient } from "@/utils/supabase/admin";
import { DEFAULT_CLUB_ID } from "@/lib/auth";
import { decryptServerSecret } from "@/lib/server-crypto";
import { getClubTelegramConfig } from "@/lib/club-telegram";
import { DEFAULT_DOCTOR_PHONE, DEFAULT_DOCTOR_TG_URL } from "@/types/telegram";
import {
  buildMedicalAlertInlineKeyboard,
  buildParentContactAlertHtmlSection,
  fetchPlayerParentContacts,
  saveMedicalAlertContext,
  type ResolvedParentContact,
  type TelegramInlineKeyboardMarkup,
} from "@/lib/medical-parent-contact";
import type { MedicalAlertQuickAction } from "@/lib/injury-prefill";

export interface DoctorContactInfo {
  name: string | null;
  telegramUrl: string | null;
  phone: string | null;
}

export interface ClubMedicalTelegramConfig {
  botToken: string;
  botUsername: string;
  medicalChatId: string;
  doctorTelegramRaw: string;
  doctorTelegramUrl: string | null;
  doctorPhone: string | null;
  doctorName: string | null;
  medicalDigestAiSummaryEnabled: boolean;
}

/**
 * Нормалізує контакт Telegram лікаря (@username, username, t.me/..., або номер телефону)
 * у валідний https://t.me/... URL або повертає null.
 */
export function normalizeDoctorTelegramUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const fullTmeMatch = trimmed.match(/^https?:\/\/t\.me\/(.+)$/i);
  if (fullTmeMatch) {
    const rest = fullTmeMatch[1].trim();
    return rest ? `https://t.me/${rest}` : null;
  }

  const shortTmeMatch = trimmed.match(/^t\.me\/(.+)$/i);
  if (shortTmeMatch) {
    const rest = shortTmeMatch[1].trim();
    return rest ? `https://t.me/${rest}` : null;
  }

  if (trimmed.startsWith("@")) {
    const username = trimmed.slice(1).trim();
    return /^[a-zA-Z0-9_]{3,}$/.test(username) ? `https://t.me/${username}` : null;
  }

  const strippedPhone = trimmed.replace(/[\s()-]/g, "");
  if (/^\+?\d{10,15}$/.test(strippedPhone)) {
    let normalizedPhone = strippedPhone;
    if (!normalizedPhone.startsWith("+")) {
      normalizedPhone = /^0\d{9}$/.test(normalizedPhone)
        ? `+38${normalizedPhone}`
        : `+${normalizedPhone}`;
    }
    return `https://t.me/${normalizedPhone}`;
  }

  if (/^[a-zA-Z0-9_]{3,}$/.test(trimmed)) {
    return `https://t.me/${trimmed}`;
  }

  return null;
}

/**
 * Екранує спецсимволи для Telegram HTML parse_mode.
 */
export function escapeTelegramHtml(text: string): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Повертає конфігурацію медичного Telegram-чату та прямих контактів лікаря для конкретного клубу.
 * Суворо ізольовано по клубах: для не-дефолтних клубів ніколи не підставляє дані іншого клубу.
 */
export async function getClubMedicalTelegramConfig(
  clubId?: string | null
): Promise<ClubMedicalTelegramConfig> {
  const targetClubId = clubId || DEFAULT_CLUB_ID;
  const isNonDefaultClub = Boolean(clubId && clubId !== DEFAULT_CLUB_ID);

  const { botToken, botUsername } = await getClubTelegramConfig(targetClubId);

  let medicalChatId = "";
  let doctorTelegramRaw = "";
  let doctorPhoneRaw = "";
  let doctorName: string | null = null;
  let medicalDigestAiSummaryEnabled = false;

  try {
    const supabase = createAdminClient();
    const { data: club } = await supabase
      .from("clubs")
      .select("settings")
      .eq("id", targetClubId)
      .maybeSingle();

    const settings = ((club as any)?.settings || {}) as Record<string, any>;
    const tg = (settings.telegram || {}) as Record<string, any>;

    if (typeof tg.encrypted_medical_chat_id === "string" && tg.encrypted_medical_chat_id) {
      medicalChatId = decryptServerSecret(tg.encrypted_medical_chat_id) || "";
    }

    doctorTelegramRaw =
      typeof tg.doctor_telegram === "string" ? tg.doctor_telegram.trim() : "";
    doctorPhoneRaw =
      typeof tg.doctor_phone === "string" ? tg.doctor_phone.trim() : "";

    const rawDocName = settings.matchday_protocol?.default_doctor_name;
    doctorName =
      typeof rawDocName === "string" && rawDocName.trim().length > 0
        ? rawDocName.trim()
        : null;
    medicalDigestAiSummaryEnabled = Boolean(
      tg.medical_digest_ai_summary_enabled
    );
  } catch (err) {
    console.error("[medical-telegram] Failed to load club medical Telegram config:", err);
  }

  const effectiveDoctorTelegram =
    doctorTelegramRaw || (!isNonDefaultClub ? DEFAULT_DOCTOR_TG_URL : "");
  const doctorPhone =
    doctorPhoneRaw || (!isNonDefaultClub ? DEFAULT_DOCTOR_PHONE : null);
  const doctorTelegramUrl = normalizeDoctorTelegramUrl(effectiveDoctorTelegram);

  return {
    botToken,
    botUsername,
    medicalChatId,
    doctorTelegramRaw,
    doctorTelegramUrl,
    doctorPhone,
    doctorName,
    medicalDigestAiSummaryEnabled,
  };
}

/**
 * Надсилає алерт у закритий мед-чат клубу через власного Telegram-бота клубу.
 * Безпечний (fail-safe): ніколи не кидає виключень і не блокує запис у БД.
 */
export async function sendClubMedicalChatAlert(params: {
  clubId?: string | null;
  htmlText: string;
  playerId?: string;
  quickActions?: MedicalAlertQuickAction[];
}): Promise<{ sent: boolean; reason?: string }> {
  try {
    const targetClubId = params.clubId || DEFAULT_CLUB_ID;
    const config = await getClubMedicalTelegramConfig(targetClubId);
    if (!config.botToken || !config.medicalChatId) {
      return { sent: false, reason: "not_configured" };
    }

    const rawAppUrl = (
      process.env.NEXT_PUBLIC_APP_URL ||
      process.env.NEXT_PUBLIC_SITE_URL ||
      ""
    )
      .trim()
      .replace(/\/+$/, "");

    let finalHtmlText = params.htmlText;
    let replyMarkup: TelegramInlineKeyboardMarkup | undefined;
    let playerDisplayName = "Гравець";

    if (params.playerId) {
      let contacts: ResolvedParentContact[] = [];
      try {
        const fetched = await fetchPlayerParentContacts({
          clubId: targetClubId,
          playerId: params.playerId,
        });
        contacts = fetched.contacts;
        if (fetched.playerName) {
          playerDisplayName = fetched.playerName;
        }
      } catch {
        contacts = [];
      }

      const hasBoundParent = contacts.some((c) => Boolean(c.telegramChatId));
      const contactSection = buildParentContactAlertHtmlSection(contacts, hasBoundParent);
      if (contactSection) {
        finalHtmlText = `${finalHtmlText}\n\n${contactSection}`;
      }

      replyMarkup = buildMedicalAlertInlineKeyboard({
        playerId: params.playerId,
        appUrl: rawAppUrl,
        contacts,
        quickActions: params.quickActions,
      });
    }

    const res = await fetch(
      `https://api.telegram.org/bot${config.botToken}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: config.medicalChatId,
          text: finalHtmlText,
          parse_mode: "HTML",
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        }),
        signal: AbortSignal.timeout(10000),
      }
    );

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      return {
        sent: false,
        reason: data?.description || `http_${res.status}`,
      };
    }

    if (params.playerId && data?.result?.message_id) {
      try {
        await saveMedicalAlertContext({
          clubId: targetClubId,
          messageId: data.result.message_id,
          playerId: params.playerId,
          playerName: playerDisplayName,
        });
      } catch {}
    }

    return { sent: true };
  } catch (err: any) {
    console.warn("[medical-telegram] Alert delivery failed:", err?.message || err);
    return { sent: false, reason: "fetch_error" };
  }
}
