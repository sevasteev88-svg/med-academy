import type { ConsentChannel } from "../types/database.ts";

export type MessagingDeliveryDecision = {
  mode: "live" | "stub" | "missing_token";
  reason:
    | "ok"
    | "non_production"
    | "manual_channel"
    | "demo_club"
    | "explicit_stub"
    | "non_live_channel"
    | "missing_telegram_token";
};

/**
 * Чиста функція визначення режиму доставки повідомлення (live / stub / missing_token).
 * Для каналу Telegram у production-середовищі реальна відправка вмикається автоматично
 * за наявності токена бота (якщо клуб не demo і не виставив явно mode: "stub").
 */
export function resolveMessagingDeliveryMode(params: {
  nodeEnv?: string;
  channel: ConsentChannel;
  messagingMode?: "stub" | "live" | null;
  isDemoClub?: boolean;
  hasTelegramBotToken?: boolean;
}): MessagingDeliveryDecision {
  if (params.nodeEnv !== "production") {
    return { mode: "stub", reason: "non_production" };
  }
  if (params.channel === "manual") {
    return { mode: "stub", reason: "manual_channel" };
  }
  if (params.isDemoClub === true) {
    return { mode: "stub", reason: "demo_club" };
  }
  if (params.channel === "telegram") {
    if (params.messagingMode === "stub") {
      return { mode: "stub", reason: "explicit_stub" };
    }
    if (!params.hasTelegramBotToken) {
      return { mode: "missing_token", reason: "missing_telegram_token" };
    }
    return { mode: "live", reason: "ok" };
  }
  if (params.messagingMode !== "live") {
    return { mode: "stub", reason: "non_live_channel" };
  }
  return { mode: "live", reason: "ok" };
}
