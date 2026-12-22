/**
 * billing.ts — Бізнес-логіка, тарифи та хелпери перевірки підписок MedAcademy
 */

import crypto from "crypto";
import {
  DEFAULT_MONOBANK_JAR_URL,
  PRICING_PLANS,
  OFFLINE_CONSULTATION_PRICING,
  type BillingPlanCode,
  type SubscriptionStatus,
  type PlayerSubscriptionStatusResult,
  type PaymentProvider,
} from "../types/billing.ts";

export { DEFAULT_MONOBANK_JAR_URL, PRICING_PLANS, OFFLINE_CONSULTATION_PRICING };

/**
 * Перевіряє, чи є код тарифу річним (включно з legacy-тарифами)
 */
export function isAnnualPlanCode(planCode?: string | null): boolean {
  return (
    planCode === "annual_2500_uah" ||
    planCode === "annual_2000_uah" ||
    planCode === "annual_1500_uah"
  );
}

/**
 * Перевіряє, чи підписка дає активний доступ до кабінету та анкет гравця
 */
export function isSubscriptionAccessGranted(params: {
  status: SubscriptionStatus;
  currentPeriodEnd: string | Date;
  gracePeriodEndsAt?: string | Date | null;
}): boolean {
  const now = new Date();
  const periodEnd = new Date(params.currentPeriodEnd);

  // 1. Активні або пробні або стипендіальні плани
  if (params.status === "active" || params.status === "trialing" || params.status === "comped") {
    return periodEnd >= now;
  }

  // 2. Скасовано, але поточний сплачений період ще не закінчився
  if (params.status === "canceled") {
    return periodEnd >= now;
  }

  // 3. Пільговий період при помилці списання (grace period)
  if (params.status === "past_due" && params.gracePeriodEndsAt) {
    const graceEnd = new Date(params.gracePeriodEndsAt);
    return graceEnd >= now;
  }

  // Усі інші статуси (unpaid, закінчений grace period) блокують доступ
  return false;
}

/**
 * Генерує унікальний номер замовлення для банку: MED-{PLAN}-{PLAYER_PREFIX}-{TIMESTAMP}
 */
export function generateOrderReference(playerId: string, planCode: BillingPlanCode): string {
  const shortId = playerId.replace(/-/g, "").slice(0, 8);
  const planPrefix = isAnnualPlanCode(planCode) ? "ANN" : "MTH";
  const ts = Date.now().toString(36).toUpperCase();
  const randomSuffix = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `MED-${planPrefix}-${shortId}-${ts}${randomSuffix}`;
}

/**
 * Повертає конфігурацію та ціну за кодом тарифного плану
 */
export function getPlanConfig(planCode: BillingPlanCode) {
  if (isAnnualPlanCode(planCode)) {
    return PRICING_PLANS.ANNUAL;
  }
  return PRICING_PLANS.MONTHLY;
}

/**
 * Розраховує дату закінчення наступного періоду
 */
export function calculateNextPeriodEnd(interval: "month" | "year", fromDate: Date = new Date()): Date {
  const d = new Date(fromDate);
  if (interval === "year") {
    d.setFullYear(d.getFullYear() + 1);
  } else {
    d.setMonth(d.getMonth() + 1);
  }
  return d;
}

/**
 * Продовжує підписку без втрати вже оплачених днів, якщо поточний період ще активний.
 */
export function calculateExtendedPeriodEnd(
  interval: "month" | "year",
  existingPeriodEnd?: string | Date | null,
  existingStatus?: SubscriptionStatus | null,
  now: Date = new Date()
): Date {
  const renewableStatuses = new Set<SubscriptionStatus>([
    "active",
    "trialing",
    "comped",
    "canceled",
  ]);
  if (existingPeriodEnd && existingStatus && renewableStatuses.has(existingStatus)) {
    const parsedEnd = new Date(existingPeriodEnd);
    if (!Number.isNaN(parsedEnd.getTime()) && parsedEnd.getTime() > now.getTime()) {
      return calculateNextPeriodEnd(interval, parsedEnd);
    }
  }
  return calculateNextPeriodEnd(interval, now);
}

/**
 * Формує короткий унікальний код платежу гравця для коментаря у Банці Monobank.
 */
export function formatPlayerPaymentCode(playerId: string): string {
  const prefix = playerId.replace(/-/g, "").slice(0, 8).toUpperCase();
  return `#MA-${prefix}`;
}

/**
 * Формує коментар платежу для Банки Monobank із кодом гравця та ПІБ.
 */
export function buildMonobankJarPaymentComment(playerId: string, playerName: string): string {
  const code = formatPlayerPaymentCode(playerId);
  const cleanName = playerName.trim();
  return cleanName ? `Паспорт ${code} ${cleanName}` : `Паспорт ${code}`;
}

/**
 * Будує посилання на Банку Monobank з предзаповненою сумою та коментарем.
 */
export function buildMonobankJarPaymentUrl(params: {
  jarBaseUrl?: string | null;
  amountUah: number;
  playerId: string;
  playerName: string;
}): string {
  const rawBase = (params.jarBaseUrl || DEFAULT_MONOBANK_JAR_URL).trim() || DEFAULT_MONOBANK_JAR_URL;
  const cleanBase = rawBase.split("?")[0].split("#")[0].replace(/\/+$/, "");
  const comment = buildMonobankJarPaymentComment(params.playerId, params.playerName);
  const amount = Math.round(params.amountUah);
  return `${cleanBase}?a=${amount}&t=${encodeURIComponent(comment)}`;
}

/**
 * Розраховує 3-денний пільговий період для невдалого платежу
 */
export function calculateGracePeriodEnd(fromDate: Date = new Date()): Date {
  const d = new Date(fromDate);
  d.setDate(d.getDate() + 3);
  return d;
}

/**
 * Створює підпис WayForPay HMAC-MD5
 * string: merchantAccount;merchantDomainName;orderReference;orderDate;amount;currency;productName;productCount;productPrice
 */
export function generateWayForPaySignature(fields: string[], secretKey: string): string {
  const signString = fields.join(";");
  return crypto.createHmac("md5", secretKey).update(signString, "utf8").digest("hex");
}

/**
 * Перевіряє вхідний HMAC-MD5 підпис ServiceUrl вебхука WayForPay.
 * Порядок полів згідно специфікації WayForPay:
 * merchantAccount;orderReference;amount;currency;authCode;cardPan;transactionStatus;reasonCode
 */
export function verifyWayForPayWebhookSignature(
  payload: Record<string, unknown>,
  secretKey: string
): boolean {
  if (!secretKey || typeof payload?.merchantSignature !== "string" || !payload.merchantSignature) {
    return false;
  }

  const fields = [
    payload.merchantAccount,
    payload.orderReference,
    payload.amount,
    payload.currency,
    payload.authCode,
    payload.cardPan,
    payload.transactionStatus,
    payload.reasonCode,
  ].map((v) => (v === undefined || v === null ? "" : String(v)));

  const expectedHex = generateWayForPaySignature(fields, secretKey).toLowerCase();
  const providedHex = payload.merchantSignature.trim().toLowerCase();

  const expectedBuf = Buffer.from(expectedHex, "utf8");
  const providedBuf = Buffer.from(providedHex, "utf8");
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}
