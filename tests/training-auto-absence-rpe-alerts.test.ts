import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  filterPostSessionReminderTargets,
  parseLatestRtpByInjury,
  resolveTeamTrainingAttendance,
  resolveWebTrainingPlayerRow,
  shouldSendImmediatePostSessionPush,
} from "../src/lib/training-attendance-helper.ts";
import { resolveMessagingDeliveryMode } from "../src/lib/messaging-delivery-mode.ts";
import {
  buildWorkloadSessionRecord,
  normalizeWorkloadSessionRow,
} from "../src/lib/workload-session-utils.ts";
import {
  assertNoMedicalDataOrOtherPlayers,
  buildPostSessionRpeAcceptedKeyboard,
  buildPostSessionRpeInlineKeyboard,
  evaluateRpeDiscrepancy,
  formatParentPostSessionReminder,
  parsePlayerRpeCallbackData,
} from "../src/lib/telegram-auth.ts";
import {
  buildCoachMorningDigest,
  formatRpeOverloadCoachAlertHtml,
  summarizeYesterdayTeamWorkload,
} from "../src/lib/coach-telegram-digest.ts";
import { getClubHour, getPreviousDateStr } from "../src/lib/club-timezone.ts";
import type { TrainingRsvpRecord } from "../src/types/training-rsvp.ts";

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), "utf8");
}

describe("Етап 1: авто-відсутність травмованих/хворих/RSVP та ліміт хвилин RTP", () => {
  const players = [
    { id: "p-inj", first_name: "Максим", last_name: "Травмов", position: "ЦЗ" },
    { id: "p-ill", first_name: "Олег", last_name: "Застуда", position: "ЦП" },
    { id: "p-rtp2", first_name: "Денис", last_name: "Реаб2", position: "НП" },
    { id: "p-rtp4", first_name: "Артем", last_name: "Реаб4", position: "ЛВ" },
    { id: "p-rtp4-custom", first_name: "Юрій", last_name: "Ліміт30", position: "ПВ" },
    { id: "p-rsvp", first_name: "Ігор", last_name: "Школа", position: "ВР" },
    { id: "p-ok", first_name: "Тарас", last_name: "Готовий", position: "ОП" },
  ];

  const injuries = [
    { id: "inj-active", player_id: "p-inj", status: "active", injury_type: "muscular", location: "thigh" },
    { id: "inj-ill", player_id: "p-ill", status: "active", case_category: "illness", injury_type: "other", location: "other", osiics_code: "INFC" },
    { id: "inj-rtp2", player_id: "p-rtp2", status: "rehabilitation", injury_type: "ligament", location: "knee" },
    { id: "inj-rtp4", player_id: "p-rtp4", status: "rehabilitation", injury_type: "muscular", location: "calf" },
    { id: "inj-rtp4-c", player_id: "p-rtp4-custom", status: "rehabilitation", injury_type: "ankle", location: "ankle" },
  ];

  const rtpLogs = [
    { injury_id: "inj-rtp2", note: '[RTP_PHASE] {"injury_id":"inj-rtp2","phase":2}' },
    { injury_id: "inj-rtp2", note: '[RTP_PHASE] {"injury_id":"inj-rtp2","phase":1}' }, // старіший лог — ігнорується
    { injury_id: "inj-rtp4", note: '[RTP_PHASE] {"injury_id":"inj-rtp4","phase":4}' },
    { injury_id: "inj-rtp4-c", note: '[RTP_PHASE] {"injury_id":"inj-rtp4-c","phase":4,"max_minutes":30}' },
  ];

  const rsvpMap = new Map<string, TrainingRsvpRecord>([
    [
      "p-rsvp",
      {
        playerId: "p-rsvp",
        teamId: "t1",
        date: "2026-12-21",
        status: "absent",
        absenceReason: "school",
        note: "Олімпіада",
        submittedBy: "parent",
        updatedAt: "2026-12-21T08:00:00Z",
      },
    ],
  ]);

  it("parseLatestRtpByInjury бере найновіший запис [RTP_PHASE] на травму", () => {
    const parsed = parseLatestRtpByInjury(rtpLogs);
    assert.equal(parsed["inj-rtp2"].phase, 2);
    assert.equal(parsed["inj-rtp4"].phase, 4);
    assert.equal(parsed["inj-rtp4-c"].max_minutes, 30);
  });

  it("resolveTeamTrainingAttendance коректно класифікує unavailable, illness, restricted і RSVP absent", () => {
    const map = resolveTeamTrainingAttendance({
      players,
      injuries,
      rtpLogs,
      rsvpMap,
      targetDate: "2026-12-21",
    });

    assert.equal(map.get("p-inj")?.availabilityStatus, "unavailable");
    assert.equal(map.get("p-inj")?.autoAbsent, true);
    assert.equal(map.get("p-inj")?.absenceReason, "injury");

    assert.equal(map.get("p-ill")?.availabilityStatus, "unavailable");
    assert.equal(map.get("p-ill")?.autoAbsent, true);
    assert.equal(map.get("p-ill")?.absenceReason, "illness");

    assert.equal(map.get("p-rtp2")?.availabilityStatus, "unavailable");
    assert.equal(map.get("p-rtp2")?.autoAbsent, true);
    assert.equal(map.get("p-rtp2")?.maxMinutes, 0);

    assert.equal(map.get("p-rtp4")?.availabilityStatus, "restricted");
    assert.equal(map.get("p-rtp4")?.autoAbsent, false);
    assert.equal(map.get("p-rtp4")?.maxMinutes, 45);

    assert.equal(map.get("p-rtp4-custom")?.availabilityStatus, "restricted");
    assert.equal(map.get("p-rtp4-custom")?.maxMinutes, 30);

    assert.equal(map.get("p-rsvp")?.availabilityStatus, "available");
    assert.equal(map.get("p-rsvp")?.autoAbsent, true);
    assert.equal(map.get("p-rsvp")?.absenceReason, "school");
    assert.equal(map.get("p-rsvp")?.autoAbsentSource, "rsvp");

    assert.equal(map.get("p-ok")?.availabilityStatus, "available");
    assert.equal(map.get("p-ok")?.autoAbsent, false);
  });

  it("resolveWebTrainingPlayerRow застосовує авто-предзаповнення для нових/microcycle і поважає ручну правку тренера", () => {
    const map = resolveTeamTrainingAttendance({
      players,
      injuries,
      rtpLogs,
      rsvpMap,
      targetDate: "2026-12-21",
    });

    const newInj = resolveWebTrainingPlayerRow({
      decision: map.get("p-inj")!,
      rawRsvp: null,
      existing: null,
    });
    assert.deepEqual(newInj, { isPresent: false, absenceReason: "injury", minutes: 0, rpeScore: 0 });

    const newRtp4 = resolveWebTrainingPlayerRow({
      decision: map.get("p-rtp4")!,
      rawRsvp: null,
      existing: null,
      defaultMinutes: 90,
      defaultRpe: 5,
    });
    assert.deepEqual(newRtp4, { isPresent: true, absenceReason: "", minutes: 45, rpeScore: 5 });

    const microcycleInj = resolveWebTrainingPlayerRow({
      decision: map.get("p-ill")!,
      rawRsvp: null,
      existing: {
        session_source: "microcycle_plan",
        attendance_status: "present",
        duration_minutes: 75,
        coach_rpe: 6,
      },
    });
    assert.equal(microcycleInj.isPresent, false);
    assert.equal(microcycleInj.absenceReason, "illness");
    assert.equal(microcycleInj.minutes, 0);

    // Ручна правка тренера (наприклад, допустив травмованого на 20 хв розминки) зберігається
    const manualOverride = resolveWebTrainingPlayerRow({
      decision: map.get("p-inj")!,
      rawRsvp: null,
      existing: {
        session_source: "manual",
        attendance_status: "present",
        duration_minutes: 20,
        coach_rpe: 3,
        created_at: "2026-12-21T16:00:00Z",
      },
    });
    assert.deepEqual(manualOverride, { isPresent: true, absenceReason: "", minutes: 20, rpeScore: 3 });

    // Але новіший RSVP "absent" перезаписує стару ручну правку
    const newerRsvpOverride = resolveWebTrainingPlayerRow({
      decision: map.get("p-rsvp")!,
      rawRsvp: rsvpMap.get("p-rsvp")!,
      existing: {
        session_source: "manual",
        attendance_status: "present",
        duration_minutes: 75,
        coach_rpe: 6,
        created_at: "2026-12-20T18:00:00Z",
      },
    });
    assert.equal(newerRsvpOverride.isPresent, false);
    assert.equal(newerRsvpOverride.absenceReason, "school");
  });

  it("source checks: /training UI має бейджі Лазарет/Обмеження та автозастосування значень з шапки", () => {
    const clientSrc = readRepoFile("src/components/training/CoachTrainingClient.tsx");
    assert.match(clientSrc, /Лазарет/);
    assert.match(clientSrc, /Обмеження: до/);
    assert.match(clientSrc, /handleTeamMinutesChange/);
    assert.match(clientSrc, /handleTeamRpeChange/);
    assert.match(clientSrc, /manuallyEditedMinutesIds/);

    const actionsSrc = readRepoFile("src/actions/training-session-actions.ts");
    assert.match(actionsSrc, /resolveTeamTrainingAttendance/);
    assert.match(actionsSrc, /shouldSendImmediatePostSessionPush/);
    assert.match(actionsSrc, /notifyRpeOverloadDiscrepancyInternal/);

    const serverSrc = readRepoFile("src/lib/coach-telegram-server.ts");
    assert.match(serverSrc, /resolveTeamTrainingAttendance/);
    assert.match(serverSrc, /Відсутніх \(травма\/RSVP\):/);
    assert.match(serverSrc, /playersCount:\s*presentPlayerIds\.length/);
  });
});

describe("Етап 2: 1-клік оцінка RPE прямо в Telegram-боті", () => {
  it("parsePlayerRpeCallbackData валідує prpe:<date>:<1..10> і prpe_edit:<date>", () => {
    assert.deepEqual(parsePlayerRpeCallbackData("prpe:2026-12-21:7"), {
      type: "rate",
      date: "2026-12-21",
      score: 7,
    });
    assert.deepEqual(parsePlayerRpeCallbackData("prpe:2026-12-21:1"), {
      type: "rate",
      date: "2026-12-21",
      score: 1,
    });
    assert.deepEqual(parsePlayerRpeCallbackData("prpe:2026-12-21:10"), {
      type: "rate",
      date: "2026-12-21",
      score: 10,
    });
    assert.deepEqual(parsePlayerRpeCallbackData("prpe_edit:2026-12-21"), {
      type: "edit",
      date: "2026-12-21",
    });

    assert.equal(parsePlayerRpeCallbackData("prpe:2026-12-21:0"), null);
    assert.equal(parsePlayerRpeCallbackData("prpe:2026-12-21:11"), null);
    assert.equal(parsePlayerRpeCallbackData("prpe:21-12-2026:5"), null);
    assert.equal(parsePlayerRpeCallbackData("coach_main_menu"), null);
    assert.equal(parsePlayerRpeCallbackData(undefined), null);
  });

  it("buildPostSessionRpeInlineKeyboard формує 2 ряди (1–5, 6–10) + кнопку URL для болю/забою", () => {
    const kb = buildPostSessionRpeInlineKeyboard({
      date: "2026-12-21",
      portalUrl: "https://med-academy-alpha.vercel.app/rehab-portal?token=abc",
    });
    assert.equal(kb.inline_keyboard.length, 3);
    assert.deepEqual(
      kb.inline_keyboard[0].map((b) => b.callback_data),
      ["prpe:2026-12-21:1", "prpe:2026-12-21:2", "prpe:2026-12-21:3", "prpe:2026-12-21:4", "prpe:2026-12-21:5"]
    );
    assert.deepEqual(
      kb.inline_keyboard[1].map((b) => b.callback_data),
      ["prpe:2026-12-21:6", "prpe:2026-12-21:7", "prpe:2026-12-21:8", "prpe:2026-12-21:9", "prpe:2026-12-21:10"]
    );
    assert.equal(kb.inline_keyboard[2][0].url, "https://med-academy-alpha.vercel.app/rehab-portal?token=abc");

    const accepted = buildPostSessionRpeAcceptedKeyboard({
      date: "2026-12-21",
      portalUrl: "https://med-academy-alpha.vercel.app/rehab-portal",
    });
    assert.equal(accepted.inline_keyboard.length, 2);
    assert.equal(accepted.inline_keyboard[1][0].callback_data, "prpe_edit:2026-12-21");
  });

  it("buildWorkloadSessionRecord зберігає coach_rpe (включно з null) та метадані при оновленні з Telegram", () => {
    const built = buildWorkloadSessionRecord({
      id: "rpe_existing_1",
      clubId: "club-1",
      teamId: "team-1",
      teamSessionId: "tg_sess_1",
      playerId: "p-1",
      date: "2026-12-21",
      sessionType: "training_team",
      durationMinutes: 90,
      rpeScore: 5,
      coachRpe: 5,
      isPresent: true,
      sessionSource: "telegram_bot",
      playerRpe: 8,
      nowIso: "2026-12-21T18:00:00Z",
    });
    const norm = normalizeWorkloadSessionRow(built.fullRow);
    assert.equal(norm.coach_rpe, 5);
    assert.equal(norm.player_rpe, 8);
    assert.equal(norm.team_session_id, "tg_sess_1");

    const playerOnly = buildWorkloadSessionRecord({
      id: "rpe_new_1",
      clubId: "club-1",
      teamId: "team-1",
      teamSessionId: "tg_prpe_1",
      playerId: "p-2",
      date: "2026-12-21",
      sessionType: "training_team",
      durationMinutes: 75,
      rpeScore: 7,
      coachRpe: null,
      isPresent: true,
      sessionSource: "telegram_bot",
      playerRpe: 7,
      nowIso: "2026-12-21T18:00:00Z",
    });
    const normPlayerOnly = normalizeWorkloadSessionRow(playerOnly.fullRow);
    assert.equal(normPlayerOnly.coach_rpe, 7); // fallback only when parsed.coach_rpe is null via ??
    assert.equal(normPlayerOnly.player_rpe, 7);
    assert.ok(playerOnly.fullRow.notes.includes('"coach_rpe":null'));
  });

  it("evaluateRpeDiscrepancy розрізняє аудит (|Δ| >= 2) та алерт перевантаження (player - coach >= 3)", () => {
    const overload = evaluateRpeDiscrepancy(5, 8);
    assert.equal(overload.hasDiscrepancy, true);
    assert.equal(overload.isOverloadAlert, true);
    assert.equal(overload.signedDiff, 3);

    const lighter = evaluateRpeDiscrepancy(8, 5);
    assert.equal(lighter.hasDiscrepancy, true);
    assert.equal(lighter.isOverloadAlert, false);
    assert.equal(lighter.signedDiff, -3);

    const diff2 = evaluateRpeDiscrepancy(5, 7);
    assert.equal(diff2.hasDiscrepancy, true);
    assert.equal(diff2.isOverloadAlert, false);

    const noCoach = evaluateRpeDiscrepancy(null, 9);
    assert.equal(noCoach.hasDiscrepancy, false);
    assert.equal(noCoach.isOverloadAlert, false);
  });

  it("source checks: messaging-adapter та telegram-webhook підтримують reply_markup/parse_mode і prpe:", () => {
    const adapterSrc = readRepoFile("src/lib/messaging-adapter.ts");
    assert.match(adapterSrc, /replyMarkup\?: Record<string, unknown>/);
    assert.match(adapterSrc, /parseMode\?: "Markdown" \| "HTML"/);
    assert.match(adapterSrc, /baseBody\.reply_markup = payload\.replyMarkup/);

    const webhookSrc = readRepoFile("src/lib/telegram-webhook-server.ts");
    assert.match(webhookSrc, /cb\.data\?\.startsWith\("prpe:"\)/);
    assert.match(webhookSrc, /rpe_discrepancy_detected/);
    assert.match(webhookSrc, /notifyRpeOverloadDiscrepancyInternal/);
    assert.match(webhookSrc, /answerCallbackQuery/);
    assert.match(webhookSrc, /editMessageText/);
  });
});

describe("Етап 3: захист від ранніх пушів, фільтрація absent/оцінених, батьки та вечірній крон", () => {
  it("shouldSendImmediatePostSessionPush дозволяє сьогодні у будь-який час і блокує майбутні дати та microcycle_plan", () => {
    assert.deepEqual(
      shouldSendImmediatePostSessionPush({ targetDate: "2026-12-20", clubToday: "2026-12-19", clubHour: 18 }),
      { allowed: false, reason: "future_date" }
    );
    assert.deepEqual(
      shouldSendImmediatePostSessionPush({
        targetDate: "2026-12-19",
        clubToday: "2026-12-19",
        clubHour: 18,
        sessionSource: "microcycle_plan",
      }),
      { allowed: false, reason: "microcycle_plan" }
    );
    assert.deepEqual(
      shouldSendImmediatePostSessionPush({ targetDate: "2026-12-19", clubToday: "2026-12-19", clubHour: 9 }),
      { allowed: true, reason: "ok" }
    );
    assert.deepEqual(
      shouldSendImmediatePostSessionPush({ targetDate: "2026-12-19", clubToday: "2026-12-19", clubHour: 21 }),
      { allowed: true, reason: "ok" }
    );
    assert.deepEqual(
      shouldSendImmediatePostSessionPush({ targetDate: "2026-12-18", clubToday: "2026-12-19", clubHour: 8 }),
      { allowed: true, reason: "ok" }
    );
  });

  it("resolveMessagingDeliveryMode вмикає live для Telegram у production при наявності токена та блокує stub/demo/missing", () => {
    assert.deepEqual(
      resolveMessagingDeliveryMode({
        nodeEnv: "production",
        channel: "telegram",
        messagingMode: undefined,
        hasTelegramBotToken: true,
      }),
      { mode: "live", reason: "ok" }
    );
    assert.deepEqual(
      resolveMessagingDeliveryMode({
        nodeEnv: "production",
        channel: "telegram",
        messagingMode: "live",
        hasTelegramBotToken: true,
      }),
      { mode: "live", reason: "ok" }
    );
    assert.deepEqual(
      resolveMessagingDeliveryMode({
        nodeEnv: "production",
        channel: "telegram",
        messagingMode: "stub",
        hasTelegramBotToken: true,
      }),
      { mode: "stub", reason: "explicit_stub" }
    );
    assert.deepEqual(
      resolveMessagingDeliveryMode({
        nodeEnv: "production",
        channel: "telegram",
        messagingMode: "live",
        isDemoClub: true,
        hasTelegramBotToken: true,
      }),
      { mode: "stub", reason: "demo_club" }
    );
    assert.deepEqual(
      resolveMessagingDeliveryMode({
        nodeEnv: "production",
        channel: "telegram",
        messagingMode: "live",
        hasTelegramBotToken: false,
      }),
      { mode: "missing_token", reason: "missing_telegram_token" }
    );
    assert.deepEqual(
      resolveMessagingDeliveryMode({
        nodeEnv: "development",
        channel: "telegram",
        messagingMode: "live",
        hasTelegramBotToken: true,
      }),
      { mode: "stub", reason: "non_production" }
    );
    assert.deepEqual(
      resolveMessagingDeliveryMode({
        nodeEnv: "production",
        channel: "sms",
        messagingMode: undefined,
      }),
      { mode: "stub", reason: "non_live_channel" }
    );
  });

  it("filterPostSessionReminderTargets пропускає absent, RSVP absent та тих, хто вже оцінив", () => {
    const players = [
      { id: "p-present-unrated" },
      { id: "p-rated" },
      { id: "p-absent-session" },
      { id: "p-absent-rsvp" },
    ];
    const workloadRows = [
      {
        player_id: "p-present-unrated",
        duration_minutes: 90,
        notes: '[COACH_SESSION] {"attendance_status":"present","coach_rpe":6,"player_rpe":null}',
      },
      {
        player_id: "p-rated",
        duration_minutes: 90,
        notes: '[COACH_SESSION] {"attendance_status":"present","coach_rpe":6,"player_rpe":7}',
      },
      {
        player_id: "p-absent-session",
        duration_minutes: 0,
        notes: '[COACH_SESSION] {"attendance_status":"absent","coach_rpe":0,"absence_reason":"injury"}',
      },
    ];
    const rsvpMap = new Map<string, TrainingRsvpRecord>([
      [
        "p-absent-rsvp",
        {
          playerId: "p-absent-rsvp",
          teamId: "t1",
          date: "2026-12-21",
          status: "absent",
          absenceReason: "school",
          note: null,
          submittedBy: "parent",
          updatedAt: "2026-12-21T09:00:00Z",
        },
      ],
    ]);

    const res = filterPostSessionReminderTargets({ players, workloadRows, rsvpMap, onlyPresent: true });
    assert.deepEqual(
      res.eligiblePlayers.map((p) => p.id),
      ["p-present-unrated"]
    );
    assert.deepEqual(res.skippedAlreadyRatedIds, ["p-rated"]);
    assert.deepEqual(res.skippedAbsentIds, ["p-absent-session", "p-absent-rsvp"]);
  });

  it("formatParentPostSessionReminder не містить медданих і відповідає формату для батьків", () => {
    const msg = formatParentPostSessionReminder({
      playerName: "Данило",
      clubName: "ДЮСШ-11",
      sessionType: "Командне тренування",
      durationMinutes: 90,
      date: "2026-12-21",
      parentPortalUrl: "https://med-academy-alpha.vercel.app/parent",
    });
    assert.ok(msg.includes("Сьогодні відбулось заняття"));
    assert.ok(msg.includes("Данило"));
    assert.ok(msg.includes("https://med-academy-alpha.vercel.app/parent"));
    const privacy = assertNoMedicalDataOrOtherPlayers(msg, ["Іваненко", "Петренко"]);
    assert.equal(privacy.safe, true);
  });

  it("vercel.json містить розклад /api/cron/post-session-reminder на 20:00 за Києвом (два щоденні слоти 0 17 * * * та 0 18 * * *) з DST-гардом і cooldown", () => {
    const raw = readRepoFile("vercel.json");
    const parsed = JSON.parse(raw);
    assert.ok(Array.isArray(parsed.crons));
    const entries = parsed.crons.filter(
      (c: any) => typeof c.path === "string" && c.path.startsWith("/api/cron/post-session-reminder")
    );
    const schedules = entries.map((c: any) => c.schedule).sort();
    assert.deepEqual(schedules, ["0 17 * * *", "0 18 * * *"]);

    const routeSrc = readRepoFile("src/app/api/cron/post-session-reminder/route.ts");
    assert.match(routeSrc, /verifyTimingSafeSecret/);
    assert.match(routeSrc, /includeParents:\s*true/);
    assert.match(routeSrc, /CRON_SECRET/);
    assert.match(routeSrc, /clubHour !== 20/);
    assert.match(routeSrc, /telegram_post_session_reminder/);
    assert.match(routeSrc, /triggerSource:\s*"cron"/);
  });

  it("source checks: реальні доставки (!isStub), audit_log та includeParents в усіх точках вводу", () => {
    const remindersSrc = readRepoFile("src/lib/telegram-reminders-server.ts");
    assert.match(remindersSrc, /!res\.value\.isStub/);
    assert.match(remindersSrc, /action:\s*"telegram_morning_wellness_reminder"/);
    assert.match(remindersSrc, /action:\s*"telegram_post_session_reminder"/);
    assert.match(remindersSrc, /logAudit\(/);

    const matchSrc = readRepoFile("src/actions/match-roster-actions.ts");
    assert.match(matchSrc, /sendPostSessionRemindersInternal/);
    assert.match(matchSrc, /includeParents:\s*true/);
    assert.match(matchSrc, /triggerSource:\s*"matchday_protocol"/);

    const trainingSrc = readRepoFile("src/actions/training-session-actions.ts");
    assert.match(trainingSrc, /includeParents:\s*true/);
    assert.match(trainingSrc, /triggerSource,/);

    const coachServerSrc = readRepoFile("src/lib/coach-telegram-server.ts");
    assert.match(coachServerSrc, /includeParents:\s*true/);
    assert.match(coachServerSrc, /triggerSource:\s*source/);
  });

  it("getClubHour та getPreviousDateStr коректно обчислюють клубний час і попередню дату", () => {
    const h = getClubHour("Europe/Kyiv", new Date("2026-12-21T10:30:00Z"));
    assert.equal(h, 12);
    assert.equal(getPreviousDateStr("2026-12-01"), "2026-11-30");
    assert.equal(getPreviousDateStr("2026-01-01"), "2025-12-31");
  });
});

describe("Етап 4: алерт перевантаження (+3) та статистика вчорашнього RPE в дайджесті", () => {
  it("formatRpeOverloadCoachAlertHtml екранує HTML і не розкриває мед. діагнози", () => {
    const html = formatRpeOverloadCoachAlertHtml({
      playerName: "Іванов <Максим>",
      teamName: "U13",
      date: "2026-12-21",
      coachRpe: 4,
      playerRpe: 8,
    });
    assert.ok(html.includes("Іванов &lt;Максим&gt;"));
    assert.ok(html.includes("Оцінка тренера: <b>4/10</b>"));
    assert.ok(html.includes("Відчуття гравця: <b>8/10</b> (+4)"));
    assert.equal(assertNoMedicalDataOrOtherPlayers(html).safe, true);
  });

  it("summarizeYesterdayTeamWorkload ігнорує вихідний день, обмежує список до 5 та додає блок у buildCoachMorningDigest", () => {
    const players = Array.from({ length: 7 }, (_, i) => ({
      id: `p${i + 1}`,
      first_name: `Ім${i + 1}`,
      last_name: `Гравець${i + 1}`,
    }));

    const dayOffSummary = summarizeYesterdayTeamWorkload({
      date: "2026-12-20",
      players,
      workloadRows: [
        {
          player_id: "p1",
          session_type: "recovery",
          duration_minutes: 0,
          notes: '[COACH_SESSION] {"attendance_status":"absent","session_type":"recovery","coach_rpe":0}',
        },
      ],
    });
    assert.equal(dayOffSummary, null);

    const workloadRows = [
      // 6 розбіжностей + 1 відсутній
      ...players.slice(0, 6).map((p, idx) => ({
        player_id: p.id,
        session_type: "training_team",
        duration_minutes: 90,
        notes: `[COACH_SESSION] ${JSON.stringify({
          attendance_status: "present",
          session_type: "training_team",
          coach_rpe: 4,
          player_rpe: idx === 5 ? 6 : 7 + (idx % 3),
        })}`,
      })),
      {
        player_id: "p7",
        session_type: "training_team",
        duration_minutes: 0,
        notes: '[COACH_SESSION] {"attendance_status":"absent","coach_rpe":0,"absence_reason":"injury"}',
      },
    ];

    const summary = summarizeYesterdayTeamWorkload({
      date: "2026-12-20",
      players,
      workloadRows,
    });
    assert.ok(summary);
    assert.equal(summary.presentCount, 6);
    assert.equal(summary.ratedCount, 6);
    assert.equal(summary.discrepancies.length, 5); // ліміт 5

    const digest = buildCoachMorningDigest({
      teamName: "U13",
      dateStr: "2026-12-21",
      players,
      wellnessMap: new Map(),
      yesterdayRpeSummary: summary,
    });
    assert.match(digest.htmlMessage, /📊 <b>Вчорашнє заняття оцінили:<\/b> 6 із 6 присутніх/);
    assert.match(digest.htmlMessage, /тренер 4 → гравець/);
  });
});
