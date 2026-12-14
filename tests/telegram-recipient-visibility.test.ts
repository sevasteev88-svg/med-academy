import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  resolvePlayerAndParentTelegramBindings,
  summarizeDeliveryRecipients,
  formatRecommendationTelegramHtml,
} from "../src/lib/telegram-recipients.ts";

describe("Telegram recipient visibility and dual delivery (player + parents)", () => {
  const playerId = "player-u13-1";
  const clubId = "club-dyussh-11";

  it("returns unbound state when neither footballer nor parents are connected", () => {
    const res = resolvePlayerAndParentTelegramBindings({
      playerId,
      clubId,
      clubSettings: {},
      playerBindingRows: [],
      guardianRows: [],
      memoryBindings: [],
    });

    assert.equal(res.isBound, false);
    assert.equal(res.playerBound, false);
    assert.equal(res.parentBound, false);
    assert.deepEqual(res.playerChatIds, []);
    assert.deepEqual(res.parentChatIds, []);
    assert.deepEqual(res.allChatIds, []);
    assert.deepEqual(res.parentContacts, []);
  });

  it("resolves player-only bindings from both table and club settings while ignoring unlinked rows", () => {
    const res = resolvePlayerAndParentTelegramBindings({
      playerId,
      clubId,
      clubSettings: {
        telegram_bindings: {
          [playerId]: {
            chatId: " 111222 ",
            username: "player_nick",
            boundAt: "2026-12-14T10:00:00.000Z",
            status: "active",
          },
        },
      },
      playerBindingRows: [
        {
          telegram_chat_id: "111222",
          telegram_username: "player_nick",
          status: "active",
          created_at: "2026-12-14T10:00:00.000Z",
        },
        {
          telegram_chat_id: "999888",
          telegram_username: "old_nick",
          status: "unlinked",
          created_at: "2026-12-01T10:00:00.000Z",
        },
      ],
      guardianRows: [],
    });

    assert.equal(res.isBound, true);
    assert.equal(res.playerBound, true);
    assert.equal(res.parentBound, false);
    assert.deepEqual(res.playerChatIds, ["111222"]);
    assert.equal(res.playerUsername, "player_nick");
    assert.deepEqual(res.allChatIds, ["111222"]);
  });

  it("resolves parent-only bindings and merges guardian full_name with parent username on the same chatId", () => {
    const res = resolvePlayerAndParentTelegramBindings({
      playerId,
      clubId,
      clubSettings: {
        parent_telegram_bindings: {
          [playerId]: [
            {
              chatId: "505038198",
              username: "olga_stanieva",
              boundAt: "2026-12-14T15:59:06.941Z",
              status: "active",
            },
            {
              chatId: "777000",
              username: "unlinked_parent",
              status: "unlinked",
            },
          ],
        },
      },
      playerBindingRows: [],
      guardianRows: [
        {
          telegram_chat_id: "505038198",
          full_name: "Станєва Ольга",
          relation: "mother",
        },
        {
          telegram_chat_id: "606060606",
          full_name: "Даскалеску Іван",
          relation: "father",
        },
      ],
    });

    assert.equal(res.isBound, true);
    assert.equal(res.playerBound, false);
    assert.equal(res.parentBound, true);
    assert.deepEqual(res.playerChatIds, []);
    assert.deepEqual(res.parentChatIds, ["505038198", "606060606"]);
    assert.deepEqual(res.allChatIds, ["505038198", "606060606"]);
    assert.deepEqual(res.parentContacts, [
      {
        chatId: "505038198",
        username: "olga_stanieva",
        name: "Станєва Ольга",
        boundAt: "2026-12-14T15:59:06.941Z",
      },
      {
        chatId: "606060606",
        username: null,
        name: "Даскалеску Іван",
        boundAt: null,
      },
    ]);
  });

  it("deduplicates allChatIds when footballer and parent share the same chatId while keeping both role flags", () => {
    const res = resolvePlayerAndParentTelegramBindings({
      playerId,
      clubId,
      clubSettings: {
        parent_telegram_bindings: {
          [playerId]: [
            { chatId: "12345", username: "shared", status: "active" },
            { chatId: "54321", username: "parent2", status: "active" },
          ],
        },
      },
      playerBindingRows: [
        { telegram_chat_id: "12345", telegram_username: "shared", status: "active" },
      ],
    });

    assert.equal(res.playerBound, true);
    assert.equal(res.parentBound, true);
    assert.deepEqual(res.playerChatIds, ["12345"]);
    assert.deepEqual(res.parentChatIds, ["12345", "54321"]);
    assert.deepEqual(res.allChatIds, ["12345", "54321"]);

    const deliverySharedOnly = summarizeDeliveryRecipients(["12345"], res);
    assert.deepEqual(deliverySharedOnly, {
      sentToTelegram: true,
      sentToPlayer: true,
      sentToParent: true,
      deliveredCount: 1,
    });
  });

  it("summarizes delivery accurately for both, player-only, parent-only, and none", () => {
    const resolved = resolvePlayerAndParentTelegramBindings({
      playerId,
      clubId,
      clubSettings: {
        parent_telegram_bindings: {
          [playerId]: [{ chatId: "p-chat", status: "active" }],
        },
      },
      playerBindingRows: [{ telegram_chat_id: "pl-chat", status: "active" }],
    });

    assert.deepEqual(summarizeDeliveryRecipients(["pl-chat", "p-chat"], resolved), {
      sentToTelegram: true,
      sentToPlayer: true,
      sentToParent: true,
      deliveredCount: 2,
    });
    assert.deepEqual(summarizeDeliveryRecipients(["pl-chat"], resolved), {
      sentToTelegram: true,
      sentToPlayer: true,
      sentToParent: false,
      deliveredCount: 1,
    });
    assert.deepEqual(summarizeDeliveryRecipients(["p-chat"], resolved), {
      sentToTelegram: true,
      sentToPlayer: false,
      sentToParent: true,
      deliveredCount: 1,
    });
    assert.deepEqual(summarizeDeliveryRecipients([], resolved), {
      sentToTelegram: false,
      sentToPlayer: false,
      sentToParent: false,
      deliveredCount: 0,
    });
  });

  it("formats medical recommendation HTML safely with underscores, asterisks, and angle brackets", () => {
    const { html, plain } = formatRecommendationTelegramHtml({
      date: "2026-12-14",
      recommendation: "Пульс < 130 & навантаження _легке_ *без* спринтів > 10м",
      doctorName: "Др. Іванов_Мед",
      doctorPhone: "+380935623945",
      doctorTelegramUrl: "https://t.me/+380935623945",
    });

    assert.match(html, /Пульс &lt; 130 &amp; навантаження _легке_ \*без\* спринтів &gt; 10м/);
    assert.match(html, /<b>Лікар:<\/b> Др\. Іванов_Мед/);
    assert.match(html, /<a href="https:\/\/t\.me\/\+380935623945">/);
    assert.match(plain, /Пульс < 130 & навантаження _легке_ \*без\* спринтів > 10м/);
  });

  it("verifies server actions and doctor modal wiring for dual status visibility and delivery", () => {
    const tgActions = fs.readFileSync(
      path.join(process.cwd(), "src/actions/telegram-actions.ts"),
      "utf8"
    );
    assert.match(tgActions, /resolvePlayerAndParentTelegramBindings/);
    assert.match(tgActions, /from\("guardians"\)/);
    assert.match(tgActions, /summarizeDeliveryRecipients/);

    const readinessActions = fs.readFileSync(
      path.join(process.cwd(), "src/actions/readiness-actions.ts"),
      "utf8"
    );
    assert.match(readinessActions, /resolvePlayerAndParentTelegramBindings/);
    assert.match(readinessActions, /from\("guardians"\)/);

    const modalSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/readiness/DoctorPlayerReadinessModal.tsx"),
      "utf8"
    );
    assert.match(modalSrc, /Гравець ✓/);
    assert.match(modalSrc, /Батьки ✓/);
    assert.match(modalSrc, /Telegram: гравець \+ батьки ✓/);
  });
});
