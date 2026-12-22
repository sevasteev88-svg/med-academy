import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { assertTeamStaff, isCoach } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { hasConsent } from "@/lib/consents";
import { callAI, createAnonymizer, AI_DISCLAIMER, normalizeAIProvider } from "@/lib/ai";
import { getClubAIConfig, resolveCallAIOverrides } from "@/lib/ai/club-ai-config";
import {
  buildWeeklyReportPrompt,
  splitMedicalCases,
  WEEKLY_REPORT_SYSTEM_PROMPT,
} from "@/lib/ai/weekly-report-prompt";

export const maxDuration = 60;

/**
 * POST /api/ai/weekly-report
 *
 * Приймає агреговані дані за обраний період (медицина, ACWR, ранковий велнес) →
 * перевіряє права ролі та приналежність до клубу/команд тренера →
 * перевіряє згоди неповнолітніх (п. 1.5.3) → знеособлює (п. 1.5.2) →
 * LLM аналізує → регідрує прізвища → додає дисклеймер (п. 1.5.5).
 */
export async function POST(request: NextRequest) {
  const auth = await assertTeamStaff();
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error }, { status: 403 });
  }
  const { user } = auth;
  const isCoachUser = isCoach(user.role);
  const coachTeams = isCoachUser
    ? user.teamIds && user.teamIds.length > 0
      ? user.teamIds
      : user.teamId
        ? [user.teamId]
        : []
    : [];
  const supabase = await createClient();

  try {
    const data = await request.json();

    // 1. Збір ID гравців для перевірки належності клубу/командам та згоди ai_processing (п. 1.5.3)
    const allPlayerIds = new Set<string>();
    const extractId = (item: any) => item?.players?.id || item?.playerId || item?.player_id;

    for (const list of [
      data.activeInjuries,
      data.rehabInjuries,
      data.upcomingReturns,
      data.maturationAlerts,
      data.workloadSummary?.flaggedPlayers,
      data.wellnessSummary?.flaggedPlayers,
    ]) {
      (list || []).forEach((item: any) => {
        const id = extractId(item);
        if (id) allPlayerIds.add(id);
      });
    }

    const validClubPlayerIds = new Set<string>();
    if (allPlayerIds.size > 0) {
      let playersQuery = supabase
        .from("players")
        .select("id")
        .eq("club_id", user.clubId)
        .in("id", Array.from(allPlayerIds));

      if (isCoachUser && coachTeams.length > 0) {
        playersQuery = playersQuery.in("team_id", coachTeams);
      }

      const { data: clubPlayers } = await playersQuery;
      (clubPlayers || []).forEach((p: any) => validClubPlayerIds.add(p.id));
    }

    const consentMap = new Map<string, boolean>();
    await Promise.all(
      Array.from(validClubPlayerIds).map(async (pId) => {
        const allowed = await hasConsent(pId, "ai_processing");
        consentMap.set(pId, allowed);
      })
    );

    const isAllowed = (item: any) => {
      const id = extractId(item);
      if (id && !validClubPlayerIds.has(id)) return false;
      return !id || consentMap.get(id) !== false;
    };

    // Фільтруємо неповнолітніх без діючої згоди на ШІ (і гравців поза командами тренера)
    const allowedActive = (data.activeInjuries || []).filter(isAllowed);
    const allowedRehab = (data.rehabInjuries || []).filter(isAllowed);
    const allowedReturns = (data.upcomingReturns || []).filter(isAllowed);
    const allowedMaturation = (data.maturationAlerts || []).filter(isAllowed);

    // 2. Знеособлення (п. 1.5.2)
    const anonymizer = createAnonymizer();

    const getLastName = (x: any) => x.players?.last_name || x.lastName || "";
    const getFirstName = (x: any) => x.players?.first_name || x.firstName || "";
    const getTeamName = (x: any) => x.players?.teams?.name || x.teamName || "Академія";

    const pseudoInjuries = (list: any[]) =>
      list.map((inj: any) => ({
        ...inj,
        vas_score: isCoachUser ? null : inj.vas_score,
        vasScore: isCoachUser ? null : inj.vasScore,
        pseudo: anonymizer.registerPlayer(getLastName(inj), getFirstName(inj)),
        teamClean: getTeamName(inj),
      }));

    const formattedActive = pseudoInjuries(allowedActive);
    const formattedRehab = pseudoInjuries(allowedRehab);
    const formattedReturns = pseudoInjuries(allowedReturns);
    const formattedMaturation = allowedMaturation.map((m: any) => ({
      ...m,
      pseudo: anonymizer.registerPlayer(getLastName(m), getFirstName(m)),
      teamClean: getTeamName(m),
    }));

    const formattedWorkloadSummary = data.workloadSummary
      ? {
          totalPeriodAu: Number(data.workloadSummary.totalPeriodAu) || 0,
          uniqueSessionsCount: Number(data.workloadSummary.uniqueSessionsCount) || 0,
          fifa11Pct: Number(data.workloadSummary.fifa11Pct) || 0,
          sweetSpotCount: Number(data.workloadSummary.sweetSpotCount) || 0,
          cautionCount: Number(data.workloadSummary.cautionCount) || 0,
          dangerCount: Number(data.workloadSummary.dangerCount) || 0,
          underloadCount: Number(data.workloadSummary.underloadCount) || 0,
          insufficientCount: Number(data.workloadSummary.insufficientCount) || 0,
          flaggedPlayers: (data.workloadSummary.flaggedPlayers || [])
            .filter(isAllowed)
            .map((p: any) => ({
              pseudo: anonymizer.registerPlayer(getLastName(p), getFirstName(p)),
              teamClean: getTeamName(p),
              acuteLoad: Number(p.acuteLoad) || 0,
              weeklyChronicAverage: Number(p.weeklyChronicAverage) || 0,
              acwr: p.acwr !== null && p.acwr !== undefined ? Number(p.acwr) : null,
              riskZone: String(p.riskZone || "insufficient_data"),
              periodTotalAu: Number(p.periodTotalAu) || 0,
            })),
        }
      : undefined;

    const formattedWellnessSummary = data.wellnessSummary
      ? {
          compliancePct: Number(data.wellnessSummary.compliancePct) || 0,
          completedEntries: Number(data.wellnessSummary.completedEntries) || 0,
          expectedEntries: Number(data.wellnessSummary.expectedEntries) || 0,
          playerSubmissionsCount: Number(data.wellnessSummary.playerSubmissionsCount) || 0,
          parentSubmissionsCount: Number(data.wellnessSummary.parentSubmissionsCount) || 0,
          greenCount: Number(data.wellnessSummary.greenCount) || 0,
          yellowCount: Number(data.wellnessSummary.yellowCount) || 0,
          redCount: Number(data.wellnessSummary.redCount) || 0,
          avgSleepQuality: data.wellnessSummary.avgSleepQuality ?? null,
          avgFatigue: data.wellnessSummary.avgFatigue ?? null,
          avgSoreness: data.wellnessSummary.avgSoreness ?? null,
          painReportsCount: Number(data.wellnessSummary.painReportsCount) || 0,
          illnessReportsCount: Number(data.wellnessSummary.illnessReportsCount) || 0,
          flaggedPlayers: (data.wellnessSummary.flaggedPlayers || [])
            .filter(isAllowed)
            .map((p: any) => ({
              pseudo: anonymizer.registerPlayer(getLastName(p), getFirstName(p)),
              teamClean: getTeamName(p),
              filledDays: Number(p.filledDays) || 0,
              totalDays: Number(p.totalDays) || 0,
              redDays: Number(p.redDays) || 0,
              yellowDays: Number(p.yellowDays) || 0,
              painDays: Number(p.painDays) || 0,
              illnessDays: Number(p.illnessDays) || 0,
            })),
        }
      : undefined;

    const { injuries: activeSportInjuries, illnesses: activeIllnesses } =
      splitMedicalCases(formattedActive);
    const { injuries: rehabSportInjuries, illnesses: rehabIllnesses } =
      splitMedicalCases(formattedRehab);

    const prompt = buildWeeklyReportPrompt({
      activeInjuries: activeSportInjuries,
      activeIllnesses,
      rehabInjuries: rehabSportInjuries,
      rehabIllnesses,
      upcomingReturns: formattedReturns,
      maturationAlerts: formattedMaturation,
      totalPlayers: data.totalPlayers,
      availablePlayers: data.availablePlayers,
      unavailablePlayers: data.unavailablePlayers,
      periodFrom: typeof data.periodFrom === "string" ? data.periodFrom : undefined,
      periodTo: typeof data.periodTo === "string" ? data.periodTo : undefined,
      daysCount: typeof data.daysCount === "number" ? data.daysCount : undefined,
      teamLabel: typeof data.teamLabel === "string" ? data.teamLabel : undefined,
      newInjuriesCount:
        typeof data.newInjuriesCount === "number" ? data.newInjuriesCount : undefined,
      newIllnessesCount:
        typeof data.newIllnessesCount === "number" ? data.newIllnessesCount : undefined,
      returnedCount:
        typeof data.returnedCount === "number" ? data.returnedCount : undefined,
      viewerRole: user.role,
      workloadSummary: formattedWorkloadSummary,
      wellnessSummary: formattedWellnessSummary,
    });

    // 3. Виклик єдиного AI-модуля (Gemini за замовчуванням / Claude за вибором)
    const clubAi = await getClubAIConfig(user.clubId);
    const { provider, model } = resolveCallAIOverrides(
      clubAi,
      normalizeAIProvider(data?.provider)
    );
    const aiResult = await callAI({
      prompt,
      system: WEEKLY_REPORT_SYSTEM_PROMPT,
      maxTokens: 4000,
      provider,
      model,
    });

    // 4. Регідрація імен у тексті
    const restoredText = anonymizer.restoreText(aiResult.text);

    await logAudit({
      action: "ai_call",
      entity: "ai",
      entityId: "weekly-report",
      meta: {
        provider: aiResult.provider,
        model: aiResult.model,
        endpoint: "/api/ai/weekly-report",
        periodFrom: data.periodFrom ?? null,
        periodTo: data.periodTo ?? null,
        viewerRole: user.role,
      },
      userId: user.id,
      clubId: user.clubId,
    });

    return NextResponse.json({
      report: restoredText,
      disclaimer: AI_DISCLAIMER,
      provider: aiResult.provider,
      model: aiResult.model,
    });
  } catch (err: any) {
    console.error("Weekly report error:", err);
    return NextResponse.json(
      { error: err.message || "Внутрішня помилка сервера" },
      { status: 500 }
    );
  }
}
