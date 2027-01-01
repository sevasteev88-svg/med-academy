"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/utils/supabase/admin";
import {
  assertAuth,
  assertDoctor,
  assertPlayerAccess,
  isCoach,
  DEFAULT_CLUB_ID,
} from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { getClubDate, getClubTimezone } from "@/lib/club-timezone";
import {
  normalizeRestrictionTags,
  pickActiveRestrictionForDate,
  sanitizeRestrictionForCoach,
  type CoachRestrictionStatus,
  type CoachRestrictionTagId,
  type PlayerCoachRestriction,
} from "@/lib/coach-restrictions";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isMissingRestrictionsTableError(err: any): boolean {
  const msg = String(err?.message || "").toLowerCase();
  const code = String(err?.code || "");
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("player_coach_restrictions")
  );
}

function mapRestrictionRow(row: any): PlayerCoachRestriction {
  return {
    id: String(row.id),
    club_id: String(row.club_id),
    player_id: String(row.player_id),
    injury_id: row.injury_id ? String(row.injury_id) : null,
    status: (row.status as CoachRestrictionStatus) || "yellow",
    restriction_tags: normalizeRestrictionTags(row.restriction_tags),
    max_minutes:
      row.max_minutes !== null && row.max_minutes !== undefined
        ? Number(row.max_minutes)
        : null,
    coach_note: row.coach_note ? String(row.coach_note) : null,
    clinical_reason: row.clinical_reason ? String(row.clinical_reason) : null,
    valid_from: String(row.valid_from),
    valid_until: row.valid_until ? String(row.valid_until) : null,
    is_active: Boolean(row.is_active),
    set_by: row.set_by ? String(row.set_by) : null,
    set_by_name: row.set_by_name ? String(row.set_by_name) : null,
    created_at: row.created_at ? String(row.created_at) : null,
    updated_at: row.updated_at ? String(row.updated_at) : null,
  };
}

/**
 * Завантажує активні обмеження гравців клубу на конкретну дату.
 * Безпечно падає на fallback у clubs.settings.coach_restrictions_store,
 * якщо міграція player_coach_restrictions ще не застосована в БД.
 */
export async function loadActiveCoachRestrictionsMap(params: {
  clubId: string;
  playerIds?: string[];
  targetDate: string;
  forCoach?: boolean;
}): Promise<Map<string, PlayerCoachRestriction>> {
  const result = new Map<string, PlayerCoachRestriction>();
  const { clubId, playerIds, targetDate, forCoach = false } = params;
  if (!clubId) return result;
  if (playerIds && playerIds.length === 0) return result;

  const supabase = createAdminClient();
  const grouped = new Map<string, PlayerCoachRestriction[]>();

  try {
    let q = supabase
      .from("player_coach_restrictions")
      .select("*")
      .eq("club_id", clubId)
      .eq("is_active", true)
      .order("valid_from", { ascending: false })
      .order("created_at", { ascending: false });

    if (playerIds && playerIds.length > 0) {
      q = q.in("player_id", playerIds);
    }

    const { data, error } = await q;
    if (!error && data) {
      for (const row of data) {
        const mapped = mapRestrictionRow(row);
        const list = grouped.get(mapped.player_id) || [];
        list.push(mapped);
        grouped.set(mapped.player_id, list);
      }
    } else if (error && isMissingRestrictionsTableError(error)) {
      const { data: clubRow } = await supabase
        .from("clubs")
        .select("settings")
        .eq("id", clubId)
        .maybeSingle();

      const store = ((clubRow as any)?.settings?.coach_restrictions_store || {}) as Record<
        string,
        any
      >;
      for (const raw of Object.values(store)) {
        if (!raw || !raw.player_id) continue;
        if (playerIds && !playerIds.includes(String(raw.player_id))) continue;
        const mapped = mapRestrictionRow(raw);
        const list = grouped.get(mapped.player_id) || [];
        list.push(mapped);
        grouped.set(mapped.player_id, list);
      }
    }
  } catch {}

  for (const [pid, list] of grouped.entries()) {
    const active = pickActiveRestrictionForDate(list, targetDate);
    if (active) {
      result.set(pid, forCoach ? sanitizeRestrictionForCoach(active)! : active);
    }
  }

  return result;
}

/**
 * Отримує активне обмеження для конкретного гравця (для картки травми або модалки).
 */
export async function getPlayerActiveCoachRestrictionAction(
  playerId: string,
  targetDate?: string
): Promise<{ restriction: PlayerCoachRestriction | null; error?: string }> {
  if (!playerId) return { restriction: null, error: "Не вказано гравця" };

  const authRes = await assertAuth();
  if ("error" in authRes) {
    return { restriction: null, error: authRes.error };
  }

  const access = await assertPlayerAccess(authRes.user, playerId, { allowCoach: true });
  if ("error" in access) {
    return { restriction: null, error: access.error };
  }

  const clubId = access.player.club_id || authRes.user.clubId || DEFAULT_CLUB_ID;
  const tz = await getClubTimezone(clubId);
  const dateStr = targetDate && DATE_PATTERN.test(targetDate) ? targetDate : getClubDate(tz);

  const map = await loadActiveCoachRestrictionsMap({
    clubId,
    playerIds: [playerId],
    targetDate: dateStr,
    forCoach: isCoach(authRes.user.role),
  });

  return { restriction: map.get(playerId) ?? null };
}

export interface UpsertCoachRestrictionInput {
  playerId: string;
  injuryId?: string | null;
  status: CoachRestrictionStatus;
  restrictionTags: CoachRestrictionTagId[] | string[];
  maxMinutes: number | null;
  coachNote?: string | null;
  clinicalReason?: string | null;
  validFrom?: string | null;
  /** null означає «до зняття лікарем» */
  validUntil?: string | null;
}

/**
 * Встановлення або оновлення тренувальних обмежень лікарем для тренера.
 * Доступно виключно ролям doctor та admin.
 */
export async function upsertPlayerCoachRestrictionAction(
  input: UpsertCoachRestrictionInput
): Promise<{
  success: boolean;
  restriction?: PlayerCoachRestriction;
  error?: string;
}> {
  const authRes = await assertDoctor();
  if ("error" in authRes) {
    return { success: false, error: authRes.error };
  }

  const { user } = authRes;
  const access = await assertPlayerAccess(user, input.playerId, { allowCoach: false });
  if ("error" in access) {
    return { success: false, error: access.error };
  }

  if (!["green", "yellow", "red"].includes(input.status)) {
    return { success: false, error: "Некоректний статус світлофора" };
  }

  const clubId = access.player.club_id || user.clubId || DEFAULT_CLUB_ID;
  const tz = await getClubTimezone(clubId);
  const today = getClubDate(tz);

  const validFrom =
    input.validFrom && DATE_PATTERN.test(input.validFrom) ? input.validFrom : today;
  const validUntil =
    input.validUntil && DATE_PATTERN.test(input.validUntil) ? input.validUntil : null;

  if (validUntil && validUntil < validFrom) {
    return {
      success: false,
      error: "Дата завершення дії не може бути раніше дати початку",
    };
  }

  const maxMinutes =
    input.maxMinutes !== null && input.maxMinutes !== undefined
      ? Math.max(0, Math.min(120, Math.round(Number(input.maxMinutes))))
      : null;

  const cleanTags = normalizeRestrictionTags(input.restrictionTags);
  const coachNote = input.coachNote?.trim() ? input.coachNote.trim() : null;
  const clinicalReason = input.clinicalReason?.trim() ? input.clinicalReason.trim() : null;

  const supabase = createAdminClient();
  const nowIso = new Date().toISOString();
  const setByName = user.fullName || "Лікар клубу";

  let saved: PlayerCoachRestriction | null = null;

  const { error: deactivateErr } = await supabase
    .from("player_coach_restrictions")
    .update({
      is_active: false,
      cleared_at: nowIso,
      cleared_by: user.id,
      updated_at: nowIso,
    } as any)
    .eq("club_id", clubId)
    .eq("player_id", input.playerId)
    .eq("is_active", true);

  if (!deactivateErr) {
    const { data: inserted, error: insertErr } = await supabase
      .from("player_coach_restrictions")
      .insert({
        club_id: clubId,
        player_id: input.playerId,
        injury_id: input.injuryId || null,
        status: input.status,
        restriction_tags: cleanTags,
        max_minutes: maxMinutes,
        coach_note: coachNote,
        clinical_reason: clinicalReason,
        valid_from: validFrom,
        valid_until: validUntil,
        is_active: true,
        set_by: user.id,
        set_by_name: setByName,
        updated_at: nowIso,
      } as any)
      .select("*")
      .single();

    if (insertErr) {
      return { success: false, error: insertErr.message };
    }
    saved = mapRestrictionRow(inserted);
  } else if (isMissingRestrictionsTableError(deactivateErr)) {
    const fallbackId = `crestr_${input.playerId}_${Date.now()}`;
    const fallbackRecord: PlayerCoachRestriction = {
      id: fallbackId,
      club_id: clubId,
      player_id: input.playerId,
      injury_id: input.injuryId || null,
      status: input.status,
      restriction_tags: cleanTags,
      max_minutes: maxMinutes,
      coach_note: coachNote,
      clinical_reason: clinicalReason,
      valid_from: validFrom,
      valid_until: validUntil,
      is_active: true,
      set_by: user.id,
      set_by_name: setByName,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const { data: clubRow } = await supabase
      .from("clubs")
      .select("settings")
      .eq("id", clubId)
      .maybeSingle();

    const currSettings = ((clubRow as any)?.settings || {}) as Record<string, any>;
    const store = { ...(currSettings.coach_restrictions_store || {}) };
    store[input.playerId] = fallbackRecord;

    const { error: updClubErr } = await supabase
      .from("clubs")
      .update({
        settings: {
          ...currSettings,
          coach_restrictions_store: store,
        },
      } as any)
      .eq("id", clubId);

    if (updClubErr) {
      return { success: false, error: updClubErr.message };
    }
    saved = fallbackRecord;
  } else {
    return { success: false, error: deactivateErr.message };
  }

  await logAudit({
    action: "upsert_coach_restriction",
    entity: "player_coach_restrictions",
    entityId: saved.id,
    playerId: input.playerId,
    clubId,
    userId: user.id,
    meta: {
      status: input.status,
      tagsCount: cleanTags.length,
      maxMinutes,
      validFrom,
      validUntil,
    },
  });

  revalidatePath("/coach-briefing");
  revalidatePath("/team/readiness");
  revalidatePath("/availability");
  revalidatePath("/injuries");
  revalidatePath(`/players/${input.playerId}`);
  if (input.injuryId) {
    revalidatePath(`/injuries/${input.injuryId}`);
  }
  revalidatePath("/");

  return { success: true, restriction: saved };
}

/**
 * Дострокове зняття активного обмеження лікарем.
 */
export async function clearPlayerCoachRestrictionAction(input: {
  playerId: string;
  injuryId?: string | null;
}): Promise<{ success: boolean; error?: string }> {
  const authRes = await assertDoctor();
  if ("error" in authRes) {
    return { success: false, error: authRes.error };
  }

  const { user } = authRes;
  const access = await assertPlayerAccess(user, input.playerId, { allowCoach: false });
  if ("error" in access) {
    return { success: false, error: access.error };
  }

  const clubId = access.player.club_id || user.clubId || DEFAULT_CLUB_ID;
  const supabase = createAdminClient();
  const nowIso = new Date().toISOString();

  const { error: clearErr } = await supabase
    .from("player_coach_restrictions")
    .update({
      is_active: false,
      cleared_at: nowIso,
      cleared_by: user.id,
      updated_at: nowIso,
    } as any)
    .eq("club_id", clubId)
    .eq("player_id", input.playerId)
    .eq("is_active", true);

  if (clearErr && !isMissingRestrictionsTableError(clearErr)) {
    return { success: false, error: clearErr.message };
  }

  // Також очищаємо можливий fallback-запис у settings
  try {
    const { data: clubRow } = await supabase
      .from("clubs")
      .select("settings")
      .eq("id", clubId)
      .maybeSingle();

    const currSettings = ((clubRow as any)?.settings || {}) as Record<string, any>;
    if (currSettings.coach_restrictions_store?.[input.playerId]) {
      const store = { ...currSettings.coach_restrictions_store };
      delete store[input.playerId];
      await supabase
        .from("clubs")
        .update({
          settings: {
            ...currSettings,
            coach_restrictions_store: store,
          },
        } as any)
        .eq("id", clubId);
    }
  } catch {}

  await logAudit({
    action: "clear_coach_restriction",
    entity: "player_coach_restrictions",
    entityId: input.playerId,
    playerId: input.playerId,
    clubId,
    userId: user.id,
  });

  revalidatePath("/coach-briefing");
  revalidatePath("/team/readiness");
  revalidatePath("/availability");
  revalidatePath("/injuries");
  revalidatePath(`/players/${input.playerId}`);
  if (input.injuryId) {
    revalidatePath(`/injuries/${input.injuryId}`);
  }
  revalidatePath("/");

  return { success: true };
}
