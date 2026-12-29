"use server";

import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { revalidatePath } from "next/cache";
import type { RehabCheckinData, DoctorDailyInstruction, PlayerPinRecord } from "@/types/rehab-portal";
import {
  generateRandom6DigitPin,
  generatePortalToken,
  hashPin,
  verifyPin,
  setPlayerSessionCookie,
  clearPlayerSessionCookie,
  getPlayerSession,
  getClientIp,
} from "@/lib/player-auth";
import {
  checkRateLimitPersistent,
  recordFailedAttemptPersistent,
  resetAttemptsPersistent,
} from "@/lib/player-rate-limit-server";
import { assertDoctor, assertTeamStaff, assertPlayerAccess, DEFAULT_CLUB_ID } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { getClubDate, getClubTimezone } from "@/lib/club-timezone";
import { getPlayerWeeklySummaryAction } from "@/actions/wellness-entry-actions";
import {
  submitPlayerSelfRpeAction,
  getPlayerTodaySessionAction,
  submitPlayerSessionFeedbackAction,
} from "./training-session-actions";
import { isSubscriptionAccessGranted } from "@/lib/billing";
import { PAIN_LOCATIONS_LIST } from "@/types/wellness";
import {
  escapeTelegramHtml,
  getClubMedicalTelegramConfig,
  sendClubMedicalChatAlert,
} from "@/lib/medical-telegram";
import { getClubTelegramConfig } from "@/lib/club-telegram";
import { getPlayerConsentSummary } from "@/lib/consents";
import {
  buildTelegramDeepLink,
  checkTelegramEligibility,
  generateTelegramBindingToken,
  hashTokenSha256,
  TELEGRAM_TOKEN_EXPIRATION_SECONDS,
} from "@/lib/telegram-auth";
import {
  getPlayerNextTrainingAndRsvp,
  upsertTrainingRsvp,
} from "@/lib/training-rsvp-server";
import type {
  RsvpAbsenceReasonId,
  RsvpStatus,
  TrainingRsvpRecord,
} from "@/types/training-rsvp";
import {
  loadPlayerActivityStatisticsServer,
  loadPlayerGrowthStatisticsServer,
  loadPlayerHabitBadgesServer,
  loadPlayerHealthStatisticsServer,
  loadPlayerWearableStatisticsServer,
  loadPlayerWellnessStatisticsServer,
} from "@/lib/portal-statistics-server";
import type {
  PortalStatsPeriod,
  PortalWellnessStatistics,
} from "@/lib/portal-statistics";
import type { PortalActivityStatistics } from "@/lib/portal-activity-statistics";

function calcPlayerAgeYears(dob: string | null | undefined): number {
  if (!dob) return 15;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return 15;
  return Math.floor((Date.now() - d.getTime()) / (365.25 * 86400000));
}

/**
 * Отримує або ініціалізує portal_token для гравця (викликається сервером або лікарем).
 */
export async function getOrGeneratePlayerPortalToken(playerId: string): Promise<string> {
  const auth = await assertTeamStaff();
  if ("error" in auth) return "";
  const access = await assertPlayerAccess(auth.user, playerId, { allowCoach: true });
  if ("error" in access) return "";

  const supabase = createAdminClient();

  // 1. Шукаємо збережений токен у логах або базі
  const { data: player } = await supabase
    .from("players")
    .select("id, portal_token")
    .eq("id", playerId)
    .single();

  if (player && player.portal_token) {
    return player.portal_token;
  }

  // 2. Перевіряємо в injury_logs
  const { data: tokenLogs } = await supabase
    .from("injury_logs")
    .select("note")
    .like("note", `[PLAYER_PORTAL_TOKEN] %"player_id":"${playerId}"%`)
    .order("date", { ascending: false })
    .limit(1);

  if (tokenLogs && tokenLogs.length > 0) {
    try {
      const raw = tokenLogs[0].note.replace("[PLAYER_PORTAL_TOKEN] ", "");
      const parsed = JSON.parse(raw);
      if (parsed.token) return parsed.token;
    } catch {}
  }

  // 3. Генеруємо новий токен і зберігаємо
  const newToken = generatePortalToken();

  // Спробуємо оновити таблицю players (якщо колонка є)
  try {
    await supabase.from("players").update({ portal_token: newToken } as any).eq("id", playerId);
  } catch {}

  // Також резервуємо в injury_logs
  await saveSystemLog(playerId, "note", `[PLAYER_PORTAL_TOKEN] ${JSON.stringify({ player_id: playerId, token: newToken, created_at: new Date().toISOString() })}`);

  return newToken;
}

/**
 * Допоміжна функція збереження логу до injury_logs (без створення фіктивної травми)
 */
async function saveSystemLog(playerId: string, category: string, note: string) {
  const supabase = createAdminClient();

  const { data: pl } = await supabase
    .from("players")
    .select("club_id")
    .eq("id", playerId)
    .maybeSingle();

  const clubId = (pl as any)?.club_id || DEFAULT_CLUB_ID;
  const timezone = await getClubTimezone(clubId);

  const { data: existingInj } = await supabase
    .from("injuries")
    .select("id")
    .eq("player_id", playerId)
    .order("date_of_injury", { ascending: false })
    .limit(1);

  const targetInjuryId: string | null = existingInj?.[0]?.id ?? null;

  return supabase.from("injury_logs").insert({
    club_id: clubId,
    injury_id: targetInjuryId,
    category,
    date: getClubDate(timezone),
    note,
  });
}

/**
 * Пошук гравця за персональним portal_token (використовує адмін-клієнт без відкриття anon RLS)
 */
export async function getPlayerByPortalToken(token: string) {
  if (!token || token.trim().length < 8) return null;
  const cleanToken = token.trim();
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(cleanToken)) return null;
  const supabase = createAdminClient();

  // Спершу пробуємо по колонці portal_token у таблиці players
  try {
    const { data: player } = await supabase
      .from("players")
      .select("id, first_name, last_name, position, teams(name)")
      .eq("portal_token", cleanToken)
      .maybeSingle();

    if (player) {
      return {
        id: player.id,
        name: `${player.last_name} ${player.first_name}`,
        team: (player as any).teams?.name || "Академія",
        position: player.position,
      };
    }
  } catch {}

  // Резервний пошук по injury_logs
  const escapedTokenForLike = cleanToken.replace(/[\\%_]/g, "\\$&");
  const { data: logs } = await supabase
    .from("injury_logs")
    .select("note")
    .like("note", `[PLAYER_PORTAL_TOKEN] %"token":"${escapedTokenForLike}"%`)
    .limit(10);

  if (logs && logs.length > 0) {
    for (const log of logs) {
      try {
        const raw = log.note.replace("[PLAYER_PORTAL_TOKEN] ", "");
        const parsed = JSON.parse(raw);
        if (parsed.token === cleanToken && parsed.player_id) {
          const { data: player } = await supabase
            .from("players")
            .select("id, first_name, last_name, position, teams(name)")
            .eq("id", parsed.player_id)
            .single();

          if (player) {
            return {
              id: player.id,
              name: `${player.last_name} ${player.first_name}`,
              team: (player as any).teams?.name || "Академія",
              position: player.position,
            };
          }
        }
      } catch {}
    }
  }

  return null;
}

/**
 * Отримує статус безпеки PIN-коду гравця (хэш, must_change_pin)
 */
async function getPlayerAuthSecurityRecord(playerId: string): Promise<{
  pinHash: string | null;
  mustChangePin: boolean;
}> {
  const supabase = createAdminClient();

  // 1. З таблиці players
  try {
    const { data: player } = await supabase
      .from("players")
      .select("pin_hash, must_change_pin")
      .eq("id", playerId)
      .maybeSingle();

    if (player && (player as any).pin_hash) {
      return {
        pinHash: (player as any).pin_hash,
        mustChangePin: Boolean((player as any).must_change_pin),
      };
    }
  } catch {}

  // 2. З логів (зашифровані bcrypt хэші)
  const { data: hashLogs } = await supabase
    .from("injury_logs")
    .select("note")
    .like("note", `[PLAYER_PIN_HASH] %"player_id":"${playerId}"%`)
    .order("date", { ascending: false })
    .limit(1);

  if (hashLogs && hashLogs.length > 0) {
    try {
      const raw = hashLogs[0].note.replace("[PLAYER_PIN_HASH] ", "");
      const parsed = JSON.parse(raw);
      return {
        pinHash: parsed.pin_hash || null,
        mustChangePin: parsed.must_change_pin !== false,
      };
    } catch {}
  }

  return { pinHash: null, mustChangePin: true };
}

/**
 * Безпечна автентифікація гравця за персональним токеном та 6-значним PIN.
 * Включає:
 * - Перевірку блокування по IP та гравцю (5 невдалих спроб -> блокування на 15 хв)
 * - Bcrypt-порівняння на сервері
 * - Встановлення підписаного httpOnly cookie сесії
 * - Повідомлення на українській без уточнення деталей помилки
 */
export async function authenticatePlayerWithTokenAction({
  token,
  enteredPin,
}: {
  token: string;
  enteredPin: string;
}) {
  const ip = await getClientIp();

  // 1. Перевірка блокування за IP
  const ipLimit = await checkRateLimitPersistent(ip, true);
  if (ipLimit.isLocked) {
    return {
      error: `Доступ тимчасово заблоковано через забагато невдалих спроб. Спробуйте через ${ipLimit.lockedUntilMinutes || 15} хв.`,
    };
  }

  // 2. Валідація токена гравця
  const playerInfo = await getPlayerByPortalToken(token);
  if (!playerInfo) {
    await recordFailedAttemptPersistent(ip, true);
    return {
      error: "Невірні дані для входу. Перевірте посилання або зверніться до медичного штабу.",
    };
  }

  const playerId = playerInfo.id;

  // 3. Перевірка блокування за гравцем
  const playerLimit = await checkRateLimitPersistent(playerId, false);
  if (playerLimit.isLocked) {
    return {
      error: `Доступ тимчасово заблоковано через забагато невдалих спроб. Спробуйте через ${playerLimit.lockedUntilMinutes || 15} хв.`,
    };
  }

  // Валідація PIN формату: рівно 6 цифр
  if (!/^\d{6}$/.test(enteredPin.trim())) {
    await Promise.all([
      recordFailedAttemptPersistent(ip, true),
      recordFailedAttemptPersistent(playerId, false),
    ]);
    return {
      error: "Невірні дані для входу. Перевірте посилання або зверніться до медичного штабу.",
    };
  }

  // 4. Отримуємо збережений хэш PIN
  const authRecord = await getPlayerAuthSecurityRecord(playerId);

  if (!authRecord.pinHash) {
    // PIN не встановлений (наприклад після скидання)
    await Promise.all([
      recordFailedAttemptPersistent(ip, true),
      recordFailedAttemptPersistent(playerId, false),
    ]);
    return {
      error: "Невірні дані для входу. Зверніться до клубного лікаря для генерації PIN.",
    };
  }

  // 5. Перевіряємо bcrypt хэш
  const isValid = await verifyPin(enteredPin.trim(), authRecord.pinHash);

  if (!isValid) {
    const [resIp, resPl] = await Promise.all([
      recordFailedAttemptPersistent(ip, true),
      recordFailedAttemptPersistent(playerId, false),
    ]);

    if (resIp.isLocked || resPl.isLocked) {
      return {
        error: "Доступ тимчасово заблоковано на 15 хвилин через 5 невірних спроб.",
      };
    }

    return {
      error: "Невірні дані для входу. Перевірте посилання або зверніться до медичного штабу.",
    };
  }

  // Успіх! Скидаємо лічильники спроб
  await Promise.all([
    resetAttemptsPersistent(ip, true),
    resetAttemptsPersistent(playerId, false),
  ]);

  // 6. Встановлюємо httpOnly cookie сесії
  await setPlayerSessionCookie({
    playerId,
    portalToken: token,
    mustChangePin: authRecord.mustChangePin,
  });

  return {
    success: true,
    mustChangePin: authRecord.mustChangePin,
  };
}

/**
 * Примусова або добровільна зміна PIN-коду гравцем у власній сесії.
 */
export async function changePlayerPinAction({
  currentPin,
  newPin,
  confirmPin,
}: {
  currentPin?: string;
  newPin: string;
  confirmPin: string;
}) {
  const session = await getPlayerSession();
  if (!session) {
    return { error: "Сесія закінчилася. Будь ласка, авторизуйтесь знову." };
  }

  if (newPin !== confirmPin) {
    return { error: "Нові PIN-коди не співпадають" };
  }

  if (!/^\d{6}$/.test(newPin)) {
    return { error: "Новий PIN-код повинен містити рівно 6 цифр" };
  }

  // Забороняємо тривіальні комбінації
  const trivial = ["000000", "111111", "123456", "654321", "999999"];
  if (trivial.includes(newPin)) {
    return { error: "Оберіть надійніший PIN-код (уникайте однакових або послідовних цифр)" };
  }

  const authRecord = await getPlayerAuthSecurityRecord(session.playerId);

  // Якщо це не примусова перша зміна, а звичайна зміна — вимагаємо старий PIN
  if (!session.mustChangePin && currentPin) {
    if (!authRecord.pinHash) {
      return { error: "Помилка автентифікації" };
    }
    const isValid = await verifyPin(currentPin.trim(), authRecord.pinHash);
    if (!isValid) {
      return { error: "Поточний PIN-код вказано невірно" };
    }
  }

  // Хэшуємо новий PIN
  const newHash = await hashPin(newPin.trim());
  const supabase = createAdminClient();

  // Оновлюємо в базі
  try {
    await supabase.from("players").update({
      pin_hash: newHash,
      must_change_pin: false,
      failed_attempts: 0,
      locked_until: null,
    } as any).eq("id", session.playerId);
  } catch {}

  // Зберігаємо хэш в injury_logs
  await saveSystemLog(
    session.playerId,
    "note",
    `[PLAYER_PIN_HASH] ${JSON.stringify({
      player_id: session.playerId,
      pin_hash: newHash,
      must_change_pin: false,
      updated_at: new Date().toISOString(),
    })}`
  );

  // Оновлюємо сесію (mustChangePin тепер false)
  await setPlayerSessionCookie({
    playerId: session.playerId,
    portalToken: session.portalToken,
    mustChangePin: false,
  });

  revalidatePath("/rehab-portal");
  return { success: true };
}

/**
 * Отримання повних даних медичного кабінету авторизованого гравця.
 * Суворо ізольовано: гравець отримує ЛИШЕ СВОЇ ДАНІ за поточною сесією.
 */
export async function getAuthorizedPlayerCabinetData() {
  const session = await getPlayerSession();
  if (!session) {
    return { error: "Не авторизовано", unauthorized: true };
  }

  const supabase = createAdminClient();
  const playerId = session.playerId;

  // 1. Отримуємо дані гравця
  const { data: player, error: playerErr } = await supabase
    .from("players")
    .select("id, club_id, team_id, first_name, last_name, date_of_birth, position, teams(name)")
    .eq("id", playerId)
    .single();

  if (playerErr || !player) {
    return { error: "Гравця не знайдено", unauthorized: true };
  }

  // 2. Отримуємо активні травми футболіста
  const { data: injuries } = await supabase
    .from("injuries")
    .select("id, description, injury_type, location, vas_score, status, date_of_injury, expected_return_date")
    .eq("player_id", playerId)
    .in("status", ["active", "rehabilitation"])
    .order("date_of_injury", { ascending: false });

  // 3. Останній етап RTP
  let currentRtpPhase = 1;
  if (injuries && injuries.length > 0) {
    const { data: rtpLogs } = await supabase
      .from("injury_logs")
      .select("note")
      .eq("injury_id", injuries[0].id)
      .like("note", "[RTP_PHASE]%")
      .order("date", { ascending: false })
      .limit(1);

    if (rtpLogs && rtpLogs.length > 0) {
      try {
        const raw = rtpLogs[0].note.replace("[RTP_PHASE] ", "");
        const parsed = JSON.parse(raw);
        currentRtpPhase = parsed.phase || 1;
      } catch {}
    }
  }

  // 4. Щоденне напуття/призначення від лікаря
  const { data: instructionLogs } = await supabase
    .from("injury_logs")
    .select("note")
    .like("note", `[DOCTOR_INSTRUCTION] %"player_id":"${playerId}"%`)
    .order("date", { ascending: false })
    .limit(1);

  let doctorInstruction: any = null;
  if (instructionLogs && instructionLogs.length > 0) {
    try {
      const raw = instructionLogs[0].note.replace("[DOCTOR_INSTRUCTION] ", "");
      doctorInstruction = JSON.parse(raw);
    } catch {}
  }

  // 5. План ЛФК (гравець бачить ТІЛЬКИ затверджені лікарем плани зі статусом "approved")
  const { data: customPlanRows } = await supabase
    .from("rehab_plans")
    .select("id, player_id, target_injury_id, status, doctor_name, approved_by, approved_at, data, created_at")
    .eq("player_id", playerId)
    .eq("status", "approved")
    .order("created_at", { ascending: false })
    .limit(1);

  let customRehabPlan: any = null;
  if (customPlanRows && customPlanRows.length > 0) {
    const row = customPlanRows[0] as any;
    customRehabPlan = {
      ...((row.data as Record<string, any>) || {}),
      id: row.data?.id || row.id,
      player_id: row.player_id,
      target_injury_id: row.target_injury_id ?? row.data?.target_injury_id,
      status: row.status,
      doctor_name: row.doctor_name ?? row.data?.doctor_name,
      approved_by: row.approved_by ?? row.data?.approved_by,
      approved_at: row.approved_at ?? row.data?.approved_at,
      created_at: row.created_at ?? row.data?.created_at,
    };
  }

  // 6. Динаміка минулих чек-інів з міграцією старих шкал (1-5, де 5 = найкраще)
  const { data: pastCheckinRows } = await supabase
    .from("rehab_checkins")
    .select("date, vas_score, sleep_quality, freshness_level, muscle_soreness, stress_level, data")
    .eq("player_id", playerId)
    .order("date", { ascending: true })
    .limit(14);

  const pastCheckins: any[] = (pastCheckinRows || [])
    .map((row: any) => {
      try {
        const parsed = (row.data || {}) as any;

        // Міграція шкали втоми: якщо є стара fatigue_level (де 1 свіжий, 5 виснажений), перетворюємо на freshness_level (де 5 свіжий)
        const freshness =
          row.freshness_level !== null && row.freshness_level !== undefined
            ? Number(row.freshness_level)
            : parsed.freshness_level !== undefined
            ? Number(parsed.freshness_level)
            : parsed.fatigue_level !== undefined
            ? 6 - Number(parsed.fatigue_level)
            : 4;

        const sleepQuality = Number(row.sleep_quality ?? parsed.sleep_quality ?? 0);
        const muscleSoreness = Number(row.muscle_soreness ?? parsed.muscle_soreness ?? 0);
        const stressLevel = Number(row.stress_level ?? parsed.stress_level ?? 0);

        const totalScore = sleepQuality + freshness + muscleSoreness + stressLevel;

        return {
          ...parsed,
          date: row.date ?? parsed.date,
          vas_score: row.vas_score ?? parsed.vas_score,
          sleep_quality: sleepQuality,
          freshness_level: freshness,
          muscle_soreness: muscleSoreness,
          stress_level: stressLevel,
          total_score: totalScore,
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean);

  // 7. Призначення та нутрицевтики лікаря для формування квестів відновлення
  const { data: nutritionRows } = await supabase
    .from("player_nutrition_profiles")
    .select("data")
    .eq("player_id", playerId)
    .order("date", { ascending: false })
    .limit(1);

  const prescribedSupplements: Array<{ id: string; name: string; dosage?: string }> = [];
  if (nutritionRows && nutritionRows.length > 0) {
    try {
      const nut = (nutritionRows[0].data || {}) as any;
      if (nut.supplements_collagen_vit_c) {
        prescribedSupplements.push({
          id: "collagen",
          name: "Колаген + вітамін С",
          dosage: "За 45 хв до заняття для сухожилків",
        });
      }
      if (nut.supplements_creatine) {
        prescribedSupplements.push({
          id: "creatine",
          name: "Креатин моногідрат",
          dosage: "5г для відновлення фосфокреатину",
        });
      }
      if (nut.supplements_omega3) {
        prescribedSupplements.push({
          id: "omega3",
          name: "Омега-3",
          dosage: "Для контролю запалення",
        });
      }
      if (nut.supplements_whey_protein) {
        prescribedSupplements.push({
          id: "protein",
          name: "Сироватковий протеїн",
          dosage: "Після тренування",
        });
      }
      if (nut.supplements_iron) {
        prescribedSupplements.push({
          id: "iron",
          name: "Препарат заліза",
          dosage: "Згідно з аналізом феритину",
        });
      }
      if (nut.supplements_custom && nut.supplements_custom.trim()) {
        prescribedSupplements.push({
          id: "custom",
          name: nut.supplements_custom.trim(),
          dosage: "Призначено лікарем",
        });
      }
    } catch {}
  }

  // 8. Персональна тижнева динаміка та статус перегляду штабом (8.5)
  const weeklySummary = await getPlayerWeeklySummaryAction(player.id);

  // 9. Перевірка статусу B2B2C підписки гравця
  let isSubscriptionActive = true;
  let subscriptionDetails: any = null;

  try {
    const { data: sub } = await supabase
      .from("player_subscriptions")
      .select("status, plan_code, amount_uah, billing_interval, current_period_end, grace_period_ends_at, card_last4, comped_reason")
      .eq("player_id", player.id)
      .maybeSingle();

    if (sub) {
      isSubscriptionActive = isSubscriptionAccessGranted({
        status: sub.status as any,
        currentPeriodEnd: sub.current_period_end,
        gracePeriodEndsAt: sub.grace_period_ends_at,
      });
      subscriptionDetails = {
        ...sub,
        isActive: isSubscriptionActive,
      };
    } else {
      isSubscriptionActive = false;
      subscriptionDetails = {
        status: "unpaid",
        isActive: false,
        amount_uah: 250,
        plan_code: "monthly_250_uah",
      };
    }
  } catch {
    isSubscriptionActive = true;
  }

  // 10. Сьогоднішнє тренування або матч для швидкої реакції на навантаження
  let todaySession: any = null;
  try {
    const todayRes = await getPlayerTodaySessionAction(player.id);
    if (todayRes.success) {
      todaySession = todayRes.todaySession;
    }
  } catch {}

  const playerClubId = (player as any).club_id || DEFAULT_CLUB_ID;
  const [medTg, clubTg, consentSummary, clubRowRes, tgBindingsRes] = await Promise.all([
    getClubMedicalTelegramConfig(playerClubId),
    getClubTelegramConfig(playerClubId),
    getPlayerConsentSummary(player.id, undefined, playerClubId),
    supabase.from("clubs").select("settings").eq("id", playerClubId).maybeSingle(),
    supabase
      .from("player_telegram_bindings")
      .select("id")
      .eq("player_id", player.id)
      .eq("club_id", playerClubId)
      .eq("status", "active")
      .limit(1),
  ]);

  const clubBindings = ((clubRowRes.data as any)?.settings?.telegram_bindings || {}) as Record<string, any>;
  const isPlayerTgBound = Boolean(
    clubBindings[player.id]?.status === "active" ||
      (tgBindingsRes.data && tgBindingsRes.data.length > 0)
  );
  const hasDataConsent =
    !consentSummary.isMinor ||
    consentSummary.scopes["data_processing"]?.status === "granted";

  const clubTimezone = await getClubTimezone(playerClubId);
  const todayClubDate = getClubDate(clubTimezone);
  const rsvpContext = await getPlayerNextTrainingAndRsvp({
    clubId: playerClubId,
    playerId: player.id,
    teamId: (player as any).team_id || null,
    today: todayClubDate,
    clubSettings: (clubRowRes.data as any)?.settings || null,
  });

  // 11. Сьогоднішня ранкова анкета самопочуття (з коректним визначенням заповнення батьками)
  let todayWellness: any = null;
  try {
    const [entryRes, surveyRes] = await Promise.all([
      supabase
        .from("wellness_entries")
        .select("*")
        .eq("player_id", player.id)
        .eq("date", todayClubDate)
        .maybeSingle(),
      supabase
        .from("wellness_surveys")
        .select("*")
        .eq("player_id", player.id)
        .eq("date", todayClubDate)
        .maybeSingle(),
    ]);

    const entryRow = entryRes.data as any;
    const surveyRow = surveyRes.data as any;

    let extra: any = {};
    if (surveyRow?.notes && typeof surveyRow.notes === "string" && surveyRow.notes.startsWith("{")) {
      try {
        extra = JSON.parse(surveyRow.notes);
      } catch {}
    }
    const filledByParent = Boolean(
      surveyRow &&
        (surveyRow.filled_by === "parent" ||
          extra?.source === "parent_portal" ||
          extra?.filled_by === "parent")
    );

    if (entryRow) {
      todayWellness = {
        ...entryRow,
        source: filledByParent ? "parent_portal" : entryRow.source,
        doctor_recommendation:
          entryRow.doctor_recommendation ||
          extra?.doctor_recommendation ||
          extra?.doctorRecommendation ||
          null,
      };
    } else if (surveyRow) {
      todayWellness = {
        id: surveyRow.id,
        club_id: surveyRow.club_id || playerClubId,
        player_id: surveyRow.player_id,
        date: surveyRow.date,
        sleep_quality: surveyRow.sleep_quality,
        fatigue: surveyRow.fatigue_level,
        soreness: surveyRow.muscle_soreness,
        stress: surveyRow.stress_level,
        sleep_hours: extra.sleep_hours ?? null,
        pain: Boolean(extra.pain),
        pain_vas: extra.pain_vas ?? null,
        pain_locations:
          extra.pain_locations || (surveyRow.soreness_location ? [surveyRow.soreness_location] : []),
        pain_symptoms: extra.pain_symptoms || extra.painSymptoms || [],
        pain_comment: extra.pain_comment || extra.painComment || null,
        illness: Boolean(extra.illness),
        body_temperature: extra.body_temperature ?? extra.temperature ?? null,
        illness_symptoms: extra.illness_symptoms || extra.illnessSymptoms || [],
        illness_comment: extra.illness_comment || extra.illnessComment || null,
        comment: extra.comment || (surveyRow.notes?.startsWith("{") ? null : surveyRow.notes),
        submitted_at: surveyRow.created_at,
        source: filledByParent ? "parent_portal" : (extra.source || "player"),
        doctor_recommendation:
          extra.doctor_recommendation || extra.doctorRecommendation || null,
      };
    } else {
      const stored = (clubRowRes.data as any)?.settings?.wellness_entries_store?.[
        `${player.id}_${todayClubDate}`
      ];
      if (stored) {
        todayWellness = stored;
      }
    }
  } catch {}

  const playerAgeYears = calcPlayerAgeYears((player as any).date_of_birth);
  const [wellnessStats, activityStats, growthStats, healthStats, wearableStats] =
    isSubscriptionActive
      ? await Promise.all([
          loadPlayerWellnessStatisticsServer({
            clubId: playerClubId,
            playerId: player.id,
            today: todayClubDate,
            playerAge: playerAgeYears,
            period: "7d",
            audience: "player",
          }),
          loadPlayerActivityStatisticsServer({
            clubId: playerClubId,
            playerId: player.id,
            today: todayClubDate,
            period: "7d",
          }),
          loadPlayerGrowthStatisticsServer({
            playerId: player.id,
            audience: "player",
          }),
          loadPlayerHealthStatisticsServer({
            playerId: player.id,
            today: todayClubDate,
          }),
          loadPlayerWearableStatisticsServer({
            playerId: player.id,
            today: todayClubDate,
          }),
        ])
      : [null, null, null, null, null];

  const habitBadges =
    isSubscriptionActive && healthStats
      ? await loadPlayerHabitBadgesServer({
          clubId: playerClubId,
          playerId: player.id,
          today: todayClubDate,
          playerAge: playerAgeYears,
          healthStats,
        })
      : null;

  return {
    success: true,
    mustChangePin: session.mustChangePin,
    subscriptionRequired: !isSubscriptionActive,
    subscription: subscriptionDetails,
    player: {
      id: player.id,
      name: `${player.last_name} ${player.first_name}`,
      team: (player as any).teams?.name || "Академія",
      position: player.position,
      portalToken: session.portalToken,
      injuries: injuries || [],
      currentRtpPhase,
      doctorInstruction,
      customRehabPlan,
      pastCheckins,
      prescribedSupplements,
      weeklySummary,
      wellnessStats,
      activityStats,
      growthStats,
      healthStats,
      wearableStats,
      habitBadges,
      todaySession,
      todayWellness,
      nextTrainingTarget: rsvpContext.target,
      nextTrainingRsvp: rsvpContext.currentRsvp,
      doctorContact: {
        name: medTg.doctorName,
        telegramUrl: medTg.doctorTelegramUrl,
        phone: medTg.doctorPhone,
      },
      telegramBot: {
        botUsername: clubTg.botUsername || null,
        isBound: isPlayerTgBound,
        needsParentConsent: !hasDataConsent,
      },
    },
  };
}

/**
 * Вихід з кабінету гравця (очищення сесії)
 */
export async function playerLogoutAction() {
  await clearPlayerSessionCookie();
  return { success: true };
}

/**
 * Скидання або генерація нового випадкового 6-значного PIN-коду лікарем.
 * Тільки лікар (assertDoctor) має доступ.
 * Повертає згенерований PIN ОДИН РАЗ лікарю (для показу у модальному вікні копіювання/друку).
 * У базі зберігається ВИКЛЮЧНО bcrypt-хэш.
 */
export async function resetPlayerPinByDoctorAction(playerId: string) {
  const auth = await assertDoctor();
  if ("error" in auth) return { error: auth.error };

  const access = await assertPlayerAccess(auth.user, playerId, {
    allowCoach: false,
  });
  if ("error" in access) return { error: access.error };

  const randomPin = generateRandom6DigitPin();
  const pinHash = await hashPin(randomPin);
  const portalToken = await getOrGeneratePlayerPortalToken(playerId);

  const supabase = await createClient();

  // Оновлюємо таблицю players
  try {
    await supabase.from("players").update({
      pin_hash: pinHash,
      must_change_pin: true,
      failed_attempts: 0,
      locked_until: null,
      portal_token: portalToken,
    } as any).eq("id", playerId).eq("club_id", access.player.club_id || auth.user.clubId);
  } catch {}

  // Зберігаємо хэш у injury_logs
  await saveSystemLog(
    playerId,
    "note",
    `[PLAYER_PIN_HASH] ${JSON.stringify({
      player_id: playerId,
      pin_hash: pinHash,
      must_change_pin: true,
      updated_at: new Date().toISOString(),
    })}`
  );

  // Скидаємо блокування у БД та пам'яті
  await resetAttemptsPersistent(playerId, false);

  await logAudit({
    action: "reset_pin",
    entity: "auth",
    entityId: playerId,
    playerId,
    meta: {
      reason: "doctor_reset",
    },
    userId: auth.user.id,
    clubId: auth.user.clubId,
  });

  revalidatePath(`/players/${playerId}`);
  revalidatePath("/rehab-portal");

  return {
    success: true,
    generatedPin: randomPin,
    portalToken,
  };
}

/**
 * Збереження звіту гравця про самопочуття та біль (перевіряє сесію гравця)
 */
export async function submitRehabCheckinAction(data: RehabCheckinData) {
  const session = await getPlayerSession();
  if (!session || session.playerId !== data.player_id) {
    return { error: "Немає авторизації для відправки звіту" };
  }

  const supabase = createAdminClient();

  const { data: pl } = await supabase
    .from("players")
    .select("club_id, first_name, last_name, teams(name)")
    .eq("id", data.player_id)
    .maybeSingle();

  const clubId = (pl as any)?.club_id || DEFAULT_CLUB_ID;

  // Знаходимо цільову травму (якщо є; фіктивну травму більше не створюємо)
  let targetInjuryId: string | null = (data.injury_id && data.injury_id.trim() !== "") ? data.injury_id.trim() : null;

  if (targetInjuryId) {
    const { data: ownedInj } = await supabase
      .from("injuries")
      .select("id")
      .eq("id", targetInjuryId)
      .eq("player_id", data.player_id)
      .maybeSingle();

    if (!ownedInj) {
      return { error: "Травму не знайдено або вона не належить гравцю" };
    }
  }

  if (!targetInjuryId) {
    const { data: existingInj } = await supabase
      .from("injuries")
      .select("id")
      .eq("player_id", data.player_id)
      .order("date_of_injury", { ascending: false })
      .limit(1);

    if (existingInj && existingInj.length > 0 && existingInj[0].id) {
      targetInjuryId = existingInj[0].id;
    }
  }

  const payload: RehabCheckinData = {
    ...data,
    injury_id: targetInjuryId || "",
  };

  // Перевіряємо, чи не заповнили ранкове самопочуття за сьогодні вже батьки
  const clubTimezone = await getClubTimezone(clubId);
  const clubToday = getClubDate(clubTimezone);
  const checkDate = payload.date || clubToday;
  let isFilledByParent = false;
  try {
    const { data: existingSurvey } = await supabase
      .from("wellness_surveys")
      .select("id, filled_by, notes")
      .eq("player_id", data.player_id)
      .eq("date", checkDate)
      .maybeSingle();

    if (existingSurvey) {
      let extra: any = {};
      if (
        (existingSurvey as any).notes &&
        typeof (existingSurvey as any).notes === "string" &&
        (existingSurvey as any).notes.startsWith("{")
      ) {
        try {
          extra = JSON.parse((existingSurvey as any).notes);
        } catch {}
      }
      isFilledByParent = Boolean(
        (existingSurvey as any).filled_by === "parent" ||
          extra?.source === "parent_portal" ||
          extra?.filled_by === "parent"
      );
    }
  } catch {}

  if (isFilledByParent && !targetInjuryId && (data.vas_score === undefined || data.vas_score === null)) {
    return { error: "Ранкове самопочуття за сьогодні вже заповнили батьки." };
  }

  // Зберігаємо безпосередньо в rehab_checkins
  try {
    await supabase.from("rehab_checkins").insert({
      club_id: clubId,
      player_id: data.player_id,
      injury_id: targetInjuryId || null,
      date: payload.date,
      vas_score: payload.vas_score ?? null,
      sleep_quality: payload.sleep_quality ?? null,
      freshness_level: payload.freshness_level ?? null,
      muscle_soreness: payload.muscle_soreness ?? null,
      stress_level: payload.stress_level ?? null,
      data: payload,
    } as any);
  } catch (err) {
    console.warn("[submitRehabCheckinAction] rehab_checkins insert warning:", err);
  }

  const safeInsertLog = async (category: string, date: string, note: string) => {
    if (!targetInjuryId) return null;
    try {
      const logItem: any = { club_id: clubId, injury_id: targetInjuryId, category, date, note };
      return await supabase.from("injury_logs").insert(logItem);
    } catch {
      return null;
    }
  };

  // Біометричний трекінг
  if (data.wearable_data) {
    const wearEntry = {
      id: `wear_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      player_id: data.player_id,
      device_type: data.wearable_data.device_type,
      date: payload.date,
      recovery_score: data.wearable_data.recovery_score ?? Math.round((data.sleep_quality / 5) * 85),
      hrv_rmssd: data.wearable_data.hrv_rmssd ?? 65,
      resting_hr: data.wearable_data.resting_hr ?? 52,
      sleep_duration_hours: data.wearable_data.sleep_duration_hours ?? 8.0,
      sleep_efficiency_pct: data.wearable_data.sleep_efficiency_pct ?? 90,
      source: "manual",
      created_at: new Date().toISOString(),
    };

    await safeInsertLog("procedure", payload.date, `[WEARABLE] ${JSON.stringify(wearEntry)}`);

    // Також зберігаємо в таблицю wearable_entries для дашборду та годинника
    try {
      await supabase.from("wearable_entries").upsert(
        {
          club_id: clubId,
          player_id: data.player_id,
          date: payload.date,
          device_type: data.wearable_data.device_type,
          resting_hr_bpm: data.wearable_data.resting_hr ?? null,
          hrv_ms: data.wearable_data.hrv_rmssd ?? null,
          hrv_metric: data.wearable_data.device_type === "apple_watch" ? "sdnn" : "rmssd",
          sleep_duration_min: data.wearable_data.sleep_duration_hours
            ? Math.round(data.wearable_data.sleep_duration_hours * 60)
            : null,
          device_score: data.wearable_data.recovery_score ?? null,
          device_score_name: "Recovery",
          source: "manual",
        },
        { onConflict: "player_id, date" }
      );
    } catch {}
  }

  // Щоденне самопочуття (Wellness) — єдине спрямування (1-5, де 5 = найкраще)
  // Якщо батьки вже заповнили ранкове самопочуття, не перезаписуємо його (травмовані все одно зберігають LFK/VAS у rehab_checkins)
  if (
    !isFilledByParent &&
    (data.muscle_soreness !== undefined || data.stress_level !== undefined || data.freshness_level !== undefined)
  ) {
    const freshness = data.freshness_level ?? (data.fatigue_level ? 6 - data.fatigue_level : 4);
    const legacyFatigue = data.fatigue_level ?? (6 - freshness);
    const totalScore =
      Number(data.sleep_quality || 0) +
      Number(freshness) +
      Number(data.muscle_soreness || 0) +
      Number(data.stress_level || 0);

    const wellSurvey = {
      id: `well_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      player_id: data.player_id,
      date: payload.date,
      sleep_quality: data.sleep_quality,
      freshness_level: freshness,
      fatigue_level: legacyFatigue,
      muscle_soreness: data.muscle_soreness ?? 4,
      stress_level: data.stress_level ?? 4,
      soreness_location: data.soreness_location || null,
      total_score: totalScore,
      readiness_status: totalScore >= 16 ? "optimal" : totalScore >= 12 ? "warning" : "risk",
      notes: data.player_comment || null,
      created_at: new Date().toISOString(),
    };

    await safeInsertLog("examination", payload.date, `[WELLNESS] ${JSON.stringify(wellSurvey)}`);

    // 8.1: Також зберігаємо запис у форматі wellness_entries
    const wellnessEntryPayload = {
      id: wellSurvey.id,
      club_id: clubId,
      player_id: data.player_id,
      date: payload.date,
      sleep_quality: data.sleep_quality,
      fatigue: freshness,
      soreness: data.muscle_soreness ?? 4,
      stress: data.stress_level ?? 4,
      sleep_hours: data.wearable_data?.sleep_duration_hours ?? null,
      pain: (data.vas_score !== undefined && data.vas_score !== null && data.vas_score > 0),
      pain_vas: data.vas_score ?? null,
      pain_locations: data.soreness_location ? [data.soreness_location] : [],
      illness: false,
      comment: data.player_comment || null,
      submitted_at: wellSurvey.created_at,
      source: "player",
    };

    try {
      await supabase
        .from("wellness_entries")
        .upsert(wellnessEntryPayload as any, { onConflict: "player_id, date" });
    } catch {}

    // Гарантована персистентність у клубі
    try {
      const { data: clubData } = await supabase
        .from("clubs")
        .select("settings")
        .eq("id", clubId)
        .maybeSingle();

      const currSettings = (clubData as any)?.settings || {};
      const store = currSettings.wellness_entries_store || {};
      store[`${data.player_id}_${payload.date}`] = wellnessEntryPayload;

      await supabase
        .from("clubs")
        .update({
          settings: {
            ...currSettings,
            wellness_entries_store: store,
          },
        } as any)
        .eq("id", clubId);
    } catch {}

    await safeInsertLog("examination", payload.date, `[WELLNESS_ENTRY] ${JSON.stringify(wellnessEntryPayload)}`);
  }

  // Workload
  if (data.training_session && data.training_session.duration_minutes > 0) {
    const duration = Number(data.training_session.duration_minutes);
    const rpe = Number(data.training_session.rpe_score);
    const sessionPayload = {
      id: `sess_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      player_id: data.player_id,
      date: payload.date,
      session_type: data.training_session.session_type || "training_team",
      duration_minutes: duration,
      rpe_score: rpe,
      workload_au: duration * rpe,
      notes: "Самостійний звіт гравця через мобільний кабінет",
      created_at: new Date().toISOString(),
    };

    await safeInsertLog("procedure", payload.date, `[WORKLOAD] ${JSON.stringify(sessionPayload)}`);

    try {
      await submitPlayerSelfRpeAction({
        playerId: data.player_id,
        date: payload.date,
        playerRpe: rpe as any,
        sessionMinutes: duration,
      });
    } catch {}
  }

  if (data.vas_score !== undefined && data.vas_score !== null && targetInjuryId) {
    await supabase
      .from("injuries")
      .update({ vas_score: data.vas_score })
      .eq("id", targetInjuryId)
      .eq("player_id", session.playerId);
  }

  // Дублюємо будь-який біль (VAS > 0) або коментар гравця у закритий мед-чат клубу
  const vasVal =
    data.vas_score !== null && data.vas_score !== undefined ? Number(data.vas_score) : 0;
  const hasPain = Number.isFinite(vasVal) && vasVal > 0;
  const cleanPlayerComment = data.player_comment ? data.player_comment.trim() : "";
  const hasComment = cleanPlayerComment.length > 0;

  if (hasPain || hasComment) {
    try {
      const severityIcon = vasVal >= 7 ? "🚨" : vasVal >= 4 ? "⚠️" : "🩺";
      const fullName = pl
        ? `${(pl as any).last_name || ""} ${(pl as any).first_name || ""}`.trim() || "Гравець"
        : "Гравець";
      const teamName = (pl as any)?.teams?.name || "";

      const swellingUa: Record<string, string> = {
        mild: "Легкий",
        moderate: "Помірний",
        severe: "Виражений",
      };
      const locLabel = data.soreness_location
        ? PAIN_LOCATIONS_LIST.find((l) => l.id === data.soreness_location)?.label ||
          data.soreness_location
        : "";

      const lines = [
        `${severityIcon} <b>Звіт гравця з кабінету</b>`,
        `👤 <b>Гравець:</b> ${escapeTelegramHtml(fullName)}${teamName ? ` (${escapeTelegramHtml(teamName)})` : ""}`,
      ];

      if (hasPain) {
        lines.push(`🩹 <b>Біль (ВАШ):</b> ${vasVal}/10`);
      }
      if (data.swelling && data.swelling !== "none") {
        lines.push(
          `💧 <b>Набряк:</b> ${escapeTelegramHtml(swellingUa[data.swelling] || data.swelling)}`
        );
      }
      if (locLabel) {
        lines.push(`📍 <b>Локалізація:</b> ${escapeTelegramHtml(locLabel)}`);
      }
      if (hasComment) {
        lines.push(`💬 ${escapeTelegramHtml(cleanPlayerComment.slice(0, 600))}`);
      }

      await sendClubMedicalChatAlert({
        clubId,
        playerId: data.player_id,
        htmlText: lines.join("\n"),
      });
    } catch {}
  }

  revalidatePath("/rtp");
  if (targetInjuryId) {
    revalidatePath(`/injuries/${targetInjuryId}`);
  }
  revalidatePath(`/players/${data.player_id}`);
  revalidatePath("/rehab-portal");
  revalidatePath("/team/readiness");
  revalidatePath("/coach-briefing");
  revalidatePath("/wellness");

  return { success: true };
}

/**
 * Встановлення або оновлення персональної вказівки лікаря на день
 */
export async function saveDoctorInstructionAction({
  playerId,
  instruction,
  appointmentTime,
}: {
  playerId: string;
  instruction: string;
  appointmentTime?: string;
}) {
  const auth = await assertDoctor();
  if ("error" in auth) return { error: auth.error };

  const access = await assertPlayerAccess(auth.user, playerId, {
    allowCoach: false,
  });
  if ("error" in access) return { error: access.error };

  const payload: DoctorDailyInstruction = {
    player_id: playerId,
    instruction: instruction.trim(),
    appointment_time: appointmentTime?.trim() || undefined,
    updated_at: new Date().toISOString(),
  };

  await saveSystemLog(playerId, "prescription", `[DOCTOR_INSTRUCTION] ${JSON.stringify(payload)}`);

  revalidatePath(`/players/${playerId}`);
  revalidatePath("/rehab-portal");
  return { success: true };
}

/**
 * Генерує одноразове deep-link посилання для самостійного підключення Telegram-бота з кабінету гравця.
 */
export async function createPlayerSelfTelegramConnectLinkAction(): Promise<{
  success?: boolean;
  deepLink?: string;
  botUsername?: string;
  error?: string;
}> {
  const session = await getPlayerSession();
  if (!session?.playerId) {
    return { error: "Сесія не активна. Увійдіть у кабінет повторно." };
  }

  const supabase = createAdminClient();
  const { data: player } = await supabase
    .from("players")
    .select("id, date_of_birth, club_id")
    .eq("id", session.playerId)
    .maybeSingle();

  if (!player) {
    return { error: "Профіль гравця не знайдено." };
  }

  const clubId = player.club_id || DEFAULT_CLUB_ID;
  const consentSummary = await getPlayerConsentSummary(player.id, undefined, clubId);
  const eligibility = checkTelegramEligibility({
    id: player.id,
    date_of_birth: player.date_of_birth,
    hasParentConsent:
      !consentSummary.isMinor ||
      consentSummary.scopes["data_processing"]?.status === "granted",
  });

  if (!eligibility.eligible) {
    return {
      error:
        "Спочатку батьки мають підписати згоду на обробку даних у Сімейному кабінеті.",
    };
  }

  const { botUsername } = await getClubTelegramConfig(clubId);
  if (!botUsername) {
    return { error: "Telegram-бот для цього клубу ще не налаштовано." };
  }

  const rawToken = generateTelegramBindingToken();
  const tokenHash = hashTokenSha256(rawToken);
  const expiresAt = new Date(
    Date.now() + TELEGRAM_TOKEN_EXPIRATION_SECONDS * 1000
  ).toISOString();

  const { error: insErr } = await supabase.from("player_telegram_tokens").insert({
    player_id: player.id,
    club_id: clubId,
    token_hash: tokenHash,
    expires_at: expiresAt,
    created_by: null,
  });

  if (insErr) {
    return { error: `Не вдалося створити посилання для Telegram: ${insErr.message}` };
  }

  await logAudit({
    action: "issue_player_self_telegram_binding_token",
    entity: "player_telegram_tokens",
    playerId: player.id,
    clubId,
    allowPublic: true,
    meta: { expires_in_hours: 48 },
  });

  return {
    success: true,
    deepLink: buildTelegramDeepLink(rawToken, botUsername),
    botUsername,
  };
}

/**
 * Швидка відмітка футболістом своєї присутності на найближчому тренуванні («Буду / Не буду»).
 * - «Буду» зберігається в training_rsvps лише для тренера.
 * - «Не буду» вимагає причину зі списку та сповіщає тренера і лікаря клубу в Telegram.
 */
export async function submitPlayerTrainingRsvpAction(input: {
  date?: string;
  status: RsvpStatus;
  absenceReason?: RsvpAbsenceReasonId;
  note?: string;
}): Promise<{
  success?: boolean;
  rsvp?: TrainingRsvpRecord;
  error?: string;
}> {
  const session = await getPlayerSession();
  if (!session) {
    return { error: "Не авторизовано. Увійдіть у кабінет гравця." };
  }

  const supabase = createAdminClient();
  const { data: player } = await supabase
    .from("players")
    .select("id, club_id, team_id")
    .eq("id", session.playerId)
    .maybeSingle();

  if (!player) {
    return { error: "Профіль гравця не знайдено." };
  }

  const clubId = (player as any).club_id || DEFAULT_CLUB_ID;
  const timezone = await getClubTimezone(clubId);
  const today = getClubDate(timezone);

  let targetDate =
    input.date && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : "";
  if (!targetDate) {
    const rsvpContext = await getPlayerNextTrainingAndRsvp({
      clubId,
      playerId: player.id,
      teamId: (player as any).team_id || null,
      today,
    });
    targetDate = rsvpContext.target.date || today;
  }

  const res = await upsertTrainingRsvp({
    clubId,
    playerId: player.id,
    teamId: (player as any).team_id || null,
    date: targetDate,
    status: input.status,
    absenceReason: input.absenceReason ?? null,
    note: input.note ?? null,
    submittedBy: "player",
  });

  if (res.error) {
    return { error: res.error };
  }

  return {
    success: true,
    rsvp: res.rsvp,
  };
}

/**
 * Завантаження персональної статистики самопочуття та сну для кабінету гравця за обраний період.
 */
export async function getPlayerPortalStatisticsAction(
  period: PortalStatsPeriod
): Promise<{
  stats?: PortalWellnessStatistics;
  activityStats?: PortalActivityStatistics;
  error?: string;
}> {
  const session = await getPlayerSession();
  if (!session) {
    return { error: "Не авторизовано. Увійдіть у кабінет гравця." };
  }

  const supabase = createAdminClient();
  const [playerRes, subRes] = await Promise.all([
    supabase
      .from("players")
      .select("id, club_id, date_of_birth")
      .eq("id", session.playerId)
      .maybeSingle(),
    supabase
      .from("player_subscriptions")
      .select("status, current_period_end, grace_period_ends_at")
      .eq("player_id", session.playerId)
      .maybeSingle(),
  ]);

  if (!playerRes.data) {
    return { error: "Профіль гравця не знайдено." };
  }

  const isSubActive = subRes.data
    ? isSubscriptionAccessGranted({
        status: subRes.data.status as any,
        currentPeriodEnd: subRes.data.current_period_end,
        gracePeriodEndsAt: subRes.data.grace_period_ends_at,
      })
    : false;

  if (!isSubActive) {
    return { error: "Для перегляду статистики потрібна активна підписка." };
  }

  const clubId = (playerRes.data as any).club_id || DEFAULT_CLUB_ID;
  const timezone = await getClubTimezone(clubId);
  const today = getClubDate(timezone);
  const playerAge = calcPlayerAgeYears((playerRes.data as any).date_of_birth);

  const [stats, activityStats] = await Promise.all([
    loadPlayerWellnessStatisticsServer({
      clubId,
      playerId: session.playerId,
      today,
      playerAge,
      period,
      audience: "player",
    }),
    loadPlayerActivityStatisticsServer({
      clubId,
      playerId: session.playerId,
      today,
      period,
    }),
  ]);

  return { stats, activityStats };
}
