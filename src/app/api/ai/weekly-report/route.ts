import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { assertTeamStaff } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { hasConsent } from "@/lib/consents";
import { callAI, createAnonymizer, AI_DISCLAIMER, normalizeAIProvider } from "@/lib/ai";
import { getClubAIConfig, resolveCallAIOverrides } from "@/lib/ai/club-ai-config";

export const maxDuration = 60;

/**
 * POST /api/ai/weekly-report
 *
 * Приймає агреговані тижневі дані медичного штабу →
 * перевіряє згоди неповнолітніх (п. 1.5.3) → знеособлює (п. 1.5.2) →
 * Claude аналізує → регідрує прізвища для лікаря → додає дисклеймер (п. 1.5.5).
 */
export async function POST(request: NextRequest) {
  // Перевірка авторизації та ролі штабу
  const auth = await assertTeamStaff();
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error }, { status: 403 });
  }
  const { user } = auth;
  const supabase = await createClient();

  try {
    const data = await request.json();

    // 1. Збір ID гравців для перевірки належності клубу та згоди ai_processing (п. 1.5.3)
    const allPlayerIds = new Set<string>();
    const extractId = (item: any) => item?.players?.id || item?.playerId || item?.player_id;

    (data.activeInjuries || []).forEach((i: any) => {
      const id = extractId(i);
      if (id) allPlayerIds.add(id);
    });
    (data.rehabInjuries || []).forEach((i: any) => {
      const id = extractId(i);
      if (id) allPlayerIds.add(id);
    });
    (data.upcomingReturns || []).forEach((r: any) => {
      const id = extractId(r);
      if (id) allPlayerIds.add(id);
    });
    (data.maturationAlerts || []).forEach((m: any) => {
      const id = extractId(m);
      if (id) allPlayerIds.add(id);
    });

    const validClubPlayerIds = new Set<string>();
    if (allPlayerIds.size > 0) {
      const { data: clubPlayers } = await supabase
        .from("players")
        .select("id")
        .eq("club_id", user.clubId)
        .in("id", Array.from(allPlayerIds));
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

    // Фільтруємо неповнолітніх без діючої згоди на ШІ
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

    const prompt = buildPrompt({
      activeInjuries: formattedActive,
      rehabInjuries: formattedRehab,
      upcomingReturns: formattedReturns,
      maturationAlerts: formattedMaturation,
      totalPlayers: data.totalPlayers,
      availablePlayers: data.availablePlayers,
      unavailablePlayers: data.unavailablePlayers,
    });

    const system =
      "Ти — провідний лікар спортивної медицини юнацької футбольної академії. Склади тижневий звіт для тренерського штабу чітко, лаконічно, з акцентом на профілактику та допуски.";

    // 3. Виклик єдиного AI-модуля (Gemini за замовчуванням / Claude за вибором)
    const clubAi = await getClubAIConfig(user.clubId);
    const { provider, model } = resolveCallAIOverrides(
      clubAi,
      normalizeAIProvider(data?.provider)
    );
    const aiResult = await callAI({
      prompt,
      system,
      maxTokens: 4000,
      provider,
      model,
    });

    // 4. Регідрація імен у тексті для лікаря
    const restoredText = anonymizer.restoreText(aiResult.text);

    await logAudit({
      action: "ai_call",
      entity: "ai",
      entityId: "weekly-report",
      meta: {
        provider: aiResult.provider,
        model: aiResult.model,
        endpoint: "/api/ai/weekly-report",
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

function buildPrompt(data: any): string {
  const today = new Date().toLocaleDateString("uk-UA", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  return `Ти — AI-асистент медичного штабу юнацької футбольної академії.
Склади тижневий медичний звіт для тренерського штабу українською мовою.

Дата звіту: ${today}

## Дані для звіту:

### Активні травми (${data.activeInjuries?.length ?? 0}):
${formatInjuries(data.activeInjuries)}

### Реабілітація (${data.rehabInjuries?.length ?? 0}):
${formatInjuries(data.rehabInjuries)}

### Найближчі повернення:
${formatReturns(data.upcomingReturns)}

### Моніторинг росту (PHV):
${formatMaturation(data.maturationAlerts)}

### Загальна статистика:
- Всього гравців: ${data.totalPlayers ?? 0}
- Доступних: ${data.availablePlayers ?? 0}
- Недоступних: ${data.unavailablePlayers ?? 0}

## Вимоги до звіту:

1. **Резюме** — 2-3 речення про загальну ситуацію
2. **Доступність** — хто НЕ може тренуватись/грати, чому, скільки ще
3. **Повернення** — хто повертається цього тижня, з рекомендаціями
4. **Червона зона** — гравці з ВАШ ≥ 7, потребують уваги
5. **Матурація** — гравці у фазі PHV або червоній зоні ризику, рекомендації щодо навантажень
6. **Рекомендації тренерам** — конкретні поради: кого берегти, кому знизити навантаження, на що звернути увагу

Пиши стисло, конкретно, без води, використовуючи коди гравців.
Формат: Markdown з заголовками ##.
Мова: українська.`;
}

function formatInjuries(injuries: any[] | undefined): string {
  if (!injuries?.length) return "Немає";
  return injuries
    .map(
      (inj) =>
        `- ${inj.pseudo} (${inj.teamClean}, ${inj.position ?? ""}): ${inj.location}, ${inj.severity}, ВАШ ${inj.vas_score ?? inj.vasScore}/10, очікуване повернення: ${inj.expected_return_date ?? inj.expectedReturn ?? "не визначено"}`
    )
    .join("\n");
}

function formatReturns(returns: any[] | undefined): string {
  if (!returns?.length) return "Немає запланованих повернень";
  return returns
    .map(
      (r) =>
        `- ${r.pseudo} (${r.teamClean}): ${r.location}, очікуване повернення: ${r.expected_return_date ?? r.expectedReturn}`
    )
    .join("\n");
}

function formatMaturation(alerts: any[] | undefined): string {
  if (!alerts?.length) return "Немає даних або всі в зеленій зоні";
  return alerts
    .map(
      (a) =>
        `- ${a.pseudo} (${a.teamClean}): фаза ${a.growth_phase ?? a.growthPhase}, зона ризику: ${a.risk_zone ?? a.riskZone}`
    )
    .join("\n");
}
