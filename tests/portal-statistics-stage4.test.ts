import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  buildPortalHealthStatistics,
  type NormalizedInjuryCase,
  type NormalizedRehabCheckinRecord,
} from "../src/lib/portal-health-statistics.ts";

test("Portal Health Stats: computes season availability with overlapping case deduplication", () => {
  const injuries: NormalizedInjuryCase[] = [
    {
      id: "inj1",
      dateOfInjury: "2026-09-01",
      actualReturnDate: "2026-09-10", // 10 днів
      expectedReturnDate: null,
      status: "closed",
      caseCategory: "injury",
      injuryType: "muscular",
      location: "thigh",
      daysMissed: 10,
      timeLossDays: 10,
      currentRtpPhase: 5,
    },
    {
      id: "ill1",
      dateOfInjury: "2026-09-05",
      actualReturnDate: "2026-09-12", // перетинається з 05..10, додає лише 11..12 (+2 дн)
      expectedReturnDate: null,
      status: "closed",
      caseCategory: "illness",
      injuryType: "other",
      location: "other",
      daysMissed: 8,
      timeLossDays: 8,
      currentRtpPhase: null,
    },
  ];

  const stats = buildPortalHealthStatistics({
    injuries,
    screeningValidUntil: "2026-10-30",
    today: "2026-10-15",
  });

  // Унікальних днів відсутності: 01..12 вересня = 12 днів
  assert.equal(stats.unavailableDaysInSeason, 12);
  assert.ok(stats.availabilityPct >= 0 && stats.availabilityPct <= 100);
  assert.equal(stats.injuriesCountInSeason, 1);
  assert.equal(stats.illnessesCountInSeason, 1);
  assert.equal(stats.seasonTimeline.length, 2);
  assert.equal(stats.seasonTimeline[0].label, "Хвороба / нездужання");
  assert.equal(stats.seasonTimeline[1].label, "Травма: Стегно");
  assert.equal(stats.screening.status, "expiring_soon");
  assert.equal(stats.screening.daysLeft, 15);
});

test("Portal Health Stats: screening countdown covers valid, expired and missing states", () => {
  const valid = buildPortalHealthStatistics({
    injuries: [],
    screeningValidUntil: "2027-02-01",
    today: "2026-10-15",
  });
  assert.equal(valid.screening.status, "valid");
  assert.ok((valid.screening.daysLeft ?? 0) > 30);

  const expired = buildPortalHealthStatistics({
    injuries: [],
    screeningValidUntil: "2026-10-10",
    today: "2026-10-15",
  });
  assert.equal(expired.screening.status, "expired");
  assert.equal(expired.screening.daysLeft, -5);

  const missing = buildPortalHealthStatistics({
    injuries: [],
    screeningValidUntil: null,
    today: "2026-10-15",
  });
  assert.equal(missing.screening.status, "missing");
  assert.equal(missing.screening.validUntil, null);
  assert.equal(missing.availabilityPct, 100);
  assert.equal(missing.recoveryJourney, null);
});

test("Portal Health Stats: builds active recovery journey with Phase 1 guardrail, VAS trend and LFK adherence", () => {
  const injuries: NormalizedInjuryCase[] = [
    {
      id: "inj_act",
      dateOfInjury: "2026-10-05",
      actualReturnDate: null,
      expectedReturnDate: "2026-10-20",
      status: "rehabilitation",
      caseCategory: "injury",
      injuryType: "ligament",
      location: "knee",
      daysMissed: null,
      timeLossDays: null,
      currentRtpPhase: 1,
    },
  ];

  const rehabCheckins: NormalizedRehabCheckinRecord[] = [
    {
      date: "2026-10-06",
      injuryId: "inj_act",
      vasScore: 7,
      exercisesCompleted: "partial",
      completedCount: 2,
      totalCount: 4,
    },
    {
      date: "2026-10-10",
      injuryId: "inj_act",
      vasScore: 4,
      exercisesCompleted: "full",
      completedCount: 4,
      totalCount: 4,
    },
    {
      date: "2026-10-14",
      injuryId: "inj_act",
      vasScore: 2,
      exercisesCompleted: "none",
      completedCount: 0,
      totalCount: 4,
    },
  ];

  const stats = buildPortalHealthStatistics({
    injuries,
    rehabCheckins,
    parentLfkDoneDates: ["2026-10-12"],
    today: "2026-10-15",
  });

  const j = stats.recoveryJourney;
  assert.ok(j);
  assert.equal(j.label, "Травма: Коліно");
  assert.equal(j.currentRtpPhase, 1);
  assert.equal(j.progressPct, 20);
  // На Фазе 1 завжди показуємо «Термін повернення уточнює лікар»
  assert.equal(j.returnEstimateLabel, "Термін повернення уточнює лікар");
  assert.equal(j.vasPoints.length, 3);
  assert.equal(j.initialVas, 7);
  assert.equal(j.latestVas, 2);
  assert.equal(j.vasDelta, -5);
  // 3 дні з чекінів (partial, full, none) + 1 день від батьків (2026-10-12) = 4 дні, з них 3 виконані = 75%
  assert.equal(j.lfkTrackedDays, 4);
  assert.equal(j.lfkCompletedDays, 3);
  assert.equal(j.lfkAdherencePct, 75);
});

test("Portal Health Stats: UI hides clinical codes and wires HealthRecoveryStatisticsSection", () => {
  const section = fs.readFileSync(
    path.join(
      process.cwd(),
      "src/components/shared/HealthRecoveryStatisticsSection.tsx"
    ),
    "utf8"
  );
  assert.ok(!section.includes("osiics_code"));
  assert.ok(!section.includes("mlgr_code"));
  assert.ok(!section.includes("bamic_code"));
  assert.ok(!section.includes("rtp_risk"));
  assert.ok(section.includes("Немає даних"));

  const panel = fs.readFileSync(
    path.join(process.cwd(), "src/components/shared/WellnessStatisticsPanel.tsx"),
    "utf8"
  );
  assert.ok(panel.includes("HealthRecoveryStatisticsSection"));
  assert.ok(panel.includes("healthStats"));

  const parentClient = fs.readFileSync(
    path.join(process.cwd(), "src/components/parent/ParentPortalClient.tsx"),
    "utf8"
  );
  assert.ok(parentClient.includes("healthStats={data.healthStats}"));

  const rehabClient = fs.readFileSync(
    path.join(process.cwd(), "src/components/portal/RehabPortalClient.tsx"),
    "utf8"
  );
  assert.ok(rehabClient.includes("healthStats={authenticatedPlayer.healthStats"));
});
