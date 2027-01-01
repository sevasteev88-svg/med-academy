import { cache } from "react";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/utils/supabase/server";
import type { RiskAlertItem } from "@/components/alerts/RiskAlertsCenter";
import { getPharmacyStockAction } from "@/actions/pharmacy-actions";
import { getExpiryStatus } from "@/types/pharmacy";
import {
  computeClubInjuryRisks,
  persistDailyRiskSnapshotsInternal,
} from "@/lib/injury-risk-server";
import { mapRiskAssessmentsToAlerts } from "@/lib/injury-risk-engine";

export const getRiskAlerts = cache(
  async (options?: { includePharmacy?: boolean }): Promise<RiskAlertItem[]> => {
    const user = await getCurrentUser();
    if (!user) return [];

    const isCoach = user.role === "coach";
    const coachTeamIds = isCoach
      ? user.teamIds && user.teamIds.length > 0
        ? user.teamIds
        : user.teamId
          ? [user.teamId]
          : []
      : undefined;

    if (isCoach && (!coachTeamIds || coachTeamIds.length === 0)) {
      return [];
    }

    const includePharmacy = !isCoach && (options?.includePharmacy ?? true);
    const supabase = await createClient();

    const [riskResult, playersMetaRes, pharmacyStock] = await Promise.all([
      computeClubInjuryRisks({
        clubId: user.clubId,
        teamIds: coachTeamIds,
      }),
      supabase
        .from("players")
        .select("id, first_name, last_name, position, team_id, teams ( id, name )")
        .eq("club_id", user.clubId)
        .is("archived_at", null),
      includePharmacy ? getPharmacyStockAction() : Promise.resolve([]),
    ]);

    // Кешуємо щоденний знімок ризику при запиті лікаря/адміна (fail-safe, не блокує рендер)
    if (!isCoach && riskResult.assessments.length > 0) {
      void persistDailyRiskSnapshotsInternal({
        clubId: user.clubId,
        snapshotDate: riskResult.todayDate,
        assessments: riskResult.assessments,
      });
    }

    const playerMap = new Map<string, any>(
      (playersMetaRes.data || []).map((p) => [p.id, p])
    );

    const roleForMapping: "doctor" | "admin" | "coach" =
      user.role === "coach"
        ? "coach"
        : user.role === "admin"
          ? "admin"
          : "doctor";

    // 1. Сигнали з єдиного рушія (ACWR, wearables HRV/RHR, тренд ВАШ, велнес Z-score, PHV, розбіжність RPE)
    const alerts: RiskAlertItem[] = mapRiskAssessmentsToAlerts(
      riskResult.assessments,
      {
        forRole: roleForMapping,
        todayDate: riskResult.todayDate,
      }
    );

    // 2. Гострий біль за активною карткою травми (ВАШ >= 7/10) — тільки для лікаря/адміна
    if (!isCoach) {
      for (const inj of riskResult.activeInjuries) {
        if ((inj.vas_score ?? 0) >= 7) {
          const pl = playerMap.get(inj.player_id);
          if (pl) {
            alerts.push({
              id: `pain-${inj.id}`,
              type: "pain",
              severity: "critical",
              playerId: pl.id,
              playerName: `${pl.last_name} ${pl.first_name}`,
              teamName: pl.teams?.name || "Команда",
              position: pl.position || "—",
              title: "Критичний рівень больового синдрому (ВАШ ≥ 7/10)",
              metric: `ВАШ ${inj.vas_score}/10`,
              mechanism: `Гострий біль у зоні ${inj.location || "травми"}. Високий ризик поглиблення ушкодження.`,
              actionRequired:
                "Ізолювати від навантажень, провести діагностичний огляд лікарем.",
              timestamp: riskResult.todayDate,
            });
          }
        }
      }
    }

    // 3. Перевищення запланованого терміну повернення (RTP)
    const today = riskResult.todayDate;
    const todayMs = Date.parse(`${today}T00:00:00Z`);
    for (const inj of riskResult.activeInjuries) {
      if (inj.expected_return_date && inj.expected_return_date < today) {
        const pl = playerMap.get(inj.player_id);
        if (pl) {
          const expMs = Date.parse(`${inj.expected_return_date}T00:00:00Z`);
          const daysOver = Math.max(1, Math.floor((todayMs - expMs) / 86400000));
          alerts.push({
            id: `overdue-${inj.id}`,
            type: "overdue",
            severity: "warning",
            playerId: pl.id,
            playerName: `${pl.last_name} ${pl.first_name}`,
            teamName: pl.teams?.name || "Команда",
            position: pl.position || "—",
            title: "Перевищено запланований термін повернення (RTP)",
            metric: `+${daysOver} дн. затримки`,
            mechanism: isCoach
              ? `Термін повернення (${inj.expected_return_date}) минув, гравець ще на відновленні.`
              : `Травма не закрита у розрахунковий термін (${inj.expected_return_date}). Можлива субклінічна симптоматика або страх рецидиву.`,
            actionRequired: isCoach
              ? "Уточнити статус допуску в лікаря команди перед плануванням навантажень."
              : "Провести повторний клінічний огляд та скоригувати етап Return-to-Play.",
            timestamp: today,
          });
        }
      }
    }

    // 4. Сповіщення аптеки (тільки лікар/адмін)
    for (const item of pharmacyStock || []) {
      if (!item.expiry_date) continue;
      const expiry = getExpiryStatus(item.expiry_date);

      if (expiry.tier === "expired") {
        alerts.push({
          id: `ph-exp-${item.id}`,
          type: "pharmacy",
          severity: "critical",
          playerId: "",
          playerName: item.name,
          teamName: "Склад Аптеки",
          position: item.storage_location || "Медкабінет",
          title: "Критично: Препарат прострочено!",
          metric: `Сплив (${Math.abs(expiry.daysLeft)} дн. тому)`,
          mechanism: `Препарат "${item.name}" (${item.stock_count} ${item.unit}) прострочений з ${item.expiry_date}. Використання спортсменам заборонено.`,
          actionRequired:
            "Негайно списати та утилізувати партію згідно з регламентом клубу.",
          timestamp: today,
        });
      } else if (expiry.tier === "critical_7") {
        alerts.push({
          id: `ph-crit-${item.id}`,
          type: "pharmacy",
          severity: "critical",
          playerId: "",
          playerName: item.name,
          teamName: "Склад Аптеки",
          position: item.storage_location || "Медкабінет",
          title: "Критичний термін придатності (≤ 7 діб)",
          metric: `${expiry.daysLeft} дн. до кінця`,
          mechanism: `Термін придатності закінчується ${item.expiry_date}. Залишок: ${item.stock_count} ${item.unit}.`,
          actionRequired: "Використати препарат або підготувати дострокову заміну.",
          timestamp: today,
        });
      } else if (expiry.tier === "warning_30") {
        alerts.push({
          id: `ph-warn-${item.id}`,
          type: "pharmacy",
          severity: "warning",
          playerId: "",
          playerName: item.name,
          teamName: "Склад Аптеки",
          position: item.storage_location || "Медкабінет",
          title: "Закінчується термін придатності (≤ 30 діб)",
          metric: `${expiry.daysLeft} дн. до кінця`,
          mechanism: `Термін препарату спливає ${item.expiry_date}. Залишок: ${item.stock_count} ${item.unit}.`,
          actionRequired:
            "Внести до найближчого замовлення постачальнику медикаментів.",
          timestamp: today,
        });
      } else if (expiry.tier === "notice_60") {
        alerts.push({
          id: `ph-not-${item.id}`,
          type: "pharmacy",
          severity: "warning",
          playerId: "",
          playerName: item.name,
          teamName: "Склад Аптеки",
          position: item.storage_location || "Медкабінет",
          title: "Плановий контроль придатності (≤ 60 діб)",
          metric: `${expiry.daysLeft} дн.`,
          mechanism: `Препарат "${item.name}" придатний до ${item.expiry_date}. Залишок: ${item.stock_count} ${item.unit}.`,
          actionRequired: "Врахувати у плані закупівель на наступний місяць.",
          timestamp: today,
        });
      }
    }

    // Сортування: критичні першими
    alerts.sort((a, b) => {
      if (a.severity === b.severity) return 0;
      return a.severity === "critical" ? -1 : 1;
    });

    return alerts;
  }
);
