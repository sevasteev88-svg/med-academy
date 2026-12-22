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

export type WeeklyReportWorkloadFlaggedItem = {
  pseudo: string;
  teamClean: string;
  acuteLoad: number;
  weeklyChronicAverage: number;
  acwr: number | null;
  riskZone: string;
  periodTotalAu: number;
};

export type WeeklyReportWorkloadSummary = {
  totalPeriodAu: number;
  uniqueSessionsCount: number;
  fifa11Pct: number;
  sweetSpotCount: number;
  cautionCount: number;
  dangerCount: number;
  underloadCount: number;
  insufficientCount: number;
  flaggedPlayers: WeeklyReportWorkloadFlaggedItem[];
};

export type WeeklyReportWellnessFlaggedItem = {
  pseudo: string;
  teamClean: string;
  filledDays: number;
  totalDays: number;
  redDays: number;
  yellowDays: number;
  painDays: number;
  illnessDays: number;
};

export type WeeklyReportWellnessSummary = {
  compliancePct: number;
  completedEntries: number;
  expectedEntries: number;
  playerSubmissionsCount: number;
  parentSubmissionsCount: number;
  greenCount: number;
  yellowCount: number;
  redCount: number;
  avgSleepQuality: number | null;
  avgFatigue: number | null;
  avgSoreness: number | null;
  painReportsCount: number;
  illnessReportsCount: number;
  flaggedPlayers: WeeklyReportWellnessFlaggedItem[];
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
  periodFrom?: string;
  periodTo?: string;
  daysCount?: number;
  teamLabel?: string;
  newInjuriesCount?: number;
  newIllnessesCount?: number;
  returnedCount?: number;
  viewerRole?: "admin" | "doctor" | "coach";
  workloadSummary?: WeeklyReportWorkloadSummary;
  wellnessSummary?: WeeklyReportWellnessSummary;
};

export const WEEKLY_REPORT_SYSTEM_PROMPT =
  "Ти — провідний лікар спортивної медицини юнацької футбольної академії. Суворо дотримуйся епідеміологічного стандарту UEFA/IOC: спортивні травми (опорно-руховий апарат) та захворювання (ГРВІ, застуда, інфекції, лікарняні) — це принципово різні категорії. Ніколи не об'єднуй їх у спільну статистику травм і ніколи не пов'язуй застуди/захворювання з тренувальним навантаженням. Складай тижневий звіт чітко, лаконічно, з акцентом на профілактику та допуски.";

const RISK_ZONE_UA: Record<string, string> = {
  danger: "Спайк навантаження (≥ 1.5)",
  caution: "Підвищене навантаження (1.3–1.5)",
  underload: "Недонавантаження (< 0.8)",
  sweet_spot: "Оптимум (0.8–1.3)",
  insufficient_data: "Недостатньо даних (< 28 дн.)",
};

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
  const isCoachView = data.viewerRole === "coach";
  const hasPeriod = Boolean(data.periodFrom && data.periodTo);

  const rehabIllnessesBlock =
    rehabIllnesses.length > 0
      ? `\n\n### Відновлення після захворювань (${rehabIllnesses.length}):\n${formatIllnesses(rehabIllnesses, isCoachView)}`
      : "";

  const headerLine = hasPeriod
    ? `Період звіту: ${data.periodFrom} — ${data.periodTo}${data.daysCount ? ` (${data.daysCount} дн.)` : ""}${data.teamLabel ? ` · Команда: ${data.teamLabel}` : ""}\nДата формування: ${today}`
    : `Дата звіту: ${today}`;

  const periodStatsLines = hasPeriod
    ? [
        data.newInjuriesCount !== undefined
          ? `- Нових спортивних травм за період: ${data.newInjuriesCount}`
          : null,
        data.newIllnessesCount !== undefined
          ? `- Нових захворювань за період: ${data.newIllnessesCount}`
          : null,
        data.returnedCount !== undefined
          ? `- Повернулися в стрій за період: ${data.returnedCount}`
          : null,
      ]
        .filter(Boolean)
        .join("\n")
    : "";

  const workloadBlock = data.workloadSummary
    ? `\n\n### Навантаження та ACWR (станом на ${data.periodTo || "сьогодні"}):\n${formatWorkloadSummary(data.workloadSummary)}`
    : "";

  const wellnessBlock = data.wellnessSummary
    ? `\n\n### Ранковий велнес (гравці та батьки):\n${formatWellnessSummary(data.wellnessSummary)}`
    : "";

  let stepNum = 5;
  const extraSections: string[] = [];
  if (data.workloadSummary) {
    extraSections.push(
      `${stepNum}. ## Навантаження та ACWR — підсумок тренувального обсягу (AU), дотримання FIFA 11+, кількість гравців у спайку / контролі / недонавантаженні та рекомендації щодо корекції навантаження.`
    );
    stepNum++;
  }
  if (data.wellnessSummary) {
    extraSections.push(
      `${stepNum}. ## Ранковий велнес (готовність та регулярність) — регулярність заповнення анкет футболістами та батьками, частка зелених/жовтих/червоних днів, сигнали втоми чи дискомфорту.`
    );
    stepNum++;
  }
  extraSections.push(
    `${stepNum}. ## Червона зона та моніторинг росту (PHV) — ${isCoachView ? "гравці у фазі PHV або червоній зоні ризику (без клінічних деталей болю)." : "гравці з ВАШ ≥ 7 та гравці у фазі PHV або червоній зоні ризику."}`
  );
  stepNum++;
  extraSections.push(
    `${stepNum}. ## Рекомендації тренерам — аналіз та коригування тренувальних навантажень формуй ВИКЛЮЧНО на основі спортивних травм, навантажень ACWR, готовності та даних PHV; щодо захворювань/ГРВІ дай лише рекомендації з ізоляції, профілактики поширення інфекції та поступового допуску після одужання.${
      isCoachView
        ? " Оскільки звіт формується для тренера, не давай клінічних призначень чи фармакологічних порад — фокусуйся на адаптації тренувань та направленні до лікаря клубу."
        : ""
    }`
  );

  const reportTitle = hasPeriod
    ? "Склади зведений звіт за обраний період для тренерського штабу українською мовою."
    : "Склади тижневий медичний звіт для тренерського штабу українською мовою.";

  const injuriesStructureLine = isCoachView
    ? "2. ## Спортивні травми (опорно-руховий апарат) — перелік травмованих гравців (локалізація, статус, орієнтовне повернення; без клінічних оцінок болю ВАШ). Якщо спортивних травм немає — чітко вкажи «Спортивних травм немає»."
    : "2. ## Спортивні травми (опорно-руховий апарат) — перелік травмованих гравців (локалізація, тяжкість, ВАШ, орієнтовне повернення). Якщо спортивних травм немає — чітко вкажи «Спортивних травм немає».";

  return `Ти — AI-асистент медичного штабу юнацької футбольної академії.
${reportTitle}

${headerLine}

## Дані для звіту (травми та захворювання суворо розділені):

### Активні спортивні травми (${activeInjuries.length}):
${formatSportInjuries(activeInjuries, isCoachView)}

### Активні захворювання / ГРВІ (${activeIllnesses.length}):
${formatIllnesses(activeIllnesses, isCoachView)}

### Реабілітація після травм (${rehabInjuries.length}):
${formatSportInjuries(rehabInjuries, isCoachView)}${rehabIllnessesBlock}

### Найближчі повернення:
${formatReturns(data.upcomingReturns)}

### Моніторинг росту (PHV):
${formatMaturation(data.maturationAlerts)}${workloadBlock}${wellnessBlock}

### Загальна статистика:
- Спортивних травм (активних): ${activeInjuries.length}
- Захворювань / ГРВІ (активних): ${activeIllnesses.length}${periodStatsLines ? `\n${periodStatsLines}` : ""}
- Всього гравців: ${data.totalPlayers ?? 0}
- Доступних: ${data.availablePlayers ?? 0}
- Недоступних: ${data.unavailablePlayers ?? 0}

## Вимоги до структури звіту (Markdown з заголовками ##):

1. ## Резюме — 2–3 речення: загальна доступність складу, окремо кількість спортивних травм та окремо кількість захворювань (не змішуй їх).
${injuriesStructureLine}
3. ## Захворювання / ГРВІ (не пов'язані з навантаженням) — окремий перелік захворілих гравців (тип захворювання, орієнтовне повернення). Заборонено називати їх «травмами» або приписувати тренувальному навантаженню.
4. ## Реабілітація та повернення — хто проходить реабілітацію і хто повертається найближчим часом (розділяй рекомендації після травм та після ГРВІ).
${extraSections.join("\n")}

Критичне правило форматування кодів гравців:
- Завжди вказуй кожного гравця окремо у точній формі коду (наприклад: Гравець A, Гравець B) — не відмінюй слово «Гравець» (не пиши «Гравця A», «Гравцю B») і не групуй у форматі «Гравців C, D та E».

Пиши стисло, конкретно, без води.
Мова: українська.`;
}

function formatSportInjuries(
  injuries: WeeklyReportCaseItem[] | undefined,
  hideVas: boolean
): string {
  if (!injuries?.length) return "Немає";
  return injuries
    .map((inj) => {
      const pos = inj.position ? `, ${inj.position}` : "";
      const caseType = formatMedicalCaseType(inj);
      const location = formatMedicalCaseLocation(inj);
      const severity = formatSeverity(inj.severity);
      const vas = inj.vas_score ?? inj.vasScore ?? 0;
      const vasPart = hideVas ? "" : `, ВАШ ${vas}/10`;
      const expectedReturn =
        inj.expected_return_date ?? inj.expectedReturn ?? "не визначено";
      return `- ${inj.pseudo} (${inj.teamClean}${pos}): ${caseType} — ${location}, тяжкість: ${severity}${vasPart}, очікуване повернення: ${expectedReturn}`;
    })
    .join("\n");
}

function formatIllnesses(
  illnesses: WeeklyReportCaseItem[] | undefined,
  hideVas: boolean
): string {
  if (!illnesses?.length) return "Немає";
  return illnesses
    .map((ill) => {
      const pos = ill.position ? `, ${ill.position}` : "";
      const caseType = formatMedicalCaseType(ill);
      const location = formatMedicalCaseLocation(ill);
      const severity = formatSeverity(ill.severity);
      const vas = ill.vas_score ?? ill.vasScore ?? 0;
      const vasSuffix = !hideVas && vas > 0 ? `, дискомфорт ВАШ ${vas}/10` : "";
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

function formatWorkloadSummary(ws: WeeklyReportWorkloadSummary): string {
  const lines = [
    `- Загальний обсяг за період: ${ws.totalPeriodAu} AU (унікальних тренувальних сесій: ${ws.uniqueSessionsCount})`,
    `- Виконання FIFA 11+: ${ws.fifa11Pct}%`,
    `- Розподіл ACWR: Оптимум — ${ws.sweetSpotCount}, Контроль — ${ws.cautionCount}, Спайк — ${ws.dangerCount}, Недонавантаження — ${ws.underloadCount}, Недостатньо даних — ${ws.insufficientCount}`,
  ];
  if (ws.flaggedPlayers?.length) {
    lines.push("- Гравці поза оптимальним коридором ACWR:");
    for (const p of ws.flaggedPlayers) {
      const zoneLabel = RISK_ZONE_UA[p.riskZone] || p.riskZone;
      const acwrVal = p.acwr !== null ? p.acwr.toFixed(2) : "н/д";
      lines.push(
        `  - ${p.pseudo} (${p.teamClean}): ACWR ${acwrVal} (${zoneLabel}), гостре ${p.acuteLoad} AU, хронічне ${p.weeklyChronicAverage} AU/т, за період ${p.periodTotalAu} AU`
      );
    }
  }
  return lines.join("\n");
}

function formatWellnessSummary(wn: WeeklyReportWellnessSummary): string {
  const lines = [
    `- Регулярність заповнення: ${wn.compliancePct}% (${wn.completedEntries} з ${wn.expectedEntries})`,
    `- Джерело анкет: футболісти — ${wn.playerSubmissionsCount}, батьки — ${wn.parentSubmissionsCount}`,
    `- Розподіл днів: оптимально (зелений) — ${wn.greenCount}, увага (жовтий) — ${wn.yellowCount}, червоний прапорець — ${wn.redCount}`,
    `- Середні оцінки (1–5): сон — ${wn.avgSleepQuality ?? "н/д"}, втома — ${wn.avgFatigue ?? "н/д"}, крепатура — ${wn.avgSoreness ?? "н/д"}`,
    `- Сигналів болю: ${wn.painReportsCount}, сигналів нездужання: ${wn.illnessReportsCount}`,
  ];
  if (wn.flaggedPlayers?.length) {
    lines.push("- Гравці, що потребують уваги за ранковими анкетами:");
    for (const p of wn.flaggedPlayers) {
      lines.push(
        `  - ${p.pseudo} (${p.teamClean}): заповнено ${p.filledDays}/${p.totalDays} дн., червоних — ${p.redDays}, жовтих — ${p.yellowDays}, біль — ${p.painDays} дн., нездужання — ${p.illnessDays} дн.`
      );
    }
  }
  return lines.join("\n");
}
