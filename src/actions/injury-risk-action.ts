"use server";

import { revalidatePath } from "next/cache";
import { assertDoctor } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import {
  computeClubInjuryRisks,
  loadPlayerRiskSnapshotsHistory,
  persistDailyRiskSnapshotsInternal,
  type PlayerDailyRiskSnapshotRow,
} from "@/lib/injury-risk-server";

/**
 * Перераховує та зберігає щоденні знімки ризиків для всього клубу.
 * Доступно виключно лікарю або адміністратору клубу.
 */
export async function refreshClubDailyRiskSnapshotsAction(
  targetDate?: string
): Promise<{
  success: boolean;
  todayDate?: string;
  totalPlayers?: number;
  highRiskCount?: number;
  moderateRiskCount?: number;
  persisted?: boolean;
  error?: string;
}> {
  const auth = await assertDoctor();
  if ("error" in auth) {
    return { success: false, error: auth.error };
  }

  const clubId = auth.user.clubId;
  const result = await computeClubInjuryRisks({
    clubId,
    targetDate,
  });

  const persistRes = await persistDailyRiskSnapshotsInternal({
    clubId,
    snapshotDate: result.todayDate,
    assessments: result.assessments,
  });

  await logAudit({
    action: "refresh_daily_risk_snapshots",
    entity: "player_daily_risk_snapshots",
    entityId: `${clubId}_${result.todayDate}`,
    meta: {
      totalPlayers: result.assessments.length,
      persisted: persistRes.persisted,
      reason: persistRes.reason ?? null,
    },
  });

  revalidatePath("/");
  revalidatePath("/team/readiness");

  return {
    success: true,
    todayDate: result.todayDate,
    totalPlayers: result.assessments.length,
    highRiskCount: result.assessments.filter((a) => a.riskLevel === "high").length,
    moderateRiskCount: result.assessments.filter((a) => a.riskLevel === "moderate")
      .length,
    persisted: persistRes.persisted,
  };
}

/**
 * Отримує історію щоденних знімків ризику гравця (тільки лікар / адмін).
 */
export async function getPlayerRiskHistoryAction(
  playerId: string,
  days: number = 14
): Promise<{
  snapshots: PlayerDailyRiskSnapshotRow[];
  error?: string;
}> {
  const auth = await assertDoctor();
  if ("error" in auth) {
    return { snapshots: [], error: auth.error };
  }

  if (!playerId) {
    return { snapshots: [], error: "Не вказано ідентифікатор гравця" };
  }

  const snapshots = await loadPlayerRiskSnapshotsHistory({
    clubId: auth.user.clubId,
    playerId,
    days,
  });

  return { snapshots };
}
