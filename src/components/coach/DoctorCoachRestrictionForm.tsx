"use client";

import React, { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  COACH_RESTRICTION_TAG_LIST,
  MAX_MINUTES_PRESETS,
  formatShortRestrictionDate,
  type CoachRestrictionStatus,
  type CoachRestrictionTagId,
  type PlayerCoachRestriction,
} from "@/lib/coach-restrictions";
import {
  clearPlayerCoachRestrictionAction,
  upsertPlayerCoachRestrictionAction,
} from "@/actions/coach-restrictions-action";

interface Props {
  playerId: string;
  injuryId?: string | null;
  initialRestriction?: PlayerCoachRestriction | null;
  defaultStatus?: CoachRestrictionStatus;
  onSaved?: (restriction: PlayerCoachRestriction | null) => void;
}

export default function DoctorCoachRestrictionForm({
  playerId,
  injuryId,
  initialRestriction,
  defaultStatus = "yellow",
  onSaved,
}: Props) {
  const router = useRouter();
  const [status, setStatus] = useState<CoachRestrictionStatus>(
    initialRestriction?.status || defaultStatus
  );
  const [selectedTags, setSelectedTags] = useState<CoachRestrictionTagId[]>(
    initialRestriction?.restriction_tags || []
  );
  const [maxMinutes, setMaxMinutes] = useState<number | null>(
    initialRestriction?.max_minutes ?? (defaultStatus === "yellow" ? 45 : null)
  );
  const [durationMode, setDurationMode] = useState<"until_cleared" | "until_date">(
    initialRestriction?.valid_until ? "until_date" : "until_cleared"
  );
  const [validUntil, setValidUntil] = useState<string>(
    initialRestriction?.valid_until || ""
  );
  const [coachNote, setCoachNote] = useState<string>(
    initialRestriction?.coach_note || ""
  );
  const [clinicalReason, setClinicalReason] = useState<string>(
    initialRestriction?.clinical_reason || ""
  );
  const [currentActive, setCurrentActive] = useState<PlayerCoachRestriction | null>(
    initialRestriction || null
  );
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const toggleTag = (tagId: CoachRestrictionTagId) => {
    setSelectedTags((prev) =>
      prev.includes(tagId) ? prev.filter((t) => t !== tagId) : [...prev, tagId]
    );
  };

  const handleSave = () => {
    setFeedback(null);
    if (durationMode === "until_date" && !validUntil) {
      setFeedback({ ok: false, text: "Оберіть дату завершення дії обмеження" });
      return;
    }

    startTransition(async () => {
      const res = await upsertPlayerCoachRestrictionAction({
        playerId,
        injuryId: injuryId || null,
        status,
        restrictionTags: selectedTags,
        maxMinutes,
        coachNote: coachNote.trim() || null,
        clinicalReason: clinicalReason.trim() || null,
        validUntil: durationMode === "until_date" ? validUntil : null,
      });

      if (!res.success || !res.restriction) {
        setFeedback({ ok: false, text: res.error || "Не вдалося зберегти обмеження" });
        return;
      }

      setCurrentActive(res.restriction);
      setFeedback({
        ok: true,
        text: "Обмеження для тренера збережено та оновлено у світлофорі.",
      });
      onSaved?.(res.restriction);
      router.refresh();
    });
  };

  const handleClear = () => {
    setFeedback(null);
    startTransition(async () => {
      const res = await clearPlayerCoachRestrictionAction({
        playerId,
        injuryId: injuryId || null,
      });
      if (!res.success) {
        setFeedback({ ok: false, text: res.error || "Не вдалося зняти обмеження" });
        return;
      }
      setCurrentActive(null);
      setSelectedTags([]);
      setCoachNote("");
      setClinicalReason("");
      setValidUntil("");
      setDurationMode("until_cleared");
      setFeedback({ ok: true, text: "Обмеження знято." });
      onSaved?.(null);
      router.refresh();
    });
  };

  return (
    <div className="p-4 rounded-2xl bg-slate-950/80 border border-amber-500/25 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-base">🛡️</span>
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-amber-300">
              Обмеження та інструкція для тренера
            </div>
            <p className="text-[11px] text-slate-400">
              Відображається тренеру у брифінгу, світлофорі та Telegram-зведенні
            </p>
          </div>
        </div>
        {currentActive && (
          <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-200 border border-amber-500/40">
            Активно · {formatShortRestrictionDate(currentActive.valid_until)}
          </span>
        )}
      </div>

      {/* Статус світлофора */}
      <div className="grid grid-cols-3 gap-2">
        {(
          [
            {
              key: "green",
              label: "🟢 Повне",
              active: "bg-emerald-500/20 border-emerald-400 text-emerald-200",
            },
            {
              key: "yellow",
              label: "🟡 З обмеженнями",
              active: "bg-amber-500/20 border-amber-400 text-amber-200",
            },
            {
              key: "red",
              label: "🔴 Індивідуально",
              active: "bg-rose-500/20 border-rose-400 text-rose-200",
            },
          ] as const
        ).map((opt) => (
          <button
            key={opt.key}
            type="button"
            onClick={() => setStatus(opt.key)}
            className={`py-2 px-2.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
              status === opt.key
                ? opt.active
                : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* Теги обмежень */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-semibold text-slate-300">
          Конкретні обмеження на тренування:
        </div>
        <div className="flex flex-wrap gap-1.5">
          {COACH_RESTRICTION_TAG_LIST.map((tag) => {
            const active = selectedTags.includes(tag.id);
            return (
              <button
                key={tag.id}
                type="button"
                onClick={() => toggleTag(tag.id)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-all cursor-pointer flex items-center gap-1 ${
                  active
                    ? "bg-amber-500/20 border-amber-400 text-amber-100"
                    : "bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200"
                }`}
              >
                <span>{tag.icon}</span>
                <span>{tag.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Ліміт хвилин */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-semibold text-slate-300">
          Ліміт тренувального часу:
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setMaxMinutes(null)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all cursor-pointer ${
              maxMinutes === null
                ? "bg-sky-500/20 border-sky-400 text-sky-200"
                : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
            }`}
          >
            Без ліміту
          </button>
          {MAX_MINUTES_PRESETS.map((min) => (
            <button
              key={min}
              type="button"
              onClick={() => setMaxMinutes(min)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold border transition-all cursor-pointer ${
                maxMinutes === min
                  ? "bg-sky-500/20 border-sky-400 text-sky-200"
                  : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
              }`}
            >
              {min} хв
            </button>
          ))}
        </div>
      </div>

      {/* Строк дії */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-semibold text-slate-300">Строк дії:</div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setDurationMode("until_cleared")}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
              durationMode === "until_cleared"
                ? "bg-sky-500/20 border-sky-400 text-sky-200"
                : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
            }`}
          >
            До зняття лікарем
          </button>
          <button
            type="button"
            onClick={() => setDurationMode("until_date")}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
              durationMode === "until_date"
                ? "bg-sky-500/20 border-sky-400 text-sky-200"
                : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
            }`}
          >
            До конкретної дати
          </button>
          {durationMode === "until_date" && (
            <input
              type="date"
              value={validUntil}
              onChange={(e) => setValidUntil(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
            />
          )}
        </div>
      </div>

      {/* Вказівка тренеру та клінічна причина */}
      <div className="space-y-2">
        <div>
          <label className="block text-[11px] font-semibold text-slate-300 mb-1">
            Вказівка тренеру{" "}
            <span className="text-emerald-400 font-normal">(бачить тренер)</span>
          </label>
          <input
            type="text"
            value={coachNote}
            onChange={(e) => setCoachNote(e.target.value)}
            placeholder="Напр.: можна квадрат у 2 дотики, без підкатів"
            className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-slate-300 mb-1">
            Клінічна причина{" "}
            <span className="text-rose-400 font-normal">(тільки медштаб, приховано від тренера)</span>
          </label>
          <input
            type="text"
            value={clinicalReason}
            onChange={(e) => setClinicalReason(e.target.value)}
            placeholder="Внутрішня нотатка лікаря (не обов'язково)"
            className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Кнопки дій */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          disabled={isPending}
          onClick={handleSave}
          className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black transition-colors disabled:opacity-50 cursor-pointer"
        >
          {isPending ? "Збереження..." : "Зберегти обмеження для тренера"}
        </button>

        {currentActive && (
          <button
            type="button"
            disabled={isPending}
            onClick={handleClear}
            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
          >
            Зняти обмеження
          </button>
        )}
      </div>

      {feedback && (
        <div
          className={`text-xs px-3 py-2 rounded-xl border ${
            feedback.ok
              ? "bg-emerald-950/40 border-emerald-500/40 text-emerald-300"
              : "bg-rose-950/40 border-rose-500/40 text-rose-300"
          }`}
        >
          {feedback.text}
        </div>
      )}
    </div>
  );
}
