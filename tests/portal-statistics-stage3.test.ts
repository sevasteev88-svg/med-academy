import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  buildPortalGrowthStatistics,
  type NormalizedAnthropometryRecord,
} from "../src/lib/portal-growth-statistics.ts";

test("Portal Growth Stats: computes height, weight, delta, velocity and PHV advice for parents", () => {
  const measurements: NormalizedAnthropometryRecord[] = [
    {
      id: "m1",
      date: "2025-10-01",
      height: 158,
      weight: 48,
      growthPhase: "pre_phv",
      heightVelocity: null,
    },
    {
      id: "m2",
      date: "2026-10-01",
      height: 165.5,
      weight: 54.2,
      growthPhase: "phv",
      heightVelocity: 7.5,
    },
  ];

  const stats = buildPortalGrowthStatistics({
    measurements,
    audience: "parent",
  });

  assert.equal(stats.measurementsCount, 2);
  assert.equal(stats.latestHeightCm, 165.5);
  assert.equal(stats.latestWeightKg, 54.2);
  assert.equal(stats.heightChangeTotalCm, 7.5);
  assert.equal(stats.weightChangeKg, 6.2);
  assert.ok(
    stats.heightVelocityCmPerYear !== null &&
      stats.heightVelocityCmPerYear >= 7 &&
      stats.heightVelocityCmPerYear <= 8
  );
  assert.equal(stats.growthPhase, "phv");
  assert.equal(stats.phaseTitle, "Активний стрибок росту");
  assert.ok(stats.phaseAdvice?.includes("Кістки ростуть швидше"));
  assert.equal(stats.points[0].weight, 48);
  assert.equal(stats.points[1].weight, 54.2);
});

test("Portal Growth Stats: hides weight completely for player audience (teen psychology protection)", () => {
  const measurements: NormalizedAnthropometryRecord[] = [
    {
      id: "m1",
      date: "2025-10-01",
      height: 160,
      weight: 52,
      growthPhase: "phv",
      heightVelocity: null,
    },
    {
      id: "m2",
      date: "2026-04-01",
      height: 164,
      weight: 55,
      growthPhase: "post_phv",
      heightVelocity: 8,
    },
  ];

  const stats = buildPortalGrowthStatistics({
    measurements,
    audience: "player",
  });

  assert.equal(stats.latestHeightCm, 164);
  assert.equal(stats.latestWeightKg, null);
  assert.equal(stats.weightChangeKg, null);
  assert.equal(stats.points[0].weight, null);
  assert.equal(stats.points[1].weight, null);
  assert.equal(stats.growthPhase, "post_phv");
  assert.ok(stats.phaseAdvice?.includes("Скелет зміцнів"));
});

test("Portal Growth Stats: returns null metrics when no measurements exist (no fake defaults)", () => {
  const empty = buildPortalGrowthStatistics({
    measurements: [],
    fallbackGrowthPhase: "pre_phv",
    audience: "parent",
  });

  assert.equal(empty.measurementsCount, 0);
  assert.equal(empty.latestHeightCm, null);
  assert.equal(empty.latestWeightKg, null);
  assert.equal(empty.heightVelocityCmPerYear, null);
  assert.equal(empty.growthPhase, "pre_phv");
  assert.equal(empty.phaseTitle, "До стрибка росту");
});

test("Portal Growth Stats: UI hides clinical PHV internals and wires GrowthStatisticsSection", () => {
  const section = fs.readFileSync(
    path.join(process.cwd(), "src/components/shared/GrowthStatisticsSection.tsx"),
    "utf8"
  );
  assert.ok(!section.includes("body_fat_pct"));
  assert.ok(!section.includes("mirwald"));
  assert.ok(section.includes('audience === "parent"'));
  assert.ok(section.includes("Немає даних"));

  const panel = fs.readFileSync(
    path.join(process.cwd(), "src/components/shared/WellnessStatisticsPanel.tsx"),
    "utf8"
  );
  assert.ok(panel.includes("GrowthStatisticsSection"));
  assert.ok(panel.includes("growthStats"));

  const parentClient = fs.readFileSync(
    path.join(process.cwd(), "src/components/parent/ParentPortalClient.tsx"),
    "utf8"
  );
  assert.ok(parentClient.includes("growthStats={data.growthStats}"));

  const rehabClient = fs.readFileSync(
    path.join(process.cwd(), "src/components/portal/RehabPortalClient.tsx"),
    "utf8"
  );
  assert.ok(rehabClient.includes("growthStats={authenticatedPlayer.growthStats"));
});
