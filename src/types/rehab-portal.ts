import type { ExerciseKeyframe } from "@/types/exercise-library";

export interface RehabExerciseItem {
  id: string;
  name: string;
  setsReps: string;
  targetArea: string;
  technique: string;
  completed?: boolean;
  pain_score?: number | null; // 0-10 після виконання вправи
  source?: string;
  targetAngle?: string;
  keyframes?: ExerciseKeyframe[];
}

export interface ExerciseFeedbackItem {
  exercise_id: string;
  exercise_name: string;
  completed: boolean;
  pain_score: number | null;
}

export interface DailyRecoveryQuest {
  id: string;
  title: string;
  description: string;
  icon: string;
  completed: boolean;
}

export interface RehabCheckinData {
  id?: string;
  injury_id: string;
  player_id: string;
  date: string;
  time: string;
  vas_score?: number | null; // 0-10
  swelling?: "none" | "mild" | "moderate" | "severe" | null;
  stiffness_minutes?: number | null; // 0, 15, 30, 60
  exercises_completed?: "full" | "partial" | "none";
  completed_exercise_ids?: string[];
  exercise_feedback?: ExerciseFeedbackItem[];
  completed_quests?: string[];
  psychological_readiness?: number | null; // 1-10 (I-PRRS)
  sleep_quality: number; // 1-5 (5 = найкраще)
  freshness_level: number; // 1-5 (1 = виснажений, 5 = свіжий; єдине узгоджене спрямування)
  fatigue_level?: number; // 1-5 (legacy Hooper-Mackinnon для зворотної сумісності: 6 - freshness_level)
  muscle_soreness: number; // 1-5 (1 = сильний біль, 5 = м'язи свіжі)
  soreness_location?: string; // hamstrings, quads, calves, groin, back, etc.
  stress_level: number; // 1-5 (1 = тривога/стрес, 5 = спокійний)
  player_comment?: string;
  wearable_data?: {
    device_type: "oura" | "apple_watch" | "whoop" | "garmin";
    recovery_score?: number; // 0-100%
    hrv_rmssd?: number; // ms
    resting_hr?: number; // bpm
    sleep_duration_hours?: number; // hours
    sleep_efficiency_pct?: number; // 0-100%
  };
  // Session-RPE (для авто-розрахунку ACWR без GPS)
  training_session?: {
    session_type: "match" | "training_team" | "individual_rehab" | "gym_strength" | "recovery";
    duration_minutes: number;
    rpe_score: number; // 1-10 за шкалою Борга CR-10
  };
}

export interface PlayerPinRecord {
  player_id: string;
  pin_hash?: string;
  must_change_pin?: boolean;
  updated_at: string;
}

export interface DoctorDailyInstruction {
  player_id: string;
  instruction: string;
  appointment_time?: string;
  updated_at: string;
}

export interface PlayerSessionPayload {
  playerId: string;
  portalToken: string;
  mustChangePin: boolean;
  issuedAt: number;
  expiresAt: number;
}
