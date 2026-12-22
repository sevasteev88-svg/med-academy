"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { buildReportPresets } from "@/lib/period-report";

interface ReportPeriodControlsProps {
  from: string;
  to: string;
  today: string;
  teams: { id: string; name: string }[];
  selectedTeamId: string;
}

export default function ReportPeriodControls({
  from,
  to,
  today,
  teams,
  selectedTeamId,
}: ReportPeriodControlsProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [fromInput, setFromInput] = useState(from);
  const [toInput, setToInput] = useState(to);

  useEffect(() => {
    setFromInput(from);
    setToInput(to);
  }, [from, to]);

  const presets = buildReportPresets(today);

  function pushParams(nextFrom: string, nextTo: string, nextTeamId: string) {
    const params = new URLSearchParams();
    if (nextFrom) params.set("from", nextFrom);
    if (nextTo) params.set("to", nextTo);
    if (nextTeamId && nextTeamId !== "all") params.set("teamId", nextTeamId);
    const qs = params.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  function handleApply(e: React.FormEvent) {
    e.preventDefault();
    if (!fromInput || !toInput) return;
    pushParams(fromInput, toInput, selectedTeamId);
  }

  return (
    <div className="print:hidden rounded-2xl bg-slate-900/70 border border-sky-500/20 p-4 space-y-3 shadow-lg">
      {/* Швидкі пресети */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-semibold text-slate-400 mr-1 uppercase tracking-wider">
          Період:
        </span>
        {presets.map((preset) => {
          const active = from === preset.from && to === preset.to;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => pushParams(preset.from, preset.to, selectedTeamId)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${
                active
                  ? "bg-sky-500/20 text-sky-300 border-sky-400/50 shadow-sm shadow-sky-500/20"
                  : "bg-slate-950/70 text-slate-400 border-slate-800 hover:text-white hover:border-slate-700"
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      {/* Довільний інтервал дат + фільтр команди */}
      <form
        onSubmit={handleApply}
        className="flex flex-wrap items-end gap-3 pt-2 border-t border-slate-800/80"
      >
        <div className="flex flex-col gap-1">
          <label
            htmlFor="report-from"
            className="text-[10px] font-bold uppercase tracking-wider text-slate-500"
          >
            Від
          </label>
          <input
            id="report-from"
            type="date"
            value={fromInput}
            max={today}
            onChange={(e) => setFromInput(e.target.value)}
            className="bg-slate-950 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-slate-100 font-mono focus:outline-none focus:border-sky-400"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label
            htmlFor="report-to"
            className="text-[10px] font-bold uppercase tracking-wider text-slate-500"
          >
            До
          </label>
          <input
            id="report-to"
            type="date"
            value={toInput}
            max={today}
            onChange={(e) => setToInput(e.target.value)}
            className="bg-slate-950 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-slate-100 font-mono focus:outline-none focus:border-sky-400"
          />
        </div>

        <button
          type="submit"
          className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold transition-all shadow-sm cursor-pointer active:scale-95"
        >
          Застосувати
        </button>

        {teams.length > 1 && (
          <div className="flex flex-col gap-1 sm:ml-auto min-w-[180px]">
            <label
              htmlFor="report-team"
              className="text-[10px] font-bold uppercase tracking-wider text-slate-500"
            >
              Команда
            </label>
            <select
              id="report-team"
              value={selectedTeamId}
              onChange={(e) => pushParams(from, to, e.target.value)}
              className="bg-slate-950 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-sky-400 cursor-pointer"
            >
              <option value="all">Всі команди</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </form>
    </div>
  );
}
