-- ============================================================================
-- Migrasi Modul Album Media, Lampiran PDF & Reel Harian Proyek
-- (public.project_media_assets + RPC react_project_media + extend MIME bucket receipts)
-- 100% Multi-Tenant, Hemat Kuota, & Additive (aman untuk data real tenant)
-- Tanggal: 2026-12-03
-- ============================================================================

-- 1. Izinkan video mikro (video/webm, video/mp4) pada bucket privat receipts (additive)
UPDATE storage.buckets
SET allowed_mime_types = ARRAY[
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'video/webm',
  'video/mp4'
]
WHERE id = 'receipts';

-- 2. Tabel Album Media & Reel Harian Proyek
CREATE TABLE IF NOT EXISTS public.project_media_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid REFERENCES public.workspaces(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  media_date date NOT NULL DEFAULT CURRENT_DATE,
  media_type text NOT NULL CHECK (media_type IN ('PHOTO', 'VIDEO', 'PDF')),
  storage_path text,
  media_url text NOT NULL,
  file_name text,
  mime_type text,
  file_size_bytes integer NOT NULL DEFAULT 0 CHECK (file_size_bytes >= 0),
  duration_sec integer CHECK (duration_sec IS NULL OR duration_sec >= 0),
  caption text NOT NULL DEFAULT '',
  area_zona text,
  wbs_code text,
  daily_report_id uuid REFERENCES public.daily_progress_reports(id) ON DELETE SET NULL,
  visibility text NOT NULL DEFAULT 'PROJECT_ONLY'
    CHECK (visibility IN ('PROJECT_ONLY', 'PORTFOLIO_CANDIDATE', 'PORTFOLIO_VERIFIED')),
  likes_count integer NOT NULL DEFAULT 0 CHECK (likes_count >= 0),
  client_notes jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_project_media_assets_project_date
  ON public.project_media_assets (project_id, media_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_project_media_assets_workspace_id
  ON public.project_media_assets (workspace_id)
  WHERE workspace_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_project_media_assets_daily_report_id
  ON public.project_media_assets (daily_report_id)
  WHERE daily_report_id IS NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.project_media_assets TO authenticated, service_role;

ALTER TABLE public.project_media_assets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "project_media_assets_select_member" ON public.project_media_assets;
CREATE POLICY "project_media_assets_select_member" ON public.project_media_assets
  FOR SELECT TO authenticated
  USING (public.check_user_project_access(project_id, (SELECT auth.uid())));

DROP POLICY IF EXISTS "project_media_assets_insert_writer" ON public.project_media_assets;
CREATE POLICY "project_media_assets_insert_writer" ON public.project_media_assets
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.check_user_project_write_access(project_id)));

DROP POLICY IF EXISTS "project_media_assets_update_writer" ON public.project_media_assets;
CREATE POLICY "project_media_assets_update_writer" ON public.project_media_assets
  FOR UPDATE TO authenticated
  USING ((SELECT private.check_user_project_write_access(project_id)))
  WITH CHECK ((SELECT private.check_user_project_write_access(project_id)));

DROP POLICY IF EXISTS "project_media_assets_delete_writer" ON public.project_media_assets;
CREATE POLICY "project_media_assets_delete_writer" ON public.project_media_assets
  FOR DELETE TO authenticated
  USING ((SELECT private.check_user_project_write_access(project_id)));

-- 3. RPC SECURITY DEFINER agar Klien (Viewer/Pengamat) & anggota proyek dapat memberi apresiasi/komentar pada Reel
CREATE OR REPLACE FUNCTION public.react_project_media(
  p_media_id uuid,
  p_add_like boolean DEFAULT false,
  p_comment text DEFAULT NULL,
  p_author_name text DEFAULT NULL,
  p_role text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.project_media_assets%ROWTYPE;
  v_uid uuid := auth.uid();
  v_notes jsonb;
  v_trimmed text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'message', 'Sesi login tidak ditemukan.');
  END IF;

  SELECT * INTO v_row FROM public.project_media_assets WHERE id = p_media_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'Media tidak ditemukan.');
  END IF;

  IF NOT public.check_user_project_access(v_row.project_id, v_uid) THEN
    RETURN jsonb_build_object('success', false, 'message', 'Anda tidak memiliki akses ke proyek ini.');
  END IF;

  v_notes := COALESCE(v_row.client_notes, '[]'::jsonb);
  v_trimmed := NULLIF(BTRIM(COALESCE(p_comment, '')), '');

  IF v_trimmed IS NOT NULL THEN
    v_notes := v_notes || jsonb_build_array(
      jsonb_build_object(
        'id', 'cmt-' || extract(epoch from now())::bigint::text,
        'author_name', COALESCE(NULLIF(BTRIM(p_author_name), ''), 'Anggota Proyek'),
        'role', COALESCE(NULLIF(BTRIM(p_role), ''), 'Anggota'),
        'text', LEFT(v_trimmed, 400),
        'created_at', now()
      )
    );
  END IF;

  UPDATE public.project_media_assets
  SET
    likes_count = CASE WHEN p_add_like THEN likes_count + 1 ELSE likes_count END,
    client_notes = v_notes,
    updated_at = now()
  WHERE id = p_media_id;

  RETURN jsonb_build_object('success', true, 'message', 'Tanggapan berhasil disimpan.');
END;
$$;

GRANT EXECUTE ON FUNCTION public.react_project_media(uuid, boolean, text, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
