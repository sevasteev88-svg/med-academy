export type MuscleGroup =
  | "hamstrings" // Задня поверхня стегна
  | "quadriceps" // Чотириголовий м'яз / передня поверхня стегна
  | "adductors" // Привідні м'язи / пахова зона
  | "calves_achilles" // Гомілка, литка та ахіллове сухожилля
  | "glutes_hips" // Сідничні м'язи та кульшовий суглоб
  | "core_lumbar" // Кор, м'язи живота та поперек
  | "shoulder_upper" // Плечовий пояс та верхній плечовий комплекс
  | "knee_joint" // Колінний суглоб (ПКС, ЗКС, меніски, пателофеморальний синдром)
  | "ankle_joint"; // Гомілкостоп (зв'язки ATFL, CFL, синдесмоз)

export type ExerciseTargetType = "muscle" | "joint" | "injury";

export type RehabPhaseType = "early" | "intermediate" | "late_dynamic" | "all";

export interface ExerciseKeyframe {
  phase: number;
  title: string;
  cue: string;
  img: string;
  angle_badge?: string;
}

export type ExerciseType =
  | "isometric"
  | "dynamic"
  | "strength"
  | "stretch"
  | "balance"
  | "plyometric"
  | "machine"
  | "cardio"
  | "functional"
  | "complex";

export const EXERCISE_TYPE_LABELS: Record<ExerciseType, { label: string; icon: string }> = {
  isometric: { label: "Ізометрика", icon: "🧱" },
  dynamic: { label: "Динаміка / Мобільність", icon: "🔄" },
  strength: { label: "Силове", icon: "💪" },
  stretch: { label: "Розтяжка", icon: "🧘" },
  balance: { label: "Баланс / Пропріоцепція", icon: "⚖️" },
  plyometric: { label: "Пліометрика", icon: "⚡" },
  machine: { label: "Тренажер", icon: "🏋️" },
  cardio: { label: "Кардіо / Біг", icon: "🏃" },
  functional: { label: "Функціональне", icon: "🎯" },
  complex: { label: "Складнокоординаційне", icon: "🧩" },
};

export interface ExerciseLibraryItem {
  id: string;
  name: string;
  nameEn?: string;
  muscleGroups: MuscleGroup[];
  joints: ("knee" | "ankle" | "hip" | "groin" | "spine" | "shoulder")[];
  injuryTags: string[]; // напр., ["hamstring_strain", "acl_tear", "ankle_sprain", "groin_pain", "meniscus"]
  phase: RehabPhaseType;
  exerciseType?: ExerciseType;
  defaultSetsReps: string; // "3 підходи × 10-12 повторень"
  targetArea: string;
  targetAngle?: string;
  technique: string;
  equipment?: string; // "Фітбол", "Еспандер", "Airex подушка", "Власна вага", "Гантелі"
  videoUrl?: string;
  keyframes?: ExerciseKeyframe[];
  precautions?: string; // На що звернути увагу, протипоказання
  source?: string; // Наукове джерело / клінічний протокол
}

export type ExerciseLoadType = "rpe" | "bodyweight" | "percent_bw" | "percent_1rm" | "custom_weight";

export interface CustomRehabPlanItem {
  exerciseId: string;
  name: string;
  setsReps: string;
  targetArea: string;
  technique: string;
  notes?: string;
  source?: string;
  phase?: RehabPhaseType;
  sets?: number | string;
  reps?: string;
  loadType?: ExerciseLoadType;
  loadValue?: string;
  targetAngle?: string;
  keyframes?: ExerciseKeyframe[];
}

export type RehabPlanStatus = "draft" | "approved";

export interface PlayerCustomRehabPlan {
  id?: string;
  player_id: string;
  doctor_name: string;
  title: string;
  muscle_or_injury_focus: string;
  exercises: CustomRehabPlanItem[];
  created_at: string;
  is_active: boolean;
  status?: RehabPlanStatus;
  approved_by?: string;
  approved_at?: string;
  target_injury_id?: string;
  injury_title?: string;
  target_rtp_phase?: number;
}

export const MUSCLE_GROUP_LABELS: Record<MuscleGroup, { label: string; icon: string }> = {
  hamstrings: { label: "Задня поверхня стегна (Хамстрінг)", icon: "🦵" },
  quadriceps: { label: "Чотириголовий м'яз (Квадріцепс)", icon: "⚡" },
  adductors: { label: "Привідні м'язи (Пах / Аддуктори)", icon: "🩲" },
  calves_achilles: { label: "Гомілка, литка та Ахілл", icon: "🦶" },
  glutes_hips: { label: "Сідниці та кульшовий суглоб", icon: "🍑" },
  core_lumbar: { label: "Кор, прес та поперековий відділ", icon: "🧱" },
  shoulder_upper: { label: "Плече та верхній плечовий пояс", icon: "🦾" },
  knee_joint: { label: "Колінний суглоб (ПКС/ЗКС/Меніск)", icon: "🦿" },
  ankle_joint: { label: "Гомілкостоп та стопа", icon: "👟" },
};
