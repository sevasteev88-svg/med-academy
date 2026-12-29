import { createAdminClient } from "@/utils/supabase/admin";
import {
  buildPortalWellnessStatistics,
  type NormalizedWellnessRecord,
  type PortalStatsAudience,
  type PortalStatsPeriod,
  type PortalWellnessStatistics,
} from "@/lib/portal-statistics";
import { resolvePortalStatsDateRange } from "@/lib/portal-statistics-constants";
import {
  buildPortalActivityStatistics,
  type NormalizedActivityRecord,
  type NormalizedRsvpAbsence,
  type PortalActivityStatistics,
} from "@/lib/portal-activity-statistics";
import { normalizeWorkloadSessionRow } from "@/lib/workload-session-utils";
import {
  buildPortalGrowthStatistics,
  type NormalizedAnthropometryRecord,
  type PortalGrowthStatistics,
} from "@/lib/portal-growth-statistics";
import type { GrowthPhase } from "@/types/database";
import {
  buildPortalHealthStatistics,
  type NormalizedInjuryCase,
  type NormalizedRehabCheckinRecord,
  type PortalHealthStatistics,
} from "@/lib/portal-health-statistics";
import type { RtpPhaseNumber } from "@/types/rtp";
import {
  buildPlayerHabitBadges,
  buildPortalWearableStatistics,
  type NormalizedWearableRecord,
  type PlayerHabitBadge,
  type PortalWearableStatistics,
} from "@/lib/portal-insights-statistics";

function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function parseSurveyExtra(notes: unknown): Record<string, any> {
  if (typeof notes !== "string" || !notes.startsWith("{")) return {};
  try {
    const parsed = JSON.parse(notes);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function normalizeSource(raw: unknown, filledBy?: unknown): NormalizedWellnessRecord["source"] {
  if (filledBy === "parent" || raw === "parent_portal") return "parent_portal";
  if (raw === "kiosk") return "kiosk";
  if (raw === "staff") return "staff";
  return "player";
}

function computeReadinessFromScores(
  sleep: number | null,
  fatigue: number | null,
  soreness: number | null,
  stress: number | null
): "optimal" | "warning" | "risk" | null {
  if (sleep == null || fatigue == null || soreness == null) return null;
  const effectiveStress = stress ?? 4;
  const total = sleep + fatigue + soreness + effectiveStress;
  if (total < 12 || sleep === 1 || fatigue === 1 || soreness === 1) return "risk";
  if (total <= 15 || soreness === 2) return "warning";
  return "optimal";
}

export async function loadPlayerWellnessStatisticsServer(params: {
  clubId: string;
  playerId: string;
  today: string;
  playerAge: number;
  period: PortalStatsPeriod;
  audience: PortalStatsAudience;
}): Promise<PortalWellnessStatistics> {
  const { clubId, playerId, today, playerAge, period, audience } = params;
  const { dateFrom } = resolvePortalStatsDateRange(period, today);
  const streakLookback = addDaysIso(today, -120);
  const fetchFrom = dateFrom < streakLookback ? dateFrom : streakLookback;

  const admin = createAdminClient();

  const [entriesRes, surveysRes, clubRes] = await Promise.all([
    admin
      .from("wellness_entries")
      .select(
        "date, sleep_quality, fatigue, soreness, stress, sleep_hours, pain, pain_locations, illness, source"
      )
      .eq("player_id", playerId)
      .gte("date", fetchFrom)
      .lte("date", today)
      .order("date", { ascending: true }),
    admin
      .from("wellness_surveys")
      .select(
        "date, sleep_quality, fatigue_level, muscle_soreness, stress_level, soreness_location, readiness_status, notes, filled_by"
      )
      .eq("player_id", playerId)
      .gte("date", fetchFrom)
      .lte("date", today)
      .order("date", { ascending: true }),
    admin.from("clubs").select("settings").eq("id", clubId).maybeSingle(),
  ]);

  const byDate = new Map<string, NormalizedWellnessRecord>();

  // 1. Записи з wellness_surveys (містять extra JSON і filled_by)
  for (const row of (surveysRes.data || []) as any[]) {
    if (!row?.date) continue;
    const extra = parseSurveyExtra(row.notes);
    const sleepQuality =
      row.sleep_quality != null ? Number(row.sleep_quality) : null;
    const fatigue =
      row.fatigue_level != null ? Number(row.fatigue_level) : null;
    const soreness =
      row.muscle_soreness != null ? Number(row.muscle_soreness) : null;
    const stress =
      row.stress_level != null ? Number(row.stress_level) : null;
    const sleepHours =
      extra.sleep_hours != null && Number.isFinite(Number(extra.sleep_hours))
        ? Number(extra.sleep_hours)
        : null;

    const painLocations: string[] = Array.isArray(extra.pain_locations)
      ? extra.pain_locations
      : row.soreness_location
      ? [String(row.soreness_location)]
      : [];

    byDate.set(row.date, {
      date: row.date,
      sleepQuality,
      sleepHours,
      fatigue,
      soreness,
      stress,
      readinessStatus:
        (row.readiness_status as "optimal" | "warning" | "risk") ||
        computeReadinessFromScores(sleepQuality, fatigue, soreness, stress),
      pain: Boolean(extra.pain),
      painLocations,
      illness: Boolean(extra.illness),
      source: normalizeSource(extra.source, row.filled_by),
    });
  }

  // 2. Записи з wellness_entries (мержимо без втрати parent_portal source і sleep_hours)
  for (const row of (entriesRes.data || []) as any[]) {
    if (!row?.date) continue;
    const existing = byDate.get(row.date);
    const sleepQuality =
      row.sleep_quality != null
        ? Number(row.sleep_quality)
        : existing?.sleepQuality ?? null;
    const fatigue =
      row.fatigue != null ? Number(row.fatigue) : existing?.fatigue ?? null;
    const soreness =
      row.soreness != null ? Number(row.soreness) : existing?.soreness ?? null;
    const stress =
      row.stress != null ? Number(row.stress) : existing?.stress ?? null;
    const entrySleepHours =
      row.sleep_hours != null && Number.isFinite(Number(row.sleep_hours))
        ? Number(row.sleep_hours)
        : null;
    const sleepHours = entrySleepHours ?? existing?.sleepHours ?? null;

    const painLocations =
      Array.isArray(row.pain_locations) && row.pain_locations.length > 0
        ? row.pain_locations
        : existing?.painLocations || [];

    const source =
      existing?.source === "parent_portal"
        ? "parent_portal"
        : normalizeSource(row.source);

    byDate.set(row.date, {
      date: row.date,
      sleepQuality,
      sleepHours,
      fatigue,
      soreness,
      stress,
      readinessStatus:
        existing?.readinessStatus ||
        computeReadinessFromScores(sleepQuality, fatigue, soreness, stress),
      pain: Boolean(row.pain ?? existing?.pain),
      painLocations,
      illness: Boolean(row.illness ?? existing?.illness),
      source,
    });
  }

  // 3. Резервне сховище у clubs.settings.wellness_entries_store
  const store = ((clubRes.data as any)?.settings?.wellness_entries_store ||
    {}) as Record<string, any>;
  for (const item of Object.values(store)) {
    if (!item || item.player_id !== playerId || !item.date) continue;
    if (item.date < fetchFrom || item.date > today) continue;
    if (byDate.has(item.date)) continue;

    const sleepQuality =
      item.sleep_quality != null ? Number(item.sleep_quality) : null;
    const fatigue = item.fatigue != null ? Number(item.fatigue) : null;
    const soreness = item.soreness != null ? Number(item.soreness) : null;
    const stress = item.stress != null ? Number(item.stress) : null;
    const sleepHours =
      item.sleep_hours != null && Number.isFinite(Number(item.sleep_hours))
        ? Number(item.sleep_hours)
        : null;

    byDate.set(item.date, {
      date: item.date,
      sleepQuality,
      sleepHours,
      fatigue,
      soreness,
      stress,
      readinessStatus: computeReadinessFromScores(
        sleepQuality,
        fatigue,
        soreness,
        stress
      ),
      pain: Boolean(item.pain),
      painLocations: Array.isArray(item.pain_locations)
        ? item.pain_locations
        : [],
      illness: Boolean(item.illness),
      source: normalizeSource(item.source),
    });
  }

  return buildPortalWellnessStatistics({
    entries: Array.from(byDate.values()),
    period,
    today,
    playerAge,
    audience,
  });
}

export async function loadPlayerActivityStatisticsServer(params: {
  clubId: string;
  playerId: string;
  today: string;
  period: PortalStatsPeriod;
}): Promise<PortalActivityStatistics> {
  const { clubId, playerId, today, period } = params;
  const { dateFrom } = resolvePortalStatsDateRange(period, today);
  const weekFrom = addDaysIso(today, -6);
  const fetchFrom = dateFrom < weekFrom ? dateFrom : weekFrom;

  const admin = createAdminClient();

  const fetchWorkloadRows = async () => {
    const res = await admin
      .from("workload_sessions")
      .select("*")
      .eq("player_id", playerId)
      .gte("date", fetchFrom)
      .lte("date", today)
      .order("date", { ascending: true });

    if (!res.error) return (res.data || []) as any[];

    const fallbackRes = await admin
      .from("workload_sessions")
      .select("id, date, session_type, duration_minutes, rpe_score, notes")
      .eq("player_id", playerId)
      .gte("date", fetchFrom)
      .lte("date", today)
      .order("date", { ascending: true });

    return (fallbackRes.data || []) as any[];
  };

  const fetchRsvpRows = async () => {
    try {
      const res = await admin
        .from("training_rsvps")
        .select("date, status, absence_reason")
        .eq("player_id", playerId)
        .gte("date", fetchFrom)
        .lte("date", today);
      if (!res.error && res.data) {
        return res.data as any[];
      }
    } catch {}
    return [] as any[];
  };

  const [workloadRows, rsvpRows, clubRes] = await Promise.all([
    fetchWorkloadRows(),
    fetchRsvpRows(),
    admin.from("clubs").select("settings").eq("id", clubId).maybeSingle(),
  ]);

  const sessions: NormalizedActivityRecord[] = workloadRows.map((row) => {
    const norm = normalizeWorkloadSessionRow(row) as any;
    const duration = Math.max(0, Number(norm.duration_minutes) || 0);
    const playerRpe =
      norm.player_rpe != null && Number.isFinite(Number(norm.player_rpe))
        ? Number(norm.player_rpe)
        : null;
    const coachRpe =
      norm.coach_rpe != null && Number.isFinite(Number(norm.coach_rpe)) && Number(norm.coach_rpe) > 0
        ? Number(norm.coach_rpe)
        : null;
    const rawRpe =
      norm.rpe_score != null && Number.isFinite(Number(norm.rpe_score)) && Number(norm.rpe_score) > 0
        ? Number(norm.rpe_score)
        : null;

    return {
      id: String(norm.id || `${norm.date}_${norm.session_type}`),
      date: String(norm.date),
      sessionType: norm.session_type || "training_team",
      attendanceStatus: norm.attendance_status === "absent" ? "absent" : "present",
      absenceReason: norm.absence_reason ? String(norm.absence_reason) : null,
      durationMinutes: duration,
      playerRpe,
      effectiveRpe: playerRpe ?? coachRpe ?? rawRpe ?? null,
      sessionSource: norm.session_source || null,
    };
  });

  const rsvps: NormalizedRsvpAbsence[] = [];
  const seenRsvpDates = new Set<string>();
  for (const r of rsvpRows) {
    if (!r?.date) continue;
    seenRsvpDates.add(String(r.date));
    rsvps.push({
      date: String(r.date),
      status: r.status === "absent" ? "absent" : "attending",
      absenceReason: r.absence_reason ? String(r.absence_reason) : null,
    });
  }

  const fallbackRsvpMap = ((clubRes.data as any)?.settings?.training_rsvps ||
    {}) as Record<string, any>;
  for (const [key, item] of Object.entries(fallbackRsvpMap)) {
    if (!item || typeof item !== "object") continue;
    if (!key.startsWith(`${playerId}_`) && item.playerId !== playerId) continue;
    const d = String(item.date || "");
    if (!d || d < fetchFrom || d > today || seenRsvpDates.has(d)) continue;
    seenRsvpDates.add(d);
    rsvps.push({
      date: d,
      status: item.status === "absent" ? "absent" : "attending",
      absenceReason: item.absenceReason ? String(item.absenceReason) : null,
    });
  }

  return buildPortalActivityStatistics({
    sessions,
    rsvps,
    period,
    today,
  });
}

export async function loadPlayerGrowthStatisticsServer(params: {
  playerId: string;
  audience: PortalStatsAudience;
}): Promise<PortalGrowthStatistics> {
  const { playerId, audience } = params;
  const admin = createAdminClient();

  const [anthroRes, matRes] = await Promise.all([
    admin
      .from("anthropometry_logs")
      .select("id, date, height, weight")
      .eq("player_id", playerId)
      .order("date", { ascending: true }),
    admin
      .from("maturation_assessments")
      .select("anthropometry_log_id, growth_phase, height_velocity, created_at")
      .eq("player_id", playerId)
      .order("created_at", { ascending: false }),
  ]);

  const matByLogId = new Map<
    string,
    { growthPhase: GrowthPhase | null; heightVelocity: number | null }
  >();
  let fallbackGrowthPhase: GrowthPhase | null = null;

  for (const m of (matRes.data || []) as any[]) {
    const phase =
      m.growth_phase === "pre_phv" ||
      m.growth_phase === "phv" ||
      m.growth_phase === "post_phv"
        ? (m.growth_phase as GrowthPhase)
        : null;
    if (!fallbackGrowthPhase && phase) {
      fallbackGrowthPhase = phase;
    }
    if (m.anthropometry_log_id && !matByLogId.has(String(m.anthropometry_log_id))) {
      matByLogId.set(String(m.anthropometry_log_id), {
        growthPhase: phase,
        heightVelocity:
          m.height_velocity != null && Number.isFinite(Number(m.height_velocity))
            ? Number(m.height_velocity)
            : null,
      });
    }
  }

  const measurements: NormalizedAnthropometryRecord[] = (
    (anthroRes.data || []) as any[]
  ).map((a) => {
    const mat = matByLogId.get(String(a.id));
    return {
      id: String(a.id),
      date: String(a.date),
      height: Number(a.height),
      weight:
        audience === "player"
          ? null
          : a.weight != null && Number.isFinite(Number(a.weight))
          ? Number(a.weight)
          : null,
      growthPhase: mat?.growthPhase ?? null,
      heightVelocity: mat?.heightVelocity ?? null,
    };
  });

  return buildPortalGrowthStatistics({
    measurements,
    fallbackGrowthPhase,
    audience,
  });
}

export async function loadPlayerHealthStatisticsServer(params: {
  playerId: string;
  today: string;
}): Promise<PortalHealthStatistics> {
  const { playerId, today } = params;
  const admin = createAdminClient();

  const fetchInjuries = async () => {
    const res = await admin
      .from("injuries")
      .select(
        "id, date_of_injury, actual_return_date, expected_return_date, status, case_category, injury_type, location, days_missed, time_loss_days"
      )
      .eq("player_id", playerId)
      .order("date_of_injury", { ascending: false });

    if (!res.error) return (res.data || []) as any[];

    const fallbackRes = await admin
      .from("injuries")
      .select(
        "id, date_of_injury, actual_return_date, expected_return_date, status, injury_type, location, days_missed"
      )
      .eq("player_id", playerId)
      .order("date_of_injury", { ascending: false });

    return (fallbackRes.data || []) as any[];
  };

  const [injuriesRaw, screeningRes, checkinsRes, rtpLogsRes, parentLfkRes] =
    await Promise.all([
      fetchInjuries(),
      admin
        .from("player_screenings")
        .select("valid_until, date")
        .eq("player_id", playerId)
        .order("date", { ascending: false })
        .limit(1),
      admin
        .from("rehab_checkins")
        .select("date, injury_id, vas_score, data")
        .eq("player_id", playerId)
        .order("date", { ascending: true })
        .limit(90),
      admin
        .from("injury_logs")
        .select("injury_id, note, created_at")
        .like("note", "[RTP_PHASE]%")
        .order("created_at", { ascending: false })
        .limit(60),
      admin
        .from("parent_messages")
        .select("created_at")
        .eq("player_id", playerId)
        .eq("category", "lfk_done")
        .order("created_at", { ascending: false })
        .limit(60),
    ]);

  const playerInjuryIds = new Set(
    injuriesRaw.map((i) => String(i.id))
  );
  const rtpPhaseByInjury = new Map<string, RtpPhaseNumber>();

  for (const row of (rtpLogsRes.data || []) as any[]) {
    if (!row?.injury_id || !playerInjuryIds.has(String(row.injury_id))) continue;
    const injId = String(row.injury_id);
    if (rtpPhaseByInjury.has(injId)) continue;
    const note = String(row.note || "");
    if (note.startsWith("[RTP_PHASE] ")) {
      try {
        const parsed = JSON.parse(note.replace("[RTP_PHASE] ", ""));
        const ph = Number(parsed?.phase);
        if (ph >= 1 && ph <= 5) {
          rtpPhaseByInjury.set(injId, ph as RtpPhaseNumber);
        }
      } catch {}
    }
  }

  const injuries: NormalizedInjuryCase[] = injuriesRaw.map((inj) => {
    const rawCat = inj.case_category;
    const caseCategory: "injury" | "illness" =
      rawCat === "illness" ? "illness" : "injury";

    const rawStatus = String(inj.status || "active");
    const status: "active" | "rehabilitation" | "closed" =
      rawStatus === "closed"
        ? "closed"
        : rawStatus === "rehabilitation"
        ? "rehabilitation"
        : "active";

    return {
      id: String(inj.id),
      dateOfInjury: String(inj.date_of_injury),
      actualReturnDate: inj.actual_return_date
        ? String(inj.actual_return_date)
        : null,
      expectedReturnDate: inj.expected_return_date
        ? String(inj.expected_return_date)
        : null,
      status,
      caseCategory,
      injuryType: inj.injury_type ? String(inj.injury_type) : null,
      location: inj.location ? String(inj.location) : null,
      daysMissed:
        inj.days_missed != null && Number.isFinite(Number(inj.days_missed))
          ? Number(inj.days_missed)
          : null,
      timeLossDays:
        inj.time_loss_days != null && Number.isFinite(Number(inj.time_loss_days))
          ? Number(inj.time_loss_days)
          : null,
      currentRtpPhase: rtpPhaseByInjury.get(String(inj.id)) ?? null,
    };
  });

  const rehabCheckins: NormalizedRehabCheckinRecord[] = (
    (checkinsRes.data || []) as any[]
  ).map((row) => {
    const data = (row.data || {}) as Record<string, any>;
    const exComp = data.exercises_completed;
    const exercisesCompleted =
      exComp === "full" || exComp === "partial" || exComp === "none"
        ? exComp
        : null;

    const feedback = Array.isArray(data.exercise_feedback)
      ? data.exercise_feedback
      : null;
    const totalCount = feedback ? feedback.length : null;
    const completedCount = feedback
      ? feedback.filter((f: any) => Boolean(f?.completed)).length
      : null;

    return {
      date: String(row.date),
      injuryId: row.injury_id ? String(row.injury_id) : null,
      vasScore:
        row.vas_score != null && Number.isFinite(Number(row.vas_score))
          ? Number(row.vas_score)
          : null,
      exercisesCompleted,
      completedCount,
      totalCount,
    };
  });

  const parentLfkDoneDates: string[] = (
    (parentLfkRes.data || []) as Array<{ created_at?: string | null }>
  )
    .map((m) => (m.created_at ? String(m.created_at).slice(0, 10) : ""))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));

  const screeningValidUntil =
    (screeningRes.data?.[0] as any)?.valid_until ?? null;

  return buildPortalHealthStatistics({
    injuries,
    rehabCheckins,
    parentLfkDoneDates,
    screeningValidUntil,
    today,
  });
}

export async function loadPlayerWearableStatisticsServer(params: {
  playerId: string;
  today: string;
}): Promise<PortalWearableStatistics> {
  const { playerId, today } = params;
  const { dateFrom } = resolvePortalStatsDateRange("30d", today);
  const admin = createAdminClient();

  const fetchWearablesTable = async () => {
    try {
      const res = await admin
        .from("wearable_entries")
        .select(
          "date, device_type, resting_hr_bpm, hrv_ms, sleep_duration_min, device_score, device_score_name"
        )
        .eq("player_id", playerId)
        .gte("date", dateFrom)
        .lte("date", today)
        .order("date", { ascending: true });
      if (!res.error && res.data) return res.data as any[];
    } catch {}
    return [] as any[];
  };

  const [wearableRows, checkinRows] = await Promise.all([
    fetchWearablesTable(),
    admin
      .from("rehab_checkins")
      .select("date, data")
      .eq("player_id", playerId)
      .gte("date", dateFrom)
      .lte("date", today)
      .order("date", { ascending: true }),
  ]);

  const byDate = new Map<string, NormalizedWearableRecord>();

  // Fallback з rehab_checkins.data.wearable_data
  for (const row of (checkinRows.data || []) as any[]) {
    if (!row?.date) continue;
    const wd = (row.data as any)?.wearable_data;
    if (!wd || typeof wd !== "object") continue;

    byDate.set(String(row.date), {
      date: String(row.date),
      deviceType: wd.device_type ? String(wd.device_type) : null,
      restingHrBpm:
        wd.resting_hr != null && Number.isFinite(Number(wd.resting_hr))
          ? Number(wd.resting_hr)
          : null,
      hrvMs:
        wd.hrv_rmssd != null && Number.isFinite(Number(wd.hrv_rmssd))
          ? Number(wd.hrv_rmssd)
          : null,
      sleepHours:
        wd.sleep_duration_hours != null &&
        Number.isFinite(Number(wd.sleep_duration_hours))
          ? Number(wd.sleep_duration_hours)
          : null,
      deviceScore:
        wd.recovery_score != null && Number.isFinite(Number(wd.recovery_score))
          ? Number(wd.recovery_score)
          : null,
      deviceScoreName: null,
    });
  }

  // Основна таблиця wearable_entries має пріоритет
  for (const row of wearableRows) {
    if (!row?.date) continue;
    const sleepMin =
      row.sleep_duration_min != null &&
      Number.isFinite(Number(row.sleep_duration_min))
        ? Number(row.sleep_duration_min)
        : null;
    byDate.set(String(row.date), {
      date: String(row.date),
      deviceType: row.device_type ? String(row.device_type) : null,
      restingHrBpm:
        row.resting_hr_bpm != null && Number.isFinite(Number(row.resting_hr_bpm))
          ? Number(row.resting_hr_bpm)
          : null,
      hrvMs:
        row.hrv_ms != null && Number.isFinite(Number(row.hrv_ms))
          ? Number(row.hrv_ms)
          : null,
      sleepHours:
        sleepMin !== null && sleepMin > 0
          ? Math.round((sleepMin / 60) * 10) / 10
          : null,
      deviceScore:
        row.device_score != null && Number.isFinite(Number(row.device_score))
          ? Number(row.device_score)
          : null,
      deviceScoreName: row.device_score_name ? String(row.device_score_name) : null,
    });
  }

  return buildPortalWearableStatistics({
    entries: Array.from(byDate.values()),
    today,
  });
}

export async function loadPlayerHabitBadgesServer(params: {
  clubId: string;
  playerId: string;
  today: string;
  playerAge: number;
  healthStats: PortalHealthStatistics;
}): Promise<PlayerHabitBadge[]> {
  const [wellness30d, activity30d] = await Promise.all([
    loadPlayerWellnessStatisticsServer({
      clubId: params.clubId,
      playerId: params.playerId,
      today: params.today,
      playerAge: params.playerAge,
      period: "30d",
      audience: "player",
    }),
    loadPlayerActivityStatisticsServer({
      clubId: params.clubId,
      playerId: params.playerId,
      today: params.today,
      period: "30d",
    }),
  ]);

  return buildPlayerHabitBadges({
    streakDays: wellness30d.streakDays,
    ratedSessions30d: activity30d.ratedSessionsCount,
    sleepNormDays30d: wellness30d.sleepNormDaysCount,
    sleepNormMinHours: wellness30d.sleepNorm.minHours,
    lfkCompletedDays: params.healthStats.recoveryJourney?.lfkCompletedDays ?? 0,
    hasRecoveryContext: Boolean(params.healthStats.recoveryJourney),
  });
}
