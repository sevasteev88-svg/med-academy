-- ==============================================================================
-- Migration: 20261211120000_add_subscription_250_2500_enums.sql
-- Description: Крок 1 — додавання нових значень 'monthly_250_uah' та 'annual_2500_uah'
--              в enum billing_plan_code.
-- ==============================================================================

ALTER TYPE public.billing_plan_code ADD VALUE IF NOT EXISTS 'monthly_250_uah';
ALTER TYPE public.billing_plan_code ADD VALUE IF NOT EXISTS 'annual_2500_uah';
