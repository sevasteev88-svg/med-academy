import {
  formatMedicalCaseLocation,
  formatMedicalCaseType,
  formatSeverity,
  isIllnessCase,
  type MedicalCaseLabelInput,
} from "../dictionaries.ts";

export type WeeklyReportCaseItem = MedicalCaseLabelInput & {
  pseudo: string;
  teamClean: string;
  position?: string | null;
  severity?: string | null;
  vas_score?: number | null;
  vasScore?: number | null;
  expected_return_date?: string | null;
  expectedReturn?: string | null;
};

export type WeeklyReportMaturationItem = {
  pseudo: string;
  teamClean: string;
  growth_phase?: string | null;
  growthPhase?: string | null;
  risk_zone?: string | null;
  riskZone?: string | null;
};

export type WeeklyReportPromptInput = {
  activeInjuries?: WeeklyReportCaseItem[];
  activeIllnesses?: WeeklyReportCaseItem[];
  rehabInjuries?: WeeklyReportCaseItem[];
  rehabIllnesses?: WeeklyReportCaseItem[];
  upcomingReturns?: WeeklyReportCaseItem[];
  maturationAlerts?: WeeklyReportMaturationItem[];
  totalPlayers?: number;
  availablePlayers?: number;
  unavailablePlayers?: number;
};

export const WEEKLY_REPORT_SYSTEM_PROMPT =
  "Ти — провідний лікар спортивної медицини юнацької футбольної академії. Суворо дотримуйся епідеміологічного стандарту UEFA/IOC: спортивні травми (опорно-руховий апарат) та захворювання (ГРВІ, застуда, інфекції, лікарняні) — це принципово різні категорії. Ніколи не об'єднуй їх у спільну статистику травм і ніколи не пов'язуй застуди/захворювання з тренувальним навантаженням. Складай тижневий звіт чітко, лаконічно, з акцентом на профілактику та допуски.";

export function splitMedicalCases<T extends MedicalCaseLabelInput>(
  items: T[] | undefined
): { injuries: T[]; illnesses: T[] } {
  const injuries: T[] = [];
  const illnesses: T[] = [];

  for (const item of items ?? []) {
    if (isIllnessCase(item)) {
      illnesses.push(item);
    } else {
      injuries.push(item);
    }
  }

  return { injuries, illnesses };
}

export function buildWeeklyReportPrompt(data: WeeklyReportPromptInput): string {
  const today = new Date().toLocaleDateString("uk-UA", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  const activeInjuries = data.activeInjuries ?? [];
  const activeIllnesses = data.activeIllnesses ?? [];
  const rehabInjuries = data.rehabInjuries ?? [];
  const rehabIllnesses = data.rehabIllnesses ?? [];

  const rehabIllnessesBlock =
    rehabIllnesses.length > 0
      ? `\n\n### Відновлення після захворювань (${rehabIllnesses.length}):\n${formatIllnesses(rehabIllnesses)}`
      : "";

  return `Ти — AI-асистент медичного штабу юнацької футбольної академії.
Склади тижневий медичний звіт для тренерського штабу українською мовою.

Дата звіту: ${today}

## Дані для звіту (травми та захворювання суворо розділені):

### Активні спортивні травми (${activeInjuries.length}):
${formatSportInjuries(activeInjuries)}

### Активні захворювання / ГРВІ (${activeIllnesses.length}):
${formatIllnesses(activeIllnesses)}

### Реабілітація після травм (${rehabInjuries.length}):
${formatSportInjuries(rehabInjuries)}${rehabIllnessesBlock}

### Найближчі повернення:
${formatReturns(data.upcomingReturns)}

### Моніторинг росту (PHV):
${formatMaturation(data.maturationAlerts)}

### Загальна статистика:
- Спортивних травм (активних): ${activeInjuries.length}
- Захворювань / ГРВІ (активних): ${activeIllnesses.length}
- Всього гравців: ${data.totalPlayers ?? 0}
- Доступних: ${data.availablePlayers ?? 0}
- Недоступних: ${data.unavailablePlayers ?? 0}

## Вимоги до структури звіту (Markdown з заголовками ##):

1. ## Резюме — 2–3 речення: загальна доступність складу, окремо кількість спортивних травм та окремо кількість захворювань (не змішуй їх).
2. ## Спортивні травми (опорно-руховий апарат) — перелік травмованих гравців (локалізація, тяжкість, ВАШ, орієнтовне повернення). Якщо спортивних травм немає — чітко вкажи «Спортивних травм немає».
3. ## Захворювання / ГРВІ (не пов'язані з навантаженням) — окремий перелік захворілих гравців (тип захворювання, орієнтовне повернення). Заборонено називати їх «травмами» або приписувати тренувальному навантаженню.
4. ## Реабілітація та повернення — хто проходить реабілітацію і хто повертається найближчим часом (розділяй рекомендації після травм та після ГРВІ).
5. ## Червона зона та моніторинг росту (PHV) — гравці з ВАШ ≥ 7 та гравці у фазі PHV або червоній зоні ризику.
6. ## Рекомендації тренерам — аналіз та коригування тренувальних навантажень формуй ВИКЛЮЧНО на основі спортивних травм і даних PHV; щодо захворювань/ГРВІ дай лише рекомендації з ізоляції, профілактики поширення інфекції та поступового допуску після одужання.

Критичне правило форматування кодів гравців:
- Завжди вказуй кожного гравця окремо у точній формі коду (наприклад: Гравець A, Гравець B) — не відмінюй слово «Гравець» (не пиши «Гравця A», «Гравцю B») і не групуй у форматі «Гравців C, D та E».

Пиши стисло, конкретно, без води.
Мова: українська.`;
}

function formatSportInjuries(injuries: WeeklyReportCaseItem[] | undefined): string {
  if (!injuries?.length) return "Немає";
  return injuries
    .map((inj) => {
      const pos = inj.position ? `, ${inj.position}` : "";
      const caseType = formatMedicalCaseType(inj);
      const location = formatMedicalCaseLocation(inj);
      const severity = formatSeverity(inj.severity);
      const vas = inj.vas_score ?? inj.vasScore ?? 0;
      const expectedReturn =
        inj.expected_return_date ?? inj.expectedReturn ?? "не визначено";
      return `- ${inj.pseudo} (${inj.teamClean}${pos}): ${caseType} — ${location}, тяжкість: ${severity}, ВАШ ${vas}/10, очікуване повернення: ${expectedReturn}`;
    })
    .join("\n");
}

function formatIllnesses(illnesses: WeeklyReportCaseItem[] | undefined): string {
  if (!illnesses?.length) return "Немає";
  return illnesses
    .map((ill) => {
      const pos = ill.position ? `, ${ill.position}` : "";
      const caseType = formatMedicalCaseType(ill);
      const location = formatMedicalCaseLocation(ill);
      const severity = formatSeverity(ill.severity);
      const vas = ill.vas_score ?? ill.vasScore ?? 0;
      const vasSuffix = vas > 0 ? `, дискомфорт ВАШ ${vas}/10` : "";
      const expectedReturn =
        ill.expected_return_date ?? ill.expectedReturn ?? "не визначено";
      return `- ${ill.pseudo} (${ill.teamClean}${pos}): ${caseType} (${location}), тяжкість: ${severity}${vasSuffix}, очікуване повернення: ${expectedReturn}`;
    })
    .join("\n");
}

function formatReturns(returns: WeeklyReportCaseItem[] | undefined): string {
  if (!returns?.length) return "Немає запланованих повернень";
  return returns
    .map((r) => {
      const categoryTag = isIllnessCase(r) ? "Захворювання" : "Травма";
      const title = `${formatMedicalCaseType(r)} — ${formatMedicalCaseLocation(r)}`;
      const expectedReturn =
        r.expected_return_date ?? r.expectedReturn ?? "не визначено";
      return `- ${r.pseudo} (${r.teamClean}): [${categoryTag}] ${title}, очікуване повернення: ${expectedReturn}`;
    })
    .join("\n");
}

function formatMaturation(
  alerts: WeeklyReportMaturationItem[] | undefined
): string {
  if (!alerts?.length) return "Немає даних або всі в зеленій зоні";
  return alerts
    .map(
      (a) =>
        `- ${a.pseudo} (${a.teamClean}): фаза ${a.growth_phase ?? a.growthPhase}, зона ризику: ${a.risk_zone ?? a.riskZone}`
    )
    .join("\n");
}
