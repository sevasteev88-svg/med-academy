"use client";

import React, { useState, useTransition } from "react";
import { createCheckoutSessionAction } from "@/actions/billing-actions";
import {
  isAnnualPlanCode,
  OFFLINE_CONSULTATION_PRICING,
  PRICING_PLANS,
} from "@/lib/billing";
import type { BillingPlanCode } from "@/types/billing";

interface SubscriptionPaywallProps {
  playerName: string;
  teamName: string;
  playerId: string;
  parentToken?: string;
  subscription?: {
    status?: string;
    amount_uah?: number;
    current_period_end?: string;
    grace_period_ends_at?: string;
  } | null;
  onPaymentSuccess?: () => void;
}

export default function SubscriptionPaywall({
  playerName,
  teamName,
  playerId,
  parentToken,
  subscription,
  onPaymentSuccess,
}: SubscriptionPaywallProps) {
  const [selectedPlan, setSelectedPlan] = useState<BillingPlanCode>("monthly_250_uah");
  const [isProcessing, startTransition] = useTransition();
  const [payerPhone, setPayerPhone] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [openedJar, setOpenedJar] = useState(false);

  const isAnnual = isAnnualPlanCode(selectedPlan);
  const currentAmount = isAnnual
    ? PRICING_PLANS.ANNUAL.amountUah
    : PRICING_PLANS.MONTHLY.amountUah;
  const formattedAmount = isAnnual ? "2 500" : "250";

  const handlePay = () => {
    setErrorMessage(null);
    startTransition(async () => {
      try {
        const res = await createCheckoutSessionAction({
          planCode: selectedPlan,
          playerId,
          parentToken,
          payerPhone: payerPhone || undefined,
        });

        const jarUrl =
          (res as any).monobankUrl ||
          `https://send.monobank.ua/jar/jzGthBnmx?a=${currentAmount}&t=${encodeURIComponent(`Паспорт: ${playerName}`)}`;

        window.open(jarUrl, "_blank", "noopener,noreferrer");
        setOpenedJar(true);
      } catch (err: any) {
        setErrorMessage(err.message || "Помилка відкриття платіжної сторінки Monobank");
      }
    });
  };

  return (
    <div className="w-full max-w-lg mx-auto bg-slate-900/90 border border-amber-500/30 rounded-3xl p-5 sm:p-7 shadow-2xl backdrop-blur-xl text-slate-100 space-y-6">
      {/* Верхній статус-бейдж */}
      <div className="flex items-center justify-between border-b border-slate-800 pb-4">
        <div className="flex items-center gap-2.5">
          <span className="w-3 h-3 rounded-full bg-amber-400 animate-pulse" />
          <span className="text-xs font-bold uppercase tracking-wider text-amber-400">
            {subscription?.status === "trialing"
              ? "Тестовий період завершено"
              : "Очікує оплати підписки"}
          </span>
        </div>
        <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-800 text-slate-300">
          {teamName}
        </span>
      </div>

      {/* Заголовок та персоналізація */}
      <div className="space-y-1.5">
        <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight">
          Паспорт здоров&apos;я: {playerName}
        </h2>
        <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
          Персональний медичний супровід юного футболіста: контроль росту, профілактика травм та
          зв&apos;язок зі спортивним лікарем.
        </p>
      </div>

      {/* Вибір тарифного плану */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
        {/* Щомісячний */}
        <button
          type="button"
          onClick={() => setSelectedPlan("monthly_250_uah")}
          className={`relative text-left p-4 rounded-2xl border transition-all ${
            !isAnnual
              ? "bg-sky-500/15 border-sky-500 shadow-[0_0_15px_rgba(14,165,233,0.2)]"
              : "bg-slate-800/40 border-slate-700/60 hover:border-slate-600"
          }`}
        >
          <div className="text-xs font-semibold text-slate-400 mb-1">Щомісячний план</div>
          <div className="text-xl font-black text-white">
            250 <span className="text-xs font-bold text-slate-400">грн / міс</span>
          </div>
          <div className="text-[11px] text-slate-400 mt-1.5">Помісячна оплата</div>
        </button>

        {/* Річний */}
        <button
          type="button"
          onClick={() => setSelectedPlan("annual_2500_uah")}
          className={`relative text-left p-4 rounded-2xl border transition-all ${
            isAnnual
              ? "bg-emerald-500/15 border-emerald-500 shadow-[0_0_15px_rgba(16,185,129,0.2)]"
              : "bg-slate-800/40 border-slate-700/60 hover:border-slate-600"
          }`}
        >
          <span className="absolute -top-2.5 right-3 bg-emerald-500 text-slate-950 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full shadow-sm">
            2 міс у подарунок
          </span>
          <div className="text-xs font-semibold text-slate-400 mb-1">Річний абонемент</div>
          <div className="text-xl font-black text-emerald-400">
            2 500 <span className="text-xs font-bold text-slate-400">грн / рік</span>
          </div>
          <div className="text-[11px] text-emerald-300/80 mt-1.5">
            10 місяців замість 12 · ~208 грн/міс
          </div>
        </button>
      </div>

      {/* Привілей підписника — клубна ціна на очний прийом */}
      <div className="rounded-2xl bg-gradient-to-br from-emerald-950/70 via-slate-900 to-sky-950/50 border border-emerald-500/35 p-4 space-y-1.5">
        <div className="text-xs font-black uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
          <span>🎟️</span>
          <span>Привілей підписника — Клубна ціна на очний прийом</span>
        </div>
        <div className="flex flex-wrap items-baseline gap-2 text-sm">
          <span className="text-slate-400 line-through font-semibold">
            {OFFLINE_CONSULTATION_PRICING.standardUah} грн
          </span>
          <span className="text-lg font-black text-emerald-400">
            → {OFFLINE_CONSULTATION_PRICING.subscriberUah} грн
          </span>
          <span className="text-xs text-slate-300">
            за очну консультацію та огляд спортивного лікаря.
          </span>
        </div>
        <p className="text-[11px] text-emerald-200/80 leading-relaxed">
          Знижка {OFFLINE_CONSULTATION_PRICING.discountUah} грн на одному візиті повністю окупає місяць підписки.
        </p>
      </div>

      {/* Поле телефону батьків для квитанції */}
      <div className="space-y-1.5 pt-1">
        <label className="text-xs font-medium text-slate-300">
          Номер телефону батьків (для отримання чека):
        </label>
        <input
          type="tel"
          placeholder="+380 (__) ___-__-__"
          value={payerPhone}
          onChange={(e) => setPayerPhone(e.target.value)}
          className="w-full bg-slate-950 border border-slate-700 focus:border-sky-500 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition-colors"
        />
      </div>

      {errorMessage && (
        <div className="p-3 bg-rose-500/15 border border-rose-500/30 rounded-xl text-xs text-rose-300">
          {errorMessage}
        </div>
      )}

      {/* Кнопка швидкої оплати через Monobank */}
      <button
        type="button"
        disabled={isProcessing}
        onClick={handlePay}
        className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-sky-500 to-emerald-500 hover:from-sky-400 hover:to-emerald-400 active:scale-[0.99] text-slate-950 font-black text-sm tracking-wide shadow-lg shadow-sky-500/20 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
      >
        {isProcessing ? (
          <span className="animate-spin text-base">⏳</span>
        ) : (
          <span>💳</span>
        )}
        <span>
          Оплатити {formattedAmount} грн · Monobank / Apple Pay
        </span>
      </button>

      {/* Підказка після переходу до Банки */}
      {openedJar && (
        <div className="p-4 rounded-2xl bg-sky-950/60 border border-sky-500/40 text-xs space-y-2 animate-in fade-in duration-200">
          <div className="flex items-center gap-2 text-sky-300 font-bold">
            <span>✨</span>
            <span>Сторінку Monobank відкрито у новій вкладці!</span>
          </div>
          <p className="text-slate-300 leading-relaxed text-[11px]">
            У призначенні платежу перевірте коментар: <strong className="text-white bg-slate-900 px-1.5 py-0.5 rounded border border-slate-700">Паспорт: {playerName}</strong>
          </p>
          <div className="pt-1 flex items-center justify-between text-[11px] text-slate-400 border-t border-slate-800/80">
            <span>Після оплати доступ відкриється лікарем або автоматично.</span>
            <a
              href="https://t.me/+380935623945"
              target="_blank"
              rel="noopener noreferrer"
              className="text-sky-400 hover:text-sky-300 font-bold flex items-center gap-1"
            >
              <span>📩</span> Надіслати квитанцію
            </a>
          </div>
        </div>
      )}

      {/* Розширений перелік цінності для батьків */}
      <div className="bg-slate-950/70 rounded-2xl p-4 border border-slate-800/90 space-y-3">
        <div className="flex items-center justify-between border-b border-slate-800/80 pb-2.5">
          <span className="text-xs font-black uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
            <span>🛡️</span> Що входить у підписку ({PRICING_PLANS.MONTHLY.amountUah} грн/міс):
          </span>
          <span className="text-[10px] px-2 py-0.5 bg-sky-950/60 border border-sky-800 text-sky-300 rounded-full font-bold">
            6 послуг
          </span>
        </div>

        <div className="space-y-2.5">
          {/* 1. Щомісячні заміри росту та ваги (PHV) */}
          <div className="flex items-start gap-2.5 p-1 rounded-lg hover:bg-slate-900/40 transition-colors">
            <div className="w-6 h-6 rounded-lg bg-indigo-500/20 text-indigo-400 flex items-center justify-center text-xs shrink-0 mt-0.5 font-bold">
              📏
            </div>
            <div className="space-y-0.5">
              <div className="text-xs font-bold text-slate-200">
                Щомісячні заміри росту та ваги в академії (PHV-профіль)
              </div>
              <p className="text-[11px] text-slate-400 leading-tight">
                Лікар щомісяця фіксує темп росту дитини та попереджає про «зону ризику» для колін і п&apos;ят (профілактика хвороби Осгуда-Шлаттера та Севера).
              </p>
            </div>
          </div>

          {/* 2. Онлайн-супровід лікаря */}
          <div className="flex items-start gap-2.5 p-1 rounded-lg hover:bg-slate-900/40 transition-colors">
            <div className="w-6 h-6 rounded-lg bg-sky-500/20 text-sky-400 flex items-center justify-center text-xs shrink-0 mt-0.5 font-bold">
              🩺
            </div>
            <div className="space-y-0.5">
              <div className="text-xs font-bold text-slate-200">
                Онлайн-супровід спортивного лікаря в Telegram
              </div>
              <p className="text-[11px] text-slate-400 leading-tight">
                Швидка оцінка ситуації (чи можна сьогодні на тренування), відповіді щодо відновлення, розтяжки, режиму та контроль після очного огляду.
              </p>
            </div>
          </div>

          {/* 3. Ранковий світлофор готовності */}
          <div className="flex items-start gap-2.5 p-1 rounded-lg hover:bg-slate-900/40 transition-colors">
            <div className="w-6 h-6 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center text-xs shrink-0 mt-0.5 font-bold">
              🟢
            </div>
            <div className="space-y-0.5">
              <div className="text-xs font-bold text-slate-200">Ранковий світлофор готовності</div>
              <p className="text-[11px] text-slate-400 leading-tight">
                Фіксація сну, втоми та дискомфорту, щоб виявити перевантаження за 24–48 годин до травми.
              </p>
            </div>
          </div>

          {/* 4. Покроковий план реабілітації (RTP) */}
          <div className="flex items-start gap-2.5 p-1 rounded-lg hover:bg-slate-900/40 transition-colors">
            <div className="w-6 h-6 rounded-lg bg-rose-500/20 text-rose-400 flex items-center justify-center text-xs shrink-0 mt-0.5 font-bold">
              📋
            </div>
            <div className="space-y-0.5">
              <div className="text-xs font-bold text-slate-200">Покроковий план реабілітації (RTP)</div>
              <p className="text-[11px] text-slate-400 leading-tight">
                Персональні вправи ЛФК та контроль повернення на поле після пошкоджень.
              </p>
            </div>
          </div>

          {/* 5. Цифрова медкартка спортсмена */}
          <div className="flex items-start gap-2.5 p-1 rounded-lg hover:bg-slate-900/40 transition-colors">
            <div className="w-6 h-6 rounded-lg bg-purple-500/20 text-purple-400 flex items-center justify-center text-xs shrink-0 mt-0.5 font-bold">
              🗂️
            </div>
            <div className="space-y-0.5">
              <div className="text-xs font-bold text-slate-200">Цифрова медкартка спортсмена</div>
              <p className="text-[11px] text-slate-400 leading-tight">
                Історія замірів, скарг, допусків та динаміка розвитку завжди під рукою у батьків.
              </p>
            </div>
          </div>

          {/* 6. Клубна знижка на очний прийом */}
          <div className="flex items-start gap-2.5 p-1 rounded-lg hover:bg-slate-900/40 transition-colors">
            <div className="w-6 h-6 rounded-lg bg-amber-500/20 text-amber-400 flex items-center justify-center text-xs shrink-0 mt-0.5 font-bold">
              🎟️
            </div>
            <div className="space-y-0.5">
              <div className="text-xs font-bold text-slate-200">
                Клубна знижка −{OFFLINE_CONSULTATION_PRICING.discountUah} грн на очний прийом
              </div>
              <p className="text-[11px] text-slate-400 leading-tight">
                {OFFLINE_CONSULTATION_PRICING.subscriberUah} грн замість стандартних{" "}
                {OFFLINE_CONSULTATION_PRICING.standardUah} грн за очний огляд спортивного лікаря.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Розділення форматів Онлайн та Офлайн */}
      <div className="bg-slate-950/50 rounded-2xl p-4 border border-slate-800/80 space-y-2 text-[11px]">
        <div className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
          <span>ℹ️</span>
          <span>Як працює формат «Онлайн + Офлайн»:</span>
        </div>
        <p className="text-slate-400 leading-relaxed">
          <strong className="text-sky-300">Онлайн (у підписці):</strong> навігація, первинна оцінка скарг, допуск до тренування, рекомендації щодо відновлення та супровід після огляду.
        </p>
        <p className="text-slate-400 leading-relaxed">
          <strong className="text-emerald-300">
            Офлайн ({OFFLINE_CONSULTATION_PRICING.subscriberUah} грн для підписників замість {OFFLINE_CONSULTATION_PRICING.standardUah} грн):
          </strong>{" "}
          точна діагностика при травмі або болю, що триває понад 3–5 днів, мануальні тести суглобів і зв&apos;язок, складання індивідуального плану лікування.
        </p>
      </div>

      <div className="text-center text-[10px] text-slate-500">
        🔒 Безпечна оплата через Monobank (Apple Pay, Google Pay або картка будь-якого банку України).
      </div>
    </div>
  );
}
