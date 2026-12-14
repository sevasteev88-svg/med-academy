"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

interface PlayerAllergyBadgeProps {
  allergies: string | string[];
}

export default function PlayerAllergyBadge({ allergies }: PlayerAllergyBadgeProps) {
  const text = (Array.isArray(allergies) ? allergies.filter(Boolean).join(", ") : allergies).trim();
  const [expanded, setExpanded] = useState(false);
  const [isTruncated, setIsTruncated] = useState(false);
  const textRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (expanded) return;

    const checkTruncation = () => {
      const el = textRef.current;
      if (!el) return;
      setIsTruncated(el.scrollWidth > el.clientWidth);
    };

    checkTruncation();
    window.addEventListener("resize", checkTruncation);
    return () => window.removeEventListener("resize", checkTruncation);
  }, [text, expanded]);

  if (!text) return null;

  const interactive = isTruncated || expanded;

  return (
    <button
      type="button"
      onClick={() => {
        if (interactive) {
          setExpanded((prev) => !prev);
        }
      }}
      aria-expanded={interactive ? expanded : undefined}
      title={expanded ? "Згорнути" : text}
      className={[
        "px-2 py-0.5 rounded-lg border text-amber-300 text-xs font-semibold inline-flex gap-1 shadow-sm text-left transition-colors",
        expanded
          ? "items-start bg-amber-500/20 border-amber-400/50 hover:bg-amber-500/25 cursor-pointer max-w-full"
          : [
              "items-center bg-amber-500/15 border-amber-500/30",
              isTruncated ? "hover:bg-amber-500/25 cursor-pointer" : "cursor-default",
            ].join(" "),
      ].join(" ")}
    >
      <span className="shrink-0 leading-4">⚠️</span>
      <span
        ref={textRef}
        className={expanded ? "whitespace-normal break-words leading-4" : "max-w-[160px] truncate leading-4"}
      >
        Алергія: {text}
      </span>
      {interactive && (
        <ChevronDown
          className={[
            "w-3.5 h-3.5 shrink-0 opacity-80 transition-transform mt-[1px]",
            expanded ? "rotate-180" : "",
          ].join(" ")}
        />
      )}
    </button>
  );
}
