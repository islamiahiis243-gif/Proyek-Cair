-- ============================================================================
-- Migrasi: Daftarkan berkas PDF resmi UDU-01/1-07-11-2026_1795316733059_0hts.pdf
-- ke tabel public.project_receipts menggunakan natural key (tanpa UUID hardcode)
-- ============================================================================

DO $$
DECLARE
  v_project_id uuid;
  v_pdf_url text := 'https://qqshrapshwjiehuiyzeq.supabase.co/storage/v1/object/authenticated/receipts/UDU-01/1-07-11-2026_1795316733059_0hts.pdf';
BEGIN
  SELECT id INTO v_project_id
  FROM public.projects
  WHERE project_code = 'UDU-01'
  LIMIT 1;

  IF v_project_id IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO public.project_receipts (
    project_id,
    reference_no,
    nama_toko,
    tanggal_nota,
    total_nota_fisik,
    lampiran_nota_urls,
    notes,
    receipt_scope,
    status_verifikasi,
    is_batal,
    is_ganti,
    created_by_name
  )
  SELECT
    v_project_id,
    '1-07-11-2026',
    'Dokumen Nota PDF Proyek',
    '2026-11-07',
    0,
    ARRAY[v_pdf_url],
    'Didaftarkan dari arsip berkas PDF Storage (UDU-01/1-07-11-2026_1795316733059_0hts.pdf) agar siap ditautkan ke transaksi.',
    'BELANJA_BARANG',
    'TERCATAT',
    false,
    false,
    'Sistem / Admin'
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.project_receipts pr
    WHERE pr.project_id = v_project_id
      AND array_to_string(pr.lampiran_nota_urls, ',') ILIKE '%1-07-11-2026_1795316733059_0hts.pdf%'
  );
END $$;
