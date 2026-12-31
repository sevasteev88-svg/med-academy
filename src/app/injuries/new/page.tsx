/**
 * /injuries/new/page.tsx
 */

import { redirect } from "next/navigation";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { getCurrentUser } from "@/lib/auth";
import { canUserAccessTeam } from "@/lib/team-access";
import { getClubDate, getClubTimezone } from "@/lib/club-timezone";
import {
  buildInjuryInitialValuesFromParentMessage,
  buildInjuryInitialValuesFromWellness,
  sanitizeReturnToPath,
} from "@/lib/injury-prefill";
import { formatLocation, isIllnessCase } from "@/lib/dictionaries";
import InjuryForm, { type InjuryFormInitialValues } from "@/components/injuries/InjuryForm";
import PlayerSelectionGrid, { type PlayerSelectionItem, type TeamOption } from "@/components/injuries/PlayerSelectionGrid";
import Link from "next/link";
import type {
  InjuryLocation,
  InjuryMechanism,
  InjuryOnset,
  InjuryOccurrence,
  InjurySeverity,
  InjurySide,
  InjuryType,
} from "@/types/database";

type Props = {
  searchParams: Promise<{
    playerId?: string;
    location?: string;
    side?: string;
    type?: string;
    vas?: string;
    date?: string;
    desc?: string;
    onset?: string;
    mechanism?: string;
    osiics?: string;
    isIllness?: string;
    teamId?: string;
    returnTo?: string;
    fromWellness?: string;
    fromParentMsg?: string;
    kind?: string;
  }>;
};

export default async function NewInjuryPage({ searchParams }: Props) {
  const {
    playerId,
    location,
    side,
    type,
    vas,
    date,
    desc,
    onset,
    mechanism,
    osiics,
    isIllness,
    teamId,
    returnTo,
    fromWellness,
    fromParentMsg,
    kind,
  } = await searchParams;

  const safeReturnTo = sanitizeReturnToPath(returnTo);
  const user = await getCurrentUser();
  const supabase = await createClient();

  const isIllnessBool =
    isIllness === "true" ||
    kind === "illness" ||
    (type === "other" && location === "other");

  const initialValues: InjuryFormInitialValues = {
    injuryType: (type as InjuryType) || (isIllnessBool ? "other" : undefined),
    location: (location as InjuryLocation) || (isIllnessBool ? "other" : undefined),
    side: (side as InjurySide) || (isIllnessBool ? "bilateral" : undefined),
    vasScore: vas !== undefined && vas !== "" ? Number(vas) : (isIllnessBool ? 0 : undefined),
    dateOfInjury: date || undefined,
    description: desc ? decodeURIComponent(desc) : undefined,
    onset: (onset as InjuryOnset) || (isIllnessBool ? "gradual" : undefined),
    mechanism: (mechanism as InjuryMechanism) || (isIllnessBool ? "non_contact" : undefined),
    osiicsCode: osiics || (isIllnessBool ? "INFC" : undefined),
    isIllness: isIllnessBool,
  };

  if (!playerId) {
    const isCoach = user?.role === "coach";
    const coachTeams = isCoach
      ? (user.teamIds && user.teamIds.length > 0 ? user.teamIds : (user.teamId ? [user.teamId] : []))
      : [];

    const [teamsRes, playersRes] = await Promise.all([
      supabase
        .from("teams")
        .select("id, name, sort_order")
        .order("sort_order", { ascending: true }),
      supabase
        .from("players")
        .select(`
          id, first_name, last_name, position, date_of_birth, team_id,
          teams ( id, name ),
          injuries ( id, status, date_of_injury, injury_type )
        `)
        .is("archived_at", null)
        .order("last_name"),
    ]);

    const teamsList: TeamOption[] = (teamsRes.data ?? [])
      .filter((t: any) => !isCoach || coachTeams.length === 0 || coachTeams.includes(t.id));

    const playersList: PlayerSelectionItem[] = (playersRes.data ?? [])
      .filter((p: any) => !isCoach || coachTeams.length === 0 || (p.team_id && coachTeams.includes(p.team_id)))
      .map((p: any) => {
        const activeInjuries = (p.injuries ?? []).filter(
          (inj: any) => inj.status === "active" || inj.status === "rehabilitation"
        );
        const latestInjury = activeInjuries[0];

        return {
          id: p.id,
          first_name: p.first_name,
          last_name: p.last_name,
          position: p.position,
          date_of_birth: p.date_of_birth,
          team_id: p.team_id,
          team_name: p.teams?.name || null,
          active_injuries_count: activeInjuries.length,
          latest_injury_date: latestInjury?.date_of_injury || null,
          latest_injury_type: latestInjury?.injury_type || null,
        };
      });

    const extraParams: Record<string, string> = {};
    if (location) extraParams.location = location;
    if (side) extraParams.side = side;
    if (type) extraParams.type = type;
    if (vas) extraParams.vas = vas;
    if (date) extraParams.date = date;
    if (desc) extraParams.desc = desc;

    return (
      <div className="min-h-screen bg-background text-gray-100">
        <PlayerSelectionGrid
          players={playersList}
          teams={teamsList}
          isIllness={isIllnessBool}
          userRole={user?.role}
          initialTeamId={teamId}
          extraParams={extraParams}
        />
      </div>
    );
  }

  const { data: player } = await supabase
    .from("players")
    .select("id, club_id, team_id, first_name, last_name, position, teams(name)")
    .eq("id", playerId)
    .single();

  if (!player) redirect("/injuries/new");

  const hasStaffAccess =
    Boolean(user) &&
    (!user?.clubId || !player.club_id || user.clubId === player.club_id) &&
    (user?.role !== "coach" || canUserAccessTeam(user, player.team_id));

  let prefilledValues: InjuryFormInitialValues = {};
  let openCases: Array<{
    id: string;
    status: string;
    date_of_injury: string;
    location: string;
    injury_type: string;
    osiics_code: string | null;
  }> = [];

  if (hasStaffAccess) {
    const admin = createAdminClient();
    const clubId = player.club_id || user?.clubId || "";
    const resolvedKind: "injury" | "illness" =
      kind === "illness" || isIllnessBool ? "illness" : "injury";

    const openInjuriesPromise = admin
      .from("injuries")
      .select("id, status, date_of_injury, location, injury_type, osiics_code")
      .eq("player_id", playerId)
      .in("status", ["active", "rehabilitation"])
      .order("date_of_injury", { ascending: false })
      .limit(5);

    const isValidDateParam = Boolean(date && /^\d{4}-\d{2}-\d{2}$/.test(date));
    const isUuidParentMsg = Boolean(
      fromParentMsg &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(fromParentMsg)
    );

    if (fromWellness === "1") {
      const targetDate = isValidDateParam
        ? (date as string)
        : getClubDate(await getClubTimezone(clubId));

      const [weRes, wsRes, clubRes, openRes] = await Promise.all([
        admin
          .from("wellness_entries")
          .select("*")
          .eq("player_id", playerId)
          .eq("date", targetDate)
          .maybeSingle(),
        admin
          .from("wellness_surveys")
          .select("*")
          .eq("player_id", playerId)
          .eq("date", targetDate)
          .maybeSingle(),
        clubId
          ? admin.from("clubs").select("settings").eq("id", clubId).maybeSingle()
          : Promise.resolve({ data: null }),
        openInjuriesPromise,
      ]);

      openCases = (openRes.data as typeof openCases) || [];

      const clubSettings = ((clubRes.data as any)?.settings || {}) as Record<string, any>;
      const storedEntry = clubSettings.wellness_entries_store?.[`${playerId}_${targetDate}`] as
        | Record<string, any>
        | undefined;
      const we = weRes.data as Record<string, any> | null;
      const ws = wsRes.data as Record<string, any> | null;

      let wsExtra: Record<string, any> = {};
      if (ws?.notes && typeof ws.notes === "string" && ws.notes.startsWith("{")) {
        try {
          wsExtra = JSON.parse(ws.notes);
        } catch {}
      }

      const mergedEntry = {
        pain: Boolean(we?.pain ?? storedEntry?.pain ?? wsExtra.pain),
        pain_vas: we?.pain_vas ?? storedEntry?.pain_vas ?? wsExtra.pain_vas ?? null,
        pain_locations:
          (we?.pain_locations?.length ? we.pain_locations : null) ??
          (storedEntry?.pain_locations?.length ? storedEntry.pain_locations : null) ??
          wsExtra.pain_locations ??
          (ws?.soreness_location ? [ws.soreness_location] : []),
        pain_symptoms:
          (we?.pain_symptoms?.length ? we.pain_symptoms : null) ??
          (storedEntry?.pain_symptoms?.length ? storedEntry.pain_symptoms : null) ??
          wsExtra.pain_symptoms ??
          wsExtra.painSymptoms ??
          [],
        pain_comment:
          we?.pain_comment ||
          storedEntry?.pain_comment ||
          wsExtra.pain_comment ||
          wsExtra.painComment ||
          null,
        illness: Boolean(we?.illness ?? storedEntry?.illness ?? wsExtra.illness),
        body_temperature:
          we?.body_temperature ??
          storedEntry?.body_temperature ??
          wsExtra.body_temperature ??
          wsExtra.temperature ??
          null,
        illness_symptoms:
          (we?.illness_symptoms?.length ? we.illness_symptoms : null) ??
          (storedEntry?.illness_symptoms?.length ? storedEntry.illness_symptoms : null) ??
          wsExtra.illness_symptoms ??
          wsExtra.illnessSymptoms ??
          [],
        illness_comment:
          we?.illness_comment ||
          storedEntry?.illness_comment ||
          wsExtra.illness_comment ||
          wsExtra.illnessComment ||
          null,
        comment:
          we?.comment ||
          storedEntry?.comment ||
          wsExtra.comment ||
          (ws?.notes && !String(ws.notes).startsWith("{") ? ws.notes : null) ||
          null,
      };

      prefilledValues = buildInjuryInitialValuesFromWellness({
        kind: resolvedKind,
        date: targetDate,
        entry: mergedEntry,
      });
    } else if (isUuidParentMsg) {
      const [msgRes, openRes] = await Promise.all([
        admin
          .from("parent_messages")
          .select("id, category, message, created_at")
          .eq("id", fromParentMsg!)
          .eq("player_id", playerId)
          .eq("club_id", clubId)
          .maybeSingle(),
        openInjuriesPromise,
      ]);

      openCases = (openRes.data as typeof openCases) || [];

      if (msgRes.data) {
        const msgRow = msgRes.data as { category: string; message: string; created_at: string };
        const msgDate = isValidDateParam
          ? (date as string)
          : msgRow.created_at.slice(0, 10);
        const msgKind: "injury" | "illness" =
          kind === "illness" || msgRow.category === "illness" ? "illness" : "injury";
        prefilledValues = buildInjuryInitialValuesFromParentMessage({
          kind: msgKind,
          date: msgDate,
          message: msgRow.message,
        });
      }
    } else {
      const openRes = await openInjuriesPromise;
      openCases = (openRes.data as typeof openCases) || [];
    }
  }

  const effectiveInitialValues: InjuryFormInitialValues = {
    ...prefilledValues,
    ...(initialValues.injuryType !== undefined ? { injuryType: initialValues.injuryType } : {}),
    ...(initialValues.location !== undefined ? { location: initialValues.location } : {}),
    ...(initialValues.side !== undefined ? { side: initialValues.side } : {}),
    ...(initialValues.vasScore !== undefined ? { vasScore: initialValues.vasScore } : {}),
    ...(initialValues.dateOfInjury !== undefined
      ? { dateOfInjury: initialValues.dateOfInjury }
      : {}),
    ...(initialValues.description !== undefined ? { description: initialValues.description } : {}),
    ...(initialValues.onset !== undefined ? { onset: initialValues.onset } : {}),
    ...(initialValues.mechanism !== undefined ? { mechanism: initialValues.mechanism } : {}),
    ...(initialValues.osiicsCode !== undefined ? { osiicsCode: initialValues.osiicsCode } : {}),
    ...(isIllness !== undefined || initialValues.isIllness
      ? { isIllness: initialValues.isIllness }
      : {}),
  };

  const effectiveIsIllness = Boolean(effectiveInitialValues.isIllness || isIllnessBool);
  const playerTeamName = (player as any)?.teams?.name || "Команда";
  const fallbackReadinessUrl =
    (fromWellness === "1" || Boolean(fromParentMsg)) && (player as any)?.team_id
      ? `/team/readiness?teamId=${encodeURIComponent((player as any).team_id)}${
          date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? `&date=${encodeURIComponent(date)}` : ""
        }#player-${encodeURIComponent(playerId)}`
      : null;
  const effectiveReturnTo = safeReturnTo || fallbackReadinessUrl;
  const successRedirectUrl = effectiveReturnTo
    ? `/players/${playerId}?returnTo=${encodeURIComponent(effectiveReturnTo)}`
    : `/players/${playerId}`;

  const playerName = `${player.last_name} ${player.first_name}`;

  return (
    <div className="min-h-screen bg-background text-gray-100 p-4 sm:p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-800 pb-4">
          <div className="flex flex-wrap items-center gap-3">
            {effectiveReturnTo && (
              <>
                <Link
                  href={effectiveReturnTo}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold bg-sky-500/15 border border-sky-500/40 hover:bg-sky-500/25 text-sky-200 transition-all flex items-center gap-1.5"
                >
                  <span>←</span>
                  <span>
                    {safeReturnTo
                      ? "Назад до світлофора"
                      : `До світлофора (${playerTeamName})`}
                  </span>
                </Link>
                <div className="h-4 w-px bg-gray-800" />
              </>
            )}
            <Link
              href="/injuries/new"
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-900 border border-slate-800 hover:border-slate-700 text-gray-400 hover:text-white transition-all flex items-center gap-1.5"
            >
              <span>←</span>
              <span>Обрати іншого гравця</span>
            </Link>
            <div className="h-4 w-px bg-gray-800" />
            <Link
              href={`/players/${playerId}`}
              className="text-xs text-sky-400 hover:underline font-medium"
            >
              Профіль: {playerName}
            </Link>
          </div>

          <h1 className="text-lg font-black text-white flex items-center gap-2">
            <span>{effectiveIsIllness ? "🤒" : "⚡"}</span>
            <span>{effectiveIsIllness ? "Оформлення лікарняного" : "Фіксація травми"}</span>
            <span className="text-xs font-normal text-gray-400 font-mono">
              ({playerTeamName})
            </span>
          </h1>
        </div>

        {openCases.length > 0 && (
          <div className="p-4 rounded-2xl bg-amber-950/35 border border-amber-500/40 text-amber-100 space-y-2">
            <div className="text-xs font-bold text-amber-300 flex items-center gap-2">
              <span>⚠️</span>
              <span>У гравця вже є активна травма або лікарняний (перевірте перед створенням дубля):</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {openCases.map((c) => {
                const isIll = isIllnessCase({
                  injury_type: c.injury_type,
                  location: c.location,
                  osiics_code: c.osiics_code,
                });
                return (
                  <Link
                    key={c.id}
                    href={`/injuries/${c.id}`}
                    className="px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-xs font-semibold text-amber-100 transition-colors inline-flex items-center gap-2"
                  >
                    <span>{isIll ? "🤒 ГРВІ / Лікарняний" : `🩹 ${formatLocation(c.location)}`}</span>
                    <span className="text-amber-300/80 font-mono">з {c.date_of_injury}</span>
                    <span className="text-sky-300">Відкрити →</span>
                  </Link>
                );
              })}
            </div>
          </div>
        )}

        <InjuryForm
          playerId={playerId}
          playerName={playerName}
          successRedirectUrl={successRedirectUrl}
          initialValues={effectiveInitialValues}
          userRole={user?.role}
        />
      </div>
    </div>
  );
}
