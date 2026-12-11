"use client";

import React, { useState, useTransition } from "react";
import Link from "next/link";
import {
  recordManualParentPaymentAction,
  grantCompedSubscriptionAction,
  revokeCompedSubscriptionAction,
} from "@/actions/billing-actions";
import {
  sendParentPassportReminderAction,
  sendBulkParentPassportRemindersAction,
} from "@/actions/passport-reminder-actions";
import {
  calculateDaysLeft,
  classifyPassportExpirationStatus,
  buildPassportReminderTelegramMessage,
} from "@/lib/passport-reminder";
import { isAnnualPlanCode } from "@/lib/billing";
import type { SubscriptionStatus, BillingPlanCode } from "@/types/billing";
import { POSITION_LABELS } from "@/lib/constants";

interface PlayerSubItem {
  id: string;
  firstName: string;
  lastName: string;
  position: string;
  teamId: string;
  teamName: string;
  subscription: {
    status: SubscriptionStatus;
    planCode: string;
    amountUah: number;
    billingInterval: string;
    currentPeriodEnd: string;
    compedReason?: string | null;
    compedBy?: string | null;
    isActive: boolean;
  } | null;
}

interface StatsData {
  totalPlayers: number;
  activePaidCount: number;
  compedCount: number;
  trialCount?: number;
  unpaidCount: number;
  totalMonthlyRevenueUah: number;
  collectionRatePercent: number;
}

interface Props {
  initialPlayers: PlayerSubItem[];
  teams: { id: string; name: string }[];
  initialStats: StatsData;
  monobankJarUrl: string;
  currentTeamId?: string;
  userRole?: string;
}

const PRESET_QUOTA_REASONS = [
  "Рішення керівництва / директора академії",
  "Соціальна квота (багатодітна родина)",
  "Спортивна стипендія клубу (топ-талант)",
  "Тестовий пілотний період",
];

export default function TeamSubscriptionsClient({
  initialPlayers,
  teams,
  initialStats,
  monobankJarUrl,
  currentTeamId = "all",
  userRole,
}: Props) {
  const isCoach = userRole === "coach";
  const [players, setPlayers] = useState<PlayerSubItem[]>(initialPlayers);
  const [stats, setStats] = useState<StatsData>(initialStats);
  const [selectedTeam, setSelectedTeam] = useState<string>(currentTeamId);
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "comped" | "trialing" | "unpaid">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [isPending, startTransition] = useTransition();

  // Стан для модалки оплати
  const [payTargetPlayer, setPayTargetPlayer] = useState<PlayerSubItem | null>(null);
  const [payPlan, setPayPlan] = useState<BillingPlanCode>("monthly_250_uah");
  const [payMethod, setPayMethod] = useState("Переказ на картку Monobank");

  // Стан для модалки квоти
  const [quotaTargetPlayer, setQuotaTargetPlayer] = useState<PlayerSubItem | null>(null);
  const [quotaDays, setQuotaDays] = useState(90);
  const [quotaReason, setQuotaReason] = useState(PRESET_QUOTA_REASONS[0]);
  const [customQuotaReason, setCustomQuotaReason] = useState("");

  // Стан для Telegram-нагадувань батькам
  const [reminderTargetPlayer, setReminderTargetPlayer] = useState<PlayerSubItem | null>(null);
  const [isBulkReminderOpen, setIsBulkReminderOpen] = useState(false);
  const [simulateReminder, setSimulateReminder] = useState(true);
  const [reminderResult, setReminderResult] = useState<any | null>(null);
  const [copiedText, setCopiedText] = useState(false);

  const [notification, setNotification] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Фільтрація списку гравців
  const filteredPlayers = players.filter((p) => {
    // 1. Фільтр команди
    if (selectedTeam !== "all" && p.teamId !== selectedTeam) return false;

    // 2. Фільтр статусу
    const isAct = p.subscription?.status === "active" && p.subscription?.isActive;
    const isCmp = p.subscription?.status === "comped" && p.subscription?.isActive;
    const isTrial = p.subscription?.status === "trialing" && p.subscription?.isActive;
    const isUnp = !p.subscription || !p.subscription.isActive || p.subscription.status === "unpaid";

    if (isCoach) {
      if (statusFilter === "active" && !(isAct || isCmp || isTrial)) return false;
      if (statusFilter === "unpaid" && !isUnp) return false;
    } else {
      if (statusFilter === "active" && !isAct) return false;
      if (statusFilter === "comped" && !isCmp) return false;
      if (statusFilter === "trialing" && !isTrial) return false;
      if (statusFilter === "unpaid" && !isUnp) return false;
    }

    // 3. Пошуковий запит
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const fullName = `${p.lastName} ${p.firstName}`.toLowerCase();
      return fullName.includes(q);
    }

    return true;
  });

  const getDaysLeft = (dateStr?: string) => {
    if (!dateStr) return 0;
    const diff = new Date(dateStr).getTime() - Date.now();
    return Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)));
  };

  const recalculateStats = (updatedList: PlayerSubItem[]) => {
    let activePaid = 0;
    let comped = 0;
    let trialing = 0;
    let unpaid = 0;
    let revenue = 0;

    for (const p of updatedList) {
      if (p.subscription?.isActive) {
        if (p.subscription.status === "active") {
          activePaid++;
          const subAmount =
            Number(p.subscription.amountUah) ||
            (p.subscription.billingInterval === "year" ? 2500 : 250);
          revenue +=
            p.subscription.billingInterval === "year" ? Math.round(subAmount / 12) : subAmount;
        } else if (p.subscription.status === "comped") {
          comped++;
        } else if (p.subscription.status === "trialing") {
          trialing++;
        }
      } else {
        unpaid++;
      }
    }

    const total = updatedList.length;
    setStats({
      totalPlayers: total,
      activePaidCount: activePaid,
      compedCount: comped,
      trialCount: trialing,
      unpaidCount: unpaid,
      totalMonthlyRevenueUah: revenue,
      collectionRatePercent: total > 0 ? Math.round(((activePaid + comped + trialing) / total) * 100) : 0,
    });
  };

  // Підтвердження оплати батьків
  const handleConfirmPayment = () => {
    if (!payTargetPlayer) return;
    setNotification(null);

    startTransition(async () => {
      const res = await recordManualParentPaymentAction({
        playerId: payTargetPlayer.id,
        planCode: payPlan,
        paymentNote: payMethod,
      });

      if (res.success) {
        const isAnn = isAnnualPlanCode(payPlan);
        const futureDate = new Date();
        if (isAnn) futureDate.setFullYear(futureDate.getFullYear() + 1);
        else futureDate.setMonth(futureDate.getMonth() + 1);

        const updated = players.map((p) => {
          if (p.id === payTargetPlayer.id) {
            return {
              ...p,
              subscription: {
                status: "active" as SubscriptionStatus,
                planCode: payPlan,
                amountUah: isAnn ? 2500 : 250,
                billingInterval: isAnn ? "year" : "month",
                currentPeriodEnd: futureDate.toISOString(),
                compedReason: payMethod,
                isActive: true,
              },
            };
          }
          return p;
        });

        setPlayers(updated);
        recalculateStats(updated);
        setPayTargetPlayer(null);
        setNotification({ type: "success", text: `Оплату гравця ${payTargetPlayer.lastName} підтверджено!` });
      } else {
        setNotification({ type: "error", text: res.error || "Помилка збереження" });
      }
    });
  };

  // Надання квоти клубу
  const handleGrantQuota = () => {
    if (!quotaTargetPlayer) return;
    setNotification(null);

    startTransition(async () => {
      const finalReason = customQuotaReason.trim() ? customQuotaReason.trim() : quotaReason;
      const res = await grantCompedSubscriptionAction({
        playerId: quotaTargetPlayer.id,
        reason: finalReason,
        daysDuration: quotaDays,
      });

      if (res.success) {
        const futureDate = new Date(Date.now() + quotaDays * 86400000).toISOString();

        const updated = players.map((p) => {
          if (p.id === quotaTargetPlayer.id) {
            return {
              ...p,
              subscription: {
                status: "comped" as SubscriptionStatus,
                planCode: "monthly_250_uah",
                amountUah: 250,
                billingInterval: "month",
                currentPeriodEnd: futureDate,
                compedReason: finalReason,
                isActive: true,
              },
            };
          }
          return p;
        });

        setPlayers(updated);
        recalculateStats(updated);
        setQuotaTargetPlayer(null);
        setNotification({ type: "success", text: `Квоту для гравця ${quotaTargetPlayer.lastName} надано на ${quotaDays} дн.!` });
      } else {
        setNotification({ type: "error", text: res.error || "Помилка збереження квоти" });
      }
    });
  };

  // Скасування доступу (переведення на soft-lock)
  const handleRevoke = (player: PlayerSubItem) => {
    if (!confirm(`Перевести гравця ${player.lastName} ${player.firstName} у статус «Очікує оплати»? Вхід у його кабінет буде заблоковано.`)) {
      return;
    }

    setNotification(null);
    startTransition(async () => {
      const res = await revokeCompedSubscriptionAction({ playerId: player.id });
      if (res.success) {
        const updated = players.map((p) => {
          if (p.id === player.id) {
            return {
              ...p,
              subscription: p.subscription ? { ...p.subscription, status: "unpaid" as SubscriptionStatus, isActive: false } : null,
            };
          }
          return p;
        });

        setPlayers(updated);
        recalculateStats(updated);
        setNotification({ type: "success", text: `Гравця ${player.lastName} переведено в очікування оплати.` });
      } else {
        setNotification({ type: "error", text: res.error || "Помилка скасування" });
      }
    });
  };

  // Відправка / симуляція одиночного нагадування
  const handleSendSingleReminder = () => {
    if (!reminderTargetPlayer) return;
    startTransition(async () => {
      const res = await sendParentPassportReminderAction({
        playerId: reminderTargetPlayer.id,
        simulate: simulateReminder,
      });

      if (res.success && res.record) {
        setReminderResult(res.record);
        setNotification({
          type: "success",
          text: res.isSimulated
            ? `Тестове нагадування для батьків ${reminderTargetPlayer.lastName} ${reminderTargetPlayer.firstName} успішно симульовано!`
            : `Telegram-нагадування успішно надіслано батькам ${reminderTargetPlayer.lastName} ${reminderTargetPlayer.firstName}!`,
        });
      } else {
        setNotification({
          type: "error",
          text: res.error || "Не вдалося надіслати нагадування",
        });
      }
    });
  };

  // Масова відправка / симуляція нагадувань
  const handleSendBulkReminder = () => {
    startTransition(async () => {
      const res = await sendBulkParentPassportRemindersAction({
        teamId: selectedTeam,
        simulate: simulateReminder,
      });

      if (res.success) {
        setReminderResult({
          isBulk: true,
          totalTargeted: res.totalTargeted,
          sentCount: res.sentCount,
          simulatedCount: res.simulatedCount,
          results: res.results,
        });
        setNotification({
          type: "success",
          text: `Опрацьовано ${res.totalTargeted} нагадувань батькам (${res.simulatedCount} симульовано, ${res.sentCount} надіслано).`,
        });
      } else {
        setNotification({
          type: "error",
          text: res.error || "Помилка масової відправки нагадувань",
        });
      }
    });
  };

  return (
    <div className="space-y-6">
      {/* Верхня панель заголовка */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-black text-white tracking-tight">
              {isCoach ? "Доступи та готовність команди" : "Підписки та Фінанси (B2B2C)"}
            </h1>
            <span
              className={`px-2.5 py-0.5 rounded-full border text-xs font-bold ${
                isCoach
                  ? "bg-sky-500/15 border-sky-500/30 text-sky-300"
                  : "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
              }`}
            >
              {isCoach ? "Склад команди" : "SaaS Live"}
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            {isCoach
              ? "Моніторинг статусів готовності та доступів гравців до цифрового паспорта здоров'я"
              : "Контроль батьківських підписок, клубних квот та надходжень у Monobank"}
          </p>
        </div>

        {/* Швидкі дії */}
        <div className="flex flex-wrap items-center gap-2.5">
          {stats.unpaidCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setIsBulkReminderOpen(true);
                setReminderResult(null);
                setCopiedText(false);
              }}
              className="px-3.5 py-2.5 rounded-xl bg-gradient-to-r from-sky-600 to-indigo-600 hover:from-sky-500 hover:to-indigo-500 text-white font-bold text-xs tracking-wide shadow-md shadow-sky-950/40 flex items-center gap-1.5 transition-all"
              title="Надіслати Telegram-нагадування всім батькам, чиї підписки очікують оплати"
            >
              <span>🔔</span>
              <span>Нагадати боржникам ({stats.unpaidCount})</span>
            </button>
          )}

          {!isCoach && monobankJarUrl && (
            <a
              href={monobankJarUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-4 py-2.5 rounded-xl bg-slate-900 border border-slate-700 hover:border-slate-500 text-white font-bold text-xs tracking-wide shadow-md flex items-center gap-2 hover:bg-slate-800 transition-all"
            >
              <span>🏦</span>
              <span>Відкрити Банку в Monobank ↗</span>
            </a>
          )}

          {/* Вибір команди */}
          <select
            value={selectedTeam}
            onChange={(e) => setSelectedTeam(e.target.value)}
            className="bg-slate-900 border border-slate-700 text-slate-200 text-xs font-semibold rounded-xl px-3 py-2.5 outline-none focus:border-sky-500 transition-colors"
          >
            <option value="all">Усі команди клубу</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {notification && (
        <div
          className={`p-3.5 rounded-2xl text-xs flex items-center justify-between border ${
            notification.type === "success"
              ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
              : "bg-rose-500/15 text-rose-300 border-rose-500/30"
          }`}
        >
          <span>{notification.text}</span>
          <button
            type="button"
            onClick={() => setNotification(null)}
            className="text-slate-400 hover:text-white ml-2 text-sm"
          >
            ✕
          </button>
        </div>
      )}

      {/* Метрики / Статистика */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {isCoach ? (
          <>
            {/* Всього у складі */}
            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-1">
              <div className="text-[11px] font-semibold text-slate-400">Всього у складі</div>
              <div className="text-xl font-black text-white">
                {stats.totalPlayers} <span className="text-xs font-bold text-slate-400">гравців</span>
              </div>
              <div className="text-[10px] text-slate-500">активна заявка команди</div>
            </div>

            {/* Активний профіль */}
            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-1">
              <div className="text-[11px] font-semibold text-slate-400">Активний профіль</div>
              <div className="text-xl font-black text-emerald-400">
                {stats.activePaidCount + stats.compedCount + (stats.trialCount || 0)}{" "}
                <span className="text-xs font-bold text-slate-400">/ {stats.totalPlayers}</span>
              </div>
              <div className="text-[10px] text-emerald-400/80">доступ відкрито</div>
            </div>

            {/* Очікують оплати */}
            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-1">
              <div className="text-[11px] font-semibold text-slate-400">Очікують оплати</div>
              <div className="text-xl font-black text-amber-400">
                {stats.unpaidCount} <span className="text-xs font-bold text-slate-400">гравців</span>
              </div>
              <div className="text-[10px] text-amber-300/80">обмежений доступ (soft-lock)</div>
            </div>

            {/* Охоплення готовності */}
            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-1">
              <div className="text-[11px] font-semibold text-slate-400">Готовність доступу</div>
              <div className="text-xl font-black text-sky-400">
                {stats.collectionRatePercent}%
              </div>
              <div className="text-[10px] text-sky-300/80">команди на моніторингу</div>
            </div>
          </>
        ) : (
          <>
            {/* MRR */}
            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-1">
              <div className="text-[11px] font-semibold text-slate-400">Прогноз доходу (MRR)</div>
              <div className="text-xl font-black text-emerald-400">
                {stats.totalMonthlyRevenueUah.toLocaleString()}{" "}
                <span className="text-xs font-bold text-slate-400">грн/міс</span>
              </div>
              <div className="text-[10px] text-slate-500">з оплат батьків</div>
            </div>

            {/* Оплачено батьками */}
            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-1">
              <div className="text-[11px] font-semibold text-slate-400">Оплачено батьками</div>
              <div className="text-xl font-black text-sky-400">
                {stats.activePaidCount}{" "}
                <span className="text-xs font-bold text-slate-400">/ {stats.totalPlayers}</span>
              </div>
              <div className="text-[10px] text-sky-300/80">активні підписки</div>
            </div>

            {/* Квота клубу */}
            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-1">
              <div className="text-[11px] font-semibold text-slate-400">Клубна квота</div>
              <div className="text-xl font-black text-emerald-300">
                {stats.compedCount} <span className="text-xs font-bold text-slate-400">гравців</span>
              </div>
              <div className="text-[10px] text-emerald-400/80">безкоштовно від клубу</div>
            </div>

            {/* Очікують оплати */}
            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-1">
              <div className="text-[11px] font-semibold text-slate-400">Очікують оплати</div>
              <div className="text-xl font-black text-amber-400">
                {stats.unpaidCount} <span className="text-xs font-bold text-slate-400">гравців</span>
              </div>
              <div className="text-[10px] text-amber-300/80">Soft-lock в кабінеті</div>
            </div>
          </>
        )}
      </div>

      {/* Панель пошуку та швидкі фільтри */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-slate-900/60 border border-slate-800 rounded-2xl p-3">
        {/* Таби статусів */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          {(isCoach
            ? [
                { id: "all", label: `Всі (${players.length})` },
                { id: "active", label: `Активні (${stats.activePaidCount + stats.compedCount + (stats.trialCount || 0)})` },
                { id: "unpaid", label: `Очікують (${stats.unpaidCount})` },
              ]
            : [
                { id: "all", label: `Всі (${players.length})` },
                { id: "active", label: `Оплачено (${stats.activePaidCount})` },
                { id: "comped", label: `Квота (${stats.compedCount})` },
                { id: "trialing", label: `Тест (${stats.trialCount || 0})` },
                { id: "unpaid", label: `Очікують (${stats.unpaidCount})` },
              ]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id as any)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all ${
                statusFilter === tab.id
                  ? "bg-sky-500/20 text-sky-300 border border-sky-500/40 shadow-sm"
                  : "bg-slate-950/60 text-slate-400 border border-slate-800/80 hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Пошук */}
        <div className="relative w-full sm:w-64">
          <input
            type="text"
            placeholder="Пошук за прізвищем..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-slate-950 border border-slate-800 focus:border-sky-500 rounded-xl px-3 py-1.5 text-xs text-white placeholder-slate-500 outline-none transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-2.5 top-1.5 text-slate-500 hover:text-white text-xs"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Таблиця гравців команди */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-950/70 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                <th className="py-3 px-4">Гравець</th>
                <th className="py-3 px-3">Команда</th>
                <th className="py-3 px-3">Статус доступу</th>
                {!isCoach && <th className="py-3 px-3">Тариф</th>}
                <th className="py-3 px-3">Діє до</th>
                <th className="py-3 px-3">Примітка</th>
                {!isCoach && <th className="py-3 px-4 text-right">Швидкі дії</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-xs text-slate-300">
              {filteredPlayers.length === 0 ? (
                <tr>
                  <td colSpan={isCoach ? 5 : 7} className="py-8 text-center text-slate-500 text-xs">
                    Гравців за вибраними фільтрами не знайдено
                  </td>
                </tr>
              ) : (
                filteredPlayers.map((p) => {
                  const sub = p.subscription;
                  const isAct = sub?.status === "active" && sub?.isActive;
                  const isCmp = sub?.status === "comped" && sub?.isActive;
                  const isTrial = sub?.status === "trialing" && sub?.isActive;
                  const isUnp = !sub || !sub.isActive || sub.status === "unpaid";

                  return (
                    <tr key={p.id} className="hover:bg-slate-800/40 transition-colors">
                      {/* Гравець */}
                      <td className="py-3 px-4">
                        <Link
                          href={`/players/${p.id}`}
                          className="font-bold text-white hover:text-sky-300 transition-colors flex items-center gap-2"
                        >
                          <span className="w-6 h-6 rounded-lg bg-sky-500/10 border border-sky-500/20 text-sky-300 flex items-center justify-center text-[10px] font-mono">
                            {p.lastName[0]}
                            {p.firstName[0]}
                          </span>
                          <span>
                            {p.lastName} {p.firstName}
                          </span>
                        </Link>
                      </td>

                      {/* Команда та позиція */}
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-300">{p.teamName}</div>
                        <div className="text-[10px] text-slate-500 font-mono">
                          {POSITION_LABELS[p.position] || p.position}
                        </div>
                      </td>

                      {/* Статус */}
                      <td className="py-3 px-3">
                        {isCoach ? (
                          isAct || isCmp || isTrial ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                              {isTrial ? "Тестовий період" : "Активний профіль"}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                              Очікує оплати
                            </span>
                          )
                        ) : (
                          <>
                            {isAct && (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-sky-500/15 text-sky-300 border border-sky-500/30">
                                <span className="w-1.5 h-1.5 rounded-full bg-sky-400" />
                                Оплачено батьками
                              </span>
                            )}
                            {isCmp && (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                Квота клубу
                              </span>
                            )}
                            {isTrial && (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                                <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-pulse" />
                                Тестовий період
                              </span>
                            )}
                            {isUnp && (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                                Очікує оплати
                              </span>
                            )}
                          </>
                        )}
                      </td>

                      {/* Тариф */}
                      {!isCoach && (
                        <td className="py-3 px-3">
                          {isAct ? (
                            <span className="font-semibold text-slate-200">
                              {isAnnualPlanCode(sub?.planCode)
                                ? `${sub?.amountUah === 2000 ? "2 000" : "2 500"} грн / рік`
                                : `${sub?.amountUah || 250} грн / міс`}
                            </span>
                          ) : isCmp ? (
                            <span className="text-emerald-400 font-medium">Безкоштовно</span>
                          ) : isTrial ? (
                            <span className="text-indigo-300 font-medium">Тест (0 грн)</span>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                      )}

                      {/* Діє до */}
                      <td className="py-3 px-3">
                        {sub?.isActive && sub?.currentPeriodEnd ? (
                          <div>
                            <span className="font-mono text-slate-200">
                              {new Date(sub.currentPeriodEnd).toLocaleDateString("uk-UA")}
                            </span>
                            <div className="text-[10px] text-slate-400">
                              залишилось {getDaysLeft(sub.currentPeriodEnd)} дн.
                            </div>
                          </div>
                        ) : (
                          <span className="text-amber-400 text-[11px] font-medium">
                            {isCoach ? "Очікує оплати" : "Заблоковано"}
                          </span>
                        )}
                      </td>

                      {/* Примітка */}
                      <td className="py-3 px-3 max-w-[180px] truncate text-slate-400 text-[11px]">
                        {isCoach
                          ? isAct || isCmp || isTrial
                            ? "Доступ відкрито"
                            : "Soft-lock в кабінеті"
                          : sub?.compedReason || (isAct ? "Monobank" : isTrial ? "Тестовий доступ" : "—")}
                      </td>

                      {/* Швидкі дії */}
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* Telegram-нагадування батькам (якщо очікує або спливає) */}
                          {(!isAct || !isCmp) && (
                            <button
                              type="button"
                              onClick={() => {
                                setReminderTargetPlayer(p);
                                setReminderResult(null);
                                setCopiedText(false);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 font-bold text-[11px] transition-colors inline-flex items-center gap-1"
                              title="Надіслати Telegram-нагадування батькам"
                            >
                              <span>🔔</span>
                              <span className="hidden sm:inline">Нагадати</span>
                            </button>
                          )}

                          {!isCoach && (
                            <>
                              {/* Підтвердити оплату */}
                              <button
                                type="button"
                                onClick={() => {
                                  setPayTargetPlayer(p);
                                  setPayPlan("monthly_250_uah");
                                }}
                                className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 font-bold text-[11px] transition-colors"
                                title="Зарахувати оплату батьків"
                              >
                                💳 Оплата
                              </button>

                              {/* Квота */}
                              <button
                                type="button"
                                onClick={() => {
                                  setQuotaTargetPlayer(p);
                                  setQuotaDays(90);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 font-semibold text-[11px] transition-colors"
                                title="Надати або продовжити квоту"
                              >
                                🎁 Квота
                              </button>

                              {/* Скасувати (якщо активний) */}
                              {(isAct || isCmp || isTrial) && (
                                <button
                                  type="button"
                                  onClick={() => handleRevoke(p)}
                                  className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 border border-slate-800 hover:border-rose-500/30 text-[11px] transition-colors"
                                  title="Перевести в очікування оплати"
                                >
                                  🔒
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Модалка 1: Зарахування оплати батьків */}
      {!isCoach && payTargetPlayer && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-5 text-slate-100 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <span className="text-xl">💳</span>
                <h4 className="font-bold text-sm text-white">
                  Підтвердження оплати: {payTargetPlayer.lastName} {payTargetPlayer.firstName}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setPayTargetPlayer(null)}
                className="text-slate-400 hover:text-white p-1"
              >
                ✕
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300">Оберіть сплачений тариф:</label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setPayPlan("monthly_250_uah")}
                  className={`p-3 rounded-2xl border text-left transition-all ${
                    payPlan === "monthly_250_uah"
                      ? "bg-sky-500/20 border-sky-500 text-white"
                      : "bg-slate-950 border-slate-800 text-slate-400"
                  }`}
                >
                  <div className="text-[11px] font-medium text-slate-400">1 місяць</div>
                  <div className="text-base font-black text-white">250 грн</div>
                </button>

                <button
                  type="button"
                  onClick={() => setPayPlan("annual_2500_uah")}
                  className={`p-3 rounded-2xl border text-left transition-all ${
                    isAnnualPlanCode(payPlan)
                      ? "bg-emerald-500/20 border-emerald-500 text-white"
                      : "bg-slate-950 border-slate-800 text-slate-400"
                  }`}
                >
                  <div className="text-[11px] font-medium text-slate-400">1 рік (12 міс)</div>
                  <div className="text-base font-black text-emerald-300">2 500 грн</div>
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300">Спосіб переказу:</label>
              <div className="space-y-1.5">
                {[
                  "Переказ на картку Monobank",
                  "Переказ на картку ПриватБанк",
                  "Оплата на розрахунковий рахунок (IBAN)",
                  "Готівка тренеру",
                ].map((m) => (
                  <label
                    key={m}
                    className="flex items-center gap-2 p-2 rounded-xl bg-slate-950/60 border border-slate-800/80 cursor-pointer text-xs text-slate-300 hover:border-slate-700"
                  >
                    <input
                      type="radio"
                      name="pay-method-team"
                      checked={payMethod === m}
                      onChange={() => setPayMethod(m)}
                      className="text-emerald-500 focus:ring-0"
                    />
                    <span>{m}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setPayTargetPlayer(null)}
                className="px-4 py-2 rounded-xl text-xs font-medium text-slate-400 hover:text-white"
              >
                Скасувати
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={handleConfirmPayment}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-sky-500 hover:from-emerald-400 hover:to-sky-400 text-slate-950 font-bold text-xs tracking-wide shadow-lg disabled:opacity-50"
              >
                {isPending ? "Зарахування..." : "Зарахувати платіж"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Модалка 2: Надання квоти клубу */}
      {!isCoach && quotaTargetPlayer && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-5 text-slate-100 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <span className="text-xl">🎁</span>
                <h4 className="font-bold text-sm text-white">
                  Квота клубу: {quotaTargetPlayer.lastName} {quotaTargetPlayer.firstName}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setQuotaTargetPlayer(null)}
                className="text-slate-400 hover:text-white p-1"
              >
                ✕
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300">Тривалість квоти:</label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { d: 30, label: "1 міс (30 дн)" },
                  { d: 90, label: "3 міс (90 дн)" },
                  { d: 180, label: "6 міс (180 дн)" },
                  { d: 365, label: "1 рік (365 дн)" },
                ].map((item) => (
                  <button
                    key={item.d}
                    type="button"
                    onClick={() => setQuotaDays(item.d)}
                    className={`py-2 px-2.5 rounded-xl text-xs font-medium border text-center transition-all ${
                      quotaDays === item.d
                        ? "bg-sky-500/20 border-sky-500 text-sky-200"
                        : "bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-300">Причина надання:</label>
              <div className="space-y-1.5">
                {PRESET_QUOTA_REASONS.map((r) => (
                  <label
                    key={r}
                    className="flex items-center gap-2.5 p-2 rounded-xl bg-slate-950/60 border border-slate-800/80 cursor-pointer hover:border-slate-700 text-xs text-slate-300 transition-colors"
                  >
                    <input
                      type="radio"
                      name="quota-reason-team"
                      checked={quotaReason === r && !customQuotaReason}
                      onChange={() => {
                        setQuotaReason(r);
                        setCustomQuotaReason("");
                      }}
                      className="text-sky-500 focus:ring-0"
                    />
                    <span>{r}</span>
                  </label>
                ))}
              </div>

              <input
                type="text"
                placeholder="Або вкажіть іншу причину..."
                value={customQuotaReason}
                onChange={(e) => setCustomQuotaReason(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 focus:border-sky-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 outline-none transition-colors"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setQuotaTargetPlayer(null)}
                className="px-4 py-2 rounded-xl text-xs font-medium text-slate-400 hover:text-white"
              >
                Скасувати
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={handleGrantQuota}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-emerald-500 hover:from-sky-400 hover:to-emerald-400 text-slate-950 font-bold text-xs tracking-wide shadow-lg disabled:opacity-50"
              >
                {isPending ? "Збереження..." : "Підтвердити надання"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Модалка 3: Індивідуальне Telegram-нагадування батькам */}
      {reminderTargetPlayer && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-5 text-slate-100 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-xl bg-sky-500/20 text-sky-300 flex items-center justify-center text-base">
                  ✈️
                </span>
                <div>
                  <h4 className="font-bold text-sm text-white">
                    Telegram-нагадування батькам
                  </h4>
                  <div className="text-[11px] text-slate-400">
                    Гравець: {reminderTargetPlayer.lastName} {reminderTargetPlayer.firstName} ({reminderTargetPlayer.teamName})
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setReminderTargetPlayer(null);
                  setReminderResult(null);
                }}
                className="text-slate-400 hover:text-white p-1"
              >
                ✕
              </button>
            </div>

            {/* Статус підписки */}
            <div className="bg-amber-500/10 border border-amber-500/25 rounded-2xl p-3 flex items-start gap-3">
              <span className="text-lg">⚠️</span>
              <div className="text-xs">
                <div className="font-bold text-amber-300">
                  {reminderTargetPlayer.subscription?.status === "unpaid" || !reminderTargetPlayer.subscription?.isActive
                    ? "Підписка очікує оплати (Soft-lock)"
                    : `Діє до ${new Date(reminderTargetPlayer.subscription.currentPeriodEnd).toLocaleDateString("uk-UA")}`}
                </div>
                <div className="text-amber-200/80 text-[11px] mt-0.5">
                  Батьки отримають ввічливе нагадування про важливість цифрового медичного паспорта та пряме посилання на оплату.
                </div>
              </div>
            </div>

            {/* Перемикач режиму симуляції */}
            <div className="bg-slate-950/70 border border-slate-800/80 rounded-2xl p-3 flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                  <span>🧪</span>
                  <span>Режим симуляції (тестування без реального бота)</span>
                </div>
                <div className="text-[10px] text-slate-400">
                  Повідомлення буде сформовано та записано в аудит-журнал клубу без потреби реального телефону батьків.
                </div>
              </div>
              <input
                type="checkbox"
                checked={simulateReminder}
                onChange={(e) => setSimulateReminder(e.target.checked)}
                className="w-4 h-4 rounded text-sky-500 bg-slate-900 border-slate-700 focus:ring-0 cursor-pointer"
              />
            </div>

            {/* Прев'ю повідомлення */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-400 font-semibold">
                <span>Прев'ю повідомлення в Telegram:</span>
                <span className="text-[10px] font-mono text-sky-400">MedAcademy Bot</span>
              </div>
              <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800/90 text-[11px] text-slate-200 font-sans leading-relaxed whitespace-pre-wrap select-text max-h-56 overflow-y-auto">
                {buildPassportReminderTelegramMessage({
                  parentName: `Шановні батьки ${reminderTargetPlayer.lastName} ${reminderTargetPlayer.firstName}`,
                  playerName: `${reminderTargetPlayer.lastName} ${reminderTargetPlayer.firstName}`,
                  clubName: "ФК «Демо Академія»",
                  daysLeft: reminderTargetPlayer.subscription?.currentPeriodEnd
                    ? calculateDaysLeft(reminderTargetPlayer.subscription.currentPeriodEnd)
                    : -1,
                  expiryDateStr: reminderTargetPlayer.subscription?.currentPeriodEnd?.split("T")[0],
                  paymentUrl: monobankJarUrl || "https://send.monobank.ua/jar/jzGthBnmx",
                  planAmountUah: reminderTargetPlayer.subscription?.amountUah || 250,
                }).replace(/<[^>]+>/g, "")}
              </div>
            </div>

            {/* Результат відправки */}
            {reminderResult && !reminderResult.isBulk && (
              <div className="p-3 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200 space-y-1 animate-in fade-in">
                <div className="font-bold flex items-center gap-1.5 text-emerald-300">
                  <span>✅</span>
                  <span>
                    {reminderResult.status === "simulated"
                      ? "Успішно симульовано для тестування!"
                      : "Успішно надіслано в Telegram!"}
                  </span>
                </div>
                <div className="text-[11px] text-slate-300 font-mono">
                  Одержувач: {reminderResult.parentName} ({reminderResult.telegramChatId})
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => {
                  const txt = buildPassportReminderTelegramMessage({
                    parentName: `Шановні батьки ${reminderTargetPlayer.lastName} ${reminderTargetPlayer.firstName}`,
                    playerName: `${reminderTargetPlayer.lastName} ${reminderTargetPlayer.firstName}`,
                    clubName: "ФК «Демо Академія»",
                    daysLeft: reminderTargetPlayer.subscription?.currentPeriodEnd
                      ? calculateDaysLeft(reminderTargetPlayer.subscription.currentPeriodEnd)
                      : -1,
                    expiryDateStr: reminderTargetPlayer.subscription?.currentPeriodEnd?.split("T")[0],
                    paymentUrl: monobankJarUrl || "https://send.monobank.ua/jar/jzGthBnmx",
                    planAmountUah: reminderTargetPlayer.subscription?.amountUah || 250,
                  }).replace(/<[^>]+>/g, "");
                  navigator.clipboard.writeText(txt);
                  setCopiedText(true);
                  setTimeout(() => setCopiedText(false), 2000);
                }}
                className="px-3 py-2 rounded-xl text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 transition-colors flex items-center gap-1.5"
              >
                <span>{copiedText ? "✓" : "📋"}</span>
                <span>{copiedText ? "Скопійовано!" : "Скопіювати"}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setReminderTargetPlayer(null);
                    setReminderResult(null);
                  }}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium text-slate-400 hover:text-white"
                >
                  Закрити
                </button>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={handleSendSingleReminder}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-white font-bold text-xs tracking-wide shadow-lg disabled:opacity-50 flex items-center gap-1.5"
                >
                  <span>{isPending ? "⏳" : simulateReminder ? "🧪" : "🚀"}</span>
                  <span>{isPending ? "Відправка..." : simulateReminder ? "Симулювати нагадування" : "Надіслати в Telegram"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Модалка 4: Масова розсилка нагадувань боржникам */}
      {isBulkReminderOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-5 text-slate-100 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-xl bg-indigo-500/20 text-indigo-300 flex items-center justify-center text-base">
                  📢
                </span>
                <div>
                  <h4 className="font-bold text-sm text-white">
                    Масове нагадування батькам боржників
                  </h4>
                  <div className="text-[11px] text-slate-400">
                    Очікують оплати: {stats.unpaidCount} гравців
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsBulkReminderOpen(false);
                  setReminderResult(null);
                }}
                className="text-slate-400 hover:text-white p-1"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Система автоматично сформує персональні повідомлення батькам усіх гравців, чиї підписки мають статус «Очікує оплати» або термін дії спливає протягом найближчих 7 днів.
            </p>

            {/* Перемикач симуляції */}
            <div className="bg-slate-950/70 border border-slate-800/80 rounded-2xl p-3 flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                  <span>🧪</span>
                  <span>Режим симуляції (тестування без реального бота)</span>
                </div>
                <div className="text-[10px] text-slate-400">
                  Дозволяє миттєво перевірити обробку без витрат та без підключення реальних номерів батьків.
                </div>
              </div>
              <input
                type="checkbox"
                checked={simulateReminder}
                onChange={(e) => setSimulateReminder(e.target.checked)}
                className="w-4 h-4 rounded text-sky-500 bg-slate-900 border-slate-700 focus:ring-0 cursor-pointer"
              />
            </div>

            {/* Результат масової розсилки */}
            {reminderResult?.isBulk && (
              <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2 text-xs">
                <div className="font-bold text-emerald-400 flex items-center gap-1.5">
                  <span>✅</span>
                  <span>Успішно опрацьовано {reminderResult.totalTargeted} адресатів!</span>
                </div>
                <div className="grid grid-cols-3 gap-2 pt-1 text-center font-mono">
                  <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-2">
                    <div className="text-[10px] text-slate-400">Всього</div>
                    <div className="text-sm font-bold text-white">{reminderResult.totalTargeted}</div>
                  </div>
                  <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-2">
                    <div className="text-[10px] text-slate-400">Симульовано</div>
                    <div className="text-sm font-bold text-sky-400">{reminderResult.simulatedCount}</div>
                  </div>
                  <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-2">
                    <div className="text-[10px] text-slate-400">Помилок</div>
                    <div className="text-sm font-bold text-slate-400">{reminderResult.failedCount}</div>
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setIsBulkReminderOpen(false);
                  setReminderResult(null);
                }}
                className="px-4 py-2 rounded-xl text-xs font-medium text-slate-400 hover:text-white"
              >
                Закрити
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={handleSendBulkReminder}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-white font-bold text-xs tracking-wide shadow-lg disabled:opacity-50 flex items-center gap-1.5"
              >
                <span>{isPending ? "⏳" : simulateReminder ? "🧪" : "🚀"}</span>
                <span>{isPending ? "Обробка..." : simulateReminder ? "Запустити тестову симуляцію" : "Запустити Telegram-розсилку"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
