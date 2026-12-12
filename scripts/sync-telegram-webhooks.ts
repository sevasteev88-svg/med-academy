/**
 * Скрипт синхронізації Telegram Webhook для всіх клубів із налаштованим ботом.
 * Встановлює URL `/api/telegram/webhook/<clubId>` та `secret_token`, щоб кнопки
 * та повідомлення не відхилялися з помилкою 401 Unauthorized.
 *
 * Запуск на Windows (з системним CA):
 *   node --use-system-ca --import tsx scripts/sync-telegram-webhooks.ts --club-id=<uuid>
 */

import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { decryptServerSecret } from "../src/lib/server-crypto";

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

function getArgValue(prefix: string): string | undefined {
  const arg = process.argv.find((a) => a.startsWith(prefix));
  return arg ? arg.slice(prefix.length).trim() : undefined;
}

function resolveBaseUrl(cliUrl?: string): string {
  const envUrl = process.env.NEXT_PUBLIC_APP_URL || "";
  const isLocal = (u: string) => u.includes("localhost") || u.includes("127.0.0.1");
  const candidate =
    cliUrl ||
    (envUrl && !isLocal(envUrl) ? envUrl : "") ||
    "https://med-academy-alpha.vercel.app";
  return candidate.replace(/\/+$/, "");
}

async function main() {
  loadEnvLocal();

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }

  const filterClubId = getArgValue("--club-id=");
  const baseUrl = resolveBaseUrl(getArgValue("--url="));
  const globalSecret = process.env.TELEGRAM_WEBHOOK_SECRET || "";

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let query = supabase.from("clubs").select("id, name, settings");
  if (filterClubId) {
    query = query.eq("id", filterClubId);
  }

  const { data: clubs, error } = await query;
  if (error) {
    throw new Error(`Failed to fetch clubs: ${error.message}`);
  }

  for (const club of clubs || []) {
    const tg = ((club as any).settings?.telegram || {}) as Record<string, any>;
    if (!tg.encrypted_token) {
      continue;
    }

    const botToken = decryptServerSecret(tg.encrypted_token);
    if (!botToken) {
      console.error(`❌ [${club.name}] Failed to decrypt club bot token`);
      continue;
    }

    const clubSecret = tg.encrypted_webhook_secret
      ? decryptServerSecret(tg.encrypted_webhook_secret)
      : "";
    const webhookSecret = clubSecret || globalSecret;
    if (!webhookSecret) {
      console.error(`❌ [${club.name}] Missing webhook secret (club and global)`);
      continue;
    }

    const webhookUrl = `${baseUrl}/api/telegram/webhook/${club.id}`;
    const setRes = await fetch(`https://api.telegram.org/bot${botToken}/setWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: webhookUrl,
        secret_token: webhookSecret,
        allowed_updates: ["message", "callback_query"],
        drop_pending_updates: true,
      }),
      signal: AbortSignal.timeout(15000),
    });
    const setData = await setRes.json();
    if (!setRes.ok || !setData?.ok) {
      throw new Error(
        `setWebhook failed for ${club.name}: ${setData?.description || setRes.status}`
      );
    }

    const infoRes = await fetch(`https://api.telegram.org/bot${botToken}/getWebhookInfo`, {
      signal: AbortSignal.timeout(15000),
    });
    const infoData = await infoRes.json();
    console.log("WEBHOOK SYNCED:", {
      clubName: club.name,
      ok: infoData?.ok,
      url: infoData?.result?.url,
      pending_update_count: infoData?.result?.pending_update_count,
      last_error_message: infoData?.result?.last_error_message || null,
    });
  }
}

main().catch((err) => {
  console.error("❌ Webhook sync failed:", err?.message || err);
  process.exit(1);
});
