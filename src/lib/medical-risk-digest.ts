/**
 * Форматування ранкового риск-дайджесту для лікаря клубу в Telegram
 * та підготовка знеособленого промпту для опціонального ШІ-резюме.
 *
 * Чистий модуль (придатний для прямого unit-тестування без БД).
 */

import { AI_DISCLAIMER, createAnonymizer, type Anonymizer } from "./ai/index.ts";
import { INJURY_RISK_DISCLAIMER_UA } from "./injury-risk-constants.ts";
import type { PlayerInjuryRiskAssessment } from "./injury-risk-engine.ts";

const TELEGRAM_SAFE_MAX_LENGTH = 3800;

export function escapeMedicalDigestHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatShortPlayerName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]} ${parts[1][0]}.`;
  }
  return fullName.trim() || "Гравець";
}

function groupByTeam(
  items: PlayerInjuryRiskAssessment[]
): Array<{ teamName: string; players: PlayerInjuryRiskAssessment[] }> {
  const map = new Map<string, PlayerInjuryRiskAssessment[]>();
  for (const item of items) {
    const team = item.teamName || "Команда";
    const list = map.get(team) || [];
    list.push(item);
    map.set(team, list);
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0], "uk"))
    .map(([teamName, players]) => ({ teamName, players }));
}

function formatPlayerRiskLine(a: PlayerInjuryRiskAssessment): string {
  const reasons = a.signals.map((s) => escapeMedicalDigestHtml(s.metricLabel)).join("; ");
  return `  • <b>${escapeMedicalDigestHtml(formatShortPlayerName(a.playerName))}</b> — ${reasons}`;
}

/**
 * Розбиває масив HTML-рядків/блоків на повідомлення <= 3800 символів,
 * не розриваючи рядки та HTML-теги.
 */
function splitBlocksIntoTelegramMessages(blocks: string[]): string[] {
  const messages: string[] = [];
  let current = "";

  for (const block of blocks) {
    if (!block) continue;
    const candidate = current ? `${current}\n\n${block}` : block;
    if (candidate.length <= TELEGRAM_SAFE_MAX_LENGTH) {
      current = candidate;
      continue;
    }

    if (current) {
      messages.push(current);
      current = "";
    }

    if (block.length <= TELEGRAM_SAFE_MAX_LENGTH) {
      current = block;
    } else {
      // Якщо один блок надто великий — ділимо по рядках
      const lines = block.split("\n");
      let chunk = "";
      for (const line of lines) {
        const next = chunk ? `${chunk}\n${line}` : line;
        if (next.length > TELEGRAM_SAFE_MAX_LENGTH && chunk) {
          messages.push(chunk);
          chunk = line;
        } else {
          chunk = next;
        }
      }
      if (chunk) current = chunk;
    }
  }

  if (current) {
    messages.push(current);
  }

  return messages;
}

export interface MedicalRiskMorningDigestResult {
  messages: string[];
  highRiskCount: number;
  moderateRiskCount: number;
  lowRiskCount: number;
  insufficientDataCount: number;
}

/**
 * Формує окремий клінічний риск-дайджест для закритого мед-чату лікаря (одне зведене повідомлення по клубу,
 * або кілька частин при перевищенні ліміту Telegram).
 */
export function buildMedicalRiskMorningDigest(params: {
  clubName?: string;
  dateStr: string;
  assessments: PlayerInjuryRiskAssessment[];
  activeInjuriesCount: number;
  rehabCount: number;
  overdueRtpItems?: Array<{ playerName: string; teamName: string; daysOver: number }>;
  aiSummaryText?: string | null;
}): MedicalRiskMorningDigestResult {
  const highRisk = params.assessments.filter((a) => a.riskLevel === "high");
  const moderateRisk = params.assessments.filter((a) => a.riskLevel === "moderate");
  const lowRiskCount = params.assessments.filter((a) => a.riskLevel === "low").length;
  const insufficientDataCount = params.assessments.filter(
    (a) => a.riskLevel === "insufficient_data"
  ).length;

  const blocks: string[] = [];

  const clubLabel = params.clubName
    ? ` · ${escapeMedicalDigestHtml(params.clubName)}`
    : "";
  blocks.push(
    `🩺 <b>Ранковий риск-дайджест медштабу${clubLabel}</b>\n📅 Дата: <b>${escapeMedicalDigestHtml(params.dateStr)}</b>`
  );

  if (highRisk.length > 0) {
    const lines: string[] = [
      `🔴 <b>ВИСОКИЙ РИЗИК ПЕРЕВАНТАЖЕННЯ (${highRisk.length}):</b>`,
    ];
    for (const grp of groupByTeam(highRisk)) {
      lines.push(`<b>${escapeMedicalDigestHtml(grp.teamName)}</b>`);
      for (const pl of grp.players) {
        lines.push(formatPlayerRiskLine(pl));
      }
    }
    blocks.push(lines.join("\n"));
  }

  if (moderateRisk.length > 0) {
    const lines: string[] = [
      `🟡 <b>ЗОНА ПІДВИЩЕНОЇ УВАГИ (${moderateRisk.length}):</b>`,
    ];
    for (const grp of groupByTeam(moderateRisk)) {
      lines.push(`<b>${escapeMedicalDigestHtml(grp.teamName)}</b>`);
      for (const pl of grp.players) {
        lines.push(formatPlayerRiskLine(pl));
      }
    }
    blocks.push(lines.join("\n"));
  }

  if (highRisk.length === 0 && moderateRisk.length === 0) {
    blocks.push(`✅ <b>Гравців у зоні ризику не виявлено</b>`);
  }

  const summaryLines: string[] = [
    `🏥 <b>Лазарет:</b> ${params.activeInjuriesCount} · <b>Реабілітація (RTP):</b> ${params.rehabCount}`,
    `🟢 <b>У нормі:</b> ${lowRiskCount} · ⚪ <b>Збір даних:</b> ${insufficientDataCount}`,
  ];

  if (params.overdueRtpItems && params.overdueRtpItems.length > 0) {
    const list = params.overdueRtpItems
      .slice(0, 5)
      .map(
        (item) =>
          `${escapeMedicalDigestHtml(formatShortPlayerName(item.playerName))} (+${item.daysOver} дн.)`
      )
      .join(", ");
    summaryLines.push(`⏳ <b>Прострочений RTP:</b> ${list}`);
  }
  blocks.push(summaryLines.join("\n"));

  if (params.aiSummaryText && params.aiSummaryText.trim().length > 0) {
    blocks.push(
      `🧠 <b>Коротке ШІ-резюме:</b>\n${escapeMedicalDigestHtml(params.aiSummaryText.trim())}\n<i>${escapeMedicalDigestHtml(AI_DISCLAIMER)}</i>`
    );
  }

  blocks.push(`<i>${escapeMedicalDigestHtml(INJURY_RISK_DISCLAIMER_UA)}.</i>`);

  return {
    messages: splitBlocksIntoTelegramMessages(blocks),
    highRiskCount: highRisk.length,
    moderateRiskCount: moderateRisk.length,
    lowRiskCount,
    insufficientDataCount,
  };
}

/**
 * Готує суворо знеособлений промпт для ШІ-резюме медштабу,
 * включаючи ЛИШЕ гравців, для яких дозволена згода `ai_processing`.
 */
export function prepareMedicalDigestAiPrompt(params: {
  assessments: PlayerInjuryRiskAssessment[];
  allowedAiPlayerIds: Set<string>;
  clubName?: string;
  dateStr: string;
}): {
  prompt: string;
  system: string;
  anonymizer: Anonymizer;
  includedCount: number;
} | null {
  const candidates = params.assessments.filter(
    (a) =>
      (a.riskLevel === "high" || a.riskLevel === "moderate") &&
      params.allowedAiPlayerIds.has(a.playerId)
  );

  if (candidates.length === 0) {
    return null;
  }

  const anonymizer = createAnonymizer(params.clubName ? [params.clubName] : undefined);

  const sanitizedItems = candidates.slice(0, 15).map((a) => {
    const pseudo = anonymizer.registerPlayer(a.playerName);
    return {
      player: pseudo,
      position: a.position,
      riskLevel: a.riskLevel,
      signals: a.signals.map((s) => ({
        domain: s.domain,
        severity: s.severity,
        metric: s.metricLabel,
        note: anonymizer.anonymizeText(s.explanationUa),
      })),
    };
  });

  const system =
    "Ти спортивний лікар-аналітик футбольної академії. Відповідай стисло українською мовою (до 5-6 коротких речень), без вигадування діагнозів і без числових відсотків ймовірності травм. Вкажи пріоритети огляду перед тренуванням, використовуючи точні псевдоніми (Гравець A, Гравець B тощо).";

  const prompt = [
    `Дата: ${params.dateStr}.`,
    "Знеособлений список гравців у зоні підвищеного навантажувального або фізіологічного ризику:",
    JSON.stringify(sanitizedItems, null, 2),
    "Сформуй коротке практичне резюме для ранкового брифінгу лікаря (кого оглянути першочергово і на що звернути увагу).",
  ].join("\n\n");

  return {
    prompt,
    system,
    anonymizer,
    includedCount: sanitizedItems.length,
  };
}
