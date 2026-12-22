"use client";

import { useEffect, useState } from "react";
import TelegramDigestModal from "./TelegramDigestModal";
import { isIllnessCase } from "@/lib/constants";

type AIProviderChoice = "gemini" | "anthropic";

type ReportAIConfig = {
  defaultProvider: AIProviderChoice;
  hasGeminiKey: boolean;
  hasAnthropicKey: boolean;
};

type ReportFlaggedWorkload = {
  playerId: string;
  firstName: string;
  lastName: string;
  teamName: string;
  acuteLoad: number;
  weeklyChronicAverage: number;
  acwr: number | null;
  riskZone: string;
  periodTotalAu: number;
};

type ReportFlaggedWellness = {
  playerId: string;
  firstName: string;
  lastName: string;
  teamName: string;
  filledDays: number;
  totalDays: number;
  redDays: number;
  yellowDays: number;
  painDays: number;
  illnessDays: number;
};

type ReportData = {
  activeInjuries: any[];
  rehabInjuries: any[];
  upcomingReturns: any[];
  maturationAlerts: any[];
  totalPlayers: number;
  availablePlayers: number;
  unavailablePlayers: number;
  periodFrom?: string;
  periodTo?: string;
  daysCount?: number;
  teamLabel?: string;
  newInjuriesCount?: number;
  newIllnessesCount?: number;
  returnedCount?: number;
  workloadSummary?: {
    totalPeriodAu: number;
    uniqueSessionsCount: number;
    fifa11Pct: number;
    sweetSpotCount: number;
    cautionCount: number;
    dangerCount: number;
    underloadCount: number;
    insufficientCount: number;
    flaggedPlayers: ReportFlaggedWorkload[];
  };
  wellnessSummary?: {
    compliancePct: number;
    completedEntries: number;
    expectedEntries: number;
    playerSubmissionsCount: number;
    parentSubmissionsCount: number;
    greenCount: number;
    yellowCount: number;
    redCount: number;
    avgSleepQuality: number | null;
    avgFatigue: number | null;
    avgSoreness: number | null;
    painReportsCount: number;
    illnessReportsCount: number;
    flaggedPlayers: ReportFlaggedWellness[];
  };
};

export default function WeeklyReportAI({
  data,
  aiConfig,
}: {
  data: ReportData;
  aiConfig?: ReportAIConfig;
}) {
  const [report, setReport] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<AIProviderChoice>(
    aiConfig?.defaultProvider ?? "gemini"
  );
  const [generatedMeta, setGeneratedMeta] = useState<{
    provider?: string;
    model?: string;
  } | null>(null);

  // Скидаємо попередньо згенерований звіт при зміні періоду або команди
  useEffect(() => {
    setReport(null);
    setError(null);
    setGeneratedMeta(null);
  }, [data.periodFrom, data.periodTo, data.teamLabel]);

  async function generateReport() {
    setLoading(true);
    setError(null);
    setReport(null);
    setGeneratedMeta(null);

    try {
      const res = await fetch("/api/ai/weekly-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...data, provider: selectedProvider }),
      });

      const text = await res.text();
      let json: any;
      try {
        json = JSON.parse(text);
      } catch {
        setError(`Сервер повернув невалідну відповідь: ${text.slice(0, 200)}`);
        return;
      }

      if (!res.ok) {
        setError(json.error || `Помилка ${res.status}: ${text.slice(0, 200)}`);
        return;
      }

      if (!json.report) {
        setError(
          "ШІ не повернув текст звіту. Перевірте GEMINI_API_KEY / ANTHROPIC_API_KEY у налаштуваннях сервера."
        );
        return;
      }

      setReport(json.report);
      setGeneratedMeta({ provider: json.provider, model: json.model });
    } catch (err: any) {
      setError(`Не вдалось зʼєднатись: ${err?.message ?? "невідома помилка"}`);
    } finally {
      setLoading(false);
    }
  }

  const todayStr = new Date().toLocaleDateString("uk-UA", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  const periodLabel =
    data.periodFrom && data.periodTo
      ? `${data.periodFrom} — ${data.periodTo}${data.daysCount ? ` (${data.daysCount} дн.)` : ""}`
      : todayStr;

  const sportInjuriesCount = data.activeInjuries.filter((i) => !isIllnessCase(i)).length;
  const illnessesCount = data.activeInjuries.length - sportInjuriesCount;

  const acwrLines = data.workloadSummary
    ? `\n📊 *Навантаження (ACWR):*
🔴 Спайк (≥1.5): *${data.workloadSummary.dangerCount}* · 🟡 Контроль: *${data.workloadSummary.cautionCount}* · 🟢 Оптимум: *${data.workloadSummary.sweetSpotCount}*
⏱️ Обсяг за період: *${data.workloadSummary.totalPeriodAu} AU* (${data.workloadSummary.uniqueSessionsCount} сесій)\n`
    : "";

  const wellnessLines = data.wellnessSummary
    ? `\n⚡ *Ранковий велнес:*
📋 Заповнення: *${data.wellnessSummary.compliancePct}%* (${data.wellnessSummary.completedEntries}/${data.wellnessSummary.expectedEntries})
🟢 ${data.wellnessSummary.greenCount} · 🟡 ${data.wellnessSummary.yellowCount} · 🔴 ${data.wellnessSummary.redCount}
👨‍👩‍👦 Анкети батьків: *${data.wellnessSummary.parentSubmissionsCount}*\n`
    : "";

  const telegramDigest = `🏥 *ЗВЕДЕНИЙ РАПОРТ ЗА ПЕРІОД*
📅 *${periodLabel}*${data.teamLabel ? `\n👥 *${data.teamLabel}*` : ""}

📊 *Доступність складу:*
🟢 Готові до тренувань/матчів: *${data.availablePlayers ?? 0}*
🟡 Обмежене навантаження / реабілітація: *${data.rehabInjuries?.length ?? 0}*
🔴 Травмовані (лазарет): *${sportInjuriesCount}*
🤒 Захворювання (ГРВІ / лікарняний): *${illnessesCount}*
👥 Всього гравців: *${data.totalPlayers ?? 0}*
${acwrLines}${wellnessLines}
🔒 _Повні деталі доступні у закритій системі клубу._`;

  async function copyToClipboard() {
    if (!report) return;
    await navigator.clipboard.writeText(report);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="space-y-6">
      {/* Статистика вхідних даних (ховається при друку PDF) */}
      <div className="print:hidden space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <MiniStat label="Активні травми" value={sportInjuriesCount} color="text-status-danger" />
          <MiniStat label="Захворювання" value={illnessesCount} color="text-cyan-400" />
          <MiniStat label="Реабілітація" value={data.rehabInjuries.length} color="text-status-warn" />
          <MiniStat label="PHV/Ризик" value={data.maturationAlerts.length} color="text-status-warn" />
          <MiniStat
            label="Доступність"
            value={`${data.availablePlayers}/${data.totalPlayers}`}
            color="text-status-ok"
          />
        </div>

        {/* Перемикач ШІ-провайдера */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-surface rounded-xl border border-slate-800 px-3.5 py-2.5">
          <span className="text-xs text-slate-400 font-medium">
            ШІ-провайдер для звіту:
          </span>
          <div className="inline-flex items-center gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800">
            <button
              type="button"
              disabled={loading}
              onClick={() => setSelectedProvider("gemini")}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition-all flex items-center gap-1.5 ${
                selectedProvider === "gemini"
                  ? "bg-brand-blue text-white shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <span>✨ Gemini</span>
              {aiConfig && !aiConfig.hasGeminiKey && (
                <span className="text-[10px] text-amber-300" title="GEMINI_API_KEY не налаштований на сервері">
                  (немає ключа)
                </span>
              )}
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => setSelectedProvider("anthropic")}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition-all flex items-center gap-1.5 ${
                selectedProvider === "anthropic"
                  ? "bg-amber-500 text-slate-950 shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <span>🟠 Claude</span>
              {aiConfig && !aiConfig.hasAnthropicKey && (
                <span className="text-[10px] text-amber-300" title="ANTHROPIC_API_KEY не налаштований на сервері">
                  (немає ключа)
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Кнопка генерації + Telegram */}
        {!report && (
          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              onClick={generateReport}
              disabled={loading}
              className="flex-1 bg-brand-blue hover:bg-blue-700 disabled:opacity-50 text-white font-bold py-4 px-6 rounded-xl transition-all shadow-lg shadow-brand-blue/20 text-sm cursor-pointer"
            >
              {loading ? (
                <span className="flex items-center justify-center gap-3">
                  <Spinner />
                  ШІ аналізує дані…
                </span>
              ) : selectedProvider === "gemini" ? (
                "🤖 Згенерувати ШІ-звіт за період (Gemini)"
              ) : (
                "🤖 Згенерувати ШІ-звіт за період (Claude)"
              )}
            </button>
            <div className="flex items-stretch">
              <TelegramDigestModal defaultMessage={telegramDigest} />
            </div>
          </div>
        )}

        {error && (
          <div className="bg-status-danger/10 border border-status-danger/20 rounded-xl p-4 text-sm text-status-danger">
            {error}
          </div>
        )}
      </div>

      {/* Звіт (текст друкується в PDF) */}
      {report && (
        <div className="space-y-4">
          {/* Тулбар */}
          <div className="print:hidden flex flex-wrap items-center gap-3">
            <button
              onClick={generateReport}
              disabled={loading}
              className="border border-slate-800 text-slate-400 hover:bg-slate-800 font-semibold py-2 px-4 rounded-lg text-sm transition-colors"
            >
              {loading ? "Генерую…" : "🔄 Перегенерувати"}
            </button>
            <button
              onClick={copyToClipboard}
              className="border border-slate-800 text-slate-400 hover:bg-slate-800 font-semibold py-2 px-4 rounded-lg text-sm transition-colors"
            >
              {copied ? "✓ Скопійовано" : "📋 Копіювати"}
            </button>
            <TelegramDigestModal defaultMessage={telegramDigest} />
            {generatedMeta?.model && (
              <span className="ml-auto text-[11px] font-mono px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-400">
                {generatedMeta.model}
              </span>
            )}
          </div>

          {/* Рендер Markdown */}
          <div className="bg-surface rounded-xl border border-slate-800 p-6 prose-report">
            <MarkdownRenderer content={report} />
          </div>

          {/* Дисклеймер (п. 1.5.5) */}
          <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-center space-y-1">
            <p className="text-xs font-bold text-amber-300">
              ⚠️ Згенеровано ШІ. Не є медичним висновком, перевіряє лікар.
            </p>
            <p className="text-[11px] text-slate-400">
              Клінічні рекомендації носять дорадчий характер та потребують верифікації лікарем.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Допоміжні компоненти ───────────────────────────────────

function MiniStat({
  label,
  value,
  color,
}: {
  label: string;
  value: number | string;
  color: string;
}) {
  return (
    <div className="bg-surface rounded-xl border border-slate-800 p-3">
      <div className="text-[10px] uppercase tracking-widest text-slate-600 mb-1">
        {label}
      </div>
      <div className={`text-xl font-extrabold font-mono ${color}`}>{value}</div>
    </div>
  );
}

function Spinner() {
  return (
    <svg
      className="animate-spin h-4 w-4"
      viewBox="0 0 24 24"
      fill="none"
    >
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="4"
      />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
      />
    </svg>
  );
}

/** Простий рендер Markdown → HTML */
function MarkdownRenderer({ content }: { content: string }) {
  const html = content
    // Заголовки
    .replace(/^### (.+)$/gm, '<h3 class="text-sm font-bold text-white mt-5 mb-2">$1</h3>')
    .replace(/^## (.+)$/gm, '<h2 class="text-base font-bold text-white mt-6 mb-3 pb-2 border-b border-slate-800">$1</h2>')
    // Жирний
    .replace(/\*\*(.+?)\*\*/g, '<strong class="text-white font-semibold">$1</strong>')
    // Списки
    .replace(/^- (.+)$/gm, '<li class="text-sm text-slate-300 ml-4 mb-1 list-disc">$1</li>')
    .replace(/^(\d+)\. (.+)$/gm, '<li class="text-sm text-slate-300 ml-4 mb-1 list-decimal">$1. $2</li>')
    // Параграфи
    .replace(/\n\n/g, '</p><p class="text-sm text-slate-400 mb-3">')
    // Лінійні переноси
    .replace(/\n/g, "<br/>");

  return (
    <div
      className="text-sm text-slate-400 leading-relaxed"
      dangerouslySetInnerHTML={{
        __html: `<p class="text-sm text-slate-400 mb-3">${html}</p>`,
      }}
    />
  );
}
