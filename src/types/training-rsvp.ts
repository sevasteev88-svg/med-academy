export type RsvpStatus = "attending" | "absent";

export type RsvpAbsenceReasonId =
  | "illness"
  | "injury"
  | "school"
  | "personal"
  | "other";

export type RsvpSubmittedBy = "parent" | "player";

export interface UpcomingTrainingTarget {
  date: string;
  sessionType: string;
  title: string;
  matchdayLabel?: string | null;
  minutes?: number | null;
  isPlanned: boolean;
}

export interface TrainingRsvpRecord {
  id?: string;
  playerId: string;
  teamId: string | null;
  date: string;
  status: RsvpStatus;
  absenceReason: RsvpAbsenceReasonId | null;
  note: string | null;
  submittedBy: RsvpSubmittedBy;
  updatedAt: string;
}

export interface CoachTrainingRsvpView {
  status: RsvpStatus;
  absenceReason: RsvpAbsenceReasonId | null;
  absenceReasonLabel: string | null;
  workloadReasonId: string | null;
  displayNote: string | null;
  isNoteMasked: boolean;
  submittedBy: RsvpSubmittedBy;
  updatedAt: string;
}

export interface RsvpAbsenceReasonMeta {
  id: RsvpAbsenceReasonId;
  label: string;
  icon: string;
  isMedical: boolean;
  coachWorkloadReasonId: "illness" | "injury" | "school" | "personal" | "unspecified";
  notePlaceholder: string;
}

export const RSVP_ABSENCE_REASONS: RsvpAbsenceReasonMeta[] = [
  {
    id: "illness",
    label: "Хвороба / застуда",
    icon: "🤒",
    isMedical: true,
    coachWorkloadReasonId: "illness",
    notePlaceholder: "Опишіть симптоми для лікаря (тренер деталі не побачить)",
  },
  {
    id: "injury",
    label: "Травма / біль",
    icon: "🩹",
    isMedical: true,
    coachWorkloadReasonId: "injury",
    notePlaceholder: "Де саме болить / що сталося (деталі побачить лише лікар)",
  },
  {
    id: "school",
    label: "Навчання / школа / іспити",
    icon: "📚",
    isMedical: false,
    coachWorkloadReasonId: "school",
    notePlaceholder: "Короткий коментар (за бажанням)",
  },
  {
    id: "personal",
    label: "Сімейні / особисті обставини",
    icon: "👨‍👩‍👦",
    isMedical: false,
    coachWorkloadReasonId: "personal",
    notePlaceholder: "Короткий коментар (за бажанням)",
  },
  {
    id: "other",
    label: "Інша причина",
    icon: "✏️",
    isMedical: false,
    coachWorkloadReasonId: "unspecified",
    notePlaceholder: "Вкажіть коротку причину пропуску",
  },
];

export const COACH_MASKED_RSVP_MEDICAL_NOTE =
  "Медична причина (деталі передано лікарю клубу)";

export function getRsvpAbsenceReasonMeta(
  reason?: string | null
): RsvpAbsenceReasonMeta | null {
  if (!reason) return null;
  return RSVP_ABSENCE_REASONS.find((r) => r.id === reason) ?? null;
}

export function isMedicalRsvpReason(reason?: string | null): boolean {
  return reason === "illness" || reason === "injury";
}

export function shouldNotifyDoctorOnRsvp(status: RsvpStatus): boolean {
  return status === "absent";
}

export function mapRsvpToCoachView(
  rsvp: TrainingRsvpRecord
): CoachTrainingRsvpView {
  const meta = getRsvpAbsenceReasonMeta(rsvp.absenceReason);
  const rawNote = rsvp.note?.trim() || null;
  const isMedicalAbsence =
    rsvp.status === "absent" && isMedicalRsvpReason(rsvp.absenceReason);

  let displayNote: string | null = rawNote;
  let isNoteMasked = false;

  if (isMedicalAbsence && rawNote) {
    displayNote = COACH_MASKED_RSVP_MEDICAL_NOTE;
    isNoteMasked = true;
  }

  return {
    status: rsvp.status,
    absenceReason: rsvp.absenceReason,
    absenceReasonLabel: meta?.label ?? null,
    workloadReasonId: meta?.coachWorkloadReasonId ?? null,
    displayNote,
    isNoteMasked,
    submittedBy: rsvp.submittedBy,
    updatedAt: rsvp.updatedAt,
  };
}

export function getSessionTypeTitleUa(sessionType?: string | null): string {
  switch (sessionType) {
    case "match":
      return "Матч команди";
    case "recovery":
      return "Відновлювальне заняття";
    case "gym_strength":
      return "Силовий зал";
    case "individual_rehab":
      return "Індивідуальна реабілітація";
    default:
      return "Командне тренування";
  }
}

export function selectNextTrainingTarget(params: {
  today: string;
  teamId?: string | null;
  microcyclePlans?: Record<string, any> | null;
  workloadSessions?: Array<{
    id?: string;
    date: string;
    session_type?: string | null;
    duration_minutes?: number | null;
    notes?: string | null;
  }> | null;
}): {
  target: UpcomingTrainingTarget;
  upcomingSessions: Array<{
    id: string;
    date: string;
    sessionType: string;
    title: string;
    matchdayLabel?: string | null;
    minutes?: number | null;
  }>;
} {
  const byDate = new Map<
    string,
    {
      id: string;
      date: string;
      sessionType: string;
      title: string;
      matchdayLabel?: string | null;
      minutes?: number | null;
      sourcePriority: number;
    }
  >();

  const teamId = params.teamId || null;
  const plans = params.microcyclePlans || {};

  if (teamId && plans && typeof plans === "object") {
    for (const [key, plan] of Object.entries(plans)) {
      if (!plan || typeof plan !== "object") continue;
      if (!key.startsWith(`${teamId}_`) && plan.teamId !== teamId) continue;
      const days = Array.isArray(plan.days) ? plan.days : [];
      for (const day of days) {
        if (!day || typeof day !== "object") continue;
        const dDate = String(day.date || "");
        if (!dDate || dDate < params.today) continue;
        if (Boolean(day.isDayOff)) continue;

        const sType = String(day.sessionType || "training_team");
        const mins =
          typeof day.minutes === "number" && day.minutes > 0 ? day.minutes : null;
        byDate.set(dDate, {
          id: `mc_${dDate}`,
          date: dDate,
          sessionType: sType,
          title: getSessionTypeTitleUa(sType),
          matchdayLabel: day.matchdayLabel ? String(day.matchdayLabel) : null,
          minutes: mins,
          sourcePriority: 2,
        });
      }
    }
  }

  for (const s of params.workloadSessions || []) {
    const sDate = String(s.date || "");
    if (!sDate || sDate < params.today) continue;

    const sType = String(s.session_type || "training_team");
    const mins =
      typeof s.duration_minutes === "number" ? Number(s.duration_minutes) : null;
    // Skip explicit day-off rows generated by weekly microcycle planner
    if (mins === 0 && sType === "recovery") continue;

    const existing = byDate.get(sDate);
    if (existing && existing.sourcePriority >= 2) {
      continue;
    }

    if (!existing) {
      byDate.set(sDate, {
        id: String(s.id || `ws_${sDate}`),
        date: sDate,
        sessionType: sType,
        title: getSessionTypeTitleUa(sType),
        matchdayLabel: null,
        minutes: mins && mins > 0 ? mins : null,
        sourcePriority: 1,
      });
    }
  }

  const sorted = Array.from(byDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 5)
    .map(({ sourcePriority: _p, ...rest }) => rest);

  const first = sorted[0];
  const target: UpcomingTrainingTarget = first
    ? {
        date: first.date,
        sessionType: first.sessionType,
        title: first.title,
        matchdayLabel: first.matchdayLabel ?? null,
        minutes: first.minutes ?? null,
        isPlanned: true,
      }
    : {
        date: params.today,
        sessionType: "training_team",
        title: "Сьогоднішнє тренування",
        matchdayLabel: null,
        minutes: null,
        isPlanned: false,
      };

  return {
    target,
    upcomingSessions: sorted,
  };
}

export function shouldApplyRsvpToTrainingRow(params: {
  hasExistingCoachSession: boolean;
  existingSessionSource?: string | null;
  existingSessionCreatedAt?: string | null;
  rsvpUpdatedAt?: string | null;
}): boolean {
  if (!params.hasExistingCoachSession) return true;
  if (params.existingSessionSource === "microcycle_plan") return true;

  if (params.existingSessionCreatedAt && params.rsvpUpdatedAt) {
    const coachTs = Date.parse(params.existingSessionCreatedAt);
    const rsvpTs = Date.parse(params.rsvpUpdatedAt);
    if (Number.isFinite(coachTs) && Number.isFinite(rsvpTs)) {
      return rsvpTs > coachTs;
    }
  }

  return false;
}

export function formatRsvpDateUk(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  try {
    const dt = new Date(`${dateStr}T12:00:00Z`);
    return dt.toLocaleDateString("uk-UA", {
      weekday: "short",
      day: "2-digit",
      month: "2-digit",
      timeZone: "UTC",
    });
  } catch {
    return dateStr;
  }
}

export function buildDoctorAbsenceTelegramHtml(params: {
  playerName: string;
  teamName?: string | null;
  date: string;
  absenceReason: RsvpAbsenceReasonId;
  note?: string | null;
  submittedBy: RsvpSubmittedBy;
  escapeHtml: (s: string) => string;
}): string {
  const meta = getRsvpAbsenceReasonMeta(params.absenceReason);
  const esc = params.escapeHtml;
  const whoLabel =
    params.submittedBy === "parent" ? "👨‍👩‍👦 Від батьків" : "⚽ Від гравця";
  const reasonLabel = meta
    ? `${meta.icon} ${meta.label}`
    : params.absenceReason;
  const teamPart = params.teamName ? ` (${esc(params.teamName)})` : "";
  const formattedDate = formatRsvpDateUk(params.date);

  const lines = [
    "🚫 <b>Відсутність на тренуванні</b>",
    `👤 <b>Гравець:</b> ${esc(params.playerName)}${teamPart}`,
    `📅 <b>Дата заняття:</b> ${esc(formattedDate)}`,
    `📝 <b>Хто відмітив:</b> ${esc(whoLabel)}`,
    `🏷️ <b>Причина:</b> ${esc(reasonLabel)}${
      isMedicalRsvpReason(params.absenceReason) ? " · 🏥 Медична причина" : ""
    }`,
  ];

  const cleanNote = params.note?.trim();
  if (cleanNote) {
    lines.push(`💬 <b>Коментар:</b> ${esc(cleanNote)}`);
  }

  return lines.join("\n");
}
