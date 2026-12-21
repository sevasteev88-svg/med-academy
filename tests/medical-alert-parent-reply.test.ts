import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { encryptServerSecret } from "../src/lib/server-crypto.ts";

interface MockDbState {
  clubs: Record<string, any>;
  players: Array<any>;
  guardians: Array<any>;
  player_anamnesis: Array<any>;
  audit_logs: Array<any>;
}

let db: MockDbState = {
  clubs: {},
  players: [],
  guardians: [],
  player_anamnesis: [],
  audit_logs: [],
};

function makeQueryBuilder(table: keyof MockDbState) {
  let filters: Array<(row: any) => boolean> = [];
  let pendingUpdate: Record<string, any> | null = null;
  let limitCount: number | null = null;

  const exec = () => {
    if (table === "clubs") {
      const clubRows = Object.entries(db.clubs).map(([id, val]) => ({ id, ...val }));
      const matched = clubRows.filter((r) => filters.every((fn) => fn(r)));
      if (pendingUpdate) {
        for (const r of matched) {
          db.clubs[r.id] = {
            ...db.clubs[r.id],
            ...pendingUpdate,
          };
        }
      }
      const res = limitCount !== null ? matched.slice(0, limitCount) : matched;
      return res;
    }

    const rows = (db[table] as Array<any>).filter((r) => filters.every((fn) => fn(r)));
    if (pendingUpdate) {
      for (const r of rows) {
        Object.assign(r, pendingUpdate);
      }
    }
    return limitCount !== null ? rows.slice(0, limitCount) : rows;
  };

  const chain: any = {
    select() {
      return chain;
    },
    update(payload: Record<string, any>) {
      pendingUpdate = payload;
      return chain;
    },
    eq(col: string, val: any) {
      filters.push((row) => String(row?.[col]) === String(val));
      return chain;
    },
    order() {
      return chain;
    },
    limit(n: number) {
      limitCount = n;
      return chain;
    },
    maybeSingle() {
      const res = exec();
      return Promise.resolve({ data: res[0] || null, error: null });
    },
    then(onFulfilled: any, onRejected: any) {
      return Promise.resolve({ data: exec(), error: null }).then(onFulfilled, onRejected);
    },
  };
  return chain;
}

(globalThis as any).__TEST_PARENT_REPLY_SUPABASE__ = () => ({
  from(table: string) {
    return makeQueryBuilder(table as keyof MockDbState);
  },
});

(globalThis as any).__TEST_PARENT_REPLY_AUDIT__ = async (entry: any) => {
  db.audit_logs.push(entry);
  return { success: true };
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/utils/supabase/admin") {
      return { shortCircuit: true, url: "test://pr-admin" };
    }
    if (specifier === "@/lib/auth") {
      return { shortCircuit: true, url: "test://pr-auth" };
    }
    if (specifier === "@/lib/telegram-auth") {
      return { shortCircuit: true, url: "test://pr-tg-auth" };
    }
    if (specifier === "@/lib/audit") {
      return { shortCircuit: true, url: "test://pr-audit" };
    }
    if (specifier === "@/lib/server-crypto") {
      return nextResolve(
        new URL("../src/lib/server-crypto.ts", import.meta.url).href,
        context
      );
    }
    if (specifier === "@/lib/club-telegram") {
      return nextResolve(
        new URL("../src/lib/club-telegram.ts", import.meta.url).href,
        context
      );
    }
    if (specifier === "@/lib/club-timezone") {
      return nextResolve(
        new URL("../src/lib/club-timezone.ts", import.meta.url).href,
        context
      );
    }
    if (specifier === "@/lib/telegram-recipients") {
      return nextResolve(
        new URL("../src/lib/telegram-recipients.ts", import.meta.url).href,
        context
      );
    }
    if (specifier === "@/lib/medical-parent-contact") {
      return nextResolve(
        new URL("../src/lib/medical-parent-contact.ts", import.meta.url).href,
        context
      );
    }
    if (specifier === "@/types/telegram") {
      return nextResolve(
        new URL("../src/types/telegram.ts", import.meta.url).href,
        context
      );
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "test://pr-admin") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export function createAdminClient() { return globalThis.__TEST_PARENT_REPLY_SUPABASE__(); }",
      };
    }
    if (url === "test://pr-auth") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          'export const DEFAULT_CLUB_ID = "00000000-0000-0000-0000-000000000001";',
      };
    }
    if (url === "test://pr-tg-auth") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          'export function getTelegramBotUsername() { return "club_med_bot"; }',
      };
    }
    if (url === "test://pr-audit") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export async function logAudit(entry) { return globalThis.__TEST_PARENT_REPLY_AUDIT__(entry); }",
      };
    }
    return nextLoad(url, context);
  },
});

const {
  normalizeParentPhoneToE164,
  normalizePhoneDedupeKey,
  normalizeParentUsername,
  formatRelationLabelUa,
  buildResolvedParentContacts,
  buildParentContactAlertHtmlSection,
  buildMedicalAlertInlineKeyboard,
  compactUuid,
  expandUuid,
  parseMedicalReplyCallbackData,
  handleMedicalChatCallbackQuery,
  handleMedicalChatTextReply,
} = await import("../src/lib/medical-parent-contact.ts");

const { sendClubMedicalChatAlert } = await import("../src/lib/medical-telegram.ts");

const CLUB_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const PLAYER_ID = "11111111-2222-3333-4444-555555555555";
const MED_CHAT_ID = "-100777888999";

function resetDb() {
  db = {
    clubs: {
      [CLUB_ID]: {
        settings: {
          timezone: "Europe/Kyiv",
          matchday_protocol: { default_doctor_name: "Др. Іваненко" },
          telegram: {
            bot_username: "club_med_bot",
            encrypted_token: encryptServerSecret("999:test-bot-token"),
            encrypted_medical_chat_id: encryptServerSecret(MED_CHAT_ID),
            doctor_telegram: "@dr_ivanenko",
            doctor_phone: "+380501112233",
          },
          parent_telegram_bindings: {
            [PLAYER_ID]: [
              {
                chatId: "100001",
                username: "olena_mama",
                name: "Олена TG",
                status: "active",
                boundAt: "2026-12-20T08:00:00Z",
              },
              {
                chatId: "100002",
                username: null,
                name: "Сергій Іванов",
                status: "active",
                boundAt: "2026-12-20T09:00:00Z",
              },
            ],
          },
        },
      },
    },
    players: [
      {
        id: PLAYER_ID,
        club_id: CLUB_ID,
        first_name: "Данило",
        last_name: "Іванов",
      },
    ],
    guardians: [
      {
        id: "g-1",
        club_id: CLUB_ID,
        player_id: PLAYER_ID,
        full_name: "Олена Іванова",
        relation: "mother",
        phone: "0931234567",
        telegram_chat_id: "100001",
        is_primary: true,
      },
      {
        id: "g-2",
        club_id: CLUB_ID,
        player_id: PLAYER_ID,
        full_name: "Сергій Іванов",
        relation: "father",
        phone: "+38 (067) 987-65-43",
        telegram_chat_id: "100002",
        is_primary: false,
      },
    ],
    player_anamnesis: [
      {
        player_id: PLAYER_ID,
        data: {
          emergency_contacts: {
            primaryName: "Олена (анамнез)",
            primaryPhone: "+380931234567", // duplicate of g-1 in different format
            secondaryName: "Бабуся Марія",
            secondaryPhone: "80501239988", // unique
          },
        },
      },
    ],
    audit_logs: [],
  };
}

function makeMockFetch() {
  const calls: Array<{ url: string; method: string; body: any }> = [];
  let nextMessageId = 500;

  const mockFetch = async (url: any, init?: any) => {
    const urlStr = String(url);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const method = urlStr.split("/").pop() || "";
    calls.push({ url: urlStr, method, body });
    const messageId = method === "sendMessage" ? nextMessageId++ : undefined;
    return new Response(
      JSON.stringify({
        ok: true,
        result: messageId ? { message_id: messageId } : true,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  return { calls, mockFetch };
}

test("pure phone/username/relation helpers and deduplication across all 3 sources", () => {
  assert.equal(normalizeParentPhoneToE164("0931234567"), "+380931234567");
  assert.equal(normalizeParentPhoneToE164("80931234567"), "+380931234567");
  assert.equal(normalizeParentPhoneToE164("380931234567"), "+380931234567");
  assert.equal(normalizeParentPhoneToE164("+38 (093) 123-45-67"), "+380931234567");
  assert.equal(normalizeParentPhoneToE164("invalid"), null);

  assert.equal(normalizePhoneDedupeKey("0931234567"), "931234567");
  assert.equal(normalizePhoneDedupeKey("+38 (093) 123-45-67"), "931234567");
  assert.equal(normalizePhoneDedupeKey("380931234567"), "931234567");

  assert.equal(normalizeParentUsername("@olena_mama"), "olena_mama");
  assert.equal(normalizeParentUsername("https://t.me/olena_mama"), "olena_mama");
  assert.equal(normalizeParentUsername("t.me/olena_mama?start=1"), "olena_mama");
  assert.equal(normalizeParentUsername("ab"), null);

  assert.equal(formatRelationLabelUa("mother"), "мама");
  assert.equal(formatRelationLabelUa("father"), "тато");
  assert.equal(formatRelationLabelUa("guardian"), "опікун");
  assert.equal(formatRelationLabelUa("other"), "представник");
  assert.equal(formatRelationLabelUa("бабуся"), "бабуся");

  const contacts = buildResolvedParentContacts({
    guardianRows: [
      {
        id: "g1",
        full_name: "Олена",
        relation: "mother",
        phone: "0931234567",
        telegram_chat_id: "1001",
      },
      {
        id: "g2",
        full_name: "Сергій",
        relation: "father",
        phone: "80679876543",
        telegram_chat_id: null,
      },
    ],
    parentBindings: [
      { chatId: "1001", username: "@olena_mama", name: "Olena TG", status: "active" },
      { chatId: "1003", username: null, name: "Тітка Іра", status: "active" },
      { chatId: "1004", username: "unlinked_user", name: "Old", status: "unlinked" },
    ],
    emergencyContacts: {
      primaryName: "Duplicate Olena",
      primaryPhone: "+38 (093) 123-45-67",
      secondaryName: "Бабуся",
      secondaryPhone: "+380501239988",
    },
  });

  assert.equal(contacts.length, 4);

  // Username priority over phone for g1
  assert.equal(contacts[0].name, "Олена");
  assert.equal(contacts[0].relationLabel, "мама");
  assert.equal(contacts[0].directTelegramUrl, "https://t.me/olena_mama");
  assert.equal(contacts[0].urlSource, "username");
  assert.equal(contacts[0].telegramChatId, "1001");

  // Phone fallback for g2
  assert.equal(contacts[1].directTelegramUrl, "https://t.me/+380679876543");
  assert.equal(contacts[1].urlSource, "phone");

  // Unmatched active binding (no phone, no username -> null URL, never tg://user?id=)
  assert.equal(contacts[2].name, "Тітка Іра");
  assert.equal(contacts[2].telegramChatId, "1003");
  assert.equal(contacts[2].directTelegramUrl, null);
  assert.equal(contacts[2].urlSource, null);

  // Deduplicated emergency contact (primary duplicate skipped, secondary kept)
  assert.equal(contacts[3].name, "Бабуся");
  assert.equal(contacts[3].phone, "+380501239988");
});

test("callback_data stays <= 64 bytes and validates UUID and target", () => {
  const c = compactUuid(PLAYER_ID);
  assert.equal(c.length, 32);
  assert.equal(expandUuid(c), PLAYER_ID);
  assert.equal(expandUuid("not-a-uuid"), null);

  const pickCb = `mrp:${c}:pick`;
  const allCb = `mrp:${c}:all`;
  const chatCb = `mrp:${c}:-100123456789012345`;
  assert.ok(Buffer.byteLength(pickCb, "utf8") <= 64);
  assert.ok(Buffer.byteLength(allCb, "utf8") <= 64);
  assert.ok(Buffer.byteLength(chatCb, "utf8") <= 64);

  assert.deepEqual(parseMedicalReplyCallbackData("mrp_cancel"), { kind: "cancel" });
  assert.deepEqual(parseMedicalReplyCallbackData(pickCb), {
    kind: "reply",
    playerId: PLAYER_ID,
    target: "pick",
  });
  assert.deepEqual(parseMedicalReplyCallbackData(allCb), {
    kind: "reply",
    playerId: PLAYER_ID,
    target: "all",
  });
  assert.deepEqual(parseMedicalReplyCallbackData(chatCb), {
    kind: "reply",
    playerId: PLAYER_ID,
    target: "-100123456789012345",
  });

  assert.equal(parseMedicalReplyCallbackData("mrp:bad:all"), null);
  assert.equal(parseMedicalReplyCallbackData(`mrp:${c}:invalid_target`), null);
  assert.equal(parseMedicalReplyCallbackData("coach_menu"), null);
});

test("buildMedicalAlertInlineKeyboard preserves card button at [0][0] and switches single vs multi parent callback", () => {
  const singleParent = buildResolvedParentContacts({
    guardianRows: [
      {
        full_name: "Олена",
        relation: "mother",
        phone: "0931234567",
        telegram_chat_id: "1001",
      },
    ],
    parentBindings: [{ chatId: "1001", username: "olena_mama", status: "active" }],
  });

  const kbSingle = buildMedicalAlertInlineKeyboard({
    playerId: PLAYER_ID,
    appUrl: "https://med.example.com",
    contacts: singleParent,
  });
  assert.ok(kbSingle);
  assert.equal((kbSingle.inline_keyboard[0][0] as any).url, `https://med.example.com/players/${PLAYER_ID}`);
  assert.equal((kbSingle.inline_keyboard[1][0] as any).url, "https://t.me/olena_mama");
  assert.equal(
    (kbSingle.inline_keyboard[2][0] as any).callback_data,
    `mrp:${compactUuid(PLAYER_ID)}:1001`
  );

  // Two bound parents -> :pick callback
  const twoParents = buildResolvedParentContacts({
    parentBindings: [
      { chatId: "1001", username: "olena_mama", status: "active" },
      { chatId: "1002", username: "sergiy_tato", status: "active" },
    ],
  });
  const kbTwo = buildMedicalAlertInlineKeyboard({
    playerId: PLAYER_ID,
    appUrl: "https://med.example.com",
    contacts: twoParents,
  });
  assert.ok(kbTwo);
  assert.equal(
    (kbTwo.inline_keyboard[kbTwo.inline_keyboard.length - 1][0] as any).callback_data,
    `mrp:${compactUuid(PLAYER_ID)}:pick`
  );

  // No bound parents -> no bot reply button
  const phoneOnly = buildResolvedParentContacts({
    emergencyContacts: { primaryName: "Олена", primaryPhone: "0931234567" },
  });
  const kbPhoneOnly = buildMedicalAlertInlineKeyboard({
    playerId: PLAYER_ID,
    appUrl: "https://med.example.com",
    contacts: phoneOnly,
  });
  assert.ok(kbPhoneOnly);
  assert.equal(kbPhoneOnly.inline_keyboard.length, 2); // card + direct phone link only

  // Empty contacts helper returns empty string
  assert.equal(buildParentContactAlertHtmlSection([], false), "");
});

test("end-to-end sendClubMedicalChatAlert + multi-parent pick + force_reply + direct Swipe-Reply + security guards", async () => {
  const env = process.env as Record<string, string | undefined>;
  const prevSecret = env.CLUB_SETTINGS_SECRET;
  const prevAppUrl = env.NEXT_PUBLIC_APP_URL;
  const prevFetch = globalThis.fetch;

  env.CLUB_SETTINGS_SECRET = "test-parent-reply-secret-32chars!!!";
  env.NEXT_PUBLIC_APP_URL = "https://med.example.com";

  try {
    resetDb();
    const { calls, mockFetch } = makeMockFetch();
    globalThis.fetch = mockFetch as any;

    const medConfig = {
      botToken: "999:test-bot-token",
      medicalChatId: MED_CHAT_ID,
      doctorName: "Др. Іваненко",
      doctorPhone: "+380501112233",
      doctorTelegramUrl: "https://t.me/dr_ivanenko",
    };

    // 1. Send medical alert -> includes parent contact block, direct buttons, :pick button, and saves context
    const sent = await sendClubMedicalChatAlert({
      clubId: CLUB_ID,
      playerId: PLAYER_ID,
      htmlText: "🩺 <b>Ранкове самопочуття гравця</b>",
    });
    assert.deepEqual(sent, { sent: true });

    const alertCall = calls.find((c) => c.method === "sendMessage");
    assert.ok(alertCall);
    assert.match(alertCall.body.text, /Контакти батьків/);
    assert.match(alertCall.body.text, /Олена Іванова/);
    assert.match(alertCall.body.text, /@olena_mama/);
    assert.match(alertCall.body.text, /\+380679876543/);
    assert.match(alertCall.body.text, /Бабуся Марія/);
    assert.match(alertCall.body.text, /Reply/);

    const kb = alertCall.body.reply_markup.inline_keyboard;
    assert.equal(kb[0][0].url, `https://med.example.com/players/${PLAYER_ID}`);
    assert.equal(kb[1][0].url, "https://t.me/olena_mama");
    assert.equal(kb[2][0].url, "https://t.me/+380679876543");
    assert.equal(kb[kb.length - 1][0].callback_data, `mrp:${compactUuid(PLAYER_ID)}:pick`);

    const savedAlertMsgId = 500;
    assert.equal(
      db.clubs[CLUB_ID].settings.medical_alert_contexts[String(savedAlertMsgId)].playerId,
      PLAYER_ID
    );

    // 2. Security: unauthorized chat trying callback or text reply is ignored
    const unauthCb = await handleMedicalChatCallbackQuery({
      callbackQuery: {
        id: "cb-unauth",
        from: { id: 777 },
        message: { message_id: 1, chat: { id: "-100999999999" } },
        data: `mrp:${compactUuid(PLAYER_ID)}:pick`,
      },
      clubId: CLUB_ID,
      medConfig,
    });
    assert.deepEqual(unauthCb, { handled: false });

    const unauthTxt = await handleMedicalChatTextReply({
      message: {
        message_id: 2,
        chat: { id: "-100999999999", type: "supergroup" },
        from: { id: 777, is_bot: false },
        date: 1,
        text: "Unauthorized",
        reply_to_message: { message_id: savedAlertMsgId },
      },
      text: "Unauthorized",
      clubId: CLUB_ID,
      medConfig,
    });
    assert.deepEqual(unauthTxt, { handled: false });

    // 3. Group chat non-reply chatter in medicalChatId is NOT forwarded to parents
    calls.length = 0;
    const chatterRes = await handleMedicalChatTextReply({
      message: {
        message_id: 10,
        chat: { id: MED_CHAT_ID, type: "supergroup" },
        from: { id: 42, is_bot: false },
        date: 1,
        text: "Хто сьогодні на базі?",
      },
      text: "Хто сьогодні на базі?",
      clubId: CLUB_ID,
      medConfig,
    });
    assert.deepEqual(chatterRes, { handled: false });
    assert.equal(calls.length, 0);

    // 4. Spoofed chatId in mrp:<uuid>:<fakeChatId> is rejected
    calls.length = 0;
    const spoofCb = await handleMedicalChatCallbackQuery({
      callbackQuery: {
        id: "cb-spoof",
        from: { id: 42 },
        message: { message_id: savedAlertMsgId, chat: { id: MED_CHAT_ID } },
        data: `mrp:${compactUuid(PLAYER_ID)}:999999999`,
      },
      clubId: CLUB_ID,
      medConfig,
    });
    assert.deepEqual(spoofCb, { handled: true });
    assert.ok(
      calls.some(
        (c) =>
          c.method === "sendMessage" &&
          String(c.body.text).includes("не активний")
      )
    );

    // 5. Multi-parent :pick flow -> select one parent -> force_reply -> send text
    calls.length = 0;
    await handleMedicalChatCallbackQuery({
      callbackQuery: {
        id: "cb-pick",
        from: { id: 42 },
        message: { message_id: savedAlertMsgId, chat: { id: MED_CHAT_ID } },
        data: `mrp:${compactUuid(PLAYER_ID)}:pick`,
      },
      clubId: CLUB_ID,
      medConfig,
    });
    const pickerCall = calls.find((c) => c.method === "sendMessage");
    assert.ok(pickerCall);
    assert.equal(pickerCall.body.reply_markup.inline_keyboard.length, 4); // 2 parents + both + cancel

    calls.length = 0;
    await handleMedicalChatCallbackQuery({
      callbackQuery: {
        id: "cb-select-mama",
        from: { id: 42 },
        message: { message_id: 501, chat: { id: MED_CHAT_ID } },
        data: `mrp:${compactUuid(PLAYER_ID)}:100001`,
      },
      clubId: CLUB_ID,
      medConfig,
    });
    const promptCall = calls.find((c) => c.method === "sendMessage");
    assert.ok(promptCall);
    assert.equal(promptCall.body.reply_markup.force_reply, true);
    const pending = db.clubs[CLUB_ID].settings.medical_pending_replies[`${MED_CHAT_ID}:42`];
    assert.ok(pending);
    assert.deepEqual(pending.targetChatIds, ["100001"]);

    // Reply to force_reply prompt
    calls.length = 0;
    const replyRes = await handleMedicalChatTextReply({
      message: {
        message_id: 20,
        chat: { id: MED_CHAT_ID, type: "supergroup" },
        from: { id: 42, is_bot: false },
        date: 1,
        text: "Сьогодні дамо Данилу відпочити, огляну перед тренуванням.",
        reply_to_message: { message_id: pending.promptMessageId },
      },
      text: "Сьогодні дамо Данилу відпочити, огляну перед тренуванням.",
      clubId: CLUB_ID,
      medConfig,
    });
    assert.equal(replyRes.handled, true);

    const parentDeliveries = calls.filter(
      (c) => c.method === "sendMessage" && c.body.chat_id !== MED_CHAT_ID
    );
    assert.equal(parentDeliveries.length, 1);
    assert.equal(parentDeliveries[0].body.chat_id, "100001");
    assert.match(parentDeliveries[0].body.text, /Сьогодні дамо Данилу відпочити/);
    assert.equal(
      parentDeliveries[0].body.reply_markup.inline_keyboard[0][0].url,
      "https://t.me/dr_ivanenko"
    );

    // Pending reply cleared & wellness_entries_store updated
    assert.equal(db.clubs[CLUB_ID].settings.medical_pending_replies[`${MED_CHAT_ID}:42`], undefined);
    const storeValues = Object.values(db.clubs[CLUB_ID].settings.wellness_entries_store || {}) as any[];
    assert.equal(storeValues.length, 1);
    assert.equal(
      storeValues[0].doctor_recommendation.text,
      "Сьогодні дамо Данилу відпочити, огляну перед тренуванням."
    );
    assert.equal(storeValues[0].doctor_recommendation.sentToParent, true);

    // 6. Audit log must NOT contain message text
    assert.ok(db.audit_logs.length >= 1);
    assert.equal(db.audit_logs[0].action, "send_telegram_doctor_reply_to_parent");
    assert.equal(db.audit_logs[0].meta.deliveredCount, 1);
    assert.equal(JSON.stringify(db.audit_logs[0]).includes("відпочити"), false);

    // 7. Direct Swipe-Reply on alert delivers to BOTH bound parents
    calls.length = 0;
    const swipeRes = await handleMedicalChatTextReply({
      message: {
        message_id: 25,
        chat: { id: MED_CHAT_ID, type: "supergroup" },
        from: { id: 42, is_bot: false },
        date: 1,
        text: "Напишіть, будь ласка, як коліно зранку.",
        reply_to_message: { message_id: savedAlertMsgId },
      },
      text: "Напишіть, будь ласка, як коліно зранку.",
      clubId: CLUB_ID,
      medConfig,
    });
    assert.equal(swipeRes.handled, true);
    const swipeDeliveries = calls.filter(
      (c) => c.method === "sendMessage" && c.body.chat_id !== MED_CHAT_ID
    );
    assert.deepEqual(
      swipeDeliveries.map((d) => d.body.chat_id).sort(),
      ["100001", "100002"]
    );

    // 8. Cancel via mrp_cancel and /cancel
    await handleMedicalChatCallbackQuery({
      callbackQuery: {
        id: "cb-start-cancel",
        from: { id: 42 },
        message: { message_id: savedAlertMsgId, chat: { id: MED_CHAT_ID } },
        data: `mrp:${compactUuid(PLAYER_ID)}:100001`,
      },
      clubId: CLUB_ID,
      medConfig,
    });
    assert.ok(db.clubs[CLUB_ID].settings.medical_pending_replies[`${MED_CHAT_ID}:42`]);

    await handleMedicalChatCallbackQuery({
      callbackQuery: {
        id: "cb-do-cancel",
        from: { id: 42 },
        message: { message_id: savedAlertMsgId, chat: { id: MED_CHAT_ID } },
        data: "mrp_cancel",
      },
      clubId: CLUB_ID,
      medConfig,
    });
    assert.equal(db.clubs[CLUB_ID].settings.medical_pending_replies[`${MED_CHAT_ID}:42`], undefined);

    await handleMedicalChatCallbackQuery({
      callbackQuery: {
        id: "cb-start-slash-cancel",
        from: { id: 42 },
        message: { message_id: savedAlertMsgId, chat: { id: MED_CHAT_ID } },
        data: `mrp:${compactUuid(PLAYER_ID)}:100001`,
      },
      clubId: CLUB_ID,
      medConfig,
    });
    assert.ok(db.clubs[CLUB_ID].settings.medical_pending_replies[`${MED_CHAT_ID}:42`]);

    const slashCancel = await handleMedicalChatTextReply({
      message: {
        message_id: 30,
        chat: { id: MED_CHAT_ID, type: "supergroup" },
        from: { id: 42, is_bot: false },
        date: 1,
        text: "/cancel",
      },
      text: "/cancel",
      clubId: CLUB_ID,
      medConfig,
    });
    assert.equal(slashCancel.handled, true);
    assert.equal(db.clubs[CLUB_ID].settings.medical_pending_replies[`${MED_CHAT_ID}:42`], undefined);

    // 8b. Slash commands (e.g., /status) in a private medical chat must NOT be forwarded to parents
    await handleMedicalChatCallbackQuery({
      callbackQuery: {
        id: "cb-start-cmd-guard",
        from: { id: 42 },
        message: { message_id: savedAlertMsgId, chat: { id: MED_CHAT_ID } },
        data: `mrp:${compactUuid(PLAYER_ID)}:100001`,
      },
      clubId: CLUB_ID,
      medConfig,
    });
    assert.ok(db.clubs[CLUB_ID].settings.medical_pending_replies[`${MED_CHAT_ID}:42`]);
    calls.length = 0;

    const statusCmdRes = await handleMedicalChatTextReply({
      message: {
        message_id: 31,
        chat: { id: MED_CHAT_ID, type: "private" },
        from: { id: 42, is_bot: false },
        date: 1,
        text: "/status",
      },
      text: "/status",
      clubId: CLUB_ID,
      medConfig,
    });
    assert.deepEqual(statusCmdRes, { handled: false });
    assert.equal(calls.length, 0);
    // Clean up pending reply before next assertion
    delete db.clubs[CLUB_ID].settings.medical_pending_replies[`${MED_CHAT_ID}:42`];

    // 9. Direct Swipe-Reply when player has NO bound parents -> warns doctor
    db.clubs[CLUB_ID].settings.parent_telegram_bindings = {};
    db.guardians = db.guardians.map((g) => ({ ...g, telegram_chat_id: null }));
    calls.length = 0;

    const noParentRes = await handleMedicalChatTextReply({
      message: {
        message_id: 35,
        chat: { id: MED_CHAT_ID, type: "supergroup" },
        from: { id: 42, is_bot: false },
        date: 1,
        text: "Перевірка без батьків",
        reply_to_message: { message_id: savedAlertMsgId },
      },
      text: "Перевірка без батьків",
      clubId: CLUB_ID,
      medConfig,
    });
    assert.equal(noParentRes.handled, true);
    assert.match(noParentRes.replyText || "", /ще не підключили Telegram-бота/);
    assert.equal(
      calls.filter((c) => c.method === "sendMessage" && c.body.chat_id !== MED_CHAT_ID).length,
      0
    );
  } finally {
    globalThis.fetch = prevFetch;
    if (prevSecret === undefined) delete env.CLUB_SETTINGS_SECRET;
    else env.CLUB_SETTINGS_SECRET = prevSecret;
    if (prevAppUrl === undefined) delete env.NEXT_PUBLIC_APP_URL;
    else env.NEXT_PUBLIC_APP_URL = prevAppUrl;
  }
});
