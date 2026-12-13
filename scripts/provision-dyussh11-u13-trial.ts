/**
 * Масова видача місячного тестового доступу (trialing) та генерація персональних
 * посилань для батьків (/parent/[token]) і футболістів (/a/[token]) команди ДЮСШ-11 U13.
 *
 * Запуск:
 *   $env:NODE_OPTIONS="--use-system-ca"
 *   npx tsx scripts/provision-dyussh11-u13-trial.ts --out "C:\path\to\dyussh11-u13-trial-links.md"
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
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

function parseArgs(argv: string[]) {
  let baseUrl = process.env.NEXT_PUBLIC_APP_URL || "https://med-academy-alpha.vercel.app";
  let days = 31;
  let outPath: string | null = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--base-url" && argv[i + 1]) {
      baseUrl = argv[++i].replace(/\/+$/, "");
    } else if (arg === "--days" && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed > 0) {
        days = Math.floor(parsed);
      }
    } else if (arg === "--out" && argv[i + 1]) {
      outPath = argv[++i];
    }
  }

  return { baseUrl: baseUrl.replace(/\/+$/, ""), days, outPath };
}

function sha256(raw: string): string {
  return crypto.createHash("sha256").update(raw.trim()).digest("hex");
}

function formatDateRu(d: Date): string {
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

async function main() {
  loadEnvLocal();
  const { baseUrl, days, outPath } = parseArgs(process.argv.slice(2));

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
    .select("id, first_name, last_name, date_of_birth")
    .eq("club_id", club.id)
    .eq("team_id", team.id)
    .is("archived_at", null)
    .order("last_name", { ascending: true })
    .order("first_name", { ascending: true });

  if (pErr || !players) {
    throw new Error(`Ошибка загрузки игроков: ${pErr?.message ?? "пусто"}`);
  }

  if (players.length !== 37) {
    throw new Error(`Ожидалось 37 активных игроков U13, найдено: ${players.length}`);
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const trialEnd = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  const trialEndIso = trialEnd.toISOString();
  const playerTokenExpiresAt = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000).toISOString();

  const todayFormatted = formatDateRu(now);
  const trialEndFormatted = formatDateRu(trialEnd);

  const provisioned: Array<{
    index: number;
    playerId: string;
    fullName: string;
    parentUrl: string;
    playerUrl: string;
  }> = [];

  for (let i = 0; i < players.length; i++) {
    const player = players[i];
    const fullName = `${player.last_name} ${player.first_name}`.trim();

    // 1. Выдаём тестовый доступ на N дней (status = 'trialing'), сбрасывая предыдущую подписку
    const { error: subErr } = await admin.from("player_subscriptions").upsert(
      {
        club_id: club.id,
        player_id: player.id,
        status: "trialing",
        plan_code: "monthly_250_uah",
        amount_uah: 250.0,
        currency: "UAH",
        billing_interval: "month",
        current_period_start: nowIso,
        current_period_end: trialEndIso,
        trial_ends_at: trialEndIso,
        canceled_at: null,
        grace_period_ends_at: null,
        comped_reason: days >= 28 ? "Тестовий доступ (1 місяць)" : `Тестовий доступ (${days} днів)`,
        comped_by: null,
        provider: "manual",
        updated_at: nowIso,
      },
      { onConflict: "player_id" }
    );

    if (subErr) {
      throw new Error(`Ошибка подписки для ${fullName}: ${subErr.message}`);
    }

    // 2. Отзываем старые неиспользованные токены активации игрока и создаём новый (128 бит)
    const { error: revActErr } = await admin
      .from("player_activation_tokens")
      .update({ used_at: nowIso })
      .eq("player_id", player.id)
      .is("used_at", null);

    if (revActErr) {
      throw new Error(`Ошибка отзыва токена игрока для ${fullName}: ${revActErr.message}`);
    }

    const rawPlayerToken = crypto.randomBytes(16).toString("hex");
    const playerTokenHash = sha256(rawPlayerToken);
    const { error: insActErr } = await admin.from("player_activation_tokens").insert({
      player_id: player.id,
      token_hash: playerTokenHash,
      expires_at: playerTokenExpiresAt,
      created_by: null,
    });

    if (insActErr) {
      throw new Error(`Ошибка создания токена игрока для ${fullName}: ${insActErr.message}`);
    }

    // 3. Деактивируем старые активные родительские ссылки и создаём новую (192 бита)
    const { error: revParErr } = await admin
      .from("parent_portal_tokens")
      .update({ is_active: false })
      .eq("player_id", player.id)
      .eq("is_active", true);

    if (revParErr) {
      throw new Error(`Ошибка деактивации родительской ссылки для ${fullName}: ${revParErr.message}`);
    }

    const rawParentToken = crypto.randomBytes(24).toString("hex");
    const parentTokenHash = sha256(rawParentToken);
    const { error: insParErr } = await admin.from("parent_portal_tokens").insert({
      club_id: club.id,
      player_id: player.id,
      guardian_id: null,
      token_hash: parentTokenHash,
      label: days >= 28 ? "Сімейний доступ · Тест 1 місяць" : `Сімейний доступ · Тест ${days} днів`,
      is_active: true,
      created_by: null,
    });

    if (insParErr) {
      throw new Error(`Ошибка создания родительской ссылки для ${fullName}: ${insParErr.message}`);
    }

    provisioned.push({
      index: i + 1,
      playerId: player.id,
      fullName,
      parentUrl: `${baseUrl}/parent/${rawParentToken}`,
      playerUrl: `${baseUrl}/a/${rawPlayerToken}`,
    });
  }

  const lines: string[] = [
    `# Доступ к MedAcademy — ${team.name} (тестовый период ${days} дней)`,
    ``,
    `- **Дата выдачи:** ${todayFormatted}`,
    `- **Тестовый доступ активен до:** **${trialEndFormatted}** (через ${days} дней кабинет автоматически перейдёт в режим ожидания оплаты)`,
    `- **Количество игроков:** ${provisioned.length}`,
    `- **Домен приложения:** ${baseUrl}`,
    ``,
    `> [!IMPORTANT]`,
    `> **Инструкция для тренера (как рассылать ссылки):**`,
    `> - Ниже подготовлены **${provisioned.length} отдельных готовых сообщений** — по одному на каждого футболиста.`,
    `> - Каждая ссылка — это прямой ключ доступа без пароля. **Лучше пересылать каждый блок персонально родителю в личные сообщения** (не выкладывать все 37 блоков в один общий чат, чтобы семьи не открыли чужие кабинеты).`,
    `> - **Порядок входа обязателен:** сначала заходит **родитель** по родительской ссылке, заполняет свои **ФИО и телефон** и подписывает согласия — после этого сразу открывается доступ по ссылке **футболиста**.`,
    ``,
    `---`,
    ``,
  ];

  for (const item of provisioned) {
    lines.push(`## ${item.index}. ${item.fullName}`);
    lines.push(``);
    lines.push("```text");
    lines.push(`⚽ MedAcademy · ${team.name} — ${item.fullName}`);
    lines.push(``);
    lines.push(`Для вас открыт бесплатный тестовый доступ на ${days} дней (до ${trialEndFormatted}).`);
    lines.push(`Ссылки персональные — пожалуйста, не пересылайте их другим семьям.`);
    lines.push(``);
    lines.push(`❗️ ОБЯЗАТЕЛЬНЫЙ ПОРЯДОК ВХОДА:`);
    lines.push(`1️⃣ Сначала заходит РОДИТЕЛЬ (без этого кабинет футболиста не откроется):`);
    lines.push(`Откройте родительскую ссылку, укажите ваши ФИО и контактный номер телефона, включите и подпишите согласия:`);
    lines.push(`👉 Ссылка для родителя: ${item.parentUrl}`);
    lines.push(``);
    lines.push(`2️⃣ После того как родитель подписал согласия — заходит ФУТБОЛИСТ:`);
    lines.push(`👉 Ссылка для футболиста: ${item.playerUrl}`);
    lines.push(``);
    lines.push(`Если возникнут сложности со входом — напишите тренеру или поможем при личной встрече.`);
    lines.push("```");
    lines.push(``);
  }

  const markdown = lines.join("\n");

  if (outPath) {
    const resolved = path.resolve(outPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, markdown, "utf8");
    console.log(`✅ Выдано ${provisioned.length} тестовых доступов до ${trialEndFormatted}.`);
    console.log(`📄 Файл со ссылками сохранён: ${resolved}`);
  } else {
    console.log(`✅ Выдано ${provisioned.length} тестовых доступов до ${trialEndFormatted}.`);
  }
}

main().catch((err) => {
  console.error("❌ Ошибка:", err?.message || err);
  process.exit(1);
});
