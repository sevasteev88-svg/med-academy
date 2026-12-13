/**
 * Продовження безкоштовного тестового доступу (trialing) команди ДЮСШ-11 U13
 * на 1 місяць (11.12.2026 -> 11.01.2027) без скидання існуючих токенів доступу.
 *
 * Запуск:
 *   $env:NODE_OPTIONS="--use-system-ca"
 *   npx tsx scripts/extend-dyussh11-u13-trial.ts
 */

import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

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
    const val = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

async function main() {
  loadEnvLocal();

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Отсутствуют NEXT_PUBLIC_SUPABASE_URL или SUPABASE_SERVICE_ROLE_KEY в .env.local");
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: clubs, error: clubErr } = await admin.from("clubs").select("id, name");
  if (clubErr || !clubs?.length) {
    throw new Error(`Не удалось получить клубы: ${clubErr?.message ?? "пусто"}`);
  }

  const club =
    clubs.find((c) => /дюсш[\s-]*11/i.test(c.name)) ??
    clubs.find((c) => /дюсш/i.test(c.name));
  if (!club) {
    throw new Error("Клуб ДЮСШ-11 не найден");
  }

  const { data: teams, error: teamErr } = await admin
    .from("teams")
    .select("id, name")
    .eq("club_id", club.id);
  if (teamErr || !teams?.length) {
    throw new Error(`Не удалось получить команды: ${teamErr?.message ?? "пусто"}`);
  }

  const team = teams.find((t) => /\bU[-\s]?13\b/i.test(t.name));
  if (!team) {
    throw new Error("Команда ДЮСШ-11 U13 не найдена");
  }

  const { data: players, error: pErr } = await admin
    .from("players")
    .select("id")
    .eq("club_id", club.id)
    .eq("team_id", team.id)
    .is("archived_at", null);

  if (pErr || !players) {
    throw new Error(`Ошибка загрузки игроков: ${pErr?.message ?? "пусто"}`);
  }

  if (players.length !== 37) {
    throw new Error(`Ожидалось 37 активных игроков U13, найдено: ${players.length}`);
  }

  const playerIds = players.map((p) => p.id);
  const periodStart = "2026-12-11T10:00:00.000Z";
  const periodEnd = "2027-01-11T21:59:59.000Z";
  const nowIso = new Date().toISOString();

  // Продлеваем только подписки со статусом 'trialing' (платные и квоты не трогаем)
  const { data: updatedSubs, error: subErr } = await admin
    .from("player_subscriptions")
    .update({
      current_period_start: periodStart,
      current_period_end: periodEnd,
      trial_ends_at: periodEnd,
      comped_reason: "Тестовий доступ (1 місяць)",
      updated_at: nowIso,
    })
    .in("player_id", playerIds)
    .eq("status", "trialing")
    .select("player_id");

  if (subErr) {
    throw new Error(`Ошибка обновления подписок: ${subErr.message}`);
  }

  // Обновляем только текстовую метку у активных родительских ссылок с текстом про 7 дней (сами токены не трогаем)
  const { data: updatedTokens, error: tokErr } = await admin
    .from("parent_portal_tokens")
    .update({ label: "Сімейний доступ · Тест 1 місяць" })
    .in("player_id", playerIds)
    .eq("is_active", true)
    .ilike("label", "%7 днів%")
    .select("id");

  if (tokErr) {
    throw new Error(`Ошибка обновления меток родительских ссылок: ${tokErr.message}`);
  }

  console.log("✅ Пробный период успешно продлён:", {
    club: club.name,
    team: team.name,
    activePlayers: players.length,
    updatedTrialSubscriptions: updatedSubs?.length ?? 0,
    updatedParentTokenLabels: updatedTokens?.length ?? 0,
    currentPeriodStart: periodStart,
    currentPeriodEnd: periodEnd,
  });
}

main().catch((err) => {
  console.error("❌ Ошибка:", err?.message || err);
  process.exit(1);
});
