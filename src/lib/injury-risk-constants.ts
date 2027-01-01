/**
 * Константи та наукові пороги єдиного рушія оцінки ризиків травм (Етап 2а).
 *
 * Політика «чесних індикаторів»:
 * - Жодних псевдо-відсотків ймовірності травми.
 * - Усі пороги мають задокументоване наукове або методичне джерело.
 * - При недостатності даних домен не дає хибних тривог і маркується як insufficient_data.
 */

import { ACWR_THRESHOLDS } from "../types/workload.ts";
import { DEFAULT_READINESS_THRESHOLDS } from "./readiness-constants.ts";
import {
  WEARABLES_BASELINE_REQUIRED_DAYS,
  WEARABLES_BASELINE_WINDOW_DAYS,
} from "./wearables-constants.ts";

export const INJURY_RISK_DISCLAIMER_UA =
  "Орієнтовна оцінка навантажувального ризику, не медичний прогноз";

export const INJURY_RISK_CLINICAL_NOTE_UA =
  "Орієнтовна рекомендація, потребує перевірки лікарем";

export const INJURY_RISK_THRESHOLDS = {
  /**
   * 1. ACWR (Acute:Chronic Workload Ratio)
   * Джерело: Gabbett TJ, Br J Sports Med 2016 ("The training—injury prevention paradox");
   * внутрішнє правило чесних індикаторів MedAcademy (п. 3.1).
   */
  acwrMinDaysMonitored: 28,
  acwrMinChronicSessions: 3,
  acwrWarningThreshold: ACWR_THRESHOLDS.SWEET_SPOT_MAX, // > 1.3 — жовтий сигнал
  acwrCriticalThreshold: ACWR_THRESHOLDS.CAUTION_MAX,   // >= 1.5 — червоний сигнал

  /**
   * 2. Wearables (HRV / RHR Z-score)
   * Джерело: Plews DJ et al., Sports Med 2013; Buchheit M, Int J Sports Physiol Perform 2014.
   * Порівняння виключно з особистою 28-денною нормою (>= 14 записів) одного пристрою та однієї метрики.
   */
  wearablesBaselineWindowDays: WEARABLES_BASELINE_WINDOW_DAYS,   // 28 днів
  wearablesBaselineMinEntries: WEARABLES_BASELINE_REQUIRED_DAYS, // 14 записів
  hrvZWarningThreshold: -1.5,  // <= -1.5 SD — жовтий сигнал
  hrvZCriticalThreshold: -2.0, // <= -2.0 SD — червоний сигнал
  rhrZWarningThreshold: 1.5,   // >= +1.5 SD — жовтий сигнал
  rhrZCriticalThreshold: 2.0,  // >= +2.0 SD — червоний сигнал

  /**
   * 3. Висхідний тренд болю ВАШ (VAS) за 3–5 днів
   * Джерело: мінімальна клінічно значуща зміна VAS >= 2 бали (Kelly AM, Emerg Med J 2001).
   */
  vasTrendWindowDays: 5,
  vasTrendMinPoints: 3,
  vasTrendMinDeltaWarning: 2,      // останній - перший >= 2 при lastVas >= 3
  vasTrendCriticalVasThreshold: 5, // вихід на ВАШ >= 5 або delta >= 3 при lastVas >= 4
  vasStaticCriticalThreshold: 7,   // гострий біль ВАШ >= 7/10

  /**
   * 4. Ранковий велнес (28-дн. Z-score фізичного композиту)
   * Джерело: Hooper SL & Mackinnon LT, Sports Med 1995; клубні пороги readiness-constants.ts.
   */
  wellnessBaselineWindowDays: DEFAULT_READINESS_THRESHOLDS.baselineWindowDays,   // 28 днів
  wellnessBaselineMinDays: DEFAULT_READINESS_THRESHOLDS.baselineRequiredDays,    // 14 днів
  wellnessZWarningThreshold: DEFAULT_READINESS_THRESHOLDS.zScoreYellowThreshold, // <= -1.0 SD
  wellnessZCriticalThreshold: DEFAULT_READINESS_THRESHOLDS.zScoreRedThreshold,   // <= -1.5 SD

  /**
   * 5. Фаза пікового росту PHV (Peak Height Velocity)
   * Джерело: Mirwald RL et al., Med Sci Sports Exerc 2002; Balyi I. LTAD model.
   */
  phvRiskZoneRed: "red",
  phvAmplifiesAcwrThreshold: ACWR_THRESHOLDS.SWEET_SPOT_MAX, // > 1.3 у парі з PHV Red -> critical

  /**
   * 6. Розбіжність суб'єктивного RPE гравця та оцінки тренера (sRPE)
   * Джерело: Foster C et al., J Strength Cond Res 2001; внутрішні правила MedAcademy (п. 8.6).
   */
  rpeDiscrepancyLookbackDays: 2,   // останні 48 годин
  rpeDiscrepancyWarningDiff: 2,    // player_rpe - coach_rpe >= 2
  rpeDiscrepancyCriticalDiff: 3,   // player_rpe - coach_rpe >= 3

  /**
   * 7. Правило композитної ескалації ризику:
   * >= 2 незалежних доменів у жовтій зоні дають високий (червоний) сумарний ризик перевантаження.
   */
  warningDomainsForHighRisk: 2,
} as const;

export const INJURY_RISK_LEVEL_META = {
  high: {
    labelUa: "Високий ризик перевантаження",
    shortLabelUa: "Високий",
    icon: "🔴",
  },
  moderate: {
    labelUa: "Підвищена увага",
    shortLabelUa: "Увага",
    icon: "🟡",
  },
  low: {
    labelUa: "Низький ризик",
    shortLabelUa: "Низький",
    icon: "🟢",
  },
  insufficient_data: {
    labelUa: "Недостатньо даних",
    shortLabelUa: "Збір даних",
    icon: "⚪",
  },
} as const;
