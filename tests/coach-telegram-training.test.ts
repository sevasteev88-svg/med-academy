import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  buildTeamExposureRow,
  buildTelegramTrainingNotesSummary,
  buildWorkloadSessionRecord,
  extractExistingPlayerFeedback,
  normalizeWorkloadSessionRow,
  parseWorkloadSessionNotes,
} from "../src/lib/workload-session-utils.ts";

describe("Telegram-бот та Mini App: збереження тренувань у реальну схему Supabase", () => {
  it("buildWorkloadSessionRecord формує fullRow тільки з реальних колонок БД і зберігає метадані в notes", () => {
    const nowIso = "2026-12-21T19:00:00.000Z";
    const { sessionPayload, fullRow, baseRow } = buildWorkloadSessionRecord({
      id: "tg_rpe_test_1",
      clubId: "club-1",
      teamId: "team-u13",
      teamSessionId: "tg_sess_123",
      playerId: "player-1",
      date: "2026-12-21",
      sessionType: "training_team",
      durationMinutes: 90,
      rpeScore: 5,
      isPresent: true,
      fifa11Status: "none",
      sessionSource: "telegram_bot",
      notes: "Покриття: Штучне поле | Без травм",
      playerRpe: 7,
      playerFeedback: {
        sorenessLocations: ["hamstrings"],
        hasContusion: false,
        notes: "Трохи тягнуло задню поверхню",
        submittedAt: nowIso,
      },
      nowIso,
    });

    const expectedFullColumns = [
      "id",
      "club_id",
      "team_id",
      "team_session_id",
      "player_id",
      "date",
      "session_type",
      "duration_minutes",
      "rpe_score",
      "fifa11_status",
      "workload_au",
      "notes",
    ].sort();

    assert.deepEqual(Object.keys(fullRow).sort(), expectedFullColumns);
    assert.equal("coach_rpe" in fullRow, false);
    assert.equal("player_rpe" in fullRow, false);
    assert.equal("attendance_status" in fullRow, false);
    assert.equal("absence_reason" in fullRow, false);
    assert.equal("session_source" in fullRow, false);

    assert.equal(fullRow.workload_au, 450);
    assert.equal(fullRow.rpe_score, 5);
    assert.equal(baseRow.workload_au, 450);
    assert.ok(fullRow.notes.startsWith("[COACH_SESSION] "));

    const parsed = parseWorkloadSessionNotes(fullRow.notes);
    assert.ok(parsed);
    assert.equal(parsed.coach_rpe, 5);
    assert.equal(parsed.player_rpe, 7);
    assert.equal(parsed.attendance_status, "present");
    assert.equal(parsed.session_source, "telegram_bot");
    assert.deepEqual(parsed.player_feedback?.sorenessLocations, ["hamstrings"]);
    assert.equal(sessionPayload.team_session_id, "tg_sess_123");
  });

  it("buildWorkloadSessionRecord затискає rpe_score >= 1 для відсутніх/відновлювальних записів", () => {
    const { sessionPayload, fullRow } = buildWorkloadSessionRecord({
      id: "rpe_absent_1",
      clubId: "club-1",
      teamId: "team-u13",
      teamSessionId: "team_sess_1",
      playerId: "player-2",
      date: "2026-12-21",
      sessionType: "recovery",
      durationMinutes: 90,
      rpeScore: 5,
      isPresent: false,
      absenceReason: "illness",
      sessionSource: "manual",
      nowIso: "2026-12-21T10:00:00.000Z",
    });

    assert.equal(fullRow.duration_minutes, 0);
    assert.equal(fullRow.workload_au, 0);
    assert.equal(fullRow.rpe_score, 1); // CHECK (rpe_score BETWEEN 1 AND 10)
    assert.equal(sessionPayload.coach_rpe, 0);
    assert.equal(sessionPayload.attendance_status, "absent");
    assert.equal(sessionPayload.absence_reason, "illness");
  });

  it("buildTeamExposureRow формує точні колонки таблиці exposures без застарілих полів", () => {
    const trainingRow = buildTeamExposureRow({
      clubId: "club-1",
      teamId: "team-u13",
      date: "2026-12-21",
      sessionType: "training_team",
      minutes: 90,
      playersCount: 22,
      notes: "Штучне поле",
    });

    assert.deepEqual(
      Object.keys(trainingRow).sort(),
      ["club_id", "date", "minutes", "notes", "players_count", "team_id", "type"]
    );
    assert.equal(trainingRow.type, "training");
    assert.equal("exposure_type" in trainingRow, false);
    assert.equal("workload_session_id" in trainingRow, false);

    const matchRow = buildTeamExposureRow({
      clubId: "club-1",
      teamId: "team-u13",
      date: "2026-12-20",
      sessionType: "match",
      minutes: 60,
      playersCount: 18,
    });
    assert.equal(matchRow.type, "match");
    assert.equal(matchRow.notes, null);
  });

  it("extractExistingPlayerFeedback та normalizeWorkloadSessionRow коректно витягують дані з [COACH_SESSION]", () => {
    const row = {
      id: "rpe_1",
      player_id: "p1",
      date: "2026-12-20",
      session_type: "match",
      duration_minutes: 60,
      rpe_score: 7,
      workload_au: 420,
      notes: `[COACH_SESSION] ${JSON.stringify({
        coach_rpe: 7,
        player_rpe: 2,
        attendance_status: "present",
        team_session_id: "team_sess_abc",
        session_source: "telegram_miniapp",
        fifa11_status: "partial",
        notes: "Фінальний тур",
        player_feedback: {
          sorenessLocations: ["calves"],
          hasContusion: true,
          notes: "Удар по гомілці",
        },
      })}`,
    };

    const extracted = extractExistingPlayerFeedback(row);
    assert.equal(extracted.playerRpe, 2);
    assert.equal(extracted.playerFeedback?.hasContusion, true);
    assert.deepEqual(extracted.playerFeedback?.sorenessLocations, ["calves"]);

    const normalized = normalizeWorkloadSessionRow(row);
    assert.equal(normalized.coach_rpe, 7);
    assert.equal(normalized.player_rpe, 2);
    assert.equal(normalized.attendance_status, "present");
    assert.equal(normalized.team_session_id, "team_sess_abc");
    assert.equal(normalized.session_source, "telegram_miniapp");
    assert.equal(normalized.fifa11_status, "partial");
    assert.equal(normalized.cleanNotes, "Фінальний тур");
  });

  it("buildTelegramTrainingNotesSummary формує рядок покриття, інциденту та коментаря", () => {
    const noInj = buildTelegramTrainingNotesSummary({
      surface: "Штучне поле",
      incident: "none",
      notes: "Робота над пресингом",
    });
    assert.equal(
      noInj,
      "Покриття: Штучне поле | Без травм | Коментар тренера: Робота над пресингом"
    );

    const withInj = buildTelegramTrainingNotesSummary({
      incident: "injury",
    });
    assert.equal(withInj, "⚠️ Зафіксовано травму на тренуванні");
  });

  it("регресійні перевірки коду збереження, аудиту, нагадувань та /workload", () => {
    const serverCode = fs.readFileSync(
      path.join(process.cwd(), "src/lib/coach-telegram-server.ts"),
      "utf8"
    );
    assert.equal(serverCode.includes("exposure_type"), false);
    assert.equal(serverCode.includes("workload_session_id"), false);
    assert.match(serverCode, /from\("audit_log"\)\.insert/);
    assert.match(serverCode, /action:\s*"create_team_training"/);
    assert.match(serverCode, /sendPostSessionRemindersInternal/);
    assert.match(serverCode, /if\s*\(baseErr\)\s*\{\s*throw new Error/);

    const botCode = fs.readFileSync(
      path.join(process.cwd(), "src/lib/coach-telegram-bot.ts"),
      "utf8"
    );
    assert.equal(botCode.includes('from("audit_logs")'), false);
    assert.match(botCode, /from\("audit_log"\)/);
    assert.match(botCode, /"telegram_bot"/);

    const routeCode = fs.readFileSync(
      path.join(process.cwd(), "src/app/api/tg-coach/route.ts"),
      "utf8"
    );
    assert.equal(routeCode.includes('from("audit_logs")'), false);
    assert.match(routeCode, /from\("audit_log"\)/);
    assert.match(routeCode, /"telegram_miniapp"/);

    const trainingActionsCode = fs.readFileSync(
      path.join(process.cwd(), "src/actions/training-session-actions.ts"),
      "utf8"
    );
    assert.match(trainingActionsCode, /extractExistingPlayerFeedback/);
    assert.match(trainingActionsCode, /buildWorkloadSessionRecord/);
    assert.match(trainingActionsCode, /allowPublic:\s*true/);
    assert.equal(trainingActionsCode.includes("exposure_type:"), false);

    const remindersCode = fs.readFileSync(
      path.join(process.cwd(), "src/lib/telegram-reminders-server.ts"),
      "utf8"
    );
    assert.equal(remindersCode.includes('.select("player_id, player_rpe")'), false);
    assert.match(remindersCode, /extractExistingPlayerFeedback/);

    const workloadPageCode = fs.readFileSync(
      path.join(process.cwd(), "src/app/workload/page.tsx"),
      "utf8"
    );
    assert.match(workloadPageCode, /normalizeWorkloadSessionRow/);
  });
});
