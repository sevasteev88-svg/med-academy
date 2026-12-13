-- Training RSVP: попередня відмітка присутності на найближчому тренуванні (батьки / гравець)
-- Зберігає статус ("attending" | "absent"), причину відсутності, коментар та автора відмітки.
-- Прямий RLS-доступ до сирих рядків мають лише лікар та адмін клубу (тренер отримує змаскований перегляд через server actions).

CREATE TABLE IF NOT EXISTS public.training_rsvps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  team_id uuid REFERENCES public.teams(id) ON DELETE SET NULL,
  date date NOT NULL,
  status text NOT NULL CHECK (status IN ('attending', 'absent')),
  absence_reason text CHECK (
    absence_reason IS NULL
    OR absence_reason IN ('illness', 'injury', 'school', 'personal', 'other')
  ),
  note text,
  submitted_by text NOT NULL CHECK (submitted_by IN ('parent', 'player')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (player_id, date)
);

CREATE INDEX IF NOT EXISTS idx_training_rsvps_club_date
  ON public.training_rsvps(club_id, date);

CREATE INDEX IF NOT EXISTS idx_training_rsvps_team_date
  ON public.training_rsvps(team_id, date);

CREATE INDEX IF NOT EXISTS idx_training_rsvps_player_date
  ON public.training_rsvps(player_id, date DESC);

ALTER TABLE public.training_rsvps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "training_rsvps_doctor_admin" ON public.training_rsvps;
CREATE POLICY "training_rsvps_doctor_admin"
  ON public.training_rsvps
  FOR ALL TO authenticated
  USING (
    public.user_belongs_to_club(club_id)
    AND public.has_club_role(club_id, ARRAY['doctor', 'admin'])
  )
  WITH CHECK (
    public.user_belongs_to_club(club_id)
    AND public.has_club_role(club_id, ARRAY['doctor', 'admin'])
  );
