-- ==============================================================================
-- Migration: 20261220120000_coach_restrictions_and_vas_progress.sql
-- Description: Етап 1 — «Перекладач» лікар ↔ тренер:
--              1) Фіксація початкового болю initial_vas_score у public.injuries
--                 (для чесної динаміки ВАШ строго з оглядів лікаря);
--              2) Таблиця public.player_coach_restrictions для структурованих
--                 обмежень на тренування зі строком дії (до дати або до зняття);
--              3) Захищені представлення (SECURITY BARRIER) для ролі тренера:
--                 coach_player_restrictions_view та coach_active_cases_summary_view.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. ПОЧАТКОВИЙ ВАШ (initial_vas_score) У ТАБЛИЦІ injuries
-- ------------------------------------------------------------------------------

ALTER TABLE public.injuries
  ADD COLUMN IF NOT EXISTS initial_vas_score smallint NULL
  CHECK (initial_vas_score IS NULL OR (initial_vas_score BETWEEN 0 AND 10));

COMMENT ON COLUMN public.injuries.initial_vas_score IS
  'Початковий рівень болю за ВАШ (0-10) на момент первинної фіксації травми/першого огляду лікаря';

-- Ідемпотентний backfill: беремо найперший огляд лікаря або поточний vas_score
UPDATE public.injuries i
SET initial_vas_score = COALESCE(
  (
    SELECT ie.vas_score
    FROM public.injury_examinations ie
    WHERE ie.injury_id = i.id
      AND ie.vas_score IS NOT NULL
    ORDER BY ie.date ASC, ie.created_at ASC
    LIMIT 1
  ),
  i.vas_score
)
WHERE i.initial_vas_score IS NULL
  AND (
    i.vas_score IS NOT NULL
    OR EXISTS (
      SELECT 1 FROM public.injury_examinations ie
      WHERE ie.injury_id = i.id AND ie.vas_score IS NOT NULL
    )
  );

-- ------------------------------------------------------------------------------
-- 2. ТАБЛИЦЯ ОБМЕЖЕНЬ ЛІКАРЯ ДЛЯ ТРЕНЕРА (player_coach_restrictions)
-- ------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.player_coach_restrictions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  injury_id uuid NULL REFERENCES public.injuries(id) ON DELETE SET NULL,
  status text NOT NULL CHECK (status IN ('green', 'yellow', 'red')),
  restriction_tags text[] NOT NULL DEFAULT '{}'::text[],
  max_minutes integer NULL CHECK (max_minutes IS NULL OR (max_minutes >= 0 AND max_minutes <= 120)),
  coach_note text NULL,
  clinical_reason text NULL,
  valid_from date NOT NULL DEFAULT CURRENT_DATE,
  valid_until date NULL,
  is_active boolean NOT NULL DEFAULT true,
  set_by uuid NULL,
  set_by_name text NULL,
  cleared_at timestamptz NULL,
  cleared_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_player_coach_restrictions_dates CHECK (valid_until IS NULL OR valid_until >= valid_from)
);

COMMENT ON TABLE public.player_coach_restrictions IS
  'Структуровані тренувальні обмеження від лікаря для тренерського штабу зі строком дії (до дати або до зняття)';
COMMENT ON COLUMN public.player_coach_restrictions.coach_note IS
  'Коротка інструкція для тренера (видна тренеру у брифінгу та Telegram)';
COMMENT ON COLUMN public.player_coach_restrictions.clinical_reason IS
  'Клінічна причина обмеження (доступна ТІЛЬКИ лікарю та адміністратору)';
COMMENT ON COLUMN public.player_coach_restrictions.valid_until IS
  'Дата завершення дії обмеження включно (NULL = діє до ручного зняття лікарем)';

CREATE INDEX IF NOT EXISTS idx_player_coach_restrictions_club_player_active
  ON public.player_coach_restrictions (club_id, player_id, valid_from DESC)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_player_coach_restrictions_active_dates
  ON public.player_coach_restrictions (club_id, is_active, valid_from, valid_until);

ALTER TABLE public.player_coach_restrictions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "player_coach_restrictions_doctor_admin_all" ON public.player_coach_restrictions;
CREATE POLICY "player_coach_restrictions_doctor_admin_all"
  ON public.player_coach_restrictions
  FOR ALL TO authenticated
  USING (
    public.user_belongs_to_club(club_id)
    AND public.has_club_role(club_id, ARRAY['doctor', 'admin'])
  )
  WITH CHECK (
    public.user_belongs_to_club(club_id)
    AND public.has_club_role(club_id, ARRAY['doctor', 'admin'])
  );

DROP TRIGGER IF EXISTS trg_player_coach_restrictions_club_id ON public.player_coach_restrictions;
CREATE TRIGGER trg_player_coach_restrictions_club_id
  BEFORE INSERT ON public.player_coach_restrictions
  FOR EACH ROW
  EXECUTE FUNCTION public.auto_set_club_id();

-- ------------------------------------------------------------------------------
-- 3. ЗАХИЩЕНІ ПРЕДСТАВЛЕННЯ ДЛЯ ТРЕНЕРА (SECURITY BARRIER)
-- ------------------------------------------------------------------------------

-- 3.1 Обмеження для тренера (без clinical_reason)
DROP VIEW IF EXISTS public.coach_player_restrictions_view;
CREATE OR REPLACE VIEW public.coach_player_restrictions_view
WITH (security_barrier = true) AS
SELECT
  r.id,
  r.club_id,
  r.player_id,
  r.injury_id,
  r.status,
  r.restriction_tags,
  r.max_minutes,
  r.coach_note,
  r.valid_from,
  r.valid_until,
  r.is_active,
  r.set_by_name,
  r.created_at,
  r.updated_at
FROM public.player_coach_restrictions r
WHERE r.is_active = true
  AND public.user_belongs_to_club(r.club_id)
  AND public.can_access_player(r.club_id, r.player_id);

COMMENT ON VIEW public.coach_player_restrictions_view IS
  'Безпечне представлення активних обмежень гравця для тренера (без clinical_reason)';

REVOKE ALL ON public.coach_player_restrictions_view FROM PUBLIC, anon;
GRANT SELECT ON public.coach_player_restrictions_view TO authenticated, service_role;

-- 3.2 Зведення активних випадків для тренера: структурований діагноз + ВАШ з оглядів лікаря
--     (БЕЗ description, osiics_code, objective_note, subjective_note та препаратів)
DROP VIEW IF EXISTS public.coach_active_cases_summary_view;
CREATE OR REPLACE VIEW public.coach_active_cases_summary_view
WITH (security_barrier = true) AS
SELECT
  i.id AS injury_id,
  i.club_id,
  i.player_id,
  p.team_id,
  i.status,
  i.injury_type,
  i.location,
  i.side,
  i.date_of_injury,
  i.expected_return_date,
  COALESCE(i.initial_vas_score, first_exam.vas_score, i.vas_score) AS initial_vas_score,
  COALESCE(latest_exam.vas_score, i.vas_score) AS current_vas_score,
  first_exam.vas_score AS first_exam_vas,
  latest_exam.vas_score AS latest_exam_vas,
  prev_exam.vas_score AS previous_exam_vas,
  latest_exam.date AS latest_exam_date,
  COALESCE(exam_stats.exams_count, 0)::integer AS exams_count
FROM public.injuries i
JOIN public.players p ON p.id = i.player_id
LEFT JOIN LATERAL (
  SELECT ie.vas_score
  FROM public.injury_examinations ie
  WHERE ie.injury_id = i.id
    AND ie.vas_score IS NOT NULL
  ORDER BY ie.date ASC, ie.created_at ASC
  LIMIT 1
) first_exam ON true
LEFT JOIN LATERAL (
  SELECT ie.vas_score, ie.date
  FROM public.injury_examinations ie
  WHERE ie.injury_id = i.id
    AND ie.vas_score IS NOT NULL
  ORDER BY ie.date DESC, ie.created_at DESC
  LIMIT 1
) latest_exam ON true
LEFT JOIN LATERAL (
  SELECT ie.vas_score
  FROM public.injury_examinations ie
  WHERE ie.injury_id = i.id
    AND ie.vas_score IS NOT NULL
  ORDER BY ie.date DESC, ie.created_at DESC
  OFFSET 1
  LIMIT 1
) prev_exam ON true
LEFT JOIN LATERAL (
  SELECT COUNT(*) AS exams_count
  FROM public.injury_examinations ie
  WHERE ie.injury_id = i.id
    AND ie.vas_score IS NOT NULL
) exam_stats ON true
WHERE p.archived_at IS NULL
  AND i.status IN ('active', 'rehabilitation')
  AND public.user_belongs_to_club(i.club_id)
  AND public.can_access_team(i.club_id, p.team_id);

COMMENT ON VIEW public.coach_active_cases_summary_view IS
  'Безпечне представлення активних травм для тренера: структурований діагноз та динаміка ВАШ з оглядів лікаря без клінічних нотаток';

REVOKE ALL ON public.coach_active_cases_summary_view FROM PUBLIC, anon;
GRANT SELECT ON public.coach_active_cases_summary_view TO authenticated, service_role;
