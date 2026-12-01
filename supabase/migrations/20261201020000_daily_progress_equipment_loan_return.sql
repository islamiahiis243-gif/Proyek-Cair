-- ============================================================================
-- Perluasan RPC respond_daily_client_request untuk Siklus Pengembalian Alat
-- Pinjaman Klien (status: DIKEMBALIKAN + jejak waktu dikembalikan_pada)
-- Tanggal: 2026-12-01
-- ============================================================================

CREATE OR REPLACE FUNCTION public.respond_daily_client_request(
  p_report_id uuid,
  p_request_id text,
  p_status text,
  p_tanggapan text DEFAULT NULL,
  p_sumber_konfirmasi text DEFAULT 'KLIEN_APLIKASI',
  p_actor_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_report public.daily_progress_reports%ROWTYPE;
  v_updated jsonb;
  v_now text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_actor text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Sesi login tidak ditemukan.');
  END IF;

  IF p_status NOT IN ('DIAJUKAN', 'DIPROSES', 'DISETUJUI', 'DITOLAK', 'DIKEMBALIKAN') THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Status permohonan tidak valid.');
  END IF;

  SELECT * INTO v_report FROM public.daily_progress_reports WHERE id = p_report_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Laporan harian tidak ditemukan.');
  END IF;

  IF NOT public.check_user_project_access(v_report.project_id, v_uid) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Anda tidak memiliki akses ke proyek ini.');
  END IF;

  IF v_report.is_batal THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Laporan sudah dibatalkan.');
  END IF;

  v_actor := COALESCE(NULLIF(trim(p_actor_name), ''), 'Klien Proyek');

  SELECT COALESCE(
    jsonb_agg(
      CASE
        WHEN elem->>'id' = p_request_id THEN
          elem || jsonb_build_object(
            'status', p_status,
            'tanggapan_klien', COALESCE(NULLIF(trim(p_tanggapan), ''), elem->>'tanggapan_klien', ''),
            'sumber_konfirmasi', CASE WHEN p_sumber_konfirmasi IN ('KLIEN_APLIKASI', 'KOORDINASI_LAPANGAN') THEN p_sumber_konfirmasi ELSE 'KLIEN_APLIKASI' END,
            'dikonfirmasi_oleh', v_actor,
            'dikonfirmasi_pada', v_now
          ) || CASE
            WHEN p_status = 'DIKEMBALIKAN' THEN jsonb_build_object('dikembalikan_pada', v_now)
            ELSE '{}'::jsonb
          END
        ELSE elem
      END
    ),
    '[]'::jsonb
  )
  INTO v_updated
  FROM jsonb_array_elements(COALESCE(v_report.client_requests, '[]'::jsonb)) AS elem;

  UPDATE public.daily_progress_reports
  SET client_requests = v_updated,
      updated_at = now()
  WHERE id = p_report_id;

  RETURN jsonb_build_object('ok', true, 'message', 'Status permohonan dukungan berhasil diperbarui.');
END;
$$;

NOTIFY pgrst, 'reload schema';
