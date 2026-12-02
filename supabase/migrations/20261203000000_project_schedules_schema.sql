-- ============================================================================
-- Migrasi Modul Jadwal Induk & Kurva "S" (project_schedules)
-- + Snapshot Progres WBS pada daily_progress_reports
-- 100% Multi-Tenant & Additive (aman untuk seluruh data real tenant aktif)
-- Tanggal: 2026-12-03
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.project_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid REFERENCES public.workspaces(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT 'Time Schedule & Kurva S',
  work_name text,
  location text,
  boq_ref text,
  contractor_name text,
  revision text NOT NULL DEFAULT '01',
  start_date date NOT NULL,
  total_weeks integer NOT NULL CHECK (total_weeks > 0),
  retention_days integer NOT NULL DEFAULT 30 CHECK (retention_days >= 0),
  retention_date date,
  total_budget_rp numeric(18,2) NOT NULL DEFAULT 0 CHECK (total_budget_rp >= 0),
  week_dates jsonb NOT NULL DEFAULT '[]'::jsonb,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT project_schedules_project_unique UNIQUE (project_id)
);

CREATE INDEX IF NOT EXISTS idx_project_schedules_workspace_id
  ON public.project_schedules (workspace_id)
  WHERE workspace_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_project_schedules_created_by
  ON public.project_schedules (created_by)
  WHERE created_by IS NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.project_schedules TO authenticated, service_role;

ALTER TABLE public.project_schedules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "project_schedules_select_member" ON public.project_schedules;
CREATE POLICY "project_schedules_select_member" ON public.project_schedules
  FOR SELECT TO authenticated
  USING (public.check_user_project_access(project_id, (SELECT auth.uid())));

DROP POLICY IF EXISTS "project_schedules_insert_writer" ON public.project_schedules;
CREATE POLICY "project_schedules_insert_writer" ON public.project_schedules
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.check_user_project_write_access(project_id)));

DROP POLICY IF EXISTS "project_schedules_update_writer" ON public.project_schedules;
CREATE POLICY "project_schedules_update_writer" ON public.project_schedules
  FOR UPDATE TO authenticated
  USING ((SELECT private.check_user_project_write_access(project_id)))
  WITH CHECK ((SELECT private.check_user_project_write_access(project_id)));

DROP POLICY IF EXISTS "project_schedules_delete_writer" ON public.project_schedules;
CREATE POLICY "project_schedules_delete_writer" ON public.project_schedules
  FOR DELETE TO authenticated
  USING ((SELECT private.check_user_project_write_access(project_id)));

-- Kolom snapshot Kurva "S" opsional pada daily_progress_reports (additive, non-destruktif)
ALTER TABLE public.daily_progress_reports
  ADD COLUMN IF NOT EXISTS planned_cum_pct numeric(6,2),
  ADD COLUMN IF NOT EXISTS actual_cum_pct numeric(6,2),
  ADD COLUMN IF NOT EXISTS wbs_progress jsonb NOT NULL DEFAULT '[]'::jsonb;

NOTIFY pgrst, 'reload schema';
