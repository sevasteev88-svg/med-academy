"use client";

import React, { useState, useTransition } from "react";
import {
  RSVP_ABSENCE_REASONS,
  formatRsvpDateUk,
  getRsvpAbsenceReasonMeta,
  type RsvpAbsenceReasonId,
  type RsvpStatus,
  type TrainingRsvpRecord,
  type UpcomingTrainingTarget,
} from "@/types/training-rsvp";

interface TrainingRsvpCardProps {
  audience: "parent" | "player";
  playerFirstName?: string;
  targetSession: UpcomingTrainingTarget;
  initialRsvp: TrainingRsvpRecord | null;
  onSubmit: (payload: {
    date: string;
    status: RsvpStatus;
    absenceReason?: RsvpAbsenceReasonId;
    note?: string;
  }) => Promise<{
    success?: boolean;
    rsvp?: TrainingRsvpRecord;
    error?: string;
  }>;
}

export default function TrainingRsvpCard({
  audience,
  playerFirstName,
  targetSession,
  initialRsvp,
  onSubmit,
}: TrainingRsvpCardProps) {
  const [isPending, startTransition] = useTransition();
  const [savedRsvp, setSavedRsvp] = useState<TrainingRsvpRecord | null>(initialRsvp);
  const [isAbsenceOpen, setIsAbsenceOpen] = useState<boolean>(false);
  const [selectedReason, setSelectedReason] = useState<RsvpAbsenceReasonId | "">(
    initialRsvp?.status === "absent" && initialRsvp.absenceReason
      ? initialRsvp.absenceReason
      : ""
  );
  const [note, setNote] = useState<string>(
    initialRsvp?.status === "absent" && initialRsvp.note ? initialRsvp.note : ""
  );
  const [feedback, setFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const isParent = audience === "parent";
  const formattedDate = formatRsvpDateUk(targetSession.date);
  const selectedReasonMeta = getRsvpAbsenceReasonMeta(selectedReason || null);
  const savedReasonMeta = getRsvpAbsenceReasonMeta(savedRsvp?.absenceReason);

  const handleAttendingClick = () => {
    setFeedback(null);
    setIsAbsenceOpen(false);
    startTransition(async () => {
      const res = await onSubmit({
        date: targetSession.date,
        status: "attending",
      });
      if (res.error) {
        setFeedback({ type: "err", text: res.error });
        return;
      }
      if (res.rsvp) {
        setSavedRsvp(res.rsvp);
      } else {
        setSavedRsvp({
          playerId: "",
          teamId: null,
          date: targetSession.date,
          status: "attending",
          absenceReason: null,
          note: null,
          submittedBy: audience,
          updatedAt: new Date().toISOString(),
        });
      }
      setFeedback({
        type: "ok",
        text: isParent
          ? "Повідомлено тренера: дитина буде на тренуванні."
          : "Повідомлено тренера: ти будеш на тренуванні.",
      });
    });
  };

  const handleConfirmAbsence = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!selectedReason) {
      setFeedback({
        type: "err",
        text: "Будь ласка, оберіть причину відсутності зі списку.",
      });
      return;
    }

    startTransition(async () => {
      const res = await onSubmit({
        date: targetSession.date,
        status: "absent",
        absenceReason: selectedReason,
        note: note.trim() || undefined,
      });
      if (res.error) {
        setFeedback({ type: "err", text: res.error });
        return;
      }
      if (res.rsvp) {
        setSavedRsvp(res.rsvp);
      } else {
        setSavedRsvp({
          playerId: "",
          teamId: null,
          date: targetSession.date,
          status: "absent",
          absenceReason: selectedReason,
          note: note.trim() || null,
          submittedBy: audience,
          updatedAt: new Date().toISOString(),
        });
      }
      setIsAbsenceOpen(false);
      setFeedback({
        type: "ok",
        text: "Повідомлено тренера та лікаря клубу.",
      });
    });
  };

  const whoLabel =
    savedRsvp?.submittedBy === "parent" ? "батьки" : "гравець";

  return (
    <section className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 sm:p-5 space-y-3">
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div>
          <h2 className="text-sm font-black text-white flex items-center gap-1.5">
            <span>{targetSession.sessionType === "match" ? "⚽" : "✅"}</span>
            <span>
              {targetSession.isPlanned
                ? `Найближче заняття: ${targetSession.title}`
                : "Присутність на сьогоднішньому тренуванні"}
            </span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            {isParent
              ? `Підтвердіть, чи буде ${playerFirstName || "дитина"} на тренуванні. Відмітку «Буде» бачить тренер; про відсутність повідомляємо тренера та лікаря.`
              : "Повідом заздалегідь, чи будеш на занятті. «Буду» бачить тренер; при відсутності сповістимо тренера та лікаря."}
          </p>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap shrink-0">
          {targetSession.matchdayLabel && (
            <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-[10px] font-bold text-amber-300">
              {targetSession.matchdayLabel}
            </span>
          )}
          <span className="px-2 py-0.5 rounded-lg bg-sky-500/15 border border-sky-500/30 text-[11px] font-mono font-bold text-sky-300">
            📅 {formattedDate}
          </span>
        </div>
      </div>

      {savedRsvp && (
        <div
          className={`px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 flex-wrap ${
            savedRsvp.status === "attending"
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
              : "bg-rose-500/10 border-rose-500/30 text-rose-200"
          }`}
        >
          <div className="flex items-center gap-1.5 font-semibold">
            <span>{savedRsvp.status === "attending" ? "✅" : "🚫"}</span>
            <span>
              {savedRsvp.status === "attending"
                ? isParent
                  ? "Відмічено: буде на тренуванні"
                  : "Відмічено: буду на тренуванні"
                : `Відмічено пропуск: ${
                    savedReasonMeta
                      ? `${savedReasonMeta.icon} ${savedReasonMeta.label}`
                      : "Вказано"
                  }`}
            </span>
          </div>
          <span className="text-[10px] opacity-80">Відмітили: {whoLabel}</span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          disabled={isPending}
          onClick={handleAttendingClick}
          className={`p-3 rounded-xl border text-xs font-bold transition cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-60 ${
            savedRsvp?.status === "attending" && !isAbsenceOpen
              ? "bg-emerald-500/20 border-emerald-500 text-emerald-200"
              : "bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700"
          }`}
        >
          <span>✅</span>
          <span>{isParent ? "Буде на тренуванні" : "Буду на тренуванні"}</span>
        </button>

        <button
          type="button"
          disabled={isPending}
          onClick={() => {
            setFeedback(null);
            setIsAbsenceOpen((prev) => !prev);
          }}
          className={`p-3 rounded-xl border text-xs font-bold transition cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-60 ${
            isAbsenceOpen || savedRsvp?.status === "absent"
              ? "bg-rose-500/20 border-rose-500 text-rose-200"
              : "bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700"
          }`}
        >
          <span>🚫</span>
          <span>{isParent ? "Не буде" : "Не буду"}</span>
        </button>
      </div>

      {isAbsenceOpen && (
        <form
          onSubmit={handleConfirmAbsence}
          className="p-3.5 rounded-xl bg-slate-950/90 border border-rose-500/30 space-y-2.5"
        >
          <div className="space-y-1">
            <label className="block text-[11px] font-bold text-rose-200">
              Оберіть причину відсутності <span className="text-rose-400">*</span>
            </label>
            <select
              value={selectedReason}
              onChange={(e) =>
                setSelectedReason(e.target.value as RsvpAbsenceReasonId | "")
              }
              required
              className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-rose-500"
            >
              <option value="">— Оберіть причину —</option>
              {RSVP_ABSENCE_REASONS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.icon} {r.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={400}
              placeholder={
                selectedReasonMeta?.notePlaceholder ||
                "Короткий коментар (за бажанням)"
              }
              className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
            />
            {selectedReasonMeta?.isMedical && (
              <p className="text-[10px] text-amber-300/90">
                🔒 Детальний опис симптомів побачить лише лікар клубу; тренер бачитиме лише факт медичної причини.
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="submit"
              disabled={isPending || !selectedReason}
              className="flex-1 py-2 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer"
            >
              {isPending ? "Збереження..." : "🚫 Підтвердити відсутність"}
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={() => setIsAbsenceOpen(false)}
              className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition cursor-pointer"
            >
              Скасувати
            </button>
          </div>
        </form>
      )}

      {feedback && (
        <div
          className={`p-2.5 rounded-xl text-xs font-semibold ${
            feedback.type === "ok"
              ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
              : "bg-rose-500/15 text-rose-300 border border-rose-500/30"
          }`}
        >
          {feedback.text}
        </div>
      )}
    </section>
  );
}
