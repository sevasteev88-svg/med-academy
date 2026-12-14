"use server";

import { createClient } from "@/utils/supabase/server";
import { revalidatePath } from "next/cache";
import { assertTeamStaff, assertPlayerAccess, isDoctor } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import type {
  InjuryLocation,
  InjuryMechanism,
  InjurySeverity,
  InjurySide,
  InjuryType,
  InjuryOnset,
  InjuryOccurrence,
} from "@/types/database";

export type CreateInjuryState = {
  error?: string;
  success?: boolean;
};

type CreateInjuryInput = {
  playerId: string;
  injuryType: InjuryType;
  location: InjuryLocation;
  side: InjurySide;
  severity: InjurySeverity;
  mechanism: InjuryMechanism;
  dateOfInjury: string;
  vasScore?: number | null;
  expectedReturnDate?: string;
  description?: string;
  osiicsCode?: string | null;
  onset?: InjuryOnset;
  occurrence?: InjuryOccurrence;
  activityType?: "training" | "match" | "other" | null;
  previousInjuryId?: string | null;
};

async function insertInjury(input: CreateInjuryInput) {
  const auth = await assertTeamStaff();
  if ("error" in auth) return { error: auth.error };

  const playerAccess = await assertPlayerAccess(auth.user, input.playerId, { allowCoach: true });
  if ("error" in playerAccess) return { error: playerAccess.error };

  const supabase = await createClient();

  if (input.previousInjuryId) {
    const { data: prevInjury } = await supabase
      .from("injuries")
      .select("id")
      .eq("id", input.previousInjuryId)
      .eq("player_id", input.playerId)
      .eq("club_id", auth.user.clubId)
      .maybeSingle();

    if (!prevInjury) {
      return { error: "Попередню травму для зв'язку рецидиву не знайдено" };
    }
  }

  // Захист від дублікатів при повторному надсиланні під час проблем із мережею
  const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  const { data: recentDuplicate } = await supabase
    .from("injuries")
    .select("*")
    .eq("club_id", auth.user.clubId)
    .eq("player_id", input.playerId)
    .eq("injury_type", input.injuryType)
    .eq("location", input.location)
    .eq("side", input.side)
    .eq("date_of_injury", input.dateOfInjury)
    .eq("status", "active")
    .gte("created_at", twoMinutesAgo)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (recentDuplicate) {
    return { data: recentDuplicate };
  }

  // Якщо створює тренер, фіксуємо це в описі або метаданих
  const isCoachAuthor = auth.user.role === "coach";
  let finalDescription = input.description?.trim() || "";
  if (isCoachAuthor && !finalDescription.includes("[ЗВІТ ТРЕНЕРА]")) {
    finalDescription = `[ЗВІТ ТРЕНЕРА - ${auth.user.fullName || "Тренер"}]: ${finalDescription || "Первинна фіксація на полі/виїзді"}`;
  }

  const { data, error } = await supabase
    .from("injuries")
    .insert({
      club_id: auth.user.clubId,
      player_id: input.playerId,
      injury_type: input.injuryType,
      location: input.location,
      side: input.side,
      severity: input.severity,
      mechanism: input.mechanism,
      date_of_injury: input.dateOfInjury,
      vas_score: input.vasScore ?? null,
      expected_return_date: input.expectedReturnDate ?? null,
      description: finalDescription || null,
      osiics_code: input.osiicsCode?.trim() || null,
      onset: input.onset || "acute",
      occurrence: input.occurrence || "new",
      activity_type: input.activityType || "training",
      previous_injury_id: input.previousInjuryId || null,
      status: "active",
      // Класифікація (MLG-R/BAMIC/Munich) додається окремо через
      // класифікатор у картці травми — classify-injury-action.
    })
    .select()
    .single();

  if (error) return { error: error.message };

  await logAudit({
    action: "create_injury",
    entity: "injury",
    entityId: data?.id,
    playerId: input.playerId,
    meta: {
      location: input.location,
      side: input.side,
      osiics_code: input.osiicsCode,
      onset: input.onset,
      occurrence: input.occurrence,
    },
    userId: auth.user.id,
    clubId: auth.user.clubId,
  });

  revalidatePath("/injuries", "page");
  revalidatePath("/team/readiness", "page");
  revalidatePath("/players/[id]", "page");
  revalidatePath("/", "page");

  return { data };
}

export async function createInjury(input: CreateInjuryInput) {
  return insertInjury(input);
}

export async function createInjuryAction(
  _state: CreateInjuryState,
  formData: FormData
): Promise<CreateInjuryState> {
  const playerId = formData.get("playerId") as string;
  const injuryType = formData.get("injuryType") as InjuryType;
  const location = formData.get("location") as InjuryLocation;
  const side = (formData.get("side") as InjurySide) ?? "left";
  const severity = formData.get("severity") as InjurySeverity;
  const mechanism = (formData.get("mechanism") as InjuryMechanism) ?? "non_contact";
  const dateOfInjury = formData.get("dateOfInjury") as string;
  const vasScoreRaw = formData.get("vasScore") as string | null;
  const vasScore = vasScoreRaw !== null && vasScoreRaw !== "" ? Number(vasScoreRaw) : null;
  const expectedReturnDate = (formData.get("expectedReturnDate") as string) || undefined;
  const description = (formData.get("description") as string) || undefined;
  const osiicsCode = (formData.get("osiicsCode") as string) || undefined;
  const onset = (formData.get("onset") as InjuryOnset) || "acute";
  const occurrence = (formData.get("occurrence") as InjuryOccurrence) || "new";
  const activityType = (formData.get("activityType") as "training" | "match" | "other") || "training";
  const previousInjuryId = (formData.get("previousInjuryId") as string) || undefined;

  if (!playerId || !injuryType || !location || !severity || !dateOfInjury) {
    return { error: "Заповніть усі обов'язкові поля" };
  }

  const result = await insertInjury({
    playerId,
    injuryType,
    location,
    side,
    severity,
    mechanism,
    dateOfInjury,
    vasScore,
    expectedReturnDate,
    description,
    osiicsCode,
    onset,
    occurrence,
    activityType,
    previousInjuryId,
  });

  if ("error" in result && result.error) return { error: result.error };
  return { success: true };
}
