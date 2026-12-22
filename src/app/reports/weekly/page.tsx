import Link from "next/link";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/utils/supabase/admin";
import { getCurrentUser, DEFAULT_CLUB_ID, isCoach } from "@/lib/auth";
import { canUserAccessTeam } from "@/lib/team-access";
import { getClubDate } from "@/lib/club-timezone";
import { getPlayerAvailability } from "@/lib/availability";
import { getServerAIProviderStatus, resolveAIProvider } from "@/lib/ai";
import { getClubAIConfig } from "@/lib/ai/club-ai-config";
import {
  DEFAULT_READINESS_THRESHOLDS,
  type ReadinessThresholds,
} from "@/lib/readiness-constants";
import { normalizeWorkloadSessionRow } from "@/lib/workload-session-utils";
import {
  addDaysUtc,
  mergePeriodWellnessSources,
  resolveReportDateRange,
  summarizePeriodWellness,
  summarizePeriodWorkload,
} from "@/lib/period-report";
import {
  SEVERITY_UA,
  STATUS_UA,
  isIllnessCase,
  formatMedicalCaseType,
  formatMedicalCaseLocation,
} from "@/lib/constants";
import { formatPainLocation } from "@/lib/dictionaries";
import { ACWR_THRESHOLDS, type SessionRpeEntry } from "@/types/workload";
import Card from "@/components/ui/Card";
import Badge from "@/components/ui/Badge";
import PrintButton from "@/components/ui/PrintButton";
import ReportPeriodControls from "@/components/reports/ReportPeriodControls";
import WeeklyReportAI from "@/components/reports/WeeklyReportAI";

function vasVariant(v: number): "ok" | "warn" | "danger" {
  if (v >= 7) return "danger";
  if (v >= 4) return "warn";
  return "ok";
}

function formatUaDate(dateStr: string, withYear = true): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString("uk-UA", {
    day: "numeric",
    month: "long",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
}

function formatShortDay(dateStr: string): string {
  const [, m, d] = dateStr.split("-");
  return `${d}.${m}`;
}

export const metadata = {
  title: "Зведений звіт за період · MedAcademy",
  description: "Доступність складу, навантаження (ACWR), ранковий велнес (гравці та батьки) та медичні випадки за обраний період",
};

export default async function WeeklyReportPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; teamId?: string }>;
}) {
  const sp = await searchParams;
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }

  const clubId = user.clubId || DEFAULT_CLUB_ID;
  const isCoachUser = isCoach(user.role);
  const isDoctorOrAdmin = user.role === "doctor" || user.role === "admin";
  const coachTeams = isCoachUser
    ? user.teamIds && user.teamIds.length > 0
      ? user.teamIds
      : user.teamId
        ? [user.teamId]
        : []
    : [];

  if (isCoachUser && coachTeams.length === 0) {
    return (
      <div className="min-h-[80vh] flex items-center justify-center p-4">
        <div className="p-8 rounded-2xl bg-amber-950/30 border border-amber-500/30 text-center space-y-3 max-w-md">
          <div className="text-4xl mb-2">⏳</div>
          <h2 className="text-lg font-bold text-white">Очікування призначення команди</h2>
          <p className="text-xs text-slate-300 leading-relaxed">
            Ваш профіль зареєстровано з роллю «Тренер». Для перегляду зведеного звіту адміністратор або головний лікар клубу має закріпити за вами вікову групу (команду).
          </p>
        </div>
      </div>
    );
  }

  const admin = createAdminClient();

  // 1. Завантажуємо налаштування клубу (часовий пояс, пороги, store) та команди
  const [{ data: clubRow }, { data: rawTeams }] = await Promise.all([
    admin.from("clubs").select("settings").eq("id", clubId).maybeSingle(),
    admin
      .from("teams")
      .select("id, name, category, sort_order")
      .eq("club_id", clubId)
      .order("sort_order", { ascending: true }),
  ]);

  const clubSettings = ((clubRow as any)?.settings || {}) as Record<string, any>;
  const timezone =
    typeof clubSettings.timezone === "string" && clubSettings.timezone.trim().length > 0
      ? clubSettings.timezone.trim()
      : "Europe/Kyiv";
  const todayStr = getClubDate(timezone);
  const range = resolveReportDateRange({
    from: sp.from,
    to: sp.to,
    todayStr,
  });

  const thresholds: ReadinessThresholds = {
    ...DEFAULT_READINESS_THRESHOLDS,
    ...(clubSettings.readiness_config?.thresholds || {}),
  };

  const allTeams = (rawTeams ?? []) as Array<{
    id: string;
    name: string;
    category: string;
    sort_order: number;
  }>;

  const visibleTeams = isCoachUser
    ? allTeams.filter((t) => canUserAccessTeam(user, t.id))
    : allTeams;

  const requestedTeamId = typeof sp.teamId === "string" ? sp.teamId.trim() : "";
  const isValidTeamParam =
    requestedTeamId &&
    requestedTeamId !== "all" &&
    visibleTeams.some((t) => t.id === requestedTeamId);

  const selectedTeamId = isValidTeamParam
    ? requestedTeamId
    : visibleTeams.length > 1
      ? "all"
      : visibleTeams[0]?.id ?? "all";

  const scopedTeams =
    selectedTeamId !== "all"
      ? visibleTeams.filter((t) => t.id === selectedTeamId)
      : visibleTeams;

  const scopedTeamIds = scopedTeams.map((t) => t.id);
  const teamLabel =
    selectedTeamId !== "all"
      ? scopedTeams[0]?.name || "Команда"
      : isCoachUser
        ? `Мої команди (${visibleTeams.length})`
        : "Всі команди академії";

  // 2. Паралельне завантаження доступності, AI-конфігу та активних гравців у скоупі
  const [availability, clubAi, playersRes] = await Promise.all([
    getPlayerAvailability(clubId),
    getClubAIConfig(clubId),
    scopedTeamIds.length > 0
      ? admin
          .from("players")
          .select("id, first_name, last_name, position, team_id, teams ( id, name )")
          .eq("club_id", clubId)
          .in("team_id", scopedTeamIds)
          .is("archived_at", null)
          .order("last_name", { ascending: true })
      : Promise.resolve({ data: [] as any[] }),
  ]);

  const rawPlayers = (playersRes.data ?? []) as any[];
  const players = rawPlayers.map((p) => {
    const teamObj = Array.isArray(p.teams) ? p.teams[0] : p.teams;
    return {
      id: p.id as string,
      first_name: (p.first_name || "") as string,
      last_name: (p.last_name || "") as string,
      position: (p.position || "—") as string,
      team_id: (p.team_id || "") as string,
      teamName: (teamObj?.name || "Академія") as string,
    };
  });

  const playerMap = new Map(players.map((p) => [p.id, p]));
  const scopedPlayerIds = players.map((p) => p.id);
  const scopedPlayerIdSet = new Set(scopedPlayerIds);

  // Доступність складу у межах обраних/доступних команд
  const scopedAvailPlayers = availability.players.filter((p) =>
    p.team_id ? scopedTeamIds.includes(p.team_id) : false
  );
  const totalPlayersCount = scopedAvailPlayers.length;
  const totalOk = scopedAvailPlayers.filter((p) => p.status === "available").length;
  const totalWarn = scopedAvailPlayers.filter((p) => p.status === "restricted").length;
  const totalDanger = scopedAvailPlayers.filter((p) => p.status === "unavailable").length;

  // 3. Паралельна вибірка медичних випадків, навантажень (з запасом під ACWR 28д + буфер 60д) та ранкового велнесу
  const workloadCandidateFrom = addDaysUtc(range.to, -59);
  const workloadFetchFrom =
    range.from < workloadCandidateFrom ? range.from : workloadCandidateFrom;

  const [
    newInjuriesRes,
    closedInjuriesRes,
    activeInjuriesRes,
    periodExamsRes,
    periodLogsRes,
    maturationRes,
    workloadSessionsRes,
    wellnessEntriesRes,
    wellnessSurveysRes,
  ] =
    scopedPlayerIds.length > 0
      ? await Promise.all([
          admin
            .from("injuries")
            .select("*, players!inner ( id, first_name, last_name, position, teams!inner ( name ) )")
            .eq("club_id", clubId)
            .in("player_id", scopedPlayerIds)
            .gte("date_of_injury", range.from)
            .lte("date_of_injury", range.to)
            .order("date_of_injury", { ascending: false }),
          admin
            .from("injuries")
            .select("*, players!inner ( id, first_name, last_name, position, teams!inner ( name ) )")
            .eq("club_id", clubId)
            .in("player_id", scopedPlayerIds)
            .eq("status", "closed")
            .gte("actual_return_date", range.from)
            .lte("actual_return_date", range.to)
            .order("actual_return_date", { ascending: false }),
          admin
            .from("injuries")
            .select("*, players!inner ( id, first_name, last_name, position, teams!inner ( name ) )")
            .eq("club_id", clubId)
            .in("player_id", scopedPlayerIds)
            .in("status", ["active", "rehabilitation"])
            .order("vas_score", { ascending: false }),
          isDoctorOrAdmin
            ? admin
                .from("injury_examinations")
                .select("id, injuries!inner ( player_id )")
                .eq("club_id", clubId)
                .gte("date", range.from)
                .lte("date", range.to)
            : Promise.resolve({ data: [] as any[] }),
          isDoctorOrAdmin
            ? admin
                .from("injury_logs")
                .select("id, injuries!inner ( player_id )")
                .eq("club_id", clubId)
                .gte("date", range.from)
                .lte("date", range.to)
            : Promise.resolve({ data: [] as any[] }),
          admin
            .from("maturation_assessments")
            .select("player_id, risk_zone, growth_phase, players!inner ( id, first_name, last_name, teams!inner ( name ) )")
            .eq("club_id", clubId)
            .in("player_id", scopedPlayerIds)
            .in("risk_zone", ["red", "yellow"])
            .order("created_at", { ascending: false })
            .limit(15),
          (async () => {
            try {
              const { data } = await admin
                .from("workload_sessions")
                .select("*")
                .in("player_id", scopedPlayerIds)
                .gte("date", workloadFetchFrom)
                .lte("date", range.to)
                .order("date", { ascending: false });
              if (data && data.length > 0) {
                return data.map((row) => normalizeWorkloadSessionRow(row)) as SessionRpeEntry[];
              }
              // Fallback: читаємо з injury_logs [WORKLOAD]
              const { data: logs } = await admin
                .from("injury_logs")
                .select("note, date")
                .eq("club_id", clubId)
                .like("note", "[WORKLOAD]%")
                .gte("date", workloadFetchFrom)
                .lte("date", range.to)
                .order("date", { ascending: false });
              if (!logs) return [] as SessionRpeEntry[];
              return logs
                .map((l: any) => {
                  try {
                    return JSON.parse(String(l.note).replace("[WORKLOAD] ", "")) as SessionRpeEntry;
                  } catch {
                    return null;
                  }
                })
                .filter((entry): entry is SessionRpeEntry =>
                  Boolean(entry && scopedPlayerIdSet.has(entry.player_id))
                );
            } catch {
              return [] as SessionRpeEntry[];
            }
          })(),
          (async () => {
            try {
              const { data, error } = await admin
                .from("wellness_entries")
                .select("*")
                .in("player_id", scopedPlayerIds)
                .gte("date", range.from)
                .lte("date", range.to);
              return !error && data ? data : [];
            } catch {
              return [] as any[];
            }
          })(),
          (async () => {
            try {
              const { data, error } = await admin
                .from("wellness_surveys")
                .select("*")
                .in("player_id", scopedPlayerIds)
                .gte("date", range.from)
                .lte("date", range.to);
              return !error && data ? data : [];
            } catch {
              return [] as any[];
            }
          })(),
        ])
      : [
          { data: [] as any[] },
          { data: [] as any[] },
          { data: [] as any[] },
          { data: [] as any[] },
          { data: [] as any[] },
          { data: [] as any[] },
          [] as SessionRpeEntry[],
          [] as any[],
          [] as any[],
        ];

  const newInjuries = (newInjuriesRes.data ?? []) as any[];
  const closedInjuries = (closedInjuriesRes.data ?? []) as any[];
  const activeInjuries = (activeInjuriesRes.data ?? []) as any[];
  const maturationAlertsRaw = (maturationRes.data ?? []) as any[];

  const periodExamsCount = ((periodExamsRes.data ?? []) as any[]).filter((row) => {
    const inj = Array.isArray(row.injuries) ? row.injuries[0] : row.injuries;
    return inj?.player_id && scopedPlayerIdSet.has(inj.player_id);
  }).length;

  const periodLogsCount = ((periodLogsRes.data ?? []) as any[]).filter((row) => {
    const inj = Array.isArray(row.injuries) ? row.injuries[0] : row.injuries;
    return inj?.player_id && scopedPlayerIdSet.has(inj.player_id);
  }).length;

  // 4. Агрегація ACWR / навантажень та ранкового велнесу за період
  const workloadReport = summarizePeriodWorkload({
    players,
    sessions: workloadSessionsRes,
    from: range.from,
    to: range.to,
  });

  const wellnessMerged = mergePeriodWellnessSources({
    weRows: wellnessEntriesRes,
    wsRows: wellnessSurveysRes,
    storeMap: (clubSettings.wellness_entries_store || {}) as Record<string, any>,
    playerIdSet: scopedPlayerIdSet,
    from: range.from,
    to: range.to,
    clubId,
  });

  const wellnessReport = summarizePeriodWellness({
    players,
    entries: wellnessMerged,
    from: range.from,
    to: range.to,
    thresholds,
    viewerRole: user.role,
  });

  const serverAiStatus = getServerAIProviderStatus();
  const initialProvider = resolveAIProvider(clubAi.provider);

  const reportDateLabel = formatUaDate(todayStr, true);
  const periodRangeLabel = `${formatUaDate(range.from, range.from.slice(0, 4) !== range.to.slice(0, 4))} — ${formatUaDate(range.to, true)}`;
  const roleLabel =
    user.role === "admin"
      ? "Адміністратор"
      : user.role === "doctor"
        ? "Лікар"
        : "Тренер";

  const newIllnessesCount = newInjuries.filter((i) => isIllnessCase(i)).length;
  const newSportInjuriesCount = newInjuries.length - newIllnessesCount;

  const flaggedWorkloadForAi = workloadReport.rows
    .filter((r) => !r.isInsufficientData && r.riskZone !== "sweet_spot")
    .slice(0, 15)
    .map((r) => {
      const p = playerMap.get(r.playerId);
      return {
        playerId: r.playerId,
        firstName: p?.first_name || "",
        lastName: p?.last_name || r.playerName,
        teamName: r.teamName,
        acuteLoad: r.acuteLoad,
        weeklyChronicAverage: r.weeklyChronicAverage,
        acwr: r.acwr,
        riskZone: r.riskZone,
        periodTotalAu: r.periodTotalAu,
      };
    });

  const flaggedWellnessForAi = wellnessReport.rows
    .filter((r) => r.redDays > 0 || r.yellowDays > 0 || r.painDays > 0 || r.illnessDays > 0)
    .slice(0, 15)
    .map((r) => {
      const p = playerMap.get(r.playerId);
      return {
        playerId: r.playerId,
        firstName: p?.first_name || "",
        lastName: p?.last_name || r.playerName,
        teamName: r.teamName,
        filledDays: r.filledDays,
        totalDays: r.totalDays,
        redDays: r.redDays,
        yellowDays: r.yellowDays,
        painDays: r.painDays,
        illnessDays: r.illnessDays,
      };
    });

  const aiData = {
    activeInjuries: activeInjuries
      .filter((i) => i.status === "active")
      .map((i) => (isCoachUser ? { ...i, vas_score: null } : i)),
    rehabInjuries: activeInjuries
      .filter((i) => i.status === "rehabilitation")
      .map((i) => (isCoachUser ? { ...i, vas_score: null } : i)),
    upcomingReturns: activeInjuries
      .filter((i) => i.expected_return_date)
      .map((i) => (isCoachUser ? { ...i, vas_score: null } : i)),
    maturationAlerts: maturationAlertsRaw,
    totalPlayers: totalPlayersCount,
    availablePlayers: totalOk,
    unavailablePlayers: totalDanger + totalWarn,
    periodFrom: range.from,
    periodTo: range.to,
    daysCount: range.daysCount,
    teamLabel,
    newInjuriesCount: newSportInjuriesCount,
    newIllnessesCount,
    returnedCount: closedInjuries.length,
    workloadSummary: {
      totalPeriodAu: workloadReport.totalPeriodAu,
      uniqueSessionsCount: workloadReport.uniqueSessionsCount,
      fifa11Pct: workloadReport.fifa11.compliancePercent,
      sweetSpotCount: workloadReport.sweetSpotCount,
      cautionCount: workloadReport.cautionCount,
      dangerCount: workloadReport.dangerCount,
      underloadCount: workloadReport.underloadCount,
      insufficientCount: workloadReport.insufficientCount,
      flaggedPlayers: flaggedWorkloadForAi,
    },
    wellnessSummary: {
      compliancePct: wellnessReport.compliancePct,
      completedEntries: wellnessReport.completedEntries,
      expectedEntries: wellnessReport.expectedEntries,
      playerSubmissionsCount: wellnessReport.playerSubmissionsCount,
      parentSubmissionsCount: wellnessReport.parentSubmissionsCount,
      greenCount: wellnessReport.greenCount,
      yellowCount: wellnessReport.yellowCount,
      redCount: wellnessReport.redCount,
      avgSleepQuality: wellnessReport.avgSleepQuality,
      avgFatigue: wellnessReport.avgFatigue,
      avgSoreness: wellnessReport.avgSoreness,
      painReportsCount: wellnessReport.painReportsCount,
      illnessReportsCount: wellnessReport.illnessReportsCount,
      flaggedPlayers: flaggedWellnessForAi,
    },
  };

  const formatCaseCountBreakdown = (list: any[]) => {
    const illCount = list.filter((i) => isIllnessCase(i)).length;
    const injCount = list.length - illCount;
    if (illCount === 0) return `${list.length}`;
    return `${list.length}: ${injCount} травм, ${illCount} захв.`;
  };

  const discrepancyRows = workloadReport.rows.filter((r) => r.rpeDiscrepancy);

  return (
    <div className="min-h-screen bg-background text-slate-200 p-4 sm:p-6 md:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Верхня панель навігації */}
        <div className="flex flex-wrap justify-between items-center gap-3 print:hidden">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/"
              className="text-slate-400 hover:text-white text-xs sm:text-sm font-medium transition-colors mr-1"
            >
              ← Дашборд
            </Link>
            <Link
              href="/workload"
              className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-purple-500/40 text-xs font-semibold text-purple-300 transition-colors"
            >
              📊 Матриця ACWR
            </Link>
            <Link
              href={
                selectedTeamId !== "all"
                  ? `/team/readiness?teamId=${selectedTeamId}`
                  : "/team/readiness"
              }
              className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-emerald-500/40 text-xs font-semibold text-emerald-300 transition-colors"
            >
              🚦 Світлофор готовності
            </Link>
          </div>
          <PrintButton label="Завантажити PDF" entity="period_report" />
        </div>

        {/* Заголовок */}
        <div className="border-b border-blue-900/20 pb-4 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">
              📋 Зведений звіт за період
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              {teamLabel} · {periodRangeLabel} ({range.daysCount} дн.)
            </p>
          </div>
          <div className="flex items-center gap-2 text-[11px]">
            <span className="px-2.5 py-1 rounded-full bg-sky-500/15 border border-sky-500/30 text-sky-300 font-semibold">
              {roleLabel}
            </span>
            <span className="text-slate-500 font-mono">{range.from} — {range.to}</span>
          </div>
        </div>

        {/* Фільтр періоду та команди */}
        <ReportPeriodControls
          from={range.from}
          to={range.to}
          today={todayStr}
          teams={visibleTeams.map((t) => ({ id: t.id, name: t.name }))}
          selectedTeamId={selectedTeamId}
        />

        {/* ШІ Генератор звіту за період (Gemini / Claude) */}
        <WeeklyReportAI
          data={aiData}
          aiConfig={{
            defaultProvider: initialProvider,
            hasGeminiKey: serverAiStatus.hasGeminiKey,
            hasAnthropicKey: serverAiStatus.hasAnthropicKey,
          }}
        />

        {/* 1. ДОСТУПНІСТЬ СКЛАДУ */}
        <section>
          <h2 className="text-sm font-semibold text-slate-400 uppercase tracking-wider mb-3">
            1. Доступність складу (поточна)
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card>
              <div className="text-[10px] uppercase tracking-widest text-slate-500 mb-1">Всього</div>
              <div className="text-2xl font-extrabold font-mono text-white">{totalPlayersCount}</div>
            </Card>
            <Card>
              <div className="text-[10px] uppercase tracking-widest text-slate-500 mb-1">Готових</div>
              <div className="text-2xl font-extrabold font-mono text-status-ok">{totalOk}</div>
            </Card>
            <Card>
              <div className="text-[10px] uppercase tracking-widest text-slate-500 mb-1">Обмежених</div>
              <div className="text-2xl font-extrabold font-mono text-status-warn">{totalWarn}</div>
            </Card>
            <Card>
              <div className="text-[10px] uppercase tracking-widest text-slate-500 mb-1">
                Недоступні (лазарет)
              </div>
              <div className="text-2xl font-extrabold font-mono text-status-danger">{totalDanger}</div>
            </Card>
          </div>

          <div className="mt-3 space-y-2">
            {scopedTeams.map((team) => {
              const teamAvail = availability.byTeam[team.id];
              const ok = teamAvail?.available ?? 0;
              const teamTotal = teamAvail?.total ?? 0;
              const pct = teamTotal > 0 ? Math.round((ok / teamTotal) * 100) : 100;
              return (
                <Card key={team.id}>
                  <div className="flex justify-between items-center">
                    <div className="text-sm font-semibold text-white">{team.name}</div>
                    <div className="flex items-center gap-3">
                      <div className="h-1.5 rounded-full bg-surface-raised w-24 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-status-ok transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="text-xs font-mono text-slate-400">
                        {ok}/{teamTotal}
                      </span>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        </section>

        {/* 2. НАВАНТАЖЕННЯ ТА ACWR (ГОСТРЕ / ХРОНІЧНЕ) */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-400 uppercase tracking-wider">
              2. Гостре та хронічне навантаження (ACWR)
            </h2>
            <span className="text-[11px] text-slate-500">
              ACWR розраховано станом на {range.to} · Обсяг за {range.from} — {range.to}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <Card>
              <div className="text-[10px] uppercase tracking-wider text-slate-500 mb-1">
                Обсяг за період
              </div>
              <div className="text-xl font-extrabold font-mono text-white">
                {workloadReport.totalPeriodAu}{" "}
                <span className="text-[10px] font-semibold text-slate-500">AU</span>
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {workloadReport.uniqueSessionsCount} сесій · сер. RPE {workloadReport.avgRpe ?? "—"}
              </div>
            </Card>
            <Card>
              <div className="text-[10px] uppercase tracking-wider text-emerald-400 mb-1">
                🟢 Оптимум
              </div>
              <div className="text-xl font-extrabold font-mono text-emerald-300">
                {workloadReport.sweetSpotCount}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">ACWR 0.8–1.3</div>
            </Card>
            <Card>
              <div className="text-[10px] uppercase tracking-wider text-amber-400 mb-1">
                🟡 Контроль
              </div>
              <div className="text-xl font-extrabold font-mono text-amber-300">
                {workloadReport.cautionCount}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">ACWR 1.3–1.5</div>
            </Card>
            <Card>
              <div className="text-[10px] uppercase tracking-wider text-red-400 mb-1">
                🔴 Спайк
              </div>
              <div className="text-xl font-extrabold font-mono text-red-400">
                {workloadReport.dangerCount}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">ACWR ≥ 1.5</div>
            </Card>
            <Card>
              <div className="text-[10px] uppercase tracking-wider text-sky-400 mb-1">
                🔵 Недонав. / ⚪ Н/д
              </div>
              <div className="text-xl font-extrabold font-mono text-slate-200">
                {workloadReport.underloadCount}{" "}
                <span className="text-sm text-slate-500">/ {workloadReport.insufficientCount}</span>
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">&lt;0.8 / &lt;28 дн.</div>
            </Card>
            <Card>
              <div className="text-[10px] uppercase tracking-wider text-emerald-400 mb-1">
                🛡️ FIFA 11+
              </div>
              <div className="text-xl font-extrabold font-mono text-emerald-300">
                {workloadReport.fifa11.compliancePercent}%
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {workloadReport.fifa11.totalSessions > 0
                  ? `${workloadReport.fifa11.compliantCount}/${workloadReport.fifa11.totalSessions} тренувань`
                  : "Немає сесій"}
              </div>
            </Card>
          </div>

          <div className="text-[11px] text-slate-400 bg-slate-900/50 border border-blue-900/30 rounded-xl px-3.5 py-2 leading-relaxed">
            <span className="font-semibold text-slate-200">Методологія ACWR: </span>
            {ACWR_THRESHOLDS.NOTE} Гостре — сума за 7 днів до {range.to}, хронічне — середньотижневе ковзне за 28 днів до {range.to}.
          </div>

          {discrepancyRows.length > 0 && (
            <div className="p-3.5 rounded-xl bg-amber-950/20 border border-amber-500/35 space-y-2 text-xs">
              <div className="font-bold text-amber-300">
                ⚠️ Розбіжності в оцінці RPE (тренер vs гравець ≥ 2 балів): {discrepancyRows.length}
              </div>
              <div className="flex flex-wrap gap-2">
                {discrepancyRows.map((r) => (
                  <span
                    key={r.playerId}
                    className="px-2.5 py-1 rounded-lg bg-slate-900 border border-amber-500/30 text-slate-200 text-[11px]"
                  >
                    <strong>{r.playerName}</strong> ({formatShortDay(r.rpeDiscrepancy!.date)}): тренер{" "}
                    {r.rpeDiscrepancy!.coachRpe} / гравець {r.rpeDiscrepancy!.playerRpe}{" "}
                    <span className="font-mono font-bold text-amber-400">
                      ({r.rpeDiscrepancy!.diff > 0 ? `+${r.rpeDiscrepancy!.diff}` : r.rpeDiscrepancy!.diff})
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="bg-surface border border-blue-900/20 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-raised text-slate-400 uppercase font-mono text-[10px] tracking-wider border-b border-blue-900/20">
                  <tr>
                    <th className="py-2.5 px-3">Гравець</th>
                    <th className="py-2.5 px-3">Команда</th>
                    <th className="py-2.5 px-2 text-center">Сесій</th>
                    <th className="py-2.5 px-3 text-right">Період (AU)</th>
                    <th className="py-2.5 px-3 text-right">Гостре (7д)</th>
                    <th className="py-2.5 px-3 text-right">Хронічне (AU/т)</th>
                    <th className="py-2.5 px-3 text-center">ACWR</th>
                    <th className="py-2.5 px-3">Статус</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-blue-900/10">
                  {workloadReport.rows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-slate-500">
                        Немає гравців у обраній вибірці
                      </td>
                    </tr>
                  ) : (
                    workloadReport.rows.map((r) => (
                      <tr key={r.playerId} className="hover:bg-slate-800/35 transition-colors">
                        <td className="py-2 px-3 font-semibold text-white whitespace-nowrap">
                          <Link
                            href={`/players/${r.playerId}`}
                            className="hover:text-sky-300 transition-colors"
                          >
                            {r.playerName}
                          </Link>
                        </td>
                        <td className="py-2 px-3 text-slate-400 whitespace-nowrap">{r.teamName}</td>
                        <td className="py-2 px-2 text-center font-mono text-slate-300">
                          {r.periodSessionsCount}
                          {r.periodAbsencesCount > 0 && (
                            <span
                              className="text-[10px] text-rose-400 ml-1"
                              title={`Пропусків: ${r.periodAbsencesCount}`}
                            >
                              (−{r.periodAbsencesCount})
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-white">
                          {r.periodTotalAu}
                        </td>
                        <td className="py-2 px-3 text-right font-mono text-slate-200">
                          {r.acuteLoad}
                        </td>
                        <td className="py-2 px-3 text-right font-mono text-slate-300">
                          {r.weeklyChronicAverage}
                        </td>
                        <td className="py-2 px-3 text-center">
                          {r.isInsufficientData || r.acwr === null ? (
                            <span className="inline-block px-2 py-0.5 rounded text-[10px] font-mono text-slate-400 bg-slate-800/80 border border-slate-700">
                              Н/д
                            </span>
                          ) : (
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md font-mono font-bold text-[11px] border ${r.badgeClass}`}
                            >
                              {r.acwr.toFixed(2)}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-[11px] text-slate-400">
                          {r.riskZone === "danger"
                            ? "Спайк навантаження"
                            : r.riskZone === "caution"
                              ? "Підвищене (контроль)"
                              : r.riskZone === "underload"
                                ? "Недонавантаження"
                                : r.riskZone === "sweet_spot"
                                  ? "Оптимум (Sweet Spot)"
                                  : "Недостатньо даних (<28 дн.)"}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* 3. РАНКОВИЙ ВЕЛНЕС (ФУТБОЛІСТИ ТА БАТЬКИ) */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-400 uppercase tracking-wider">
              3. Ранкові анкети (футболісти та батьки)
            </h2>
            <span className="text-[11px] text-slate-500">
              {isCoachUser
                ? "Режим тренера: агреговані сигнали без чутливих медичних деталей (стрес, ВАШ, локалізація)"
                : "Повний перегляд для лікаря та адміністратора"}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <Card>
              <div className="text-[10px] uppercase tracking-wider text-sky-400 mb-1">
                Регулярність
              </div>
              <div className="text-2xl font-extrabold font-mono text-white">
                {wellnessReport.compliancePct}%
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {wellnessReport.completedEntries} / {wellnessReport.expectedEntries} анкет
              </div>
            </Card>
            <Card>
              <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1">
                Хто заповнив
              </div>
              <div className="text-sm font-bold text-white space-y-0.5 mt-1">
                <div>⚽ Гравці: <span className="font-mono text-sky-300">{wellnessReport.playerSubmissionsCount}</span></div>
                <div>👨‍👩‍👦 Батьки: <span className="font-mono text-amber-300">{wellnessReport.parentSubmissionsCount}</span></div>
              </div>
            </Card>
            <Card>
              <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1">
                Статус днів
              </div>
              <div className="text-sm font-bold font-mono flex flex-wrap gap-x-2.5 gap-y-1 mt-1">
                <span className="text-emerald-400">🟢 {wellnessReport.greenCount}</span>
                <span className="text-amber-400">🟡 {wellnessReport.yellowCount}</span>
                <span className="text-rose-400">🔴 {wellnessReport.redCount}</span>
              </div>
              <div className="text-[10px] text-slate-500 mt-1">Оптимально / Увага / Ризик</div>
            </Card>
            <Card>
              <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1">
                Середні оцінки (1–5)
              </div>
              <div className="text-[11px] text-slate-300 space-y-0.5 mt-0.5">
                <div>Сон: <strong className="font-mono text-white">{wellnessReport.avgSleepQuality ?? "—"}</strong>{wellnessReport.avgSleepHours != null ? ` (${wellnessReport.avgSleepHours} год)` : ""}</div>
                <div>Втома: <strong className="font-mono text-white">{wellnessReport.avgFatigue ?? "—"}</strong> · Креп.: <strong className="font-mono text-white">{wellnessReport.avgSoreness ?? "—"}</strong></div>
                {!isCoachUser && (
                  <div>Стрес: <strong className="font-mono text-white">{wellnessReport.avgStress ?? "—"}</strong></div>
                )}
              </div>
            </Card>
            <Card>
              <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1">
                Прапорці самопочуття
              </div>
              <div className="text-sm font-bold space-y-0.5 mt-1">
                <div className="text-rose-300">
                  Біль: <span className="font-mono">{wellnessReport.painReportsCount}</span>
                </div>
                <div className="text-cyan-300">
                  Нездужання: <span className="font-mono">{wellnessReport.illnessReportsCount}</span>
                </div>
              </div>
            </Card>
          </div>

          {/* Компактна динаміка по днях (до 31 дня) */}
          {wellnessReport.dailyTrend.length > 0 && (
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <span className="text-[11px] font-bold text-slate-300">
                  Динаміка заповнення по днях ({wellnessReport.daysCount} дн.)
                </span>
                <span className="text-[10px] text-slate-500">
                  Колір — переважаючий статус · нижня цифра — к-сть анкет (в дужках батьки)
                </span>
              </div>
              <div className="flex items-end gap-1.5 overflow-x-auto pb-1">
                {wellnessReport.dailyTrend.map((d) => {
                  const pct =
                    d.totalPlayers > 0 ? Math.round((d.filledCount / d.totalPlayers) * 100) : 0;
                  const barHeight = Math.max(6, Math.round((pct / 100) * 44));
                  const barColor =
                    d.filledCount === 0
                      ? "bg-slate-800"
                      : d.redCount > 0
                        ? "bg-rose-500/80"
                        : d.yellowCount > 0
                          ? "bg-amber-400/80"
                          : "bg-emerald-500/80";
                  return (
                    <div
                      key={d.date}
                      className="flex flex-col items-center shrink-0 min-w-[28px]"
                      title={`${d.date}: заповнено ${d.filledCount}/${d.totalPlayers} (🟢${d.greenCount} 🟡${d.yellowCount} 🔴${d.redCount}, батьки: ${d.parentCount})`}
                    >
                      <div className="h-[46px] flex items-end justify-center w-full">
                        <div
                          className={`w-4 rounded-t ${barColor} transition-all`}
                          style={{ height: `${barHeight}px` }}
                        />
                      </div>
                      <span className="text-[9px] font-mono text-slate-400 mt-1">
                        {formatShortDay(d.date)}
                      </span>
                      <span className="text-[9px] font-mono text-slate-500">
                        {d.filledCount}
                        {d.parentCount > 0 ? `(${d.parentCount})` : ""}
                      </span>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          {/* Таблиця по гравцях */}
          <div className="bg-surface border border-blue-900/20 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-raised text-slate-400 uppercase font-mono text-[10px] tracking-wider border-b border-blue-900/20">
                  <tr>
                    <th className="py-2.5 px-3">Гравець</th>
                    <th className="py-2.5 px-3">Команда</th>
                    <th className="py-2.5 px-2 text-center">Заповнено</th>
                    <th className="py-2.5 px-2 text-center">Джерело (Г/Б)</th>
                    <th className="py-2.5 px-2 text-center">🟢/🟡/🔴</th>
                    <th className="py-2.5 px-2 text-center">Сон</th>
                    <th className="py-2.5 px-2 text-center">Втома</th>
                    <th className="py-2.5 px-2 text-center">Креп.</th>
                    {!isCoachUser && <th className="py-2.5 px-2 text-center">Стрес</th>}
                    <th className="py-2.5 px-3">Сигнали</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-blue-900/10">
                  {wellnessReport.rows.length === 0 ? (
                    <tr>
                      <td colSpan={isCoachUser ? 9 : 10} className="py-6 text-center text-slate-500">
                        Немає гравців у обраній вибірці
                      </td>
                    </tr>
                  ) : (
                    wellnessReport.rows.map((r) => (
                      <tr key={r.playerId} className="hover:bg-slate-800/35 transition-colors">
                        <td className="py-2 px-3 font-semibold text-white whitespace-nowrap">
                          <Link
                            href={`/players/${r.playerId}`}
                            className="hover:text-sky-300 transition-colors"
                          >
                            {r.playerName}
                          </Link>
                        </td>
                        <td className="py-2 px-3 text-slate-400 whitespace-nowrap">{r.teamName}</td>
                        <td className="py-2 px-2 text-center font-mono whitespace-nowrap">
                          <span className="text-white font-semibold">
                            {r.filledDays}/{r.totalDays}
                          </span>{" "}
                          <span className="text-[10px] text-slate-500">({r.compliancePct}%)</span>
                        </td>
                        <td className="py-2 px-2 text-center font-mono text-[11px] whitespace-nowrap">
                          <span className="text-sky-300">{r.playerSubmissions}</span>
                          <span className="text-slate-600"> / </span>
                          <span className="text-amber-300">{r.parentSubmissions}</span>
                        </td>
                        <td className="py-2 px-2 text-center font-mono text-[11px] whitespace-nowrap">
                          <span className="text-emerald-400">{r.greenDays}</span>
                          <span className="text-slate-600">/</span>
                          <span className="text-amber-400">{r.yellowDays}</span>
                          <span className="text-slate-600">/</span>
                          <span className="text-rose-400">{r.redDays}</span>
                        </td>
                        <td className="py-2 px-2 text-center font-mono text-slate-300">
                          {r.avgSleepQuality ?? "—"}
                        </td>
                        <td className="py-2 px-2 text-center font-mono text-slate-300">
                          {r.avgFatigue ?? "—"}
                        </td>
                        <td className="py-2 px-2 text-center font-mono text-slate-300">
                          {r.avgSoreness ?? "—"}
                        </td>
                        {!isCoachUser && (
                          <td className="py-2 px-2 text-center font-mono text-slate-300">
                            {r.avgStress ?? "—"}
                          </td>
                        )}
                        <td className="py-2 px-3 text-[11px]">
                          {r.painDays === 0 && r.illnessDays === 0 ? (
                            <span className="text-slate-600">—</span>
                          ) : (
                            <div className="flex flex-wrap gap-1 items-center">
                              {r.painDays > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[10px] font-semibold">
                                  Біль {r.painDays} дн.
                                  {!isCoachUser && r.maxPainVas != null
                                    ? ` (макс ВАШ ${r.maxPainVas})`
                                    : ""}
                                </span>
                              )}
                              {r.illnessDays > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-[10px] font-semibold">
                                  Незд. {r.illnessDays} дн.
                                </span>
                              )}
                              {!isCoachUser && r.painLocations.length > 0 && (
                                <span className="text-[10px] text-slate-400">
                                  {r.painLocations
                                    .slice(0, 2)
                                    .map((loc) => formatPainLocation(loc))
                                    .join(", ")}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* 4. МЕДИЧНІ ВИПАДКИ ЗА ПЕРІОД */}
        <section className="space-y-4">
          <h2 className="text-sm font-semibold text-slate-400 uppercase tracking-wider">
            4. Медичні випадки за період ({range.from} — {range.to})
          </h2>

          <div>
            <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">
              Нові випадки ({formatCaseCountBreakdown(newInjuries)})
            </h3>
            {newInjuries.length === 0 ? (
              <Card>
                <p className="text-status-ok text-sm text-center py-3">
                  Нових травм та захворювань за обраний період не зафіксовано ✓
                </p>
              </Card>
            ) : (
              <div className="space-y-2">
                {newInjuries.map((inj) => {
                  const ill = isIllnessCase(inj);
                  return (
                    <Card key={inj.id}>
                      <div className="flex justify-between items-start gap-3">
                        <div>
                          <div className="font-bold text-white text-sm flex items-center gap-2 flex-wrap">
                            {inj.players.last_name} {inj.players.first_name}
                            {ill && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-semibold">
                                Захворювання
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {inj.players.teams.name} · {formatMedicalCaseType(inj)} —{" "}
                            {formatMedicalCaseLocation(inj)} · {SEVERITY_UA[inj.severity]} ·{" "}
                            {inj.date_of_injury}
                          </div>
                        </div>
                        {!isCoachUser ? (
                          <Badge variant={vasVariant(inj.vas_score)}>ВАШ {inj.vas_score}/10</Badge>
                        ) : (
                          <Badge variant={inj.status === "active" ? "danger" : "warn"}>
                            {STATUS_UA[inj.status]}
                          </Badge>
                        )}
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">
              Повернулися ({formatCaseCountBreakdown(closedInjuries)})
            </h3>
            {closedInjuries.length === 0 ? (
              <Card>
                <p className="text-slate-500 text-sm text-center py-3">
                  Повернень за обраний період не було
                </p>
              </Card>
            ) : (
              <div className="space-y-2">
                {closedInjuries.map((inj) => {
                  const ill = isIllnessCase(inj);
                  return (
                    <Card key={inj.id}>
                      <div className="flex justify-between items-center gap-3">
                        <div>
                          <div className="text-sm font-semibold text-white flex items-center gap-2 flex-wrap">
                            {inj.players.last_name} {inj.players.first_name}
                            {ill && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-semibold">
                                Захворювання
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500">
                            {inj.players.teams.name} · {formatMedicalCaseType(inj)} —{" "}
                            {formatMedicalCaseLocation(inj)}
                            {inj.days_missed != null && <> · {inj.days_missed} дн.</>}
                            {inj.actual_return_date && <> · повернувся {inj.actual_return_date}</>}
                          </div>
                        </div>
                        <Badge variant="ok">Повернувся</Badge>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">
              Активні випадки ({formatCaseCountBreakdown(activeInjuries)})
            </h3>
            {activeInjuries.length === 0 ? (
              <Card>
                <p className="text-status-ok text-sm text-center py-3">
                  Активних травм та захворювань немає ✓
                </p>
              </Card>
            ) : (
              <div className="space-y-2">
                {activeInjuries.map((inj) => {
                  const ill = isIllnessCase(inj);
                  return (
                    <Card key={inj.id}>
                      <div className="flex justify-between items-start gap-3">
                        <div>
                          <div className="text-sm font-semibold text-white flex items-center gap-2 flex-wrap">
                            {inj.players.last_name} {inj.players.first_name}
                            {ill && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-semibold">
                                Захворювання
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {inj.players.teams.name} · {formatMedicalCaseType(inj)} —{" "}
                            {formatMedicalCaseLocation(inj)}
                          </div>
                          {inj.expected_return_date && (
                            <div className="text-xs text-slate-500 mt-0.5">
                              Очікуване повернення:{" "}
                              {new Date(inj.expected_return_date).toLocaleDateString("uk-UA")}
                            </div>
                          )}
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          {!isCoachUser && (
                            <Badge variant={vasVariant(inj.vas_score)}>ВАШ {inj.vas_score}/10</Badge>
                          )}
                          <Badge variant={inj.status === "active" ? "danger" : "warn"}>
                            {STATUS_UA[inj.status]}
                          </Badge>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* 5. АКТИВНІСТЬ МЕДИЧНОГО ШТАБУ (лише лікар та адмін) */}
        {isDoctorOrAdmin && (
          <section>
            <h2 className="text-sm font-semibold text-slate-400 uppercase tracking-wider mb-3">
              5. Активність медичного штабу за період
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <Card>
                <div className="text-[10px] uppercase tracking-widest text-slate-500 mb-1">
                  Оглядів
                </div>
                <div className="text-2xl font-extrabold font-mono text-white">
                  {periodExamsCount}
                </div>
              </Card>
              <Card>
                <div className="text-[10px] uppercase tracking-widest text-slate-500 mb-1">
                  Записів
                </div>
                <div className="text-2xl font-extrabold font-mono text-white">
                  {periodLogsCount}
                </div>
              </Card>
            </div>
          </section>
        )}

        <div className="text-center text-xs text-slate-600 pt-4 border-t border-blue-900/15">
          {teamLabel} · Період {range.from} — {range.to} · Сформовано {reportDateLabel}
        </div>
      </div>
    </div>
  );
}
