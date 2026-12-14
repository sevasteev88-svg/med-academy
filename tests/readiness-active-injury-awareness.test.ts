import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  classifyMedicalCaseKind,
  findCoveringMedicalCase,
  hasPainLocationMismatch,
  evaluatePlayerReadiness,
  sanitizeReadinessForCoach,
  type ReadinessMedicalCase,
} from "../src/lib/readiness.ts";

function makeCase(overrides: Partial<ReadinessMedicalCase> = {}): ReadinessMedicalCase {
  return {
    id: "inj_1",
    kind: "injury",
    status: "rehabilitation",
    dateOfInjury: "2026-12-10",
    actualReturnDate: null,
    expectedReturnDate: "2026-12-25",
    location: "knee",
    side: "left",
    injuryType: "ligament",
    osiicsCode: null,
    ...overrides,
  };
}

describe("Readiness active injury & illness awareness", () => {
  it("classifyMedicalCaseKind distinguishes illness (INFC / other+other) from injuries", () => {
    assert.equal(
      classifyMedicalCaseKind({ osiics_code: "INFC", injury_type: "other", location: "other" }),
      "illness"
    );
    assert.equal(
      classifyMedicalCaseKind({ osiics_code: "infc", injury_type: "muscular", location: "thigh" }),
      "illness"
    );
    assert.equal(
      classifyMedicalCaseKind({ osiics_code: null, injury_type: "other", location: "other" }),
      "illness"
    );
    assert.equal(
      classifyMedicalCaseKind({ osiics_code: "TMHM", injury_type: "muscular", location: "thigh" }),
      "injury"
    );
  });

  it("findCoveringMedicalCase handles open vs closed cases and separates injury from illness", () => {
    const activeKnee = makeCase({
      id: "inj_open",
      kind: "injury",
      status: "rehabilitation",
      dateOfInjury: "2026-12-10",
    });
    const closedAnkle = makeCase({
      id: "inj_closed",
      kind: "injury",
      status: "closed",
      dateOfInjury: "2026-11-20",
      actualReturnDate: "2026-11-28",
      location: "ankle",
    });
    const openIllness = makeCase({
      id: "ill_open",
      kind: "illness",
      status: "active",
      dateOfInjury: "2026-12-12",
      location: "other",
      side: "bilateral",
      injuryType: "other",
      osiicsCode: "INFC",
    });

    // Open injury covers today
    assert.equal(
      findCoveringMedicalCase([activeKnee, closedAnkle], "injury", "2026-12-14", true)?.id,
      "inj_open"
    );

    // Closed injury NEVER covers today (allows registering a new injury right after closing)
    assert.equal(
      findCoveringMedicalCase([closedAnkle], "injury", "2026-12-14", true),
      null
    );

    // Closed injury DOES cover historical dates within [dateOfInjury, actualReturnDate]
    assert.equal(
      findCoveringMedicalCase([closedAnkle], "injury", "2026-11-24", false)?.id,
      "inj_closed"
    );
    assert.equal(
      findCoveringMedicalCase([closedAnkle], "injury", "2026-11-29", false),
      null
    );
    assert.equal(
      findCoveringMedicalCase([closedAnkle], "injury", "2026-11-19", false),
      null
    );

    // Independent check: active injury does NOT cover illness; active illness does NOT cover injury
    assert.equal(
      findCoveringMedicalCase([activeKnee], "illness", "2026-12-14", true),
      null
    );
    assert.equal(
      findCoveringMedicalCase([openIllness], "injury", "2026-12-14", true),
      null
    );
    assert.equal(
      findCoveringMedicalCase([openIllness], "illness", "2026-12-14", true)?.id,
      "ill_open"
    );
  });

  it("hasPainLocationMismatch detects new anatomical zones and opposite sides", () => {
    const leftKnee = makeCase({ location: "knee", side: "left" });

    assert.equal(hasPainLocationMismatch(["knee_left"], leftKnee), false);
    assert.equal(hasPainLocationMismatch(["thigh_posterior"], leftKnee), true);
    assert.equal(hasPainLocationMismatch(["knee_right"], leftKnee), true);

    const rightAnkle = makeCase({ location: "ankle", side: "right" });
    assert.equal(hasPainLocationMismatch(["foot_ankle"], rightAnkle), false);
    assert.equal(hasPainLocationMismatch(["achilles"], rightAnkle), false);

    const shoulder = makeCase({ location: "shoulder", side: "left" });
    assert.equal(hasPainLocationMismatch(["neck_shoulder"], shoulder), false);

    const genericOther = makeCase({ location: "other", side: "bilateral" });
    assert.equal(hasPainLocationMismatch(["knee_left"], genericOther), false);
  });

  it("evaluatePlayerReadiness attaches medicalCases even on gray status and preserves them for coaches", () => {
    const cases = [makeCase({ id: "inj_gray", status: "rehabilitation" })];

    const docRes = evaluatePlayerReadiness({
      todayDate: "2026-12-14",
      hasConsent: true,
      hasActiveDevice: true,
      entriesLast28Days: [], // gray: no_entry_today
      forRole: "doctor",
      playerInfo: { id: "p1", name: "Тестовий Гравець" },
      medicalCases: cases,
      manualOverride: {
        status: "red",
        reason: "Медична реабілітація коліна",
        overriddenAt: "2026-12-14T08:00:00Z",
      },
    });

    assert.equal(docRes.medicalCases?.length, 1);
    assert.equal(docRes.medicalCases?.[0].id, "inj_gray");

    const coachRes = sanitizeReadinessForCoach(docRes);
    assert.equal(coachRes.medicalCases?.length, 1);
    assert.equal(coachRes.medicalCases?.[0].id, "inj_gray");
    assert.equal(coachRes.manualOverride?.reason, null);
  });

  it("source checks: injury lifecycle actions revalidate /team/readiness and archive actions exist", () => {
    const filesToCheck = [
      "src/actions/create-injury-action.ts",
      "src/actions/update-injury-status-action.ts",
      "src/actions/update-injury-action.ts",
      "src/actions/delete-injury-action.ts",
      "src/actions/submit-rtp-clearance-action.ts",
    ];

    for (const relPath of filesToCheck) {
      const content = fs.readFileSync(path.join(process.cwd(), relPath), "utf8");
      assert.ok(
        content.includes('revalidatePath("/team/readiness"'),
        `${relPath} must call revalidatePath("/team/readiness")`
      );
    }

    const readinessActions = fs.readFileSync(
      path.join(process.cwd(), "src/actions/readiness-actions.ts"),
      "utf8"
    );
    assert.match(readinessActions, /export async function getPlayerReadinessDayAction/);
    assert.match(readinessActions, /export async function getPlayerWellnessCalendarMonthAction/);
  });
});
