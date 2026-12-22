"use server";

import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { revalidatePath } from "next/cache";
import {
  assertDoctor,
  assertAuth,
  assertTeamStaff,
  assertPlayerAccess,
  assertPlayerOrStaffAccess,
} from "@/lib/auth";
import { getPlayerSession } from "@/lib/player-auth";
import {
  DEFAULT_MONOBANK_JAR_URL,
  PRICING_PLANS,
  isAnnualPlanCode,
  generateOrderReference,
  getPlanConfig,
  isSubscriptionAccessGranted,
  calculateNextPeriodEnd,
  calculateExtendedPeriodEnd,
  formatPlayerPaymentCode,
  buildMonobankJarPaymentComment,
  buildMonobankJarPaymentUrl,
  generateWayForPaySignature,
} from "@/lib/billing";
import {
  findMatchingMonobankJar,
  resolveMonobankPlanFromAmountKopecks,
} from "@/lib/monobank-jar";
import { sendBillingParentTelegramConfirmation } from "@/lib/billing-telegram";
import type {
  BillingPlanCode,
  PaymentProvider,
  SubscriptionStatus,
  PlayerSubscriptionStatusResult,
} from "@/types/billing";

export type BillingTransactionSummary = {
  id: string;
  orderReference: string;
  playerId: string;
  playerName: string;
  teamName: string;
  provider: PaymentProvider;
  amountUah: number;
  status: string;
  paymentMethod: string | null;
  payerName: string | null;
  payerPhone: string | null;
  comment: string | null;
  paidAt: string | null;
  createdAt: string;
};

export type UnmatchedMonobankWebhookItem = {
  id: string;
  statementId: string;
  amountUah: number;
  planCode: BillingPlanCode | null;
  reason: string;
  comment: string;
  counterName: string;
  description: string;
  timeIso: string | null;
  processedAt: string;
};

export type MonobankConfigStatus = {
  hasPersonalToken: boolean;
  hasWebhookSecret: boolean;
  jarAccountId: string | null;
  jarTitle: string | null;
  webhookConfiguredAt: string | null;
};

/**
 * Отримує статус підписки для поточного авторизованого гравця (з сесії пристрою)
 * або за явним playerId (для лікаря/адміна клубу).
 */
export async function getPlayerSubscriptionStatusAction(
  explicitPlayerId?: string,
  options?: { parentToken?: string }
): Promise<{
  success: boolean;
  isAccessGranted: boolean;
  subscription: PlayerSubscriptionStatusResult | null;
  error?: string;
}> {
  let targetPlayerId = explicitPlayerId;

  // Якщо ID не передано, беремо з поточної сесії кабінету гравця
  if (!targetPlayerId) {
    const session = await getPlayerSession();
    if (session) {
      targetPlayerId = session.playerId;
    }
  }

  if (!targetPlayerId) {
    return {
      success: false,
      isAccessGranted: false,
      subscription: null,
      error: "Не знайдено ID гравця",
    };
  }

  const access = await assertPlayerOrStaffAccess(targetPlayerId, {
    allowCoach: true,
    parentToken: options?.parentToken,
  });
  if ("error" in access) {
    return {
      success: false,
      isAccessGranted: false,
      subscription: null,
      error: access.error,
    };
  }

  const supabase = createAdminClient();

  const { data: sub, error } = await supabase
    .from("player_subscriptions")
    .select(
      "status, plan_code, amount_uah, billing_interval, current_period_end, grace_period_ends_at, card_last4, comped_reason"
    )
    .eq("player_id", targetPlayerId)
    .maybeSingle();

  if (error || !sub) {
    // Якщо запису ще немає (наприклад, щойно створений гравець) — за замовчуванням блокуємо або тріал
    return {
      success: true,
      isAccessGranted: false,
      subscription: null,
    };
  }

  const isGranted = isSubscriptionAccessGranted({
    status: sub.status as SubscriptionStatus,
    currentPeriodEnd: sub.current_period_end,
    gracePeriodEndsAt: sub.grace_period_ends_at,
  });

  return {
    success: true,
    isAccessGranted: isGranted,
    subscription: {
      status: sub.status as SubscriptionStatus,
      isActive: isGranted,
      planCode: sub.plan_code as BillingPlanCode,
      amountUah: Number(sub.amount_uah),
      billingInterval: sub.billing_interval as "month" | "year",
      currentPeriodEnd: sub.current_period_end,
      cardLast4: sub.card_last4,
      compedReason: sub.comped_reason,
    },
  };
}

/**
 * Створює платіжну сесію та генерує реквізити для оплати через WayForPay / Mono
 */
export async function createCheckoutSessionAction(params: {
  planCode: BillingPlanCode;
  playerId?: string;
  parentToken?: string;
  payerPhone?: string;
  payerEmail?: string;
  payerName?: string;
}) {
  let targetPlayerId = params.playerId;

  if (!targetPlayerId) {
    const session = await getPlayerSession();
    if (session) targetPlayerId = session.playerId;
  }

  if (!targetPlayerId) {
    return { success: false, error: "Гравця не знайдено" };
  }

  const access = await assertPlayerOrStaffAccess(targetPlayerId, {
    allowCoach: false,
    parentToken: params.parentToken,
  });
  if ("error" in access) {
    return { success: false, error: access.error };
  }

  if (!targetPlayerId) {
    return { success: false, error: "Не знайдено гравця для оформлення підписки" };
  }

  const supabase = createAdminClient();

  // Отримуємо клуб гравця
  const { data: player, error: pErr } = await supabase
    .from("players")
    .select("id, club_id, first_name, last_name")
    .eq("id", targetPlayerId)
    .single();

  if (pErr || !player) {
    return { success: false, error: "Гравця не знайдено в базі клубу" };
  }

  const merchantSecret = process.env.WAYFORPAY_SECRET_KEY;
  if (!merchantSecret) {
    return {
      success: false,
      error: "Платіжний шлюз WayForPay не налаштовано (відсутній WAYFORPAY_SECRET_KEY)",
    };
  }

  const isCustomMerchant = Boolean(process.env.WAYFORPAY_MERCHANT_ACCOUNT);
  if (process.env.NODE_ENV === "production" && !isCustomMerchant) {
    return {
      success: false,
      error: "Платіжний шлюз WayForPay не налаштовано (відсутній WAYFORPAY_MERCHANT_ACCOUNT)",
    };
  }

  const plan = getPlanConfig(params.planCode);
  const orderReference = generateOrderReference(targetPlayerId, params.planCode);

  // Створюємо запис у журналі транзакцій (pending)
  const { data: tx, error: txErr } = await supabase
    .from("payment_transactions")
    .insert({
      club_id: player.club_id,
      player_id: player.id,
      order_reference: orderReference,
      provider: "wayforpay" as PaymentProvider,
      amount_uah: plan.amountUah,
      currency: "UAH",
      status: "pending",
      payer_phone: params.payerPhone || null,
      payer_email: params.payerEmail || null,
      payment_method: "card",
    })
    .select("id, order_reference")
    .single();

  if (txErr) {
    return { success: false, error: "Помилка ініціалізації платежу: " + txErr.message };
  }

  // WayForPay Sandbox / Live параметри
  const merchantAccount = process.env.WAYFORPAY_MERCHANT_ACCOUNT || "test_merch_n1";
  const merchantDomain = isCustomMerchant
    ? (process.env.NEXT_PUBLIC_APP_URL || "https://medacademy.app")
    : "www.market.ua"; // Стандартний домен для тестового мерчанта test_merch_n1 у WayForPay
  const orderDate = Math.floor(Date.now() / 1000).toString();
  const productName = `Паспорт здоров'я MedAcademy (${plan.name})`;
  const amountStr = plan.amountUah.toString();

  // Підпис форми
  const signatureFields = [
    merchantAccount,
    merchantDomain,
    orderReference,
    orderDate,
    amountStr,
    "UAH",
    productName,
    "1",
    amountStr,
  ];
  const signature = generateWayForPaySignature(signatureFields, merchantSecret);

  const jarBase = process.env.NEXT_PUBLIC_MONOBANK_JAR_URL || DEFAULT_MONOBANK_JAR_URL;
  const playerName = `${player.last_name} ${player.first_name}`.trim();
  const monobankUrl = buildMonobankJarPaymentUrl({
    jarBaseUrl: jarBase,
    amountUah: plan.amountUah,
    playerId: player.id,
    playerName,
  });

  return {
    success: true,
    orderReference,
    amountUah: plan.amountUah,
    currency: "UAH",
    planName: plan.name,
    monobankUrl,
    checkoutData: {
      merchantAccount,
      merchantDomainName: merchantDomain,
      merchantSignature: signature,
      orderReference,
      orderDate,
      amount: amountStr,
      currency: "UAH",
      productName: [productName],
      productPrice: [amountStr],
      productCount: ["1"],
      clientFirstName: params.payerName || player.first_name,
      clientLastName: player.last_name,
      clientEmail: params.payerEmail || "",
      clientPhone: params.payerPhone || "",
      serviceUrl: `${merchantDomain}/api/billing/webhook/wayforpay`,
      returnUrl: `${merchantDomain}/rehab-portal?payment=success&order=${orderReference}`,
    },
  };
}

/**
 * Фіксує намір оплати через Банку Monobank (pending) без вимоги ключів WayForPay
 * та повертає персоналізоване посилання з кодом гравця для автозарахування.
 */
export async function createMonobankPaymentIntentAction(params: {
  planCode: BillingPlanCode;
  playerId?: string;
  parentToken?: string;
  payerPhone?: string;
}): Promise<{
  success: boolean;
  orderReference?: string;
  paymentCode?: string;
  comment?: string;
  monobankUrl?: string;
  error?: string;
}> {
  let targetPlayerId = params.playerId;

  if (!targetPlayerId) {
    const session = await getPlayerSession();
    if (session) targetPlayerId = session.playerId;
  }

  if (!targetPlayerId) {
    return { success: false, error: "Гравця не знайдено" };
  }

  const access = await assertPlayerOrStaffAccess(targetPlayerId, {
    allowCoach: false,
    parentToken: params.parentToken,
  });
  if ("error" in access) {
    return { success: false, error: access.error };
  }

  const supabase = createAdminClient();
  const { data: player, error: pErr } = await supabase
    .from("players")
    .select("id, club_id, first_name, last_name")
    .eq("id", targetPlayerId)
    .single();

  if (pErr || !player) {
    return { success: false, error: "Гравця не знайдено в базі клубу" };
  }

  const { data: club } = await supabase
    .from("clubs")
    .select("settings")
    .eq("id", player.club_id)
    .maybeSingle();

  const jarBaseUrl =
    (club?.settings as any)?.monobank_jar_url ||
    process.env.NEXT_PUBLIC_MONOBANK_JAR_URL ||
    DEFAULT_MONOBANK_JAR_URL;

  const plan = getPlanConfig(params.planCode);
  const playerName = `${player.last_name} ${player.first_name}`.trim();
  const paymentCode = formatPlayerPaymentCode(player.id);
  const comment = buildMonobankJarPaymentComment(player.id, playerName);
  const monobankUrl = buildMonobankJarPaymentUrl({
    jarBaseUrl,
    amountUah: plan.amountUah,
    playerId: player.id,
    playerName,
  });
  const orderReference = generateOrderReference(player.id, params.planCode);

  const { error: txErr } = await supabase.from("payment_transactions").insert({
    club_id: player.club_id,
    player_id: player.id,
    order_reference: orderReference,
    provider: "monobank" as PaymentProvider,
    amount_uah: plan.amountUah,
    currency: "UAH",
    status: "pending",
    payer_phone: params.payerPhone?.trim() || null,
    payment_method: "monobank_jar",
    raw_response: {
      payment_code: paymentCode,
      comment,
      plan_code: plan.code,
    },
  });

  if (txErr) {
    console.warn("[billing] Failed to insert Monobank payment intent:", txErr.message);
  }

  return {
    success: true,
    orderReference,
    paymentCode,
    comment,
    monobankUrl,
  };
}

/**
 * Підключає або оновлює вебхук Monobank Personal API для Банки клубу.
 */
export async function setupMonobankWebhookAction(params?: {
  appOrigin?: string;
}): Promise<{
  success: boolean;
  jarId?: string;
  jarTitle?: string;
  webhookUrl?: string;
  error?: string;
}> {
  const auth = await assertDoctor();
  if ("error" in auth) {
    return { success: false, error: auth.error };
  }

  const personalToken = process.env.MONOBANK_PERSONAL_TOKEN?.trim();
  if (!personalToken) {
    return {
      success: false,
      error: "Не задано MONOBANK_PERSONAL_TOKEN у змінних оточення.",
    };
  }

  const webhookSecret = process.env.MONOBANK_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    return {
      success: false,
      error: "Не задано MONOBANK_WEBHOOK_SECRET у змінних оточення.",
    };
  }

  const rawOrigin = (
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "") ||
    params?.appOrigin ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");

  if (!rawOrigin || !rawOrigin.startsWith("https://")) {
    return {
      success: false,
      error: "Для вебхука Monobank потрібен публічний HTTPS-домен (задайте NEXT_PUBLIC_APP_URL).",
    };
  }

  const supabase = createAdminClient();
  const clubId = auth.user.clubId;
  const { data: club } = await supabase
    .from("clubs")
    .select("settings")
    .eq("id", clubId)
    .maybeSingle();

  const currentSettings = ((club?.settings as Record<string, any>) || {}) as Record<string, any>;
  const jarUrl =
    currentSettings.monobank_jar_url ||
    process.env.NEXT_PUBLIC_MONOBANK_JAR_URL ||
    DEFAULT_MONOBANK_JAR_URL;

  try {
    const infoRes = await fetch("https://api.monobank.ua/personal/client-info", {
      headers: { "X-Token": personalToken },
      signal: AbortSignal.timeout(10000),
    });

    if (!infoRes.ok) {
      const errText = await infoRes.text().catch(() => "");
      return {
        success: false,
        error: `Помилка Monobank client-info (${infoRes.status}): ${errText || "перевірте токен"}`,
      };
    }

    const infoJson = (await infoRes.json()) as { jars?: Array<{ id: string; sendId?: string; title?: string }> };
    const jars = Array.isArray(infoJson?.jars) ? infoJson.jars : [];
    const matchedJar = findMatchingMonobankJar(jars, jarUrl);

    if (!matchedJar) {
      const available =
        jars.length > 0
          ? jars.map((j) => `${j.title || "Без назви"} (${j.sendId || j.id})`).join(", ")
          : "немає Банок";
      return {
        success: false,
        error: `Банку ${jarUrl} не знайдено в акаунті Monobank. Знайдено: ${available}.`,
      };
    }

    const webhookUrl = `${rawOrigin}/api/billing/webhook/monobank?secret=${encodeURIComponent(
      webhookSecret
    )}`;

    const hookRes = await fetch("https://api.monobank.ua/personal/webhook", {
      method: "POST",
      headers: {
        "X-Token": personalToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ webHookUrl: webhookUrl }),
      signal: AbortSignal.timeout(10000),
    });

    if (!hookRes.ok) {
      const errText = await hookRes.text().catch(() => "");
      return {
        success: false,
        error: `Помилка реєстрації webhook у Monobank (${hookRes.status}): ${errText || "спробуйте пізніше"}`,
      };
    }

    const nextSettings = {
      ...currentSettings,
      billing: {
        ...(currentSettings.billing || {}),
        monobank_jar_account_id: matchedJar.id,
        monobank_jar_title: matchedJar.title || "",
        monobank_webhook_configured_at: new Date().toISOString(),
      },
    };

    const { error: updErr } = await supabase
      .from("clubs")
      .update({ settings: nextSettings })
      .eq("id", clubId);

    if (updErr) {
      return {
        success: false,
        error: `Вебхук зареєстровано, але не вдалося зберегти ID Банки в БД: ${updErr.message}`,
      };
    }

    revalidatePath("/team/subscriptions");
    return {
      success: true,
      jarId: matchedJar.id,
      jarTitle: matchedJar.title || "",
      webhookUrl: `${rawOrigin}/api/billing/webhook/monobank?secret=***`,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Не вдалося підключитися до Monobank API",
    };
  }
}

/**
 * Прив'язує нерозпізнане поповнення Банки Monobank до конкретного гравця та відкриває доступ.
 */
export async function resolveUnmatchedMonobankWebhookAction(params: {
  webhookId: string;
  playerId: string;
  planCode?: BillingPlanCode;
}): Promise<{ success: boolean; message?: string; error?: string }> {
  const auth = await assertDoctor();
  if ("error" in auth) {
    return { success: false, error: auth.error };
  }

  const access = await assertPlayerAccess(auth.user, params.playerId, {
    allowCoach: false,
  });
  if ("error" in access) {
    return { success: false, error: access.error };
  }

  const clubId = access.player.club_id || auth.user.clubId;
  const supabase = createAdminClient();

  const { data: webhook, error: whErr } = await supabase
    .from("payment_webhooks")
    .select("*")
    .eq("id", params.webhookId)
    .eq("provider", "monobank")
    .eq("is_success", false)
    .maybeSingle();

  if (whErr || !webhook) {
    return { success: false, error: "Платіж не знайдено або вже оброблено" };
  }

  const meta = ((webhook.payload as any)?._meta || {}) as Record<string, any>;
  if (meta.club_id && meta.club_id !== clubId) {
    return { success: false, error: "Немає доступу до цього платежу" };
  }

  const { data: player, error: pErr } = await supabase
    .from("players")
    .select("id, club_id, first_name, last_name")
    .eq("id", params.playerId)
    .eq("club_id", clubId)
    .single();

  if (pErr || !player) {
    return { success: false, error: "Гравця не знайдено" };
  }

  const amountUahRaw = Number(meta.amount_uah || 0);
  const inferredPlan =
    params.planCode
      ? getPlanConfig(params.planCode)
      : resolveMonobankPlanFromAmountKopecks(Math.round(amountUahRaw * 100))
      ? getPlanConfig(
          resolveMonobankPlanFromAmountKopecks(Math.round(amountUahRaw * 100))!.planCode
        )
      : PRICING_PLANS.MONTHLY;

  const isAnnualPlan = isAnnualPlanCode(inferredPlan.code);
  const interval = isAnnualPlan ? "year" : "month";
  const now = new Date();

  const { data: existingSub } = await supabase
    .from("player_subscriptions")
    .select("id, status, current_period_end, payer_name")
    .eq("player_id", player.id)
    .maybeSingle();

  const nextPeriodEnd = calculateExtendedPeriodEnd(
    interval,
    existingSub?.current_period_end,
    existingSub?.status as SubscriptionStatus | undefined,
    now
  );
  const nextPeriodEndIso = nextPeriodEnd.toISOString();

  const { data: upsertedSub, error: subErr } = await supabase
    .from("player_subscriptions")
    .upsert(
      {
        club_id: clubId,
        player_id: player.id,
        status: "active" as SubscriptionStatus,
        plan_code: inferredPlan.code,
        amount_uah: inferredPlan.amountUah,
        billing_interval: interval,
        current_period_start: now.toISOString(),
        current_period_end: nextPeriodEndIso,
        grace_period_ends_at: null,
        payer_name: meta.counter_name || existingSub?.payer_name || null,
        provider: "monobank",
        provider_subscription_id: webhook.order_reference || webhook.id,
        comped_reason: "Monobank Банка (прив'язано вручну)",
        comped_by: auth.user.id,
        updated_at: now.toISOString(),
      },
      { onConflict: "player_id" }
    )
    .select("id")
    .single();

  if (subErr) {
    return { success: false, error: subErr.message };
  }

  const paidAtIso =
    typeof meta.time === "number" && meta.time > 0
      ? new Date(meta.time * 1000).toISOString()
      : now.toISOString();

  await supabase.from("payment_transactions").insert({
    subscription_id: upsertedSub?.id || null,
    club_id: clubId,
    player_id: player.id,
    order_reference: `MONO-${webhook.order_reference || webhook.id}`,
    provider: "monobank" as PaymentProvider,
    provider_transaction_id: webhook.order_reference || null,
    amount_uah: amountUahRaw > 0 ? amountUahRaw : inferredPlan.amountUah,
    currency: "UAH",
    status: "success",
    payment_method: "monobank_jar",
    paid_at: paidAtIso,
    raw_response: {
      ...(webhook.payload as Record<string, unknown>),
      _meta: {
        ...meta,
        resolved_manually: true,
        resolved_by: auth.user.id,
      },
    },
  });

  await supabase
    .from("payment_webhooks")
    .update({
      is_success: true,
      error_message: `resolved_manually:${player.id}`,
    })
    .eq("id", webhook.id);

  const playerName = `${player.last_name} ${player.first_name}`.trim();
  void sendBillingParentTelegramConfirmation({
    clubId,
    playerId: player.id,
    playerName,
    planName: inferredPlan.name,
    amountUah: amountUahRaw > 0 ? amountUahRaw : inferredPlan.amountUah,
    periodEndIso: nextPeriodEndIso,
  });

  revalidatePath("/team/subscriptions");
  revalidatePath(`/players/${player.id}`);
  revalidatePath("/rehab-portal");

  return {
    success: true,
    message: `Платіж прив'язано до ${playerName}. Доступ відкрито до ${nextPeriodEnd.toLocaleDateString("uk-UA")}.`,
  };
}

/**
 * Приховує нерозпізнане поповнення Банки (наприклад, очний прийом або інший переказ).
 */
export async function dismissUnmatchedMonobankWebhookAction(params: {
  webhookId: string;
  reason?: string;
}): Promise<{ success: boolean; error?: string }> {
  const auth = await assertDoctor();
  if ("error" in auth) {
    return { success: false, error: auth.error };
  }

  const clubId = auth.user.clubId;
  const supabase = createAdminClient();

  const { data: webhook } = await supabase
    .from("payment_webhooks")
    .select("id, payload")
    .eq("id", params.webhookId)
    .eq("provider", "monobank")
    .maybeSingle();

  if (!webhook) {
    return { success: false, error: "Запис не знайдено" };
  }

  const meta = ((webhook.payload as any)?._meta || {}) as Record<string, any>;
  if (meta.club_id && meta.club_id !== clubId) {
    return { success: false, error: "Немає доступу до цього запису" };
  }

  const { error } = await supabase
    .from("payment_webhooks")
    .update({
      is_success: true,
      error_message: `dismissed:${params.reason || "non_subscription"}`,
    })
    .eq("id", params.webhookId);

  if (error) {
    return { success: false, error: error.message };
  }

  revalidatePath("/team/subscriptions");
  return { success: true };
}

/**
 * Присвоєння стипендіального безкоштовного статусу (квота директора/тренера/лікаря клубу)
 */
export async function grantCompedSubscriptionAction(params: {
  playerId: string;
  reason?: string;
  daysDuration?: number;
}) {
  const auth = await assertDoctor();
  if ("error" in auth) {
    return { success: false, error: auth.error };
  }

  const access = await assertPlayerAccess(auth.user, params.playerId, {
    allowCoach: false,
  });
  if ("error" in access) {
    return { success: false, error: access.error };
  }

  const supabase = createAdminClient();
  const days = params.daysDuration || 90;
  const periodEnd = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();

  const clubId = access.player.club_id || auth.user.clubId;

  const { error } = await supabase.from("player_subscriptions").upsert(
    {
      club_id: clubId,
      player_id: params.playerId,
      status: "comped",
      plan_code: PRICING_PLANS.MONTHLY.code,
      amount_uah: PRICING_PLANS.MONTHLY.amountUah,
      billing_interval: "month",
      current_period_start: new Date().toISOString(),
      current_period_end: periodEnd,
      comped_reason: params.reason || "Квота керівництва клубу",
      comped_by: auth.user.id,
      provider: "manual",
      updated_at: new Date().toISOString(),
    },
    { onConflict: "player_id" }
  );

  if (error) {
    return { success: false, error: error.message };
  }

  revalidatePath(`/players/${params.playerId}`);
  revalidatePath("/rehab-portal");
  revalidatePath("/team/readiness");
  return { success: true, message: `Надано стипендіальний доступ на ${days} днів` };
}

/**
 * Скасування стипендіальної квоти (переведення на обов'язкову оплату батьків)
 */
export async function revokeCompedSubscriptionAction(params: {
  playerId: string;
}) {
  const auth = await assertDoctor();
  if ("error" in auth) {
    return { success: false, error: auth.error };
  }

  const access = await assertPlayerAccess(auth.user, params.playerId, {
    allowCoach: false,
  });
  if ("error" in access) {
    return { success: false, error: access.error };
  }

  const clubId = access.player.club_id || auth.user.clubId;
  const supabase = createAdminClient();
  const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const { error } = await supabase
    .from("player_subscriptions")
    .update({
      status: "unpaid",
      current_period_end: pastDate,
      comped_reason: null,
      comped_by: null,
      updated_at: new Date().toISOString(),
    })
    .eq("player_id", params.playerId)
    .eq("club_id", clubId);

  if (error) {
    return { success: false, error: error.message };
  }

  revalidatePath(`/players/${params.playerId}`);
  revalidatePath("/rehab-portal");
  revalidatePath("/team/readiness");
  return { success: true, message: "Квоту скасовано. Гравця переведено на оплату батьків." };
}

/**
 * Ручне підтвердження оплати від батьків (переказ на картку клубу/Монобанку)
 */
export async function recordManualParentPaymentAction(params: {
  playerId: string;
  planCode: BillingPlanCode;
  paymentNote?: string;
}) {
  const auth = await assertDoctor();
  if ("error" in auth) {
    return { success: false, error: auth.error };
  }

  const access = await assertPlayerAccess(auth.user, params.playerId, {
    allowCoach: false,
  });
  if ("error" in access) {
    return { success: false, error: access.error };
  }

  const clubId = access.player.club_id || auth.user.clubId;
  const supabase = createAdminClient();
  const plan = getPlanConfig(params.planCode);
  const now = new Date();
  const isAnnualPlan = isAnnualPlanCode(params.planCode);

  // 1. Отримуємо гравця з перевіркою клубу та поточну підписку паралельно
  const [{ data: player, error: pErr }, { data: existingSub }] = await Promise.all([
    supabase
      .from("players")
      .select("id, club_id, first_name, last_name")
      .eq("id", params.playerId)
      .eq("club_id", clubId)
      .single(),
    supabase
      .from("player_subscriptions")
      .select("status, current_period_end")
      .eq("player_id", params.playerId)
      .maybeSingle(),
  ]);

  if (pErr || !player) {
    return { success: false, error: "Гравця не знайдено" };
  }

  const periodEnd = calculateExtendedPeriodEnd(
    isAnnualPlan ? "year" : "month",
    existingSub?.current_period_end,
    existingSub?.status as SubscriptionStatus | undefined,
    now
  ).toISOString();

  // 2. Встановлюємо статус 'active'
  const { data: upsertedSub, error: subErr } = await supabase
    .from("player_subscriptions")
    .upsert(
      {
        club_id: player.club_id,
        player_id: params.playerId,
        status: "active",
        plan_code: params.planCode,
        amount_uah: plan.amountUah,
        billing_interval: isAnnualPlan ? "year" : "month",
        current_period_start: now.toISOString(),
        current_period_end: periodEnd,
        grace_period_ends_at: null,
        provider: "manual",
        comped_reason: params.paymentNote || "Оплачено батьками (переказ на картку)",
        comped_by: auth.user.id,
        updated_at: now.toISOString(),
      },
      { onConflict: "player_id" }
    )
    .select("id")
    .single();

  if (subErr) {
    return { success: false, error: subErr.message };
  }

  // 3. Фіксуємо платіж у журналі транзакцій (коректні колонки схеми payment_transactions)
  const orderRef = generateOrderReference(params.playerId, params.planCode);
  await supabase.from("payment_transactions").insert({
    subscription_id: upsertedSub?.id || null,
    club_id: player.club_id,
    player_id: params.playerId,
    order_reference: orderRef,
    provider: "manual",
    amount_uah: plan.amountUah,
    currency: "UAH",
    status: "success",
    payment_method: params.paymentNote || "card_transfer",
    paid_at: now.toISOString(),
    raw_response: {
      manual: true,
      note: params.paymentNote || null,
      confirmed_by: auth.user.id,
    },
  });

  revalidatePath(`/players/${params.playerId}`);
  revalidatePath("/rehab-portal");
  revalidatePath("/team/readiness");
  revalidatePath("/team/subscriptions");
  return {
    success: true,
    message: `Оплату підтверджено (${plan.name}). Доступ активний до ${new Date(periodEnd).toLocaleDateString("uk-UA")}`,
  };
}

/**
 * Отримує зведені дані про підписки та фінанси команди/клубу
 */
export async function getTeamSubscriptionsAction(params?: {
  teamId?: string;
}) {
  const scopedTeamId =
    params?.teamId && params.teamId !== "all" ? params.teamId : undefined;
  const auth = await assertTeamStaff(scopedTeamId);
  if ("error" in auth) {
    return {
      success: false,
      error: auth.error,
      players: [],
      teams: [],
      stats: {
        totalPlayers: 0,
        activePaidCount: 0,
        compedCount: 0,
        trialCount: 0,
        unpaidCount: 0,
        totalMonthlyRevenueUah: 0,
        collectionRatePercent: 0,
      },
      monobankJarUrl: process.env.NEXT_PUBLIC_MONOBANK_JAR_URL || DEFAULT_MONOBANK_JAR_URL,
      recentTransactions: [] as BillingTransactionSummary[],
      unmatchedPayments: [] as UnmatchedMonobankWebhookItem[],
      monobankConfigStatus: null as MonobankConfigStatus | null,
    };
  }

  const supabase = createAdminClient();
  const clubId = auth.user.clubId || "00000000-0000-0000-0000-000000000001";

  // 1–2. Отримуємо команди, активних гравців та налаштування клубу паралельно
  const isCoachUser = auth.user.role === "coach";
  const coachTeams = isCoachUser
    ? (auth.user.teamIds && auth.user.teamIds.length > 0 ? auth.user.teamIds : (auth.user.teamId ? [auth.user.teamId] : []))
    : [];

  let playerQuery = supabase
    .from("players")
    .select("id, first_name, last_name, position, team_id, teams ( id, name )")
    .eq("club_id", clubId)
    .is("archived_at", null)
    .order("last_name");

  if (isCoachUser) {
    playerQuery = playerQuery.in("team_id", coachTeams.length > 0 ? coachTeams : ["00000000-0000-0000-0000-000000000000"]);
  }

  if (params?.teamId && params.teamId !== "all") {
    playerQuery = playerQuery.eq("team_id", params.teamId);
  }

  const [{ data: teamsData }, { data: playersData, error: pErr }, { data: clubData }] = await Promise.all([
    supabase
      .from("teams")
      .select("id, name")
      .eq("club_id", clubId)
      .order("name"),
    playerQuery,
    supabase
      .from("clubs")
      .select("settings")
      .eq("id", clubId)
      .maybeSingle(),
  ]);

  let teams = teamsData || [];
  if (isCoachUser) {
    teams = teams.filter((t) => coachTeams.includes(t.id));
  }

  if (pErr || !playersData) {
    return {
      success: false,
      error: pErr?.message || "Не вдалося отримати гравців",
      players: [],
      teams: [],
      stats: {
        totalPlayers: 0,
        activePaidCount: 0,
        compedCount: 0,
        trialCount: 0,
        unpaidCount: 0,
        totalMonthlyRevenueUah: 0,
        collectionRatePercent: 0,
      },
      monobankJarUrl: process.env.NEXT_PUBLIC_MONOBANK_JAR_URL || DEFAULT_MONOBANK_JAR_URL,
      recentTransactions: [] as BillingTransactionSummary[],
      unmatchedPayments: [] as UnmatchedMonobankWebhookItem[],
      monobankConfigStatus: null as MonobankConfigStatus | null,
    };
  }

  // 3. Отримуємо підписки гравців клубу (зі скоупом club_id, пропускаємо якщо список гравців порожній)
  const playerIds = playersData.map((p) => p.id);
  const subsData =
    playerIds.length > 0
      ? (
          await supabase
            .from("player_subscriptions")
            .select("*")
            .eq("club_id", clubId)
            .in("player_id", playerIds)
        ).data || []
      : [];

  const subMap = new Map((subsData || []).map((s) => [s.player_id, s]));

  let activePaidCount = 0;
  let compedCount = 0;
  let trialCount = 0;
  let unpaidCount = 0;
  let totalMonthlyRevenueUah = 0;

  const players = playersData.map((p) => {
    const sub = subMap.get(p.id);
    let isActive = false;
    let status: SubscriptionStatus = "unpaid";

    if (sub) {
      status = sub.status as SubscriptionStatus;
      isActive = isSubscriptionAccessGranted({
        status,
        currentPeriodEnd: sub.current_period_end,
        gracePeriodEndsAt: sub.grace_period_ends_at,
      });
    }

    if (isActive) {
      if (status === "active") {
        activePaidCount++;
        const subAmount =
          Number(sub?.amount_uah) ||
          (sub?.billing_interval === "year"
            ? PRICING_PLANS.ANNUAL.amountUah
            : PRICING_PLANS.MONTHLY.amountUah);
        totalMonthlyRevenueUah +=
          sub?.billing_interval === "year" ? Math.round(subAmount / 12) : subAmount;
      } else if (status === "comped") {
        compedCount++;
      } else if (status === "trialing") {
        trialCount++;
      }
    } else {
      unpaidCount++;
    }

    return {
      id: p.id,
      firstName: p.first_name,
      lastName: p.last_name,
      position: p.position,
      teamId: p.team_id,
      teamName: (p.teams as any)?.name || "Без команди",
      subscription: sub
        ? {
            status,
            planCode: sub.plan_code,
            amountUah: Number(sub.amount_uah),
            billingInterval: sub.billing_interval,
            currentPeriodEnd: sub.current_period_end,
            compedReason: sub.comped_reason,
            compedBy: sub.comped_by,
            isActive,
          }
        : null,
    };
  });

  const totalPlayers = players.length;
  const collectionRatePercent =
    totalPlayers > 0
      ? Math.round(((activePaidCount + compedCount + trialCount) / totalPlayers) * 100)
      : 0;

  const clubSettings = ((clubData?.settings as Record<string, any>) || {}) as Record<string, any>;
  const monobankJarUrl = isCoachUser
    ? ""
    : clubSettings.monobank_jar_url ||
      process.env.NEXT_PUBLIC_MONOBANK_JAR_URL ||
      DEFAULT_MONOBANK_JAR_URL;

  // Завантаження історії оплат та нерозпізнаних платежів ТІЛЬКИ для лікаря/адміна (ніколи для тренера)
  let recentTransactions: BillingTransactionSummary[] = [];
  let unmatchedPayments: UnmatchedMonobankWebhookItem[] = [];
  let monobankConfigStatus: MonobankConfigStatus | null = null;

  if (!isCoachUser) {
    const playerNameMap = new Map(
      players.map((p) => [p.id, { name: `${p.lastName} ${p.firstName}`.trim(), team: p.teamName }])
    );

    const [{ data: txRows }, { data: whRows }] = await Promise.all([
      supabase
        .from("payment_transactions")
        .select(
          "id, order_reference, player_id, provider, amount_uah, status, payment_method, payer_phone, raw_response, paid_at, created_at, players ( first_name, last_name, teams ( name ) )"
        )
        .eq("club_id", clubId)
        .order("created_at", { ascending: false })
        .limit(50),
      supabase
        .from("payment_webhooks")
        .select("id, order_reference, payload, error_message, processed_at")
        .eq("provider", "monobank")
        .eq("is_success", false)
        .order("processed_at", { ascending: false })
        .limit(30),
    ]);

    recentTransactions = (txRows || []).map((tx: any) => {
      const joinedPlayer = tx.players;
      const fromMap = playerNameMap.get(tx.player_id);
      const playerName = joinedPlayer
        ? `${joinedPlayer.last_name || ""} ${joinedPlayer.first_name || ""}`.trim()
        : fromMap?.name || "Гравець";
      const teamName = joinedPlayer?.teams?.name || fromMap?.team || "—";
      const raw = (tx.raw_response || {}) as Record<string, any>;
      const meta = (raw._meta || {}) as Record<string, any>;
      const stmt = (raw.data?.statementItem || {}) as Record<string, any>;

      return {
        id: tx.id,
        orderReference: tx.order_reference,
        playerId: tx.player_id,
        playerName,
        teamName,
        provider: tx.provider as PaymentProvider,
        amountUah: Number(tx.amount_uah),
        status: tx.status,
        paymentMethod: tx.payment_method || null,
        payerName: meta.counter_name || stmt.counterName || null,
        payerPhone: tx.payer_phone || null,
        comment: meta.comment || stmt.comment || raw.comment || raw.note || null,
        paidAt: tx.paid_at || null,
        createdAt: tx.created_at,
      };
    });

    const isDefaultClub = clubId === "00000000-0000-0000-0000-000000000001";
    unmatchedPayments = (whRows || [])
      .filter((wh: any) => {
        const metaClubId = wh.payload?._meta?.club_id;
        return metaClubId === clubId || (!metaClubId && isDefaultClub);
      })
      .map((wh: any) => {
        const payload = (wh.payload || {}) as Record<string, any>;
        const meta = (payload._meta || {}) as Record<string, any>;
        const stmt = (payload.data?.statementItem || {}) as Record<string, any>;
        const unixTime = Number(meta.time || stmt.time || 0);
        const amountUah =
          typeof meta.amount_uah === "number"
            ? meta.amount_uah
            : typeof stmt.amount === "number"
            ? Math.round(stmt.amount) / 100
            : 0;

        return {
          id: wh.id,
          statementId: wh.order_reference || wh.id,
          amountUah,
          planCode: (meta.plan_code as BillingPlanCode) || null,
          reason: wh.error_message || "unmatched_player",
          comment: meta.comment || stmt.comment || "",
          counterName: meta.counter_name || stmt.counterName || "",
          description: meta.description || stmt.description || "",
          timeIso: unixTime > 0 ? new Date(unixTime * 1000).toISOString() : null,
          processedAt: wh.processed_at,
        };
      });

    const billingCfg = (clubSettings.billing || {}) as Record<string, any>;
    monobankConfigStatus = {
      hasPersonalToken: Boolean(process.env.MONOBANK_PERSONAL_TOKEN?.trim()),
      hasWebhookSecret: Boolean(process.env.MONOBANK_WEBHOOK_SECRET?.trim()),
      jarAccountId:
        billingCfg.monobank_jar_account_id ||
        (process.env.MONOBANK_JAR_ACCOUNT_ID?.split(/[,;]+/)[0]?.trim() || null),
      jarTitle: billingCfg.monobank_jar_title || null,
      webhookConfiguredAt: billingCfg.monobank_webhook_configured_at || null,
    };
  }

  // Якщо тренер — приховуємо суми тарифів для конфіденційності
  const sanitizedPlayers = isCoachUser
    ? players.map((p) => ({
        ...p,
        subscription: p.subscription
          ? {
              ...p.subscription,
              amountUah: 0,
              planCode: "",
            }
          : null,
      }))
    : players;

  return {
    success: true,
    players: sanitizedPlayers,
    teams,
    currentTeamId: params?.teamId || "all",
    userRole: auth.user.role,
    stats: {
      totalPlayers,
      activePaidCount,
      compedCount,
      trialCount,
      unpaidCount,
      totalMonthlyRevenueUah: isCoachUser ? 0 : totalMonthlyRevenueUah,
      collectionRatePercent,
    },
    monobankJarUrl,
    recentTransactions,
    unmatchedPayments,
    monobankConfigStatus,
  };
}
