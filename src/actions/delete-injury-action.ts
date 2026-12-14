"use server";
import { createClient } from "@/utils/supabase/server";
import { revalidatePath } from "next/cache";
import { assertDoctor, assertPlayerAccess } from "@/lib/auth";
import { logAudit } from "@/lib/audit";

export async function deleteInjuryAction(injuryId: string, playerId: string) {
  const auth = await assertDoctor();
  if ("error" in auth) return { error: auth.error };

  const playerAccess = await assertPlayerAccess(auth.user, playerId, { allowCoach: false });
  if ("error" in playerAccess) return { error: playerAccess.error };

  const supabase = await createClient();
  const { error } = await supabase
    .from("injuries")
    .delete()
    .eq("id", injuryId)
    .eq("player_id", playerId)
    .eq("club_id", auth.user.clubId);
  if (error) return { error: error.message };

  await logAudit({
    action: "delete_injury",
    entity: "injury",
    entityId: injuryId,
    playerId,
    userId: auth.user.id,
    clubId: auth.user.clubId,
  });

  revalidatePath("/");
  revalidatePath("/injuries");
  revalidatePath("/team/readiness");
  revalidatePath("/availability");
  revalidatePath("/rtp");
  revalidatePath("/exams/upcoming");
  revalidatePath("/players");
  revalidatePath(`/players/${playerId}`);
  return { success: true };
}
