"use client";

import { useEffect, useState } from "react";
import type { ExerciseKeyframe } from "@/types/exercise-library";

type BiomechanicsPlayerProps = {
  keyframes?: ExerciseKeyframe[];
  targetAngle?: string;
  exerciseName?: string;
  autoPlay?: boolean;
  compact?: boolean;
  videoUrl?: string;
};

/**
 * Інтерактивний 2-фазний біомеханічний плеєр ключових кадрів руху (SVG).
 * Портовано з medrehab-app під дизайн-систему med-academy.
 */
export default function BiomechanicsPlayer({
  keyframes,
  targetAngle,
  exerciseName,
  autoPlay = true,
  compact = false,
  videoUrl,
}: BiomechanicsPlayerProps) {
  const frames = keyframes ?? [];
  const [activeIdx, setActiveIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(autoPlay);
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 0.6>(1);

  // Автоцикл між фазами руху
  useEffect(() => {
    if (frames.length < 2 || !isPlaying) return;
    const intervalTime = Math.round(1500 / playbackSpeed);
    const timer = setInterval(() => {
      setActiveIdx((prev) => (prev + 1) % frames.length);
    }, intervalTime);
    return () => clearInterval(timer);
  }, [frames.length, isPlaying, playbackSpeed]);

  if (frames.length === 0) {
    return null;
  }

  const safeIdx = activeIdx < frames.length ? activeIdx : 0;
  const currentFrame = frames[safeIdx] || frames[0];
  const displayAngle = currentFrame?.angle_badge || targetAngle;

  return (
    <div className="rounded-2xl overflow-hidden bg-gradient-to-b from-[#0d1b2a] to-[#08111c] border border-sky-400/25 shadow-xl">
      {/* Top Header Bar */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-white/[0.03] border-b border-white/[0.06]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-xs shrink-0">📐</span>
          <span className="text-[11px] font-extrabold text-sky-400 tracking-wider uppercase truncate">
            {exerciseName ? `Біомеханіка · ${exerciseName}` : "Біомеханічна точність"}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setPlaybackSpeed((s) => (s === 1 ? 0.6 : 1))}
            title="Швидкість відтворення"
            className={`rounded-md px-2 py-0.5 text-[10px] font-bold transition-all border ${
              playbackSpeed < 1
                ? "bg-sky-400/20 border-sky-400 text-sky-300"
                : "bg-white/[0.05] border-white/10 text-slate-400 hover:text-slate-200"
            }`}
          >
            {playbackSpeed < 1 ? "🐢 0.6x" : "⚡ 1.0x"}
          </button>

          <button
            type="button"
            onClick={() => setIsPlaying((p) => !p)}
            className={`rounded-md px-2 py-0.5 text-[10px] font-bold transition-all border ${
              isPlaying
                ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-400"
                : "bg-white/[0.08] border-white/15 text-slate-100 hover:bg-white/[0.12]"
            }`}
          >
            {isPlaying ? "⏸ Пауза" : "▶ Авто-луп"}
          </button>
        </div>
      </div>

      {/* Visual Canvas / SVG Frame Area */}
      <div
        className={`relative w-full aspect-[16/10] bg-[#070f1a] overflow-hidden flex items-center justify-center ${
          compact ? "max-h-[210px]" : "max-h-[270px]"
        }`}
      >
        {frames.map((frame, idx) => (
          <img
            key={`${frame.phase || idx}-${frame.img}`}
            src={frame.img}
            alt={frame.title || `Фаза ${idx + 1}`}
            className={`absolute inset-0 w-full h-full object-contain pointer-events-none transition-all duration-300 ease-in-out ${
              safeIdx === idx ? "opacity-100 scale-100" : "opacity-0 scale-[0.98]"
            }`}
          />
        ))}

        {/* Floating Target Angle Badge */}
        {displayAngle && (
          <div className="absolute top-2.5 right-2.5 bg-slate-900/85 border border-emerald-500/80 rounded-lg px-2.5 py-1 text-emerald-400 text-[11px] font-extrabold shadow-[0_0_12px_rgba(34,197,94,0.3)] backdrop-blur-sm flex items-center gap-1">
            <span>🎯</span>
            <span>Кут: {displayAngle}</span>
          </div>
        )}

        {/* Phase Indicator Pill */}
        <div className="absolute bottom-2 left-2.5 bg-slate-900/75 border border-white/10 rounded-md px-2 py-0.5 text-slate-300 text-[10px] font-bold backdrop-blur-sm">
          Фаза {safeIdx + 1} з {frames.length}
        </div>
      </div>

      {/* Interactive Phase Selector Tabs + Technique Cue */}
      <div className="p-3 bg-black/20 space-y-2.5">
        <div className="flex gap-1.5">
          {frames.map((frame, idx) => {
            const isCurrent = safeIdx === idx;
            return (
              <button
                key={`${frame.phase || idx}-${frame.title}`}
                type="button"
                onClick={() => {
                  setActiveIdx(idx);
                  setIsPlaying(false);
                }}
                className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all text-center ${
                  isCurrent
                    ? "border border-sky-400 bg-gradient-to-br from-sky-400/25 to-sky-500/15 text-sky-50 shadow-[0_0_10px_rgba(56,189,248,0.2)]"
                    : "border border-white/[0.08] bg-white/[0.03] text-slate-400 hover:text-slate-200 hover:bg-white/[0.06]"
                }`}
              >
                {frame.title || `Фаза ${idx + 1}`}
              </button>
            );
          })}
        </div>

        {currentFrame?.cue && (
          <div className="bg-sky-400/[0.08] border-l-[3px] border-sky-400 rounded-r-lg px-2.5 py-2 text-xs text-slate-200 leading-relaxed">
            <span className="text-sky-400 font-bold mr-1">
              💡 {currentFrame.title || `Фаза ${safeIdx + 1}`}:
            </span>
            {currentFrame.cue}
          </div>
        )}

        {videoUrl && (
          <div className="text-right">
            <a
              href={videoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-400 hover:text-rose-300 transition-colors"
            >
              <span>▶</span>
              <span>Повний відео-розбір ›</span>
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
