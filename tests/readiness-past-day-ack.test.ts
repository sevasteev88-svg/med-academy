import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  applyAcknowledgeToPlayerResult,
  evaluatePlayerReadiness,
} from "../src/lib/readiness.ts";
import type { WellnessEntry } from "../src/types/wellness.ts";

function makeEntry(date: string, overrides: Partial<WellnessEntry> = {}): WellnessEntry {
  return {
    id: `well_${date}`,
    club_id: "club_01",
    player_id: "player_01",
    date,
    sleep_quality: 4,
    fatigue: 4,
    soreness: 4,
    stress: 4,
    sleep_hours: 8,
    pain: false,
    pain_vas: null,
    pain_locations: [],
    illness: false,
    comment: null,
    submitted_at: `${date}T08:00:00Z`,
    source: "player",
    ...overrides,
  };
}

function makePlayerResult(todayDate: string) {
  const entries: WellnessEntry[] = [];
  const base = new Date(todayDate);
  for (let i = 15; i >= 0; i--) {
    const d = new Date(base);
    d.setDate(d.getDate() - i);
    const dateStr = d.toISOString().split("T")[0];
    entries.push(makeEntry(dateStr));
  }

  return evaluatePlayerReadiness({
    todayDate,
    hasConsent: true,
    hasActiveDevice: true,
    entriesLast28Days: entries,
    forRole: "doctor",
    playerInfo: { id: "player_01", name: "Ванін Тихон" },
  });
}

describe("Past-day readiness acknowledgements & Z-score transparency", () => {
  const TODAY = "2026-12-31";
  const YESTERDAY = "2026-12-30";
  const ARCHIVED_DAY = "2026-12-10";

  it("applyAcknowledgeToPlayerResult for yesterday marks only yesterday in trendLast7Days without falsely marking today", () => {
    const base = makePlayerResult(TODAY);
    assert.equal(base.isAcknowledged, false);

    const updated = applyAcknowledgeToPlayerResult(
      base,
      YESTERDAY,
      "doctor",
      "2026-12-31T12:00:00.000Z"
    );

    assert.equal(updated.isAcknowledged, false);
    assert.equal(updated.reviewedByRole, null);

    const yPoint = updated.trendLast7Days.find((pt) => pt.date === YESTERDAY);
    const tPoint = updated.trendLast7Days.find((pt) => pt.date === TODAY);

    assert.equal(yPoint?.isAcknowledged, true);
    assert.equal(yPoint?.reviewedByRole, "doctor");
    assert.equal(yPoint?.reviewedAt, "2026-12-31T12:00:00.000Z");
    assert.equal(tPoint?.isAcknowledged, false);
  });

  it("applyAcknowledgeToPlayerResult for today marks both top-level state and today point in trendLast7Days", () => {
    const base = makePlayerResult(TODAY);
    const updated = applyAcknowledgeToPlayerResult(
      base,
      TODAY,
      "doctor",
      "2026-12-31T12:05:00.000Z"
    );

    assert.equal(updated.isAcknowledged, true);
    assert.equal(updated.reviewedByRole, "doctor");
    assert.equal(updated.reviewedAt, "2026-12-31T12:05:00.000Z");

    const tPoint = updated.trendLast7Days.find((pt) => pt.date === TODAY);
    const yPoint = updated.trendLast7Days.find((pt) => pt.date === YESTERDAY);
    assert.equal(tPoint?.isAcknowledged, true);
    assert.equal(tPoint?.reviewedByRole, "doctor");
    assert.equal(yPoint?.isAcknowledged, false);
  });

  it("applyAcknowledgeToPlayerResult upgrades a past day from coach to doctor", () => {
    const base = makePlayerResult(TODAY);
    const coachAck = applyAcknowledgeToPlayerResult(
      base,
      YESTERDAY,
      "coach",
      "2026-12-30T09:00:00.000Z"
    );
    const doctorAck = applyAcknowledgeToPlayerResult(
      coachAck,
      YESTERDAY,
      "doctor",
      "2026-12-31T12:10:00.000Z"
    );

    const yPoint = doctorAck.trendLast7Days.find((pt) => pt.date === YESTERDAY);
    assert.equal(yPoint?.isAcknowledged, true);
    assert.equal(yPoint?.reviewedByRole, "doctor");
    assert.equal(yPoint?.reviewedAt, "2026-12-31T12:10:00.000Z");
    assert.equal(doctorAck.isAcknowledged, false);
  });

  it("applyAcknowledgeToPlayerResult for an archived date (>7 days) does not mutate today or other 7-day points", () => {
    const base = makePlayerResult(TODAY);
    const updated = applyAcknowledgeToPlayerResult(
      base,
      ARCHIVED_DAY,
      "doctor",
      "2026-12-31T12:15:00.000Z"
    );

    assert.equal(updated.isAcknowledged, false);
    assert.equal(updated.reviewedByRole, null);
    for (const pt of updated.trendLast7Days) {
      assert.equal(pt.isAcknowledged, false);
    }
  });

  it("source checks: CoachReadinessClient and DoctorPlayerReadinessModal support past-day ack and Z-score visibility", () => {
    const clientSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/readiness/CoachReadinessClient.tsx"),
      "utf8"
    );
    assert.match(clientSrc, /applyAcknowledgeToPlayerResult/);
    assert.match(clientSrc, /selectedDoctorPlayerId/);
    assert.match(clientSrc, /Нижче норми \(Z:/);

    const modalSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/readiness/DoctorPlayerReadinessModal.tsx"),
      "utf8"
    );
    assert.match(modalSrc, /handleModalAcknowledge/);
    assert.match(modalSrc, /Взято до уваги \(лікар\)/);
    assert.match(modalSrc, /Особиста норма:/);
  });
});
