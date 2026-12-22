import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { DEFAULT_CLUB_ID } from "@/lib/auth";
import { getClubDate, getClubHour } from "@/lib/club-timezone";
import { sendPostSessionRemindersInternal } from "@/lib/telegram-reminders-server";
import { verifyTimingSafeSecret } from "@/lib/server-secrets";
import { normalizeWorkloadSessionRow } from "@/lib/workload-session-utils";
import { SESSION_TYPE_UA, type TrainingSessionType } from "@/types/workload";

export const dynamic = "force-dynamic";

function getPublicAppUrl(): string {
  const envAppUrl = process.env.NEXT_PUBLIC_APP_URL || "";
  const vercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL || "";
  const vercelUrl = process.env.VERCEL_URL || "";
  const isLocal = (u: string) => u.includes("localhost") || u.includes("127.0.0.1");
  const raw =
    (envAppUrl && !(process.env.VERCEL && isLocal(envAppUrl)) ? envAppUrl : "") ||
    vercelProd ||
    vercelUrl ||
    envAppUrl;
  if (!raw) return "https://med-academy-alpha.vercel.app";
  return raw.startsWith("http") ? raw.replace(/\/$/, "") : `https://${raw.replace(/\/$/, "")}`;
}

export async function GET(req: NextRequest) {
  try {
    // 1. Авторизація через CRON_SECRET (fail-closed)
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret) {
      return NextResponse.json(
        { error: "CRON_SECRET is not configured" },
        { status: 500 }
      );
    }
    const authHeader = req.headers.get("authorization");
    if (!verifyTimingSafeSecret(authHeader, `Bearer ${cronSecret}`)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const supabase = createAdminClient();
    const baseUrl = getPublicAppUrl();

    // 2. Знаходимо клуби з налаштованим Telegram-ботом
    const { data: clubs } = await supabase.from("clubs").select("id, name, settings");
    const configuredClubs = (clubs || []).filter((c: any) => {
      const hasClubBot = Boolean(c.settings?.telegram?.encrypted_token);
      const isDefaultWithEnvBot =
        c.id === DEFAULT_CLUB_ID && Boolean(process.env.TELEGRAM_BOT_TOKEN);
      return hasClubBot || isDefaultWithEnvBot;
    });

    const force = req.nextUrl.searchParams.get("force") === "1";

    let teamsProcessed = 0;
    let skippedByHourCount = 0;
    let skippedCooldownCount = 0;
    let totalSent = 0;
    let totalSentToPlayers = 0;
    let totalSentToParents = 0;
    let totalSkipped = 0;
    let totalUnbound = 0;
    const cooldownSinceIso = new Date(Date.now() - 45 * 60 * 1000).toISOString();

    const results: Array<{
      clubId: string;
      teamId: string;
      date: string;
      sentCount: number;
      sentToPlayersCount: number;
      sentToParentsCount: number;
      skippedCount: number;
      unboundCount: number;
      failedCount?: number;
      stubbedCount?: number;
      deliveryMode?: string;
    }> = [];

    for (const club of configuredClubs) {
      const timezone = (club as any).settings?.timezone || "Europe/Kyiv";
      const clubHour = getClubHour(timezone);
      if (!force && clubHour !== 20) {
        skippedByHourCount++;
        continue;
      }

      const today = getClubDate(timezone);

      const { data: rawSessions } = await supabase
        .from("workload_sessions")
        .select("player_id, team_id, date, session_type, duration_minutes, rpe_score, notes, created_at")
        .eq("club_id", club.id)
        .eq("date", today);

      const normalized = (rawSessions || []).map((row: any) =>
        normalizeWorkloadSessionRow(row)
      );

      // Якщо у частини рядків немає team_id — довантажуємо одним батч-запитом із players
      const missingTeamPlayerIds = Array.from(
        new Set(
          normalized
            .filter((r) => !r.team_id && r.player_id)
            .map((r) => String(r.player_id))
        )
      );
      const playerTeamMap = new Map<string, string>();
      if (missingTeamPlayerIds.length > 0) {
        const { data: pRows } = await supabase
          .from("players")
          .select("id, team_id")
          .eq("club_id", club.id)
          .in("id", missingTeamPlayerIds);
        for (const p of pRows || []) {
          if ((p as any).id && (p as any).team_id) {
            playerTeamMap.set(String((p as any).id), String((p as any).team_id));
          }
        }
      }

      // Групуємо найсвіжіший запис на гравця по командах, виключаючи вихідні дні
      const teamGroups = new Map<
        string,
        {
          sessionType: TrainingSessionType;
          defaultMinutes: number;
          byPlayer: Map<string, (typeof normalized)[number]>;
        }
      >();

      for (const row of normalized) {
        const teamId = String(row.team_id || playerTeamMap.get(String(row.player_id)) || "");
        if (!teamId || !row.player_id) continue;
        if (Number(row.duration_minutes) === 0 && row.session_type === "recovery") {
          continue;
        }

        let group = teamGroups.get(teamId);
        if (!group) {
          group = {
            sessionType: (row.session_type as TrainingSessionType) || "training_team",
            defaultMinutes: Number(row.duration_minutes) > 0 ? Number(row.duration_minutes) : 75,
            byPlayer: new Map(),
          };
          teamGroups.set(teamId, group);
        } else if (group.defaultMinutes === 75 && Number(row.duration_minutes) > 0) {
          group.defaultMinutes = Number(row.duration_minutes);
          group.sessionType = (row.session_type as TrainingSessionType) || group.sessionType;
        }

        const pid = String(row.player_id);
        const prev = group.byPlayer.get(pid);
        if (!prev) {
          group.byPlayer.set(pid, row);
        } else {
          const prevTs = prev.created_at ? Date.parse(String(prev.created_at)) : 0;
          const curTs = row.created_at ? Date.parse(String(row.created_at)) : 0;
          if (Number.isFinite(curTs) && (!Number.isFinite(prevTs) || curTs >= prevTs)) {
            group.byPlayer.set(pid, row);
          }
        }
      }

      for (const [teamId, group] of teamGroups.entries()) {
        const presentUnratedPlayerIds: string[] = [];
        for (const [pid, row] of group.byPlayer.entries()) {
          if (row.attendance_status === "absent") continue;
          if (row.player_rpe !== null && row.player_rpe !== undefined) continue;
          presentUnratedPlayerIds.push(pid);
        }

        if (presentUnratedPlayerIds.length === 0) continue;

        // Захист від подвійного пінгу: якщо впродовж останніх 45 хв уже була реальна доставка, пропускаємо
        if (!force) {
          try {
            const { data: recentAuditRows } = await supabase
              .from("audit_log")
              .select("at, meta")
              .eq("club_id", club.id)
              .eq("action", "telegram_post_session_reminder")
              .eq("entity_id", `${teamId}_${today}`)
              .gte("at", cooldownSinceIso)
              .order("at", { ascending: false })
              .limit(5);

            const hasRecentLiveDelivery = (recentAuditRows || []).some((entry: any) => {
              const m = entry?.meta || {};
              return m.deliveryMode === "live" || Number(m.totalDelivered) > 0;
            });

            if (hasRecentLiveDelivery) {
              skippedCooldownCount++;
              continue;
            }
          } catch {}
        }

        teamsProcessed++;
        const sessionTypeLabel =
          SESSION_TYPE_UA[group.sessionType]?.label || "Командне тренування";

        const res = await sendPostSessionRemindersInternal({
          clubId: club.id,
          teamId,
          date: today,
          sessionType: sessionTypeLabel,
          defaultMinutes: group.defaultMinutes,
          playerIds: presentUnratedPlayerIds,
          includeParents: true,
          onlyPresent: true,
          baseUrl,
          triggerSource: "cron",
          triggeredByUserId: null,
        });

        const sentCount = res.sentCount || 0;
        const sentToPlayersCount = (res as any).sentToPlayersCount || 0;
        const sentToParentsCount = (res as any).sentToParentsCount || 0;
        const skippedCount = res.skippedCount || 0;
        const unboundCount = res.unboundCount || 0;
        const failedCount = (res as any).failedCount || 0;
        const stubbedCount = (res as any).stubbedCount || 0;
        const deliveryMode = (res as any).deliveryMode || "none";

        totalSent += sentCount;
        totalSentToPlayers += sentToPlayersCount;
        totalSentToParents += sentToParentsCount;
        totalSkipped += skippedCount;
        totalUnbound += unboundCount;

        results.push({
          clubId: club.id,
          teamId,
          date: today,
          sentCount,
          sentToPlayersCount,
          sentToParentsCount,
          skippedCount,
          unboundCount,
          failedCount,
          stubbedCount,
          deliveryMode,
        });
      }
    }

    return NextResponse.json({
      success: true,
      clubsProcessed: configuredClubs.length,
      teamsProcessed,
      skippedByHourCount,
      skippedCooldownCount,
      sentCount: totalSent,
      sentToPlayersCount: totalSentToPlayers,
      sentToParentsCount: totalSentToParents,
      skippedCount: totalSkipped,
      unboundCount: totalUnbound,
      results,
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || "Internal server error" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  return GET(req);
}
