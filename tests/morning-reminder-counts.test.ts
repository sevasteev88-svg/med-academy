import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  formatMorningReminderMessage,
  formatCoachBotMorningReminderSummary,
} from "../src/lib/morning-reminder-summary.ts";
import { evaluatePlayerReadiness } from "../src/lib/readiness.ts";
import type { WellnessEntry } from "../src/types/wellness.ts";

function makeEntry(date: string): WellnessEntry {
  return {
    id: `entry_${date}`,
    club_id: "club_01",
    player_id: "player_01",
    date,
    sleep_quality: 4,
    fatigue: 4,
    soreness: 4,
    stress: 3,
    sleep_hours: 8,
    pain: false,
    pain_vas: null,
    pain_locations: [],
    illness: false,
    comment: null,
    submitted_at: `${date}T08:00:00Z`,
    source: "player",
  };
}

describe("Узгодженість лічильників ранкових нагадувань у Telegram", () => {
  it("formatMorningReminderMessage: U13 з гравцями, батьками, пропуском та гравцями без Telegram", () => {
    const msg = formatMorningReminderMessage({
      totalPlayers: 37,
      notFilledCount: 13,
      skippedCount: 24,
      remindedPlayersCount: 12,
      sentToPlayersCount: 11,
      sentToParentsCount: 13,
      totalMessagesSent: 24,
      unboundCount: 1,
      failedCount: 0,
    });

    assert.equal(
      msg,
      "📢 Надіслано нагадування для 12 з 13 незаповнивших (11 гравцям + 13 батькам) · 24 вже заповнили · 1 без Telegram"
    );
  });

  it("formatMorningReminderMessage: U13 без гравців без Telegram", () => {
    const msg = formatMorningReminderMessage({
      totalPlayers: 37,
      notFilledCount: 13,
      skippedCount: 24,
      remindedPlayersCount: 13,
      sentToPlayersCount: 11,
      sentToParentsCount: 13,
      totalMessagesSent: 24,
      unboundCount: 0,
      failedCount: 0,
    });

    assert.equal(
      msg,
      "📢 Надіслано нагадування для 13 з 13 незаповнивших (11 гравцям + 13 батькам) · 24 вже заповнили"
    );
  });

  it("formatMorningReminderMessage: старша команда (тільки гравцям, без батьків)", () => {
    const msg = formatMorningReminderMessage({
      totalPlayers: 25,
      notFilledCount: 5,
      skippedCount: 20,
      remindedPlayersCount: 4,
      sentToPlayersCount: 4,
      sentToParentsCount: 0,
      totalMessagesSent: 4,
      unboundCount: 1,
      failedCount: 0,
    });

    assert.equal(
      msg,
      "📢 Надіслано нагадування 4 з 5 гравцям · 20 вже заповнили · 1 без Telegram"
    );
  });

  it("formatMorningReminderMessage: усі заповнили сьогодні", () => {
    const msg = formatMorningReminderMessage({
      totalPlayers: 37,
      notFilledCount: 0,
      skippedCount: 37,
      remindedPlayersCount: 0,
      sentToPlayersCount: 0,
      sentToParentsCount: 0,
      totalMessagesSent: 0,
      unboundCount: 0,
      failedCount: 0,
    });

    assert.equal(msg, "Усі 37 гравців вже заповнили анкету сьогодні!");
  });

  it("formatMorningReminderMessage: усі незаповнивші без прив'язаного Telegram", () => {
    const msg = formatMorningReminderMessage({
      totalPlayers: 37,
      notFilledCount: 13,
      skippedCount: 24,
      remindedPlayersCount: 0,
      sentToPlayersCount: 0,
      sentToParentsCount: 0,
      totalMessagesSent: 0,
      unboundCount: 13,
      failedCount: 0,
    });

    assert.equal(
      msg,
      "⚠️ Не вдалося надіслати: у всіх 13 незаповнивших Telegram ще не прив'язано (24 вже заповнили)."
    );
  });

  it("formatMorningReminderMessage: частковий збій доставки відображає failedCount", () => {
    const msg = formatMorningReminderMessage({
      totalPlayers: 20,
      notFilledCount: 6,
      skippedCount: 14,
      remindedPlayersCount: 3,
      sentToPlayersCount: 3,
      sentToParentsCount: 0,
      totalMessagesSent: 3,
      unboundCount: 1,
      failedCount: 2,
    });

    assert.equal(
      msg,
      "📢 Надіслано нагадування 3 з 6 гравцям · 14 вже заповнили · 1 без Telegram · 2 помилка доставки"
    );
  });

  it("formatCoachBotMorningReminderSummary: U13 зведення, усі заповнили, та помилка", () => {
    const u13Summary = formatCoachBotMorningReminderSummary({
      totalPlayers: 37,
      notFilledCount: 13,
      skippedCount: 24,
      remindedPlayersCount: 12,
      sentToPlayersCount: 11,
      sentToParentsCount: 13,
      totalMessagesSent: 24,
      unboundCount: 1,
      failedCount: 0,
    });

    assert.match(u13Summary, /Охоплено нагадуванням: \*12 з 13\* \(11 гравцям \+ 13 батькам\)/);
    assert.match(u13Summary, /Вже заповнили сьогодні: \*24\*/);
    assert.match(u13Summary, /Без прив'язаного Telegram: \*1\*/);

    const allFilled = formatCoachBotMorningReminderSummary({
      totalPlayers: 37,
      notFilledCount: 0,
      skippedCount: 37,
      remindedPlayersCount: 0,
      sentToPlayersCount: 0,
      sentToParentsCount: 0,
      totalMessagesSent: 0,
      unboundCount: 0,
    });
    assert.equal(allFilled, "✅ *Усі 37 гравців вже заповнили анкету сьогодні!*");

    const errorSummary = formatCoachBotMorningReminderSummary(
      {
        totalPlayers: 0,
        notFilledCount: 0,
        skippedCount: 0,
        remindedPlayersCount: 0,
        sentToPlayersCount: 0,
        sentToParentsCount: 0,
        totalMessagesSent: 0,
        unboundCount: 0,
      },
      "Токен не налаштовано"
    );
    assert.equal(errorSummary, "❌ Не вдалося надіслати нагадування: Токен не налаштовано");
  });

  it("evaluatePlayerReadiness встановлює hasEntryToday незалежно від grayReason (no_consent, no_device, pending_subscription, no_entry_today, collecting_baseline)", () => {
    const TODAY = "2026-12-18";

    const noEntryToday = evaluatePlayerReadiness({
      todayDate: TODAY,
      hasConsent: true,
      hasActiveDevice: true,
      entriesLast28Days: [makeEntry("2026-12-17")],
      playerInfo: { id: "p1" },
    });
    assert.equal(noEntryToday.grayReason, "no_entry_today");
    assert.equal(noEntryToday.hasEntryToday, false);

    const noConsentNoEntry = evaluatePlayerReadiness({
      todayDate: TODAY,
      hasConsent: false,
      hasActiveDevice: true,
      entriesLast28Days: [],
      playerInfo: { id: "p2" },
    });
    assert.equal(noConsentNoEntry.grayReason, "no_consent");
    assert.equal(noConsentNoEntry.hasEntryToday, false);

    const noDeviceNoEntry = evaluatePlayerReadiness({
      todayDate: TODAY,
      hasConsent: true,
      hasActiveDevice: false,
      entriesLast28Days: [],
      playerInfo: { id: "p3" },
    });
    assert.equal(noDeviceNoEntry.grayReason, "no_device");
    assert.equal(noDeviceNoEntry.hasEntryToday, false);

    const pendingSubNoEntry = evaluatePlayerReadiness({
      todayDate: TODAY,
      hasConsent: true,
      hasActiveDevice: true,
      isSubscriptionLocked: true,
      entriesLast28Days: [],
      playerInfo: { id: "p4" },
    });
    assert.equal(pendingSubNoEntry.grayReason, "pending_subscription");
    assert.equal(pendingSubNoEntry.hasEntryToday, false);

    const collectingBaselineWithToday = evaluatePlayerReadiness({
      todayDate: TODAY,
      hasConsent: true,
      hasActiveDevice: true,
      entriesLast28Days: [makeEntry(TODAY)],
      playerInfo: { id: "p5" },
    });
    assert.equal(collectingBaselineWithToday.grayReason, "collecting_baseline");
    assert.equal(collectingBaselineWithToday.hasEntryToday, true);

    const noConsentWithToday = evaluatePlayerReadiness({
      todayDate: TODAY,
      hasConsent: false,
      hasActiveDevice: true,
      entriesLast28Days: [makeEntry(TODAY)],
      playerInfo: { id: "p6" },
    });
    assert.equal(noConsentWithToday.grayReason, "no_consent");
    assert.equal(noConsentWithToday.hasEntryToday, true);
  });

  it("Інваріанти джерел: telegram-reminders-server.ts та CoachReadinessClient.tsx використовують узгоджені лічильники", () => {
    const serverSrc = fs.readFileSync(
      path.join(process.cwd(), "src/lib/telegram-reminders-server.ts"),
      "utf8"
    );
    assert.match(serverSrc, /const remindedPlayerIds = new Set<string>\(\);/);
    assert.match(serverSrc, /const sentPlayerIds = new Set<string>\(\);/);
    assert.match(serverSrc, /notFilledPlayers/);
    assert.match(serverSrc, /formatMorningReminderMessage/);

    const clientSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/readiness/CoachReadinessClient.tsx"),
      "utf8"
    );
    assert.match(clientSrc, /typeof p\.hasEntryToday === "boolean" \? !p\.hasEntryToday/);
    assert.match(clientSrc, /res\.message/);
  });
});
