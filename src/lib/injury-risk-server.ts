import { createAdminClient } from "@/utils/supabase/admin";
import { getClubDate, getClubTimezone } from "@/lib/club-timezone";
import { getPlayersConsentStatusBatch } from "@/lib/consents";
import { normalizeWorkloadSessionRow } from "@/lib/workload-session-utils";
import {
  evaluatePlayerInjuryRisk,
  type PlayerInjuryRiskAssessment,
  type RiskActiveInjuryInput,
  type RiskMaturationInput,
  type RiskWellnessEntryInput,
  type RiskWorkloadSessionInput,
} from "@/lib/injury-risk-engine";
import type { WearableEntry } from "@/types/wearables";
import type { ReadinessThresholds } from "@/lib/readiness-constants";

function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function isMissingSnapshotsTableError(err: any): boolean {
  const msg = String(err?.message || "").toLowerCase();
  const code = String(err?.code || "");
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table") ||
    msg.includes("player_daily_risk_snapshots")
  );
}

function mergeWellnessRecord(
  base: RiskWellnessEntryInput | undefined,
  incoming: Partial<RiskWellnessEntryInput> & { date: string }
): RiskWellnessEntryInput {
  if (!base) {
    return {
      date: incoming.date,
      sleep_quality: Number(incoming.sleep_quality ?? 3),
      fatigue: Number(incoming.fatigue ?? 3),
      soreness: Number(incoming.soreness ?? 3),
      pain: Boolean(incoming.pain),
      pain_vas: incoming.pain_vas ?? null,
      illness: Boolean(incoming.illness),
      pain_locations: incoming.pain_locations ?? null,
    };
  }
  return {
    date: base.date,
    sleep_quality: Number(base.sleep_quality ?? incoming.sleep_quality ?? 3),
    fatigue: Number(base.fatigue ?? incoming.fatigue ?? 3),
    soreness: Number(base.soreness ?? incoming.soreness ?? 3),
    pain: Boolean(base.pain || incoming.pain),
    pain_vas: base.pain_vas ?? incoming.pain_vas ?? null,
    illness: Boolean(base.illness || incoming.illness),
    pain_locations:
      base.pain_locations && base.pain_locations.length > 0
        ? base.pain_locations
        : incoming.pain_locations ?? null,
  };
}

export interface ComputeClubInjuryRisksResult {
  clubId: string;
  clubName: string;
  todayDate: string;
  assessments: PlayerInjuryRiskAssessment[];
  activeInjuries: Array<RiskActiveInjuryInput & { player_id: string }>;
  clubSettings: Record<string, any>;
}

/**
 * Батч-розрахунок ризиків травм по клубу або вибраних командах/гравцях (без N+1 запитів).
 * Викликається лише на сервері після перевірки прав доступу або з захищеного cron.
 */
export async function computeClubInjuryRisks(params: {
  clubId: string;
  targetDate?: string;
  teamIds?: string[];
  playerIds?: string[];
}): Promise<ComputeClubInjuryRisksResult> {
  const supabase = createAdminClient();
  const timezone = await getClubTimezone(params.clubId);
  const todayDate = params.targetDate || getClubDate(timezone);
  const d28Ago = shiftIsoDate(todayDate, -27);
  const d60Ago = shiftIsoDate(todayDate, -59);

  let playersQuery = supabase
    .from("players")
    .select(
      "id, first_name, last_name, position, team_id, date_of_birth, teams ( id, name )"
    )
    .eq("club_id", params.clubId)
    .is("archived_at", null)
    .order("last_name", { ascending: true });

  if (params.teamIds && params.teamIds.length > 0) {
    playersQuery = playersQuery.in("team_id", params.teamIds);
  }
  if (params.playerIds && params.playerIds.length > 0) {
    playersQuery = playersQuery.in("id", params.playerIds);
  }

  const [{ data: playersRaw }, { data: clubRow }] = await Promise.all([
    playersQuery,
    supabase
      .from("clubs")
      .select("id, name, settings")
      .eq("id", params.clubId)
      .maybeSingle(),
  ]);

  const players = (playersRaw || []) as any[];
  const clubName = String((clubRow as any)?.name || "Академія");
  const clubSettings = ((clubRow as any)?.settings || {}) as Record<string, any>;
  const readinessThresholds = (clubSettings.readiness_config?.thresholds ||
    null) as Partial<ReadinessThresholds> | null;

  if (players.length === 0) {
    return {
      clubId: params.clubId,
      clubName,
      todayDate,
      assessments: [],
      activeInjuries: [],
      clubSettings,
    };
  }

  const playerIds = players.map((p) => p.id);
  const dobMap = new Map<string, string>();
  for (const p of players) {
    if (p.date_of_birth) dobMap.set(p.id, p.date_of_birth);
  }

  const [
    workloadRes,
    wearablesRes,
    wellnessEntriesRes,
    wellnessSurveysRes,
    injuriesRes,
    maturationRes,
    wearablesConsentMap,
    gpsConsentMap,
  ] = await Promise.all([
    supabase
      .from("workload_sessions")
      .select("*")
      .in("player_id", playerIds)
      .gte("date", d60Ago)
      .lte("date", todayDate)
      .order("date", { ascending: false }),
    supabase
      .from("wearable_entries")
      .select("*")
      .in("player_id", playerIds)
      .gte("date", d28Ago)
      .lte("date", todayDate)
      .order("date", { ascending: true }),
    supabase
      .from("wellness_entries")
      .select(
        "player_id, date, sleep_quality, fatigue, soreness, pain, pain_vas, illness, pain_locations"
      )
      .in("player_id", playerIds)
      .gte("date", d28Ago)
      .lte("date", todayDate),
    supabase
      .from("wellness_surveys")
      .select(
        "player_id, date, sleep_quality, fatigue_level, muscle_soreness, soreness_location, notes"
      )
      .in("player_id", playerIds)
      .gte("date", d28Ago)
      .lte("date", todayDate),
    supabase
      .from("injuries")
      .select(
        "id, player_id, status, location, injury_type, vas_score, expected_return_date"
      )
      .eq("club_id", params.clubId)
      .in("player_id", playerIds)
      .in("status", ["active", "rehabilitation"]),
    supabase
      .from("maturation_assessments")
      .select("player_id, risk_zone, growth_phase, created_at")
      .eq("club_id", params.clubId)
      .in("player_id", playerIds)
      .order("created_at", { ascending: false })
      .limit(500),
    getPlayersConsentStatusBatch({
      playerIds,
      clubId: params.clubId,
      scope: "wearables",
      playerDobMap: dobMap,
    }),
    getPlayersConsentStatusBatch({
      playerIds,
      clubId: params.clubId,
      scope: "gps",
      playerDobMap: dobMap,
    }),
  ]);

  // Групуємо навантаження по гравцю
  const workloadByPlayer = new Map<string, RiskWorkloadSessionInput[]>();
  for (const row of workloadRes.data || []) {
    const norm = normalizeWorkloadSessionRow(row);
    const pid = String(norm.player_id || "");
    if (!pid) continue;
    const list = workloadByPlayer.get(pid) || [];
    list.push({
      date: norm.date,
      workload_au: Number(norm.workload_au || 0),
      attendance_status: norm.attendance_status,
      coach_rpe: norm.coach_rpe ?? null,
      player_rpe: norm.player_rpe ?? null,
      created_at: norm.created_at ?? null,
    });
    workloadByPlayer.set(pid, list);
  }

  // Групуємо wearables по гравцю
  const wearablesByPlayer = new Map<string, WearableEntry[]>();
  for (const row of (wearablesRes.data || []) as WearableEntry[]) {
    const list = wearablesByPlayer.get(row.player_id) || [];
    list.push(row);
    wearablesByPlayer.set(row.player_id, list);
  }

  // Мерджимо wellness_entries + wellness_surveys + clubs.settings.wellness_entries_store
  const wellnessByPlayerDate = new Map<string, Map<string, RiskWellnessEntryInput>>();
  const upsertWellness = (pid: string, rec: Partial<RiskWellnessEntryInput> & { date: string }) => {
    if (!pid || !rec.date) return;
    const d = rec.date.slice(0, 10);
    if (d < d28Ago || d > todayDate) return;
    let pMap = wellnessByPlayerDate.get(pid);
    if (!pMap) {
      pMap = new Map<string, RiskWellnessEntryInput>();
      wellnessByPlayerDate.set(pid, pMap);
    }
    pMap.set(d, mergeWellnessRecord(pMap.get(d), { ...rec, date: d }));
  };

  for (const w of wellnessEntriesRes.data || []) {
    upsertWellness(w.player_id, w as any);
  }

  for (const s of wellnessSurveysRes.data || []) {
    let extra: any = {};
    if (s.notes && typeof s.notes === "string" && s.notes.startsWith("{")) {
      try {
        extra = JSON.parse(s.notes);
      } catch {}
    }
    upsertWellness(s.player_id, {
      date: s.date,
      sleep_quality: s.sleep_quality,
      fatigue: s.fatigue_level,
      soreness: s.muscle_soreness,
      pain: Boolean(extra.pain),
      pain_vas: extra.pain_vas ?? null,
      illness: Boolean(extra.illness),
      pain_locations:
        extra.pain_locations || (s.soreness_location ? [s.soreness_location] : null),
    });
  }

  const storedMap = (clubSettings.wellness_entries_store || {}) as Record<string, any>;
  for (const entry of Object.values(storedMap)) {
    if (entry?.player_id && entry?.date) {
      upsertWellness(entry.player_id, entry);
    }
  }

  // Групуємо активні травми
  const activeInjuries = ((injuriesRes.data || []) as any[]).map((inj) => ({
    id: inj.id,
    player_id: inj.player_id,
    status: inj.status,
    location: inj.location ?? null,
    injury_type: inj.injury_type ?? null,
    vas_score: inj.vas_score ?? null,
    expected_return_date: inj.expected_return_date ?? null,
  }));

  const injuriesByPlayer = new Map<string, RiskActiveInjuryInput[]>();
  for (const inj of activeInjuries) {
    const list = injuriesByPlayer.get(inj.player_id) || [];
    list.push(inj);
    injuriesByPlayer.set(inj.player_id, list);
  }

  // Останній статус PHV по гравцю
  const maturationByPlayer = new Map<string, RiskMaturationInput>();
  for (const m of maturationRes.data || []) {
    if (!maturationByPlayer.has(m.player_id)) {
      maturationByPlayer.set(m.player_id, {
        riskZone: m.risk_zone,
        growthPhase: m.growth_phase,
      });
    }
  }

  const assessments: PlayerInjuryRiskAssessment[] = players.map((p) => {
    const wearAllowed = wearablesConsentMap.get(p.id)?.allowed ?? true;
    const gpsAllowed = gpsConsentMap.get(p.id)?.allowed ?? true;
    const playerName = `${p.last_name || ""} ${p.first_name || ""}`.trim() || "Гравець";
    const pWellnessMap = wellnessByPlayerDate.get(p.id);

    return evaluatePlayerInjuryRisk({
      playerId: p.id,
      playerName,
      teamId: p.team_id ?? null,
      teamName: p.teams?.name || "Команда",
      position: p.position || "—",
      todayDate,
      workloadSessions: gpsAllowed ? workloadByPlayer.get(p.id) || [] : [],
      wearableEntries: wearAllowed ? wearablesByPlayer.get(p.id) || [] : [],
      wellnessEntries: pWellnessMap ? Array.from(pWellnessMap.values()) : [],
      maturation: maturationByPlayer.get(p.id) || null,
      activeInjuries: injuriesByPlayer.get(p.id) || [],
      readinessThresholds,
    });
  });

  return {
    clubId: params.clubId,
    clubName,
    todayDate,
    assessments,
    activeInjuries,
    clubSettings,
  };
}

/**
 * Зберігає/оновлює щоденні знімки ризику в таблицю player_daily_risk_snapshots.
 * Має graceful fallback, якщо SQL-міграцію ще не застосовано в БД.
 */
export async function persistDailyRiskSnapshotsInternal(params: {
  clubId: string;
  snapshotDate: string;
  assessments: PlayerInjuryRiskAssessment[];
  aiSummary?: string | null;
}): Promise<{ persisted: boolean; count: number; reason?: string }> {
  if (!params.assessments || params.assessments.length === 0) {
    return { persisted: true, count: 0 };
  }

  try {
    const supabase = createAdminClient();
    const nowIso = new Date().toISOString();

    const rows = params.assessments.map((a) => ({
      club_id: params.clubId,
      player_id: a.playerId,
      snapshot_date: params.snapshotDate,
      risk_level: a.riskLevel,
      signals_count: a.signals.length,
      critical_count: a.criticalCount,
      warning_count: a.warningCount,
      signals_json: a.signals,
      metrics_json: a.metrics,
      data_coverage_json: a.dataCoverage,
      ...(params.aiSummary !== undefined ? { ai_summary: params.aiSummary } : {}),
      computed_at: nowIso,
      updated_at: nowIso,
    }));

    const { error } = await supabase
      .from("player_daily_risk_snapshots")
      .upsert(rows as any[], { onConflict: "player_id,snapshot_date" });

    if (error) {
      if (isMissingSnapshotsTableError(error)) {
        return { persisted: false, count: 0, reason: "table_not_migrated" };
      }
      console.warn("[persistDailyRiskSnapshotsInternal] upsert error:", error.message);
      return { persisted: false, count: 0, reason: error.message };
    }

    return { persisted: true, count: rows.length };
  } catch (err: any) {
    if (isMissingSnapshotsTableError(err)) {
      return { persisted: false, count: 0, reason: "table_not_migrated" };
    }
    return { persisted: false, count: 0, reason: err?.message || "unknown_error" };
  }
}

export interface PlayerDailyRiskSnapshotRow {
  id: string;
  club_id: string;
  player_id: string;
  snapshot_date: string;
  risk_level: "low" | "moderate" | "high" | "insufficient_data";
  signals_count: number;
  critical_count: number;
  warning_count: number;
  signals_json: any[];
  metrics_json: Record<string, any>;
  data_coverage_json: Record<string, any>;
  ai_summary: string | null;
  computed_at: string;
}

/**
 * Завантажує історію щоденних знімків ризику для гравця (для лікаря / адміна).
 * Повертає [] при відсутності таблиці у БД.
 */
export async function loadPlayerRiskSnapshotsHistory(params: {
  clubId: string;
  playerId: string;
  days?: number;
}): Promise<PlayerDailyRiskSnapshotRow[]> {
  try {
    const supabase = createAdminClient();
    const limit = Math.max(1, Math.min(90, params.days ?? 14));
    const { data, error } = await supabase
      .from("player_daily_risk_snapshots")
      .select("*")
      .eq("club_id", params.clubId)
      .eq("player_id", params.playerId)
      .order("snapshot_date", { ascending: false })
      .limit(limit);

    if (error) {
      if (isMissingSnapshotsTableError(error)) return [];
      return [];
    }

    return (data || []) as PlayerDailyRiskSnapshotRow[];
  } catch {
    return [];
  }
}
