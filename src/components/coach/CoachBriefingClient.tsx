"use client";

import React, { useState, useTransition } from "react";
import Link from "next/link";
import Card from "@/components/ui/Card";
import { POSITION_LABELS } from "@/lib/constants";
import { sendTelegramDigestAction } from "@/actions/send-telegram-digest-action";
import CoachParentAlertsBanner from "@/components/coach/CoachParentAlertsBanner";
import type { CoachParentAlertItem } from "@/types/parent-portal";
import { formatRsvpDateUk, type CoachTrainingRsvpView } from "@/types/training-rsvp";
import {
  formatRestrictionTagsUa,
  formatShortRestrictionDate,
  formatVasProgressLabel,
  type CoachRestrictionTagId,
  type DoctorExamVasProgress,
} from "@/lib/coach-restrictions";

export interface BriefingPlayer {
  id: string;
  name: string;
  number?: number | null;
  position: string;
  team_id: string;
  team_name: string;
  category: string;
  status: "available" | "restricted" | "unavailable";
  restriction_notes?: string;
  max_minutes?: number;
  injury_summary?: string;
  structuredDiagnosis?: string | null;
  vasProgress?: DoctorExamVasProgress | null;
  restrictionTags?: CoachRestrictionTagId[];
  coachNote?: string | null;
  restrictionValidUntil?: string | null;
  fitness_alert?: string;
  acwr?: number;
  wellness_score?: number;
  rsvp?: (CoachTrainingRsvpView & { date: string; sessionTitle: string }) | null;
}

export interface CoachBriefingProps {
  teams: { id: string; name: string }[];
  players: BriefingPlayer[];
  parentAlerts?: CoachParentAlertItem[];
}

export default function CoachBriefingClient({ teams, players, parentAlerts = [] }: CoachBriefingProps) {
  const [selectedTeam, setSelectedTeam] = useState<string>(
    teams.length === 1 ? teams[0].id : "all"
  );
  const [tacticalFilter, setTacticalFilter] = useState<"all" | "available" | "restricted" | "unavailable">("all");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [copiedAi, setCopiedAi] = useState(false);

  // Telegram modal & sharing
  const [showTelegramModal, setShowTelegramModal] = useState(false);
  const [copiedTg, setCopiedTg] = useState(false);
  const [isSendingTg, startSendingTg] = useTransition();
  const [tgFeedback, setTgFeedback] = useState<string | null>(null);

  const filtered = players.filter((p) => {
    if (selectedTeam !== "all" && p.team_id !== selectedTeam) return false;
    if (tacticalFilter !== "all" && p.status !== tacticalFilter) return false;
    return true;
  });

  const availableList = filtered.filter((p) => p.status === "available");
  const restrictedList = filtered.filter((p) => p.status === "restricted");
  const unavailableList = filtered.filter((p) => p.status === "unavailable");

  const renderRsvpBadge = (p: BriefingPlayer) => {
    if (!p.rsvp) return null;
    return (
      <div className="mt-1">
        <span
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold border ${
            p.rsvp.status === "attending"
              ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
              : "bg-rose-500/15 text-rose-300 border-rose-500/30"
          }`}
          title={p.rsvp.displayNote || undefined}
        >
          {p.rsvp.status === "attending"
            ? `✅ Буде (${formatRsvpDateUk(p.rsvp.date)})`
            : `🚫 Не буде · ${p.rsvp.absenceReasonLabel || "Пропуск"}`}
        </span>
      </div>
    );
  };

  const totalCount = filtered.length;
  const availPct = totalCount > 0 ? Math.round((availableList.length / totalCount) * 100) : 0;

  const generateAiBriefing = async () => {
    setAiLoading(true);
    setAiSummary(null);
    try {
      const squadContext = {
        totalPlayers: filtered.length,
        availableCount: availableList.length,
        restrictedCount: restrictedList.length,
        unavailableCount: unavailableList.length,
        restrictedPlayers: restrictedList.map((p) => ({
          name: p.name,
          position: p.position,
          limitMinutes: p.max_minutes,
          notes: p.restriction_notes,
          injury: p.injury_summary,
        })),
        unavailablePlayers: unavailableList.map((p) => ({
          name: p.name,
          position: p.position,
          diagnosis: p.injury_summary,
        })),
      };

      const res = await fetch("/api/ai/sports-intelligence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "squad-briefing",
          squadContext,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Помилка зв'язку з сервером ШІ");
      setAiSummary(data.answer);
    } catch (err: any) {
      setAiSummary(`⚠️ Помилка формування брифінгу: ${err.message}`);
    } finally {
      setAiLoading(false);
    }
  };

  const currentTeamName =
    selectedTeam === "all"
      ? "Всі вікові групи"
      : teams.find((t) => t.id === selectedTeam)?.name || "Команда";

  const formatBriefingPlayerMeta = (p: BriefingPlayer) => {
    const diag = p.structuredDiagnosis || p.injury_summary || "";
    const vasLabel = formatVasProgressLabel(p.vasProgress);
    const tags = formatRestrictionTagsUa(p.restrictionTags, { short: true });
    const parts = [diag];
    if (vasLabel) parts.push(vasLabel);
    if (tags.length > 0) parts.push(tags.join(", "));
    if (p.coachNote) parts.push(p.coachNote);
    return parts.filter(Boolean).join(" · ");
  };

  const generateTelegramDigestText = () => {
    const todayStr = new Date().toLocaleDateString("uk-UA");
    let text = `⚽ МЕДИКО-ТАКТИЧНЕ ЗВЕДЕННЯ ШТАБУ\n`;
    text += `📋 Команда: ${currentTeamName} | Дата: ${todayStr}\n\n`;

    text += `🟢 ПОВНА БОЙОВА ГОТОВНІСТЬ (${availableList.length} гравців, 90+ хв):\n`;
    if (availableList.length === 0) {
      text += `— Немає готових гравців\n`;
    } else {
      text += availableList
        .map((p) => `• ${p.name} (${POSITION_LABELS[p.position] ?? p.position})`)
        .join("\n");
    }

    text += `\n\n🟡 ОБМЕЖЕННЯ ЛІКАРЯ (${restrictedList.length} гравців):\n`;
    if (restrictedList.length === 0) {
      text += `— Без обмежень\n`;
    } else {
      text += restrictedList
        .map((p) => {
          const meta = formatBriefingPlayerMeta(p) || p.restriction_notes || "щадний режим";
          return `• ${p.name} (${POSITION_LABELS[p.position] ?? p.position}): макс. ${
            p.max_minutes || 45
          } хв [${meta}]`;
        })
        .join("\n");
    }

    text += `\n\n🔴 ЛАЗАРЕТ / ТРАВМОВАНІ (${unavailableList.length} гравців):\n`;
    if (unavailableList.length === 0) {
      text += `— У лазареті порожньо ✓\n`;
    } else {
      text += unavailableList
        .map((p) => {
          const meta = formatBriefingPlayerMeta(p) || p.restriction_notes || "у лазареті";
          return `• ${p.name} (${POSITION_LABELS[p.position] ?? p.position}): ${meta}`;
        })
        .join("\n");
    }

    return text;
  };

  const handleSendTelegram = () => {
    setTgFeedback(null);
    startSendingTg(async () => {
      const text = generateTelegramDigestText();
      const res = await sendTelegramDigestAction({ text });
      if ((res as any)?.error) {
        setTgFeedback(`Помилка: ${(res as any).error}`);
      } else {
        setTgFeedback("✅ Ранкове зведення успішно надіслано в підключений Telegram-канал!");
        setTimeout(() => setTgFeedback(null), 4000);
      }
    });
  };

  return (
    <div className="min-h-screen bg-transparent text-slate-100 p-4 sm:p-6 md:p-8">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Header with Print / Briefing trigger */}
        <div className="flex flex-col md:flex-row md:items-center justify-between pb-4 border-b border-sky-500/15 gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.8)]" />
              <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">
                Медико-Тактичний Брифінг Тренера (Matchday)
              </h1>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Експрес-зведення для Головного тренера та тренера з фізпідготовки перед тренуванням або грою
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/how-to-use"
              className="px-3.5 py-2.5 bg-sky-950/40 hover:bg-sky-900/50 text-sky-300 hover:text-white border border-sky-500/30 text-xs font-bold rounded-xl shadow-[0_0_12px_rgba(56,189,248,0.15)] transition-all flex items-center gap-1.5"
            >
              <span>📖</span> Як користуватись
            </Link>
            <Link
              href="/team/readiness"
              className="px-3.5 py-2.5 bg-emerald-950/40 hover:bg-emerald-900/50 text-emerald-300 hover:text-white border border-emerald-500/30 text-xs font-bold rounded-xl shadow-[0_0_12px_rgba(16,185,129,0.15)] transition-all flex items-center gap-1.5"
            >
              <span>🚦</span> Світлофор готовності
            </Link>
            <Link
              href="/team/qr-cards"
              className="px-3.5 py-2.5 bg-slate-900/80 hover:bg-slate-800 text-sky-400 hover:text-white border border-sky-500/25 text-xs font-bold rounded-xl shadow-[0_0_12px_rgba(14,165,233,0.15)] transition-all flex items-center gap-1.5"
            >
              <span>🪪</span> QR-картки команди
            </Link>
            <button
              type="button"
              onClick={() => setShowTelegramModal(true)}
              className="px-3.5 py-2.5 bg-sky-950/40 hover:bg-sky-900/50 text-sky-300 hover:text-white border border-sky-500/30 text-xs font-bold rounded-xl shadow-[0_0_12px_rgba(56,189,248,0.15)] transition-all flex items-center gap-1.5"
            >
              <span>📱</span> Telegram-зведення
            </button>
            <button
              type="button"
              onClick={generateAiBriefing}
              disabled={aiLoading}
              className="px-3.5 py-2.5 bg-gradient-to-r from-sky-600 to-indigo-600 hover:from-sky-500 hover:to-indigo-500 text-white font-bold text-xs rounded-xl shadow-[0_0_15px_rgba(56,189,248,0.3)] transition-all flex items-center gap-1.5 active:scale-95 disabled:opacity-50"
            >
              <span>🧠</span> {aiLoading ? "Аналіз ШІ..." : "ШІ-Зведення"}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3.5 py-2.5 bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5"
            >
              <span>🖨️</span> Друк
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/60 backdrop-blur-md p-3.5 rounded-2xl border border-sky-500/15 shadow-[0_4px_20px_rgba(0,0,0,0.3)]">
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-400 font-semibold">Команда:</span>
            <select
              value={selectedTeam}
              onChange={(e) => setSelectedTeam(e.target.value)}
              className="bg-slate-800/80 border border-slate-700/60 rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-sky-500"
            >
              <option value="all">Усі склади (Академія + U19)</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 bg-slate-800/80 p-1.5 rounded-xl border border-slate-700/60">
            <button
              type="button"
              onClick={() => setTacticalFilter("all")}
              className={
                "px-3 py-1.5 text-xs font-bold rounded-lg transition-all " +
                (tacticalFilter === "all" ? "bg-gradient-to-r from-sky-500 to-blue-600 text-white shadow-[0_0_10px_rgba(14,165,233,0.4)]" : "text-slate-400 hover:text-white")
              }
            >
              Всі ({totalCount})
            </button>
            <button
              type="button"
              onClick={() => setTacticalFilter("available")}
              className={
                "px-3 py-1.5 text-xs font-bold rounded-lg transition-all " +
                (tacticalFilter === "available" ? "bg-emerald-600 text-white shadow-[0_0_10px_rgba(16,185,129,0.4)]" : "text-slate-400 hover:text-white")
              }
            >
              🟢 Готові ({availableList.length})
            </button>
            <button
              type="button"
              onClick={() => setTacticalFilter("restricted")}
              className={
                "px-3 py-1.5 text-xs font-bold rounded-lg transition-all " +
                (tacticalFilter === "restricted" ? "bg-amber-600 text-white shadow-[0_0_10px_rgba(245,158,11,0.4)]" : "text-slate-400 hover:text-white")
              }
            >
              🟡 Ліміт ({restrictedList.length})
            </button>
            <button
              type="button"
              onClick={() => setTacticalFilter("unavailable")}
              className={
                "px-3 py-1.5 text-xs font-bold rounded-lg transition-all " +
                (tacticalFilter === "unavailable" ? "bg-rose-600 text-white shadow-[0_0_10px_rgba(244,63,94,0.4)]" : "text-slate-400 hover:text-white")
              }
            >
              🔴 Лазарет ({unavailableList.length})
            </button>
          </div>
        </div>

        {/* Повідомлення від батьків (за останні 48 год) */}
        <CoachParentAlertsBanner
          initialAlerts={parentAlerts}
          selectedTeamId={selectedTeam}
        />

        {/* AI Briefing Summary Box */}
        {(aiLoading || aiSummary) && (
          <div className="p-5 rounded-2xl bg-gradient-to-br from-slate-900/90 to-slate-950/90 border border-sky-500/30 backdrop-blur-md shadow-xl shadow-sky-950/30 space-y-3 relative overflow-hidden">
            <div className="flex items-center justify-between pb-3 border-b border-sky-500/15">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-lg bg-sky-500/20 border border-sky-500/40 flex items-center justify-center text-base">
                  🧠
                </span>
                <div>
                  <h3 className="text-sm font-bold text-white tracking-wide flex items-center gap-2">
                    Оперативне ШІ-Зведення для Головного Тренера
                    <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300 border border-sky-500/30">
                      Gemini / Claude AI
                    </span>
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Спортивно-медичний розрахунок допусків, ротації та фокусів розминки
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {aiSummary && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(aiSummary);
                      setCopiedAi(true);
                      setTimeout(() => setCopiedAi(false), 2000);
                    }}
                    className="text-xs text-sky-300 hover:text-white px-2.5 py-1 rounded-lg border border-sky-500/30 bg-sky-500/10 transition-colors"
                  >
                    {copiedAi ? "✓ Скопійовано" : "📋 Копіювати"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAiSummary(null)}
                  className="text-slate-400 hover:text-white text-xs p-1"
                >
                  ✕
                </button>
              </div>
            </div>

            {aiLoading ? (
              <div className="py-6 flex items-center justify-center gap-3">
                <div className="w-5 h-5 border-2 border-sky-400 border-t-transparent rounded-full animate-spin" />
                <span className="text-xs text-slate-300 font-mono">
                  ШІ формує тактико-медичний рапорт...
                </span>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="whitespace-pre-wrap text-xs text-slate-200 leading-relaxed font-sans">
                  {aiSummary}
                </div>
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-center">
                  <p className="text-[11px] font-semibold text-amber-300">
                    ⚠️ Згенеровано ШІ. Не є медичним висновком, перевіряє лікар.
                  </p>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TELEGRAM DIGEST MODAL */}
        {showTelegramModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
            <div className="bg-slate-900 border border-sky-500/40 rounded-2xl max-w-xl w-full p-6 shadow-2xl space-y-4 animate-in fade-in zoom-in-95">
              <div className="flex items-start justify-between border-b border-sky-500/20 pb-3">
                <div className="flex items-center gap-3">
                  <span className="text-2xl p-2 bg-sky-500/20 rounded-xl">📱</span>
                  <div>
                    <h3 className="text-base font-black text-white">
                      Ранковий звіт штабу для Telegram
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Готовий текст зведення для чату тренерів та медичного персоналу
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTelegramModal(false)}
                  className="text-slate-400 hover:text-white font-bold p-1"
                >
                  ✕
                </button>
              </div>

              {tgFeedback && (
                <div
                  className={`p-3 rounded-xl text-xs font-semibold ${
                    tgFeedback.startsWith("Помилка")
                      ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                      : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                  }`}
                >
                  {tgFeedback}
                </div>
              )}

              <div className="relative">
                <textarea
                  readOnly
                  rows={11}
                  value={generateTelegramDigestText()}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-slate-200 font-mono focus:ring-1 focus:ring-sky-500 leading-relaxed"
                />
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(generateTelegramDigestText());
                    setCopiedTg(true);
                    setTimeout(() => setCopiedTg(false), 2500);
                  }}
                  className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 text-xs font-bold border border-sky-500/30 transition-all flex items-center justify-center gap-2"
                >
                  <span>📋</span> {copiedTg ? "✓ Скопійовано в буфер!" : "Скопіювати для чату"}
                </button>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={handleSendTelegram}
                    disabled={isSendingTg}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-gradient-to-r from-sky-600 to-blue-600 hover:from-sky-500 hover:to-blue-500 text-white text-xs font-black shadow-lg shadow-sky-600/30 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    <span>📤</span> {isSendingTg ? "Відправка..." : "Надіслати в бот клубу"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowTelegramModal(false)}
                    className="px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 text-xs font-semibold"
                  >
                    Закрити
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Readiness Summary Metrics */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="p-4 rounded-2xl bg-slate-900/60 backdrop-blur-md border border-emerald-500/20 shadow-[0_4px_20px_rgba(0,0,0,0.3)]">
            <div className="text-[10px] uppercase font-mono tracking-wider text-emerald-400 font-bold mb-1">
              Бойова готовність
            </div>
            <div className="text-3xl font-black font-mono text-emerald-400">{availPct}%</div>
            <div className="text-[10px] text-slate-400 mt-1">
              {availableList.length} з {totalCount} гравців на 100% готові
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-slate-900/60 backdrop-blur-md border border-amber-500/20 shadow-[0_4px_20px_rgba(0,0,0,0.3)]">
            <div className="text-[10px] uppercase font-mono tracking-wider text-amber-400 font-bold mb-1">
              Модифікований допуск
            </div>
            <div className="text-3xl font-black font-mono text-amber-400">{restrictedList.length}</div>
            <div className="text-[10px] text-slate-400 mt-1">Хвилинний ліміт / щадний режим</div>
          </div>

          <div className="p-4 rounded-2xl bg-slate-900/60 backdrop-blur-md border border-rose-500/20 shadow-[0_4px_20px_rgba(0,0,0,0.3)]">
            <div className="text-[10px] uppercase font-mono tracking-wider text-rose-400 font-bold mb-1">
              Лазарет клубу
            </div>
            <div className="text-3xl font-black font-mono text-rose-400">{unavailableList.length}</div>
            <div className="text-[10px] text-slate-400 mt-1">Гостра фаза / іммобілізація</div>
          </div>

          <div className="p-4 rounded-2xl bg-slate-900/60 backdrop-blur-md border border-sky-500/20 shadow-[0_4px_20px_rgba(0,0,0,0.3)]">
            <div className="text-[10px] uppercase font-mono tracking-wider text-sky-400 font-bold mb-1">
              Акцент фізпідготовки
            </div>
            <div className="text-sm font-bold text-white mt-1">Динамічна розминка</div>
            <div className="text-[10px] text-sky-300 mt-1">Акцент на привідні та литкові м-зи</div>
          </div>
        </div>

        {/* Попередня явка (RSVP) на найближче тренування */}
        {(() => {
          const rsvpAttending = filtered.filter((p) => p.rsvp?.status === "attending").length;
          const rsvpAbsent = filtered.filter((p) => p.rsvp?.status === "absent").length;
          if (rsvpAttending + rsvpAbsent === 0) return null;
          return (
            <div className="px-4 py-2.5 rounded-2xl bg-sky-950/35 border border-sky-500/30 flex items-center justify-between gap-3 flex-wrap text-xs">
              <span className="font-bold text-sky-200 flex items-center gap-1.5">
                <span>📋</span> Явка на найближче тренування:
              </span>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2.5 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-bold">
                  ✅ {rsvpAttending} підтвердили
                </span>
                <span className="px-2.5 py-0.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-300 font-bold">
                  🚫 {rsvpAbsent} не будуть
                </span>
              </div>
            </div>
          );
        })()}

        {/* 3 Main Action Columns */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* 1. GREEN: 100% MATCH READY */}
          <div className="space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-emerald-500/30">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)] animate-pulse" />
                <h3 className="text-sm font-bold text-emerald-400 uppercase tracking-wider">
                  Повна готовність (90+ хв)
                </h3>
              </div>
              <span className="text-xs font-mono font-bold text-emerald-400 bg-emerald-500/10 px-2.5 py-0.5 rounded-full border border-emerald-500/25">
                {availableList.length}
              </span>
            </div>

            <div className="space-y-2.5">
              {availableList.length === 0 ? (
                <div className="text-xs text-slate-500 italic p-4 text-center">Гравців не знайдено</div>
              ) : (
                availableList.map((p) => (
                  <div
                    key={p.id}
                    className="p-3.5 rounded-2xl bg-slate-900/60 backdrop-blur-md border border-emerald-500/20 hover:border-emerald-500/50 shadow-[0_4px_20px_rgba(0,0,0,0.3)] transition-all flex items-center justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-white truncate">{p.name}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 font-mono">
                          {POSITION_LABELS[p.position] ?? p.position}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">{p.team_name}</div>
                      {renderRsvpBadge(p)}
                    </div>

                    <div className="text-right shrink-0">
                      <span className="text-[10px] font-bold text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-lg border border-emerald-500/30">
                        100% Clear
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* 2. AMBER: RESTRICTED / LOAD MANAGEMENT */}
          <div className="space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-amber-500/30">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]" />
                <h3 className="text-sm font-bold text-amber-400 uppercase tracking-wider">
                  Обмеження / Тайм-ліміт
                </h3>
              </div>
              <span className="text-xs font-mono font-bold text-amber-400 bg-amber-500/10 px-2.5 py-0.5 rounded-full border border-amber-500/25">
                {restrictedList.length}
              </span>
            </div>

            <div className="space-y-2.5">
              {restrictedList.length === 0 ? (
                <div className="text-xs text-slate-500 italic p-4 text-center">Гравців з обмеженнями немає</div>
              ) : (
                restrictedList.map((p) => (
                  <div
                    key={p.id}
                    className="p-3.5 rounded-2xl bg-slate-900/60 backdrop-blur-md border border-amber-500/20 hover:border-amber-500/50 shadow-[0_4px_20px_rgba(0,0,0,0.3)] transition-all space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-white truncate">{p.name}</span>
                          <span className="text-[10px] px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 font-mono">
                            {POSITION_LABELS[p.position] ?? p.position}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5">{p.team_name}</div>
                        {renderRsvpBadge(p)}
                      </div>

                      <div className="text-right shrink-0">
                        <span className="text-[10px] font-bold text-amber-300 bg-amber-500/20 px-2 py-0.5 rounded border border-amber-500/40">
                          {p.max_minutes ? "Макс: " + p.max_minutes + " хв" : "Частковий"}
                        </span>
                      </div>
                    </div>

                    <div className="bg-amber-950/40 p-2.5 rounded-xl border border-amber-900/40 text-[11px] text-amber-200 space-y-1.5">
                      {(p.structuredDiagnosis || p.vasProgress) && (
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          {p.structuredDiagnosis && (
                            <span className="font-semibold text-white">
                              🩺 {p.structuredDiagnosis}
                            </span>
                          )}
                          {formatVasProgressLabel(p.vasProgress) && (
                            <span
                              title={
                                p.vasProgress?.lastExamDate
                                  ? `Останній огляд лікаря: ${p.vasProgress.lastExamDate}`
                                  : "ВАШ за даними лікаря"
                              }
                              className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold border ${
                                p.vasProgress?.direction === "down"
                                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                                  : p.vasProgress?.direction === "up"
                                    ? "bg-rose-500/15 text-rose-300 border-rose-500/35"
                                    : "bg-slate-800 text-slate-200 border-slate-700"
                              }`}
                            >
                              {formatVasProgressLabel(p.vasProgress)}
                            </span>
                          )}
                        </div>
                      )}

                      {p.restrictionTags && p.restrictionTags.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          {formatRestrictionTagsUa(p.restrictionTags, { short: true }).map((label) => (
                            <span
                              key={label}
                              className="px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-500/40 text-[10px] font-bold text-amber-100"
                            >
                              {label}
                            </span>
                          ))}
                          <span className="px-1.5 py-0.5 rounded-md bg-slate-900/70 border border-slate-700 text-[10px] text-slate-300 font-mono">
                            {formatShortRestrictionDate(p.restrictionValidUntil)}
                          </span>
                        </div>
                      )}

                      <div>
                        <span className="font-semibold text-amber-300">Вказівка штабу: </span>
                        {p.coachNote || p.restriction_notes || "Контроль контактних єдиноборств, заміна у 2-му таймі."}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* 3. RED: UNAVAILABLE / MEDICAL WARD */}
          <div className="space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-rose-500/30">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]" />
                <h3 className="text-sm font-bold text-rose-400 uppercase tracking-wider">
                  Недоступні (Лазарет)
                </h3>
              </div>
              <span className="text-xs font-mono font-bold text-rose-400 bg-rose-500/10 px-2.5 py-0.5 rounded-full border border-rose-500/25">
                {unavailableList.length}
              </span>
            </div>

            <div className="space-y-2.5">
              {unavailableList.length === 0 ? (
                <div className="text-xs text-slate-500 italic p-4 text-center">Лазарет порожній</div>
              ) : (
                unavailableList.map((p) => (
                  <div
                    key={p.id}
                    className="p-3.5 rounded-2xl bg-slate-900/60 backdrop-blur-md border border-rose-500/20 hover:border-rose-500/50 shadow-[0_4px_20px_rgba(0,0,0,0.3)] transition-all space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-white truncate">{p.name}</span>
                          <span className="text-[10px] px-2 py-0.5 rounded-md bg-slate-800 text-slate-400 font-mono">
                            {POSITION_LABELS[p.position] ?? p.position}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5">{p.team_name}</div>
                        {renderRsvpBadge(p)}
                      </div>

                      <div className="text-right shrink-0">
                        <span className="text-[10px] font-bold text-rose-400 bg-rose-500/10 px-2.5 py-1 rounded-lg border border-rose-500/30">
                          Out
                        </span>
                      </div>
                    </div>

                    <div className="text-xs text-slate-300 bg-slate-950/40 p-2.5 rounded-xl border border-slate-800/60 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div>
                          <span className="text-rose-400 font-semibold">Діагноз / Причина: </span>
                          <span>{p.structuredDiagnosis || p.injury_summary || "Травма на стадії відновлення"}</span>
                        </div>
                        {formatVasProgressLabel(p.vasProgress) && (
                          <span
                            title={
                              p.vasProgress?.lastExamDate
                                ? `Останній огляд лікаря: ${p.vasProgress.lastExamDate}`
                                : "ВАШ за даними лікаря"
                            }
                            className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold border ${
                              p.vasProgress?.direction === "down"
                                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                                : p.vasProgress?.direction === "up"
                                  ? "bg-rose-500/15 text-rose-300 border-rose-500/35"
                                  : "bg-slate-800 text-slate-200 border-slate-700"
                            }`}
                          >
                            {formatVasProgressLabel(p.vasProgress)}
                          </span>
                        )}
                      </div>
                      {p.restrictionTags && p.restrictionTags.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          {formatRestrictionTagsUa(p.restrictionTags, { short: true }).map((label) => (
                            <span
                              key={label}
                              className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/35 text-[10px] font-bold text-rose-200"
                            >
                              {label}
                            </span>
                          ))}
                          <span className="px-1.5 py-0.5 rounded-md bg-slate-900 border border-slate-700 text-[10px] text-slate-300 font-mono">
                            {formatShortRestrictionDate(p.restrictionValidUntil)}
                          </span>
                        </div>
                      )}
                      {p.coachNote && (
                        <div className="text-[11px] text-slate-300">
                          <span className="text-sky-300 font-semibold">Вказівка лікаря: </span>
                          {p.coachNote}
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Coach Tactical Advisory Box */}
        <div className="p-5 rounded-2xl bg-slate-900/60 backdrop-blur-md border border-sky-500/20 shadow-[0_4px_25px_rgba(0,0,0,0.35)]">
          <div className="flex items-start gap-3.5">
            <span className="text-2xl">🧠</span>
            <div className="space-y-1.5">
              <h4 className="text-xs font-black text-white uppercase tracking-wider">
                Рекомендації Медичного Департаменту до гри:
              </h4>
              <ul className="text-xs text-slate-300 space-y-1.5 list-disc list-inside">
                <li>
                  Гравцям з групи «Обмеження» обов&apos;язково провести додаткову тейпувальну підготовку за 45 хв до виходу на газон.
                </li>
                <li>
                  За високої температури повітря (більше 24°C) організувати гідратаційні паузи кожні 20–25 хвилин згідно з протоколом Sweat Rate.
                </li>
                <li>
                  При появі будь-яких ознак дезорієнтації чи удару голови — негайно сигналізувати лікарю для застосування протоколу FIFA SCAT6.
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
