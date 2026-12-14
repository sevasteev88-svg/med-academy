export interface ParentTelegramContactSummary {
  username?: string | null;
  name?: string | null;
  boundAt?: string | null;
}

export interface ParentTelegramContactWithChat extends ParentTelegramContactSummary {
  chatId: string;
}

export interface ResolvedTelegramBindings {
  isBound: boolean;
  playerBound: boolean;
  parentBound: boolean;
  playerChatIds: string[];
  parentChatIds: string[];
  allChatIds: string[];
  playerUsername: string | null;
  playerBoundAt: string | null;
  parentContacts: ParentTelegramContactWithChat[];
}

export interface DeliveryRecipientsSummary {
  sentToTelegram: boolean;
  sentToPlayer: boolean;
  sentToParent: boolean;
  deliveredCount: number;
}

export interface ResolveTelegramBindingsInput {
  playerId: string;
  clubId?: string | null;
  clubSettings?: Record<string, any> | null;
  playerBindingRows?: Array<{
    telegram_chat_id?: string | null;
    telegram_username?: string | null;
    status?: string | null;
    created_at?: string | null;
  }> | null;
  guardianRows?: Array<{
    telegram_chat_id?: string | null;
    full_name?: string | null;
    relation?: string | null;
  }> | null;
  memoryBindings?: Array<{
    player_id?: string;
    club_id?: string;
    telegram_chat_id?: string | null;
    telegram_username?: string | null;
    status?: string | null;
    created_at?: string | null;
  }> | null;
}

function normalizeChatId(val: unknown): string {
  if (val === null || val === undefined) return "";
  return String(val).trim();
}

function normalizeOptionalString(val: unknown): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Resolves active Telegram chat bindings for both the footballer and their parent(s)/guardians
 * from club settings, database tables, and in-memory bindings.
 */
export function resolvePlayerAndParentTelegramBindings(
  input: ResolveTelegramBindingsInput
): ResolvedTelegramBindings {
  const {
    playerId,
    clubId,
    clubSettings,
    playerBindingRows,
    guardianRows,
    memoryBindings,
  } = input;

  const settings = clubSettings || {};

  // 1. Player bindings
  const playerChatIdSet = new Set<string>();
  let playerUsername: string | null = null;
  let playerBoundAt: string | null = null;

  const clubPlayerBinding = settings.telegram_bindings?.[playerId];
  if (clubPlayerBinding && clubPlayerBinding.status === "active") {
    const cid = normalizeChatId(clubPlayerBinding.chatId);
    if (cid) {
      playerChatIdSet.add(cid);
      playerUsername = normalizeOptionalString(clubPlayerBinding.username) ?? playerUsername;
      playerBoundAt = normalizeOptionalString(clubPlayerBinding.boundAt) ?? playerBoundAt;
    }
  }

  for (const row of playerBindingRows || []) {
    if (row?.status !== "active") continue;
    const cid = normalizeChatId(row.telegram_chat_id);
    if (!cid) continue;
    playerChatIdSet.add(cid);
    if (!playerUsername) {
      playerUsername = normalizeOptionalString(row.telegram_username);
    }
    if (!playerBoundAt) {
      playerBoundAt = normalizeOptionalString(row.created_at);
    }
  }

  for (const mem of memoryBindings || []) {
    if (mem?.player_id !== playerId || mem?.status !== "active") continue;
    if (clubId && mem.club_id && mem.club_id !== clubId) continue;
    const cid = normalizeChatId(mem.telegram_chat_id);
    if (!cid) continue;
    playerChatIdSet.add(cid);
    if (!playerUsername) {
      playerUsername = normalizeOptionalString(mem.telegram_username);
    }
    if (!playerBoundAt) {
      playerBoundAt = normalizeOptionalString(mem.created_at);
    }
  }

  // 2. Parent / guardian bindings
  const parentMap = new Map<string, ParentTelegramContactWithChat>();
  const storedParents = settings.parent_telegram_bindings?.[playerId];
  if (Array.isArray(storedParents)) {
    for (const item of storedParents) {
      if (item?.status !== "active") continue;
      const cid = normalizeChatId(item.chatId);
      if (!cid) continue;
      const existing = parentMap.get(cid);
      const username = normalizeOptionalString(item.username);
      const boundAt = normalizeOptionalString(item.boundAt);
      if (existing) {
        parentMap.set(cid, {
          chatId: cid,
          username: existing.username ?? username,
          name: existing.name ?? null,
          boundAt: existing.boundAt ?? boundAt,
        });
      } else {
        parentMap.set(cid, {
          chatId: cid,
          username,
          name: null,
          boundAt,
        });
      }
    }
  }

  for (const g of guardianRows || []) {
    const cid = normalizeChatId(g?.telegram_chat_id);
    if (!cid) continue;
    const fullName = normalizeOptionalString(g?.full_name);
    const existing = parentMap.get(cid);
    if (existing) {
      parentMap.set(cid, {
        ...existing,
        name: existing.name ?? fullName,
      });
    } else {
      parentMap.set(cid, {
        chatId: cid,
        username: null,
        name: fullName,
        boundAt: null,
      });
    }
  }

  const playerChatIds = Array.from(playerChatIdSet);
  const parentContacts = Array.from(parentMap.values());
  const parentChatIds = parentContacts.map((c) => c.chatId);

  const allChatIdSet = new Set<string>([...playerChatIds, ...parentChatIds]);
  const allChatIds = Array.from(allChatIdSet);

  const playerBound = playerChatIds.length > 0;
  const parentBound = parentChatIds.length > 0;

  return {
    isBound: playerBound || parentBound,
    playerBound,
    parentBound,
    playerChatIds,
    parentChatIds,
    allChatIds,
    playerUsername,
    playerBoundAt,
    parentContacts,
  };
}

/**
 * Summarizes which recipient roles actually received a Telegram message.
 */
export function summarizeDeliveryRecipients(
  deliveredChatIds: Iterable<string>,
  resolved: ResolvedTelegramBindings
): DeliveryRecipientsSummary {
  const uniqueDelivered = new Set<string>();
  for (const id of deliveredChatIds) {
    const cid = normalizeChatId(id);
    if (cid) uniqueDelivered.add(cid);
  }

  const playerSet = new Set(resolved.playerChatIds);
  const parentSet = new Set(resolved.parentChatIds);

  let sentToPlayer = false;
  let sentToParent = false;

  for (const cid of uniqueDelivered) {
    if (playerSet.has(cid)) sentToPlayer = true;
    if (parentSet.has(cid)) sentToParent = true;
  }

  return {
    sentToTelegram: uniqueDelivered.size > 0,
    sentToPlayer,
    sentToParent,
    deliveredCount: uniqueDelivered.size,
  };
}

/**
 * Escapes &, <, > for Telegram HTML parse_mode.
 */
export function escapeTelegramHtmlText(text: string): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Formats a medical recommendation message for Telegram (safe HTML + plain fallback).
 */
export function formatRecommendationTelegramHtml(params: {
  date: string;
  recommendation: string;
  doctorName: string;
  doctorPhone?: string | null;
  doctorTelegramUrl?: string | null;
}): { html: string; plain: string } {
  const recTrimmed = params.recommendation.trim();
  const safeDate = escapeTelegramHtmlText(params.date);
  const safeRec = escapeTelegramHtmlText(recTrimmed);
  const safeDoctor = escapeTelegramHtmlText(params.doctorName);

  const htmlContactLines: string[] = [];
  const plainContactLines: string[] = [];

  if (params.doctorPhone) {
    htmlContactLines.push(
      `📞 <b>Телефон лікаря:</b> <code>${escapeTelegramHtmlText(params.doctorPhone)}</code>`
    );
    plainContactLines.push(`📞 Телефон лікаря: ${params.doctorPhone}`);
  }

  if (params.doctorTelegramUrl) {
    const safeUrl = escapeTelegramHtmlText(params.doctorTelegramUrl).replace(/"/g, "&quot;");
    htmlContactLines.push(
      `💬 <b>Telegram лікаря:</b> <a href="${safeUrl}">Натисніть для зв'язку</a>`
    );
    plainContactLines.push(`💬 Telegram лікаря: ${params.doctorTelegramUrl}`);
  }

  const htmlContactBlock =
    htmlContactLines.length > 0 ? `${htmlContactLines.join("\n")}\n` : "";
  const plainContactBlock =
    plainContactLines.length > 0 ? `${plainContactLines.join("\n")}\n` : "";

  const html =
    `👨‍⚕️ <b>Рекомендація медичного штабу на ${safeDate}:</b>\n\n` +
    `${safeRec}\n\n` +
    `👨‍⚕️ <b>Лікар:</b> ${safeDoctor}\n` +
    `${htmlContactBlock}\n` +
    `Будь на зв’язку та дотримуйся рекомендацій!\n` +
    `<i>(Ви також можете відповісти текстом прямо сюди в чат-бот — лікар побачить вашу відповідь у медичній картці)</i>`;

  const plain =
    `👨‍⚕️ Рекомендація медичного штабу на ${params.date}:\n\n` +
    `${recTrimmed}\n\n` +
    `👨‍⚕️ Лікар: ${params.doctorName}\n` +
    `${plainContactBlock}\n` +
    `Будь на зв’язку та дотримуйся рекомендацій!\n` +
    `(Ви також можете відповісти текстом прямо сюди в чат-бот — лікар побачить вашу відповідь у медичній картці)`;

  return { html, plain };
}
