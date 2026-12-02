-- Bring databases created with the earlier LogLoom schema in line with schema.sql.
-- Safe to run against a fresh database as well as an existing one.

DO $$
BEGIN
  IF to_regclass('public.projects') IS NULL
     AND to_regclass('public.project') IS NOT NULL THEN
    ALTER TABLE public.project RENAME TO projects;
  END IF;
END
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'logs'
      AND column_name = 'timeestamp'
  ) AND NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'logs'
      AND column_name = 'timestamp'
  ) THEN
    ALTER TABLE public.logs RENAME COLUMN timeestamp TO timestamp;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_logs_project_timestamp
  ON public.logs(project_id, timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_logs_level
  ON public.logs(level);

-- Ensure the local dashboard demo has a project to authenticate against.
INSERT INTO public.projects (name, api_key)
VALUES ('LogLoom Demo', 'demo_api_key_123')
ON CONFLICT (api_key) DO NOTHING;
