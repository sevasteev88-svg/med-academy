import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  hashTokenSha256,
  hashParentTelegramToken,
  buildParentTelegramDeepLink,
  formatParentMorningWellnessReminder,
  assertNoMedicalDataOrOtherPlayers,
} from "../src/lib/telegram-auth.ts";

describe("Підключення батьків до Telegram-бота та нагадування", () => {
  it("відокремлює SHA-256 хэш токена батьків від токена гравця", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const playerHash = hashTokenSha256(raw);
    const parentHash = hashParentTelegramToken(raw);

    assert.notEqual(parentHash, playerHash);
    assert.equal(parentHash.length, 64);
    assert.equal(hashParentTelegramToken(`  ${raw}  `), parentHash);
  });

  it("формує deep-link для батьків формату t.me/<bot>?start=parent_<token>", () => {
    const raw = "abc123def456";
    const link = buildParentTelegramDeepLink(raw, "medacademy_sport_bot");
    assert.equal(link, "https://t.me/medacademy_sport_bot?start=parent_abc123def456");
  });

  it("ранкове нагадування батькам містить ім'я дитини, лінк /parent і не містить медичних даних", () => {
    const msg = formatParentMorningWellnessReminder({
      playerName: "Артем",
      clubName: "ДЮСШ-11",
      parentPortalUrl: "https://med-academy-alpha.vercel.app/parent",
    });

    assert.match(msg, /Артем/);
    assert.match(msg, /ДЮСШ-11/);
    assert.match(msg, /https:\/\/med-academy-alpha\.vercel\.app\/parent/);

    const safety = assertNoMedicalDataOrOtherPlayers(msg, ["Коваленко", "Сидоренко"]);
    assert.equal(safety.safe, true);
  });

  it("vercel.json запускає wellness-reminder об 11:45 (09:45 UTC), а coach-daily о 12:00 (10:00 UTC) за Києвом", () => {
    const vercelPath = path.resolve(process.cwd(), "vercel.json");
    const parsed = JSON.parse(fs.readFileSync(vercelPath, "utf8"));
    const reminderCron = (parsed.crons || []).find(
      (c: any) => c.path === "/api/cron/wellness-reminder"
    );
    const coachDailyCron = (parsed.crons || []).find(
      (c: any) => c.path === "/api/cron/coach-daily"
    );

    assert.ok(reminderCron, "Крон /api/cron/wellness-reminder має бути присутній");
    assert.equal(reminderCron.schedule, "45 9 * * *");

    assert.ok(coachDailyCron, "Крон /api/cron/coach-daily має бути присутній");
    assert.equal(coachDailyCron.schedule, "0 10 * * *");
  });
});
