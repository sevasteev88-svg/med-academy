import {
  calculateAcwr,
  calculateFifa11Compliance,
  type AcwrRiskZone,
  type Fifa11ComplianceSummary,
  type SessionRpeEntry,
} from "../types/workload.ts";
import type { WellnessEntry, WellnessEntrySource, WellnessScore } from "../types/wellness.ts";
import {
  DEFAULT_READINESS_THRESHOLDS,
  type ReadinessThresholds,
} from "./readiness-constants.ts";

// ─── Date range helpers (pure UTC, no timezone drift) ────────────────────────

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isIsoDateString(value?: string | null): value is string {
  if (!value || typeof value !== "string") return false;
  const trimmed = value.trim();
  const m = ISO_DATE_RE.exec(trimmed);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === mo - 1 &&
    dt.getUTCDate() === d
  );
}

function parseUtcMs(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function formatUtcIso(ms: number): string {
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDaysUtc(dateStr: string, deltaDays: number): string {
  return formatUtcIso(parseUtcMs(dateStr) + deltaDays * 86400000);
}

export function diffDaysUtc(fromStr: string, toStr: string): number {
  return Math.round((parseUtcMs(toStr) - parseUtcMs(fromStr)) / 86400000);
}

export interface ReportDateRange {
  from: string;
  to: string;
  daysCount: number;
  isDefaultWeek: boolean;
}

export function resolveReportDateRange(input: {
  from?: string | null;
  to?: string | null;
  todayStr: string;
  maxDays?: number;
}): ReportDateRange {
  const today = isIsoDateString(input.todayStr) ? input.todayStr.trim() : formatUtcIso(Date.now());
  const maxDays = Math.max(1, input.maxDays ?? 366);

  const hasFrom = isIsoDateString(input.from);
  const hasTo = isIsoDateString(input.to);

  let from: string;
  let to: string;

  if (!hasFrom && !hasTo) {
    to = today;
    from = addDaysUtc(today, -6);
  } else if (hasFrom && !hasTo) {
    from = input.from!.trim();
    to = today;
  } else if (!hasFrom && hasTo) {
    to = input.to!.trim();
    from = addDaysUtc(to, -6);
  } else {
    from = input.from!.trim();
    to = input.to!.trim();
  }

  if (to > today) to = today;
  if (from > today) from = today;
  if (from > to) {
    const tmp = from;
    from = to;
    to = tmp;
  }

  let daysCount = diffDaysUtc(from, to) + 1;
  if (daysCount > maxDays) {
    from = addDaysUtc(to, -(maxDays - 1));
    daysCount = maxDays;
  }

  return {
    from,
    to,
    daysCount,
    isDefaultWeek: to === today && daysCount === 7,
  };
}

export interface ReportPreset {
  id: string;
  label: string;
  from: string;
  to: string;
}

export function buildReportPresets(todayStr: string): ReportPreset[] {
  const today = isIsoDateString(todayStr) ? todayStr.trim() : formatUtcIso(Date.now());
  const [y, m] = today.split("-").map(Number);

  const thisMonthFrom = `${y}-${String(m).padStart(2, "0")}-01`;
  const prevMonthEndMs = Date.UTC(y, m - 1, 0);
  const prevMonthEndDt = new Date(prevMonthEndMs);
  const prevMonthStartMs = Date.UTC(
    prevMonthEndDt.getUTCFullYear(),
    prevMonthEndDt.getUTCMonth(),
    1
  );

  return [
    { id: "7d", label: "7 днів", from: addDaysUtc(today, -6), to: today },
    { id: "14d", label: "14 днів", from: addDaysUtc(today, -13), to: today },
    { id: "30d", label: "30 днів", from: addDaysUtc(today, -29), to: today },
    { id: "this_month", label: "Цей місяць", from: thisMonthFrom, to: today },
    {
      id: "prev_month",
      label: "Минулий місяць",
      from: formatUtcIso(prevMonthStartMs),
      to: formatUtcIso(prevMonthEndMs),
    },
    { id: "90d", label: "90 днів", from: addDaysUtc(today, -89), to: today },
  ];
}

// ─── Workload & ACWR period aggregation ──────────────────────────────────────

export interface ReportPlayerInput {
  id: string;
  first_name: string;
  last_name: string;
  position?: string | null;
  teamName: string;
}

export interface PeriodWorkloadPlayerRow {
  playerId: string;
  playerName: string;
  teamName: string;
  position: string;
  periodSessionsCount: number;
  periodAbsencesCount: number;
  periodTotalAu: number;
  periodAvgRpe: number | null;
  acuteLoad: number;
  chronicLoad: number;
  weeklyChronicAverage: number;
  acwr: number | null;
  riskZone: AcwrRiskZone;
  isInsufficientData: boolean;
  riskTitleUa: string;
  badgeClass: string;
  lastSessionDate: string | null;
  rpeDiscrepancy: {
    date: string;
    coachRpe: number;
    playerRpe: number;
    diff: number;
  } | null;
}

export interface PeriodWorkloadSummary {
  from: string;
  to: string;
  totalPeriodAu: number;
  totalPresentEntries: number;
  uniqueSessionsCount: number;
  avgRpe: number | null;
  fifa11: Fifa11ComplianceSummary;
  sweetSpotCount: number;
  cautionCount: number;
  dangerCount: number;
  underloadCount: number;
  insufficientCount: number;
  discrepanciesCount: number;
  rows: PeriodWorkloadPlayerRow[];
}

const RISK_PRIORITY: Record<AcwrRiskZone, number> = {
  danger: 0,
  caution: 1,
  underload: 2,
  sweet_spot: 3,
  insufficient_data: 4,
};

function roundOneDecimal(sum: number, count: number): number | null {
  if (count <= 0) return null;
  return Math.round((sum / count) * 10) / 10;
}

export function summarizePeriodWorkload(input: {
  players: ReportPlayerInput[];
  sessions: SessionRpeEntry[];
  from: string;
  to: string;
}): PeriodWorkloadSummary {
  const { players, sessions, from, to } = input;
  const acuteFrom = addDaysUtc(to, -6);
  const chronicFrom = addDaysUtc(to, -27);

  const sessionsUpToEnd = sessions.filter((s) => s.date && s.date <= to);
  const periodSessions = sessionsUpToEnd.filter((s) => s.date >= from);

  const playerIdSet = new Set(players.map((p) => p.id));
  const scopedPeriodPresent = periodSessions.filter(
    (s) => playerIdSet.has(s.player_id) && s.attendance_status !== "absent"
  );

  const uniqueSessionKeys = new Set<string>();
  let totalPeriodAu = 0;
  let totalRpeSum = 0;
  let totalRpeCount = 0;

  for (const s of scopedPeriodPresent) {
    uniqueSessionKeys.add(
      s.team_session_id || `${s.team_id || "team"}_${s.date}_${s.session_type}`
    );
    totalPeriodAu += Number(s.workload_au) || 0;
    const effRpe = s.coach_rpe ?? s.rpe_score;
    if (effRpe !== null && effRpe !== undefined && Number.isFinite(Number(effRpe))) {
      totalRpeSum += Number(effRpe);
      totalRpeCount++;
    }
  }

  let sweetSpotCount = 0;
  let cautionCount = 0;
  let dangerCount = 0;
  let underloadCount = 0;
  let insufficientCount = 0;
  let discrepanciesCount = 0;

  const rows: PeriodWorkloadPlayerRow[] = players.map((p) => {
    const pAll = sessionsUpToEnd
      .filter((s) => s.player_id === p.id)
      .sort((a, b) => b.date.localeCompare(a.date));

    const pPeriod = pAll.filter((s) => s.date >= from);
    const pPeriodPresent = pPeriod.filter((s) => s.attendance_status !== "absent");
    const pPeriodAbsent = pPeriod.filter((s) => s.attendance_status === "absent");

    const periodTotalAu = pPeriodPresent.reduce(
      (sum, s) => sum + (Number(s.workload_au) || 0),
      0
    );

    let pRpeSum = 0;
    let pRpeCount = 0;
    for (const s of pPeriodPresent) {
      const effRpe = s.coach_rpe ?? s.rpe_score;
      if (effRpe !== null && effRpe !== undefined && Number.isFinite(Number(effRpe))) {
        pRpeSum += Number(effRpe);
        pRpeCount++;
      }
    }

    const acutePresent = pAll.filter(
      (s) => s.date >= acuteFrom && s.attendance_status !== "absent"
    );
    const chronicPresent = pAll.filter(
      (s) => s.date >= chronicFrom && s.attendance_status !== "absent"
    );

    const acuteLoad = acutePresent.reduce((sum, s) => sum + (Number(s.workload_au) || 0), 0);
    const chronicLoad = chronicPresent.reduce((sum, s) => sum + (Number(s.workload_au) || 0), 0);
    const weeklyChronicAverage = Math.round(chronicLoad > 0 ? chronicLoad / 4 : 0);

    let daysMonitored = 0;
    if (pAll.length > 0) {
      const earliestDate = pAll[pAll.length - 1].date;
      daysMonitored = diffDaysUtc(earliestDate, to) + 1;
    }

    const acwrCalc = calculateAcwr(acuteLoad, chronicLoad, {
      chronicSessionsCount: chronicPresent.length,
      daysMonitored,
    });

    if (acwrCalc.isInsufficientData || acwrCalc.acwr === null) {
      insufficientCount++;
    } else if (acwrCalc.riskZone === "danger") {
      dangerCount++;
    } else if (acwrCalc.riskZone === "caution") {
      cautionCount++;
    } else if (acwrCalc.riskZone === "sweet_spot") {
      sweetSpotCount++;
    } else if (acwrCalc.riskZone === "underload") {
      underloadCount++;
    }

    let rpeDiscrepancy: PeriodWorkloadPlayerRow["rpeDiscrepancy"] = null;
    for (const s of pPeriod) {
      if (
        s.coach_rpe !== undefined &&
        s.coach_rpe !== null &&
        s.player_rpe !== undefined &&
        s.player_rpe !== null
      ) {
        const coachRpe = Number(s.coach_rpe);
        const playerRpe = Number(s.player_rpe);
        const diff = playerRpe - coachRpe;
        if (Number.isFinite(diff) && Math.abs(diff) >= 2) {
          rpeDiscrepancy = { date: s.date, coachRpe, playerRpe, diff };
          discrepanciesCount++;
          break;
        }
      }
    }

    const lastPresent = pAll.find((s) => s.attendance_status !== "absent") ?? pAll[0];

    return {
      playerId: p.id,
      playerName: `${p.last_name} ${p.first_name}`.trim(),
      teamName: p.teamName || "Академія",
      position: p.position || "—",
      periodSessionsCount: pPeriodPresent.length,
      periodAbsencesCount: pPeriodAbsent.length,
      periodTotalAu,
      periodAvgRpe: roundOneDecimal(pRpeSum, pRpeCount),
      acuteLoad,
      chronicLoad,
      weeklyChronicAverage,
      acwr: acwrCalc.acwr,
      riskZone: acwrCalc.riskZone,
      isInsufficientData: acwrCalc.isInsufficientData,
      riskTitleUa: acwrCalc.titleUa,
      badgeClass: acwrCalc.badgeClass,
      lastSessionDate: lastPresent ? lastPresent.date : null,
      rpeDiscrepancy,
    };
  });

  rows.sort((a, b) => {
    const pDiff = RISK_PRIORITY[a.riskZone] - RISK_PRIORITY[b.riskZone];
    if (pDiff !== 0) return pDiff;
    if (b.periodTotalAu !== a.periodTotalAu) return b.periodTotalAu - a.periodTotalAu;
    return a.playerName.localeCompare(b.playerName, "uk");
  });

  const scopedPeriodSessions = periodSessions.filter((s) => playerIdSet.has(s.player_id));

  return {
    from,
    to,
    totalPeriodAu,
    totalPresentEntries: scopedPeriodPresent.length,
    uniqueSessionsCount: uniqueSessionKeys.size,
    avgRpe: roundOneDecimal(totalRpeSum, totalRpeCount),
    fifa11: calculateFifa11Compliance(scopedPeriodSessions),
    sweetSpotCount,
    cautionCount,
    dangerCount,
    underloadCount,
    insufficientCount,
    discrepanciesCount,
    rows,
  };
}

// ─── Morning Wellness merging & period aggregation ───────────────────────────

export type PeriodWellnessStatus = "green" | "yellow" | "red";

export interface PeriodWellnessMergedEntry extends WellnessEntry {
  isParentSubmission: boolean;
}

function parseSurveyExtra(notes: unknown): Record<string, any> {
  if (typeof notes === "string" && notes.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(notes);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {}
  }
  return {};
}

function pickNonEmptyArr(a?: string[] | null, b?: string[] | null): string[] {
  if (Array.isArray(a) && a.length > 0) return a;
  if (Array.isArray(b) && b.length > 0) return b;
  return [];
}

function toWellnessScore(value: unknown, fallback: WellnessScore = 3): WellnessScore {
  const num = Number(value);
  if (Number.isFinite(num) && num >= 1 && num <= 5) {
    return Math.round(num) as WellnessScore;
  }
  return fallback;
}

function detectParentFlag(source: unknown, extra?: Record<string, any>): boolean {
  return (
    source === "parent_portal" ||
    extra?.source === "parent_portal" ||
    extra?.filled_by === "parent"
  );
}

function mergeWellnessPair(
  base: PeriodWellnessMergedEntry,
  incoming: PeriodWellnessMergedEntry
): PeriodWellnessMergedEntry {
  const mergedPain = Boolean(base.pain || incoming.pain);
  const baseVas = base.pain_vas ?? null;
  const incVas = incoming.pain_vas ?? null;
  const mergedVas =
    baseVas !== null && incVas !== null
      ? Math.max(baseVas, incVas)
      : baseVas ?? incVas;

  return {
    ...base,
    sleep_hours: base.sleep_hours ?? incoming.sleep_hours ?? null,
    stress: base.stress ?? incoming.stress ?? null,
    pain: mergedPain,
    pain_vas: mergedVas,
    pain_locations: pickNonEmptyArr(base.pain_locations, incoming.pain_locations),
    pain_symptoms: pickNonEmptyArr(base.pain_symptoms, incoming.pain_symptoms),
    pain_comment: base.pain_comment || incoming.pain_comment || null,
    illness: Boolean(base.illness || incoming.illness),
    body_temperature: base.body_temperature ?? incoming.body_temperature ?? null,
    illness_symptoms: pickNonEmptyArr(base.illness_symptoms, incoming.illness_symptoms),
    illness_comment: base.illness_comment || incoming.illness_comment || null,
    comment: base.comment || incoming.comment || null,
    source:
      base.isParentSubmission || incoming.isParentSubmission
        ? "parent_portal"
        : base.source,
    isParentSubmission: base.isParentSubmission || incoming.isParentSubmission,
  };
}

export function mergePeriodWellnessSources(input: {
  weRows: any[];
  wsRows: any[];
  storeMap: Record<string, any>;
  playerIdSet: Set<string>;
  from: string;
  to: string;
  clubId: string;
}): PeriodWellnessMergedEntry[] {
  const { weRows, wsRows, storeMap, playerIdSet, from, to, clubId } = input;
  const byKey = new Map<string, PeriodWellnessMergedEntry>();

  const upsert = (entry: PeriodWellnessMergedEntry) => {
    if (!entry.player_id || !entry.date) return;
    if (!playerIdSet.has(entry.player_id)) return;
    if (entry.date < from || entry.date > to) return;
    const key = `${entry.player_id}_${entry.date}`;
    const existing = byKey.get(key);
    byKey.set(key, existing ? mergeWellnessPair(existing, entry) : entry);
  };

  for (const row of weRows || []) {
    if (!row) continue;
    const isParent = detectParentFlag(row.source);
    upsert({
      id: row.id,
      club_id: row.club_id || clubId,
      player_id: row.player_id,
      date: row.date,
      sleep_quality: toWellnessScore(row.sleep_quality),
      fatigue: toWellnessScore(row.fatigue),
      soreness: toWellnessScore(row.soreness),
      stress: row.stress != null ? toWellnessScore(row.stress) : null,
      sleep_hours: row.sleep_hours != null ? Number(row.sleep_hours) : null,
      pain: Boolean(row.pain),
      pain_vas: row.pain_vas != null ? Number(row.pain_vas) : null,
      pain_locations: Array.isArray(row.pain_locations) ? row.pain_locations : [],
      pain_symptoms: Array.isArray(row.pain_symptoms) ? row.pain_symptoms : [],
      pain_comment: row.pain_comment || null,
      illness: Boolean(row.illness),
      body_temperature: row.body_temperature ?? null,
      illness_symptoms: Array.isArray(row.illness_symptoms) ? row.illness_symptoms : [],
      illness_comment: row.illness_comment || null,
      comment: row.comment || null,
      submitted_at: row.submitted_at || row.created_at || "",
      source: (row.source || "player") as WellnessEntrySource,
      isParentSubmission: isParent,
    });
  }

  for (const s of wsRows || []) {
    if (!s) continue;
    const extra = parseSurveyExtra(s.notes);
    const isParent = detectParentFlag(extra.source, extra);
    const resolvedSource = (isParent
      ? "parent_portal"
      : extra.source || "player") as WellnessEntrySource;

    upsert({
      id: s.id,
      club_id: s.club_id || clubId,
      player_id: s.player_id,
      date: s.date,
      sleep_quality: toWellnessScore(s.sleep_quality),
      fatigue: toWellnessScore(s.fatigue_level),
      soreness: toWellnessScore(s.muscle_soreness),
      stress: s.stress_level != null ? toWellnessScore(s.stress_level) : null,
      sleep_hours: extra.sleep_hours != null ? Number(extra.sleep_hours) : null,
      pain: Boolean(extra.pain),
      pain_vas: extra.pain_vas != null ? Number(extra.pain_vas) : null,
      pain_locations: Array.isArray(extra.pain_locations)
        ? extra.pain_locations
        : s.soreness_location
          ? [s.soreness_location]
          : [],
      pain_symptoms: extra.pain_symptoms || extra.painSymptoms || [],
      pain_comment: extra.pain_comment || extra.painComment || null,
      illness: Boolean(extra.illness),
      body_temperature: extra.body_temperature ?? extra.temperature ?? null,
      illness_symptoms: extra.illness_symptoms || extra.illnessSymptoms || [],
      illness_comment: extra.illness_comment || extra.illnessComment || null,
      comment:
        extra.comment ||
        (typeof s.notes === "string" && !s.notes.trim().startsWith("{")
          ? s.notes
          : null),
      submitted_at: s.created_at || "",
      source: resolvedSource,
      isParentSubmission: isParent,
    });
  }

  for (const raw of Object.values(storeMap || {})) {
    if (!raw || typeof raw !== "object") continue;
    const v = raw as Record<string, any>;
    const isParent = detectParentFlag(v.source, v);
    upsert({
      id: String(v.id || `${v.player_id}_${v.date}`),
      club_id: String(v.club_id || clubId),
      player_id: String(v.player_id || ""),
      date: String(v.date || ""),
      sleep_quality: toWellnessScore(v.sleep_quality),
      fatigue: toWellnessScore(v.fatigue),
      soreness: toWellnessScore(v.soreness),
      stress: v.stress != null ? toWellnessScore(v.stress) : null,
      sleep_hours: v.sleep_hours != null ? Number(v.sleep_hours) : null,
      pain: Boolean(v.pain),
      pain_vas: v.pain_vas != null ? Number(v.pain_vas) : null,
      pain_locations: Array.isArray(v.pain_locations) ? v.pain_locations : [],
      pain_symptoms: Array.isArray(v.pain_symptoms) ? v.pain_symptoms : [],
      pain_comment: v.pain_comment || null,
      illness: Boolean(v.illness),
      body_temperature: v.body_temperature ?? null,
      illness_symptoms: Array.isArray(v.illness_symptoms) ? v.illness_symptoms : [],
      illness_comment: v.illness_comment || null,
      comment: v.comment || null,
      submitted_at: String(v.submitted_at || ""),
      source: (isParent ? "parent_portal" : v.source || "player") as WellnessEntrySource,
      isParentSubmission: isParent,
    });
  }

  return Array.from(byKey.values());
}

export function classifyWellnessEntryStatus(
  entry: Pick<
    WellnessEntry,
    "sleep_quality" | "fatigue" | "soreness" | "pain" | "pain_vas" | "illness"
  >,
  thresholds: ReadinessThresholds = DEFAULT_READINESS_THRESHOLDS
): PeriodWellnessStatus {
  const sleep = entry.sleep_quality || 3;
  const fatigue = entry.fatigue || 3;
  const soreness = entry.soreness || 3;
  const composite = sleep + fatigue + soreness;
  const minScore = Math.min(sleep, fatigue, soreness);

  if (
    entry.illness ||
    (entry.pain && (entry.pain_vas ?? 0) >= thresholds.painVasRedThreshold) ||
    composite <= 6 ||
    minScore <= thresholds.singleScoreRedThreshold
  ) {
    return "red";
  }

  if (
    (entry.pain && (entry.pain_vas ?? 0) >= thresholds.painVasYellowThreshold) ||
    composite <= 9
  ) {
    return "yellow";
  }

  return "green";
}

export interface PeriodWellnessDailyPoint {
  date: string;
  filledCount: number;
  totalPlayers: number;
  greenCount: number;
  yellowCount: number;
  redCount: number;
  parentCount: number;
}

export interface PeriodWellnessPlayerRow {
  playerId: string;
  playerName: string;
  teamName: string;
  position: string;
  filledDays: number;
  totalDays: number;
  compliancePct: number;
  playerSubmissions: number;
  parentSubmissions: number;
  greenDays: number;
  yellowDays: number;
  redDays: number;
  avgSleepQuality: number | null;
  avgSleepHours: number | null;
  avgFatigue: number | null;
  avgSoreness: number | null;
  avgStress: number | null;
  painDays: number;
  illnessDays: number;
  maxPainVas: number | null;
  painLocations: string[];
}

export interface PeriodWellnessSummary {
  from: string;
  to: string;
  daysCount: number;
  expectedEntries: number;
  completedEntries: number;
  compliancePct: number;
  playerSubmissionsCount: number;
  parentSubmissionsCount: number;
  greenCount: number;
  yellowCount: number;
  redCount: number;
  avgSleepQuality: number | null;
  avgSleepHours: number | null;
  avgFatigue: number | null;
  avgSoreness: number | null;
  avgStress: number | null;
  painReportsCount: number;
  illnessReportsCount: number;
  dailyTrend: PeriodWellnessDailyPoint[];
  rows: PeriodWellnessPlayerRow[];
}

export function summarizePeriodWellness(input: {
  players: ReportPlayerInput[];
  entries: PeriodWellnessMergedEntry[];
  from: string;
  to: string;
  thresholds?: ReadinessThresholds;
  viewerRole: "admin" | "doctor" | "coach";
}): PeriodWellnessSummary {
  const { players, entries, from, to, viewerRole } = input;
  const thresholds = input.thresholds ?? DEFAULT_READINESS_THRESHOLDS;
  const isCoach = viewerRole === "coach";
  const daysCount = Math.max(1, diffDaysUtc(from, to) + 1);
  const playerIdSet = new Set(players.map((p) => p.id));

  const scopedEntries = entries.filter(
    (e) => playerIdSet.has(e.player_id) && e.date >= from && e.date <= to
  );

  // Deduplicate defensively by player_id + date
  const uniqueMap = new Map<string, PeriodWellnessMergedEntry>();
  for (const e of scopedEntries) {
    const key = `${e.player_id}_${e.date}`;
    const existing = uniqueMap.get(key);
    uniqueMap.set(key, existing ? mergeWellnessPair(existing, e) : e);
  }
  const uniqueEntries = Array.from(uniqueMap.values());

  const byPlayer = new Map<string, PeriodWellnessMergedEntry[]>();
  const byDate = new Map<string, PeriodWellnessMergedEntry[]>();

  let playerSubmissionsCount = 0;
  let parentSubmissionsCount = 0;
  let greenCount = 0;
  let yellowCount = 0;
  let redCount = 0;
  let sleepQSum = 0;
  let sleepHSum = 0;
  let sleepHCount = 0;
  let fatigueSum = 0;
  let sorenessSum = 0;
  let stressSum = 0;
  let stressCount = 0;
  let painReportsCount = 0;
  let illnessReportsCount = 0;

  for (const e of uniqueEntries) {
    if (!byPlayer.has(e.player_id)) byPlayer.set(e.player_id, []);
    byPlayer.get(e.player_id)!.push(e);

    if (!byDate.has(e.date)) byDate.set(e.date, []);
    byDate.get(e.date)!.push(e);

    if (e.isParentSubmission) parentSubmissionsCount++;
    else playerSubmissionsCount++;

    const status = classifyWellnessEntryStatus(e, thresholds);
    if (status === "red") redCount++;
    else if (status === "yellow") yellowCount++;
    else greenCount++;

    sleepQSum += e.sleep_quality || 3;
    fatigueSum += e.fatigue || 3;
    sorenessSum += e.soreness || 3;

    if (e.sleep_hours !== null && e.sleep_hours !== undefined && Number.isFinite(Number(e.sleep_hours))) {
      sleepHSum += Number(e.sleep_hours);
      sleepHCount++;
    }
    if (!isCoach && e.stress !== null && e.stress !== undefined && Number.isFinite(Number(e.stress))) {
      stressSum += Number(e.stress);
      stressCount++;
    }
    if (e.pain) painReportsCount++;
    if (e.illness) illnessReportsCount++;
  }

  const completedEntries = uniqueEntries.length;
  const expectedEntries = players.length * daysCount;
  const compliancePct =
    expectedEntries > 0
      ? Math.min(100, Math.round((completedEntries / expectedEntries) * 100))
      : 0;

  const dailyTrend: PeriodWellnessDailyPoint[] = [];
  if (daysCount <= 31) {
    for (let i = 0; i < daysCount; i++) {
      const dStr = addDaysUtc(from, i);
      const dayEntries = byDate.get(dStr) ?? [];
      let g = 0;
      let y = 0;
      let r = 0;
      let parents = 0;
      for (const e of dayEntries) {
        const st = classifyWellnessEntryStatus(e, thresholds);
        if (st === "red") r++;
        else if (st === "yellow") y++;
        else g++;
        if (e.isParentSubmission) parents++;
      }
      dailyTrend.push({
        date: dStr,
        filledCount: dayEntries.length,
        totalPlayers: players.length,
        greenCount: g,
        yellowCount: y,
        redCount: r,
        parentCount: parents,
      });
    }
  }

  const rows: PeriodWellnessPlayerRow[] = players.map((p) => {
    const pEntries = byPlayer.get(p.id) ?? [];
    let pParent = 0;
    let pPlayer = 0;
    let g = 0;
    let y = 0;
    let r = 0;
    let sq = 0;
    let sh = 0;
    let shCnt = 0;
    let fat = 0;
    let sor = 0;
    let str = 0;
    let strCnt = 0;
    let painDays = 0;
    let illnessDays = 0;
    let maxVas: number | null = null;
    const locations = new Set<string>();

    for (const e of pEntries) {
      if (e.isParentSubmission) pParent++;
      else pPlayer++;

      const st = classifyWellnessEntryStatus(e, thresholds);
      if (st === "red") r++;
      else if (st === "yellow") y++;
      else g++;

      sq += e.sleep_quality || 3;
      fat += e.fatigue || 3;
      sor += e.soreness || 3;

      if (e.sleep_hours !== null && e.sleep_hours !== undefined && Number.isFinite(Number(e.sleep_hours))) {
        sh += Number(e.sleep_hours);
        shCnt++;
      }
      if (!isCoach && e.stress !== null && e.stress !== undefined && Number.isFinite(Number(e.stress))) {
        str += Number(e.stress);
        strCnt++;
      }
      if (e.pain) {
        painDays++;
        if (!isCoach && e.pain_vas !== null && e.pain_vas !== undefined && Number.isFinite(Number(e.pain_vas))) {
          maxVas = maxVas === null ? Number(e.pain_vas) : Math.max(maxVas, Number(e.pain_vas));
        }
        if (!isCoach && Array.isArray(e.pain_locations)) {
          for (const loc of e.pain_locations) {
            if (loc) locations.add(loc);
          }
        }
      }
      if (e.illness) illnessDays++;
    }

    const filledDays = pEntries.length;
    const rowCompliancePct =
      daysCount > 0 ? Math.min(100, Math.round((filledDays / daysCount) * 100)) : 0;

    return {
      playerId: p.id,
      playerName: `${p.last_name} ${p.first_name}`.trim(),
      teamName: p.teamName || "Академія",
      position: p.position || "—",
      filledDays,
      totalDays: daysCount,
      compliancePct: rowCompliancePct,
      playerSubmissions: pPlayer,
      parentSubmissions: pParent,
      greenDays: g,
      yellowDays: y,
      redDays: r,
      avgSleepQuality: roundOneDecimal(sq, filledDays),
      avgSleepHours: roundOneDecimal(sh, shCnt),
      avgFatigue: roundOneDecimal(fat, filledDays),
      avgSoreness: roundOneDecimal(sor, filledDays),
      avgStress: isCoach ? null : roundOneDecimal(str, strCnt),
      painDays,
      illnessDays,
      maxPainVas: isCoach ? null : maxVas,
      painLocations: isCoach ? [] : Array.from(locations),
    };
  });

  rows.sort((a, b) => {
    if (b.redDays !== a.redDays) return b.redDays - a.redDays;
    if (b.yellowDays !== a.yellowDays) return b.yellowDays - a.yellowDays;
    if (a.compliancePct !== b.compliancePct) return a.compliancePct - b.compliancePct;
    return a.playerName.localeCompare(b.playerName, "uk");
  });

  return {
    from,
    to,
    daysCount,
    expectedEntries,
    completedEntries,
    compliancePct,
    playerSubmissionsCount,
    parentSubmissionsCount,
    greenCount,
    yellowCount,
    redCount,
    avgSleepQuality: roundOneDecimal(sleepQSum, completedEntries),
    avgSleepHours: roundOneDecimal(sleepHSum, sleepHCount),
    avgFatigue: roundOneDecimal(fatigueSum, completedEntries),
    avgSoreness: roundOneDecimal(sorenessSum, completedEntries),
    avgStress: isCoach ? null : roundOneDecimal(stressSum, stressCount),
    painReportsCount,
    illnessReportsCount,
    dailyTrend,
    rows,
  };
}
