-- ==============================================================================
-- Migration: 20261211120100_set_subscription_250_defaults.sql
-- Description: Крок 2 — оновлення значень за замовчуванням на 250 грн/міс.
-- ==============================================================================

ALTER TABLE IF EXISTS public.player_subscriptions
  ALTER COLUMN plan_code SET DEFAULT 'monthly_250_uah',
  ALTER COLUMN amount_uah SET DEFAULT 250.00;

COMMENT ON TABLE public.player_subscriptions IS 'B2B2C підписки батьків на кабінет гравця (250 грн/міс або 2500 грн/рік)';
