import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  formatIsoDateUk,
  isValidIsoDate,
  shiftIsoDate,
  shouldUpdateInjuryLatestVas,
  validateExaminationDate,
} from "../src/lib/examination-date.ts";

function readWorkspaceFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), "utf8");
}

test("1. isValidIsoDate, shiftIsoDate and formatIsoDateUk handle calendar dates accurately", () => {
  assert.equal(isValidIsoDate("2026-12-13"), true);
  assert.equal(isValidIsoDate("2024-02-29"), true);
  assert.equal(isValidIsoDate("2026-02-29"), false);
  assert.equal(isValidIsoDate("2026-02-30"), false);
  assert.equal(isValidIsoDate("13-12-2026"), false);
  assert.equal(isValidIsoDate(""), false);

  assert.equal(shiftIsoDate("2026-12-13", -1), "2026-12-12");
  assert.equal(shiftIsoDate("2026-03-01", -1), "2026-02-28");
  assert.equal(shiftIsoDate("2026-01-01", -2), "2025-12-30");

  assert.equal(formatIsoDateUk("2026-12-13"), "13.12.2026");
  assert.equal(formatIsoDateUk("invalid"), "invalid");
});

test("2. validateExaminationDate allows today and backdated exams >= injuryDate, rejects invalid/future/pre-injury dates", () => {
  const today = "2026-12-13";
  const injuryDate = "2026-12-10";

  assert.deepEqual(
    validateExaminationDate({ examDate: "2026-12-13", todayDate: today, injuryDate }),
    { valid: true }
  );
  assert.deepEqual(
    validateExaminationDate({ examDate: "2026-12-12", todayDate: today, injuryDate }),
    { valid: true }
  );
  assert.deepEqual(
    validateExaminationDate({ examDate: "2026-12-10", todayDate: today, injuryDate }),
    { valid: true }
  );

  const future = validateExaminationDate({
    examDate: "2026-12-14",
    todayDate: today,
    injuryDate,
  });
  assert.equal(future.valid, false);
  if (!future.valid) {
    assert.match(future.error, /майбутньому/);
  }

  const beforeInjury = validateExaminationDate({
    examDate: "2026-12-09",
    todayDate: today,
    injuryDate,
  });
  assert.equal(beforeInjury.valid, false);
  if (!beforeInjury.valid) {
    assert.match(beforeInjury.error, /10\.12\.2026/);
  }

  const badDate = validateExaminationDate({
    examDate: "2026-02-30",
    todayDate: today,
    injuryDate,
  });
  assert.equal(badDate.valid, false);

  // Graceful handling if injuryDate happens to be > todayDate
  assert.deepEqual(
    validateExaminationDate({
      examDate: "2026-12-12",
      todayDate: today,
      injuryDate: "2026-12-15",
    }),
    { valid: true }
  );
});

test("3. shouldUpdateInjuryLatestVas prevents backdated exams from overwriting newer VAS", () => {
  assert.equal(
    shouldUpdateInjuryLatestVas({ examDate: "2026-12-12", latestExamDate: null }),
    true
  );
  assert.equal(
    shouldUpdateInjuryLatestVas({ examDate: "2026-12-13", latestExamDate: "2026-12-12" }),
    true
  );
  assert.equal(
    shouldUpdateInjuryLatestVas({ examDate: "2026-12-12", latestExamDate: "2026-12-12" }),
    true
  );
  assert.equal(
    shouldUpdateInjuryLatestVas({ examDate: "2026-12-11", latestExamDate: "2026-12-12" }),
    false
  );
});

test("4. ExamFormClient and addExaminationAction wire selectable examination date and club_id isolation", () => {
  const formSrc = readWorkspaceFile("src/app/exams/new/[injuryId]/ExamFormClient.tsx");
  assert.match(formSrc, /id="examDate"/);
  assert.match(formSrc, /type="date"/);
  assert.match(formSrc, /fd\.set\("date",\s*examDate\)/);
  assert.match(formSrc, /Вчора/);
  assert.ok(!formSrc.includes('fd.set("date", today)'), "Must not hardcode today in FormData");

  const actionSrc = readWorkspaceFile("src/actions/add-examination-action.ts");
  assert.match(actionSrc, /validateExaminationDate/);
  assert.match(actionSrc, /shouldUpdateInjuryLatestVas/);
  assert.match(actionSrc, /injuryUpdate\.actual_return_date\s*=\s*date/);
  assert.match(actionSrc, /actual_return_date/);
  assert.match(actionSrc, /alreadyClosedWithDate/);
  assert.match(actionSrc, /club_id/);
});
