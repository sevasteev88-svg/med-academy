import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  buildCoachMorningDigest,
  mergeCoachDigestWellnessEntry,
  type DigestMedicalCase,
  type DigestWellnessRecord,
} from "../src/lib/coach-telegram-digest.ts";

describe("Ранковий звіт тренера у Telegram (Morning Digest)", () => {
  const players = [
    { id: "p-golovanchuk", first_name: "Максим", last_name: "Голованчук" },
    { id: "p-davydenko", first_name: "Єгор", last_name: "Давиденко" },
    { id: "p-tarasov", first_name: "Данило", last_name: "Тарасов" },
    { id: "p-parent", first_name: "Аліса", last_name: "Іванова" },
    { id: "p-ok", first_name: "Тимур", last_name: "Шевцов" },
    { id: "p-pending", first_name: "Артур", last_name: "Бабілов" },
  ];

  it("класифікує біль < 5 у жовтий блок («Потребує уваги») з локалізацією, характером болю та описом, а >= 5 та ГРВІ — у червоний", () => {
    const wellnessMap = new Map<string, DigestWellnessRecord>([
      [
        "p-golovanchuk",
        {
          player_id: "p-golovanchuk",
          sleep_quality: 5,
          fatigue: 3,
          soreness: 4,
          pain: false,
          illness: true,
          body_temperature: "36.6",
          illness_symptoms: ["cough", "weakness"],
          comment: "Приватний коментар не має потрапляти тренеру",
          source: "player",
        },
      ],
      [
        "p-davydenko",
        {
          player_id: "p-davydenko",
          sleep_quality: 3,
          fatigue: 3,
          soreness: 3,
          pain: true,
          pain_vas: 7,
          pain_locations: ["foot_ankle"],
          pain_symptoms: ["impact_contusion"],
          pain_comment: "Біг",
          comment: "Болить ніготь на великому пальці пішла трещина",
          source: "player",
        },
      ],
      [
        "p-tarasov",
        {
          player_id: "p-tarasov",
          sleep_quality: 4,
          fatigue: 4,
          soreness: 3,
          pain: true,
          pain_vas: 3,
          pain_locations: ["knee_left", "knee_right"],
          pain_symptoms: ["aching", "impact_contusion"],
          pain_comment: "Біг, присідання",
          source: "player",
        },
      ],
      [
        "p-parent",
        {
          player_id: "p-parent",
          sleep_quality: 4,
          fatigue: 4,
          soreness: 4,
          pain: true,
          pain_vas: null,
          pain_locations: ["calf_shin"],
          comment: "Скаржився на дискомфорт у литці після гри",
          source: "parent_portal",
          filled_by: "parent",
        },
      ],
      [
        "p-ok",
        {
          player_id: "p-ok",
          sleep_quality: 4,
          fatigue: 4,
          soreness: 4,
          pain: false,
          illness: false,
          source: "player",
        },
      ],
    ]);

    const digest = buildCoachMorningDigest({
      teamName: "ДЮСШ-11 U13",
      dateStr: "2026-12-12",
      players,
      wellnessMap,
    });

    assert.equal(digest.redGroup.length, 2);
    assert.equal(digest.yellowGroup.length, 2);
    assert.equal(digest.greenGroup.length, 1);
    assert.equal(digest.pendingGroup.length, 1);

    // Голованчук — червоний (ГРВІ з температурою та симптомами)
    const golov = digest.redGroup.find((g) => g.name.startsWith("Голованчук"));
    assert.ok(golov);
    assert.match(golov.note, /нездужання/);
    assert.match(golov.note, /36\.6°C/);
    assert.match(golov.note, /кашель/);
    assert.match(golov.note, /слабкість/);

    // Давиденко — червоний (біль ВАШ 7/10 + локалізація + характер + опис)
    const dav = digest.redGroup.find((g) => g.name.startsWith("Давиденко"));
    assert.ok(dav);
    assert.match(dav.note, /біль ВАШ 7\/10: Стопа \/ Гомілковостоп/);
    assert.match(dav.note, /наслідок удару \/ стику/);
    assert.match(dav.note, /«Біг»/);

    // Тарасов — жовтий (біль 3/10 + коліна + характер + опис)
    const tar = digest.yellowGroup.find((g) => g.name.startsWith("Тарасов"));
    assert.ok(tar);
    assert.match(tar.note, /біль 3\/10: Коліно ліве, Коліно праве/);
    assert.match(tar.note, /ниючий \/ тягне/);
    assert.match(tar.note, /наслідок удару \/ стику/);
    assert.match(tar.note, /«Біг, присідання»/);

    // Батьківський чекін без pain_vas — теж жовтий, з локалізацією та коментарем батьків
    const par = digest.yellowGroup.find((g) => g.name.startsWith("Іванова"));
    assert.ok(par);
    assert.match(par.note, /біль: Гомілка \/ Литка/);
    assert.match(par.note, /«Скаржився на дискомфорт у литці після гри»/);

    // Приватні коментарі гравця не витікають тренеру
    assert.ok(!digest.htmlMessage.includes("Приватний коментар не має потрапляти тренеру"));
    assert.ok(!digest.htmlMessage.includes("Болить ніготь на великому пальці"));

    // Заголовок жовтого блоку — «Потребує уваги» замість «Підвищена втома»
    assert.match(digest.htmlMessage, /🟡 <b>Потребує уваги \(2\):<\/b>/);
  });

  it("підтримує біль ВАШ 1-2 у жовтій зоні та поважає кастомні пороги клубу й ручні перевизначення лікаря", () => {
    const wellnessMap = new Map<string, DigestWellnessRecord>([
      [
        "p-tarasov",
        {
          player_id: "p-tarasov",
          sleep_quality: 5,
          fatigue: 5,
          soreness: 5,
          pain: true,
          pain_vas: 1,
          pain_locations: ["thigh_posterior"],
          pain_comment: "Тягне після спринтів",
        },
      ],
      [
        "p-davydenko",
        {
          player_id: "p-davydenko",
          sleep_quality: 4,
          fatigue: 4,
          soreness: 4,
          pain: true,
          pain_vas: 5,
          pain_locations: ["ankle"],
        },
      ],
      [
        "p-ok",
        {
          player_id: "p-ok",
          sleep_quality: 5,
          fatigue: 5,
          soreness: 5,
          pain: false,
          illness: false,
        },
      ],
    ]);

    const digest = buildCoachMorningDigest({
      teamName: "U13",
      dateStr: "2026-12-12",
      players: [players[1], players[2], players[4]],
      wellnessMap,
      clubSettings: {
        readiness_config: {
          thresholds: {
            painVasRedThreshold: 6,
          },
        },
        readiness_overrides: {
          "p-ok_2026-12-12": {
            status: "red",
            reason: "Таємна медична причина не для тренера",
          },
        },
      },
    });

    // ВАШ 1 і ВАШ 5 (при порозі 6) обидва в жовтій групі
    assert.equal(digest.yellowGroup.length, 2);
    assert.ok(digest.yellowGroup.some((g) => g.name.startsWith("Тарасов") && g.note.includes("біль 1/10")));
    assert.ok(digest.yellowGroup.some((g) => g.name.startsWith("Давиденко") && g.note.includes("біль 5/10")));

    // Ручне перевизначення лікаря переводить в червону без витоку reason
    assert.equal(digest.redGroup.length, 1);
    assert.equal(digest.redGroup[0].name, "Шевцов Т.");
    assert.match(digest.redGroup[0].note, /рішення лікаря/);
    assert.ok(!digest.htmlMessage.includes("Таємна медична причина"));
  });

  it("об'єднує запис wellness_entries з розширеними полями із wellness_surveys / store та екранує HTML", () => {
    const merged = mergeCoachDigestWellnessEntry(
      {
        player_id: "p-1",
        sleep_quality: 4,
        fatigue: 4,
        soreness: 3,
        pain: true,
        pain_vas: 3,
        pain_locations: ["knee_left"],
      },
      {
        player_id: "p-1",
        pain_symptoms: ["aching"],
        pain_comment: "Біль <при> згинанні & розгинанні",
      }
    );

    const digest = buildCoachMorningDigest({
      teamName: "Команда <U13> & Co",
      dateStr: "2026-12-12",
      players: [{ id: "p-1", first_name: "Данило", last_name: "Тарасов" }],
      wellnessMap: new Map([["p-1", merged]]),
    });

    assert.match(digest.htmlMessage, /Команда &lt;U13&gt; &amp; Co/);
    assert.match(digest.htmlMessage, /Коліно ліве/);
    assert.match(digest.htmlMessage, /ниючий \/ тягне/);
    assert.match(digest.htmlMessage, /«Біль &lt;при&gt; згинанні &amp; розгинанні»/);
  });

  it("source check: wellness-entry-actions.ts записує в wellness_entries лише валідні колонки схеми", () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), "src/actions/wellness-entry-actions.ts"),
      "utf8"
    );
    assert.ok(
      src.includes("const dbWellnessEntryRow"),
      "submitWellnessEntryAction must construct explicit dbWellnessEntryRow without spreading non-schema fields"
    );
    assert.ok(
      !src.includes("...entryPayload,\n          pain_locations"),
      "Must not spread entryPayload directly into wellness_entries upsert"
    );
    assert.ok(
      src.includes('entryPayload.source === "kiosk" || entryPayload.source === "staff"'),
      "Must normalize source to valid wellness_entries CHECK values (player/kiosk/staff)"
    );
  });

  it("source check: coach-daily cron надсилає ранковий звіт і тренерам, і у мед-чат лікаря з дедуплікацією", () => {
    const cronSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/api/cron/coach-daily/route.ts"),
      "utf8"
    );
    assert.match(cronSrc, /sendClubMedicalMorningDigestInternal/);
    assert.match(cronSrc, /deliveredKeys/);
    assert.match(cronSrc, /encrypted_medical_chat_id/);

    const serverSrc = fs.readFileSync(
      path.join(process.cwd(), "src/lib/coach-telegram-server.ts"),
      "utf8"
    );
    assert.match(serverSrc, /export async function sendClubMedicalMorningDigestInternal/);
    assert.match(serverSrc, /getClubMedicalTelegramConfig/);
    assert.match(serverSrc, /deliveredKeys\?\.has\(dedupKey\)/);
  });

  it("виводить окремий блок «Лазарет / Реабілітація» для всіх травмованих і хворих, не дублює та не відносить їх до готових чи не заповнили", () => {
    const teamPlayers = [
      { id: "p-golovanchuk", first_name: "Максим", last_name: "Голованчук" },
      { id: "p-guboglo", first_name: "Тимофій", last_name: "Губогло" },
      { id: "p-dudko", first_name: "Влад", last_name: "Дудко" },
      { id: "p-rehab", first_name: "Денис", last_name: "Кузьмічов" },
      { id: "p-closed", first_name: "Єгор", last_name: "Пила" },
      { id: "p-eremenko", first_name: "Роман", last_name: "Єременко" },
      { id: "p-ok", first_name: "Тимур", last_name: "Шевцов" },
      { id: "p-pending", first_name: "Артур", last_name: "Бабілов" },
    ];

    const wellnessMap = new Map<string, DigestWellnessRecord>([
      // Голованчук у лазареті І заповнив сьогодні анкету зі скаргами
      [
        "p-golovanchuk",
        {
          player_id: "p-golovanchuk",
          sleep_quality: 4,
          fatigue: 3,
          soreness: 4,
          pain: false,
          illness: true,
          body_temperature: "36.6",
          illness_symptoms: ["cough", "weakness"],
          comment: "Секретний коментар для лікаря",
          source: "player",
        },
      ],
      // Дудко у лазареті І заповнив анкету без скарг — не має потрапити до "Готових"
      [
        "p-dudko",
        {
          player_id: "p-dudko",
          sleep_quality: 5,
          fatigue: 5,
          soreness: 5,
          pain: false,
          illness: false,
          source: "player",
        },
      ],
      // Пила має лише закриту травму та нормальну анкету -> має потрапити в "Готові"
      [
        "p-closed",
        {
          player_id: "p-closed",
          sleep_quality: 5,
          fatigue: 5,
          soreness: 5,
          pain: false,
          illness: false,
          source: "player",
        },
      ],
      // Єременко НЕ у лазареті, але вказав біль у сьогоднішній анкеті -> жовта зона
      [
        "p-eremenko",
        {
          player_id: "p-eremenko",
          sleep_quality: 4,
          fatigue: 2,
          soreness: 4,
          pain: true,
          pain_vas: 4,
          pain_locations: ["thigh_posterior"],
          pain_symptoms: ["stiffness"],
        },
      ],
      // Шевцов здоровий
      [
        "p-ok",
        {
          player_id: "p-ok",
          sleep_quality: 5,
          fatigue: 5,
          soreness: 5,
          pain: false,
          illness: false,
        },
      ],
    ]);

    const activeInjuriesMap = new Map<string, DigestMedicalCase[]>([
      [
        "p-rehab",
        [
          {
            id: "inj-rehab",
            player_id: "p-rehab",
            status: "rehabilitation",
            injury_type: "ligament",
            location: "knee",
            date_of_injury: "2026-12-11",
            description: "Секретний клінічний опис реабілітації",
          },
        ],
      ],
      [
        "p-golovanchuk",
        [
          {
            id: "inj-golov",
            player_id: "p-golovanchuk",
            status: "active",
            case_category: "illness",
            injury_type: "other",
            location: "other",
            osiics_code: "INFC",
            date_of_injury: "2026-12-12",
            description: "Приватний діагноз ГРВІ",
          },
        ],
      ],
      [
        "p-guboglo",
        [
          {
            id: "inj-gub",
            player_id: "p-guboglo",
            status: "active",
            case_category: "illness",
            injury_type: "other",
            location: "other",
            osiics_code: "INFC",
            date_of_injury: "2026-12-16",
          },
        ],
      ],
      [
        "p-dudko",
        [
          {
            id: "inj-dudko",
            player_id: "p-dudko",
            status: "active",
            injury_type: "ligament",
            location: "knee",
            date_of_injury: "2026-12-04",
          },
        ],
      ],
      [
        "p-closed",
        [
          {
            id: "inj-closed",
            player_id: "p-closed",
            status: "closed",
            injury_type: "muscular",
            location: "thigh",
            date_of_injury: "2026-11-20",
          },
        ],
      ],
    ]);

    const digest = buildCoachMorningDigest({
      teamName: "ДЮСШ-11 U13",
      dateStr: "2026-12-18",
      players: teamPlayers,
      wellnessMap,
      activeInjuriesMap,
    });

    // Усі 4 відкриті кейси в блоці Лазарет / Реабілітація (active йдуть перед rehabilitation)
    assert.equal(digest.medicalGroup.length, 4);
    assert.deepEqual(
      digest.medicalGroup.map((m) => m.name),
      ["Голованчук М.", "Губогло Т.", "Дудко В.", "Кузьмічов Д."]
    );
    assert.equal(digest.medicalGroup[0].status, "active");
    assert.equal(digest.medicalGroup[3].status, "rehabilitation");

    // Голованчук не дублюється в redGroup; у нотатці є деталі анкети без секретного коментаря
    assert.equal(digest.redGroup.length, 0);
    assert.match(digest.medicalGroup[0].note, /🤒 Захворювання · ГРВІ \/ Застуда \(6 дн\.\)/);
    assert.match(digest.medicalGroup[0].note, /анкета: нездужання \(t° 36\.6°C; кашель, слабкість\)/);
    assert.match(digest.medicalGroup[1].note, /🤒 Захворювання · ГРВІ \/ Застуда \(2 дн\.\)/);
    assert.match(digest.medicalGroup[2].note, /🩹 Зв'язки · Коліно \(14 дн\.\)/);
    assert.match(digest.medicalGroup[3].note, /🏃 Реабілітація \(RTP\): Зв'язки · Коліно \(7 дн\.\)/);

    // Губогло не заповнив анкету, але він у лазареті — НЕ потрапляє у pendingGroup
    assert.deepEqual(digest.pendingGroup, ["Бабілов А."]);

    // Дудко заповнив анкету без скарг, але він у лазареті — НЕ потрапляє у greenGroup
    assert.deepEqual(digest.greenGroup, ["Пила Є.", "Шевцов Т."]);

    // Єременко в жовтій зоні
    assert.equal(digest.yellowGroup.length, 1);
    assert.equal(digest.yellowGroup[0].name, "Єременко Р.");

    // Перевірка HTML-розмітки блоку та відсутності витоку приватних текстів
    assert.match(digest.htmlMessage, /🏥 <b>ЛАЗАРЕТ \/ РЕАБІЛІТАЦІЯ \(4\):<\/b>/);
    assert.match(digest.htmlMessage, /🔴 <b>Обмеження за анкетою:<\/b> немає 🎉/);
    assert.ok(!digest.htmlMessage.includes("Секретний коментар для лікаря"));
    assert.ok(!digest.htmlMessage.includes("Секретний клінічний опис реабілітації"));
    assert.ok(!digest.htmlMessage.includes("Приватний діагноз ГРВІ"));
  });

  it("source check: loadTeamMorningDigest завантажує активні травми/хвороби з injuries з фільтром по club_id", () => {
    const serverSrc = fs.readFileSync(
      path.join(process.cwd(), "src/lib/coach-telegram-server.ts"),
      "utf8"
    );
    assert.match(serverSrc, /\.from\("injuries"\)/);
    assert.match(serverSrc, /\.eq\("club_id", clubId\)/);
    assert.match(serverSrc, /\.in\("status", \["active", "rehabilitation"\]\)/);
    assert.match(serverSrc, /activeInjuriesMap/);
  });
});
