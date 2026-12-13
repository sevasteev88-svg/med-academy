import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  COACH_MASKED_RSVP_MEDICAL_NOTE,
  RSVP_ABSENCE_REASONS,
  buildDoctorAbsenceTelegramHtml,
  getRsvpAbsenceReasonMeta,
  mapRsvpToCoachView,
  selectNextTrainingTarget,
  shouldApplyRsvpToTrainingRow,
  shouldNotifyDoctorOnRsvp,
} from "../src/types/training-rsvp.ts";
import { ABSENCE_REASONS } from "../src/types/workload.ts";

test("Training RSVP: absence reasons cover medical and non-medical cases and map to coach workload reasons", () => {
  const ids = RSVP_ABSENCE_REASONS.map((r) => r.id);
  assert.deepEqual(ids, ["illness", "injury", "school", "personal", "other"]);

  const workloadIds = new Set(ABSENCE_REASONS.map((r) => r.id));
  for (const reason of RSVP_ABSENCE_REASONS) {
    assert.ok(reason.label.length > 0);
    assert.ok(reason.icon.length > 0);
    assert.ok(workloadIds.has(reason.coachWorkloadReasonId));
  }

  assert.equal(getRsvpAbsenceReasonMeta("illness")?.isMedical, true);
  assert.equal(getRsvpAbsenceReasonMeta("injury")?.isMedical, true);
  assert.equal(getRsvpAbsenceReasonMeta("school")?.isMedical, false);
  assert.equal(getRsvpAbsenceReasonMeta("personal")?.isMedical, false);
  assert.equal(getRsvpAbsenceReasonMeta("other")?.coachWorkloadReasonId, "unspecified");
});

test("Training RSVP: doctor Telegram alert is sent only on absent, never on attending", () => {
  assert.equal(shouldNotifyDoctorOnRsvp("attending"), false);
  assert.equal(shouldNotifyDoctorOnRsvp("absent"), true);
});

test("Training RSVP: coach sees absence reason category but medical symptom notes are masked", () => {
  const medicalView = mapRsvpToCoachView({
    playerId: "p1",
    teamId: "t1",
    date: "2026-12-14",
    status: "absent",
    absenceReason: "illness",
    note: "Температура 38.4, біль у горлі",
    submittedBy: "parent",
    updatedAt: "2026-12-13T18:00:00Z",
  });

  assert.equal(medicalView.status, "absent");
  assert.equal(medicalView.absenceReasonLabel, "Хвороба / застуда");
  assert.equal(medicalView.workloadReasonId, "illness");
  assert.equal(medicalView.isNoteMasked, true);
  assert.equal(medicalView.displayNote, COACH_MASKED_RSVP_MEDICAL_NOTE);
  assert.ok(!medicalView.displayNote?.includes("38.4"));

  const schoolView = mapRsvpToCoachView({
    playerId: "p2",
    teamId: "t1",
    date: "2026-12-14",
    status: "absent",
    absenceReason: "school",
    note: "Контрольна з математики до 17:30",
    submittedBy: "player",
    updatedAt: "2026-12-13T18:00:00Z",
  });

  assert.equal(schoolView.absenceReasonLabel, "Навчання / школа / іспити");
  assert.equal(schoolView.workloadReasonId, "school");
  assert.equal(schoolView.isNoteMasked, false);
  assert.equal(schoolView.displayNote, "Контрольна з математики до 17:30");
});

test("Training RSVP: selectNextTrainingTarget picks earliest non-day-off planned session or falls back to today", () => {
  const { target, upcomingSessions } = selectNextTrainingTarget({
    today: "2026-12-14",
    teamId: "team-u13",
    microcyclePlans: {
      "team-u13_2026-12-14": {
        teamId: "team-u13",
        days: [
          { date: "2026-12-14", isDayOff: true, sessionType: "recovery", minutes: 0 },
          {
            date: "2026-12-15",
            isDayOff: false,
            sessionType: "training_team",
            matchdayLabel: "MD-4",
            minutes: 75,
          },
          {
            date: "2026-12-19",
            isDayOff: false,
            sessionType: "match",
            matchdayLabel: "MD",
            minutes: 90,
          },
        ],
      },
    },
    workloadSessions: [
      { id: "ws1", date: "2026-12-14", session_type: "recovery", duration_minutes: 0 },
      { id: "ws2", date: "2026-12-16", session_type: "gym_strength", duration_minutes: 60 },
    ],
  });

  assert.equal(target.isPlanned, true);
  assert.equal(target.date, "2026-12-15");
  assert.equal(target.matchdayLabel, "MD-4");
  assert.deepEqual(
    upcomingSessions.map((s) => s.date),
    ["2026-12-15", "2026-12-16", "2026-12-19"]
  );

  const fallback = selectNextTrainingTarget({
    today: "2026-12-14",
    teamId: "team-u13",
    microcyclePlans: {},
    workloadSessions: [],
  });
  assert.equal(fallback.target.isPlanned, false);
  assert.equal(fallback.target.date, "2026-12-14");
});

test("Training RSVP: shouldApplyRsvpToTrainingRow respects manual coach edits after RSVP", () => {
  assert.equal(
    shouldApplyRsvpToTrainingRow({ hasExistingCoachSession: false }),
    true
  );
  assert.equal(
    shouldApplyRsvpToTrainingRow({
      hasExistingCoachSession: true,
      existingSessionSource: "microcycle_plan",
      existingSessionCreatedAt: "2026-12-13T10:00:00Z",
      rsvpUpdatedAt: "2026-12-13T09:00:00Z",
    }),
    true
  );
  assert.equal(
    shouldApplyRsvpToTrainingRow({
      hasExistingCoachSession: true,
      existingSessionSource: "manual",
      existingSessionCreatedAt: "2026-12-13T10:00:00Z",
      rsvpUpdatedAt: "2026-12-13T11:00:00Z",
    }),
    true
  );
  assert.equal(
    shouldApplyRsvpToTrainingRow({
      hasExistingCoachSession: true,
      existingSessionSource: "manual",
      existingSessionCreatedAt: "2026-12-13T12:00:00Z",
      rsvpUpdatedAt: "2026-12-13T11:00:00Z",
    }),
    false
  );
});

test("Training RSVP: buildDoctorAbsenceTelegramHtml escapes HTML and renders medical + non-medical reasons", () => {
  const html = buildDoctorAbsenceTelegramHtml({
    playerName: "Друзенко <Глєб>",
    teamName: "ДЮСШ-11 U13",
    date: "2026-12-14",
    absenceReason: "school",
    note: "Олімпіада & іспит",
    submittedBy: "parent",
    escapeHtml: (s) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"),
  });

  assert.ok(html.includes("Відсутність на тренуванні"));
  assert.ok(html.includes("Друзенко &lt;Глєб&gt;"));
  assert.ok(html.includes("Навчання / школа / іспити"));
  assert.ok(html.includes("Олімпіада &amp; іспит"));
  assert.ok(!html.includes("Запитання лікарю"));
});

test("Training RSVP: migration enforces RLS for doctor/admin and portals wire TrainingRsvpCard", () => {
  const migration = fs.readFileSync(
    path.join(process.cwd(), "supabase/migrations/20261213120000_training_rsvps.sql"),
    "utf8"
  );
  assert.ok(migration.includes("CREATE TABLE IF NOT EXISTS public.training_rsvps"));
  assert.ok(migration.includes("UNIQUE (player_id, date)"));
  assert.ok(migration.includes("ENABLE ROW LEVEL SECURITY"));
  assert.ok(migration.includes("ARRAY['doctor', 'admin']"));

  const parentActions = fs.readFileSync(
    path.join(process.cwd(), "src/actions/parent-portal-actions.ts"),
    "utf8"
  );
  assert.ok(parentActions.includes("upsertTrainingRsvp"));
  assert.ok(!parentActions.includes("[ВІДМІТКА: БУДЕ] Дитина буде"));

  const rehabClient = fs.readFileSync(
    path.join(process.cwd(), "src/components/portal/RehabPortalClient.tsx"),
    "utf8"
  );
  assert.ok(rehabClient.includes("TrainingRsvpCard"));
  assert.ok(rehabClient.includes("submitPlayerTrainingRsvpAction"));

  const parentClient = fs.readFileSync(
    path.join(process.cwd(), "src/components/parent/ParentPortalClient.tsx"),
    "utf8"
  );
  assert.ok(parentClient.includes("TrainingRsvpCard"));
});
