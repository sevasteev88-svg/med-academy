import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { DEFAULT_CLUB_ID } from "@/lib/auth";
import { sendMorningWellnessRemindersInternal } from "@/lib/telegram-reminders-server";
import { verifyTimingSafeSecret } from "@/lib/server-secrets";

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
    // 1. Перевірка CRON_SECRET (fail-closed: Vercel Cron надсилає Authorization: Bearer <CRON_SECRET>)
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

    // 2. Отримуємо всі клуби з налаштованим Telegram-ботом
    const { data: clubs } = await supabase
      .from("clubs")
      .select("id, name, settings");

    const configuredClubs = (clubs || []).filter((c: any) => {
      const hasClubBot = Boolean(c.settings?.telegram?.encrypted_token);
      const isDefaultWithEnvBot =
        c.id === DEFAULT_CLUB_ID && Boolean(process.env.TELEGRAM_BOT_TOKEN);
      return hasClubBot || isDefaultWithEnvBot;
    });

    const results: Array<{
      clubId: string;
      clubName: string;
      sentCount: number;
      notFilledCount: number;
      sentToPlayersCount: number;
      sentToParentsCount: number;
      totalMessagesSent: number;
      skippedCount: number;
      unboundCount: number;
      message?: string;
    }> = [];

    let totalSent = 0;
    let totalNotFilled = 0;
    let totalSentToPlayers = 0;
    let totalSentToParents = 0;
    let totalMessagesSent = 0;
    let totalSkipped = 0;
    let totalUnbound = 0;

    // 3. Відправляємо нагадування по кожному клубу (окремо для ізоляції ботів)
    for (const club of configuredClubs) {
      const res = await sendMorningWellnessRemindersInternal({
        clubId: club.id,
        baseUrl,
        triggerSource: "cron",
        triggeredByUserId: null,
      });
      const sentCount = res.sentCount || 0;
      const notFilledCount = res.notFilledCount || 0;
      const sentToPlayersCount = res.sentToPlayersCount || 0;
      const sentToParentsCount = res.sentToParentsCount || 0;
      const messagesSent = res.totalMessagesSent || 0;
      const skippedCount = res.skippedCount || 0;
      const unboundCount = res.unboundCount || 0;
      totalSent += sentCount;
      totalNotFilled += notFilledCount;
      totalSentToPlayers += sentToPlayersCount;
      totalSentToParents += sentToParentsCount;
      totalMessagesSent += messagesSent;
      totalSkipped += skippedCount;
      totalUnbound += unboundCount;
      results.push({
        clubId: club.id,
        clubName: club.name || "Клуб",
        sentCount,
        notFilledCount,
        sentToPlayersCount,
        sentToParentsCount,
        totalMessagesSent: messagesSent,
        skippedCount,
        unboundCount,
        message: res.message,
      });
    }

    return NextResponse.json({
      success: true,
      clubsProcessed: configuredClubs.length,
      sentCount: totalSent,
      notFilledCount: totalNotFilled,
      sentToPlayersCount: totalSentToPlayers,
      sentToParentsCount: totalSentToParents,
      totalMessagesSent,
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
