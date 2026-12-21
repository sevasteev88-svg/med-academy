import type { CoachTrainingRsvpView } from "./training-rsvp";

export type RpeScore = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

export type AttendanceStatus = "present" | "absent";

export type Fifa11Status = "none" | "partial" | "full";

export const FIFA11_STATUS_UA: Record<
  Fifa11Status,
  { label: string; shortLabel: string; colorClass: string }
> = {
  none: {
    label: "Не виконувалась",
    shortLabel: "Ні",
    colorClass: "bg-slate-900 text-slate-400 border-slate-700",
  },
  partial: {
    label: "Частково",
    shortLabel: "Частково",
    colorClass: "bg-amber-500/20 text-amber-300 border-amber-500/40",
  },
  full: {
    label: "Повністю",
    shortLabel: "Повністю",
    colorClass: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
  },
};

export interface Fifa11ComplianceSummary {
  totalSessions: number;
  fullCount: number;
  partialCount: number;
  noneCount: number;
  compliantCount: number;
  compliancePercent: number;
  fullPercent: number;
}

export type TrainingSessionType =
  | "match"
  | "training_team"
  | "individual_rehab"
  | "gym_strength"
  | "recovery";

export type SessionRpeEntry = {
  id: string;
  player_id: string;
  club_id?: string;
  team_id?: string | null;
  team_session_id?: string | null;
  date: string;
  session_type: TrainingSessionType;
  duration_minutes: number;
  rpe_score: RpeScore;
  coach_rpe?: RpeScore | null;
  player_rpe?: RpeScore | null;
  attendance_status?: AttendanceStatus;
  absence_reason?: string | null;
  fifa11_status?: Fifa11Status;
  session_source?: "manual" | "microcycle_plan" | "telegram_bot" | "telegram_miniapp";
  workload_au: number;
  notes?: string | null;
  created_at: string;
};

export type AcwrRiskZone =
  | "insufficient_data"
  | "underload"
  | "sweet_spot"
  | "caution"
  | "danger";

export type PlayerWorkloadSummary = {
  playerId: string;
  playerName: string;
  teamName: string;
  position: string;
  acuteLoad: number;
  chronicLoad: number;
  weeklyChronicAverage: number;
  acwr: number | null;
  riskZone: AcwrRiskZone;
  isInsufficientData?: boolean;
  recentSessionsCount: number;
  lastSessionDate: string | null;
  lastSessionRpe: number | null;
  lastSessionWorkload: number | null;
  attendanceStatus?: AttendanceStatus;
  rpeDiscrepancy?: {
    coachRpe: number;
    playerRpe: number;
    diff: number;
  } | null;
};

export type PlayerSessionFeedback = {
  sorenessLocations?: string[];
  hasContusion?: boolean;
  notes?: string;
  submittedAt?: string;
};

export type PlayerSessionFeedbackInput = {
  playerId: string;
  portalToken?: string;
  date?: string;
  sessionType: TrainingSessionType;
  durationMinutes: number;
  playerRpe: RpeScore;
  muscleSorenessLocations?: string[];
  hasContusion?: boolean;
  notes?: string;
};

export type PlayerTodaySession = {
  hasSession: boolean;
  teamSessionId?: string | null;
  sessionType: TrainingSessionType;
  durationMinutes: number;
  coachRpe?: RpeScore | null;
  playerRpe?: RpeScore | null;
  isCompletedByPlayer: boolean;
  feedback?: PlayerSessionFeedback | null;
  opponent?: string | null;
  date: string;
};

export const SORENESS_LOCATIONS: { id: string; label: string; icon: string }[] = [
  { id: "hamstrings", label: "Задня поверхня стегна", icon: "🦵" },
  { id: "groin", label: "Пах / Привідні м'язи", icon: "⚡" },
  { id: "quadriceps", label: "Передня поверхня (квадріцепс)", icon: "🦵" },
  { id: "calves", label: "Литки / Ахілл", icon: "🦶" },
  { id: "glutes", label: "Сідничні м'язи", icon: "🍑" },
  { id: "knee", label: "Коліно", icon: "🩹" },
  { id: "ankle", label: "Гомілкостоп", icon: "🦶" },
  { id: "lower_back", label: "Поперек / Спина", icon: "🦴" },
];

export type TeamTrainingPlayerItem = {
  playerId: string;
  playerName: string;
  position: string;
  isPresent: boolean;
  absenceReason?: string;
  minutes: number;
  rpeScore: RpeScore;
  playerRpe?: RpeScore | null;
  playerFeedback?: PlayerSessionFeedback | null;
  rsvp?: CoachTrainingRsvpView | null;
  availabilityStatus?: "available" | "restricted" | "unavailable";
  maxMinutes?: number | null;
  notes?: string;
};

export type SaveTeamTrainingInput = {
  teamId: string;
  date: string;
  sessionType: TrainingSessionType;
  defaultMinutes: number;
  defaultRpe: RpeScore;
  fifa11Status?: Fifa11Status;
  sessionNotes?: string;
  notifyTelegram?: boolean;
  sessionSource?: "manual" | "microcycle_plan" | "telegram_bot" | "telegram_miniapp";
  players: {
    playerId: string;
    isPresent: boolean;
    absenceReason?: string | null;
    minutes: number;
    rpeScore: RpeScore;
    notes?: string | null;
  }[];
};

export const SESSION_TYPE_UA: Record<TrainingSessionType, { label: string; icon: string }> = {
  match: { label: "Офіційний матч", icon: "⚽" },
  training_team: { label: "Командне тренування", icon: "🏃" },
  individual_rehab: { label: "Індивідуальна реабілітація", icon: "🩹" },
  gym_strength: { label: "Силовий зал (Тренажерний зал)", icon: "🏋️" },
  recovery: { label: "Відновлювальне тренування", icon: "🧘" },
};

export const BORG_CR10_SCALE: Record<RpeScore, { label: string; desc: string; color: string }> = {
  0: { label: "Спокій / Відпочинок", desc: "Без зусиль (відпочинок або відсутній)", color: "#64748b" },
  1: { label: "Дуже легко", desc: "Майже без зусиль (розминка, стретчинг)", color: "#10b981" },
  2: { label: "Легко", desc: "Комфортний темп, вільне спілкування", color: "#10b981" },
  3: { label: "Помірно", desc: "Відчутне навантаження, прискорене дихання", color: "#22c55e" },
  4: { label: "Трохи важко", desc: "Початок накопичення втоми", color: "#84cc16" },
  5: { label: "Важко", desc: "Помітна втома, складно розмовляти", color: "#eab308" },
  6: { label: "Досить важко", desc: "Високий темп, інтенсивні відрізки", color: "#f59e0b" },
  7: { label: "Дуже важко", desc: "Швидкісно-силова робота, високий пульс", color: "#f97316" },
  8: { label: "Надзвичайно важко", desc: "Тяжке виснаження, боротьба з темпом", color: "#ea580c" },
  9: { label: "Майже максимум", desc: "Граничне навантаження (максимальний спринт)", color: "#ef4444" },
  10: { label: "Максимум (All-out)", desc: "Абсолютна межа можливостей організму", color: "#b91c1c" },
};

export const ABSENCE_REASONS = [
  { id: "rest_day", label: "Вихідний день" },
  { id: "recovery", label: "Планове відновлення" },
  { id: "injury", label: "Травма / реабілітація" },
  { id: "illness", label: "Хвороба / застуда" },
  { id: "personal", label: "Сімейні / особисті причини" },
  { id: "school", label: "Навчання / іспити" },
  { id: "unspecified", label: "Без пояснення" },
] as const;

/**
 * Науково-методичні константи моніторингу навантаження (Gabbett ACWR).
 * Пороги є емпіричними орієнтирами контролю тренувального стресу та втоми,
 * а не детермінованими гарантіями або прямими прогнозами травм.
 */
export const ACWR_THRESHOLDS = {
  UNDERLOAD_MAX: 0.8,  // < 0.8: Знижене навантаження (орієнтир ризику деадаптації)
  SWEET_SPOT_MAX: 1.3, // 0.8 – 1.3: Оптимальний коридор навантаження (Sweet Spot)
  CAUTION_MAX: 1.5,    // 1.3 – 1.5: Зона підвищеної уваги та моніторингу відновлення
  // >= 1.5: Зона високого спайку навантаження
  NOTE: "Пороги ACWR (0.8–1.3 та ≥1.5) є емпіричними орієнтирами моніторингу динаміки тренувань і не є абсолютним прогнозом виникнення травм.",
} as const;

/**
 * Розрахунок коефіцієнта ACWR (Gabbett Acute:Chronic Workload Ratio).
 * Суворе наукове правило (3.1): якщо період спостережень менше 28 днів
 * або хронічне навантаження дорівнює 0, повертається статус "insufficient_data".
 * Гравці з недостатніми даними рахуються окремо і не потрапляють до Sweet Spot.
 */
export function calculateAcwr(
  acuteLoad7d: number,
  chronicLoad28d: number,
  options?: { chronicSessionsCount?: number; daysMonitored?: number }
): {
  acwr: number | null;
  riskZone: AcwrRiskZone;
  titleUa: string;
  badgeClass: string;
  isInsufficientData: boolean;
} {
  const weeklyChronic = chronicLoad28d > 0 ? chronicLoad28d / 4 : 0;
  const sessionsCount = options?.chronicSessionsCount ?? (chronicLoad28d > 0 ? 4 : 0);
  const daysMonitored = options?.daysMonitored;

  // Правило «недостатньо даних» (задача 3.1):
  // Потрібно щонайменше 28 днів моніторингу або систематична присутність записів у 28-денному вікні.
  if (
    (daysMonitored !== undefined && daysMonitored < 28) ||
    weeklyChronic === 0 ||
    sessionsCount < 3
  ) {
    return {
      acwr: null,
      riskZone: "insufficient_data",
      titleUa: "Недостатньо даних (потрібно ≥28 днів моніторингу)",
      badgeClass: "bg-slate-800 text-slate-400 border-slate-700",
      isInsufficientData: true,
    };
  }

  const ratio = Math.round((acuteLoad7d / weeklyChronic) * 100) / 100;

  if (ratio < ACWR_THRESHOLDS.UNDERLOAD_MAX) {
    return {
      acwr: ratio,
      riskZone: "underload",
      titleUa: "Недонавантаження (ACWR < 0.8) — орієнтир: ризик деадаптації",
      badgeClass: "bg-blue-500/15 text-blue-400 border-blue-500/30",
      isInsufficientData: false,
    };
  }
  if (ratio <= ACWR_THRESHOLDS.SWEET_SPOT_MAX) {
    return {
      acwr: ratio,
      riskZone: "sweet_spot",
      titleUa: "Зона оптимуму (0.8 – 1.3) — Sweet Spot (орієнтир)",
      badgeClass: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
      isInsufficientData: false,
    };
  }
  if (ratio < ACWR_THRESHOLDS.CAUTION_MAX) {
    return {
      acwr: ratio,
      riskZone: "caution",
      titleUa: "Підвищене навантаження (1.3 – 1.5) — орієнтир: моніторинг",
      badgeClass: "bg-amber-500/15 text-amber-400 border-amber-500/30",
      isInsufficientData: false,
    };
  }
  return {
    acwr: ratio,
    riskZone: "danger",
    titleUa: "Високе навантаження (ACWR ≥ 1.5) — орієнтир: спайк втоми",
    badgeClass: "bg-red-500/15 text-red-400 border-red-500/30 font-bold",
    isInsufficientData: false,
  };
}

export function normalizeFifa11Status(value: unknown): Fifa11Status {
  if (value === "full" || value === "partial" || value === "none") {
    return value;
  }
  return "none";
}

export function extractFifa11StatusFromSession(row: {
  fifa11_status?: unknown;
  notes?: string | null;
}): Fifa11Status {
  if (row.fifa11_status === "full" || row.fifa11_status === "partial") {
    return row.fifa11_status;
  }
  if (row.notes && typeof row.notes === "string" && row.notes.startsWith("[COACH_SESSION]")) {
    try {
      const parsed = JSON.parse(row.notes.replace("[COACH_SESSION]", "").trim());
      if (parsed?.fifa11_status === "full" || parsed?.fifa11_status === "partial") {
        return parsed.fifa11_status;
      }
    } catch {}
  }
  return normalizeFifa11Status(row.fifa11_status);
}

/**
 * Розрахунок % тренувань з виконанням програми FIFA 11+ / 11+ Kids.
 * Дедуплікує індивідуальні записи гравців до рівня командної сесії
 * (за team_session_id або парою team_id + date), виключаючи матчі та дні відновлення.
 */
export function calculateFifa11Compliance(
  sessions: Array<{
    date: string;
    team_id?: string | null;
    team_session_id?: string | null;
    session_type?: string | null;
    fifa11_status?: unknown;
    notes?: string | null;
  }>
): Fifa11ComplianceSummary {
  const sessionMap = new Map<string, Fifa11Status>();

  for (const s of sessions) {
    if (s.session_type === "match" || s.session_type === "recovery") {
      continue;
    }

    let parsedTeamId = s.team_id || null;
    let parsedTeamSessionId = s.team_session_id || null;
    if ((!parsedTeamId || !parsedTeamSessionId) && s.notes && typeof s.notes === "string" && s.notes.startsWith("[COACH_SESSION]")) {
      try {
        const parsed = JSON.parse(s.notes.replace("[COACH_SESSION]", "").trim());
        parsedTeamId = parsedTeamId || parsed?.team_id || null;
        parsedTeamSessionId = parsedTeamSessionId || parsed?.team_session_id || null;
      } catch {}
    }

    const key = parsedTeamSessionId || `${parsedTeamId || "team"}_${s.date}`;
    const status = extractFifa11StatusFromSession(s);
    const prev = sessionMap.get(key);
    // Якщо в одній сесії є записи, беремо найвищий статус (full > partial > none)
    const rank: Record<Fifa11Status, number> = { none: 0, partial: 1, full: 2 };
    if (!prev || rank[status] > rank[prev]) {
      sessionMap.set(key, status);
    }
  }

  let fullCount = 0;
  let partialCount = 0;
  let noneCount = 0;

  for (const st of sessionMap.values()) {
    if (st === "full") fullCount++;
    else if (st === "partial") partialCount++;
    else noneCount++;
  }

  const totalSessions = sessionMap.size;
  const compliantCount = fullCount + partialCount;
  const compliancePercent = totalSessions > 0 ? Math.round((compliantCount / totalSessions) * 100) : 0;
  const fullPercent = totalSessions > 0 ? Math.round((fullCount / totalSessions) * 100) : 0;

  return {
    totalSessions,
    fullCount,
    partialCount,
    noneCount,
    compliantCount,
    compliancePercent,
    fullPercent,
  };
}
