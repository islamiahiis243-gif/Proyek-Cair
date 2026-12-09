-- ============================================================================
-- Migrasi: Sidik Jari Berkas (file_hashes) pada project_receipts
-- Tujuan: Mendukung deteksi duplikat otomatis berkas nota/kuitansi lintas Mutasi Barang & Mutasi Dana
-- ============================================================================

ALTER TABLE public.project_receipts
  ADD COLUMN IF NOT EXISTS file_hashes text[] NOT NULL DEFAULT '{}'::text[];

CREATE INDEX IF NOT EXISTS idx_project_receipts_file_hashes_gin
  ON public.project_receipts USING gin (file_hashes);

CREATE INDEX IF NOT EXISTS idx_project_receipts_project_active
  ON public.project_receipts (project_id, is_batal, is_ganti, created_at DESC);
