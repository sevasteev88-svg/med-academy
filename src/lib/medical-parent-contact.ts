import { createAdminClient } from "@/utils/supabase/admin";
import { logAudit } from "@/lib/audit";
import { getClubDate, getClubTimezone } from "@/lib/club-timezone";
import {
  escapeTelegramHtmlText,
  formatRecommendationTelegramHtml,
} from "@/lib/telegram-recipients";
import type { TelegramWebhookUpdate } from "@/types/telegram";
import type { MedicalAlertQuickAction } from "@/lib/injury-prefill";

export interface ResolvedParentContact {
  key: string;
  name: string | null;
  relationLabel: string | null;
  phone: string | null;
  telegramUsername: string | null;
  telegramChatId: string | null;
  directTelegramUrl: string | null;
  urlSource: "username" | "phone" | null;
}

export interface MedicalAlertContextRecord {
  playerId: string;
  clubId: string;
  playerName: string;
  createdAt: string;
}

export interface MedicalPendingReplyRecord {
  playerId: string;
  clubId: string;
  playerName: string;
  targetChatIds: string[];
  targetLabel: string;
  promptMessageId?: number;
  createdAt: string;
  expiresAt: string;
}

export interface MedicalReplyCallbackParsed {
  kind: "cancel" | "reply";
  playerId?: string;
  target?: string; // "pick" | "all" | chatId
}

export interface MedicalConfigForParentReply {
  botToken: string;
  medicalChatId: string;
  doctorName: string | null;
  doctorPhone: string | null;
  doctorTelegramUrl: string | null;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMPACT_UUID_REGEX = /^[0-9a-f]{32}$/i;
const CHAT_ID_REGEX = /^-?\d{1,20}$/;

const MAX_CONTACTS = 4;
const MAX_DIRECT_BUTTONS = 3;
const MAX_BUTTON_LABEL_LEN = 34;
const ALERT_CONTEXT_MAX_ENTRIES = 100;
const ALERT_CONTEXT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const PENDING_REPLY_TTL_MS = 15 * 60 * 1000; // 15 minutes

/**
 * Normalizes a parent phone number into E.164 format (+380...).
 */
export function normalizeParentPhoneToE164(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const stripped = trimmed.replace(/[\s().-]/g, "");
  if (!/^\+?\d{10,15}$/.test(stripped)) return null;

  if (stripped.startsWith("+")) {
    return stripped;
  }
  if (/^380\d{9}$/.test(stripped)) {
    return `+${stripped}`;
  }
  if (/^80\d{9}$/.test(stripped)) {
    return `+3${stripped}`;
  }
  if (/^0\d{9}$/.test(stripped)) {
    return `+38${stripped}`;
  }
  return `+${stripped}`;
}

/**
 * Computes a deduplication key for phone numbers (last 9 digits when >= 9 digits).
 */
export function normalizePhoneDedupeKey(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 7) return null;
  return digits.length >= 9 ? digits.slice(-9) : digits;
}

/**
 * Normalizes a Telegram username (@user, user, t.me/user) into bare username.
 */
export function normalizeParentUsername(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  let value = raw.trim();
  if (!value) return null;

  const fullMatch = value.match(/^https?:\/\/t\.me\/([^/?#]+)/i);
  if (fullMatch) {
    value = fullMatch[1];
  } else {
    const shortMatch = value.match(/^t\.me\/([^/?#]+)/i);
    if (shortMatch) {
      value = shortMatch[1];
    }
  }

  if (value.startsWith("@")) {
    value = value.slice(1);
  }
  value = value.trim();

  return /^[a-zA-Z0-9_]{3,}$/.test(value) ? value : null;
}

/**
 * Maps relation codes to Ukrainian display labels.
 */
export function formatRelationLabelUa(relation?: string | null): string | null {
  if (!relation || typeof relation !== "string") return null;
  const trimmed = relation.trim();
  if (!trimmed) return null;

  switch (trimmed.toLowerCase()) {
    case "mother":
      return "мама";
    case "father":
      return "тато";
    case "guardian":
      return "опікун";
    case "other":
      return "представник";
    default:
      return trimmed;
  }
}

export interface BuildResolvedParentContactsInput {
  guardianRows?: Array<{
    id?: string | null;
    full_name?: string | null;
    relation?: string | null;
    phone?: string | null;
    telegram_chat_id?: string | null;
    is_primary?: boolean | null;
  }> | null;
  parentBindings?: Array<{
    chatId?: string | number | null;
    username?: string | null;
    name?: string | null;
    status?: string | null;
    boundAt?: string | null;
  }> | null;
  emergencyContacts?: {
    primaryName?: string | null;
    primaryPhone?: string | null;
    secondaryName?: string | null;
    secondaryPhone?: string | null;
  } | null;
}

function finalizeDirectUrl(
  username: string | null,
  phone: string | null
): { directTelegramUrl: string | null; urlSource: "username" | "phone" | null } {
  if (username) {
    return {
      directTelegramUrl: `https://t.me/${username}`,
      urlSource: "username",
    };
  }
  const e164 = normalizeParentPhoneToE164(phone);
  if (e164) {
    return {
      directTelegramUrl: `https://t.me/${e164}`,
      urlSource: "phone",
    };
  }
  return {
    directTelegramUrl: null,
    urlSource: null,
  };
}

function normalizeCleanString(val: unknown): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeChatId(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

/**
 * Merges and deduplicates parent contacts from guardians, parent_telegram_bindings,
 * and emergency_contacts (at most 4 contacts).
 */
export function buildResolvedParentContacts(
  input: BuildResolvedParentContactsInput
): ResolvedParentContact[] {
  const results: ResolvedParentContact[] = [];
  const seenChatIds = new Set<string>();
  const seenPhoneKeys = new Set<string>();
  const matchedBindingChatIds = new Set<string>();

  const activeBindingsByChatId = new Map<
    string,
    { chatId: string; username: string | null; name: string | null }
  >();

  for (const b of input.parentBindings || []) {
    if (b?.status !== "active") continue;
    const chatId = normalizeChatId(b.chatId);
    if (!chatId) continue;
    const username = normalizeParentUsername(b.username);
    const name = normalizeCleanString(b.name);
    const existing = activeBindingsByChatId.get(chatId);
    if (existing) {
      activeBindingsByChatId.set(chatId, {
        chatId,
        username: existing.username ?? username,
        name: existing.name ?? name,
      });
    } else {
      activeBindingsByChatId.set(chatId, { chatId, username, name });
    }
  }

  // Step A: Map guardian rows (ordered is_primary DESC, created_at ASC)
  for (const g of input.guardianRows || []) {
    if (results.length >= MAX_CONTACTS) break;

    const chatId = normalizeChatId(g?.telegram_chat_id);
    const phoneRaw = normalizeCleanString(g?.phone);
    const phone = normalizeParentPhoneToE164(phoneRaw) || phoneRaw;
    const phoneKey = normalizePhoneDedupeKey(phoneRaw);
    const binding = chatId ? activeBindingsByChatId.get(chatId) : undefined;

    if (chatId && seenChatIds.has(chatId)) continue;
    if (phoneKey && seenPhoneKeys.has(phoneKey) && !chatId) continue;

    if (binding) {
      matchedBindingChatIds.add(binding.chatId);
    }

    const name = normalizeCleanString(g?.full_name) ?? binding?.name ?? null;
    const relationLabel = formatRelationLabelUa(g?.relation);
    const telegramUsername = binding?.username ?? null;
    const { directTelegramUrl, urlSource } = finalizeDirectUrl(telegramUsername, phone);

    if (chatId) seenChatIds.add(chatId);
    if (phoneKey) seenPhoneKeys.add(phoneKey);

    results.push({
      key: g?.id ? `guardian:${g.id}` : `guardian:${results.length}`,
      name,
      relationLabel,
      phone,
      telegramUsername,
      telegramChatId: chatId,
      directTelegramUrl,
      urlSource,
    });
  }

  // Step B: Add remaining unmatched active parent bindings
  for (const [chatId, binding] of activeBindingsByChatId.entries()) {
    if (results.length >= MAX_CONTACTS) break;
    if (matchedBindingChatIds.has(chatId) || seenChatIds.has(chatId)) continue;

    seenChatIds.add(chatId);
    const { directTelegramUrl, urlSource } = finalizeDirectUrl(binding.username, null);

    results.push({
      key: `binding:${chatId}`,
      name: binding.name,
      relationLabel: null,
      phone: null,
      telegramUsername: binding.username,
      telegramChatId: chatId,
      directTelegramUrl,
      urlSource,
    });
  }

  // Step C: Add emergency contacts only when phone key isn't already present
  const ec = input.emergencyContacts;
  if (ec) {
    const emergencyCandidates = [
      { name: ec.primaryName, phone: ec.primaryPhone, tag: "primary" },
      { name: ec.secondaryName, phone: ec.secondaryPhone, tag: "secondary" },
    ];
    for (const candidate of emergencyCandidates) {
      if (results.length >= MAX_CONTACTS) break;
      const phoneRaw = normalizeCleanString(candidate.phone);
      const phoneKey = normalizePhoneDedupeKey(phoneRaw);
      if (!phoneRaw || !phoneKey) continue;
      if (seenPhoneKeys.has(phoneKey)) continue;

      seenPhoneKeys.add(phoneKey);
      const phone = normalizeParentPhoneToE164(phoneRaw) || phoneRaw;
      const { directTelegramUrl, urlSource } = finalizeDirectUrl(null, phone);

      results.push({
        key: `ec:${candidate.tag}:${phoneKey}`,
        name: normalizeCleanString(candidate.name),
        relationLabel: null,
        phone,
        telegramUsername: null,
        telegramChatId: null,
        directTelegramUrl,
        urlSource,
      });
    }
  }

  return results;
}

function truncateLabel(text: string, maxLen: number = MAX_BUTTON_LABEL_LEN): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

/**
 * Compact human-readable label for a parent contact (max 34 chars).
 */
export function buildParentContactLabel(
  contact: ResolvedParentContact,
  index: number
): string {
  let raw = "";
  if (contact.name && contact.relationLabel) {
    raw = `${contact.name} (${contact.relationLabel})`;
  } else if (contact.name) {
    raw = contact.name;
  } else if (contact.relationLabel) {
    raw = contact.relationLabel;
  } else if (contact.telegramUsername) {
    raw = `@${contact.telegramUsername}`;
  } else {
    raw = index === 0 ? "батьки" : `батьки #${index + 1}`;
  }
  return truncateLabel(raw, MAX_BUTTON_LABEL_LEN);
}

/**
 * Formats the HTML section appended to medical Telegram alerts when parent contacts exist.
 */
export function buildParentContactAlertHtmlSection(
  contacts: ResolvedParentContact[],
  hasBoundParent: boolean
): string {
  if (!contacts || contacts.length === 0) {
    return "";
  }

  const lines: string[] = ["👨‍👩‍👦 <b>Контакти батьків:</b>"];

  contacts.forEach((contact, idx) => {
    const label = buildParentContactLabel(contact, idx);
    const parts: string[] = [escapeTelegramHtmlText(label)];

    if (contact.phone) {
      parts.push(`<code>${escapeTelegramHtmlText(contact.phone)}</code>`);
    }
    if (contact.telegramUsername) {
      parts.push(`@${escapeTelegramHtmlText(contact.telegramUsername)}`);
    } else if (contact.telegramChatId && !contact.phone) {
      parts.push("(бот підключено)");
    }

    lines.push(`• ${parts.join(" · ")}`);
  });

  if (hasBoundParent) {
    lines.push(
      "<i>↩️ Відповідайте на це повідомлення (Reply) або тисніть кнопку нижче, щоб написати батькам через бота.</i>"
    );
  }

  return lines.join("\n");
}

/**
 * Strips hyphens from a UUID so Telegram callback_data stays well under 64 bytes.
 */
export function compactUuid(uuid: string): string {
  return String(uuid || "").trim().replace(/-/g, "").toLowerCase();
}

/**
 * Restores a standard hyphenated UUID from a 32-char hex string.
 */
export function expandUuid(compact: string): string | null {
  const clean = String(compact || "").trim().toLowerCase();
  if (!COMPACT_UUID_REGEX.test(clean)) return null;
  return `${clean.slice(0, 8)}-${clean.slice(8, 12)}-${clean.slice(12, 16)}-${clean.slice(16, 20)}-${clean.slice(20, 32)}`;
}

/**
 * Parses `mrp_cancel` or `mrp:<uuid32>:<pick|all|chatId>` callback data.
 */
export function parseMedicalReplyCallbackData(
  data?: string | null
): MedicalReplyCallbackParsed | null {
  if (!data || typeof data !== "string") return null;
  const trimmed = data.trim();
  if (trimmed === "mrp_cancel") {
    return { kind: "cancel" };
  }
  if (!trimmed.startsWith("mrp:")) return null;

  const parts = trimmed.split(":");
  if (parts.length !== 3) return null;

  const playerId = expandUuid(parts[1]);
  const target = parts[2].trim();
  if (!playerId) return null;
  if (target !== "pick" && target !== "all" && !CHAT_ID_REGEX.test(target)) {
    return null;
  }

  return { kind: "reply", playerId, target };
}

export type TelegramInlineButton =
  | { text: string; url: string }
  | { text: string; callback_data: string };

export interface TelegramInlineKeyboardMarkup {
  inline_keyboard: Array<Array<TelegramInlineButton>>;
}

/**
 * Builds the inline keyboard for club medical alerts:
 * - Row 1 (if valid non-localhost appUrl): open player card
 * - Next rows: direct Telegram URL buttons for up to 3 parents
 * - Final row (if valid UUID playerId and bound parent exists): reply via bot
 */
export function buildMedicalAlertInlineKeyboard(params: {
  playerId?: string;
  appUrl?: string;
  contacts: ResolvedParentContact[];
  quickActions?: MedicalAlertQuickAction[];
}): TelegramInlineKeyboardMarkup | undefined {
  const rows: Array<Array<TelegramInlineButton>> = [];

  // Row 1: Open player card (must remain inline_keyboard[0][0] when configured)
  const rawAppUrl = (params.appUrl || "").trim().replace(/\/+$/, "");
  let validBaseUrl: string | null = null;
  if (/^https?:\/\/.+/i.test(rawAppUrl)) {
    try {
      const parsed = new URL(rawAppUrl);
      if (parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
        validBaseUrl = rawAppUrl;
      }
    } catch {
      validBaseUrl = null;
    }
  }

  if (params.playerId && validBaseUrl) {
    rows.push([
      {
        text: "👤 Відкрити картку гравця",
        url: `${validBaseUrl}/players/${encodeURIComponent(params.playerId)}`,
      },
    ]);
  }

  // Optional Row 2: direct injury / illness fixation actions from Telegram alert
  if (validBaseUrl && params.quickActions && params.quickActions.length > 0) {
    const actionButtons: TelegramInlineButton[] = params.quickActions
      .filter((a) => a && a.text && a.path && a.path.startsWith("/"))
      .slice(0, 2)
      .map((a) => ({
        text: a.text,
        url: `${validBaseUrl}${a.path}`,
      }));
    if (actionButtons.length > 0) {
      rows.push(actionButtons);
    }
  }

  // Next rows: direct personal Telegram links (deduplicated by URL, max 3)
  const seenUrls = new Set<string>();
  let directCount = 0;
  for (let i = 0; i < params.contacts.length && directCount < MAX_DIRECT_BUTTONS; i++) {
    const contact = params.contacts[i];
    const url = contact.directTelegramUrl;
    if (!url || !/^https:\/\/t\.me\//i.test(url)) continue;
    const normUrl = url.toLowerCase();
    if (seenUrls.has(normUrl)) continue;
    seenUrls.add(normUrl);

    const label = buildParentContactLabel(contact, i);
    rows.push([
      {
        text: `💬 Telegram: ${label}`,
        url,
      },
    ]);
    directCount++;
  }

  // Final row: in-bot reply button if playerId is a valid UUID and at least 1 bound parent exists
  if (params.playerId && UUID_REGEX.test(params.playerId)) {
    const boundChatIds = Array.from(
      new Set(
        params.contacts
          .map((c) => c.telegramChatId)
          .filter((cid): cid is string => Boolean(cid && CHAT_ID_REGEX.test(cid)))
      )
    );

    if (boundChatIds.length === 1) {
      const callbackData = `mrp:${compactUuid(params.playerId)}:${boundChatIds[0]}`;
      if (Buffer.byteLength(callbackData, "utf8") <= 64) {
        rows.push([
          {
            text: "✉️ Відповісти через бота",
            callback_data: callbackData,
          },
        ]);
      }
    } else if (boundChatIds.length >= 2) {
      const callbackData = `mrp:${compactUuid(params.playerId)}:pick`;
      if (Buffer.byteLength(callbackData, "utf8") <= 64) {
        rows.push([
          {
            text: "✉️ Відповісти через бота",
            callback_data: callbackData,
          },
        ]);
      }
    }
  }

  return rows.length > 0 ? { inline_keyboard: rows } : undefined;
}

/**
 * Keeps at most 100 newest alert contexts within the last 7 days.
 */
export function pruneMedicalAlertContexts(
  map: Record<string, MedicalAlertContextRecord> | null | undefined,
  nowMs: number = Date.now()
): Record<string, MedicalAlertContextRecord> {
  if (!map || typeof map !== "object") return {};
  const cutoff = nowMs - ALERT_CONTEXT_TTL_MS;

  const entries = Object.entries(map).filter(([, rec]) => {
    if (!rec || typeof rec !== "object" || !rec.playerId) return false;
    const ts = Date.parse(rec.createdAt || "");
    return Number.isFinite(ts) ? ts >= cutoff : true;
  });

  entries.sort((a, b) => {
    const ta = Date.parse(a[1]?.createdAt || "") || 0;
    const tb = Date.parse(b[1]?.createdAt || "") || 0;
    return tb - ta;
  });

  const kept: Record<string, MedicalAlertContextRecord> = {};
  for (const [k, v] of entries.slice(0, ALERT_CONTEXT_MAX_ENTRIES)) {
    kept[k] = v;
  }
  return kept;
}

/**
 * Drops expired pending replies (past 15-min TTL).
 */
export function pruneMedicalPendingReplies(
  map: Record<string, MedicalPendingReplyRecord> | null | undefined,
  nowMs: number = Date.now()
): Record<string, MedicalPendingReplyRecord> {
  if (!map || typeof map !== "object") return {};
  const kept: Record<string, MedicalPendingReplyRecord> = {};
  for (const [k, rec] of Object.entries(map)) {
    if (!rec || typeof rec !== "object" || !rec.playerId) continue;
    const exp = Date.parse(rec.expiresAt || "");
    if (!Number.isFinite(exp) || exp <= nowMs) continue;
    kept[k] = rec;
  }
  return kept;
}

/**
 * Fetches parent contacts and player display name for a player in a club.
 * Completely fail-safe: returns empty contacts on DB errors.
 */
export async function fetchPlayerParentContacts(params: {
  clubId: string;
  playerId: string;
  clubSettings?: Record<string, any> | null;
}): Promise<{ contacts: ResolvedParentContact[]; playerName: string }> {
  const admin = createAdminClient();
  let guardianRows: any[] = [];
  let emergencyContacts: BuildResolvedParentContactsInput["emergencyContacts"] = null;
  let clubSettings = params.clubSettings ?? null;
  let playerName = "Гравець";

  const tasks: Promise<void>[] = [];

  tasks.push(
    (async () => {
      try {
        const { data } = await admin
          .from("guardians")
          .select("id, full_name, relation, phone, telegram_chat_id, is_primary")
          .eq("player_id", params.playerId)
          .eq("club_id", params.clubId)
          .order("is_primary", { ascending: false })
          .order("created_at", { ascending: true });
        if (Array.isArray(data)) guardianRows = data;
      } catch {}
    })()
  );

  tasks.push(
    (async () => {
      try {
        const { data } = await admin
          .from("player_anamnesis")
          .select("data")
          .eq("player_id", params.playerId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        const ec = (data as any)?.data?.emergency_contacts;
        if (ec && typeof ec === "object") {
          emergencyContacts = ec;
        }
      } catch {}
    })()
  );

  tasks.push(
    (async () => {
      try {
        const { data } = await admin
          .from("players")
          .select("first_name, last_name")
          .eq("id", params.playerId)
          .maybeSingle();
        if (data) {
          const full = `${(data as any).last_name || ""} ${(data as any).first_name || ""}`.trim();
          if (full) playerName = full;
        }
      } catch {}
    })()
  );

  if (!clubSettings) {
    tasks.push(
      (async () => {
        try {
          const { data } = await admin
            .from("clubs")
            .select("settings")
            .eq("id", params.clubId)
            .maybeSingle();
          clubSettings = ((data as any)?.settings as Record<string, any>) || {};
        } catch {
          clubSettings = {};
        }
      })()
    );
  }

  await Promise.all(tasks);

  const rawBindings = (clubSettings as any)?.parent_telegram_bindings?.[params.playerId];
  const parentBindings = Array.isArray(rawBindings) ? rawBindings : [];

  const contacts = buildResolvedParentContacts({
    guardianRows,
    parentBindings,
    emergencyContacts,
  });

  return { contacts, playerName };
}

/**
 * Persists a sent medical alert message context so doctors can Swipe-Reply directly on it.
 * Fail-safe: never throws.
 */
export async function saveMedicalAlertContext(params: {
  clubId: string;
  messageId: number | string;
  playerId: string;
  playerName: string;
}): Promise<void> {
  try {
    const admin = createAdminClient();
    const { data: clubRow } = await admin
      .from("clubs")
      .select("id, settings")
      .eq("id", params.clubId)
      .maybeSingle();

    if (!clubRow) return;
    const settings = ((clubRow as any).settings as Record<string, any>) || {};
    const pruned = pruneMedicalAlertContexts(settings.medical_alert_contexts);
    pruned[String(params.messageId)] = {
      playerId: params.playerId,
      clubId: params.clubId,
      playerName: params.playerName || "Гравець",
      createdAt: new Date().toISOString(),
    };

    await admin
      .from("clubs")
      .update({
        settings: {
          ...settings,
          medical_alert_contexts: pruned,
        },
      } as any)
      .eq("id", params.clubId);
  } catch {}
}

async function telegramApiPost(
  botToken: string,
  method: string,
  payload: Record<string, any>
): Promise<any> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
    return await res.json().catch(() => null);
  } catch {
    return null;
  }
}

async function sendBotHtmlMessage(
  botToken: string,
  chatId: string,
  htmlText: string,
  extra?: Record<string, any>
): Promise<any> {
  return telegramApiPost(botToken, "sendMessage", {
    chat_id: chatId,
    text: htmlText,
    parse_mode: "HTML",
    ...(extra || {}),
  });
}

/**
 * Handles inline button clicks (`mrp:*` and `mrp_cancel`) in the club's medical chat.
 */
export async function handleMedicalChatCallbackQuery(params: {
  callbackQuery: NonNullable<TelegramWebhookUpdate["callback_query"]>;
  clubId: string;
  medConfig: MedicalConfigForParentReply;
}): Promise<{ handled: boolean }> {
  const { callbackQuery, clubId, medConfig } = params;
  const parsed = parseMedicalReplyCallbackData(callbackQuery.data);
  if (!parsed) {
    return { handled: false };
  }

  const chatId = String(callbackQuery.message?.chat.id || callbackQuery.from.id).trim();
  const configuredMedChatId = String(medConfig.medicalChatId || "").trim();

  // Security check: only allow actions originating from the club's configured medical chat
  if (!configuredMedChatId || chatId !== configuredMedChatId) {
    if (medConfig.botToken) {
      await telegramApiPost(medConfig.botToken, "answerCallbackQuery", {
        callback_query_id: callbackQuery.id,
        text: "Недоступно в цьому чаті.",
      });
    }
    return { handled: false };
  }

  if (!medConfig.botToken) {
    return { handled: true };
  }

  await telegramApiPost(medConfig.botToken, "answerCallbackQuery", {
    callback_query_id: callbackQuery.id,
  });

  const fromUserId = String(callbackQuery.from.id);
  const pendingKey = `${configuredMedChatId}:${fromUserId}`;
  const admin = createAdminClient();

  if (parsed.kind === "cancel") {
    try {
      const { data: clubRow } = await admin
        .from("clubs")
        .select("id, settings")
        .eq("id", clubId)
        .maybeSingle();
      if (clubRow) {
        const settings = ((clubRow as any).settings as Record<string, any>) || {};
        const pending = pruneMedicalPendingReplies(settings.medical_pending_replies);
        delete pending[pendingKey];
        await admin
          .from("clubs")
          .update({
            settings: {
              ...settings,
              medical_pending_replies: pending,
            },
          } as any)
          .eq("id", clubId);
      }
    } catch {}

    await sendBotHtmlMessage(
      medConfig.botToken,
      configuredMedChatId,
      "❌ Відправку скасовано."
    );
    return { handled: true };
  }

  const playerId = parsed.playerId!;
  const target = parsed.target!;

  // Verify player belongs to this club
  const { data: playerRow } = await admin
    .from("players")
    .select("id, club_id, first_name, last_name")
    .eq("id", playerId)
    .eq("club_id", clubId)
    .maybeSingle();

  if (!playerRow) {
    await sendBotHtmlMessage(
      medConfig.botToken,
      configuredMedChatId,
      "⚠️ Гравця не знайдено у вашому клубі."
    );
    return { handled: true };
  }

  const { contacts, playerName } = await fetchPlayerParentContacts({
    clubId,
    playerId,
  });
  const boundContacts = contacts.filter((c) => Boolean(c.telegramChatId));

  if (boundContacts.length === 0) {
    await sendBotHtmlMessage(
      medConfig.botToken,
      configuredMedChatId,
      `ℹ️ Батьки гравця <b>${escapeTelegramHtmlText(playerName)}</b> ще не підключили Telegram-бота. Скористайтеся кнопкою прямого переходу в Telegram або телефоном.`
    );
    return { handled: true };
  }

  // Re-check target strictly against active bound parents from DB/settings
  if (target === "pick" && boundContacts.length >= 2) {
    const cUuid = compactUuid(playerId);
    const pickerRows: Array<Array<TelegramInlineButton>> = [];

    boundContacts.forEach((contact, idx) => {
      const cid = contact.telegramChatId!;
      const label = buildParentContactLabel(contact, idx);
      const cb = `mrp:${cUuid}:${cid}`;
      if (Buffer.byteLength(cb, "utf8") <= 64) {
        pickerRows.push([{ text: `👤 ${label}`, callback_data: cb }]);
      }
    });

    pickerRows.push([
      { text: "👨‍👩‍👦 Обом батькам", callback_data: `mrp:${cUuid}:all` },
    ]);
    pickerRows.push([{ text: "❌ Скасувати", callback_data: "mrp_cancel" }]);

    await sendBotHtmlMessage(
      medConfig.botToken,
      configuredMedChatId,
      `Оберіть, кому надіслати повідомлення щодо гравця <b>${escapeTelegramHtmlText(playerName)}</b>:`,
      { reply_markup: { inline_keyboard: pickerRows } }
    );
    return { handled: true };
  }

  let selectedContacts: ResolvedParentContact[] = [];
  let targetLabel = "";

  if (target === "all" || (target === "pick" && boundContacts.length === 1)) {
    selectedContacts = boundContacts;
    targetLabel =
      boundContacts.length === 1
        ? buildParentContactLabel(boundContacts[0], 0)
        : "обом батькам";
  } else {
    const foundIdx = boundContacts.findIndex((c) => c.telegramChatId === target);
    if (foundIdx < 0) {
      await sendBotHtmlMessage(
        medConfig.botToken,
        configuredMedChatId,
        "⚠️ Обраний контакт батьків більше не активний або не належить цьому гравцю."
      );
      return { handled: true };
    }
    selectedContacts = [boundContacts[foundIdx]];
    targetLabel = buildParentContactLabel(boundContacts[foundIdx], foundIdx);
  }

  const promptRes = await sendBotHtmlMessage(
    medConfig.botToken,
    configuredMedChatId,
    `✉️ Напишіть повідомлення для <b>${escapeTelegramHtmlText(targetLabel)}</b> (гравець: <b>${escapeTelegramHtmlText(playerName)}</b>) у відповідь на це повідомлення.\n\n<i>Для скасування надішліть /cancel.</i>`,
    {
      reply_markup: {
        force_reply: true,
        selective: true,
      },
    }
  );

  const promptMessageId =
    typeof promptRes?.result?.message_id === "number"
      ? promptRes.result.message_id
      : undefined;

  const nowMs = Date.now();
  const pendingRecord: MedicalPendingReplyRecord = {
    playerId,
    clubId,
    playerName,
    targetChatIds: selectedContacts.map((c) => c.telegramChatId!),
    targetLabel,
    promptMessageId,
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + PENDING_REPLY_TTL_MS).toISOString(),
  };

  try {
    const { data: clubRow } = await admin
      .from("clubs")
      .select("id, settings")
      .eq("id", clubId)
      .maybeSingle();

    if (clubRow) {
      const settings = ((clubRow as any).settings as Record<string, any>) || {};
      const pending = pruneMedicalPendingReplies(settings.medical_pending_replies, nowMs);
      pending[pendingKey] = pendingRecord;

      await admin
        .from("clubs")
        .update({
          settings: {
            ...settings,
            medical_pending_replies: pending,
          },
        } as any)
        .eq("id", clubId);
    }
  } catch {}

  return { handled: true };
}

/**
 * Handles replies from the medical chat (either replying to the force_reply prompt,
 * direct Swipe-Reply on a medical alert, or /cancel).
 */
export async function handleMedicalChatTextReply(params: {
  message: NonNullable<TelegramWebhookUpdate["message"]>;
  text: string;
  clubId: string;
  medConfig: MedicalConfigForParentReply;
}): Promise<{ handled: boolean; replyText?: string }> {
  const { message, text, clubId, medConfig } = params;
  const chatId = String(message.chat.id).trim();
  const configuredMedChatId = String(medConfig.medicalChatId || "").trim();

  if (!configuredMedChatId || chatId !== configuredMedChatId) {
    return { handled: false };
  }

  const fromUserId = String(message.from?.id || message.chat.id).trim();
  const pendingKey = `${configuredMedChatId}:${fromUserId}`;
  const admin = createAdminClient();

  let clubSettings: Record<string, any> = {};
  try {
    const { data: clubRow } = await admin
      .from("clubs")
      .select("id, settings")
      .eq("id", clubId)
      .maybeSingle();
    clubSettings = ((clubRow as any)?.settings as Record<string, any>) || {};
  } catch {
    return { handled: false };
  }

  const nowMs = Date.now();
  const pendingMap = pruneMedicalPendingReplies(clubSettings.medical_pending_replies, nowMs);
  const contextsMap = pruneMedicalAlertContexts(clubSettings.medical_alert_contexts, nowMs);
  const userPending = pendingMap[pendingKey];
  const replyToId = message.reply_to_message?.message_id;

  // Priority 1: /cancel clears active pending reply
  if (text === "/cancel" || text.startsWith("/cancel@")) {
    if (!userPending) {
      return { handled: false };
    }
    delete pendingMap[pendingKey];
    try {
      await admin
        .from("clubs")
        .update({
          settings: {
            ...clubSettings,
            medical_pending_replies: pendingMap,
          },
        } as any)
        .eq("id", clubId);
    } catch {}
    const cancelMsg = "❌ Відправку скасовано.";
    if (medConfig.botToken) {
      await sendBotHtmlMessage(medConfig.botToken, configuredMedChatId, cancelMsg);
    }
    return { handled: true, replyText: cancelMsg };
  }

  // Never forward slash commands (e.g., /status, /menu) to parents
  if (text.startsWith("/")) {
    return { handled: false };
  }

  let matchedPlayerId: string | null = null;
  let matchedPlayerName = "Гравець";
  let requestedTargetChatIds: string[] | null = null;
  let targetLabel = "";
  let clearPendingKey = false;

  // Priority 2: reply_to_message matches pending promptMessageId
  if (replyToId !== undefined) {
    const promptMatchEntry = Object.entries(pendingMap).find(
      ([, rec]) => rec.promptMessageId === replyToId
    );
    if (promptMatchEntry) {
      const [key, rec] = promptMatchEntry;
      matchedPlayerId = rec.playerId;
      matchedPlayerName = rec.playerName;
      requestedTargetChatIds = rec.targetChatIds;
      targetLabel = rec.targetLabel;
      clearPendingKey = key === pendingKey || true;
      delete pendingMap[key];
    }
  }

  // Priority 3: direct Swipe-Reply on a medical alert message
  if (!matchedPlayerId && replyToId !== undefined) {
    const ctx = contextsMap[String(replyToId)];
    if (ctx && ctx.clubId === clubId) {
      matchedPlayerId = ctx.playerId;
      matchedPlayerName = ctx.playerName || "Гравець";
      requestedTargetChatIds = null; // send to all currently active bound parents
    }
  }

  // Priority 4: private chat with active non-expired pending reply
  if (!matchedPlayerId && message.chat.type === "private" && userPending) {
    matchedPlayerId = userPending.playerId;
    matchedPlayerName = userPending.playerName;
    requestedTargetChatIds = userPending.targetChatIds;
    targetLabel = userPending.targetLabel;
    clearPendingKey = true;
    delete pendingMap[pendingKey];
  }

  // Priority 5: ignore unrelated messages (do not accidentally forward group chatter)
  if (!matchedPlayerId) {
    return { handled: false };
  }

  // Re-verify player belongs to clubId
  const { data: playerRow } = await admin
    .from("players")
    .select("id, club_id, first_name, last_name")
    .eq("id", matchedPlayerId)
    .eq("club_id", clubId)
    .maybeSingle();

  if (!playerRow) {
    const errMsg = "⚠️ Гравця не знайдено у вашому клубі.";
    if (medConfig.botToken) {
      await sendBotHtmlMessage(medConfig.botToken, configuredMedChatId, errMsg);
    }
    return { handled: true, replyText: errMsg };
  }

  const { contacts, playerName } = await fetchPlayerParentContacts({
    clubId,
    playerId: matchedPlayerId,
    clubSettings,
  });
  matchedPlayerName = playerName || matchedPlayerName;

  const activeBoundContacts = contacts.filter((c) => Boolean(c.telegramChatId));
  const activeBoundSet = new Set(activeBoundContacts.map((c) => c.telegramChatId!));

  const targetContacts = requestedTargetChatIds
    ? activeBoundContacts.filter((c) => requestedTargetChatIds!.includes(c.telegramChatId!))
    : activeBoundContacts;

  if (targetContacts.length === 0 || activeBoundSet.size === 0) {
    if (clearPendingKey) {
      try {
        await admin
          .from("clubs")
          .update({
            settings: {
              ...clubSettings,
              medical_pending_replies: pendingMap,
            },
          } as any)
          .eq("id", clubId);
      } catch {}
    }

    const noParentMsg =
      `ℹ️ Батьки гравця <b>${escapeTelegramHtmlText(matchedPlayerName)}</b> ще не підключили Telegram-бота. ` +
      `Скористайтеся кнопкою прямого переходу в Telegram або номером телефону з повідомлення.`;
    if (medConfig.botToken) {
      await sendBotHtmlMessage(medConfig.botToken, configuredMedChatId, noParentMsg);
    }
    return { handled: true, replyText: noParentMsg };
  }

  if (!targetLabel) {
    targetLabel =
      targetContacts.length === 1
        ? buildParentContactLabel(targetContacts[0], 0)
        : "обом батькам";
  }

  const timezone = await getClubTimezone(clubId);
  const today = getClubDate(timezone);
  const doctorName = medConfig.doctorName || "Медичний штаб";
  const nowIso = new Date().toISOString();

  const { html: messageHtml, plain: messagePlain } = formatRecommendationTelegramHtml({
    date: today,
    recommendation: text,
    doctorName,
    doctorPhone: medConfig.doctorPhone,
    doctorTelegramUrl: medConfig.doctorTelegramUrl,
  });

  const parentReplyMarkup = medConfig.doctorTelegramUrl
    ? {
        inline_keyboard: [
          [
            {
              text: "💬 Написати лікарю в Telegram",
              url: medConfig.doctorTelegramUrl,
            },
          ],
        ],
      }
    : undefined;

  const deliveredChatIds = new Set<string>();
  if (medConfig.botToken) {
    for (const contact of targetContacts) {
      const targetCid = contact.telegramChatId!;
      let data = await telegramApiPost(medConfig.botToken, "sendMessage", {
        chat_id: targetCid,
        text: messageHtml,
        parse_mode: "HTML",
        ...(parentReplyMarkup ? { reply_markup: parentReplyMarkup } : {}),
      });

      if (!data?.ok) {
        data = await telegramApiPost(medConfig.botToken, "sendMessage", {
          chat_id: targetCid,
          text: messagePlain,
          ...(parentReplyMarkup ? { reply_markup: parentReplyMarkup } : {}),
        });
      }

      if (data?.ok) {
        deliveredChatIds.add(targetCid);
      }
    }
  }

  const deliveredCount = deliveredChatIds.size;

  // Persist sent message in wellness_entries_store & clear pending reply
  try {
    const store = { ...(clubSettings.wellness_entries_store || {}) };
    if (deliveredCount > 0) {
      const key = `${matchedPlayerId}_${today}`;
      const currEntry = { ...(store[key] || {}) };
      const existingRec = currEntry.doctor_recommendation || {};
      const sentHistory = Array.isArray(existingRec.sentHistory)
        ? [...existingRec.sentHistory]
        : existingRec.text
        ? [
            {
              text: existingRec.text,
              sentAt: existingRec.sentAt || nowIso,
              sentToTelegram: Boolean(existingRec.sentToTelegram),
              sentToPlayer: Boolean(existingRec.sentToPlayer),
              sentToParent: Boolean(existingRec.sentToParent),
              doctor: existingRec.doctor || doctorName,
            },
          ]
        : [];

      sentHistory.push({
        text: text.trim(),
        sentAt: nowIso,
        sentToTelegram: true,
        sentToPlayer: false,
        sentToParent: true,
        doctor: doctorName,
      });

      currEntry.doctor_recommendation = {
        ...existingRec,
        text: text.trim(),
        doctor: doctorName,
        doctorPhone: medConfig.doctorPhone || null,
        sentAt: nowIso,
        sentToTelegram: true,
        sentToParent: true,
        sentToPlayer: Boolean(existingRec.sentToPlayer),
        playerReply: existingRec.playerReply || null,
        replies: existingRec.replies || [],
        sentHistory,
      };
      store[key] = currEntry;
    }

    await admin
      .from("clubs")
      .update({
        settings: {
          ...clubSettings,
          medical_pending_replies: pendingMap,
          ...(deliveredCount > 0 ? { wellness_entries_store: store } : {}),
        },
      } as any)
      .eq("id", clubId);
  } catch {}

  try {
    await logAudit({
      action: "send_telegram_doctor_reply_to_parent",
      entity: "wellness_entries",
      playerId: matchedPlayerId,
      clubId,
      allowPublic: true,
      meta: {
        deliveredCount,
        source: "medical_chat_bot",
      },
    });
  } catch {}

  const confirmMsg =
    deliveredCount > 0
      ? `✅ Повідомлення надіслано батькам гравця <b>${escapeTelegramHtmlText(matchedPlayerName)}</b> (${escapeTelegramHtmlText(targetLabel)} · доставлено: ${deliveredCount}).`
      : `⚠️ Не вдалося доставити повідомлення батькам гравця <b>${escapeTelegramHtmlText(matchedPlayerName)}</b>. Можливо, бота заблоковано — скористайтеся прямим контактом.`;

  if (medConfig.botToken) {
    await sendBotHtmlMessage(medConfig.botToken, configuredMedChatId, confirmMsg);
  }

  return { handled: true, replyText: confirmMsg };
}
