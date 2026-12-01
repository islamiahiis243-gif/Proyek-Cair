-- ============================================================================
-- Migrasi Pencatatan Hujan & Cuaca Lapangan Tersendiri (project_weather_logs)
-- Otomatis ditarik ke Laporan Progres Harian berdasarkan tanggal laporan
-- Tanggal: 2026-12-02
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.project_weather_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid REFERENCES public.workspaces(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  log_date date NOT NULL DEFAULT CURRENT_DATE,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  kondisi text NOT NULL DEFAULT 'HUJAN_DERAS',
  dampak text NOT NULL DEFAULT 'HENTI_KERJA',
  durasi_henti_menit integer NOT NULL DEFAULT 0 CHECK (durasi_henti_menit >= 0),
  catatan text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT project_weather_logs_kondisi_check
    CHECK (kondisi IN ('CERAH', 'BERAWAN', 'HUJAN_RINGAN', 'HUJAN_DERAS', 'ANGIN_KENCANG')),
  CONSTRAINT project_weather_logs_dampak_check
    CHECK (dampak IN ('NORMAL', 'HENTI_KERJA'))
);

CREATE INDEX IF NOT EXISTS idx_project_weather_logs_project_date
  ON public.project_weather_logs (project_id, log_date DESC, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_project_weather_logs_workspace_id
  ON public.project_weather_logs (workspace_id)
  WHERE workspace_id IS NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.project_weather_logs TO authenticated, service_role;

ALTER TABLE public.project_weather_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "project_weather_logs_select_member" ON public.project_weather_logs;
CREATE POLICY "project_weather_logs_select_member" ON public.project_weather_logs
  FOR SELECT TO authenticated
  USING (public.check_user_project_access(project_id, (SELECT auth.uid())));

DROP POLICY IF EXISTS "project_weather_logs_insert_writer" ON public.project_weather_logs;
CREATE POLICY "project_weather_logs_insert_writer" ON public.project_weather_logs
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.check_user_project_write_access(project_id)));

DROP POLICY IF EXISTS "project_weather_logs_update_writer" ON public.project_weather_logs;
CREATE POLICY "project_weather_logs_update_writer" ON public.project_weather_logs
  FOR UPDATE TO authenticated
  USING ((SELECT private.check_user_project_write_access(project_id)))
  WITH CHECK ((SELECT private.check_user_project_write_access(project_id)));

DROP POLICY IF EXISTS "project_weather_logs_delete_writer" ON public.project_weather_logs;
CREATE POLICY "project_weather_logs_delete_writer" ON public.project_weather_logs
  FOR DELETE TO authenticated
  USING ((SELECT private.check_user_project_write_access(project_id)));

NOTIFY pgrst, 'reload schema';
