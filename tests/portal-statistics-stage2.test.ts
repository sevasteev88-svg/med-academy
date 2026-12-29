import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  buildPortalActivityStatistics,
  type NormalizedActivityRecord,
  type NormalizedRsvpAbsence,
} from "../src/lib/portal-activity-statistics.ts";

test("Portal Activity Stats: counts trainings, matches, minutes, attendance and average RPE", () => {
  const sessions: NormalizedActivityRecord[] = [
    {
      id: "1",
      date: "2026-10-10",
      sessionType: "training_team",
      attendanceStatus: "present",
      absenceReason: null,
      durationMinutes: 75,
      playerRpe: 5,
      effectiveRpe: 5,
    },
    {
      id: "2",
      date: "2026-10-12",
      sessionType: "match",
      attendanceStatus: "present",
      absenceReason: null,
      durationMinutes: 60,
      playerRpe: 8,
      effectiveRpe: 8,
    },
    {
      id: "3",
      date: "2026-10-14",
      sessionType: "training_team",
      attendanceStatus: "absent",
      absenceReason: "school",
      durationMinutes: 0,
      playerRpe: null,
      effectiveRpe: null,
    },
  ];

  const stats = buildPortalActivityStatistics({
    sessions,
    period: "7d",
    today: "2026-10-15",
  });

  assert.equal(stats.totalRecordedSessions, 3);
  assert.equal(stats.presentSessionsCount, 2);
  assert.equal(stats.absentSessionsCount, 1);
  assert.equal(stats.attendancePct, 67);
  assert.equal(stats.trainingsCount, 1);
  assert.equal(stats.matchesCount, 1);
  assert.equal(stats.trainingMinutes, 75);
  assert.equal(stats.matchMinutes, 60);
  assert.equal(stats.totalMinutes, 135);
  assert.equal(stats.avgSessionMinutes, 68);
  assert.equal(stats.ratedSessionsCount, 2);
  assert.equal(stats.avgPlayerRpe, 6.5);
  assert.equal(stats.absenceBreakdown[0].id, "school");
  assert.equal(stats.absenceBreakdown[0].count, 1);
});

test("Portal Activity Stats: filters out rest days and future dates, merges RSVP absences safely", () => {
  const sessions: NormalizedActivityRecord[] = [
    {
      id: "rest1",
      date: "2026-10-11",
      sessionType: "recovery",
      attendanceStatus: "absent",
      absenceReason: "rest_day",
      durationMinutes: 0,
      playerRpe: null,
      effectiveRpe: null,
    },
    {
      id: "mc_off",
      date: "2026-10-12",
      sessionType: "recovery",
      attendanceStatus: "absent",
      absenceReason: null,
      durationMinutes: 0,
      playerRpe: null,
      effectiveRpe: null,
      sessionSource: "microcycle_plan",
    },
    {
      id: "future1",
      date: "2026-10-20",
      sessionType: "training_team",
      attendanceStatus: "present",
      absenceReason: null,
      durationMinutes: 90,
      playerRpe: 6,
      effectiveRpe: 6,
    },
    {
      id: "actual1",
      date: "2026-10-14",
      sessionType: "training_team",
      attendanceStatus: "present",
      absenceReason: null,
      durationMinutes: 80,
      playerRpe: 5,
      effectiveRpe: 5,
    },
  ];

  const rsvps: NormalizedRsvpAbsence[] = [
    // На 2026-10-14 вже є фактичний запис у журналі — RSVP не має дублювати
    { date: "2026-10-14", status: "absent", absenceReason: "illness" },
    // На 2026-10-13 немає запису — RSVP пропуск додається
    { date: "2026-10-13", status: "absent", absenceReason: "illness" },
    // Майбутній RSVP ігнорується
    { date: "2026-10-19", status: "absent", absenceReason: "personal" },
  ];

  const stats = buildPortalActivityStatistics({
    sessions,
    rsvps,
    period: "7d",
    today: "2026-10-15",
  });

  assert.equal(stats.totalRecordedSessions, 2);
  assert.equal(stats.presentSessionsCount, 1);
  assert.equal(stats.absentSessionsCount, 1);
  assert.equal(stats.absenceBreakdown.length, 1);
  assert.equal(stats.absenceBreakdown[0].id, "illness");
});

test("Portal Activity Stats: classifies weekly load levels without raw ACWR", () => {
  const calm = buildPortalActivityStatistics({
    sessions: [
      {
        id: "c1",
        date: "2026-10-14",
        sessionType: "training_team",
        attendanceStatus: "present",
        absenceReason: null,
        durationMinutes: 60,
        playerRpe: 3,
        effectiveRpe: 3,
      },
    ],
    period: "7d",
    today: "2026-10-15",
  });
  assert.equal(calm.weeklyLoad.level, "calm");
  assert.equal(calm.weeklyLoad.label, "Спокійний тиждень");
  assert.ok(calm.weeklyLoad.reactionSummary?.includes("легке"));

  const optimal = buildPortalActivityStatistics({
    sessions: [10, 11, 13, 14].map((d, i) => ({
      id: `o${i}`,
      date: `2026-10-${d}`,
      sessionType: "training_team",
      attendanceStatus: "present",
      absenceReason: null,
      durationMinutes: 75,
      playerRpe: 5,
      effectiveRpe: 5,
    })),
    period: "7d",
    today: "2026-10-15",
  });
  assert.equal(optimal.weeklyLoad.level, "optimal");
  assert.equal(optimal.weeklyLoad.label, "Оптимальний тиждень");

  const intensive = buildPortalActivityStatistics({
    sessions: [10, 11, 12, 13, 14].map((d, i) => ({
      id: `h${i}`,
      date: `2026-10-${d}`,
      sessionType: i === 4 ? "match" : "training_team",
      attendanceStatus: "present",
      absenceReason: null,
      durationMinutes: 80,
      playerRpe: 8,
      effectiveRpe: 8,
    })),
    period: "7d",
    today: "2026-10-15",
  });
  assert.equal(intensive.weeklyLoad.level, "intensive");
  assert.equal(intensive.weeklyLoad.label, "Інтенсивний тиждень");
  assert.ok(intensive.weeklyLoad.reactionSummary?.includes("висока інтенсивність"));
});

test("Portal Activity Stats: returns null metrics when empty (no fake defaults)", () => {
  const empty = buildPortalActivityStatistics({
    sessions: [],
    period: "30d",
    today: "2026-10-15",
  });

  assert.equal(empty.totalRecordedSessions, 0);
  assert.equal(empty.attendancePct, null);
  assert.equal(empty.avgSessionMinutes, null);
  assert.equal(empty.avgPlayerRpe, null);
  assert.equal(empty.weeklyLoad.level, "no_data");
  assert.equal(empty.weeklyLoad.label, "Немає даних");
});

test("Portal Activity Stats: UI hides ACWR/Z-score and wires ActivityStatisticsSection", () => {
  const section = fs.readFileSync(
    path.join(process.cwd(), "src/components/shared/ActivityStatisticsSection.tsx"),
    "utf8"
  );
  assert.ok(!section.includes("ACWR"));
  assert.ok(!section.includes("Z-score"));
  assert.ok(section.includes("Немає даних"));

  const panel = fs.readFileSync(
    path.join(process.cwd(), "src/components/shared/WellnessStatisticsPanel.tsx"),
    "utf8"
  );
  assert.ok(panel.includes("ActivityStatisticsSection"));
  assert.ok(panel.includes("initialActivityStats"));

  const parentClient = fs.readFileSync(
    path.join(process.cwd(), "src/components/parent/ParentPortalClient.tsx"),
    "utf8"
  );
  assert.ok(parentClient.includes("initialActivityStats={data.activityStats}"));

  const rehabClient = fs.readFileSync(
    path.join(process.cwd(), "src/components/portal/RehabPortalClient.tsx"),
    "utf8"
  );
  assert.ok(
    rehabClient.includes(
      "initialActivityStats={authenticatedPlayer.activityStats"
    )
  );
});
