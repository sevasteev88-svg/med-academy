import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  buildReportPresets,
  mergePeriodWellnessSources,
  resolveReportDateRange,
  summarizePeriodWellness,
  summarizePeriodWorkload,
} from "../src/lib/period-report.ts";
import { buildWeeklyReportPrompt } from "../src/lib/ai/weekly-report-prompt.ts";
import type { SessionRpeEntry } from "../src/types/workload.ts";

function readWorkspaceFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), "utf8");
}

describe("Period report date range helpers", () => {
  it("defaults to 7 days ending today", () => {
    const res = resolveReportDateRange({ todayStr: "2026-12-22" });
    assert.deepEqual(res, {
      from: "2026-12-16",
      to: "2026-12-22",
      daysCount: 7,
      isDefaultWeek: true,
    });
  });

  it("swaps reversed dates, clamps future dates, and caps max span", () => {
    const swapped = resolveReportDateRange({
      from: "2026-12-20",
      to: "2026-12-10",
      todayStr: "2026-12-22",
    });
    assert.equal(swapped.from, "2026-12-10");
    assert.equal(swapped.to, "2026-12-20");
    assert.equal(swapped.daysCount, 11);
    assert.equal(swapped.isDefaultWeek, false);

    const clamped = resolveReportDateRange({
      from: "2026-12-15",
      to: "2027-01-10",
      todayStr: "2026-12-22",
    });
    assert.equal(clamped.to, "2026-12-22");
    assert.equal(clamped.daysCount, 8);

    const capped = resolveReportDateRange({
      from: "2024-01-01",
      to: "2026-12-22",
      todayStr: "2026-12-22",
      maxDays: 366,
    });
    assert.equal(capped.daysCount, 366);
    assert.equal(capped.to, "2026-12-22");
  });

  it("builds quick presets including current and previous month", () => {
    const presets = buildReportPresets("2026-03-15");
    const byId = Object.fromEntries(presets.map((p) => [p.id, p]));
    assert.equal(byId["7d"].from, "2026-03-09");
    assert.equal(byId["7d"].to, "2026-03-15");
    assert.equal(byId["this_month"].from, "2026-03-01");
    assert.equal(byId["prev_month"].from, "2026-02-01");
    assert.equal(byId["prev_month"].to, "2026-02-28");
  });
});

describe("Period report workload & ACWR summarization", () => {
  it("computes period AU, acute/chronic ending at 'to', ACWR zones, FIFA 11+, and RPE discrepancies", () => {
    const players = [
      { id: "p1", first_name: "Іван", last_name: "Коваль", position: "ПЗ", teamName: "U17" },
      { id: "p2", first_name: "Олег", last_name: "Бондар", position: "НП", teamName: "U17" },
    ];

    const sessions: SessionRpeEntry[] = [
      // p1: monitored >= 28 days (earliest 2026-11-20), regular chronic load + high acute spike
      {
        id: "s1",
        player_id: "p1",
        team_id: "t1",
        team_session_id: "ts1",
        date: "2026-11-20",
        session_type: "training_team",
        duration_minutes: 60,
        rpe_score: 5,
        coach_rpe: 5,
        workload_au: 300,
        fifa11_status: "full",
        created_at: "2026-11-20T10:00:00Z",
      },
      {
        id: "s2",
        player_id: "p1",
        team_id: "t1",
        team_session_id: "ts2",
        date: "2026-12-01",
        session_type: "training_team",
        duration_minutes: 60,
        rpe_score: 5,
        coach_rpe: 5,
        workload_au: 300,
        fifa11_status: "full",
        created_at: "2026-12-01T10:00:00Z",
      },
      {
        id: "s3",
        player_id: "p1",
        team_id: "t1",
        team_session_id: "ts3",
        date: "2026-12-10",
        session_type: "training_team",
        duration_minutes: 60,
        rpe_score: 5,
        coach_rpe: 5,
        workload_au: 300,
        fifa11_status: "partial",
        created_at: "2026-12-10T10:00:00Z",
      },
      {
        id: "s4",
        player_id: "p1",
        team_id: "t1",
        team_session_id: "ts4",
        date: "2026-12-18",
        session_type: "training_team",
        duration_minutes: 100,
        rpe_score: 7,
        coach_rpe: 6,
        player_rpe: 9,
        workload_au: 700,
        fifa11_status: "full",
        created_at: "2026-12-18T10:00:00Z",
      },
      {
        id: "s5",
        player_id: "p1",
        team_id: "t1",
        team_session_id: "ts5",
        date: "2026-12-20",
        session_type: "training_team",
        duration_minutes: 90,
        rpe_score: 7,
        coach_rpe: 7,
        workload_au: 630,
        attendance_status: "present",
        fifa11_status: "none",
        created_at: "2026-12-20T10:00:00Z",
      },
      // Session AFTER 'to' must be ignored for historical ACWR
      {
        id: "s-future",
        player_id: "p1",
        team_id: "t1",
        team_session_id: "ts6",
        date: "2026-12-22",
        session_type: "match",
        duration_minutes: 90,
        rpe_score: 9,
        workload_au: 810,
        created_at: "2026-12-22T10:00:00Z",
      },
      // p2: only 1 recent session -> insufficient_data
      {
        id: "s6",
        player_id: "p2",
        team_id: "t1",
        team_session_id: "ts5",
        date: "2026-12-20",
        session_type: "training_team",
        duration_minutes: 60,
        rpe_score: 5,
        workload_au: 300,
        attendance_status: "present",
        fifa11_status: "none",
        created_at: "2026-12-20T10:00:00Z",
      },
      // p2 absent session must not add AU
      {
        id: "s7",
        player_id: "p2",
        team_id: "t1",
        team_session_id: "ts4",
        date: "2026-12-18",
        session_type: "training_team",
        duration_minutes: 0,
        rpe_score: 0,
        workload_au: 500,
        attendance_status: "absent",
        created_at: "2026-12-18T10:00:00Z",
      },
    ];

    const summary = summarizePeriodWorkload({
      players,
      sessions,
      from: "2026-12-15",
      to: "2026-12-21",
    });

    assert.equal(summary.totalPeriodAu, 700 + 630 + 300);
    assert.equal(summary.uniqueSessionsCount, 2);
    assert.equal(summary.dangerCount, 1);
    assert.equal(summary.insufficientCount, 1);
    assert.equal(summary.discrepanciesCount, 1);
    assert.equal(summary.fifa11.totalSessions, 2);
    assert.equal(summary.fifa11.compliancePercent, 50);

    const p1Row = summary.rows[0];
    assert.equal(p1Row.playerId, "p1");
    assert.equal(p1Row.acuteLoad, 1330);
    assert.equal(p1Row.chronicLoad, 1930);
    assert.equal(p1Row.riskZone, "danger");
    assert.deepEqual(p1Row.rpeDiscrepancy, {
      date: "2026-12-18",
      coachRpe: 6,
      playerRpe: 9,
      diff: 3,
    });
  });
});

describe("Period report wellness merging & coach privacy", () => {
  it("preserves parent submission attribution across wellness_entries and wellness_surveys and enforces coach privacy", () => {
    const players = [
      { id: "p1", first_name: "Тарас", last_name: "Шевченко", position: "НП", teamName: "U15" },
      { id: "p2", first_name: "Андрій", last_name: "Мельник", position: "ЦЗ", teamName: "U15" },
    ];
    const playerIdSet = new Set(["p1", "p2"]);

    // Mirror submitParentWellnessAction: wellness_entries has source='player',
    // wellness_surveys.notes has source='parent_portal', filled_by='parent'
    const merged = mergePeriodWellnessSources({
      weRows: [
        {
          id: "we1",
          player_id: "p1",
          date: "2026-12-20",
          sleep_quality: 4,
          fatigue: 4,
          soreness: 4,
          stress: 2,
          sleep_hours: 8,
          pain: true,
          pain_vas: 6,
          pain_locations: ["knee_right"],
          illness: false,
          source: "player",
        },
        {
          id: "we2",
          player_id: "p2",
          date: "2026-12-21",
          sleep_quality: 5,
          fatigue: 5,
          soreness: 5,
          stress: 5,
          sleep_hours: 9,
          pain: false,
          illness: false,
          source: "player",
        },
      ],
      wsRows: [
        {
          id: "ws1",
          player_id: "p1",
          date: "2026-12-20",
          sleep_quality: 4,
          fatigue_level: 4,
          muscle_soreness: 4,
          stress_level: 2,
          notes: JSON.stringify({
            source: "parent_portal",
            filled_by: "parent",
            pain: true,
            pain_vas: 6,
            pain_locations: ["knee_right"],
          }),
          created_at: "2026-12-20T07:30:00Z",
        },
      ],
      storeMap: {},
      playerIdSet,
      from: "2026-12-20",
      to: "2026-12-21",
      clubId: "club-1",
    });

    assert.equal(merged.length, 2);
    const p1Entry = merged.find((e) => e.player_id === "p1")!;
    assert.equal(p1Entry.isParentSubmission, true);
    assert.equal(p1Entry.source, "parent_portal");

    const doctorSummary = summarizePeriodWellness({
      players,
      entries: merged,
      from: "2026-12-20",
      to: "2026-12-21",
      viewerRole: "doctor",
    });
    assert.equal(doctorSummary.parentSubmissionsCount, 1);
    assert.equal(doctorSummary.playerSubmissionsCount, 1);
    assert.equal(doctorSummary.redCount, 1);
    assert.equal(doctorSummary.greenCount, 1);
    assert.equal(doctorSummary.compliancePct, 50);
    assert.equal(doctorSummary.avgStress, 3.5);
    assert.equal(doctorSummary.dailyTrend.length, 2);
    const docP1 = doctorSummary.rows.find((r) => r.playerId === "p1")!;
    assert.equal(docP1.maxPainVas, 6);
    assert.deepEqual(docP1.painLocations, ["knee_right"]);

    const coachSummary = summarizePeriodWellness({
      players,
      entries: merged,
      from: "2026-12-20",
      to: "2026-12-21",
      viewerRole: "coach",
    });
    assert.equal(coachSummary.parentSubmissionsCount, 1);
    assert.equal(coachSummary.avgStress, null);
    const coachP1 = coachSummary.rows.find((r) => r.playerId === "p1")!;
    assert.equal(coachP1.avgStress, null);
    assert.equal(coachP1.maxPainVas, null);
    assert.deepEqual(coachP1.painLocations, []);
  });
});

describe("Period report AI prompt & access wiring", () => {
  it("renders period, workload, and wellness sections while hiding VAS in coach view", () => {
    const prompt = buildWeeklyReportPrompt({
      periodFrom: "2026-12-01",
      periodTo: "2026-12-21",
      daysCount: 21,
      teamLabel: "U17",
      newInjuriesCount: 1,
      newIllnessesCount: 0,
      returnedCount: 2,
      viewerRole: "coach",
      activeInjuries: [
        {
          pseudo: "Гравець A",
          teamClean: "U17",
          injury_type: "muscular",
          location: "thigh",
          severity: "mild",
          vas_score: 7,
        },
      ],
      totalPlayers: 20,
      availablePlayers: 19,
      unavailablePlayers: 1,
      workloadSummary: {
        totalPeriodAu: 12400,
        uniqueSessionsCount: 12,
        fifa11Pct: 75,
        sweetSpotCount: 14,
        cautionCount: 3,
        dangerCount: 2,
        underloadCount: 0,
        insufficientCount: 1,
        flaggedPlayers: [
          {
            pseudo: "Гравець B",
            teamClean: "U17",
            acuteLoad: 1400,
            weeklyChronicAverage: 800,
            acwr: 1.75,
            riskZone: "danger",
            periodTotalAu: 2800,
          },
        ],
      },
      wellnessSummary: {
        compliancePct: 82,
        completedEntries: 344,
        expectedEntries: 420,
        playerSubmissionsCount: 280,
        parentSubmissionsCount: 64,
        greenCount: 300,
        yellowCount: 34,
        redCount: 10,
        avgSleepQuality: 4.1,
        avgFatigue: 3.8,
        avgSoreness: 3.9,
        painReportsCount: 8,
        illnessReportsCount: 2,
        flaggedPlayers: [],
      },
    });

    assert.match(prompt, /Період звіту: 2026-12-01 — 2026-12-21 \(21 дн\.\)/);
    assert.match(prompt, /### Навантаження та ACWR/);
    assert.match(prompt, /Спайк навантаження \(≥ 1.5\)/);
    assert.match(prompt, /### Ранковий велнес \(гравці та батьки\)/);
    assert.match(prompt, /батьки — 64/);
    assert.match(prompt, /## Навантаження та ACWR/);
    assert.match(prompt, /## Ранковий велнес \(готовність та регулярність\)/);
    assert.equal(prompt.includes("ВАШ 7/10"), false);
  });

  it("exposes /reports/weekly in AppNav for doctor/admin and coach and wires period searchParams", () => {
    const appNav = readWorkspaceFile("src/components/layout/AppNav.tsx");
    const weeklyMatches = appNav.match(/href:\s*"\/reports\/weekly"/g) ?? [];
    assert.ok(
      weeklyMatches.length >= 2,
      `Expected /reports/weekly in both DOCTOR_GROUPS and COACH_GROUPS, found ${weeklyMatches.length}`
    );

    const pageSrc = readWorkspaceFile("src/app/reports/weekly/page.tsx");
    assert.match(pageSrc, /searchParams:\s*Promise<\{\s*from\?:\s*string;\s*to\?:\s*string;\s*teamId\?:\s*string\s*\}>/);
    assert.match(pageSrc, /ReportPeriodControls/);
    assert.match(pageSrc, /summarizePeriodWorkload/);
    assert.match(pageSrc, /summarizePeriodWellness/);
  });
});
