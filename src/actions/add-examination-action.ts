"use server";
import { createClient } from "@/utils/supabase/server";
import { revalidatePath } from "next/cache";
import { assertDoctor } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { getClubDate, getClubTimezone } from "@/lib/club-timezone";
import {
  shouldUpdateInjuryLatestVas,
  validateExaminationDate,
} from "@/lib/examination-date";

export type AddExamState = { error?: string; success?: boolean };

export async function addExaminationAction(
  _prev: AddExamState,
  formData: FormData
): Promise<AddExamState> {
  const auth = await assertDoctor();
  if ("error" in auth) return { error: auth.error };

  const supabase = await createClient();

  const injuryId = formData.get("injuryId") as string;
  const date = ((formData.get("date") as string) || "").trim();
  const vasScore = Number(formData.get("vasScore"));
  const edema = formData.get("edema") as string;
  const hematoma = formData.get("hematoma") as string;
  const rom = formData.get("rom") as string;
  const palpationPain = formData.get("palpationPain") as string;
  const muscleTone = formData.get("muscleTone") as string;
  const objectiveNote = (formData.get("objectiveNote") as string)?.trim();
  const subjectiveNote = (formData.get("subjectiveNote") as string)?.trim();

  // Дії над травмою (не частина огляду)
  const newStatus = formData.get("newStatus") as string;
  const nextExamDate = formData.get("nextExamDate") as string;

  if (!injuryId || !date) return { error: "Заповніть обов'язкові поля" };

  let injuryCheck: any = null;
  {
    const res = await supabase
      .from("injuries")
      .select("id, player_id, date_of_injury, status, actual_return_date, vas_score, initial_vas_score")
      .eq("id", injuryId)
      .eq("club_id", auth.user.clubId)
      .maybeSingle();

    if (res.error && res.error.message?.includes("initial_vas_score")) {
      const fb = await supabase
        .from("injuries")
        .select("id, player_id, date_of_injury, status, actual_return_date, vas_score")
        .eq("id", injuryId)
        .eq("club_id", auth.user.clubId)
        .maybeSingle();
      injuryCheck = fb.data;
    } else {
      injuryCheck = res.data;
    }
  }

  if (!injuryCheck) {
    return { error: "Травму не знайдено або доступ заборонено" };
  }

  const timezone = await getClubTimezone(auth.user.clubId);
  const clubToday = getClubDate(timezone);
  const dateValidation = validateExaminationDate({
    examDate: date,
    todayDate: clubToday,
    injuryDate: injuryCheck.date_of_injury,
  });
  if (!dateValidation.valid) {
    return { error: dateValidation.error };
  }

  const { data: latestExistingExam } = await supabase
    .from("injury_examinations")
    .select("date")
    .eq("injury_id", injuryId)
    .eq("club_id", auth.user.clubId)
    .order("date", { ascending: false })
    .limit(1)
    .maybeSingle();

  // 1. Зберігаємо структурований огляд
  const { error: examErr } = await supabase.from("injury_examinations").insert({
    club_id: auth.user.clubId,
    injury_id: injuryId,
    date,
    vas_score: vasScore,
    edema: edema || "none",
    hematoma: hematoma || "none",
    rom: rom || "full",
    palpation_pain: palpationPain || "none",
    muscle_tone: muscleTone || "normal",
    objective_note: objectiveNote || null,
    subjective_note: subjectiveNote || null,
  });

  if (examErr) return { error: examErr.message };

  // 2. Оновлюємо травму: поточний ВАШ, початковий ВАШ (якщо ще не зафіксовано), статус, дата повернення
  const injuryUpdate: Record<string, unknown> = {};
  if (
    injuryCheck.initial_vas_score === null &&
    injuryCheck.vas_score !== null &&
    injuryCheck.vas_score !== undefined
  ) {
    injuryUpdate.initial_vas_score = injuryCheck.vas_score;
  }
  if (
    shouldUpdateInjuryLatestVas({
      examDate: date,
      latestExamDate: latestExistingExam?.date,
    })
  ) {
    injuryUpdate.vas_score = vasScore;
  }
  if (newStatus) {
    injuryUpdate.status = newStatus;
    if (newStatus === "closed") {
      const alreadyClosedWithDate =
        injuryCheck.status === "closed" && Boolean(injuryCheck.actual_return_date);
      if (!alreadyClosedWithDate) {
        injuryUpdate.actual_return_date = date;
      }
    }
  }
  if (nextExamDate) {
    injuryUpdate.next_exam_date = nextExamDate;
  }

  if (Object.keys(injuryUpdate).length > 0) {
    const { error: updErr } = await supabase
      .from("injuries")
      .update(injuryUpdate)
      .eq("id", injuryId)
      .eq("club_id", auth.user.clubId);

    if (updErr && updErr.message?.includes("initial_vas_score")) {
      const { initial_vas_score: _omit, ...fallbackUpd } = injuryUpdate;
      if (Object.keys(fallbackUpd).length > 0) {
        await supabase
          .from("injuries")
          .update(fallbackUpd)
          .eq("id", injuryId)
          .eq("club_id", auth.user.clubId);
      }
    }
  }

  await logAudit({
    action: "add_examination",
    entity: "examination",
    entityId: injuryId,
    playerId: injuryCheck.player_id,
    meta: {
      date,
      new_status: newStatus || null,
    },
    userId: auth.user.id,
    clubId: auth.user.clubId,
  });

  revalidatePath(`/injuries/${injuryId}`);
  revalidatePath("/injuries");
  revalidatePath("/exams/upcoming");
  revalidatePath("/exams/new");
  revalidatePath("/coach-briefing");
  revalidatePath("/availability");
  revalidatePath("/team/readiness");
  revalidatePath("/");
  return { success: true };
}
