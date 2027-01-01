import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  computeDoctorExamVasProgress,
  formatCoachStructuredDiagnosis,
  formatVasProgressLabel,
  isRestrictionActiveOnDate,
  pickActiveRestrictionForDate,
  sanitizeRestrictionForCoach,
  type PlayerCoachRestriction,
} from "../src/lib/coach-restrictions.ts";
import { calculatePlayerAvailability } from "../src/lib/availability-rules.ts";
import {
  evaluatePlayerReadiness,
  sanitizeReadinessForCoach,
} from "../src/lib/readiness.ts";
import { buildCoachMorningDigest } from "../src/lib/coach-telegram-digest.ts";
import type { WellnessEntry } from "../src/types/wellness.ts";

function makeRestriction(
  overrides: Partial<PlayerCoachRestriction> = {}
): PlayerCoachRestriction {
  return {
    id: "restr-1",
    club_id: "club-1",
    player_id: "player-1",
    injury_id: "inj-1",
    status: "yellow",
    restriction_tags: ["no_sprints", "no_contact"],
    max_minutes: 45,
    coach_note: "Без прискорень та стиків",
    clinical_reason: "Секретна клінічна причина (фіброз)",
    valid_from: "2026-12-10",
    valid_until: "2026-12-20",
    is_active: true,
    set_by_name: "Др. Іваненко",
    ...overrides,
  };
}

describe("Етап 1: Перекладач лікар ↔ тренер, динаміка ВАШ та обмеження", () => {
  describe("1. Розрахунок динаміки ВАШ строго з оглядів лікаря", () => {
    it("повертає single без дельти, якщо є лише початковий ВАШ без оглядів", () => {
      const res = computeDoctorExamVasProgress({
        initialVasScore: 7,
        currentInjuryVas: 7,
        exams: [],
      });
      assert.equal(res.direction, "single");
      assert.equal(res.initialVas, 7);
      assert.equal(res.currentVas, 7);
      assert.equal(res.delta, null);
      assert.equal(formatVasProgressLabel(res), "ВАШ 7/10");
    });

    it("показує зниження болю (down), коли огляд лікаря нижчий за initialVasScore", () => {
      const res = computeDoctorExamVasProgress({
        initialVasScore: 7,
        currentInjuryVas: 3,
        exams: [{ date: "2026-12-15", vas_score: 3 }],
      });
      assert.equal(res.direction, "down");
      assert.equal(res.initialVas, 7);
      assert.equal(res.currentVas, 3);
      assert.equal(res.delta, -4);
      assert.equal(res.lastExamDate, "2026-12-15");
      assert.equal(formatVasProgressLabel(res), "ВАШ 7 → 3 ↓");
    });

    it("правильно сортує кілька оглядів у хронології та визначає flat і up", () => {
      const flat = computeDoctorExamVasProgress({
        exams: [
          { date: "2026-12-15", vas_score: 4 },
          { date: "2026-12-10", vas_score: 4 },
        ],
      });
      assert.equal(flat.direction, "flat");
      assert.equal(formatVasProgressLabel(flat), "ВАШ 4 → 4 →");

      const up = computeDoctorExamVasProgress({
        exams: [
          { date: "2026-12-10", vas_score: 3 },
          { date: "2026-12-14", vas_score: 6 },
        ],
      });
      assert.equal(up.direction, "up");
      assert.equal(up.delta, 3);
      assert.equal(formatVasProgressLabel(up), "ВАШ 3 → 6 ↑");
    });

    it("ігнорує невалідні або null значення ВАШ", () => {
      const res = computeDoctorExamVasProgress({
        initialVasScore: null,
        currentInjuryVas: null,
        exams: [{ date: "2026-12-10", vas_score: null }],
      });
      assert.equal(res.direction, "none");
      assert.equal(formatVasProgressLabel(res), null);
    });
  });

  describe("2. Строк дії обмежень (valid_from .. valid_until / до зняття)", () => {
    it("активне всередині діапазону дат і неактивне до/після", () => {
      const r = makeRestriction({ valid_from: "2026-12-10", valid_until: "2026-12-20" });
      assert.equal(isRestrictionActiveOnDate(r, "2026-12-09"), false);
      assert.equal(isRestrictionActiveOnDate(r, "2026-12-10"), true);
      assert.equal(isRestrictionActiveOnDate(r, "2026-12-15"), true);
      assert.equal(isRestrictionActiveOnDate(r, "2026-12-20"), true);
      assert.equal(isRestrictionActiveOnDate(r, "2026-12-21"), false);
    });

    it("при valid_until = null діє безстроково до зняття лікарем", () => {
      const r = makeRestriction({ valid_from: "2026-12-10", valid_until: null });
      assert.equal(isRestrictionActiveOnDate(r, "2027-02-01"), true);
      assert.equal(
        isRestrictionActiveOnDate({ ...r, is_active: false }, "2027-02-01"),
        false
      );
    });

    it("pickActiveRestrictionForDate обирає найсвіжіше активне обмеження", () => {
      const older = makeRestriction({
        id: "old",
        valid_from: "2026-12-01",
        valid_until: null,
      });
      const newer = makeRestriction({
        id: "new",
        valid_from: "2026-12-12",
        valid_until: "2026-12-18",
      });
      const picked = pickActiveRestrictionForDate([older, newer], "2026-12-15");
      assert.equal(picked?.id, "new");
    });
  });

  describe("3. Санітизація для тренера (без clinical_reason та description)", () => {
    it("sanitizeRestrictionForCoach обнуляє clinical_reason, але зберігає теги та coach_note", () => {
      const sanitized = sanitizeRestrictionForCoach(makeRestriction());
      assert.ok(sanitized);
      assert.equal(sanitized.clinical_reason, null);
      assert.deepEqual(sanitized.restriction_tags, ["no_sprints", "no_contact"]);
      assert.equal(sanitized.coach_note, "Без прискорень та стиків");
    });

    it("sanitizeReadinessForCoach зберігає теги обмежень та динаміку ВАШ, але ховає clinical_reason", () => {
      const today = "2026-12-15";
      const entries: WellnessEntry[] = [];
      for (let i = 15; i >= 0; i--) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        entries.push({
          id: `w-${i}`,
          club_id: "club-1",
          player_id: "player-1",
          date: d.toISOString().split("T")[0],
          sleep_quality: 4,
          fatigue: 4,
          soreness: 4,
          stress: 2,
          sleep_hours: 8,
          pain: false,
          pain_vas: null,
          pain_locations: [],
          illness: false,
          comment: "Приватний коментар",
          submitted_at: `${today}T08:00:00Z`,
          source: "player",
        });
      }

      const vasProgress = computeDoctorExamVasProgress({
        initialVasScore: 8,
        exams: [{ date: today, vas_score: 3 }],
      });

      const raw = evaluatePlayerReadiness({
        todayDate: today,
        hasConsent: true,
        hasActiveDevice: true,
        entriesLast28Days: entries,
        forRole: "doctor",
        activeRestriction: makeRestriction(),
        medicalCases: [
          {
            id: "inj-1",
            kind: "injury",
            status: "rehabilitation",
            dateOfInjury: "2026-12-01",
            actualReturnDate: null,
            expectedReturnDate: "2026-12-25",
            location: "thigh",
            side: "right",
            injuryType: "muscular",
            osiicsCode: null,
            structuredDiagnosis: formatCoachStructuredDiagnosis({
              injury_type: "muscular",
              location: "thigh",
              side: "right",
            }),
            vasProgress,
          },
        ],
      });

      const forCoach = sanitizeReadinessForCoach(raw);
      assert.equal(forCoach.status, "yellow");
      assert.equal(forCoach.activeRestriction?.clinical_reason, null);
      assert.deepEqual(forCoach.activeRestriction?.restriction_tags, [
        "no_sprints",
        "no_contact",
      ]);
      assert.equal(
        forCoach.medicalCases?.[0]?.vasProgress?.delta,
        -5
      );
      assert.equal(forCoach.doctorDetails?.stress, null);
      assert.equal(forCoach.doctorDetails?.comment, null);
    });
  });

  describe("4. Доступність (calculatePlayerAvailability) та ранковий Telegram-дайджест", () => {
    it("calculatePlayerAvailability застосовує обмеження лікаря і не послаблює SCAT6 сотрясіння", () => {
      const vasProgress = computeDoctorExamVasProgress({
        initialVasScore: 6,
        exams: [{ date: "2026-12-15", vas_score: 2 }],
      });
      const avail = calculatePlayerAvailability(
        {
          id: "player-1",
          first_name: "Олег",
          last_name: "Іванов",
          position: "ЦП",
          injuries: [
            {
              id: "inj-1",
              status: "rehabilitation",
              injury_type: "muscular",
              location: "thigh",
              side: "right",
              vas_score: 2,
              initial_vas_score: 6,
              date_of_injury: "2026-12-05",
              vas_progress: vasProgress,
            },
          ],
          activeRestriction: makeRestriction({ status: "yellow", max_minutes: 30 }),
        },
        { date: "2026-12-15" }
      );
      assert.equal(avail.status, "restricted");
      assert.equal(avail.max_minutes, 30);
      assert.equal(avail.vasProgress?.direction, "down");
      assert.match(avail.structuredDiagnosis || "", /Стегно/i);

      const concussed = calculatePlayerAvailability(
        {
          id: "player-2",
          first_name: "Максим",
          last_name: "Петров",
          position: "НП",
          concussionCase: { status: "active", current_stage: 2 },
          activeRestriction: makeRestriction({ status: "green", max_minutes: 90 }),
        },
        { date: "2026-12-15" }
      );
      assert.equal(concussed.status, "unavailable");
      assert.equal(concussed.max_minutes, 0);
    });

    it("buildCoachMorningDigest виводить теги обмежень та ВАШ 7 → 3 ↓ без clinical_reason", () => {
      const vasProgress = computeDoctorExamVasProgress({
        initialVasScore: 7,
        exams: [{ date: "2026-12-15", vas_score: 3 }],
      });

      const digest = buildCoachMorningDigest({
        teamName: "U-17",
        dateStr: "2026-12-15",
        players: [
          { id: "p1", first_name: "Олег", last_name: "Іванов" },
          { id: "p2", first_name: "Артем", last_name: "Сидоров" },
        ],
        wellnessMap: new Map(),
        activeInjuriesMap: new Map([
          [
            "p1",
            [
              {
                id: "inj-1",
                player_id: "p1",
                status: "rehabilitation",
                injury_type: "muscular",
                location: "thigh",
                side: "right",
                date_of_injury: "2026-12-10",
                description: "СЕКРЕТНИЙ ОПИС ЛІКАРЯ",
                vas_progress: vasProgress,
              },
            ],
          ],
        ]),
        restrictionsMap: new Map([
          ["p1", sanitizeRestrictionForCoach(makeRestriction({ player_id: "p1" }))!],
          [
            "p2",
            sanitizeRestrictionForCoach(
              makeRestriction({
                player_id: "p2",
                status: "yellow",
                restriction_tags: ["no_kicking"],
                max_minutes: 60,
                coach_note: "Без довгих передач",
              })
            )!,
          ],
        ]),
      });

      assert.match(digest.htmlMessage, /ВАШ 7 → 3 ↓/);
      assert.match(digest.htmlMessage, /Без спринтів/);
      assert.match(digest.htmlMessage, /Без ударів/);
      assert.equal(digest.htmlMessage.includes("СЕКРЕТНИЙ ОПИС ЛІКАРЯ"), false);
      assert.equal(digest.htmlMessage.includes("Секретна клінічна причина"), false);
    });
  });

  describe("5. Перевірка міграції та виправлення URL у coach-telegram-server", () => {
    it("містить міграцію 20261220120000_coach_restrictions_and_vas_progress.sql і правильне посилання /team/readiness", () => {
      const migrationPath = path.join(
        process.cwd(),
        "supabase/migrations/20261220120000_coach_restrictions_and_vas_progress.sql"
      );
      assert.equal(fs.existsSync(migrationPath), true);
      const sql = fs.readFileSync(migrationPath, "utf8");
      assert.match(sql, /player_coach_restrictions/);
      assert.match(sql, /coach_player_restrictions_view/);
      assert.match(sql, /coach_active_cases_summary_view/);
      assert.match(sql, /initial_vas_score/);

      const serverPath = path.join(
        process.cwd(),
        "src/lib/coach-telegram-server.ts"
      );
      const serverCode = fs.readFileSync(serverPath, "utf8");
      assert.match(serverCode, /\/team\/readiness/);
    });
  });
});
