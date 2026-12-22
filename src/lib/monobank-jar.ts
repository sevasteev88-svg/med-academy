/**
 * monobank-jar.ts — Чисті хелпери для Monobank Personal API (Банка з автозарахуванням)
 */

import { PRICING_PLANS, type BillingPlanCode } from "../types/billing.ts";

export interface MonobankStatementItem {
  id: string;
  time: number;
  description?: string;
  mcc?: number;
  originalMcc?: number;
  amount: number; // в копійках
  operationAmount?: number;
  currencyCode: number; // 980 = UAH
  commissionRate?: number;
  cashbackAmount?: number;
  balance?: number;
  hold?: boolean;
  comment?: string;
  receiptId?: string;
  counterEdrpou?: string;
  counterIban?: string;
  counterName?: string;
}

export interface MonobankWebhookPayload {
  type?: string;
  data?: {
    account?: string;
    statementItem?: MonobankStatementItem;
  };
}

export interface MonobankClientInfoJar {
  id: string;
  sendId?: string;
  title?: string;
  description?: string;
  currencyCode?: number;
  balance?: number;
  goal?: number;
}

export interface MonobankPlanMatch {
  planCode: BillingPlanCode;
  interval: "month" | "year";
  amountUah: number;
  planName: string;
}

export interface MonobankPlayerCandidate {
  id: string;
  first_name: string;
  last_name: string;
  team_name?: string | null;
}

export type MonobankPlayerMatchResult =
  | { matchType: "code"; player: MonobankPlayerCandidate }
  | { matchType: "name"; player: MonobankPlayerCandidate }
  | { matchType: "ambiguous"; candidates: MonobankPlayerCandidate[] }
  | { matchType: "none" };

/**
 * Витягує slug Банки з URL (https://send.monobank.ua/jar/jzGthBnmx -> jzGthBnmx)
 * або повертає очищене значення sendId.
 */
export function extractJarSlug(jarUrlOrSendId?: string | null): string | null {
  if (!jarUrlOrSendId || typeof jarUrlOrSendId !== "string") return null;
  const trimmed = jarUrlOrSendId.trim().split("?")[0].split("#")[0].replace(/\/+$/, "");
  if (!trimmed) return null;

  const jarMatch = trimmed.match(/(?:^|\/)jar\/([^/]+)$/i);
  if (jarMatch && jarMatch[1]) {
    return jarMatch[1].trim() || null;
  }

  if (!trimmed.includes("/")) {
    return trimmed;
  }

  const lastSegment = trimmed.split("/").pop()?.trim();
  return lastSegment || null;
}

/**
 * Знаходить потрібну Банку у відповіді GET /personal/client-info за посиланням на неї.
 */
export function findMatchingMonobankJar(
  jars: MonobankClientInfoJar[],
  jarUrl: string
): MonobankClientInfoJar | null {
  const targetSlug = extractJarSlug(jarUrl);
  if (!targetSlug || !Array.isArray(jars) || jars.length === 0) return null;

  // Спочатку точний збіг (case-sensitive)
  for (const jar of jars) {
    const candidateSlug = extractJarSlug(jar.sendId);
    if (candidateSlug && candidateSlug === targetSlug) {
      return jar;
    }
  }

  // Fallback: без урахування регістру
  const targetLower = targetSlug.toLowerCase();
  for (const jar of jars) {
    const candidateSlug = extractJarSlug(jar.sendId);
    if (candidateSlug && candidateSlug.toLowerCase() === targetLower) {
      return jar;
    }
  }

  return null;
}

/**
 * Парсить список дозволених ID рахунків Банок з env (через кому або крапку з комою).
 */
export function parseAllowedJarAccountIds(raw?: string | null): string[] {
  if (!raw || typeof raw !== "string") return [];
  return raw
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Визначає тариф ТОЧНО за сумою в копійках, щоб не зараховувати очні прийоми (500/750 грн).
 */
export function resolveMonobankPlanFromAmountKopecks(amountKopecks: number): MonobankPlanMatch | null {
  if (!Number.isFinite(amountKopecks) || amountKopecks <= 0) return null;
  const rounded = Math.round(amountKopecks);

  if (rounded === PRICING_PLANS.MONTHLY.amountUah * 100) {
    return {
      planCode: PRICING_PLANS.MONTHLY.code,
      interval: PRICING_PLANS.MONTHLY.interval,
      amountUah: PRICING_PLANS.MONTHLY.amountUah,
      planName: PRICING_PLANS.MONTHLY.name,
    };
  }

  if (rounded === PRICING_PLANS.ANNUAL.amountUah * 100) {
    return {
      planCode: PRICING_PLANS.ANNUAL.code,
      interval: PRICING_PLANS.ANNUAL.interval,
      amountUah: PRICING_PLANS.ANNUAL.amountUah,
      planName: PRICING_PLANS.ANNUAL.name,
    };
  }

  return null;
}

/**
 * Витягує 8-символьний hex-префікс playerId з коментаря платежу (#MA-XXXXXXXX або MED-MTH-XXXXXXXX).
 */
export function extractPaymentCodePrefix(text?: string | null): string | null {
  if (!text || typeof text !== "string") return null;

  const maMatch = text.match(/#?MA-([0-9A-Fa-f]{8})\b/i);
  if (maMatch && maMatch[1]) {
    return maMatch[1].toUpperCase();
  }

  const medMatch = text.match(/\bMED-(?:MTH|ANN)-([0-9A-Fa-f]{8})\b/i);
  if (medMatch && medMatch[1]) {
    return medMatch[1].toUpperCase();
  }

  return null;
}

function normalizeTextTokens(text: string): string[] {
  const normalized = text
    .toLowerCase()
    .replace(/[’ʼ`´]/g, "'")
    .replace(/[^\p{L}\p{N}'\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalized) return [];
  return normalized.split(" ").filter(Boolean);
}

function normalizeNamePart(name?: string | null): string {
  if (!name) return "";
  return normalizeTextTokens(name).join(" ");
}

/**
 * Співставляє платіж Monobank з гравцем клубу:
 * 1) За унікальним кодом `#MA-XXXXXXXX` (або `MED-MTH/ANN-XXXXXXXX`)
 * 2) Fallback: за точним збігом прізвища та імені в коментарі платежу
 */
export function matchPlayerForMonobankPayment(params: {
  comment?: string | null;
  description?: string | null;
  players: MonobankPlayerCandidate[];
}): MonobankPlayerMatchResult {
  const { comment, description, players } = params;
  if (!Array.isArray(players) || players.length === 0) {
    return { matchType: "none" };
  }

  // 1. Пошук за кодом гравця у comment (або description як fallback)
  const codePrefix =
    extractPaymentCodePrefix(comment) || extractPaymentCodePrefix(description);

  if (codePrefix) {
    const byCode = players.filter(
      (p) => p.id.replace(/-/g, "").slice(0, 8).toUpperCase() === codePrefix
    );
    if (byCode.length === 1) {
      return { matchType: "code", player: byCode[0] };
    }
    if (byCode.length > 1) {
      return { matchType: "ambiguous", candidates: byCode };
    }
  }

  // 2. Fallback: пошук за прізвищем та ім'ям у коментарі платежу
  const commentText = (comment || "").trim();
  if (!commentText) {
    return { matchType: "none" };
  }

  const tokenSet = new Set(normalizeTextTokens(commentText));
  if (tokenSet.size === 0) {
    return { matchType: "none" };
  }

  const byName = players.filter((p) => {
    const lastNorm = normalizeNamePart(p.last_name);
    const firstNorm = normalizeNamePart(p.first_name);
    if (lastNorm.length < 2 || firstNorm.length < 2) return false;
    return tokenSet.has(lastNorm) && tokenSet.has(firstNorm);
  });

  if (byName.length === 1) {
    return { matchType: "name", player: byName[0] };
  }
  if (byName.length > 1) {
    return { matchType: "ambiguous", candidates: byName };
  }

  return { matchType: "none" };
}
