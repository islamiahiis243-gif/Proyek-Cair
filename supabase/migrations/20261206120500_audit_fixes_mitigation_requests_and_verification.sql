-- ============================================================================
-- Migration: Audit Fixes for Client Mitigation, 2-Way Client Requests & Public Verification
-- ============================================================================

-- 0. Cegah penghapusan permanen (hard delete) pada daily_progress_reports (wajib arsip audit is_batal)
DROP POLICY IF EXISTS daily_progress_reports_delete_writer ON public.daily_progress_reports;

-- 1. Perbaikan acknowledge_daily_progress_report (SEPAKAT):
--    - menyelaraskan seluruh item WBS pada project_schedules (membersihkan sengketa lama meski wbs_progress kosong)
--    - menandai client_review_status = 'SEPAKAT' & client_reviewed_actual_pct agar kenaikan progres kontraktor berikutnya tidak dianggap selisih palsu
--    - membersihkan client_review_note & client_wbs_estimates lama pada review_meta
CREATE OR REPLACE FUNCTION public.acknowledge_daily_progress_report(
  p_report_id uuid,
  p_actor_name text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_report public.daily_progress_reports%ROWTYPE;
  v_schedule public.project_schedules%ROWTYPE;
  v_actor text;
  v_now_iso text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_updated_items jsonb;
  v_live_cum numeric := 0;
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

  IF COALESCE(v_report.is_batal, false) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Laporan sudah dibatalkan.');
  END IF;

  v_actor := COALESCE(NULLIF(trim(p_actor_name), ''), 'Perwakilan Klien');

  SELECT * INTO v_schedule
  FROM public.project_schedules
  WHERE project_id = v_report.project_id
  ORDER BY created_at DESC
  LIMIT 1;

  IF FOUND THEN
    SELECT COALESCE(
      jsonb_agg(
        it || jsonb_build_object(
          'client_estimate_pct', COALESCE((it->>'actual_pct')::numeric, 0),
          'client_reviewed_actual_pct', COALESCE((it->>'actual_pct')::numeric, 0),
          'client_review_status', 'SEPAKAT',
          'client_estimate_note', NULL,
          'client_estimated_by', v_actor,
          'client_estimated_at', v_now_iso
        )
      ),
      '[]'::jsonb
    )
    INTO v_updated_items
    FROM jsonb_array_elements(COALESCE(v_schedule.items, '[]'::jsonb)) it;

    SELECT COALESCE(
      ROUND(
        SUM(
          (COALESCE((elem->>'actual_pct')::numeric, 0) / 100.0) *
          COALESCE((elem->>'weight_pct')::numeric, 0)
        ),
        2
      ),
      0
    )
    INTO v_live_cum
    FROM jsonb_array_elements(v_updated_items) elem;

    UPDATE public.project_schedules
    SET items = v_updated_items,
        updated_at = now()
    WHERE id = v_schedule.id;
  ELSE
    v_live_cum := COALESCE(v_report.actual_cum_pct, 0);
  END IF;

  UPDATE public.daily_progress_reports
  SET client_acknowledged_by = v_actor,
      client_acknowledged_at = now(),
      review_meta = (
        (COALESCE(review_meta, '{}'::jsonb) - 'client_review_note' - 'client_wbs_estimates')
        || jsonb_build_object(
          'client_review_status', 'SEPAKAT',
          'client_reviewed_by', v_actor,
          'client_reviewed_at', v_now_iso,
          'client_estimated_cum_pct', COALESCE(v_report.actual_cum_pct, v_live_cum)
        )
      ),
      updated_at = now()
  WHERE id = p_report_id;

  RETURN jsonb_build_object('ok', true, 'message', 'Laporan berhasil disepakati sesuai pantauan lapangan Klien.');
END;
$function$;

REVOKE ALL ON FUNCTION public.acknowledge_daily_progress_report(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.acknowledge_daily_progress_report(uuid, text) TO authenticated;

-- 2. Perbaikan submit_client_progress_review:
--    - mencatat client_review_status per WBS ('BEDA_PANDANG' hanya jika selisih >= 0.5%)
--    - mendukung catatan opsional saat SEPAKAT
CREATE OR REPLACE FUNCTION public.submit_client_progress_review(
  p_report_id uuid,
  p_status text,
  p_note text DEFAULT NULL::text,
  p_wbs_estimates jsonb DEFAULT '{}'::jsonb,
  p_actor_name text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_report public.daily_progress_reports%ROWTYPE;
  v_schedule public.project_schedules%ROWTYPE;
  v_actor text;
  v_now_iso text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_updated_items jsonb;
  v_client_cum numeric := 0;
  v_ack_res jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Sesi login tidak ditemukan.');
  END IF;

  IF p_status NOT IN ('SEPAKAT', 'BEDA_PANDANG') THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Status penilaian klien tidak valid.');
  END IF;

  SELECT * INTO v_report FROM public.daily_progress_reports WHERE id = p_report_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Laporan harian tidak ditemukan.');
  END IF;

  IF NOT public.check_user_project_access(v_report.project_id, v_uid) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Anda tidak memiliki akses ke proyek ini.');
  END IF;

  IF COALESCE(v_report.is_batal, false) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Laporan sudah dibatalkan.');
  END IF;

  v_actor := COALESCE(NULLIF(trim(p_actor_name), ''), 'Perwakilan Klien');

  IF p_status = 'SEPAKAT' THEN
    v_ack_res := public.acknowledge_daily_progress_report(p_report_id, v_actor);
    IF NULLIF(trim(COALESCE(p_note, '')), '') IS NOT NULL THEN
      UPDATE public.daily_progress_reports
      SET review_meta = COALESCE(review_meta, '{}'::jsonb) || jsonb_build_object(
        'client_review_note', NULLIF(trim(p_note), '')
      )
      WHERE id = p_report_id;
    END IF;
    RETURN v_ack_res;
  END IF;

  SELECT * INTO v_schedule
  FROM public.project_schedules
  WHERE project_id = v_report.project_id
  ORDER BY created_at DESC
  LIMIT 1;

  IF FOUND THEN
    SELECT
      COALESCE(
        jsonb_agg(
          CASE
            WHEN p_wbs_estimates ? (it->>'wbs_code') THEN
              (
                WITH calc AS (
                  SELECT
                    COALESCE((it->>'actual_pct')::numeric, 0) AS act_pct,
                    LEAST(
                      100,
                      GREATEST(
                        0,
                        COALESCE(
                          (p_wbs_estimates->(it->>'wbs_code')->>'pct')::numeric,
                          COALESCE((it->>'actual_pct')::numeric, 0)
                        )
                      )
                    ) AS est_pct
                )
                SELECT it || jsonb_build_object(
                  'client_estimate_pct', calc.est_pct,
                  'client_reviewed_actual_pct', calc.act_pct,
                  'client_review_status', CASE WHEN ABS(calc.act_pct - calc.est_pct) >= 0.5 THEN 'BEDA_PANDANG' ELSE 'SEPAKAT' END,
                  'client_estimate_note', NULLIF(trim(COALESCE(p_wbs_estimates->(it->>'wbs_code')->>'note', '')), ''),
                  'client_estimated_by', v_actor,
                  'client_estimated_at', v_now_iso
                )
                FROM calc
              )
            ELSE it
          END
        ),
        '[]'::jsonb
      )
    INTO v_updated_items
    FROM jsonb_array_elements(COALESCE(v_schedule.items, '[]'::jsonb)) it;

    SELECT COALESCE(
      ROUND(
        SUM(
          (
            COALESCE(
              (elem->>'client_estimate_pct')::numeric,
              (elem->>'actual_pct')::numeric,
              0
            ) / 100.0
          ) * COALESCE((elem->>'weight_pct')::numeric, 0)
        ),
        2
      ),
      0
    )
    INTO v_client_cum
    FROM jsonb_array_elements(v_updated_items) elem;

    UPDATE public.project_schedules
    SET items = v_updated_items,
        updated_at = now()
    WHERE id = v_schedule.id;
  ELSE
    v_client_cum := COALESCE(v_report.actual_cum_pct, 0);
  END IF;

  UPDATE public.daily_progress_reports
  SET client_acknowledged_by = v_actor,
      client_acknowledged_at = now(),
      review_meta = COALESCE(review_meta, '{}'::jsonb) || jsonb_build_object(
        'client_review_status', 'BEDA_PANDANG',
        'client_review_note', NULLIF(trim(COALESCE(p_note, '')), ''),
        'client_wbs_estimates', COALESCE(p_wbs_estimates, '{}'::jsonb),
        'client_estimated_cum_pct', v_client_cum,
        'client_reviewed_by', v_actor,
        'client_reviewed_at', v_now_iso
      ),
      updated_at = now()
  WHERE id = p_report_id;

  RETURN jsonb_build_object(
    'ok', true,
    'message', 'Penilaian versi Klien tercatat berdampingan secara adil tanpa menghapus capaian Kontraktor.',
    'client_estimated_cum_pct', v_client_cum
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_client_progress_review(uuid, text, text, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_client_progress_review(uuid, text, text, jsonb, text) TO authenticated;

-- 3. Sinkronkan respond_daily_client_request di seluruh salinan laporan proyek yang memuat request_id yang sama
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
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_report public.daily_progress_reports%ROWTYPE;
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

  IF COALESCE(v_report.is_batal, false) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Laporan sudah dibatalkan.');
  END IF;

  v_actor := COALESCE(NULLIF(trim(p_actor_name), ''), 'Klien Proyek');

  UPDATE public.daily_progress_reports dpr
  SET client_requests = (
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
        FROM jsonb_array_elements(COALESCE(dpr.client_requests, '[]'::jsonb)) AS elem
      ),
      updated_at = now()
  WHERE dpr.project_id = v_report.project_id
    AND NOT COALESCE(dpr.is_batal, false)
    AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements(COALESCE(dpr.client_requests, '[]'::jsonb)) AS x
      WHERE x->>'id' = p_request_id
    );

  RETURN jsonb_build_object('ok', true, 'message', 'Status permohonan dukungan berhasil diperbarui.');
END;
$function$;

REVOKE ALL ON FUNCTION public.respond_daily_client_request(uuid, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.respond_daily_client_request(uuid, text, text, text, text, text) TO authenticated;

-- 4. RPC append_daily_client_request: memungkinkan penambahan Permohonan Klien mandiri oleh Clerk/Pelaksana
--    tanpa terblokir meskipun laporan progres tanggal tersebut sudah dikoreksi/dikunci oleh jabatan lebih tinggi
CREATE OR REPLACE FUNCTION public.append_daily_client_request(
  p_report_id uuid,
  p_request jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_report public.daily_progress_reports%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Sesi login tidak ditemukan.');
  END IF;

  SELECT * INTO v_report FROM public.daily_progress_reports WHERE id = p_report_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Laporan harian tidak ditemukan.');
  END IF;

  IF NOT private.check_user_project_write_access(v_report.project_id) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Hanya personel pelaksana proyek yang dapat mengajukan permohonan.');
  END IF;

  IF COALESCE(v_report.is_batal, false) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Laporan sudah dibatalkan.');
  END IF;

  UPDATE public.daily_progress_reports
  SET client_requests = COALESCE(client_requests, '[]'::jsonb) || jsonb_build_array(p_request),
      updated_at = now()
  WHERE id = p_report_id;

  RETURN jsonb_build_object('ok', true, 'message', 'Permohonan dukungan berhasil ditambahkan ke laporan harian.');
END;
$function$;

REVOKE ALL ON FUNCTION public.append_daily_client_request(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.append_daily_client_request(uuid, jsonb) TO authenticated;

-- 5. Perluas verify_public_document agar juga memverifikasi QR / Nomor Laporan Progres Harian (PROYEKCAIR-LPH:...)
CREATE OR REPLACE FUNCTION public.verify_public_document(p_doc_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_doc record;
  v_rep public.daily_progress_reports%ROWTYPE;
  v_proj record;
  v_comp_name text;
  v_caller uuid := auth.uid();
  v_internal boolean;
  v_fin boolean := false;
  v_clean text := trim(COALESCE(p_doc_id, ''));
BEGIN
  IF v_clean = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ID Dokumen tidak valid');
  END IF;

  SELECT * INTO v_doc FROM public.documents
  WHERE id::text = v_clean OR document_no = v_clean OR verification_token = v_clean OR tte_qr_code = v_clean
  LIMIT 1;

  IF FOUND THEN
    v_internal := COALESCE(v_doc.audience_pov, 'KONTRAKTOR') = 'KONTRAKTOR'
                  OR v_doc.document_type IN ('MUTASI_KAS', 'PO_PENGADAAN');

    IF v_caller IS NOT NULL AND v_doc.project_id IS NOT NULL THEN
      v_fin := private.check_user_project_financial_access(v_doc.project_id);
    END IF;

    SELECT name, workspace_id INTO v_proj FROM public.projects WHERE id = v_doc.project_id;
    SELECT w.display_name INTO v_comp_name FROM public.workspaces w WHERE w.id = v_doc.workspace_id;

    IF v_internal AND NOT v_fin THEN
      RETURN jsonb_build_object(
        'ok', true,
        'restricted', true,
        'document_no', v_doc.document_no,
        'document_type', v_doc.document_type,
        'status', v_doc.status,
        'status_dokumen', COALESCE(v_doc.status_dokumen, 'DITERBITKAN'),
        'tte_qr_code', v_doc.tte_qr_code,
        'is_batal', COALESCE(v_doc.is_batal, false),
        'is_ganti', COALESCE(v_doc.is_ganti, false),
        'project_name', COALESCE(v_proj.name, 'Proyek Konstruksi'),
        'company_name', COALESCE(v_comp_name, 'Perusahaan'),
        'created_at', v_doc.created_at
      );
    END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'document_no', v_doc.document_no,
      'title', v_doc.title,
      'document_type', v_doc.document_type,
      'period_start', v_doc.period_start,
      'period_end', v_doc.period_end,
      'status', v_doc.status,
      'status_dokumen', COALESCE(v_doc.status_dokumen, 'DITERBITKAN'),
      'content_sha256', v_doc.content_sha256,
      'issued_at', v_doc.issued_at,
      'signer_name', v_doc.signer_name,
      'signer_role', v_doc.signer_role,
      'diperiksa_oleh', v_doc.diperiksa_oleh,
      'disetujui_oleh', v_doc.disetujui_oleh,
      'mengetahui_oleh', v_doc.mengetahui_oleh,
      'tte_qr_code', v_doc.tte_qr_code,
      'is_batal', COALESCE(v_doc.is_batal, false),
      'is_ganti', COALESCE(v_doc.is_ganti, false),
      'project_name', COALESCE(v_proj.name, 'Proyek Konstruksi'),
      'company_name', COALESCE(v_comp_name, 'Perusahaan'),
      'created_at', v_doc.created_at
    );
  END IF;

  -- Cek pada daily_progress_reports (Laporan Progres Harian — aman lintas Klien & Publik tanpa nilai finansial)
  SELECT * INTO v_rep FROM public.daily_progress_reports
  WHERE id::text = v_clean OR report_no = v_clean OR tte_qr_code = v_clean
  LIMIT 1;

  IF FOUND THEN
    SELECT name, workspace_id INTO v_proj FROM public.projects WHERE id = v_rep.project_id;
    SELECT w.display_name INTO v_comp_name FROM public.workspaces w WHERE w.id = COALESCE(v_rep.workspace_id, v_proj.workspace_id);

    RETURN jsonb_build_object(
      'ok', true,
      'document_no', v_rep.report_no,
      'title', 'Laporan Progres Harian · ' || COALESCE(v_rep.report_date::text, ''),
      'document_type', 'LAPORAN_HARIAN',
      'period_start', v_rep.report_date,
      'period_end', v_rep.report_date,
      'status', CASE WHEN COALESCE(v_rep.is_batal, false) THEN 'REVOKED' ELSE 'ISSUED' END,
      'status_dokumen', COALESCE(v_rep.status_dokumen, 'DITERBITKAN'),
      'issued_at', v_rep.created_at,
      'signer_name', v_rep.created_by_name,
      'signer_role', COALESCE(v_rep.review_meta->>'author_role', 'Pelaksana Lapangan'),
      'client_acknowledged_by', v_rep.client_acknowledged_by,
      'actual_cum_pct', v_rep.actual_cum_pct,
      'review_meta', COALESCE(v_rep.review_meta, '{}'::jsonb),
      'tte_qr_code', v_rep.tte_qr_code,
      'is_batal', COALESCE(v_rep.is_batal, false),
      'is_ganti', false,
      'project_name', COALESCE(v_proj.name, 'Proyek Konstruksi'),
      'company_name', COALESCE(v_comp_name, 'Perusahaan'),
      'created_at', v_rep.created_at
    );
  END IF;

  RETURN jsonb_build_object('ok', false, 'error', 'Dokumen tidak ditemukan pada sistem registrasi');
END;
$function$;

REVOKE ALL ON FUNCTION public.verify_public_document(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_public_document(text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
