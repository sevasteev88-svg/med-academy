import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { DEFAULT_CLUB_ID } from "@/lib/auth";
import { verifyTimingSafeSecret } from "@/lib/server-secrets";
import { calculateExtendedPeriodEnd } from "@/lib/billing";
import {
  matchPlayerForMonobankPayment,
  parseAllowedJarAccountIds,
  resolveMonobankPlanFromAmountKopecks,
  type MonobankPlayerCandidate,
  type MonobankWebhookPayload,
} from "@/lib/monobank-jar";
import {
  sendBillingAdminTelegramAlert,
  sendBillingParentTelegramConfirmation,
} from "@/lib/billing-telegram";
import { escapeTelegramHtml } from "@/lib/medical-telegram";
import type { SubscriptionStatus } from "@/types/billing";

function verifyMonobankSecret(request: NextRequest): NextResponse | null {
  const expectedSecret = process.env.MONOBANK_WEBHOOK_SECRET;
  if (!expectedSecret) {
    return NextResponse.json(
      { error: "MONOBANK_WEBHOOK_SECRET is not configured" },
      { status: 500 }
    );
  }

  const providedSecret = request.nextUrl.searchParams.get("secret");
  if (!verifyTimingSafeSecret(providedSecret, expectedSecret)) {
    return NextResponse.json({ error: "Invalid webhook secret" }, { status: 403 });
  }

  return null;
}

function getSubscriptionsPageUrl(): string {
  const rawOrigin = (
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "")
  )
    .trim()
    .replace(/\/+$/, "");

  return rawOrigin ? `${rawOrigin}/team/subscriptions` : "/team/subscriptions";
}

async function resolveClubIdForJarAccount(
  supabase: ReturnType<typeof createAdminClient>,
  accountId: string
): Promise<string | null> {
  if (!accountId) return null;

  // 1. Пошук клубу за settings.billing.monobank_jar_account_id
  const { data: matchedClub } = await supabase
    .from("clubs")
    .select("id")
    .eq("settings->billing->>monobank_jar_account_id", accountId)
    .limit(1)
    .maybeSingle();

  if (matchedClub?.id) {
    return matchedClub.id;
  }

  // 2. Fallback: env MONOBANK_JAR_ACCOUNT_ID (підтримує кілька ID через кому)
  const allowedIds = parseAllowedJarAccountIds(process.env.MONOBANK_JAR_ACCOUNT_ID);
  if (allowedIds.includes(accountId)) {
    return process.env.MONOBANK_CLUB_ID || DEFAULT_CLUB_ID;
  }

  return null;
}

/**
 * Перевірка доступності webhook (Monobank надсилає GET при реєстрації URL).
 */
export async function GET(request: NextRequest) {
  const authError = verifyMonobankSecret(request);
  if (authError) return authError;

  return NextResponse.json({ ok: true, provider: "monobank" });
}

/**
 * Обробка подій StatementItem з Monobank Personal API для автозарахування оплат у Банку.
 */
export async function POST(request: NextRequest) {
  const authError = verifyMonobankSecret(request);
  if (authError) return authError;

  let body: MonobankWebhookPayload;
  try {
    body = (await request.json()) as MonobankWebhookPayload;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  if (body?.type !== "StatementItem" || !body?.data?.statementItem) {
    return NextResponse.json({ ok: true, ignored: "unsupported_event" });
  }

  const accountId = String(body.data.account || "").trim();
  const item = body.data.statementItem;
  const statementId = item?.id ? String(item.id).trim() : "";

  if (!statementId) {
    return NextResponse.json({ ok: true, ignored: "missing_statement_id" });
  }

  if (!(typeof item.amount === "number" && item.amount > 0)) {
    return NextResponse.json({ ok: true, ignored: "not_incoming_payment" });
  }

  if (item.currencyCode !== 980) {
    return NextResponse.json({ ok: true, ignored: "non_uah_currency" });
  }

  try {
    const supabase = createAdminClient();

    // Безпека: обробляємо ТІЛЬКИ рахунки налаштованих Банок, ігноруємо особисті картки
    const targetClubId = await resolveClubIdForJarAccount(supabase, accountId);
    if (!targetClubId) {
      return NextResponse.json({ ok: true, ignored: "account_not_monitored" });
    }

    // Ідемпотентність: перевіряємо, чи вже обробляли цей statementItem.id
    const { data: existingHook } = await supabase
      .from("payment_webhooks")
      .select("id")
      .eq("provider", "monobank")
      .eq("order_reference", statementId)
      .maybeSingle();

    if (existingHook) {
      return NextResponse.json({ ok: true, duplicate: true });
    }

    const amountUah = Math.round(item.amount) / 100;
    const comment = typeof item.comment === "string" ? item.comment.trim() : "";
    const description = typeof item.description === "string" ? item.description.trim() : "";
    const counterName = typeof item.counterName === "string" ? item.counterName.trim() : "";
    const txTimeIso =
      typeof item.time === "number" && item.time > 0
        ? new Date(item.time * 1000).toISOString()
        : new Date().toISOString();
    const subsUrl = getSubscriptionsPageUrl();

    // Точне зіставлення суми з тарифом (250 або 2500 грн) — щоб не чіпати 500/750 грн очних прийомів
    const plan = resolveMonobankPlanFromAmountKopecks(item.amount);
    if (!plan) {
      await supabase.from("payment_webhooks").insert({
        provider: "monobank",
        event_type: "StatementItem",
        order_reference: statementId,
        signature: statementId,
        payload: {
          ...body,
          _meta: {
            club_id: targetClubId,
            amount_uah: amountUah,
            comment,
            counter_name: counterName,
            description,
            time: item.time || null,
          },
        },
        is_success: false,
        error_message: "unexpected_amount",
      });

      await sendBillingAdminTelegramAlert({
        clubId: targetClubId,
        htmlText: [
          `⚠️ <b>Поповнення Банки (нестандартна сума)</b>`,
          "",
          `💰 Сума: <b>${amountUah} грн</b>`,
          counterName ? `👤 Відправник: ${escapeTelegramHtml(counterName)}` : "",
          comment ? `💬 Коментар: ${escapeTelegramHtml(comment)}` : `💬 Коментар: <i>відсутній</i>`,
          "",
          `Ймовірно це очний прийом або інша сума — автоактивацію не виконано.`,
          `Перевірте у розділі підписок: ${escapeTelegramHtml(subsUrl)}`,
        ]
          .filter(Boolean)
          .join("\n"),
      });

      return NextResponse.json({ ok: true, status: "unexpected_amount" });
    }

    // Завантажуємо активних гравців клубу для зіставлення за кодом або ПІБ
    const { data: playersData, error: playersErr } = await supabase
      .from("players")
      .select("id, first_name, last_name, teams ( name )")
      .eq("club_id", targetClubId)
      .is("archived_at", null);

    if (playersErr) {
      console.error("[monobank-webhook] Failed to fetch players:", playersErr);
      return NextResponse.json({ error: "Database error" }, { status: 500 });
    }

    const candidates: MonobankPlayerCandidate[] = (playersData || []).map((p: any) => ({
      id: p.id,
      first_name: p.first_name || "",
      last_name: p.last_name || "",
      team_name: p.teams?.name || null,
    }));

    const match = matchPlayerForMonobankPayment({
      comment,
      description,
      players: candidates,
    });

    if (match.matchType === "none" || match.matchType === "ambiguous") {
      const errCode = match.matchType === "ambiguous" ? "ambiguous_player" : "unmatched_player";

      await supabase.from("payment_webhooks").insert({
        provider: "monobank",
        event_type: "StatementItem",
        order_reference: statementId,
        signature: statementId,
        payload: {
          ...body,
          _meta: {
            club_id: targetClubId,
            amount_uah: amountUah,
            plan_code: plan.planCode,
            comment,
            counter_name: counterName,
            description,
            time: item.time || null,
          },
        },
        is_success: false,
        error_message: errCode,
      });

      const reasonText =
        match.matchType === "ambiguous"
          ? "Знайдено кілька схожих гравців"
          : "Не вдалося визначити гравця за коментарем";

      await sendBillingAdminTelegramAlert({
        clubId: targetClubId,
        htmlText: [
          `🟡 <b>Оплата ${amountUah} грн — потрібне підтвердження</b>`,
          "",
          `ℹ️ ${reasonText}`,
          counterName ? `👤 Відправник: ${escapeTelegramHtml(counterName)}` : "",
          comment ? `💬 Коментар: ${escapeTelegramHtml(comment)}` : `💬 Коментар: <i>відсутній</i>`,
          "",
          `Прив&apos;яжіть платіж до гравця вручну: ${escapeTelegramHtml(subsUrl)}`,
        ]
          .filter(Boolean)
          .join("\n"),
      });

      return NextResponse.json({ ok: true, status: match.matchType });
    }

    // Успішний збіг гравця — продовжуємо підписку та фіксуємо транзакцію
    const matchedPlayer = match.player;
    const playerName = `${matchedPlayer.last_name} ${matchedPlayer.first_name}`.trim();
    const now = new Date();

    const { data: existingSub } = await supabase
      .from("player_subscriptions")
      .select("id, status, current_period_end, payer_name")
      .eq("player_id", matchedPlayer.id)
      .maybeSingle();

    const nextPeriodEnd = calculateExtendedPeriodEnd(
      plan.interval,
      existingSub?.current_period_end,
      existingSub?.status as SubscriptionStatus | undefined,
      now
    );
    const nextPeriodEndIso = nextPeriodEnd.toISOString();

    const { data: upsertedSub, error: subErr } = await supabase
      .from("player_subscriptions")
      .upsert(
        {
          club_id: targetClubId,
          player_id: matchedPlayer.id,
          status: "active" as SubscriptionStatus,
          plan_code: plan.planCode,
          amount_uah: plan.amountUah,
          billing_interval: plan.interval,
          current_period_start: now.toISOString(),
          current_period_end: nextPeriodEndIso,
          grace_period_ends_at: null,
          payer_name: counterName || existingSub?.payer_name || null,
          provider: "monobank",
          provider_subscription_id: statementId,
          comped_reason: "Monobank Банка (авто)",
          updated_at: now.toISOString(),
        },
        { onConflict: "player_id" }
      )
      .select("id")
      .single();

    if (subErr) {
      console.error("[monobank-webhook] Failed to upsert subscription:", subErr);
      return NextResponse.json({ error: "Failed to activate subscription" }, { status: 500 });
    }

    // Оновлюємо pending-намір оплати за останні 24 години або створюємо нову транзакцію
    const since24hIso = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const { data: pendingTx } = await supabase
      .from("payment_transactions")
      .select("id")
      .eq("club_id", targetClubId)
      .eq("player_id", matchedPlayer.id)
      .eq("provider", "monobank")
      .eq("status", "pending")
      .eq("amount_uah", plan.amountUah)
      .gte("created_at", since24hIso)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (pendingTx?.id) {
      await supabase
        .from("payment_transactions")
        .update({
          subscription_id: upsertedSub?.id || null,
          provider_transaction_id: statementId,
          status: "success",
          payment_method: "monobank_jar",
          paid_at: txTimeIso,
          raw_response: {
            ...body,
            _meta: {
              match_type: match.matchType,
              counter_name: counterName,
              comment,
            },
          },
        })
        .eq("id", pendingTx.id);
    } else {
      await supabase.from("payment_transactions").insert({
        subscription_id: upsertedSub?.id || null,
        club_id: targetClubId,
        player_id: matchedPlayer.id,
        order_reference: `MONO-${statementId}`,
        provider: "monobank",
        provider_transaction_id: statementId,
        amount_uah: plan.amountUah,
        currency: "UAH",
        status: "success",
        payment_method: "monobank_jar",
        paid_at: txTimeIso,
        raw_response: {
          ...body,
          _meta: {
            match_type: match.matchType,
            counter_name: counterName,
            comment,
          },
        },
      });
    }

    // Запис в ідемпотентний журнал вебхуків
    await supabase.from("payment_webhooks").insert({
      provider: "monobank",
      event_type: "StatementItem",
      order_reference: statementId,
      signature: statementId,
      payload: {
        ...body,
        _meta: {
          club_id: targetClubId,
          player_id: matchedPlayer.id,
          amount_uah: amountUah,
          plan_code: plan.planCode,
          match_type: match.matchType,
          comment,
          counter_name: counterName,
          time: item.time || null,
        },
      },
      is_success: true,
      error_message: null,
    });

    const periodEndFormatted = nextPeriodEnd.toLocaleDateString("uk-UA");
    const teamSuffix = matchedPlayer.team_name ? ` (${matchedPlayer.team_name})` : "";
    const matchLabel = match.matchType === "code" ? "за кодом" : "за ПІБ";

    await Promise.allSettled([
      sendBillingAdminTelegramAlert({
        clubId: targetClubId,
        htmlText: [
          `✅ <b>Автоматична оплата ${plan.amountUah} грн (Monobank)</b>`,
          "",
          `👤 Гравець: <b>${escapeTelegramHtml(playerName + teamSuffix)}</b>`,
          `📦 Тариф: ${escapeTelegramHtml(plan.planName)}`,
          `📅 Доступ відкрито до: <b>${escapeTelegramHtml(periodEndFormatted)}</b>`,
          `🔎 Розпізнано: ${matchLabel}`,
          counterName ? `💳 Відправник: ${escapeTelegramHtml(counterName)}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      }),
      sendBillingParentTelegramConfirmation({
        clubId: targetClubId,
        playerId: matchedPlayer.id,
        playerName,
        planName: plan.planName,
        amountUah: plan.amountUah,
        periodEndIso: nextPeriodEndIso,
      }),
    ]);

    return NextResponse.json({
      ok: true,
      status: "credited",
      playerId: matchedPlayer.id,
      matchType: match.matchType,
    });
  } catch (err: any) {
    console.error("[monobank-webhook] Processing error:", err);
    return NextResponse.json(
      { error: err?.message || "Internal webhook error" },
      { status: 500 }
    );
  }
}
