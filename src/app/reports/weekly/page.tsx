import { createClient } from "@/utils/supabase/server";
import { getCurrentUser, DEFAULT_CLUB_ID } from "@/lib/auth";
import Link from "next/link";
import Card from "@/components/ui/Card";
import Badge from "@/components/ui/Badge";
import PrintButton from "@/components/ui/PrintButton";
import WeeklyReportAI from "@/components/reports/WeeklyReportAI";
import {
  INJURY_TYPE_UA,
  LOCATION_UA,
  SEVERITY_UA,
  STATUS_UA,
  TEAM_CATEGORY_UA,
  isIllnessCase,
  formatMedicalCaseType,
  formatMedicalCaseLocation,
} from "@/lib/constants";
import { getPlayerAvailability } from "@/lib/availability";
import { getServerAIProviderStatus, resolveAIProvider } from "@/lib/ai";
import { getClubAIConfig } from "@/lib/ai/club-ai-config";

function vasVariant(v: number): "ok"|"warn"|"danger" { if(v>=7)return"danger";if(v>=4)return"warn";return"ok"; }

export default async function WeeklyReportPage() {
  const supabase = await createClient();
  const user = await getCurrentUser();
  const clubId = user?.clubId || DEFAULT_CLUB_ID;
  const now = new Date(); const weekAgo = new Date(now); weekAgo.setDate(weekAgo.getDate() - 7);
  const weekAgoStr = weekAgo.toISOString().split("T")[0];

  const [teamsRes, newInjuriesRes, closedInjuriesRes, activeInjuriesRes, weekExamsRes, weekLogsRes, maturationRes, availability, clubAi] = await Promise.all([
    supabase.from("teams").select("id, name, category, sort_order").eq("club_id", clubId).order("sort_order", { ascending: true }),
    supabase.from("injuries").select("*, players!inner ( first_name, last_name, teams!inner ( name ) )").eq("club_id", clubId).gte("date_of_injury", weekAgoStr).order("date_of_injury", { ascending: false }),
    supabase.from("injuries").select("*, players!inner ( first_name, last_name, teams!inner ( name ) )").eq("club_id", clubId).eq("status", "closed").gte("actual_return_date", weekAgoStr).order("actual_return_date", { ascending: false }),
    supabase.from("injuries").select("*, players!inner ( id, first_name, last_name, teams!inner ( name ) )").eq("club_id", clubId).in("status", ["active", "rehabilitation"]).order("vas_score", { ascending: false }),
    supabase.from("injury_examinations").select("id").eq("club_id", clubId).gte("date", weekAgoStr),
    supabase.from("injury_logs").select("id").eq("club_id", clubId).gte("date", weekAgoStr),
    supabase.from("maturation_assessments").select("player_id, risk_zone, growth_phase, players!inner(first_name, last_name, teams!inner(name))").eq("club_id", clubId).in("risk_zone", ["red", "yellow"]).order("created_at", { ascending: false }).limit(10),
    getPlayerAvailability(clubId),
    getClubAIConfig(clubId),
  ]);
  const serverAiStatus = getServerAIProviderStatus();
  const initialProvider = resolveAIProvider(clubAi.provider);

  const teams = teamsRes.data;
  const newInjuries = newInjuriesRes.data;
  const closedInjuries = closedInjuriesRes.data;
  const activeInjuries = activeInjuriesRes.data;
  const weekExams = weekExamsRes.data;
  const weekLogs = weekLogsRes.data;
  const maturationAlertsRaw = maturationRes.data;

  const totalOk = availability.summary.available;
  const totalWarn = availability.summary.restricted;
  const totalDanger = availability.summary.unavailable;
  const totalPlayersCount = availability.summary.total;
  const reportDate = now.toLocaleDateString("uk-UA", { day: "numeric", month: "long", year: "numeric" });
  const weekStart = weekAgo.toLocaleDateString("uk-UA", { day: "numeric", month: "long" });

  const aiData = {
    activeInjuries: (activeInjuries ?? []).filter((i: any) => i.status === "active"),
    rehabInjuries: (activeInjuries ?? []).filter((i: any) => i.status === "rehabilitation"),
    upcomingReturns: (activeInjuries ?? []).filter((i: any) => i.expected_return_date),
    maturationAlerts: maturationAlertsRaw ?? [],
    totalPlayers: totalPlayersCount,
    availablePlayers: totalOk,
    unavailablePlayers: totalDanger + totalWarn,
  };

  const formatCaseCountBreakdown = (list: any[]) => {
    const illCount = list.filter((i) => isIllnessCase(i)).length;
    const injCount = list.length - illCount;
    if (illCount === 0) return `${list.length}`;
    return `${list.length}: ${injCount} травм, ${illCount} захв.`;
  };

  return (
    <div className="min-h-screen bg-background text-slate-200 p-5 md:p-8"><div className="max-w-4xl mx-auto space-y-6">
      <div className="flex justify-between items-center print:hidden">
        <Link href="/" className="text-slate-500 hover:text-slate-300 text-sm transition-colors">← Дашборд</Link>
        <PrintButton label="📥 Завантажити PDF" />
      </div>

      <div className="border-b border-blue-900/15 pb-5">
        <h1 className="text-lg font-bold text-white tracking-tight">📋 Тижневий звіт</h1>
        <p className="text-xs text-slate-500 mt-1">Медичний штаб Академії · {weekStart} — {reportDate}</p>
      </div>

      {/* ШІ Генератор тижневого звіту (Gemini / Claude) */}
      <div className="print:hidden">
        <WeeklyReportAI
          data={aiData}
          aiConfig={{
            defaultProvider: initialProvider,
            hasGeminiKey: serverAiStatus.hasGeminiKey,
            hasAnthropicKey: serverAiStatus.hasAnthropicKey,
          }}
        />
      </div>

      <section><h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider mb-3">Доступність складу</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Card><div className="text-[10px] uppercase tracking-widest text-slate-600 mb-1">Всього</div><div className="text-2xl font-extrabold font-mono text-white">{totalPlayersCount}</div></Card>
          <Card><div className="text-[10px] uppercase tracking-widest text-slate-600 mb-1">Готових</div><div className="text-2xl font-extrabold font-mono text-status-ok">{totalOk}</div></Card>
          <Card><div className="text-[10px] uppercase tracking-widest text-slate-600 mb-1">Обмежених</div><div className="text-2xl font-extrabold font-mono text-status-warn">{totalWarn}</div></Card>
          <Card><div className="text-[10px] uppercase tracking-widest text-slate-600 mb-1">Недоступні (лазарет)</div><div className="text-2xl font-extrabold font-mono text-status-danger">{totalDanger}</div></Card>
        </div>
        <div className="mt-3 space-y-2">{(teams??[]).map((team:any)=>{const teamAvail = availability.byTeam[team.id]; const ok = teamAvail?.available ?? 0; const teamTotal = teamAvail?.total ?? 0; const pct = teamTotal > 0 ? Math.round((ok/teamTotal)*100) : 100; return(<Card key={team.id}><div className="flex justify-between items-center"><div className="text-sm font-semibold text-white">{team.name}</div><div className="flex items-center gap-3"><div className="h-1.5 rounded-full bg-surface-raised w-24 overflow-hidden"><div className="h-full rounded-full bg-status-ok transition-all" style={{width:`${pct}%`}}/></div><span className="text-xs font-mono text-slate-400">{ok}/{teamTotal}</span></div></div></Card>);})}</div>
      </section>

      <section><h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider mb-3">Нові випадки ({formatCaseCountBreakdown(newInjuries ?? [])})</h2>
        {(newInjuries??[]).length===0?<Card><p className="text-status-ok text-sm text-center py-3">Нових травм та захворювань не зафіксовано ✓</p></Card>:
        <div className="space-y-2">{(newInjuries??[]).map((inj:any)=>{const ill=isIllnessCase(inj);return(<Card key={inj.id}><div className="flex justify-between items-start gap-3"><div><div className="font-bold text-white text-sm flex items-center gap-2">{inj.players.last_name} {inj.players.first_name}{ill&&<span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-semibold">Захворювання</span>}</div><div className="text-xs text-slate-500 mt-0.5">{inj.players.teams.name} · {formatMedicalCaseType(inj)} — {formatMedicalCaseLocation(inj)} · {SEVERITY_UA[inj.severity]}</div></div><Badge variant={vasVariant(inj.vas_score)}>ВАШ {inj.vas_score}/10</Badge></div></Card>);})}</div>}
      </section>

      <section><h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider mb-3">Повернулися ({formatCaseCountBreakdown(closedInjuries ?? [])})</h2>
        {(closedInjuries??[]).length===0?<Card><p className="text-slate-500 text-sm text-center py-3">Повернень не було</p></Card>:
        <div className="space-y-2">{(closedInjuries??[]).map((inj:any)=>{const ill=isIllnessCase(inj);return(<Card key={inj.id}><div className="flex justify-between items-center"><div><div className="text-sm font-semibold text-white flex items-center gap-2">{inj.players.last_name} {inj.players.first_name}{ill&&<span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-semibold">Захворювання</span>}</div><div className="text-xs text-slate-500">{inj.players.teams.name} · {formatMedicalCaseType(inj)} — {formatMedicalCaseLocation(inj)}{inj.days_missed!=null&&<> · {inj.days_missed} дн.</>}</div></div><Badge variant="ok">Повернувся</Badge></div></Card>);})}</div>}
      </section>

      <section><h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider mb-3">Активні випадки ({formatCaseCountBreakdown(activeInjuries ?? [])})</h2>
        {(activeInjuries??[]).length===0?<Card><p className="text-status-ok text-sm text-center py-3">Активних травм та захворювань немає ✓</p></Card>:
        <div className="space-y-2">{(activeInjuries??[]).map((inj:any)=>{const ill=isIllnessCase(inj);return(<Card key={inj.id}><div className="flex justify-between items-start gap-3"><div><div className="text-sm font-semibold text-white flex items-center gap-2">{inj.players.last_name} {inj.players.first_name}{ill&&<span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-semibold">Захворювання</span>}</div><div className="text-xs text-slate-500 mt-0.5">{inj.players.teams.name} · {formatMedicalCaseType(inj)} — {formatMedicalCaseLocation(inj)}</div>{inj.expected_return_date&&<div className="text-xs text-slate-600 mt-0.5">Повернення: {new Date(inj.expected_return_date).toLocaleDateString("uk-UA")}</div>}</div><div className="flex flex-col items-end gap-1"><Badge variant={vasVariant(inj.vas_score)}>ВАШ {inj.vas_score}/10</Badge><Badge variant={inj.status==="active"?"danger":"warn"}>{STATUS_UA[inj.status]}</Badge></div></div></Card>);})}</div>}
      </section>

      <section><h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider mb-3">Активність за тиждень</h2>
        <div className="grid grid-cols-2 gap-3">
          <Card><div className="text-[10px] uppercase tracking-widest text-slate-600 mb-1">Оглядів</div><div className="text-2xl font-extrabold font-mono text-white">{(weekExams??[]).length}</div></Card>
          <Card><div className="text-[10px] uppercase tracking-widest text-slate-600 mb-1">Записів</div><div className="text-2xl font-extrabold font-mono text-white">{(weekLogs??[]).length}</div></Card>
        </div>
      </section>

      <div className="text-center text-xs text-slate-600 pt-4 border-t border-blue-900/15">Медичний штаб · {reportDate}</div>
    </div></div>
  );
}
