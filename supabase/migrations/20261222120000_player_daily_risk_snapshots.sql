-- ==============================================================================
-- Migration: 20261222120000_player_daily_risk_snapshots.sql
-- Description: Етап 2а — Єдиний рушій прогнозування ризиків травм (Zone7-lite):
--              Таблиця щоденних знімків ризику гравця (player_daily_risk_snapshots)
--              з суворим RLS-доступом ТІЛЬКИ для лікаря та адміністратора клубу.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.player_daily_risk_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES public.players(id) ON DELETE CASCADE,
  snapshot_date date NOT NULL,
  risk_level text NOT NULL CHECK (risk_level IN ('low', 'moderate', 'high', 'insufficient_data')),
  signals_count integer NOT NULL DEFAULT 0 CHECK (signals_count >= 0),
  critical_count integer NOT NULL DEFAULT 0 CHECK (critical_count >= 0),
  warning_count integer NOT NULL DEFAULT 0 CHECK (warning_count >= 0),
  signals_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  metrics_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  data_coverage_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  ai_summary text NULL,
  computed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_player_daily_risk_snapshots_player_date UNIQUE (player_id, snapshot_date)
);

COMMENT ON TABLE public.player_daily_risk_snapshots IS
  'Щоденні знімки навантажувального та фізіологічного ризику гравців (доступні ТІЛЬКИ лікарю та адміністратору)';
COMMENT ON COLUMN public.player_daily_risk_snapshots.risk_level IS
  'Якісна категорія ризику без псевдо-відсотків: low | moderate | high | insufficient_data';
COMMENT ON COLUMN public.player_daily_risk_snapshots.signals_json IS
  'Масив спрацьованих сигналів (ACWR, wearables HRV/RHR, тренд ВАШ, wellness Z-score, PHV, розбіжність RPE)';

CREATE INDEX IF NOT EXISTS idx_player_daily_risk_snapshots_club_date_level
  ON public.player_daily_risk_snapshots (club_id, snapshot_date DESC, risk_level);

CREATE INDEX IF NOT EXISTS idx_player_daily_risk_snapshots_player_date
  ON public.player_daily_risk_snapshots (player_id, snapshot_date DESC);

ALTER TABLE public.player_daily_risk_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "player_daily_risk_snapshots_doctor_admin_all" ON public.player_daily_risk_snapshots;
CREATE POLICY "player_daily_risk_snapshots_doctor_admin_all"
  ON public.player_daily_risk_snapshots
  FOR ALL TO authenticated
  USING (
    public.user_belongs_to_club(club_id)
    AND public.has_club_role(club_id, ARRAY['doctor', 'admin'])
  )
  WITH CHECK (
    public.user_belongs_to_club(club_id)
    AND public.has_club_role(club_id, ARRAY['doctor', 'admin'])
  );

DROP TRIGGER IF EXISTS trg_player_daily_risk_snapshots_club_id ON public.player_daily_risk_snapshots;
CREATE TRIGGER trg_player_daily_risk_snapshots_club_id
  BEFORE INSERT ON public.player_daily_risk_snapshots
  FOR EACH ROW
  EXECUTE FUNCTION public.auto_set_club_id();
