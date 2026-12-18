/**
 * Чисті утиліти форматування та зведення ранкових нагадувань у Telegram.
 * Без залежностей від Next.js / `@/` для прямого імпорту в unit-тестах.
 */

export interface MorningReminderStats {
  totalPlayers: number;
  notFilledCount: number;
  skippedCount: number;
  remindedPlayersCount: number;
  sentToPlayersCount: number;
  sentToParentsCount: number;
  totalMessagesSent: number;
  unboundCount: number;
  failedCount?: number;
}

export function formatMorningReminderMessage(stats: MorningReminderStats): string {
  const {
    totalPlayers,
    notFilledCount,
    skippedCount,
    remindedPlayersCount,
    sentToPlayersCount,
    sentToParentsCount,
    unboundCount,
    failedCount = 0,
  } = stats;

  if (totalPlayers === 0) {
    return "У команді немає активних гравців.";
  }

  if (notFilledCount === 0) {
    return `Усі ${totalPlayers} гравців вже заповнили анкету сьогодні!`;
  }

  if (remindedPlayersCount > 0) {
    let mainPart = "";
    if (sentToParentsCount > 0) {
      const deliveryBreakdown =
        sentToPlayersCount > 0
          ? `(${sentToPlayersCount} гравцям + ${sentToParentsCount} батькам)`
          : `(${sentToParentsCount} батькам)`;
      mainPart = `📢 Надіслано нагадування для ${remindedPlayersCount} з ${notFilledCount} незаповнивших ${deliveryBreakdown}`;
    } else {
      mainPart = `📢 Надіслано нагадування ${remindedPlayersCount} з ${notFilledCount} гравцям`;
    }

    const segments: string[] = [mainPart];
    if (skippedCount > 0) {
      segments.push(`${skippedCount} вже заповнили`);
    }
    if (unboundCount > 0) {
      segments.push(`${unboundCount} без Telegram`);
    }
    if (failedCount > 0) {
      segments.push(`${failedCount} помилка доставки`);
    }

    return segments.join(" · ");
  }

  if (unboundCount === notFilledCount) {
    return `⚠️ Не вдалося надіслати: у всіх ${notFilledCount} незаповнивших Telegram ще не прив'язано${
      skippedCount > 0 ? ` (${skippedCount} вже заповнили)` : ""
    }.`;
  }

  return `⚠️ Не вдалося доставити нагадування жодному з ${notFilledCount} незаповнивших${
    skippedCount > 0 ? ` (${skippedCount} вже заповнили)` : ""
  }${unboundCount > 0 ? ` · ${unboundCount} без Telegram` : ""}.`;
}

export function formatCoachBotMorningReminderSummary(
  stats: MorningReminderStats,
  error?: string
): string {
  if (error) {
    return `❌ Не вдалося надіслати нагадування: ${error}`;
  }

  if (stats.totalPlayers > 0 && stats.notFilledCount === 0) {
    return `✅ *Усі ${stats.totalPlayers} гравців вже заповнили анкету сьогодні!*`;
  }

  const deliverySuffix =
    stats.sentToParentsCount > 0
      ? stats.sentToPlayersCount > 0
        ? ` (${stats.sentToPlayersCount} гравцям + ${stats.sentToParentsCount} батькам)`
        : ` (${stats.sentToParentsCount} батькам)`
      : "";

  let summary =
    `📣 *Нагадування гравцям оброблено!*\n\n` +
    `• Охоплено нагадуванням: *${stats.remindedPlayersCount} з ${stats.notFilledCount}*${deliverySuffix}\n` +
    `• Вже заповнили сьогодні: *${stats.skippedCount}*\n` +
    `• Без прив'язаного Telegram: *${stats.unboundCount}*`;

  if ((stats.failedCount || 0) > 0) {
    summary += `\n• Помилка доставки: *${stats.failedCount}*`;
  }

  return summary;
}
