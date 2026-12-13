// src/lib/examination-date.ts
// Pure date validation & formatting helpers for clinical examinations

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Checks whether `dateStr` is a valid calendar date in YYYY-MM-DD format.
 */
export function isValidIsoDate(dateStr: string): boolean {
  if (!ISO_DATE_RE.test(dateStr)) return false;
  const [yStr, mStr, dStr] = dateStr.split("-");
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Shifts a valid YYYY-MM-DD date by `deltaDays` using UTC calendar math.
 */
export function shiftIsoDate(isoDate: string, deltaDays: number): string {
  if (!isValidIsoDate(isoDate)) return isoDate;
  const [year, month, day] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = String(dt.getUTCFullYear()).padStart(4, "0");
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Formats a valid YYYY-MM-DD date as DD.MM.YYYY without timezone drift.
 */
export function formatIsoDateUk(isoDate: string): string {
  if (!isValidIsoDate(isoDate)) return isoDate;
  const [year, month, day] = isoDate.split("-");
  return `${day}.${month}.${year}`;
}

/**
 * Validates examination date against today's date and optional injury date.
 */
export function validateExaminationDate(params: {
  examDate: string;
  todayDate: string;
  injuryDate?: string | null;
}): { valid: true } | { valid: false; error: string } {
  const { examDate, todayDate, injuryDate } = params;

  if (!examDate || !isValidIsoDate(examDate)) {
    return { valid: false, error: "Оберіть коректну дату огляду" };
  }

  if (examDate > todayDate) {
    return { valid: false, error: "Дата огляду не може бути в майбутньому" };
  }

  if (
    injuryDate &&
    isValidIsoDate(injuryDate) &&
    injuryDate <= todayDate &&
    examDate < injuryDate
  ) {
    return {
      valid: false,
      error: `Дата огляду не може бути раніше дати травми (${formatIsoDateUk(injuryDate)})`,
    };
  }

  return { valid: true };
}

/**
 * Determines whether inserting an examination on `examDate` should update
 * the injury's latest VAS score (avoids overwriting newer exams when backfilling).
 */
export function shouldUpdateInjuryLatestVas(params: {
  examDate: string;
  latestExamDate?: string | null;
}): boolean {
  const { examDate, latestExamDate } = params;
  return !latestExamDate || examDate >= latestExamDate;
}
