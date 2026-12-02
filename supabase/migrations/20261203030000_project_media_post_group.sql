-- ============================================================================
-- Migrasi Additive: post_group_id untuk Feed Post Kolase ala Facebook
-- 1 batch unggahan (1-10 foto/video/PDF) = 1 Postingan Feed terpadu
-- 100% Additive & Non-Destruktif (seluruh foto real existing tetap utuh)
-- Tanggal: 2026-12-03
-- ============================================================================

ALTER TABLE public.project_media_assets
  ADD COLUMN IF NOT EXISTS post_group_id text;

CREATE INDEX IF NOT EXISTS idx_project_media_assets_post_group
  ON public.project_media_assets (project_id, post_group_id)
  WHERE post_group_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';
