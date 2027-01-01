"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import type {
  PlayerReadinessResult,
  ManualReadinessColor,
  ReadinessOverride,
  ReadinessTrendPoint,
  ReadinessMedicalCase,
  ReadinessColor,
} from "@/lib/readiness";
import {
  findCoveringMedicalCase,
  hasPainLocationMismatch,
} from "@/lib/readiness";
import {
  overridePlayerReadinessAction,
  clearPlayerReadinessOverrideAction,
  getPlayerReadinessDayAction,
  getPlayerWellnessCalendarMonthAction,
} from "@/actions/readiness-actions";
import { WEARABLES_DISCLAIMER_TEXT } from "@/lib/wearables-constants";
import { formatPainLocation, formatLocation, formatSide } from "@/lib/dictionaries";
import type { InjuryLocation, InjurySide, InjuryType } from "@/types/database";
import {
  getPlayerTelegramBindingAction,
  sendDoctorRecommendationAction,
  getPlayerDoctorRecommendationAction,
} from "@/actions/telegram-actions";
import {
  DEFAULT_DOCTOR_PHONE,
  DEFAULT_DOCTOR_TG_URL,
} from "@/types/telegram";
import DoctorCoachRestrictionForm from "@/components/coach/DoctorCoachRestrictionForm";

export const PAIN_SYMPTOM_MAP_UA: Record<string, string> = {
  sharp_movement: "⚡ Різкий при русі",
  shooting: "🎯 Прострілює / коле",
  aching: "🌊 Ниючий / тягне",
  stiffness: "🧱 Скутість / спазм",
  pulsing: "💥 Пульсуючий",
  impact_contusion: "🤕 Наслідок удару / стику",
  pain_at_rest: "🛏️ Біль у спокої",
};

export const ILLNESS_SYMPTOM_MAP_UA: Record<string, string> = {
  sore_throat: "🗣️ Біль у горлі",
  runny_nose: "🤧 Нежить / закладеність",
  cough: "😮‍💨 Кашель",
  fever_chills: "🌡️ Озноб / жар",
  body_aches: "🦴 Ломота в тілі",
  headache: "🤕 Головний біль",
  nausea_gi: "🤢 Нудота / розлад",
  weakness: "🥱 Слабкість",
};

export const DOCTOR_TEMPLATES = [
  {
    icon: "🏠",
    title: "Залишайся вдома",
    text: "Залишайся вдома, призначено постільний режим та рясне тепле пиття. Тренування в загальній групі скасовано. О 14:00 вийдемо на зв'язок для контролю стану.",
  },
  {
    icon: "🩺",
    title: "Чекаю на базі",
    text: "Приїжджай на базу на 45 хвилин раніше початку тренування. Чекаю в медичному кабінеті на індивідуальний огляд та тестування перед виходом на поле.",
  },
  {
    icon: "🏋️",
    title: "Індивідуальний зал",
    text: "Сьогодні працюєш за індивідуальною відновлювальною програмою в тренажерному залі / з реабілітологом без осьового навантаження на травмовану зону.",
  },
  {
    icon: "💊",
    title: "Знеболювальне / схема",
    text: "Прийми призначений протизапальний препарат за схемою після їжі. Нанеси охолоджувальний гель на уражену ділянку. Повторний звіт про стан о 12:00.",
  },
];

function buildInjuryUrl(
  playerId: string,
  date: string,
  details: NonNullable<PlayerReadinessResult["doctorDetails"]>
): string {
  let location: InjuryLocation = "other";
  let side: InjurySide = "left";
  let suggestedType: InjuryType = "muscular";

  const rawLoc = details.painLocations?.[0]?.toLowerCase() || "";
  if (rawLoc.includes("knee")) {
    location = "knee";
    suggestedType = "ligament";
    if (rawLoc.includes("left")) side = "left";
    if (rawLoc.includes("right")) side = "right";
  } else if (rawLoc.includes("ankle") || rawLoc.includes("achilles") || rawLoc.includes("foot_ankle")) {
    location = "ankle";
    suggestedType = rawLoc.includes("achilles") ? "tendon" : "ligament";
  } else if (rawLoc.includes("foot")) {
    location = "foot";
    suggestedType = "bone";
  } else if (rawLoc.includes("thigh") || rawLoc.includes("hamstring") || rawLoc.includes("quadriceps")) {
    location = "thigh";
    suggestedType = "muscular";
  } else if (rawLoc.includes("calf") || rawLoc.includes("shin")) {
    location = "calf";
    suggestedType = "muscular";
  } else if (rawLoc.includes("groin") || rawLoc.includes("adductor")) {
    location = "groin";
    suggestedType = "muscular";
  } else if (rawLoc.includes("spine") || rawLoc.includes("back") || rawLoc.includes("lumbar")) {
    location = "spine";
    suggestedType = "muscular";
  } else if (rawLoc.includes("shoulder")) {
    location = "shoulder";
    suggestedType = "muscular";
  } else if (rawLoc.includes("head")) {
    location = "head";
    suggestedType = "concussion";
  }

  const symptomsDesc = details.painSymptoms && details.painSymptoms.length > 0
    ? `Симптоми: ${details.painSymptoms.map((s: string) => PAIN_SYMPTOM_MAP_UA[s] || s).join(", ")}. `
    : "";
  const commentDesc = details.painComment ? `Коментар: ${details.painComment}. ` : "";
  const desc = `Зафіксовано з ранкового звіту Hooper (${date}). ${symptomsDesc}${commentDesc}`.trim();

  return `/injuries/new?playerId=${playerId}&location=${location}&side=${side}&type=${suggestedType}&vas=${details.painVas ?? 5}&date=${date}&onset=acute&desc=${encodeURIComponent(desc)}`;
}

function buildIllnessUrl(
  playerId: string,
  date: string,
  details: NonNullable<PlayerReadinessResult["doctorDetails"]>
): string {
  const tempStr = details.temperature ? `${details.temperature}°C` : "підвищена";
  const symptomsDesc = details.illnessSymptoms && details.illnessSymptoms.length > 0
    ? `Симптоми: ${details.illnessSymptoms.map((s: string) => ILLNESS_SYMPTOM_MAP_UA[s] || s).join(", ")}. `
    : "";
  const commentDesc = details.illnessComment ? `Коментар: ${details.illnessComment}. ` : "";
  const desc = `Захворювання / ГРВІ за ранковим звітом (${date}). Температура: ${tempStr}. ${symptomsDesc}${commentDesc}Призначено домашній / лікарняний режим.`.trim();

  return `/injuries/new?playerId=${playerId}&type=other&location=other&side=bilateral&vas=0&date=${date}&onset=gradual&mechanism=non_contact&osiics=INFC&isIllness=true&desc=${encodeURIComponent(desc)}`;
}

const UA_MONTH_NAMES = [
  "Січень",
  "Лютий",
  "Березень",
  "Квітень",
  "Травень",
  "Червень",
  "Липень",
  "Серпень",
  "Вересень",
  "Жовтень",
  "Листопад",
  "Грудень",
];

const UA_WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Нд"];

function formatShortDayMonth(dateStr?: string | null): string {
  if (!dateStr) return "";
  const parts = dateStr.split("-");
  return parts.length === 3 ? `${parts[2]}.${parts[1]}` : dateStr;
}

function formatFullUaDate(dateStr?: string | null): string {
  if (!dateStr) return "";
  const parts = dateStr.split("-");
  return parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : dateStr;
}

function appendReturnTo(url: string, returnTo?: string): string {
  if (!returnTo) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}returnTo=${encodeURIComponent(returnTo)}`;
}

export interface DoctorPlayerReadinessModalProps {
  player: PlayerReadinessResult;
  onClose: () => void;
  onAcknowledge?: (
    playerId: string,
    date: string
  ) => Promise<{
    success: boolean;
    reviewedByRole?: "coach" | "doctor" | "admin";
    reviewedAt?: string;
    error?: string;
  } | void> | void;
  onOverrideSaved?: (playerId: string, override: ReadinessOverride | null) => void;
  isPendingAck?: boolean;
  initialDate?: string;
  todayDate?: string;
  userRole?: "coach" | "doctor" | "admin";
  returnTo?: string;
}

export function DoctorPlayerReadinessModal({
  player,
  onClose,
  onAcknowledge,
  onOverrideSaved,
  isPendingAck,
  initialDate,
  todayDate,
  userRole,
  returnTo,
}: DoctorPlayerReadinessModalProps) {
  const isDoctorOrAdmin = userRole !== "coach";
  const [activeDate, setActiveDate] = useState<string>(initialDate || player.date);

  const effectiveTodayDate = todayDate || player.date;
  const isActualToday = activeDate >= effectiveTodayDate;

  // Знаходимо точку тренду для вибраного дня
  const activePoint = player.trendLast7Days?.find((pt) => pt.date === activeDate);
  const isSelectedToday = activeDate === player.date;
  const isIn7DayStrip = Boolean(activePoint);

  // Архівні дні (>7 днів) та спливаючий календар
  const [historicalDayCache, setHistoricalDayCache] = useState<
    Record<
      string,
      {
        point: ReadinessTrendPoint;
        medicalCases: ReadinessMedicalCase[];
        wearables: NonNullable<PlayerReadinessResult["doctorDetails"]>["wearables"] | null;
      }
    >
  >({});
  const [archiveErrors, setArchiveErrors] = useState<Record<string, string>>({});

  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const initParts = (initialDate || player.date).split("-").map(Number);
  const [calendarYear, setCalendarYear] = useState<number>(initParts[0] || 2026);
  const [calendarMonth, setCalendarMonth] = useState<number>(initParts[1] || 1);
  const [monthCache, setMonthCache] = useState<
    Record<
      string,
      Record<
        string,
        {
          status: ReadinessColor;
          hasPain: boolean;
          hasIllness: boolean;
          hasInjuryCase: boolean;
          hasIllnessCase: boolean;
        }
      >
    >
  >({});
  const [loadingMonthKey, setLoadingMonthKey] = useState<string | null>(null);

  const loadMonthData = React.useCallback(
    (year: number, month: number) => {
      const monthKey = `${year}-${String(month).padStart(2, "0")}`;
      if (monthCache[monthKey] || loadingMonthKey === monthKey) return;
      setLoadingMonthKey(monthKey);
      getPlayerWellnessCalendarMonthAction({
        playerId: player.playerId,
        year,
        month,
      })
        .then((res) => {
          if (res.success && res.days) {
            setMonthCache((prev) => ({
              ...prev,
              [monthKey]: res.days!,
            }));
          }
        })
        .finally(() => {
          setLoadingMonthKey((cur) => (cur === monthKey ? null : cur));
        });
    },
    [monthCache, loadingMonthKey, player.playerId]
  );

  useEffect(() => {
    if (isIn7DayStrip || historicalDayCache[activeDate] || archiveErrors[activeDate]) {
      return;
    }
    let isMounted = true;
    getPlayerReadinessDayAction({ playerId: player.playerId, date: activeDate })
      .then((res) => {
        if (!isMounted) return;
        if (res.success && res.point) {
          setHistoricalDayCache((prev) => ({
            ...prev,
            [activeDate]: {
              point: res.point!,
              medicalCases: res.medicalCases ?? [],
              wearables: res.wearables ?? null,
            },
          }));
        } else {
          setArchiveErrors((prev) => ({
            ...prev,
            [activeDate]: res.error || "Не вдалося завантажити дані за обрану дату",
          }));
        }
      })
      .catch((err: unknown) => {
        if (isMounted) {
          const msg = err instanceof Error ? err.message : "Помилка мережі";
          setArchiveErrors((prev) => ({
            ...prev,
            [activeDate]: msg,
          }));
        }
      });

    return () => {
      isMounted = false;
    };
  }, [activeDate, isIn7DayStrip, historicalDayCache, archiveErrors, player.playerId]);

  const archivedEntry = !isIn7DayStrip ? historicalDayCache[activeDate] : undefined;
  const archiveError = !isIn7DayStrip ? archiveErrors[activeDate] || null : null;
  const loadingArchiveDate =
    !isIn7DayStrip && !archivedEntry && !archiveError ? activeDate : null;

  // Деталі анкети для вибраного дня (сьогодні / 7-денна стрічка / архівний день з календаря)
  const details = isSelectedToday
    ? player.doctorDetails
    : isIn7DayStrip
    ? activePoint?.details || null
    : archivedEntry?.point.details || null;

  const isAck = isSelectedToday
    ? player.isAcknowledged
    : isIn7DayStrip
    ? Boolean(activePoint?.isAcknowledged)
    : Boolean(archivedEntry?.point.isAcknowledged);

  const ackRole = isSelectedToday
    ? player.reviewedByRole
    : isIn7DayStrip
    ? activePoint?.reviewedByRole
    : archivedEntry?.point.reviewedByRole;

  const activeMedicalCases =
    !isIn7DayStrip && archivedEntry
      ? archivedEntry.medicalCases
      : (player.medicalCases ?? []);

  const wearables = isSelectedToday
    ? player.doctorDetails?.wearables
    : !isIn7DayStrip
    ? (archivedEntry?.wearables ?? null)
    : null;

  const coveringInjury = findCoveringMedicalCase(
    activeMedicalCases,
    "injury",
    activeDate,
    isActualToday
  );
  const coveringIllness = findCoveringMedicalCase(
    activeMedicalCases,
    "illness",
    activeDate,
    isActualToday
  );
  const locationMismatch = Boolean(
    details?.pain &&
      coveringInjury &&
      coveringInjury.status !== "closed" &&
      hasPainLocationMismatch(details.painLocations, coveringInjury)
  );

  // Telegram та відповідь лікаря
  const [telegramStatus, setTelegramStatus] = useState<{
    loading: boolean;
    isBound: boolean;
    username?: string | null;
    playerBound: boolean;
    playerUsername?: string | null;
    parentBound: boolean;
    parentCount: number;
    parentContacts: Array<{
      username?: string | null;
      name?: string | null;
      boundAt?: string | null;
    }>;
  }>({
    loading: true,
    isBound: false,
    playerBound: false,
    parentBound: false,
    parentCount: 0,
    parentContacts: [],
  });

  const [recommendationText, setRecommendationText] = useState("");
  const [isSendingRec, setIsSendingRec] = useState(false);
  const [recFeedback, setRecFeedback] = useState<{ success?: boolean; msg?: string } | null>(null);
  const [savedRecommendation, setSavedRecommendation] = useState<any>(
    details?.doctorRecommendation || null
  );
  const [isRefreshingReplies, setIsRefreshingReplies] = useState(false);
  const [isSubmittingAck, setIsSubmittingAck] = useState(false);
  const [ackModalFeedback, setAckModalFeedback] = useState<{
    date: string;
    text: string;
    isError?: boolean;
  } | null>(null);

  useEffect(() => {
    setAckModalFeedback((prev) => (prev && prev.date === activeDate ? prev : null));
  }, [activeDate]);

  const handleModalAcknowledge = async () => {
    if (!onAcknowledge || isSubmittingAck || isPendingAck) return;
    setIsSubmittingAck(true);
    setAckModalFeedback(null);
    try {
      const res = await onAcknowledge(player.playerId, activeDate);
      if (res && res.success === false) {
        setAckModalFeedback({
          date: activeDate,
          text: res.error || "Помилка при збереженні відмітки перегляду",
          isError: true,
        });
        return;
      }
      if (!isIn7DayStrip && historicalDayCache[activeDate]) {
        const resolvedRole = res?.reviewedByRole || (userRole as "coach" | "doctor" | "admin") || "doctor";
        const resolvedAt = res?.reviewedAt || new Date().toISOString();
        setHistoricalDayCache((prev) => ({
          ...prev,
          [activeDate]: {
            ...prev[activeDate],
            point: {
              ...prev[activeDate].point,
              isAcknowledged: true,
              reviewedByRole: resolvedRole,
              reviewedAt: resolvedAt,
            },
          },
        }));
      }
      setAckModalFeedback({
        date: activeDate,
        text: `✓ Анкету за ${formatFullUaDate(activeDate)} взято до уваги`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Помилка мережі";
      setAckModalFeedback({
        date: activeDate,
        text: msg,
        isError: true,
      });
    } finally {
      setIsSubmittingAck(false);
    }
  };

  // Ручна корекція світлофора лікарем
  const [overrideColor, setOverrideColor] = useState<ManualReadinessColor>(
    player.manualOverride?.status ||
      (player.status === "green" || player.status === "yellow" || player.status === "red"
        ? player.status
        : "yellow")
  );
  const [overrideReason, setOverrideReason] = useState<string>(
    player.manualOverride?.reason || ""
  );
  const [isSavingOverride, setIsSavingOverride] = useState(false);
  const [overrideFeedback, setOverrideFeedback] = useState<{
    success?: boolean;
    msg?: string;
  } | null>(null);

  const handleSaveOverride = async () => {
    if (overrideReason.trim().length < 5) {
      setOverrideFeedback({
        success: false,
        msg: "Вкажіть причину корекції (щонайменше 5 символів)",
      });
      return;
    }
    setIsSavingOverride(true);
    setOverrideFeedback(null);
    try {
      const res = await overridePlayerReadinessAction({
        playerId: player.playerId,
        date: activeDate,
        status: overrideColor,
        reason: overrideReason.trim(),
      });
      if (res.success && res.override) {
        setOverrideFeedback({
          success: true,
          msg: "Статус світлофора скориговано та записано в журнал аудиту.",
        });
        onOverrideSaved?.(player.playerId, res.override);
      } else {
        setOverrideFeedback({
          success: false,
          msg: res.error || "Помилка збереження корекції",
        });
      }
    } catch (e: any) {
      setOverrideFeedback({ success: false, msg: e?.message || "Помилка мережі" });
    } finally {
      setIsSavingOverride(false);
    }
  };

  const handleClearOverride = async () => {
    setIsSavingOverride(true);
    setOverrideFeedback(null);
    try {
      const res = await clearPlayerReadinessOverrideAction({
        playerId: player.playerId,
        date: activeDate,
      });
      if (res.success) {
        setOverrideReason("");
        setOverrideFeedback({
          success: true,
          msg: "Корекцію скасовано — відновлено автоматичний розрахунок за анкетою.",
        });
        onOverrideSaved?.(player.playerId, null);
      } else {
        setOverrideFeedback({
          success: false,
          msg: res.error || "Помилка скасування корекції",
        });
      }
    } catch (e: any) {
      setOverrideFeedback({ success: false, msg: e?.message || "Помилка мережі" });
    } finally {
      setIsSavingOverride(false);
    }
  };

  const fetchLatestRecommendation = React.useCallback(async () => {
    if (!player.playerId || !activeDate) return;
    try {
      const res = await getPlayerDoctorRecommendationAction({
        playerId: player.playerId,
        date: activeDate,
      });
      if (res.success && res.recommendation) {
        setSavedRecommendation(res.recommendation);
      }
    } catch {}
  }, [player.playerId, activeDate]);

  useEffect(() => {
    fetchLatestRecommendation();
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchLatestRecommendation();
    }, 6000);

    const handleVisibilityChange = () => {
      if (typeof document !== "undefined" && !document.hidden) {
        fetchLatestRecommendation();
      }
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    return () => {
      clearInterval(timer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    };
  }, [fetchLatestRecommendation]);

  const handleManualRefresh = async () => {
    setIsRefreshingReplies(true);
    await fetchLatestRecommendation();
    setTimeout(() => setIsRefreshingReplies(false), 500);
  };

  useEffect(() => {
    let isMounted = true;
    if (player.playerId) {
      getPlayerTelegramBindingAction(player.playerId).then((res) => {
        if (isMounted) {
          setTelegramStatus({
            loading: false,
            isBound: Boolean(res.isBound),
            username: res.username || null,
            playerBound: Boolean(res.playerBound),
            playerUsername: res.playerUsername || res.username || null,
            parentBound: Boolean(res.parentBound),
            parentCount: res.parentCount || 0,
            parentContacts: Array.isArray(res.parentContacts) ? res.parentContacts : [],
          });
        }
      });
    }
    return () => {
      isMounted = false;
    };
  }, [player.playerId]);

  useEffect(() => {
    setSavedRecommendation(details?.doctorRecommendation || null);
    setRecommendationText(details?.doctorRecommendation?.text || "");
    setRecFeedback(null);
  }, [activeDate, details]);

  const handleSendRecommendation = async () => {
    if (!recommendationText.trim()) return;
    setIsSendingRec(true);
    setRecFeedback(null);
    try {
      const res = await sendDoctorRecommendationAction({
        playerId: player.playerId,
        date: activeDate,
        recommendation: recommendationText.trim(),
      });
      if (res.success) {
        const nowIso = new Date().toISOString();
        const prevHistory = Array.isArray(savedRecommendation?.sentHistory)
          ? [...savedRecommendation.sentHistory]
          : savedRecommendation?.text
          ? [
              {
                text: savedRecommendation.text,
                sentAt: savedRecommendation.sentAt || nowIso,
                sentToTelegram: Boolean(savedRecommendation.sentToTelegram),
                sentToPlayer: Boolean(savedRecommendation.sentToPlayer),
                sentToParent: Boolean(savedRecommendation.sentToParent),
                doctor: "Медичний штаб",
              },
            ]
          : [];

        const updatedHistory = [
          ...prevHistory,
          {
            text: recommendationText.trim(),
            sentAt: nowIso,
            sentToTelegram: res.sentToTelegram,
            sentToPlayer: Boolean(res.sentToPlayer),
            sentToParent: Boolean(res.sentToParent),
            doctor: "Медичний штаб",
          },
        ];

        setSavedRecommendation({
          text: recommendationText.trim(),
          sentAt: nowIso,
          sentToTelegram: res.sentToTelegram,
          sentToPlayer: Boolean(res.sentToPlayer),
          sentToParent: Boolean(res.sentToParent),
          doctorPhone: DEFAULT_DOCTOR_PHONE,
          playerReply: savedRecommendation?.playerReply || null,
          replies: savedRecommendation?.replies || [],
          sentHistory: updatedHistory,
        });
        setRecommendationText(""); // Очищуємо поле для нового повідомлення!
        const feedbackMsg =
          res.sentToPlayer && res.sentToParent
            ? "Вказівку збережено та надіслано в Telegram гравцю та батькам! ✈️"
            : res.sentToParent
            ? "Вказівку збережено та надіслано в Telegram батькам! ✈️"
            : res.sentToPlayer
            ? "Вказівку збережено та надіслано в Telegram гравцю! ✈️"
            : res.sentToTelegram
            ? "Вказівку збережено та надіслано в Telegram! ✈️"
            : res.isBound
            ? "Вказівку збережено в картку, але не вдалося доставити в Telegram."
            : "Вказівку збережено в картку (Telegram ще не підключено ні гравцем, ні батьками).";
        setRecFeedback({
          success: true,
          msg: feedbackMsg,
        });
        if (onAcknowledge) {
          onAcknowledge(player.playerId, activeDate);
        }
        if (!isIn7DayStrip && historicalDayCache[activeDate]) {
          setHistoricalDayCache((prev) => ({
            ...prev,
            [activeDate]: {
              ...prev[activeDate],
              point: {
                ...prev[activeDate].point,
                isAcknowledged: true,
                reviewedByRole: (userRole as any) || "doctor",
              },
            },
          }));
        }
      } else {
        setRecFeedback({ success: false, msg: res.error || "Помилка відправки" });
      }
    } catch (e: any) {
      setRecFeedback({ success: false, msg: e.message || "Помилка мережі" });
    } finally {
      setIsSendingRec(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
      <div className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl bg-slate-900 border border-slate-700 shadow-2xl p-5 sm:p-6 space-y-5 text-slate-100">
        {/* HEADER */}
        <div className="flex items-start justify-between border-b border-slate-800 pb-4 gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xl font-bold text-white tracking-tight">
                {player.playerName || "Гравець"}
              </span>
              {player.position && (
                <span className="text-xs px-2 py-0.5 rounded-lg bg-slate-800 text-slate-300 border border-slate-700 font-medium">
                  {player.position}
                </span>
              )}
              <span className="text-xs text-slate-400 font-mono">
                {player.date}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              {isDoctorOrAdmin
                ? "Детальний медичний звіт: анкета Hooper-Mackinnon + біометрія з носимих пристроїв"
                : "Звіт готовності гравця: анкета Hooper-Mackinnon + оцінка відновлення"}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-300 transition-colors"
          >
            ✕
          </button>
        </div>

        {/* 7-ДЕННИЙ МІНІ-КАЛЕНДАР ТА СПЛИВАЮЧИЙ КАЛЕНДАР ІСТОРІЇ (>7 ДНІВ) */}
        <div className="p-3 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
              <span>🗓️</span>
              <span>Історія анкети за 7 днів</span>
            </span>
            <div className="flex items-center gap-2">
              <span className="hidden sm:inline text-[10px] text-slate-500 font-medium">
                Оберіть день або відкрийте календар
              </span>
              <button
                type="button"
                onClick={() => {
                  const nextOpen = !isCalendarOpen;
                  setIsCalendarOpen(nextOpen);
                  if (nextOpen) {
                    loadMonthData(calendarYear, calendarMonth);
                  }
                }}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                  isCalendarOpen || !isIn7DayStrip
                    ? "bg-sky-500/20 border-sky-400/60 text-sky-200"
                    : "bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-600 hover:text-white"
                }`}
              >
                <span>📅</span>
                <span>{isCalendarOpen ? "Згорнути календар" : "Календар (інша дата)"}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {player.trendLast7Days.map((pt) => {
              const isSelected = pt.date === activeDate;
              const isTodayDay = pt.date === player.date;
              const dotBg =
                pt.status === "green"
                  ? "bg-emerald-400"
                  : pt.status === "yellow"
                  ? "bg-amber-400"
                  : pt.status === "red"
                  ? "bg-rose-500"
                  : "bg-slate-600";

              const parts = pt.date.split("-");
              const shortDate = parts.length === 3 ? `${parts[2]}.${parts[1]}` : pt.date;

              return (
                <button
                  key={pt.date}
                  type="button"
                  onClick={() => {
                    setActiveDate(pt.date);
                    setIsCalendarOpen(false);
                  }}
                  className={`flex flex-col items-center p-2 rounded-xl border text-center transition-all cursor-pointer ${
                    isSelected
                      ? "bg-sky-500/20 border-sky-400 text-white shadow-[0_0_12px_rgba(56,189,248,0.3)] ring-1 ring-sky-400"
                      : "bg-slate-900/60 border-slate-800 text-slate-300 hover:border-slate-700 hover:bg-slate-800/60"
                  }`}
                >
                  <span className="text-[11px] font-mono font-bold leading-tight">
                    {shortDate}
                  </span>
                  <span className="text-[9px] text-slate-400 leading-tight mt-0.5 truncate max-w-full">
                    {isTodayDay ? "Сьогодні" : pt.label}
                  </span>
                  <span className="flex items-center gap-1 mt-1.5">
                    <span className={`w-2 h-2 rounded-full ${dotBg}`} />
                    {pt.isAcknowledged && (
                      <span
                        title={`Взято до уваги (${pt.reviewedByRole === "doctor" ? "лікар" : pt.reviewedByRole === "coach" ? "тренер" : "штаб"})`}
                        className="text-[9px] leading-none text-emerald-400 font-bold"
                      >
                        ✓
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          {!isIn7DayStrip && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-sky-950/30 border border-sky-500/30 text-[11px]">
              <span className="text-sky-200 font-medium">
                📅 Обрано дату з архіву:{" "}
                <strong className="font-mono text-white">{formatFullUaDate(activeDate)}</strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  setActiveDate(player.date);
                  setIsCalendarOpen(false);
                }}
                className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold transition-colors cursor-pointer"
              >
                Повернутися до сьогодні
              </button>
            </div>
          )}

          {isCalendarOpen && (
            <div className="p-3 rounded-xl bg-slate-900/95 border border-slate-700/80 space-y-2.5 shadow-xl">
              {(() => {
                const maxParts = effectiveTodayDate.split("-").map(Number);
                const maxYear = maxParts[0] || 2026;
                const maxMonth = maxParts[1] || 12;
                const canGoNext =
                  calendarYear < maxYear ||
                  (calendarYear === maxYear && calendarMonth < maxMonth);

                const monthKey = `${calendarYear}-${String(calendarMonth).padStart(2, "0")}`;
                const monthDays = monthCache[monthKey] || {};
                const daysInMonth = new Date(
                  Date.UTC(calendarYear, calendarMonth, 0)
                ).getUTCDate();
                const firstDayOffset =
                  (new Date(Date.UTC(calendarYear, calendarMonth - 1, 1)).getUTCDay() + 6) % 7;

                const handlePrevMonth = () => {
                  const nextYear = calendarMonth === 1 ? calendarYear - 1 : calendarYear;
                  const nextMonth = calendarMonth === 1 ? 12 : calendarMonth - 1;
                  setCalendarYear(nextYear);
                  setCalendarMonth(nextMonth);
                  loadMonthData(nextYear, nextMonth);
                };

                const handleNextMonth = () => {
                  if (!canGoNext) return;
                  const nextYear = calendarMonth === 12 ? calendarYear + 1 : calendarYear;
                  const nextMonth = calendarMonth === 12 ? 1 : calendarMonth + 1;
                  setCalendarYear(nextYear);
                  setCalendarMonth(nextMonth);
                  loadMonthData(nextYear, nextMonth);
                };

                return (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={handlePrevMonth}
                        className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center justify-center cursor-pointer"
                        title="Попередній місяць"
                      >
                        ◀
                      </button>
                      <div className="text-xs font-bold text-white flex items-center gap-2">
                        <span>
                          {UA_MONTH_NAMES[calendarMonth - 1]} {calendarYear}
                        </span>
                        {loadingMonthKey === monthKey && (
                          <span className="text-[10px] text-sky-400 font-normal">
                            завантаження...
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={!canGoNext}
                        onClick={handleNextMonth}
                        className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed text-slate-200 text-xs font-bold flex items-center justify-center cursor-pointer"
                        title="Наступний місяць"
                      >
                        ▶
                      </button>
                    </div>

                    <div className="grid grid-cols-7 gap-1 text-center text-[10px] text-slate-500 font-semibold">
                      {UA_WEEKDAYS.map((wd) => (
                        <div key={wd} className="py-1">
                          {wd}
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-7 gap-1">
                      {Array.from({ length: firstDayOffset }).map((_, idx) => (
                        <div key={`empty_${idx}`} />
                      ))}
                      {Array.from({ length: daysInMonth }).map((_, idx) => {
                        const dayNum = idx + 1;
                        const dayStr = `${monthKey}-${String(dayNum).padStart(2, "0")}`;
                        const isFutureDay = dayStr > effectiveTodayDate;
                        const isSelected = dayStr === activeDate;
                        const info = monthDays[dayStr];
                        const hasCase = Boolean(info?.hasInjuryCase || info?.hasIllnessCase);

                        const statusDot =
                          info?.status === "green"
                            ? "bg-emerald-400"
                            : info?.status === "yellow"
                            ? "bg-amber-400"
                            : info?.status === "red"
                            ? "bg-rose-500"
                            : null;

                        return (
                          <button
                            key={dayStr}
                            type="button"
                            disabled={isFutureDay}
                            onClick={() => {
                              setActiveDate(dayStr);
                              setIsCalendarOpen(false);
                            }}
                            className={`relative flex flex-col items-center justify-center py-1.5 rounded-lg border text-[11px] font-mono transition-all ${
                              isFutureDay
                                ? "opacity-25 cursor-not-allowed border-transparent text-slate-600"
                                : isSelected
                                ? "bg-sky-500/25 border-sky-400 text-white font-bold ring-1 ring-sky-400 cursor-pointer"
                                : hasCase
                                ? "bg-indigo-950/40 border-indigo-500/40 text-indigo-100 hover:border-indigo-400 cursor-pointer"
                                : "bg-slate-950/60 border-slate-800/80 text-slate-300 hover:border-slate-600 hover:bg-slate-800/70 cursor-pointer"
                            }`}
                          >
                            <span>{dayNum}</span>
                            <span className="flex items-center gap-0.5 h-1.5 mt-0.5">
                              {statusDot && (
                                <span className={`w-1.5 h-1.5 rounded-full ${statusDot}`} />
                              )}
                              {hasCase && (
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${
                                    info?.hasIllnessCase ? "bg-amber-300" : "bg-indigo-400"
                                  }`}
                                />
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 pt-1.5 border-t border-slate-800/80 text-[10px] text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                        <span>Оптимально</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                        <span>Увага</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                        <span>Ризик</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" />
                        <span>Травма / реаб.</span>
                      </span>
                    </div>
                  </>
                );
              })()}
            </div>
          )}
        </div>

        {/* СТАТУС СВІТЛОФОРА ТА РЕКОМЕНДАЦІЯ ДЛЯ ОБРАНОГО ДНЯ */}
        <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-500 uppercase tracking-wider block">
                Статус готовності на {activeDate}
              </span>
              {!isSelectedToday && (
                <span className="text-[10px] px-2 py-0.2 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                  Архівний день
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="text-sm font-bold text-white">
                {isSelectedToday
                  ? player.statusLabel
                  : isIn7DayStrip
                  ? activePoint?.label ||
                    (activePoint?.status === "gray" ? "Не заповнив" : "Заповнено")
                  : loadingArchiveDate === activeDate
                  ? "Завантаження..."
                  : archivedEntry?.point.label ||
                    (archivedEntry?.point.status === "gray" ? "Не заповнив" : "Заповнено")}
              </span>
              <span className="text-xs text-slate-400">
                •{" "}
                {isSelectedToday
                  ? player.actionPrompt
                  : details
                  ? "Звіт збережено"
                  : loadingArchiveDate === activeDate
                  ? "Отримання даних з архіву..."
                  : "Анкету в цей день не заповнено"}
              </span>
            </div>
            {isSelectedToday &&
              player.isBaselineReady &&
              player.zScore !== null &&
              player.personalMean !== null &&
              player.todayComposite !== null && (
                <div
                  className={`text-[11px] mt-1 font-mono ${
                    player.status === "red" && player.zScore <= -1.5
                      ? "text-rose-300 font-semibold"
                      : player.status === "yellow" && player.zScore <= -1.0
                      ? "text-amber-300 font-semibold"
                      : "text-slate-400"
                  }`}
                >
                  Бал сьогодні: {player.todayComposite}/15 · Особиста норма: {player.personalMean} (±
                  {player.personalStdDev ?? 0}) · Z-score: {player.zScore}
                </div>
              )}
          </div>

          {onAcknowledge && (() => {
            const hasSurveyForActiveDate = isSelectedToday
              ? player.grayReason !== "no_entry_today" && player.grayReason !== "no_consent"
              : Boolean(details);
            const busyAck = Boolean(isPendingAck || isSubmittingAck);

            return (
              <div className="shrink-0 flex flex-col sm:items-end gap-1.5">
                {isAck ? (
                  <div className="flex flex-col sm:items-end gap-1">
                    <div className="flex flex-wrap items-center gap-1.5 justify-end">
                      <span className="px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 shadow-sm">
                        <span>✓</span>
                        <span>
                          Взято до уваги ({ackRole === "doctor" ? "лікар" : ackRole === "coach" ? "тренер" : "штаб"})
                        </span>
                      </span>
                      {isDoctorOrAdmin && ackRole === "coach" && hasSurveyForActiveDate && (
                        <button
                          type="button"
                          disabled={busyAck}
                          onClick={handleModalAcknowledge}
                          className="px-3 py-1.5 rounded-xl bg-sky-600/85 hover:bg-sky-500 text-white text-xs font-bold transition-all shadow-sm active:scale-95 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                        >
                          <span>🩺</span>
                          <span>{busyAck ? "Збереження..." : "Взято до уваги (лікар)"}</span>
                        </button>
                      )}
                    </div>
                    <span className="text-[10px] text-emerald-400/90 font-medium flex items-center gap-1">
                      <span>📱</span>
                      <span>Футболіст бачить відмітку у додатку</span>
                    </span>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busyAck || !hasSurveyForActiveDate}
                    title={
                      !hasSurveyForActiveDate
                        ? "Анкету за цей день не заповнено"
                        : `Позначити анкету за ${formatFullUaDate(activeDate)} як переглянуту`
                    }
                    onClick={handleModalAcknowledge}
                    className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-sky-600 to-blue-600 hover:from-sky-500 hover:to-blue-500 text-white text-xs font-bold transition-all shadow-md shadow-sky-600/25 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>👁️</span>
                    <span>
                      {busyAck
                        ? "Збереження..."
                        : isSelectedToday
                        ? "Взято до уваги"
                        : `Взято до уваги за ${formatShortDayMonth(activeDate)}`}
                    </span>
                  </button>
                )}

                {ackModalFeedback?.date === activeDate && (
                  <span
                    className={`text-[11px] font-medium ${
                      ackModalFeedback.isError ? "text-rose-300" : "text-emerald-300"
                    }`}
                  >
                    {ackModalFeedback.text}
                  </span>
                )}
              </div>
            );
          })()}
        </div>

        {/* 1. ВІДПОВІДІ АНКЕТИ (ВКЛЮЧНО З ПРИВАТНИМИ ПОЛЯМИ СТРЕСУ ТА КОМЕНТАРЕМ) */}
        <div className="space-y-3">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-2">
            <span>📋</span>
            <span>Відповіді щоденної анкети</span>
          </h4>

          {!isIn7DayStrip && loadingArchiveDate === activeDate && !archivedEntry ? (
            <div className="p-6 text-center rounded-2xl bg-slate-950/40 border border-slate-800 text-slate-300 text-xs space-y-1.5">
              <span className="text-xl block animate-pulse">⏳</span>
              <span className="font-semibold">
                Завантаження анкети за {formatFullUaDate(activeDate)}...
              </span>
            </div>
          ) : !isIn7DayStrip && archiveError && !archivedEntry ? (
            <div className="p-5 text-center rounded-2xl bg-rose-950/30 border border-rose-500/30 text-rose-300 text-xs">
              {archiveError}
            </div>
          ) : details ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                <span className="text-[10px] text-slate-400 block">Якість сну</span>
                <span className="text-sm font-bold text-white mt-0.5 block">
                  {details.sleepQuality} / 5
                </span>
                <span className="text-[10px] text-slate-500">
                  {details.sleepHours ? `${details.sleepHours} год` : "—"}
                </span>
              </div>

              <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                <span className="text-[10px] text-slate-400 block">Бадьорість / Втома</span>
                <span className="text-sm font-bold text-white mt-0.5 block">
                  {details.fatigue} / 5
                </span>
                <span className="text-[10px] text-slate-500">
                  {details.fatigue >= 4 ? "Свіжий" : details.fatigue <= 2 ? "Втомлений" : "Помірно"}
                </span>
              </div>

              <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                <span className="text-[10px] text-slate-400 block">М&apos;язи / Крепатура</span>
                <span className="text-sm font-bold text-white mt-0.5 block">
                  {details.soreness} / 5
                </span>
                <span className="text-[10px] text-slate-500">
                  {details.soreness <= 2 ? "Відчутний біль" : "Свіжі"}
                </span>
              </div>

              <div className="p-3 rounded-xl bg-purple-950/20 border border-purple-500/30">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] text-purple-300 font-bold block">Стрес</span>
                  <span className="text-[9px] px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-200">
                    тільки лікар
                  </span>
                </div>
                {isDoctorOrAdmin && details.stress !== null && details.stress !== undefined ? (
                  <>
                    <span className="text-sm font-bold text-white mt-0.5 block">
                      {details.stress} / 5
                    </span>
                    <span className="text-[10px] text-slate-400">
                      {details.stress <= 2 ? "Підвищений" : "Спокійний"}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-sm font-bold text-slate-400 mt-0.5 block flex items-center gap-1">
                      <span>🔒</span>
                      <span>Приховано</span>
                    </span>
                    <span className="text-[10px] text-slate-500">
                      Конфіденційно для лікаря
                    </span>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="p-6 text-center rounded-2xl bg-slate-950/40 border border-slate-800 text-slate-400 text-xs space-y-1">
              <span className="text-2xl block">📭</span>
              <span className="font-semibold text-slate-300">Анкету за {activeDate} не заповнено</span>
              <p className="text-[11px] text-slate-500">
                Гравець у цей день не надсилав ранковий звіт самопочуття.
              </p>
            </div>
          )}

          {/* Біль та стан здоров'я */}
          {details && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {/* Картка болю */}
                <div className={`p-3.5 rounded-2xl border flex flex-col justify-between ${
                  details.pain
                    ? "bg-rose-950/20 border-rose-500/40 text-rose-200"
                    : "bg-slate-950/60 border-slate-800 text-slate-300"
                }`}>
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider block">
                      {details.pain ? "⚠️ Біль присутній" : "🍏 Скарг на біль немає"}
                    </span>
                    {details.pain && (
                      <div className="mt-2 space-y-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="text-slate-400">Шкала ВАШ:</span>
                          <strong className="text-rose-400 font-mono text-sm px-2 py-0.5 rounded bg-rose-500/20 border border-rose-500/30">
                            {details.painVas ?? 0} / 10
                          </strong>
                        </div>
                        {details.painLocations && details.painLocations.length > 0 && (
                          <div className="text-[11px] text-slate-200 bg-slate-900/60 p-2 rounded-xl border border-slate-800">
                            <span className="text-slate-400 block mb-0.5">Локалізація:</span>
                            <strong className="text-sky-300 font-semibold">
                              {details.painLocations.map((loc) => formatPainLocation(loc)).join(", ")}
                            </strong>
                          </div>
                        )}
                        {/* Характер болю */}
                        {details.painSymptoms && details.painSymptoms.length > 0 && (
                          <div className="space-y-1">
                            <span className="text-[10px] text-amber-300 font-bold uppercase block">
                              Характер болю:
                            </span>
                            <div className="flex flex-wrap gap-1">
                              {details.painSymptoms.map((sym: string) => (
                                <span
                                  key={sym}
                                  className="text-[10px] px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-200 font-medium"
                                >
                                  {PAIN_SYMPTOM_MAP_UA[sym] || sym}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        {/* Коментар до болю */}
                        {details.painComment && (
                          <div className="p-2 rounded-xl bg-slate-900/80 border border-amber-500/30 text-[11px] text-amber-200 italic">
                            📝 «{details.painComment}»
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Швидка дія: фіксація або статус відкритої травми */}
                  <div className="pt-3 border-t border-slate-800/80 mt-3 space-y-2">
                    {coveringInjury ? (
                      <div className="space-y-2">
                        <div
                          className={`p-2.5 rounded-xl border text-xs space-y-1 ${
                            coveringInjury.status === "closed"
                              ? "bg-emerald-950/30 border-emerald-500/35 text-emerald-200"
                              : coveringInjury.status === "rehabilitation"
                              ? "bg-indigo-950/40 border-indigo-500/40 text-indigo-100"
                              : "bg-violet-950/40 border-violet-500/40 text-violet-100"
                          }`}
                        >
                          <div className="font-bold flex items-center gap-1.5">
                            <span>
                              {coveringInjury.status === "closed"
                                ? "✅ Випадок закрито"
                                : coveringInjury.status === "rehabilitation"
                                ? "🏃 Травму зафіксовано · на реабілітації"
                                : "🩹 Травму зафіксовано (гостра фаза)"}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-300">
                            з {formatShortDayMonth(coveringInjury.dateOfInjury)}
                            {coveringInjury.status === "closed" && coveringInjury.actualReturnDate
                              ? ` по ${formatShortDayMonth(coveringInjury.actualReturnDate)}`
                              : ""}
                            {" · "}
                            {formatLocation(coveringInjury.location)}
                            {coveringInjury.side && coveringInjury.side !== "bilateral"
                              ? ` (${formatSide(coveringInjury.side).toLowerCase()})`
                              : ""}
                            {coveringInjury.expectedReturnDate && coveringInjury.status !== "closed"
                              ? ` · RTP ~${formatShortDayMonth(coveringInjury.expectedReturnDate)}`
                              : ""}
                          </div>
                        </div>

                        {locationMismatch && (
                          <div className="p-2 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-[11px] font-medium">
                            ⚠️ Нова локалізація болю відрізняється від активної травми (
                            {formatLocation(coveringInjury.location)})
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/injuries/${coveringInjury.id}`}
                            className="px-3 py-1.5 rounded-xl bg-indigo-600/80 hover:bg-indigo-500 text-white text-xs font-bold transition-all inline-flex items-center gap-1.5"
                          >
                            <span>Картка травми →</span>
                          </Link>
                          {isDoctorOrAdmin && coveringInjury.status !== "closed" && (
                            <Link
                              href={`/exams/new/${coveringInjury.id}`}
                              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition-all inline-flex items-center gap-1.5"
                            >
                              <span>🩺 Записати огляд</span>
                            </Link>
                          )}
                        </div>

                        {isDoctorOrAdmin && (
                          <div className="text-right pt-0.5">
                            {locationMismatch && details.painLocations?.[0] ? (
                              <Link
                                href={appendReturnTo(buildInjuryUrl(player.playerId, activeDate, details), returnTo)}
                                className="text-[11px] font-semibold text-amber-300 hover:text-amber-200 transition-colors inline-flex items-center gap-1"
                              >
                                <span>
                                  + Зафіксувати нову травму ({formatPainLocation(details.painLocations[0])})
                                </span>
                              </Link>
                            ) : (
                              <Link
                                href={appendReturnTo(
                                  details.pain
                                    ? buildInjuryUrl(player.playerId, activeDate, details)
                                    : `/injuries/new?playerId=${player.playerId}&date=${activeDate}`,
                                  returnTo
                                )}
                                className="text-[10px] text-slate-400 hover:text-slate-200 transition-colors inline-flex items-center gap-1"
                              >
                                <span>+ Зафіксувати нову / іншу травму</span>
                              </Link>
                            )}
                          </div>
                        )}
                      </div>
                    ) : isDoctorOrAdmin ? (
                      details.pain ? (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <span className="text-[10px] text-rose-300/80">Потребує огляду:</span>
                          <Link
                            href={appendReturnTo(buildInjuryUrl(player.playerId, activeDate, details), returnTo)}
                            className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white text-xs font-bold transition-all shadow-md shadow-rose-900/30 active:scale-95 flex items-center justify-center gap-1.5"
                          >
                            <span>🚑</span>
                            <span>Зафіксувати травму →</span>
                          </Link>
                        </div>
                      ) : (
                        <div className="text-right">
                          <Link
                            href={appendReturnTo(`/injuries/new?playerId=${player.playerId}&date=${activeDate}`, returnTo)}
                            className="text-[10px] text-slate-500 hover:text-slate-300 transition-colors inline-flex items-center gap-1"
                          >
                            <span>+ Зафіксувати травму вручну</span>
                          </Link>
                        </div>
                      )
                    ) : (
                      details.pain && (
                        <div className="flex items-center justify-between gap-1 text-[11px] text-rose-300 bg-rose-950/40 p-1.5 rounded-lg border border-rose-500/20">
                          <span>👨‍⚕️ Сигнал медштабу:</span>
                          <span className="font-semibold">Передано на огляд</span>
                        </div>
                      )
                    )}
                  </div>
                </div>

                {/* Картка хвороби / ГРВІ */}
                <div className={`p-3.5 rounded-2xl border flex flex-col justify-between ${
                  details.illness
                    ? "bg-rose-950/20 border-rose-500/40 text-rose-200"
                    : "bg-slate-950/60 border-slate-800 text-slate-300"
                }`}>
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider block">
                      {details.illness ? "🤒 Ознаки захворювання / ГРВІ" : "🍏 Соматично здоровий"}
                    </span>
                    {details.illness ? (
                      <div className="mt-2 space-y-2 text-xs">
                        {/* Температура */}
                        <div className="flex items-center gap-2">
                          <span className="text-slate-400">Температура:</span>
                          <strong className={`font-mono text-sm px-2 py-0.5 rounded border ${
                            details.temperature && Number(String(details.temperature).replace("+", "")) >= 37.2
                              ? "bg-rose-500/25 border-rose-500/40 text-rose-300"
                              : "bg-amber-500/20 border-amber-500/30 text-amber-200"
                          }`}>
                            🌡️ {details.temperature ? `${details.temperature}°C` : "Не вказано"}
                          </strong>
                        </div>

                        {/* Симптоми ГРВІ */}
                        {details.illnessSymptoms && details.illnessSymptoms.length > 0 && (
                          <div className="space-y-1">
                            <span className="text-[10px] text-rose-300 font-bold uppercase block">
                              Симптоми:
                            </span>
                            <div className="flex flex-wrap gap-1">
                              {details.illnessSymptoms.map((sym: string) => (
                                <span
                                  key={sym}
                                  className="text-[10px] px-2 py-0.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-200 font-medium"
                                >
                                  {ILLNESS_SYMPTOM_MAP_UA[sym] || sym}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Коментар до хвороби */}
                        {details.illnessComment && (
                          <div className="p-2 rounded-xl bg-slate-900/80 border border-rose-500/30 text-[11px] text-rose-200 italic">
                            💬 «{details.illnessComment}»
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-[11px] text-slate-400 mt-2 block">
                        Симптоми ГРВІ та підвищена температура відсутні.
                      </span>
                    )}
                  </div>

                  {/* Швидка дія: фіксація або статус відкритого захворювання / лікарняного */}
                  <div className="pt-3 border-t border-slate-800/80 mt-3 space-y-2">
                    {coveringIllness ? (
                      <div className="space-y-2">
                        <div
                          className={`p-2.5 rounded-xl border text-xs space-y-1 ${
                            coveringIllness.status === "closed"
                              ? "bg-emerald-950/30 border-emerald-500/35 text-emerald-200"
                              : "bg-amber-950/40 border-amber-500/40 text-amber-100"
                          }`}
                        >
                          <div className="font-bold flex items-center gap-1.5">
                            <span>
                              {coveringIllness.status === "closed"
                                ? "✅ Лікарняний закрито"
                                : coveringIllness.status === "rehabilitation"
                                ? "🤒 Захворювання зафіксовано · відновлення"
                                : "🤒 Захворювання зафіксовано · лікарняний"}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-300">
                            з {formatShortDayMonth(coveringIllness.dateOfInjury)}
                            {coveringIllness.status === "closed" && coveringIllness.actualReturnDate
                              ? ` по ${formatShortDayMonth(coveringIllness.actualReturnDate)}`
                              : ""}
                            {coveringIllness.expectedReturnDate && coveringIllness.status !== "closed"
                              ? ` · до ~${formatShortDayMonth(coveringIllness.expectedReturnDate)}`
                              : ""}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/injuries/${coveringIllness.id}`}
                            className="px-3 py-1.5 rounded-xl bg-amber-600/80 hover:bg-amber-500 text-white text-xs font-bold transition-all inline-flex items-center gap-1.5"
                          >
                            <span>Картка випадку →</span>
                          </Link>
                          {isDoctorOrAdmin && coveringIllness.status !== "closed" && (
                            <Link
                              href={`/exams/new/${coveringIllness.id}`}
                              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition-all inline-flex items-center gap-1.5"
                            >
                              <span>🩺 Записати огляд</span>
                            </Link>
                          )}
                        </div>

                        {isDoctorOrAdmin && (
                          <div className="text-right pt-0.5">
                            <Link
                              href={appendReturnTo(
                                details.illness
                                  ? buildIllnessUrl(player.playerId, activeDate, details)
                                  : `/injuries/new?playerId=${player.playerId}&type=other&location=other&vas=0&date=${activeDate}&onset=gradual&mechanism=non_contact&osiics=INFC&isIllness=true`,
                                returnTo
                              )}
                              className="text-[10px] text-slate-400 hover:text-slate-200 transition-colors inline-flex items-center gap-1"
                            >
                              <span>+ Оформити новий лікарняний</span>
                            </Link>
                          </div>
                        )}
                      </div>
                    ) : isDoctorOrAdmin ? (
                      details.illness ? (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <span className="text-[10px] text-amber-300/80">Оформити ізоляцію:</span>
                          <Link
                            href={appendReturnTo(buildIllnessUrl(player.playerId, activeDate, details), returnTo)}
                            className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 text-white text-xs font-bold transition-all shadow-md shadow-amber-900/30 active:scale-95 flex items-center justify-center gap-1.5"
                          >
                            <span>🤒</span>
                            <span>Зафіксувати захворювання →</span>
                          </Link>
                        </div>
                      ) : (
                        <div className="text-right">
                          <Link
                            href={appendReturnTo(`/injuries/new?playerId=${player.playerId}&type=other&location=other&vas=0&date=${activeDate}&onset=gradual&mechanism=non_contact&osiics=INFC&isIllness=true`, returnTo)}
                            className="text-[10px] text-slate-500 hover:text-slate-300 transition-colors inline-flex items-center gap-1"
                          >
                            <span>+ Оформити лікарняний вручну</span>
                          </Link>
                        </div>
                      )
                    ) : (
                      details.illness && (
                        <div className="flex items-center justify-between gap-1 text-[11px] text-amber-300 bg-amber-950/40 p-1.5 rounded-lg border border-amber-500/20">
                          <span>🏠 Режим тренера:</span>
                          <span className="font-semibold">Скасувати тренування</span>
                        </div>
                      )
                    )}
                  </div>
                </div>
              </div>

              {/* Загальний коментар гравця */}
              {details.comment && (
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
                  <span className="text-[10px] font-bold text-sky-400 uppercase tracking-wider block">
                    💬 {isDoctorOrAdmin ? "Особистий коментар гравця для лікаря:" : "Коментар гравця до ранкового звіту:"}
                  </span>
                  <p className="text-xs text-white leading-relaxed italic">
                    «{details.comment}»
                  </p>
                </div>
              )}

              {/* СЕКЦІЯ ВІДПОВІДІ / РЕКОМЕНДАЦІЇ ЛІКАРЯ ТА ІСТОРІЯ ПОВІДОМЛЕНЬ */}
              <div className="p-4 rounded-2xl bg-gradient-to-br from-slate-950 to-slate-900 border border-sky-500/30 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 border-b border-slate-800 pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-base">👨‍⚕️</span>
                    <span className="text-xs font-bold text-sky-300 tracking-tight">
                      {isDoctorOrAdmin ? "Оперативна вказівка / Рекомендація лікаря" : "Призначення та зв'язок з лікарем"}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {telegramStatus.loading ? (
                      <span className="text-[10px] text-slate-500">Перевірка Telegram...</span>
                    ) : !telegramStatus.playerBound && !telegramStatus.parentBound ? (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 font-medium flex items-center gap-1">
                        <span>⚠️</span> Telegram не прив&apos;язано (ні гравець, ні батьки)
                      </span>
                    ) : (
                      <>
                        {telegramStatus.playerBound ? (
                          <span
                            title={
                              telegramStatus.playerUsername
                                ? `Футболіст: @${telegramStatus.playerUsername}`
                                : "Футболіст підключив Telegram-бота"
                            }
                            className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-medium flex items-center gap-1"
                          >
                            <span>⚽</span> Гравець ✓
                            {telegramStatus.playerUsername ? ` (@${telegramStatus.playerUsername})` : ""}
                          </span>
                        ) : (
                          <span
                            title="Футболіст ще не підключив Telegram-бота"
                            className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800/80 border border-slate-700 text-slate-400 font-medium flex items-center gap-1"
                          >
                            <span>⚽</span> Гравець ✗
                          </span>
                        )}

                        {telegramStatus.parentBound ? (
                          <span
                            title={
                              telegramStatus.parentContacts
                                .map((c) =>
                                  [c.name, c.username ? `@${c.username}` : null]
                                    .filter(Boolean)
                                    .join(" ")
                                )
                                .filter(Boolean)
                                .join(", ") || "Батьки підключили Telegram-бота"
                            }
                            className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-medium flex items-center gap-1"
                          >
                            <span>👨‍👩‍👦</span> Батьки ✓
                            {telegramStatus.parentCount > 1
                              ? ` (${telegramStatus.parentCount})`
                              : (() => {
                                  const first = telegramStatus.parentContacts[0];
                                  const label = first?.name || (first?.username ? `@${first.username}` : null);
                                  return label ? ` (${label})` : "";
                                })()}
                          </span>
                        ) : (
                          <span
                            title="Батьки ще не підключили Telegram-бота"
                            className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800/80 border border-slate-700 text-slate-400 font-medium flex items-center gap-1"
                          >
                            <span>👨‍👩‍👦</span> Батьки ✗
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {/* Якщо лікар чи адмін — форма відправки повідомлення */}
                {isDoctorOrAdmin && (
                  <>
                    {/* Швидкі шаблони */}
                    <div className="space-y-1.5">
                      <span className="text-[10px] text-slate-400 font-medium block">
                        Швидкі шаблони в один клік:
                      </span>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                        {DOCTOR_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.title}
                            type="button"
                            onClick={() => setRecommendationText(tpl.text)}
                            className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-sky-500/50 text-left transition-all active:scale-95 group cursor-pointer"
                          >
                            <div className="text-sm mb-0.5">{tpl.icon}</div>
                            <div className="text-[11px] font-bold text-slate-200 group-hover:text-sky-300 truncate">
                              {tpl.title}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Поле вводу рекомендації */}
                    <div className="space-y-1.5">
                      <textarea
                        rows={3}
                        value={recommendationText}
                        onChange={(e) => setRecommendationText(e.target.value)}
                        placeholder="Введіть рекомендацію або оберіть шаблон вище (наприклад: залишайся вдома, спокій, зв'язок о 14:00)..."
                        className="w-full p-2.5 rounded-xl bg-slate-950 border border-slate-800 focus:border-sky-500 text-xs text-white placeholder-slate-500 focus:outline-none transition-colors leading-relaxed"
                      />
                    </div>

                    {/* Фідбек відправки */}
                    {recFeedback && (
                      <div className={`p-2.5 rounded-xl text-xs flex items-center gap-2 ${
                        recFeedback.success
                          ? "bg-emerald-950/40 border border-emerald-500/30 text-emerald-200"
                          : "bg-rose-950/40 border border-rose-500/30 text-rose-200"
                      }`}>
                        <span>{recFeedback.success ? "✓" : "⚠️"}</span>
                        <span>{recFeedback.msg}</span>
                      </div>
                    )}

                    {/* Кнопка відправки */}
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[10px] text-slate-500">
                        {telegramStatus.playerBound && telegramStatus.parentBound
                          ? "Надійде в Telegram гравцю та батькам"
                          : telegramStatus.parentBound
                          ? "Надійде в Telegram батькам (гравець не підключений)"
                          : telegramStatus.playerBound
                          ? "Надійде в Telegram гравцю (батьки не підключені)"
                          : "Збережеться в кабінеті (Telegram не підключено)"}
                      </span>

                      <button
                        type="button"
                        disabled={isSendingRec || !recommendationText.trim()}
                        onClick={handleSendRecommendation}
                        className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs transition-all flex items-center gap-2 shadow-md active:scale-95 cursor-pointer"
                      >
                        <span>{isSendingRec ? "⏳" : "✈️"}</span>
                        <span>{isSendingRec ? "Відправка..." : "Надіслати вказівку"}</span>
                      </button>
                    </div>
                  </>
                )}

                {/* ПРЯМИЙ КОНТАКТ З ЛІКАРЕМ */}
                <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-slate-300">
                    <span className="text-sm">📞</span>
                    <span>
                      Прямий контакт лікаря:{" "}
                      <span className="font-mono font-bold text-sky-400">{DEFAULT_DOCTOR_PHONE}</span>
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      href={DEFAULT_DOCTOR_TG_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 text-[11px] font-medium transition-colors"
                    >
                      <span>💬</span>
                      <span>Відкрити Telegram лікаря</span>
                    </a>
                    <button
                      type="button"
                      onClick={handleManualRefresh}
                      disabled={isRefreshingReplies}
                      title="Оновити відповіді з Telegram"
                      className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium transition-colors flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                    >
                      <span className={isRefreshingReplies ? "animate-spin" : ""}>🔄</span>
                      <span>{isRefreshingReplies ? "Оновлення..." : "Оновити"}</span>
                    </button>
                  </div>
                </div>

                {/* ІСТОРІЯ ПОВІДОМЛЕНЬ ТА ВІДПОВІДЕЙ ЗА ДЕНЬ (ХРОНОЛОГІЧНА СТРІЧКА) */}
                <div className="space-y-2 pt-2 border-t border-slate-800/80">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-300 flex items-center gap-1.5 text-[11px] uppercase tracking-wider">
                      <span>📨</span>
                      <span>Історія листування за {activeDate}</span>
                    </span>
                    <span className="text-[10px] text-slate-500">
                      Автоматична фіксація часу
                    </span>
                  </div>

                  {(() => {
                    const cleanDocTitle = (d?: string) => (!d || d.includes("@") ? "Лікар клубу" : d);

                    const docItems = (
                      Array.isArray(savedRecommendation?.sentHistory) && savedRecommendation.sentHistory.length > 0
                        ? savedRecommendation.sentHistory
                        : savedRecommendation?.text
                        ? [
                            {
                              text: savedRecommendation.text,
                              sentAt: savedRecommendation.sentAt || new Date().toISOString(),
                              sentToTelegram: Boolean(savedRecommendation.sentToTelegram),
                              sentToPlayer: Boolean(savedRecommendation.sentToPlayer),
                              sentToParent: Boolean(savedRecommendation.sentToParent),
                              doctor: cleanDocTitle(savedRecommendation.doctor),
                            },
                          ]
                        : []
                    ).map((m: any, idx: number) => ({
                      id: `doc_${m.sentAt || idx}`,
                      role: "doctor" as const,
                      text: m.text,
                      time: m.sentAt,
                      sentToTelegram: m.sentToTelegram,
                      sentToPlayer: Boolean(m.sentToPlayer),
                      sentToParent: Boolean(m.sentToParent),
                      sender: cleanDocTitle(m.doctor),
                    }));

                    const plyItems = (
                      Array.isArray(savedRecommendation?.replies) && savedRecommendation.replies.length > 0
                        ? savedRecommendation.replies
                        : savedRecommendation?.playerReply
                        ? [savedRecommendation.playerReply]
                        : []
                    ).map((r: any, idx: number) => ({
                      id: `ply_${r.receivedAt || idx}`,
                      role: "player" as const,
                      text: r.text,
                      time: r.receivedAt,
                      sender: r.username
                        ? r.username.startsWith("@") || r.username === "Батьки"
                          ? r.username
                          : `@${r.username}`
                        : player.playerName || "Гравець",
                    }));

                    const allItems = [...docItems, ...plyItems].sort(
                      (a, b) => new Date(a.time || 0).getTime() - new Date(b.time || 0).getTime()
                    );

                    if (allItems.length === 0) {
                      return (
                        <div className="p-3 rounded-xl bg-slate-950/40 border border-slate-800/80 text-[11px] text-slate-500 text-center">
                          Повідомлень та вказівок за цей день ще немає.
                        </div>
                      );
                    }

                    return (
                      <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                        {allItems.map((msg) => {
                          const isDoc = msg.role === "doctor";
                          const timeStr = msg.time
                            ? new Date(msg.time).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" })
                            : "--:--";

                          return (
                            <div
                              key={msg.id}
                              className={`p-3 rounded-2xl border text-xs leading-relaxed ${
                                isDoc
                                  ? "bg-sky-950/30 border-sky-500/30 ml-4 sm:ml-8"
                                  : "bg-indigo-950/30 border-indigo-500/30 mr-4 sm:mr-8"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 mb-1">
                                <span className={`font-bold flex items-center gap-1.5 ${
                                  isDoc ? "text-sky-300" : "text-indigo-300"
                                }`}>
                                  <span>{isDoc ? "👨‍⚕️" : "⚽"}</span>
                                  <span>{msg.sender}</span>
                                </span>
                                <div className="flex items-center gap-1.5 text-[10px] text-slate-400 font-mono">
                                  <span>{timeStr}</span>
                                  {isDoc && msg.sentToTelegram && (
                                    <span className="text-emerald-400 font-semibold">
                                      {msg.sentToPlayer && msg.sentToParent
                                        ? "(Telegram: гравець + батьки ✓)"
                                        : msg.sentToParent
                                        ? "(Telegram: батьки ✓)"
                                        : msg.sentToPlayer
                                        ? "(Telegram: гравець ✓)"
                                        : "(в Telegram ✓)"}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <p className="text-slate-100 whitespace-pre-wrap">{msg.text}</p>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 2. БІОМЕТРІЯ З НОСИМИХ ПРИСТРОЇВ (8.8) */}
        <div className="space-y-3 pt-2 border-t border-slate-800">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-2">
              <span>⌚</span>
              <span>Дані з годинника (Wearables)</span>
              {wearables && (
                <span className="text-[10px] px-2 py-0.5 rounded-md bg-sky-500/10 text-sky-300 border border-sky-500/30 font-medium">
                  {wearables.deviceType.toUpperCase()} • {wearables.hrvMetric.toUpperCase()}
                </span>
              )}
            </h4>

            {/* ОБОВ'ЯЗКОВА ПОЗНАЧКА «Дані внесені гравцем, не перевірені» — тільки коли є внесені дані */}
            {wearables && (
              <span className="text-[10px] font-medium text-amber-400/90 bg-amber-500/10 px-2.5 py-0.5 rounded-full border border-amber-500/25">
                ⚠️ {WEARABLES_DISCLAIMER_TEXT}
              </span>
            )}
          </div>

          {wearables ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {/* Пульс спокою */}
                <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                  <span className="text-[10px] text-slate-400 block">Пульс спокою (RHR)</span>
                  <div className="flex items-baseline gap-1 mt-0.5">
                    <span className="text-lg font-bold font-mono text-white">
                      {wearables.restingHrBpm ?? "—"}
                    </span>
                    <span className="text-[10px] text-slate-500">уд/хв</span>
                  </div>
                  {wearables.restingHrZScore !== null && (
                    <span className={`text-[10px] font-mono font-bold block mt-1 ${
                      wearables.restingHrZScore >= 1.5
                        ? "text-rose-400"
                        : wearables.restingHrZScore <= -1.5
                        ? "text-sky-400"
                        : "text-emerald-400"
                    }`}>
                      Z: {wearables.restingHrZScore > 0 ? `+${wearables.restingHrZScore}` : wearables.restingHrZScore} SD
                    </span>
                  )}
                </div>

                {/* HRV */}
                <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                  <span className="text-[10px] text-slate-400 block">
                    HRV ({wearables.hrvMetric.toUpperCase()})
                  </span>
                  <div className="flex items-baseline gap-1 mt-0.5">
                    <span className="text-lg font-bold font-mono text-white">
                      {wearables.hrvMs ?? "—"}
                    </span>
                    <span className="text-[10px] text-slate-500">мс</span>
                  </div>
                  {wearables.hrvZScore !== null && (
                    <span className={`text-[10px] font-mono font-bold block mt-1 ${
                      wearables.hrvZScore <= -1.5
                        ? "text-rose-400"
                        : wearables.hrvZScore >= 1.5
                        ? "text-emerald-400"
                        : "text-emerald-400"
                    }`}>
                      Z: {wearables.hrvZScore > 0 ? `+${wearables.hrvZScore}` : wearables.hrvZScore} SD
                    </span>
                  )}
                </div>

                {/* Сон трекера */}
                <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                  <span className="text-[10px] text-slate-400 block">Сон (трекер)</span>
                  <div className="flex items-baseline gap-1 mt-0.5">
                    <span className="text-lg font-bold font-mono text-white">
                      {wearables.sleepDurationMin
                        ? `${Math.floor(wearables.sleepDurationMin / 60)}г ${wearables.sleepDurationMin % 60}хв`
                        : "—"}
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-500 block mt-1">
                    {wearables.sleepDurationMin ? `${wearables.sleepDurationMin} хв` : "—"}
                  </span>
                </div>

                {/* Показник відновлення пристрою */}
                <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                  <span className="text-[10px] text-slate-400 block truncate">
                    {wearables.deviceScoreName || "Індекс трекера"}
                  </span>
                  <div className="flex items-baseline gap-1 mt-0.5">
                    <span className="text-lg font-bold font-mono text-white">
                      {wearables.deviceScore ?? "—"}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {wearables.deviceScore !== null ? "%" : ""}
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-500 block mt-1 truncate">
                    {wearables.deviceScoreName || "Оцінка пристрою"}
                  </span>
                </div>
              </div>

              {/* Порівняння з особистою нормою */}
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-300 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white">Особиста норма (вікно 28 днів):</span>
                  <span className="text-[11px] font-mono text-sky-400">
                    {wearables.baselineStatus === "ready"
                      ? "Норма розрахована"
                      : "Збір базових даних (< 14 днів)"}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 leading-snug">
                  Показники порівнюються <strong>виключно з особистою нормою гравця</strong> за тим самим
                  пристроєм ({wearables.deviceType}) та методикою ({wearables.hrvMetric.toUpperCase()}). З іншими гравцями чи пристроями не порівнюється.
                </p>
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-slate-950/40 border border-slate-800/80 text-center text-xs text-slate-500">
              Сьогодні гравець не вносив показники з годинника або відсутня згода батьків.
            </div>
          )}
        </div>

        {/* ОБМЕЖЕННЯ ТА ІНСТРУКЦІЯ ДЛЯ ТРЕНЕРА (ТІЛЬКИ DOCTOR/ADMIN) */}
        {isDoctorOrAdmin && isSelectedToday && (
          <DoctorCoachRestrictionForm
            playerId={player.playerId}
            injuryId={
              (player.medicalCases || []).find(
                (c) => c.status === "active" || c.status === "rehabilitation"
              )?.id || null
            }
            initialRestriction={player.activeRestriction}
            defaultStatus={
              player.status === "red"
                ? "red"
                : player.status === "yellow"
                  ? "yellow"
                  : "yellow"
            }
          />
        )}

        {/* РУЧНА КОРЕКЦІЯ СВІТЛОФОРА ЛІКАРЕМ (ТІЛЬКИ DOCTOR/ADMIN) */}
        {isDoctorOrAdmin && isSelectedToday && (
          <div className="p-4 rounded-2xl bg-slate-950/80 border border-sky-500/25 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-base">🩺</span>
                <span className="text-xs font-bold uppercase tracking-wider text-sky-300">
                  Ручна корекція світлофора лікарем
                </span>
              </div>
              {player.manualOverride && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300 border border-sky-500/40">
                  Скориговано лікарем · Було: {player.manualOverride.originalStatusLabel}
                </span>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { key: "green", label: "🟢 Зелений", active: "bg-emerald-500/20 border-emerald-400 text-emerald-200" },
                  { key: "yellow", label: "🟡 Жовтий", active: "bg-amber-500/20 border-amber-400 text-amber-200" },
                  { key: "red", label: "🔴 Червоний", active: "bg-rose-500/20 border-rose-400 text-rose-200" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setOverrideColor(opt.key)}
                  className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                    overrideColor === opt.key
                      ? opt.active
                      : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="space-y-2">
              <input
                type="text"
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="Обов'язкова причина корекції (мін. 5 символів — тренер не бачить медичну причину)"
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={isSavingOverride}
                  onClick={handleSaveOverride}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {isSavingOverride ? "Збереження..." : "Застосувати корекцію"}
                </button>
                {player.manualOverride && (
                  <button
                    type="button"
                    disabled={isSavingOverride}
                    onClick={handleClearOverride}
                    className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    Скинути до авторозрахунку
                  </button>
                )}
              </div>
              {overrideFeedback && (
                <div
                  className={`text-xs px-3 py-2 rounded-xl border ${
                    overrideFeedback.success
                      ? "bg-emerald-950/40 border-emerald-500/40 text-emerald-300"
                      : "bg-rose-950/40 border-rose-500/40 text-rose-300"
                  }`}
                >
                  {overrideFeedback.msg}
                </div>
              )}
            </div>
          </div>
        )}

        {/* FOOTER */}
        <div className="flex justify-end pt-2 border-t border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 transition-colors"
          >
            Закрити
          </button>
        </div>
      </div>
    </div>
  );
}
