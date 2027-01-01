import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  computePlayerAcwrFromSessions,
  detectRecentRpeDiscrepancy,
  detectRisingVasTrend,
  evaluatePlayerInjuryRisk,
  mapRiskAssessmentsToAlerts,
  sanitizeRiskAssessmentForCoach,
  type RiskWellnessEntryInput,
  type RiskWorkloadSessionInput,
} from "../src/lib/injury-risk-engine.ts";
import { INJURY_RISK_DISCLAIMER_UA } from "../src/lib/injury-risk-constants.ts";
import {
  buildMedicalRiskMorningDigest,
  prepareMedicalDigestAiPrompt,
} from "../src/lib/medical-risk-digest.ts";
import type { WearableEntry } from "../src/types/wearables.ts";

function shiftIsoDate(baseDate: string, deltaDays: number): string {
  const [y, m, d] = baseDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function buildBaselineWorkloads(
  todayDate: string,
  daysCount: number,
  dailyAu: number,
  last7DailyAu?: number
): RiskWorkloadSessionInput[] {
  const rows: RiskWorkloadSessionInput[] = [];
  for (let i = daysCount - 1; i >= 0; i--) {
    const d = shiftIsoDate(todayDate, -i);
    const au = i < 7 && last7DailyAu !== undefined ? last7DailyAu : dailyAu;
    rows.push({
      date: d,
      workload_au: au,
      attendance_status: "present",
    });
  }
  return rows;
}

function buildWearableSeries(
  todayDate: string,
  daysCount: number,
  opts?: {
    deviceType?: WearableEntry["device_type"];
    hrvMetric?: WearableEntry["hrv_metric"];
    todayHrv?: number;
    todayRhr?: number;
  }
): WearableEntry[] {
  const device = opts?.deviceType || "whoop";
  const metric = opts?.hrvMetric || "rmssd";
  const rows: WearableEntry[] = [];
  for (let i = daysCount - 1; i >= 0; i--) {
    const d = shiftIsoDate(todayDate, -i);
    const isToday = i === 0;
    const hrvBase = i % 2 === 0 ? 78 : 82; // mean ~80, SD ~2
    const rhrBase = i % 2 === 0 ? 52 : 54; // mean ~53, SD ~1
    rows.push({
      id: `wb-${i}`,
      club_id: "club-1",
      player_id: "p1",
      date: d,
      device_type: device,
      resting_hr_bpm: isToday && opts?.todayRhr !== undefined ? opts.todayRhr : rhrBase,
      hrv_ms: isToday && opts?.todayHrv !== undefined ? opts.todayHrv : hrvBase,
      hrv_metric: metric,
      sleep_duration_min: 460,
      device_score: 75,
      device_score_name: "Recovery",
      source: "manual",
      created_at: `${d}T08:00:00Z`,
    });
  }
  return rows;
}

function buildWellnessSeries(
  todayDate: string,
  daysCount: number,
  todayScore?: { sleep: number; fatigue: number; soreness: number }
): RiskWellnessEntryInput[] {
  const rows: RiskWellnessEntryInput[] = [];
  for (let i = daysCount - 1; i >= 0; i--) {
    const d = shiftIsoDate(todayDate, -i);
    const isToday = i === 0;
    const val = i % 2 === 0 ? 4 : 5; // composite 12 or 15
    rows.push({
      date: d,
      sleep_quality: isToday && todayScore ? todayScore.sleep : val,
      fatigue: isToday && todayScore ? todayScore.fatigue : val,
      soreness: isToday && todayScore ? todayScore.soreness : val,
      pain: false,
      pain_vas: 0,
      illness: false,
    });
  }
  return rows;
}

describe("Етап 2а: Єдиний рушій ризиків травм та ранковий риск-дайджест лікаря", () => {
  const today = "2027-01-02";

  describe("1. ACWR домен та правило >= 28 днів", () => {
    it("повертає insufficient_data при < 28 днях спостереження і не дає хибного алерту", () => {
      const sessions = buildBaselineWorkloads(today, 14, 300, 700);
      const acwr = computePlayerAcwrFromSessions(sessions, today);
      assert.equal(acwr.isInsufficientData, true);
      assert.equal(acwr.acwr, null);

      const assessment = evaluatePlayerInjuryRisk({
        playerId: "p1",
        playerName: "Іваненко Петро",
        todayDate: today,
        workloadSessions: sessions,
        wearableEntries: [],
        wellnessEntries: [],
      });
      assert.equal(assessment.riskLevel, "insufficient_data");
      assert.equal(assessment.signals.length, 0);
    });

    it("визначає warning при ACWR > 1.3 та critical при ACWR >= 1.5", () => {
      const warnSessions = buildBaselineWorkloads(today, 35, 300, 460); // ~1.35
      const warnRes = evaluatePlayerInjuryRisk({
        playerId: "p1",
        playerName: "Іваненко Петро",
        todayDate: today,
        workloadSessions: warnSessions,
        wearableEntries: [],
        wellnessEntries: [],
      });
      assert.equal(warnRes.signals[0]?.domain, "acwr");
      assert.equal(warnRes.signals[0]?.severity, "warning");
      assert.equal(warnRes.riskLevel, "moderate");

      const critSessions = buildBaselineWorkloads(today, 35, 300, 560); // > 1.5
      const critRes = evaluatePlayerInjuryRisk({
        playerId: "p1",
        playerName: "Іваненко Петро",
        todayDate: today,
        workloadSessions: critSessions,
        wearableEntries: [],
        wellnessEntries: [],
      });
      assert.equal(critRes.signals[0]?.domain, "acwr");
      assert.equal(critRes.signals[0]?.severity, "critical");
      assert.equal(critRes.riskLevel, "high");
    });
  });

  describe("2. Wearables (HRV / RHR Z-score та ізоляція пристроїв)", () => {
    it("не розраховує ризик при < 14 записах", () => {
      const entries = buildWearableSeries(today, 10, { todayHrv: 40 });
      const res = evaluatePlayerInjuryRisk({
        playerId: "p1",
        playerName: "Коваленко Олег",
        todayDate: today,
        workloadSessions: [],
        wearableEntries: entries,
        wellnessEntries: [],
      });
      assert.equal(res.dataCoverage.wearablesReady, false);
      assert.equal(res.signals.length, 0);
    });

    it("не змішує різні пристрої та метрики (WHOOP rMSSD vs Apple Watch SDNN)", () => {
      const whoopOld = buildWearableSeries(shiftIsoDate(today, -10), 14, {
        deviceType: "whoop",
        hrvMetric: "rmssd",
      });
      const appleRecent = buildWearableSeries(today, 5, {
        deviceType: "apple_watch",
        hrvMetric: "sdnn",
        todayHrv: 20,
      });
      const res = evaluatePlayerInjuryRisk({
        playerId: "p1",
        playerName: "Коваленко Олег",
        todayDate: today,
        workloadSessions: [],
        wearableEntries: [...whoopOld, ...appleRecent],
        wellnessEntries: [],
      });
      assert.equal(res.dataCoverage.wearablesReady, false);
      assert.equal(res.signals.length, 0);
    });

    it("тригерить warning при HRV Z <= -1.5 і critical при HRV Z <= -2.0 або RHR Z >= 2.0", () => {
      const critEntries = buildWearableSeries(today, 20, { todayHrv: 60 }); // Z << -2
      const critRes = evaluatePlayerInjuryRisk({
        playerId: "p1",
        playerName: "Коваленко Олег",
        todayDate: today,
        workloadSessions: [],
        wearableEntries: critEntries,
        wellnessEntries: [],
      });
      assert.equal(critRes.signals[0]?.domain, "wearables");
      assert.equal(critRes.signals[0]?.severity, "critical");
      assert.equal(critRes.riskLevel, "high");

      const rhrCritEntries = buildWearableSeries(today, 20, { todayRhr: 62 }); // Z >> +2
      const rhrRes = evaluatePlayerInjuryRisk({
        playerId: "p1",
        playerName: "Коваленко Олег",
        todayDate: today,
        workloadSessions: [],
        wearableEntries: rhrCritEntries,
        wellnessEntries: [],
      });
      assert.equal(rhrRes.signals[0]?.domain, "wearables");
      assert.equal(rhrRes.signals[0]?.severity, "critical");
    });
  });

  describe("3. Висхідний тренд болю ВАШ (3–5 днів)", () => {
    it("фіксує warning при рості 2 -> 3 -> 4 та critical при 2 -> 4 -> 6", () => {
      const warnTrend = detectRisingVasTrend(
        [
          { date: shiftIsoDate(today, -2), sleep_quality: 4, fatigue: 4, soreness: 4, pain: true, pain_vas: 2 },
          { date: shiftIsoDate(today, -1), sleep_quality: 4, fatigue: 4, soreness: 4, pain: true, pain_vas: 3 },
          { date: today, sleep_quality: 4, fatigue: 4, soreness: 4, pain: true, pain_vas: 4 },
        ],
        today
      );
      assert.equal(warnTrend.hasRisingTrend, true);
      assert.equal(warnTrend.severity, "warning");
      assert.equal(warnTrend.formattedSequence, "2 → 3 → 4");

      const critTrend = detectRisingVasTrend(
        [
          { date: shiftIsoDate(today, -2), sleep_quality: 4, fatigue: 4, soreness: 4, pain: true, pain_vas: 2 },
          { date: shiftIsoDate(today, -1), sleep_quality: 4, fatigue: 4, soreness: 4, pain: true, pain_vas: 4 },
          { date: today, sleep_quality: 4, fatigue: 4, soreness: 4, pain: true, pain_vas: 6 },
        ],
        today
      );
      assert.equal(critTrend.hasRisingTrend, true);
      assert.equal(critTrend.severity, "critical");
      assert.equal(critTrend.formattedSequence, "2 → 4 → 6");
    });

    it("не тригерить при спадному або стабільному ВАШ (5 -> 4 -> 3)", () => {
      const falling = detectRisingVasTrend(
        [
          { date: shiftIsoDate(today, -2), sleep_quality: 4, fatigue: 4, soreness: 4, pain: true, pain_vas: 5 },
          { date: shiftIsoDate(today, -1), sleep_quality: 4, fatigue: 4, soreness: 4, pain: true, pain_vas: 4 },
          { date: today, sleep_quality: 4, fatigue: 4, soreness: 4, pain: true, pain_vas: 3 },
        ],
        today
      );
      assert.equal(falling.hasRisingTrend, false);
    });
  });

  describe("4. Велнес Z-score, PHV Red Zone та розбіжність RPE", () => {
    it("тригерить wellness Z-score critical при різкому падінні після >= 14 днів", () => {
      const entries = buildWellnessSeries(today, 20, { sleep: 1, fatigue: 1, soreness: 1 });
      const res = evaluatePlayerInjuryRisk({
        playerId: "p1",
        playerName: "Сидоренко Макс",
        todayDate: today,
        workloadSessions: [],
        wearableEntries: [],
        wellnessEntries: entries,
      });
      assert.equal(res.dataCoverage.wellnessReady, true);
      assert.equal(res.signals[0]?.domain, "wellness");
      assert.equal(res.signals[0]?.severity, "critical");
    });

    it("підсилює PHV Red Zone до critical у парі з ACWR > 1.3", () => {
      const sessions = buildBaselineWorkloads(today, 35, 300, 460); // warning ACWR ~1.35
      const res = evaluatePlayerInjuryRisk({
        playerId: "p1",
        playerName: "Юний Гравець",
        todayDate: today,
        workloadSessions: sessions,
        wearableEntries: [],
        wellnessEntries: [],
        maturation: { riskZone: "red", growthPhase: "phv" },
      });
      const phvSig = res.signals.find((s) => s.domain === "phv");
      assert.equal(phvSig?.severity, "critical");
      assert.equal(res.riskLevel, "high");
    });

    it("детектує розбіжність RPE лише за останні 48 годин", () => {
      const fresh = detectRecentRpeDiscrepancy(
        [{ date: shiftIsoDate(today, -1), workload_au: 450, coach_rpe: 4, player_rpe: 7 }],
        today
      );
      assert.equal(fresh.severity, "critical");
      assert.equal(fresh.diff, 3);

      const stale = detectRecentRpeDiscrepancy(
        [{ date: shiftIsoDate(today, -5), workload_au: 450, coach_rpe: 4, player_rpe: 8 }],
        today
      );
      assert.equal(stale.severity, null);
    });
  });

  describe("5. Композитна ескалація, чесні індикатори та санітизація для тренера", () => {
    it("ескалює 2 незалежних warning (ACWR + RPE) до high і не містить псевдо-відсотків", () => {
      const sessions = buildBaselineWorkloads(today, 35, 300, 460);
      sessions[sessions.length - 1] = {
        ...sessions[sessions.length - 1],
        coach_rpe: 4,
        player_rpe: 6, // +2 warning
      };

      const res = evaluatePlayerInjuryRisk({
        playerId: "p1",
        playerName: "Петренко Іван",
        todayDate: today,
        workloadSessions: sessions,
        wearableEntries: [],
        wellnessEntries: [],
      });

      assert.equal(res.warningCount, 2);
      assert.equal(res.riskLevel, "high");
      assert.equal(res.disclaimerUa, INJURY_RISK_DISCLAIMER_UA);
      const serialized = JSON.stringify(res);
      assert.equal(/%\s*(ймовірн|ризик)/i.test(serialized), false);
    });

    it("повністю приховує wearables, VAS, велнес Z-score та PHV від тренера", () => {
      const sessions = buildBaselineWorkloads(today, 35, 300, 560); // ACWR critical (coachSafe)
      const wearables = buildWearableSeries(today, 20, { todayHrv: 58 }); // wearables critical (secret)
      const wellness = buildWellnessSeries(today, 20, { sleep: 1, fatigue: 1, soreness: 1 }); // secret

      const full = evaluatePlayerInjuryRisk({
        playerId: "p1",
        playerName: "Таємний Гравець",
        teamName: "U-17",
        todayDate: today,
        workloadSessions: sessions,
        wearableEntries: wearables,
        wellnessEntries: wellness,
        maturation: { riskZone: "red", growthPhase: "phv" },
      });

      assert.ok(full.signals.some((s) => s.domain === "wearables"));
      assert.ok(full.signals.some((s) => s.domain === "wellness"));
      assert.ok(full.signals.some((s) => s.domain === "phv"));

      const coachView = sanitizeRiskAssessmentForCoach(full);
      assert.equal(coachView.signals.every((s) => s.coachSafe), true);
      assert.equal(coachView.signals.some((s) => s.domain === "wearables"), false);
      assert.equal(coachView.signals.some((s) => s.domain === "wellness"), false);
      assert.equal(coachView.signals.some((s) => s.domain === "phv"), false);
      assert.equal(coachView.metrics.hrvZScore, null);
      assert.equal(coachView.metrics.rhrZScore, null);
      assert.equal(coachView.metrics.wellnessZScore, null);

      const coachAlerts = mapRiskAssessmentsToAlerts([full], {
        forRole: "coach",
        todayDate: today,
      });
      assert.equal(coachAlerts.some((a) => a.type === "wearable"), false);
      assert.equal(coachAlerts.some((a) => a.type === "wellness"), false);
      assert.equal(coachAlerts.some((a) => a.type === "phv"), false);
      assert.equal(coachAlerts.some((a) => a.type === "acwr"), true);
    });
  });

  describe("6. Ранковий риск-дайджест лікаря в Telegram та ШІ-анонімізація", () => {
    it("формує зведений HTML-дайджест по командам і розбиває великі повідомлення <= 3800 символів", () => {
      const assessments = Array.from({ length: 90 }, (_, idx) => {
        const sessions = buildBaselineWorkloads(today, 35, 300, 560);
        return evaluatePlayerInjuryRisk({
          playerId: `p-${idx}`,
          playerName: `Футболіст${idx} Іван`,
          teamName: idx % 2 === 0 ? "U-17" : "U-19",
          todayDate: today,
          workloadSessions: sessions,
          wearableEntries: [],
          wellnessEntries: [],
        });
      });

      const digest = buildMedicalRiskMorningDigest({
        clubName: "ФК Чорноморець",
        dateStr: today,
        assessments,
        activeInjuriesCount: 2,
        rehabCount: 1,
        aiSummaryText: "Пріоритетно оглянути гравців зі стрибком ACWR.",
      });

      assert.equal(digest.highRiskCount, 90);
      assert.ok(digest.messages.length >= 2);
      for (const msg of digest.messages) {
        assert.ok(msg.length <= 3800);
      }
      assert.ok(digest.messages[0].includes("Ранковий риск-дайджест медштабу"));
      assert.ok(digest.messages[digest.messages.length - 1].includes("Згенеровано ШІ"));
    });

    it("включає у ШІ-промпт лише гравців зі згодою ai_processing, без ПІБ та назви клубу", () => {
      const sessions = buildBaselineWorkloads(today, 35, 300, 560);
      const a1 = evaluatePlayerInjuryRisk({
        playerId: "p-allowed",
        playerName: "Шевченко Тарас",
        teamName: "U-19",
        todayDate: today,
        workloadSessions: sessions,
        wearableEntries: [],
        wellnessEntries: [],
      });
      const a2 = evaluatePlayerInjuryRisk({
        playerId: "p-denied",
        playerName: "Козаченко Дмитро",
        teamName: "U-19",
        todayDate: today,
        workloadSessions: sessions,
        wearableEntries: [],
        wellnessEntries: [],
      });

      const prepared = prepareMedicalDigestAiPrompt({
        assessments: [a1, a2],
        allowedAiPlayerIds: new Set(["p-allowed"]),
        clubName: "ФК Чорноморець",
        dateStr: today,
      });

      assert.ok(prepared !== null);
      assert.equal(prepared!.includedCount, 1);
      assert.equal(prepared!.prompt.includes("Шевченко"), false);
      assert.equal(prepared!.prompt.includes("Козаченко"), false);
      assert.equal(prepared!.prompt.includes("Чорноморець"), false);
      assert.ok(prepared!.prompt.includes("Гравець A"));

      const restored = prepared!.anonymizer.restoreText("Рекомендуємо оглянути Гравець A.");
      assert.ok(restored.includes("Шевченко Тарас"));
    });
  });

  describe("7. Статичні перевірки міграції та видалення legacy [WEARABLE]", () => {
    it("міграція player_daily_risk_snapshots має суворий RLS doctor/admin та унікальний ключ", () => {
      const sql = fs.readFileSync(
        path.join(
          process.cwd(),
          "supabase",
          "migrations",
          "20261222120000_player_daily_risk_snapshots.sql"
        ),
        "utf8"
      );
      assert.ok(sql.includes("ENABLE ROW LEVEL SECURITY"));
      assert.ok(sql.includes("has_club_role(club_id, ARRAY['doctor', 'admin'])"));
      assert.ok(sql.includes("UNIQUE (player_id, snapshot_date)"));
    });

    it("get-risk-alerts.ts більше не читає legacy [WEARABLE] з injury_logs", () => {
      const code = fs.readFileSync(
        path.join(process.cwd(), "src", "lib", "get-risk-alerts.ts"),
        "utf8"
      );
      assert.equal(code.includes("[WEARABLE]"), false);
      assert.ok(code.includes("computeClubInjuryRisks"));
    });
  });
});
