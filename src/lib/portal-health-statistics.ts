/**
 * Чистий модуль розрахунку статистики доступності за сезон, медогляду
 * та «Шляху до повернення» при травмах (Етап 4).
 * Не містить клінічних кодів (OSIICS/MLG-R/BAMIC) та внутрішніх нотаток.
 */

import { RTP_PHASES, type RtpPhaseNumber } from "../types/rtp.ts";
import { LOCATION_UA } from "./dictionaries.ts";
import { resolvePortalStatsDateRange } from "./portal-statistics-constants.ts";

export interface NormalizedInjuryCase {
  id: string;
  dateOfInjury: string; // YYYY-MM-DD
  actualReturnDate: string | null;
  expectedReturnDate: string | null;
  status: "active" | "rehabilitation" | "closed";
  caseCategory: "injury" | "illness";
  injuryType: string | null;
  location: string | null;
  daysMissed: number | null;
  timeLossDays: number | null;
  currentRtpPhase: RtpPhaseNumber | null;
}

export interface NormalizedRehabCheckinRecord {
  date: string; // YYYY-MM-DD
  injuryId: string | null;
  vasScore: number | null;
  exercisesCompleted: "full" | "partial" | "none" | null;
  completedCount: number | null;
  totalCount: number | null;
}

export interface SeasonCaseTimelineItem {
  id: string;
  dateOfInjury: string;
  endDate: string | null;
  caseCategory: "injury" | "illness";
  label: string;
  status: "active" | "rehabilitation" | "closed";
  statusLabel: string;
  daysMissed: number | null;
}

export interface VasTrendPoint {
  date: string;
  label: string; // DD.MM
  vasScore: number;
}

export interface ActiveRecoveryJourney {
  injuryId: string;
  label: string;
  isActive: boolean;
  dateOfInjury: string;
  currentRtpPhase: RtpPhaseNumber;
  phaseTitle: string;
  phaseShortTitle: string;
  phaseTagline: string;
  progressPct: number;
  returnEstimateLabel: string;
  vasPoints: VasTrendPoint[];
  initialVas: number | null;
  latestVas: number | null;
  vasDelta: number | null;
  lfkCompletedDays: number;
  lfkFullDays: number;
  lfkTrackedDays: number;
  lfkAdherencePct: number | null;
}

export interface ScreeningCountdown {
  status: "valid" | "expiring_soon" | "expired" | "missing";
  validUntil: string | null;
  daysLeft: number | null;
}

export interface PortalHealthStatistics {
  seasonDateFrom: string;
  seasonDateTo: string;
  seasonTotalDays: number;
  unavailableDaysInSeason: number;
  availableDaysInSeason: number;
  availabilityPct: number;
  injuriesCountInSeason: number;
  illnessesCountInSeason: number;
  screening: ScreeningCountdown;
  seasonTimeline: SeasonCaseTimelineItem[];
  recoveryJourney: ActiveRecoveryJourney | null;
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function diffDays(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = toIso.split("-").map(Number);
  const fromMs = Date.UTC(fy, (fm || 1) - 1, fd || 1);
  const toMs = Date.UTC(ty, (tm || 1) - 1, td || 1);
  return Math.floor((toMs - fromMs) / 86400000);
}

function formatShortDateLabel(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}`;
}

function formatCaseLabel(c: NormalizedInjuryCase): string {
  if (c.caseCategory === "illness") {
    return "Хвороба / нездужання";
  }
  const loc = c.location ? LOCATION_UA[c.location] : null;
  if (loc && loc !== "Інше") {
    return `Травма: ${loc}`;
  }
  return "Травма / відновлення";
}

function formatStatusLabel(status: NormalizedInjuryCase["status"]): string {
  if (status === "active") return "Активний випадок";
  if (status === "rehabilitation") return "Реабілітація";
  return "Відновлено";
}

function formatReturnEstimate(
  phase: RtpPhaseNumber,
  expectedReturnDate: string | null,
  today: string,
  isActive: boolean
): string {
  if (!isActive) return "Повернувся до занять";
  if (phase === 1 || !expectedReturnDate) {
    return "Термін повернення уточнює лікар";
  }
  const diff = diffDays(today, expectedReturnDate);
  if (diff <= 0) {
    return "Термін повернення уточнює лікар";
  }
  return `~${diff} дн.`;
}

function computeScreeningCountdown(
  validUntil: string | null | undefined,
  today: string
): ScreeningCountdown {
  if (!validUntil || !/^\d{4}-\d{2}-\d{2}/.test(validUntil)) {
    return { status: "missing", validUntil: null, daysLeft: null };
  }
  const cleanDate = validUntil.slice(0, 10);
  const daysLeft = diffDays(today, cleanDate);
  if (daysLeft < 0) {
    return { status: "expired", validUntil: cleanDate, daysLeft };
  }
  if (daysLeft <= 30) {
    return { status: "expiring_soon", validUntil: cleanDate, daysLeft };
  }
  return { status: "valid", validUntil: cleanDate, daysLeft };
}

export function buildPortalHealthStatistics(params: {
  injuries: NormalizedInjuryCase[];
  rehabCheckins?: NormalizedRehabCheckinRecord[];
  parentLfkDoneDates?: string[];
  screeningValidUntil?: string | null;
  today: string;
}): PortalHealthStatistics {
  const {
    injuries,
    rehabCheckins = [],
    parentLfkDoneDates = [],
    screeningValidUntil = null,
    today,
  } = params;

  const {
    dateFrom: seasonDateFrom,
    dateTo: seasonDateTo,
    totalDays: seasonTotalDays,
  } = resolvePortalStatsDateRange("season", today);

  const unavailableDates = new Set<string>();
  const seasonTimeline: SeasonCaseTimelineItem[] = [];
  let injuriesCountInSeason = 0;
  let illnessesCountInSeason = 0;

  const sortedInjuries = [...injuries]
    .filter((i) => Boolean(i?.dateOfInjury) && i.dateOfInjury <= today)
    .sort((a, b) => b.dateOfInjury.localeCompare(a.dateOfInjury));

  for (const inj of sortedInjuries) {
    const isActive = inj.status === "active" || inj.status === "rehabilitation";
    let rawEnd: string | null = null;
    const rawDays = inj.timeLossDays ?? inj.daysMissed;

    if (isActive) {
      rawEnd = today;
    } else if (inj.actualReturnDate && inj.actualReturnDate >= inj.dateOfInjury) {
      rawEnd = inj.actualReturnDate > today ? today : inj.actualReturnDate;
    } else if (rawDays != null && rawDays > 0) {
      const calcEnd = addDaysIso(inj.dateOfInjury, rawDays - 1);
      rawEnd = calcEnd > today ? today : calcEnd;
    }

    // Перетин з сезоном для хронології та підрахунку недоступних днів
    const effectiveEndForTimeline = rawEnd || inj.dateOfInjury;
    const overlapsSeason = effectiveEndForTimeline >= seasonDateFrom;

    if (overlapsSeason) {
      if (inj.caseCategory === "illness") {
        illnessesCountInSeason++;
      } else {
        injuriesCountInSeason++;
      }

      const computedDays =
        rawDays != null && rawDays > 0
          ? rawDays
          : rawEnd
          ? Math.max(1, diffDays(inj.dateOfInjury, rawEnd) + 1)
          : null;

      seasonTimeline.push({
        id: inj.id,
        dateOfInjury: inj.dateOfInjury,
        endDate: isActive ? null : rawEnd,
        caseCategory: inj.caseCategory,
        label: formatCaseLabel(inj),
        status: inj.status,
        statusLabel: formatStatusLabel(inj.status),
        daysMissed: computedDays,
      });
    }

    if (rawEnd) {
      const start = inj.dateOfInjury < seasonDateFrom ? seasonDateFrom : inj.dateOfInjury;
      const end = rawEnd > seasonDateTo ? seasonDateTo : rawEnd;
      if (start <= end) {
        const span = Math.min(366, diffDays(start, end) + 1);
        for (let d = 0; d < span; d++) {
          unavailableDates.add(addDaysIso(start, d));
        }
      }
    }
  }

  const unavailableDaysInSeason = Math.min(seasonTotalDays, unavailableDates.size);
  const availableDaysInSeason = Math.max(0, seasonTotalDays - unavailableDaysInSeason);
  const availabilityPct = Math.round((availableDaysInSeason / seasonTotalDays) * 100);

  const screening = computeScreeningCountdown(screeningValidUntil, today);

  // Побудова «Шляху до повернення» для активної травми (або недавньої закритої з чекінами)
  const injuryOnly = sortedInjuries.filter((i) => i.caseCategory !== "illness");
  const activeInjury =
    injuryOnly.find(
      (i) => i.status === "active" || i.status === "rehabilitation"
    ) || null;

  let targetInjury: NormalizedInjuryCase | null = activeInjury;
  if (!targetInjury) {
    const recentCutoff = addDaysIso(today, -60);
    const recentClosed = injuryOnly.find(
      (i) => i.status === "closed" && i.dateOfInjury >= recentCutoff
    );
    if (recentClosed) {
      const hasRelevantCheckins = rehabCheckins.some(
        (c) =>
          (c.injuryId === recentClosed.id ||
            (!c.injuryId && c.date >= recentClosed.dateOfInjury)) &&
          (c.vasScore != null || c.exercisesCompleted != null || (c.totalCount ?? 0) > 0)
      );
      if (hasRelevantCheckins) {
        targetInjury = recentClosed;
      }
    }
  }

  let recoveryJourney: ActiveRecoveryJourney | null = null;
  if (targetInjury) {
    const isActive =
      targetInjury.status === "active" || targetInjury.status === "rehabilitation";
    const phase: RtpPhaseNumber =
      targetInjury.currentRtpPhase ?? (isActive ? 1 : 5);
    const phaseCfg = RTP_PHASES[phase] || RTP_PHASES[1];

    const matchingCheckins = rehabCheckins
      .filter(
        (c) =>
          c.date >= targetInjury!.dateOfInjury &&
          c.date <= today &&
          (c.injuryId === targetInjury!.id || !c.injuryId)
      )
      .sort((a, b) => a.date.localeCompare(b.date));

    // Дедуплікуємо VAS за датою (останній запис дня)
    const vasByDate = new Map<string, number>();
    const lfkDayStatus = new Map<string, "full" | "partial" | "none">();

    for (const chk of matchingCheckins) {
      if (
        chk.vasScore != null &&
        Number.isFinite(chk.vasScore) &&
        chk.vasScore >= 0 &&
        chk.vasScore <= 10
      ) {
        vasByDate.set(chk.date, chk.vasScore);
      }

      let exStatus = chk.exercisesCompleted;
      if (!exStatus && chk.totalCount != null && chk.totalCount > 0) {
        const done = chk.completedCount ?? 0;
        exStatus = done >= chk.totalCount ? "full" : done > 0 ? "partial" : "none";
      }
      if (exStatus) {
        const prev = lfkDayStatus.get(chk.date);
        const rank = { none: 0, partial: 1, full: 2 };
        if (!prev || rank[exStatus] > rank[prev]) {
          lfkDayStatus.set(chk.date, exStatus);
        }
      }
    }

    for (const d of parentLfkDoneDates) {
      if (d >= targetInjury.dateOfInjury && d <= today && !lfkDayStatus.has(d)) {
        lfkDayStatus.set(d, "full");
      }
    }

    const vasPoints: VasTrendPoint[] = Array.from(vasByDate.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, vasScore]) => ({
        date,
        label: formatShortDateLabel(date),
        vasScore,
      }));

    const initialVas = vasPoints.length > 0 ? vasPoints[0].vasScore : null;
    const latestVas =
      vasPoints.length > 0 ? vasPoints[vasPoints.length - 1].vasScore : null;
    const vasDelta =
      initialVas !== null && latestVas !== null ? latestVas - initialVas : null;

    let lfkCompletedDays = 0;
    let lfkFullDays = 0;
    for (const st of lfkDayStatus.values()) {
      if (st === "full") {
        lfkFullDays++;
        lfkCompletedDays++;
      } else if (st === "partial") {
        lfkCompletedDays++;
      }
    }
    const lfkTrackedDays = lfkDayStatus.size;
    const lfkAdherencePct =
      lfkTrackedDays > 0
        ? Math.round((lfkCompletedDays / lfkTrackedDays) * 100)
        : null;

    recoveryJourney = {
      injuryId: targetInjury.id,
      label: formatCaseLabel(targetInjury),
      isActive,
      dateOfInjury: targetInjury.dateOfInjury,
      currentRtpPhase: phase,
      phaseTitle: phaseCfg.title,
      phaseShortTitle: phaseCfg.shortTitle,
      phaseTagline: phaseCfg.tagline,
      progressPct: phase * 20,
      returnEstimateLabel: formatReturnEstimate(
        phase,
        targetInjury.expectedReturnDate,
        today,
        isActive
      ),
      vasPoints,
      initialVas,
      latestVas,
      vasDelta,
      lfkCompletedDays,
      lfkFullDays,
      lfkTrackedDays,
      lfkAdherencePct,
    };
  }

  return {
    seasonDateFrom,
    seasonDateTo,
    seasonTotalDays,
    unavailableDaysInSeason,
    availableDaysInSeason,
    availabilityPct,
    injuriesCountInSeason,
    illnessesCountInSeason,
    screening,
    seasonTimeline,
    recoveryJourney,
  };
}
