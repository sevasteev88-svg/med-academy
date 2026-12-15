-- Separate medical case categories ('injury' vs 'illness') per UEFA/IOC standards
ALTER TABLE public.injuries
  ADD COLUMN IF NOT EXISTS case_category TEXT NOT NULL DEFAULT 'injury';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'injuries_case_category_check'
  ) THEN
    ALTER TABLE public.injuries
      ADD CONSTRAINT injuries_case_category_check
      CHECK (case_category IN ('injury', 'illness'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_injuries_club_category_status
  ON public.injuries (club_id, case_category, status);

-- Backfill existing illnesses/colds/ARVI records
UPDATE public.injuries
SET
  case_category = 'illness',
  activity_type = 'other'
WHERE
  UPPER(TRIM(COALESCE(osiics_code, ''))) = 'INFC'
  OR (injury_type = 'other' AND location = 'other')
  OR (
    injury_type = 'other'
    AND COALESCE(description, '') ~* '(застуд|простуд|грві|орві|орви|грип|захворюван|лікарнян|температур|нежить|кашел|горл|озноб|інфекц)'
  );
