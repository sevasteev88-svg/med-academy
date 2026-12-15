import { createClient } from "@/utils/supabase/server";
import { getCurrentUser, DEFAULT_CLUB_ID } from "@/lib/auth";
import Card from "@/components/ui/Card";
import { INJURY_TYPE_UA, LOCATION_UA, SEVERITY_UA, MECHANISM_UA, POSITION_LABELS, TEAM_CATEGORY_UA, isIllnessCase } from "@/lib/constants";
import BodyHeatmap, { InjuryPoint } from "@/components/statistics/BodyHeatmap";

function daysSince(d:string){return Math.floor((Date.now()-new Date(d).getTime())/86400000);}
function calcDaysMissed(i:any):number{if(i.actual_return_date)return Math.max(0,Math.floor((new Date(i.actual_return_date).getTime()-new Date(i.date_of_injury).getTime())/86400000));if(i.status==="active"||i.status==="rehabilitation")return daysSince(i.date_of_injury);return 0;}

export default async function StatisticsPage() {
  const supabase = await createClient();
  const user = await getCurrentUser();
  const { data: allInjuries } = await supabase.from("injuries").select("*, players!inner ( first_name, last_name, position, teams!inner ( id, name, category ) )").order("date_of_injury", { ascending: false });
  const { data: teams } = await supabase.from("teams").select("id, name, category, sort_order, players ( id )").eq("club_id", user?.clubId || DEFAULT_CLUB_ID).order("sort_order", { ascending: true });
  const allRecords = allInjuries ?? [];
  const injuries = allRecords.filter((i: any) => !isIllnessCase(i));
  const illnesses = allRecords.filter((i: any) => isIllnessCase(i));

  const totalInjuries = injuries.length;
  const totalDaysMissed = injuries.reduce((s,i) => s + calcDaysMissed(i), 0);
  const activeCount = injuries.filter(i => i.status === "active").length;
  const rehabCount = injuries.filter(i => i.status === "rehabilitation").length;
  const closedCount = injuries.filter(i => i.status === "closed").length;
  const avgDaysMissed = closedCount > 0 ? Math.round(injuries.filter(i=>i.status==="closed").reduce((s,i)=>s+calcDaysMissed(i),0)/closedCount) : 0;

  // Окрема статистика захворювань (ГРВІ / лікарняні)
  const totalIllnesses = illnesses.length;
  const activeIllnessCount = illnesses.filter((i: any) => i.status !== "closed").length;
  const closedIllnessCount = illnesses.filter((i: any) => i.status === "closed").length;
  const totalIllnessDays = illnesses.reduce((s, i) => s + calcDaysMissed(i), 0);
  const avgIllnessDays =
    closedIllnessCount > 0
      ? Math.round(
          illnesses
            .filter((i: any) => i.status === "closed")
            .reduce((s, i) => s + calcDaysMissed(i), 0) / closedIllnessCount
        )
      : 0;
  const illnessTeamMap: Record<string, { name: string; count: number; days: number }> = {};
  for (const team of teams ?? []) {
    illnessTeamMap[team.id] = { name: team.name, count: 0, days: 0 };
  }
  for (const ill of illnesses) {
    const tid = (ill as any).players?.teams?.id;
    if (tid && illnessTeamMap[tid]) {
      illnessTeamMap[tid].count++;
      illnessTeamMap[tid].days += calcDaysMissed(ill);
    }
  }
  const illnessByTeam = Object.values(illnessTeamMap)
    .filter((t) => t.count > 0)
    .sort((a, b) => b.count - a.count);

  function buildRanking(key:string, labelMap:Record<string,string>) {
    const map:Record<string,{count:number;days:number}> = {};
    for (const inj of injuries) { const val=(inj as any)[key] as string; if(!map[val])map[val]={count:0,days:0}; map[val].count++; map[val].days+=calcDaysMissed(inj); }
    return Object.entries(map).map(([k,v])=>({name:labelMap[k]??k,count:v.count,days:v.days})).sort((a,b)=>b.count-a.count);
  }
  const byType=buildRanking("injury_type",INJURY_TYPE_UA); const byLocation=buildRanking("location",LOCATION_UA);
  const bySeverity=buildRanking("severity",SEVERITY_UA); const byMechanism=buildRanking("mechanism",MECHANISM_UA);

  const posByPos:Record<string,{count:number;days:number}> = {};
  for (const inj of injuries) { const pos=(inj as any).players.position; if(!posByPos[pos])posByPos[pos]={count:0,days:0}; posByPos[pos].count++; posByPos[pos].days+=calcDaysMissed(inj); }
  const byPosition = Object.entries(posByPos).map(([k,v])=>({name:POSITION_LABELS[k]??k,count:v.count,days:v.days})).sort((a,b)=>b.count-a.count);

  const teamStats:Record<string,{name:string;category:string;totalPlayers:number;injuries:number;days:number}> = {};
  for (const team of (teams??[])) { teamStats[team.id]={name:team.name,category:team.category,totalPlayers:(team.players??[]).length,injuries:0,days:0}; }
  for (const inj of injuries) { const tid=(inj as any).players.teams.id; if(teamStats[tid]){teamStats[tid].injuries++;teamStats[tid].days+=calcDaysMissed(inj);} }
  const byTeam = Object.values(teamStats).sort((a,b)=>b.injuries-a.injuries);

  const playerDays:Record<string,{name:string;team:string;days:number;count:number}> = {};
  for (const inj of injuries) { const pid=(inj as any).players.last_name+" "+(inj as any).players.first_name; if(!playerDays[pid])playerDays[pid]={name:pid,team:(inj as any).players.teams.name,days:0,count:0}; playerDays[pid].days+=calcDaysMissed(inj); playerDays[pid].count++; }
  const topMissed = Object.values(playerDays).sort((a,b)=>b.days-a.days).slice(0,5);
  // ── Класифікатор: грейди MLG-R (живі дані) ──
  const muscularInjuries = injuries.filter((i: any) => i.injury_type === "muscular");
  const gradeMap: Record<string, number> = { "0": 0, "1": 0, "2": 0, "3": 0 };
  let gradedCount = 0;
  for (const inj of injuries) {
    if ((inj as any).mlgr_grade != null) {
      gradeMap[String((inj as any).mlgr_grade)] = (gradeMap[String((inj as any).mlgr_grade)] ?? 0) + 1;
      gradedCount++;
    }
  }
  const gradeRows = ["0", "1", "2", "3"].map((g) => ({ grade: g, count: gradeMap[g] ?? 0 }));

  // ── Рецидиви (заглушка поки немає даних) ──
  const reinjuryCount = injuries.filter((i: any) => (i.mlgr_reinjury ?? 0) > 0).length;

  // ── Травми для аналізу RTP прогнозу vs факту ──
  const closedClassified = injuries.filter((i: any) => i.status === "closed" && (i.rtp_min_days != null || i.is_classified));

  // ── Дані для анатомічної теплової карти ──
  const injuryPoints: InjuryPoint[] = injuries.map((i: any) => ({
    id: i.id,
    location: i.location,
    side: i.side,
    injury_type: i.injury_type,
    severity: i.severity,
    status: i.status,
    player_name: `${i.players?.last_name ?? ""} ${i.players?.first_name ?? ""}`.trim() || "Гравець",
    team_name: i.players?.teams?.name ?? "—",
    days_missed: calcDaysMissed(i),
  }));

  return (
    <div className="min-h-screen bg-transparent text-slate-100 p-4 sm:p-6 md:p-8">
      <div className="max-w-6xl mx-auto space-y-6">
        <header className="pb-4 border-b border-sky-500/15">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.8)]" />
            <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">
              Статистика та аналітика травматизму
            </h1>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Зведена епідеміологія, розподіл локалізацій та аналіз ефективності реабілітації
          </p>
        </header>

        {/* Метрики */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="p-4 rounded-2xl bg-slate-900/60 backdrop-blur-md border border-sky-500/15 shadow-[0_4px_20px_rgba(0,0,0,0.3)]">
            <div className="text-[10px] uppercase tracking-wider text-slate-400 font-bold mb-1">Всього травм</div>
            <div className="text-2xl font-black font-mono text-white">{totalInjuries}</div>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/60 backdrop-blur-md border border-rose-500/20 shadow-[0_4px_20px_rgba(0,0,0,0.3)]">
            <div className="text-[10px] uppercase tracking-wider text-rose-400 font-bold mb-1">Днів пропущено</div>
            <div className="text-2xl font-black font-mono text-rose-400">{totalDaysMissed}</div>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/60 backdrop-blur-md border border-rose-500/20 shadow-[0_4px_20px_rgba(0,0,0,0.3)]">
            <div className="text-[10px] uppercase tracking-wider text-rose-400 font-bold mb-1">Активних</div>
            <div className="text-2xl font-black font-mono text-white">{activeCount}</div>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/60 backdrop-blur-md border border-amber-500/20 shadow-[0_4px_20px_rgba(0,0,0,0.3)]">
            <div className="text-[10px] uppercase tracking-wider text-amber-400 font-bold mb-1">Реабілітація</div>
            <div className="text-2xl font-black font-mono text-amber-400">{rehabCount}</div>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/60 backdrop-blur-md border border-emerald-500/20 shadow-[0_4px_20px_rgba(0,0,0,0.3)] col-span-2 sm:col-span-1">
            <div className="text-[10px] uppercase tracking-wider text-emerald-400 font-bold mb-1">Сер. пропуск</div>
            <div className="text-2xl font-black font-mono text-white">{avgDaysMissed} <span className="text-xs text-slate-400 font-normal">дн.</span></div>
          </div>
        </div>

      {/* Інтерактивна анатомічна теплова карта */}
      <BodyHeatmap injuries={injuryPoints} />

      <section><h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider mb-3">По командах</h2><div className="grid gap-3 md:grid-cols-2">{byTeam.map(t=>(<Card key={t.name}><div className="flex justify-between items-center"><div><div className="text-sm font-bold text-white">{t.name}</div><div className="text-xs text-slate-500">{t.totalPlayers} гравців · {TEAM_CATEGORY_UA[t.category]}</div></div><div className="text-right"><div className="text-lg font-extrabold font-mono text-white">{t.injuries}</div><div className="text-[10px] text-slate-500">{t.days} дн.</div></div></div></Card>))}</div></section>
      <div className="grid md:grid-cols-2 gap-3">
        <RankingCard title="По типу" items={byType} colorClass="bg-status-danger" />
        <RankingCard title="По локалізації" items={byLocation} colorClass="bg-status-warn" />
        <RankingCard title="По тяжкості" items={bySeverity} colorClass="bg-blue-500" />
        <RankingCard title="По позиції" items={byPosition} colorClass="bg-purple-500" />
      </div>
      <div className="grid md:grid-cols-2 gap-3">
        <RankingCard title="По механізму" items={byMechanism} colorClass="bg-cyan-500" />
        <Card><div className="text-xs text-slate-500 mb-3 font-semibold">Топ пропущених днів</div><div className="space-y-2">{topMissed.map((p,i)=>(<div key={p.name} className="flex justify-between items-center"><div className="flex items-center gap-2 min-w-0"><span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 ${i===0?"bg-status-danger/20 text-status-danger":i===1?"bg-status-warn/20 text-status-warn":"bg-slate-800 text-slate-500"}`}>{i+1}</span><div className="min-w-0"><div className="text-sm text-white truncate">{p.name}</div><div className="text-[10px] text-slate-600">{p.team} · {p.count} травм</div></div></div><span className="text-sm font-mono font-bold text-status-danger shrink-0">{p.days} дн.</span></div>))}</div></Card>
      </div>
      <section>
        <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider mb-3">Класифікатор м'язових травм</h2>
        <div className="grid md:grid-cols-3 gap-3">

          {/* Грейди MLG-R — живі дані */}
          <Card>
            <div className="text-xs text-slate-500 mb-3 font-semibold">Грейди MLG-R</div>
            {gradedCount === 0 ? (
              <p className="text-xs text-slate-600 py-2">Немає класифікованих травм</p>
            ) : (
              <div className="space-y-2">
                {gradeRows.map((r) => {
                  const max = Math.max(1, ...gradeRows.map((x) => x.count));
                  return (
                    <div key={r.grade} className="flex justify-between items-center">
                      <span className="text-sm text-slate-300">Grade {r.grade}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="h-1.5 rounded-full bg-blue-500/30 w-16 overflow-hidden">
                          <div className="h-full rounded-full bg-blue-500" style={{ width: `${(r.count / max) * 100}%` }} />
                        </div>
                        <span className="text-xs font-mono text-slate-400 w-6 text-right">{r.count}</span>
                      </div>
                    </div>
                  );
                })}
                <div className="text-[10px] text-slate-600 pt-1">
                  Класифіковано: {gradedCount} з {muscularInjuries.length} м'язових
                </div>
              </div>
            )}
          </Card>

          {/* Рецидиви — заглушка поки немає даних */}
          <Card>
            <div className="text-xs text-slate-500 mb-3 font-semibold">Рецидиви</div>
            {reinjuryCount > 0 ? (
              <div>
                <div className="text-2xl font-extrabold font-mono text-status-danger">{reinjuryCount}</div>
                <div className="text-[10px] text-slate-600 mt-1">травм з рецидивом (MLG-R «R»)</div>
              </div>
            ) : (
              <p className="text-xs text-slate-600 py-2">Дані накопичуються — рецидивів ще не зафіксовано</p>
            )}
          </Card>

          {/* RTP прогноз vs факт — заглушка */}
          <Card>
            <div className="text-xs text-slate-500 mb-3 font-semibold">Прогноз RTP vs факт</div>
            {closedClassified.length > 0 ? (
              <div className="space-y-2">
                {closedClassified.map((inj: any) => {
                  const fact = calcDaysMissed(inj);
                  const min = inj.rtp_min_days, max = inj.rtp_max_days;
                  const inRange = min != null && max != null && fact >= min && fact <= max;
                  return (
                    <div key={inj.id} className="flex justify-between items-center text-xs">
                      <span className="text-slate-400">
                        {(inj.players?.last_name ?? "")} {(inj.players?.first_name?.[0] ?? "")}.
                      </span>
                      <span className="font-mono text-slate-300">
                        {fact} дн. / ~{min}–{max}
                        <span className={inRange ? "text-status-ok ml-1" : "text-status-warn ml-1"}>
                          {inRange ? "✓" : "≠"}
                        </span>
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-slate-600 py-2">Дані накопичуються — потрібні закриті класифіковані травми</p>
            )}
          </Card>

        </div>
      </section>

      {/* Окрема секція захворювань (ГРВІ / лікарняні) */}
      <section className="pt-2 border-t border-cyan-500/15 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-cyan-300 uppercase tracking-wider flex items-center gap-2">
            <span>🤒</span> Захворювання та лікарняні (окремо від травматизму)
          </h2>
          <span className="text-[11px] text-slate-400">Стандарт UEFA / IOC</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-4 rounded-2xl bg-slate-900/60 backdrop-blur-md border border-cyan-500/20">
            <div className="text-[10px] uppercase tracking-wider text-cyan-400 font-bold mb-1">Всього захворювань</div>
            <div className="text-2xl font-black font-mono text-white">{totalIllnesses}</div>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/60 backdrop-blur-md border border-cyan-500/20">
            <div className="text-[10px] uppercase tracking-wider text-amber-400 font-bold mb-1">На лікарняному зараз</div>
            <div className="text-2xl font-black font-mono text-amber-400">{activeIllnessCount}</div>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/60 backdrop-blur-md border border-cyan-500/20">
            <div className="text-[10px] uppercase tracking-wider text-slate-400 font-bold mb-1">Днів простою</div>
            <div className="text-2xl font-black font-mono text-cyan-300">{totalIllnessDays}</div>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/60 backdrop-blur-md border border-cyan-500/20">
            <div className="text-[10px] uppercase tracking-wider text-emerald-400 font-bold mb-1">Сер. тривалість</div>
            <div className="text-2xl font-black font-mono text-white">
              {avgIllnessDays} <span className="text-xs text-slate-400 font-normal">дн.</span>
            </div>
          </div>
        </div>

        {illnessByTeam.length > 0 && (
          <div className="grid gap-3 md:grid-cols-2">
            {illnessByTeam.map((t) => (
              <Card key={t.name}>
                <div className="flex justify-between items-center">
                  <div>
                    <div className="text-sm font-bold text-white">{t.name}</div>
                    <div className="text-xs text-slate-400">Сезонні захворювання / ГРВІ</div>
                  </div>
                  <div className="text-right">
                    <div className="text-lg font-extrabold font-mono text-cyan-300">{t.count}</div>
                    <div className="text-[10px] text-slate-400">{t.days} дн. простою</div>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      {totalInjuries===0&&totalIllnesses===0&&<Card><p className="text-slate-500 text-center py-8">Статистика з&apos;явиться після додавання даних.</p></Card>}
    </div></div>
  );
}

function RankingCard({
  title,
  items,
  colorClass,
}: {
  title: string;
  items: { name: string; count: number; days: number }[];
  colorClass: string;
}) {
  if (!items.length) return null;
  const max = Math.max(1, ...items.map((i) => i.count));
  return (
    <Card>
      <div className="text-xs text-slate-500 mb-3 font-semibold">{title}</div>
      <div className="space-y-2">
        {items.map((item) => (
          <div key={item.name} className="flex justify-between items-center">
            <span className="text-sm text-slate-300 min-w-0 truncate">{item.name}</span>
            <div className="flex items-center gap-2 shrink-0">
              <div className="h-1.5 rounded-full bg-slate-800/80 w-16 overflow-hidden">
                <div
                  className={`h-full rounded-full ${colorClass}`}
                  style={{ width: `${(item.count / max) * 100}%` }}
                />
              </div>
              <span className="text-xs font-mono text-slate-400 w-8 text-right">{item.count}</span>
              <span className="text-[10px] text-slate-400 w-14 text-right">{item.days} дн.</span>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}
