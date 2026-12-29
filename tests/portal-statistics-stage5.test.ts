import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  buildParentWeeklyDigest,
  buildPlayerHabitBadges,
  buildPortalWearableStatistics,
} from "../src/lib/portal-insights-statistics.ts";
import { buildPortalWellnessStatistics } from "../src/lib/portal-statistics.ts";
import { buildPortalActivityStatistics } from "../src/lib/portal-activity-statistics.ts";
import { buildPortalHealthStatistics } from "../src/lib/portal-health-statistics.ts";

test("Portal Insights: builds habit badges strictly for regularity and honesty", () => {
  const badges = buildPlayerHabitBadges({
    streakDays: 14,
    ratedSessions30d: 6,
    sleepNormDays30d: 4,
    sleepNormMinHours: 8,
    lfkCompletedDays: 5,
    hasRecoveryContext: true,
  });

  assert.equal(badges.length, 6);
  const s7 = badges.find((b) => b.id === "checkin_streak_7");
  const s14 = badges.find((b) => b.id === "checkin_streak_14");
  const s30 = badges.find((b) => b.id === "checkin_streak_30");
  const rpe = badges.find((b) => b.id === "rpe_rater_5");
  const sleep = badges.find((b) => b.id === "sleep_norm_5");
  const lfk = badges.find((b) => b.id === "lfk_dedicated_5");

  assert.equal(s7?.achieved, true);
  assert.equal(s14?.achieved, true);
  assert.equal(s30?.achieved, false);
  assert.equal(rpe?.achieved, true);
  assert.equal(sleep?.achieved, false);
  assert.equal(lfk?.achieved, true);

  const noRehabBadges = buildPlayerHabitBadges({
    streakDays: 2,
    ratedSessions30d: 0,
    sleepNormDays30d: 0,
    sleepNormMinHours: 8,
    lfkCompletedDays: 0,
    hasRecoveryContext: false,
  });
  assert.equal(noRehabBadges.length, 5);
});

test("Portal Insights: builds wearable statistics and returns null when empty", () => {
  const empty = buildPortalWearableStatistics({
    entries: [],
    today: "2026-10-15",
  });
  assert.equal(empty.entriesCount, 0);
  assert.equal(empty.averages.restingHrBpm, null);
  assert.equal(empty.averages.deviceScore, null);
  assert.equal(empty.averages.sleepHours, null);

  const stats = buildPortalWearableStatistics({
    entries: [
      {
        date: "2026-10-13",
        deviceType: "garmin",
        restingHrBpm: 56,
        hrvMs: 72,
        sleepHours: 8.2,
        deviceScore: 84,
        deviceScoreName: "Body Battery",
      },
      {
        date: "2026-10-15",
        deviceType: "garmin",
        restingHrBpm: 54,
        hrvMs: 78,
        sleepHours: 8.6,
        deviceScore: 90,
        deviceScoreName: "Body Battery",
      },
    ],
    today: "2026-10-15",
  });

  assert.equal(stats.entriesCount, 2);
  assert.equal(stats.deviceLabel, "Garmin");
  assert.equal(stats.averages.restingHrBpm, 55);
  assert.equal(stats.averages.deviceScore, 87);
  assert.equal(stats.averages.sleepHours, 8.4);
});

test("Portal Insights: builds parent weekly digest without ACWR, Z-score, or stress details", () => {
  const today = "2026-10-15";
  const wellnessStats = buildPortalWellnessStatistics({
    entries: [
      {
        date: "2026-10-12",
        sleepQuality: 4,
        sleepHours: 7.0,
        fatigue: 4,
        soreness: 4,
        stress: 1,
        readinessStatus: "optimal",
        pain: false,
        painLocations: [],
        illness: false,
        source: "player",
      },
      {
        date: "2026-10-14",
        sleepQuality: 4,
        sleepHours: 7.2,
        fatigue: 4,
        soreness: 4,
        stress: 2,
        readinessStatus: "optimal",
        pain: false,
        painLocations: [],
        illness: false,
        source: "player",
      },
    ],
    period: "30d",
    today,
    playerAge: 15,
    audience: "parent",
  });

  const activityStats = buildPortalActivityStatistics({
    sessions: [
      {
        id: "s1",
        date: "2026-10-13",
        sessionType: "training_team",
        attendanceStatus: "present",
        absenceReason: null,
        durationMinutes: 80,
        playerRpe: 5,
        effectiveRpe: 5,
      },
    ],
    period: "30d",
    today,
  });

  const healthStats = buildPortalHealthStatistics({
    injuries: [],
    screeningValidUntil: "2026-10-25",
    today,
  });

  const digest = buildParentWeeklyDigest({
    wellnessStats,
    activityStats,
    healthStats,
    today,
  });

  assert.equal(digest.hasData, true);
  assert.ok(digest.bullets.length >= 3);
  assert.ok(!digest.telegramReadyText.includes("ACWR"));
  assert.ok(!digest.telegramReadyText.includes("Z-score"));
  assert.ok(!digest.telegramReadyText.includes("стрес"));
  assert.ok(digest.telegramReadyText.includes("медогляд"));

  const emptyDigest = buildParentWeeklyDigest({
    wellnessStats: buildPortalWellnessStatistics({
      entries: [],
      period: "7d",
      today,
      playerAge: 15,
      audience: "parent",
    }),
    activityStats: buildPortalActivityStatistics({
      sessions: [],
      period: "7d",
      today,
    }),
    healthStats,
    today,
  });
  assert.equal(emptyDigest.hasData, false);
});

test("Portal Insights: UI wires ParentWeeklyDigestCard and PlayerHabitsAndWearablesSection", () => {
  const panel = fs.readFileSync(
    path.join(process.cwd(), "src/components/shared/WellnessStatisticsPanel.tsx"),
    "utf8"
  );
  assert.ok(panel.includes("ParentWeeklyDigestCard"));
  assert.ok(panel.includes("PlayerHabitsAndWearablesSection"));

  const parentClient = fs.readFileSync(
    path.join(process.cwd(), "src/components/parent/ParentPortalClient.tsx"),
    "utf8"
  );
  assert.ok(parentClient.includes("weeklyDigest={data.weeklyDigest}"));

  const rehabClient = fs.readFileSync(
    path.join(process.cwd(), "src/components/portal/RehabPortalClient.tsx"),
    "utf8"
  );
  assert.ok(rehabClient.includes("habitBadges={authenticatedPlayer.habitBadges"));
  assert.ok(rehabClient.includes("wearableStats={authenticatedPlayer.wearableStats"));
});
