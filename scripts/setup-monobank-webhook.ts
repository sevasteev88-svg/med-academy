/**
 * scripts/setup-monobank-webhook.ts
 *
 * Одноразове налаштування вебхука Monobank Personal API для Банки клубу.
 * Запуск:
 *   npx tsx scripts/setup-monobank-webhook.ts
 * або з явним HTTPS URL:
 *   npx tsx scripts/setup-monobank-webhook.ts --url=https://your-domain.vercel.app
 */

import fs from "fs";
import path from "path";
import { findMatchingMonobankJar } from "../src/lib/monobank-jar.ts";
import { DEFAULT_MONOBANK_JAR_URL } from "../src/types/billing.ts";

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
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

async function main() {
  loadEnvLocal();

  const urlArg = process.argv.find((a) => a.startsWith("--url="))?.slice("--url=".length);
  const personalToken = process.env.MONOBANK_PERSONAL_TOKEN?.trim();
  const webhookSecret = process.env.MONOBANK_WEBHOOK_SECRET?.trim();
  const jarUrl = process.env.NEXT_PUBLIC_MONOBANK_JAR_URL?.trim() || DEFAULT_MONOBANK_JAR_URL;
  const appUrl = (urlArg || process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || "")
    .trim()
    .replace(/\/+$/, "");

  if (!personalToken) {
    console.error("Помилка: не задано MONOBANK_PERSONAL_TOKEN у .env.local або оточенні.");
    process.exit(1);
  }
  if (!webhookSecret) {
    console.error("Помилка: не задано MONOBANK_WEBHOOK_SECRET у .env.local або оточенні.");
    process.exit(1);
  }
  if (!appUrl || !appUrl.startsWith("https://")) {
    console.error(
      "Помилка: вкажіть публічний HTTPS-домен через NEXT_PUBLIC_APP_URL або аргумент --url=https://..."
    );
    process.exit(1);
  }

  console.log("1. Отримуємо список рахунків і Банок з Monobank Personal API...");
  const infoRes = await fetch("https://api.monobank.ua/personal/client-info", {
    headers: { "X-Token": personalToken },
  });
  if (!infoRes.ok) {
    const body = await infoRes.text().catch(() => "");
    console.error(`Помилка client-info (${infoRes.status}): ${body}`);
    process.exit(1);
  }

  const info = (await infoRes.json()) as {
    name?: string;
    jars?: Array<{ id: string; sendId?: string; title?: string; balance?: number }>;
  };
  const jars = Array.isArray(info.jars) ? info.jars : [];
  console.log(`Клієнт: ${info.name || "—"}, знайдено Банок: ${jars.length}`);
  for (const j of jars) {
    console.log(`  - ${j.title || "Без назви"} | id=${j.id} | sendId=${j.sendId || "—"}`);
  }

  const matched = findMatchingMonobankJar(jars, jarUrl);
  if (!matched) {
    console.error(`Помилка: Банку ${jarUrl} не знайдено серед Банок цього акаунту.`);
    process.exit(1);
  }

  console.log(`\n2. Знайдено цільову Банку: ${matched.title || "—"} (id=${matched.id})`);
  const webhookUrl = `${appUrl}/api/billing/webhook/monobank?secret=${encodeURIComponent(
    webhookSecret
  )}`;

  console.log(`3. Реєструємо webhook у Monobank: ${appUrl}/api/billing/webhook/monobank?secret=***`);
  const hookRes = await fetch("https://api.monobank.ua/personal/webhook", {
    method: "POST",
    headers: {
      "X-Token": personalToken,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ webHookUrl: webhookUrl }),
  });

  if (!hookRes.ok) {
    const body = await hookRes.text().catch(() => "");
    console.error(`Помилка реєстрації webhook (${hookRes.status}): ${body}`);
    process.exit(1);
  }

  console.log("\n✅ Вебхук успішно зареєстровано в Monobank!");
  console.log("Додайте наступний рядок у .env.local та змінні оточення Vercel:");
  console.log(`\nMONOBANK_JAR_ACCOUNT_ID=${matched.id}\n`);
}

main().catch((err) => {
  console.error("Непередбачена помилка:", err);
  process.exit(1);
});
