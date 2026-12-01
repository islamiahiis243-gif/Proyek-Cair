-- ============================================================================
-- Migrasi Modul Laporan Progres Harian (Daily Progress Report - 13 Poin Standar)
-- Tanggal: 2026-12-01
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.daily_progress_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid REFERENCES public.workspaces(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,

  -- 1. Identitas Laporan & Proyek
  report_date date NOT NULL,
  report_no text NOT NULL,
  day_number integer CHECK (day_number IS NULL OR day_number > 0),
  location text,

  -- 2. Ringkasan Eksekutif & Status Lapangan Harian
  overall_status text NOT NULL DEFAULT 'LANCAR',
  executive_summary text NOT NULL DEFAULT '',

  -- 3-5. Fisik (terhubung BOQ), Tenaga Kerja, Peralatan
  work_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  manpower_logs jsonb NOT NULL DEFAULT '[]'::jsonb,
  equipment_logs jsonb NOT NULL DEFAULT '[]'::jsonb,

  -- 7-10. Kendala & Mitigasi, K3/SMKK & Mutu, Log Cuaca, Rencana Esok Hari
  issues_logs jsonb NOT NULL DEFAULT '[]'::jsonb,
  hse_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  weather_logs jsonb NOT NULL DEFAULT '[]'::jsonb,
  next_day_plan jsonb NOT NULL DEFAULT '[]'::jsonb,

  -- 11. Lampiran Foto Dokumentasi Lapangan
  photo_attachments jsonb NOT NULL DEFAULT '[]'::jsonb,

  -- 13. Permohonan & Dukungan ke Klien (Material Jatah Klien, Alat, PTW, Keputusan Teknis)
  client_requests jsonb NOT NULL DEFAULT '[]'::jsonb,

  -- 12. Pengesahan Berantai (Sign-Off Kontraktor & Pemilik Proyek / Klien) + TTE QR
  status_dokumen text NOT NULL DEFAULT 'DITERBITKAN',
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by_name text,
  diperiksa_oleh text,
  disetujui_oleh text,
  mengetahui_oleh text,
  client_acknowledged_by text,
  client_acknowledged_at timestamptz,
  tte_qr_code text,

  -- Soft-void anti-hapus
  is_batal boolean NOT NULL DEFAULT false,
  alasan_batal text,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT daily_progress_reports_overall_status_check
    CHECK (overall_status IN ('LANCAR', 'ADA_HAMBATAN', 'KRITIS')),
  CONSTRAINT daily_progress_reports_status_dokumen_check
    CHECK (status_dokumen IN ('DRAFT', 'DITERBITKAN', 'DIPERIKSA', 'DISETUJUI', 'MENGETAHUI', 'BATAL', 'DIGANTI')),
  CONSTRAINT daily_progress_reports_project_report_no_unique
    UNIQUE (project_id, report_no)
);

-- Indeks performa & covering indexes untuk Foreign Keys
CREATE INDEX IF NOT EXISTS idx_daily_progress_reports_project_date
  ON public.daily_progress_reports (project_id, report_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_daily_progress_reports_workspace_id
  ON public.daily_progress_reports (workspace_id)
  WHERE workspace_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_daily_progress_reports_created_by
  ON public.daily_progress_reports (created_by)
  WHERE created_by IS NOT NULL;

-- Hak akses & RLS multi-tenant (READ terbuka untuk seluruh anggota proyek termasuk Klien/Viewer; WRITE khusus non-Viewer)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.daily_progress_reports TO authenticated, service_role;

ALTER TABLE public.daily_progress_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "daily_progress_reports_select_member" ON public.daily_progress_reports;
CREATE POLICY "daily_progress_reports_select_member" ON public.daily_progress_reports
  FOR SELECT TO authenticated
  USING (public.check_user_project_access(project_id, (SELECT auth.uid())));

DROP POLICY IF EXISTS "daily_progress_reports_insert_writer" ON public.daily_progress_reports;
CREATE POLICY "daily_progress_reports_insert_writer" ON public.daily_progress_reports
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.check_user_project_write_access(project_id)));

DROP POLICY IF EXISTS "daily_progress_reports_update_writer" ON public.daily_progress_reports;
CREATE POLICY "daily_progress_reports_update_writer" ON public.daily_progress_reports
  FOR UPDATE TO authenticated
  USING ((SELECT private.check_user_project_write_access(project_id)))
  WITH CHECK ((SELECT private.check_user_project_write_access(project_id)));

DROP POLICY IF EXISTS "daily_progress_reports_delete_writer" ON public.daily_progress_reports;
CREATE POLICY "daily_progress_reports_delete_writer" ON public.daily_progress_reports
  FOR DELETE TO authenticated
  USING ((SELECT private.check_user_project_write_access(project_id)));

NOTIFY pgrst, 'reload schema';
