import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  TEEN_PRIVACY_MIN_AGE,
  getSleepNormForAge,
  resolvePortalStatsDateRange,
} from "../src/lib/portal-statistics-constants.ts";
import {
  buildPortalWellnessStatistics,
  type NormalizedWellnessRecord,
} from "../src/lib/portal-statistics.ts";

test("Portal Statistics: age-specific sleep norms match AASM/AAP ranges", () => {
  assert.equal(TEEN_PRIVACY_MIN_AGE, 14);
  assert.deepEqual(getSleepNormForAge(10), {
    minHours: 9,
    maxHours: 12,
    label: "9–12 год",
  });
  assert.deepEqual(getSleepNormForAge(14), {
    minHours: 8,
    maxHours: 10,
    label: "8–10 год",
  });
  assert.deepEqual(getSleepNormForAge(18), {
    minHours: 7,
    maxHours: 9,
    label: "7–9 год",
  });
});

test("Portal Statistics: resolves 7d, 30d and season date ranges accurately", () => {
  const r7 = resolvePortalStatsDateRange("7d", "2026-10-15");
  assert.equal(r7.dateFrom, "2026-10-09");
  assert.equal(r7.dateTo, "2026-10-15");
  assert.equal(r7.totalDays, 7);

  const r30 = resolvePortalStatsDateRange("30d", "2026-10-15");
  assert.equal(r30.dateFrom, "2026-09-16");
  assert.equal(r30.dateTo, "2026-10-15");
  assert.equal(r30.totalDays, 30);

  const rSeason = resolvePortalStatsDateRange("season", "2026-10-15");
  assert.equal(rSeason.dateFrom, "2026-07-01");
  assert.equal(rSeason.dateTo, "2026-10-15");
});

test("Portal Statistics: enforces 14+ privacy in parent cabinet (hides stress & excludes from avgScore)", () => {
  const entries: NormalizedWellnessRecord[] = [
    {
      date: "2026-10-14",
      sleepQuality: 4,
      sleepHours: 8.5,
      fatigue: 4,
      soreness: 4,
      stress: 1, // низький спокій (високий стрес) не має потрапляти до батьків 14+
      readinessStatus: "warning",
      pain: false,
      painLocations: [],
      illness: false,
      source: "player",
    },
  ];

  const parentTeenStats = buildPortalWellnessStatistics({
    entries,
    period: "7d",
    today: "2026-10-15",
    playerAge: 15,
    audience: "parent",
  });

  assert.equal(parentTeenStats.isPrivacyProtected, true);
  assert.equal(parentTeenStats.averages.stress, null);
  assert.equal(parentTeenStats.points[0].stress, null);
  // avgScore = (4 + 4 + 4) / 3 = 4.0 (без stress = 1)
  assert.equal(parentTeenStats.points[0].avgScore, 4);

  const parentChildStats = buildPortalWellnessStatistics({
    entries,
    period: "7d",
    today: "2026-10-15",
    playerAge: 11,
    audience: "parent",
  });

  assert.equal(parentChildStats.isPrivacyProtected, false);
  assert.equal(parentChildStats.averages.stress, 1);
  assert.equal(parentChildStats.points[0].stress, 1);

  const playerTeenStats = buildPortalWellnessStatistics({
    entries,
    period: "7d",
    today: "2026-10-15",
    playerAge: 16,
    audience: "player",
  });

  assert.equal(playerTeenStats.isPrivacyProtected, false);
  assert.equal(playerTeenStats.averages.stress, 1);
  assert.equal(playerTeenStats.points[0].stress, 1);
  // avgScore = (4 + 4 + 4 + 1) / 4 = 3.25 -> 3.3
  assert.equal(playerTeenStats.points[0].avgScore, 3.3);
});

test("Portal Statistics: returns null averages when data or sleepHours are missing (no fake defaults)", () => {
  const emptyStats = buildPortalWellnessStatistics({
    entries: [],
    period: "7d",
    today: "2026-10-15",
    playerAge: 14,
    audience: "parent",
  });

  assert.equal(emptyStats.filledDays, 0);
  assert.equal(emptyStats.compliancePct, 0);
  assert.equal(emptyStats.averages.sleepHours, null);
  assert.equal(emptyStats.averages.sleepQuality, null);
  assert.equal(emptyStats.averages.avgScore, null);
  assert.equal(emptyStats.sleepTrackedDaysCount, 0);

  const noSleepHoursStats = buildPortalWellnessStatistics({
    entries: [
      {
        date: "2026-10-15",
        sleepQuality: 4,
        sleepHours: null,
        fatigue: 5,
        soreness: 4,
        stress: 4,
        readinessStatus: "optimal",
        pain: false,
        painLocations: [],
        illness: false,
        source: "player",
      },
    ],
    period: "7d",
    today: "2026-10-15",
    playerAge: 14,
    audience: "player",
  });

  assert.equal(noSleepHoursStats.averages.sleepHours, null);
  assert.equal(noSleepHoursStats.sleepTrackedDaysCount, 0);
  assert.equal(noSleepHoursStats.averages.sleepQuality, 4);
});

test("Portal Statistics: aggregates pain locations, illness days, streak and sleep correlation", () => {
  const entries: NormalizedWellnessRecord[] = [];
  // 10-денна серія до 2026-10-15 включно
  for (let i = 0; i < 10; i++) {
    const day = String(6 + i).padStart(2, "0");
    const isGoodSleep = i % 2 === 0;
    entries.push({
      date: `2026-10-${day}`,
      sleepQuality: isGoodSleep ? 5 : 3,
      sleepHours: isGoodSleep ? 8.5 : 6.5,
      fatigue: isGoodSleep ? 5 : 3,
      soreness: 4,
      stress: 4,
      readinessStatus: isGoodSleep ? "optimal" : "warning",
      pain: i === 8 || i === 9,
      painLocations: i === 8 ? ["knee_left"] : i === 9 ? ["knee_left", "calf_shin"] : [],
      illness: i === 7,
      source: "player",
    });
  }

  const stats = buildPortalWellnessStatistics({
    entries,
    period: "7d",
    today: "2026-10-15",
    playerAge: 15,
    audience: "player",
  });

  // Streak рахується по всіх переданих днях (> 7)
  assert.equal(stats.streakDays, 10);
  assert.equal(stats.filledDays, 7);
  assert.equal(stats.painDaysCount, 2);
  assert.equal(stats.illnessDaysCount, 1);
  assert.equal(stats.topPainLocations[0].id, "knee_left");
  assert.equal(stats.topPainLocations[0].label, "Коліно ліве");
  assert.equal(stats.topPainLocations[0].count, 2);
  assert.equal(stats.sleepCorrelation.sufficientData, true);
  assert.ok(
    stats.sleepCorrelation.delta !== null && stats.sleepCorrelation.delta > 0
  );
});

test("Portal Statistics: UI integrates 5th parent tab and player statistics panel without forbidden patterns", () => {
  const parentClient = fs.readFileSync(
    path.join(process.cwd(), "src/components/parent/ParentPortalClient.tsx"),
    "utf8"
  );
  assert.ok(parentClient.includes('"stats"'));
  assert.ok(parentClient.includes("WellnessStatisticsPanel"));
  assert.ok(parentClient.includes("getParentPortalStatisticsAction"));
  assert.ok(!parentClient.includes("data.player.age < 14"));

  const rehabClient = fs.readFileSync(
    path.join(process.cwd(), "src/components/portal/RehabPortalClient.tsx"),
    "utf8"
  );
  assert.ok(rehabClient.includes("WellnessStatisticsPanel"));
  assert.ok(rehabClient.includes("getPlayerPortalStatisticsAction"));
  assert.ok(rehabClient.includes("Моя статистика"));
});
