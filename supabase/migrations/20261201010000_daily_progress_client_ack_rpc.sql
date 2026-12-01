-- ============================================================================
-- Migrasi RPC Kolaborasi Klien pada Laporan Progres Harian
-- Tanggal: 2026-12-01
-- Tujuan:
--   Memungkinkan anggota proyek berstatus Klien/Viewer untuk:
--   1. Menanggapi/mengonfirmasi Permohonan Dukungan Klien (tanpa bisa mengubah
--      isi laporan fisik/tenaga/keuangan kontraktor).
--   2. Menandai Tanda Terima ("Diketahui Klien") pada laporan yang sudah sah TTE.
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

  IF p_status NOT IN ('DIAJUKAN', 'DIPROSES', 'DISETUJUI', 'DITOLAK') THEN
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
          )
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

  RETURN jsonb_build_object('ok', true, 'message', 'Tanggapan permohonan dukungan berhasil dicatat.');
END;
$$;

CREATE OR REPLACE FUNCTION public.acknowledge_daily_progress_report(
  p_report_id uuid,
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
  v_actor text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Sesi login tidak ditemukan.');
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

  IF v_report.status_dokumen <> 'MENGETAHUI' THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Laporan belum disahkan penuh (TTE) oleh pihak Kontraktor.');
  END IF;

  v_actor := COALESCE(NULLIF(trim(p_actor_name), ''), 'Perwakilan Klien');

  UPDATE public.daily_progress_reports
  SET client_acknowledged_by = v_actor,
      client_acknowledged_at = now(),
      updated_at = now()
  WHERE id = p_report_id;

  RETURN jsonb_build_object('ok', true, 'message', 'Tanda terima laporan oleh Klien berhasil dicatat.');
END;
$$;

GRANT EXECUTE ON FUNCTION public.respond_daily_client_request(uuid, text, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.acknowledge_daily_progress_report(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
