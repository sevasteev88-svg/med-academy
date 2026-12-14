import type { ExerciseLibraryItem, ExerciseLoadType } from "@/types/exercise-library";

function formatSetsWord(sets: number): string {
  const mod100 = sets % 100;
  const mod10 = sets % 10;
  if (mod100 >= 11 && mod100 <= 19) return "підходів";
  if (mod10 === 1) return "підхід";
  if (mod10 >= 2 && mod10 <= 4) return "підходи";
  return "підходів";
}

/**
 * Форматує підсумковий рядок дозування для вправи ЛФК.
 */
export function formatDosageString(
  sets: number | string,
  reps: string,
  loadType?: ExerciseLoadType,
  loadValue?: string
): string {
  const numericSets = Number(sets);
  const s = Number.isFinite(numericSets) && numericSets > 0 ? numericSets : 3;
  const setsWord = formatSetsWord(s);
  const r = (reps || "10-12 повторень").trim();

  if (!loadType || loadType === "bodyweight") {
    return `${s} ${setsWord} × ${r} (Власна вага)`;
  }
  if (loadType === "rpe") {
    return `${s} ${setsWord} × ${r} @ ${loadValue || "RPE 6-7"}`;
  }
  if (loadType === "percent_bw") {
    return `${s} ${setsWord} × ${r} (${loadValue || "10-15%"} від маси тіла)`;
  }
  if (loadType === "percent_1rm") {
    return `${s} ${setsWord} × ${r} (${loadValue || "60%"} 1RM)`;
  }
  if (loadType === "custom_weight") {
    return `${s} ${setsWord} × ${r} (${loadValue || "вага лікаря"})`;
  }
  return `${s} ${setsWord} × ${r}`;
}

/**
 * Витягує рідні підходи, повторення/секунди та відповідний тип навантаження
 * з поля `defaultSetsReps` та метаданих вправи каталогу.
 */
export function parseExerciseDefaultDosage(
  ex: Pick<ExerciseLibraryItem, "defaultSetsReps" | "exerciseType" | "phase" | "equipment">
): {
  sets: number;
  reps: string;
  loadType: ExerciseLoadType;
  loadValue: string;
} {
  const raw = (ex.defaultSetsReps || "").trim();

  const setsMatch = raw.match(/^(\d+)/);
  const parsedSets = setsMatch ? Number(setsMatch[1]) : 3;
  const sets = Math.min(10, Math.max(1, Number.isFinite(parsedSets) ? parsedSets : 3));

  let reps = "10-12 повторень";
  const multMatch = raw.match(/[×x]\s*(.+)$/i);
  if (multMatch && multMatch[1]) {
    reps = multMatch[1].trim();
  } else {
    const poMatch = raw.match(/\bпо\s+(.+)$/i);
    if (poMatch && poMatch[1]) {
      reps = poMatch[1].trim();
    }
  }

  // Нормалізуємо компактні записи секунд на кшталт "30с", "30–60с" -> "30 сек"
  reps = reps.replace(/(\d)\s*с(?=$|[\s.,;)])/g, "$1 сек");

  const exType = ex.exerciseType;
  const equip = ex.equipment || "";
  const isWeightedIsometric =
    exType === "isometric" && /тренажер|кросовер|штанг|гир|гантел/i.test(equip);

  let loadType: ExerciseLoadType;
  let loadValue = "";

  if (exType === "stretch" || exType === "balance" || (exType === "isometric" && !isWeightedIsometric)) {
    loadType = "bodyweight";
    loadValue = "";
  } else {
    loadType = "rpe";
    if (ex.phase === "early") loadValue = "RPE 5";
    else if (ex.phase === "late_dynamic") loadValue = "RPE 7-8";
    else loadValue = "RPE 6-7";
  }

  return { sets, reps, loadType, loadValue };
}
