import type { ExerciseLibraryItem, MuscleGroup } from "@/types/exercise-library";
import { CORE_FOOTBALL_EXERCISES } from "./exercises/core-football-exercises.ts";
import { MEDREHAB_IMPORTED_EXERCISES } from "./exercises/medrehab-imported-exercises.ts";

export const EXERCISE_DATABASE: ExerciseLibraryItem[] = [
  ...CORE_FOOTBALL_EXERCISES,
  ...MEDREHAB_IMPORTED_EXERCISES,
];

const EXERCISE_BY_ID = new Map<string, ExerciseLibraryItem>(
  EXERCISE_DATABASE.map((item) => [item.id, item])
);

export function getExerciseById(id: string): ExerciseLibraryItem | undefined {
  return EXERCISE_BY_ID.get(id);
}

/**
 * Фільтрація вправ за критеріями
 */
export function filterExerciseDatabase(criteria: {
  muscleGroup?: string;
  joint?: string;
  injuryTag?: string;
  phase?: string;
  exerciseType?: string;
  onlyWithAnimation?: boolean;
  searchQuery?: string;
}): ExerciseLibraryItem[] {
  return EXERCISE_DATABASE.filter((item) => {
    if (criteria.muscleGroup && criteria.muscleGroup !== "all") {
      if (!item.muscleGroups.includes(criteria.muscleGroup as MuscleGroup)) return false;
    }
    if (criteria.joint && criteria.joint !== "all") {
      if (!item.joints.includes(criteria.joint as ExerciseLibraryItem["joints"][number])) return false;
    }
    if (criteria.injuryTag && criteria.injuryTag !== "all") {
      if (!item.injuryTags.includes(criteria.injuryTag)) return false;
    }
    if (criteria.phase && criteria.phase !== "all") {
      if (item.phase !== criteria.phase && item.phase !== "all") return false;
    }
    if (criteria.exerciseType && criteria.exerciseType !== "all") {
      if (item.exerciseType !== criteria.exerciseType) return false;
    }
    if (criteria.onlyWithAnimation) {
      if (!item.keyframes || item.keyframes.length === 0) return false;
    }
    if (criteria.searchQuery && criteria.searchQuery.trim()) {
      const q = criteria.searchQuery.toLowerCase();
      const matchName = item.name.toLowerCase().includes(q);
      const matchNameEn = item.nameEn?.toLowerCase().includes(q);
      const matchTech = item.technique.toLowerCase().includes(q);
      const matchArea = item.targetArea.toLowerCase().includes(q);
      const matchAngle = item.targetAngle?.toLowerCase().includes(q);
      const matchEquip = item.equipment?.toLowerCase().includes(q);
      const matchSource = item.source?.toLowerCase().includes(q);
      if (
        !matchName &&
        !matchNameEn &&
        !matchTech &&
        !matchArea &&
        !matchAngle &&
        !matchEquip &&
        !matchSource
      ) {
        return false;
      }
    }
    return true;
  });
}
