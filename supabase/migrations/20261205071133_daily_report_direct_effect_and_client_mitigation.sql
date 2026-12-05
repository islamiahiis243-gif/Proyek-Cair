-- Migration: Direct-Effect Daily Report + Higher-Role Correction + Fair Client Progress Mitigation
-- 1. Kolom metadata tinjauan (hirarki koreksi atasan & penilaian versi klien) pada daily_progress_reports
ALTER TABLE public.daily_progress_reports
  ADD COLUMN IF NOT EXISTS review_meta jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 2. Perbarui RPC tanda terima Klien agar langsung berlaku tanpa menunggu antrean birokrasi TTE berantai
CREATE OR REPLACE FUNCTION public.acknowledge_daily_progress_report(
  p_report_id uuid,
  p_actor_name text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_report public.daily_progress_reports%ROWTYPE;
  v_actor text;
  v_now_iso text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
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

  UPDATE public.daily_progress_reports
  SET client_acknowledged_by = v_actor,
      client_acknowledged_at = now(),
      review_meta = COALESCE(review_meta, '{}'::jsonb) || jsonb_build_object(
        'client_review_status', 'SEPAKAT',
        'client_reviewed_by', v_actor,
        'client_reviewed_at', v_now_iso,
        'client_estimated_cum_pct', v_report.actual_cum_pct
      ),
      updated_at = now()
  WHERE id = p_report_id;

  -- Sinkronkan juga status sepakat pada item WBS jadwal induk yang dilaporkan di laporan ini
  UPDATE public.project_schedules ps
  SET items = (
        SELECT COALESCE(
          jsonb_agg(
            CASE
              WHEN EXISTS (
                SELECT 1
                FROM jsonb_array_elements(COALESCE(v_report.wbs_progress, '[]'::jsonb)) wp
                WHERE wp->>'wbs_code' = it->>'wbs_code'
              ) THEN
                it || jsonb_build_object(
                  'client_estimate_pct', COALESCE((it->>'actual_pct')::numeric, 0),
                  'client_estimate_note', NULL,
                  'client_estimated_by', v_actor,
                  'client_estimated_at', v_now_iso
                )
              ELSE it
            END
          ),
          '[]'::jsonb
        )
        FROM jsonb_array_elements(COALESCE(ps.items, '[]'::jsonb)) it
      ),
      updated_at = now()
  WHERE ps.project_id = v_report.project_id;

  RETURN jsonb_build_object('ok', true, 'message', 'Laporan berhasil disepakati sesuai pantauan lapangan Klien.');
END;
$function$;

REVOKE ALL ON FUNCTION public.acknowledge_daily_progress_report(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.acknowledge_daily_progress_report(uuid, text) TO authenticated;

-- 3. RPC baru: Penilaian / Mitigasi Versi Klien per Sub-Divisi WBS (tanpa menghapus klaim Kontraktor)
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
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_report public.daily_progress_reports%ROWTYPE;
  v_schedule public.project_schedules%ROWTYPE;
  v_actor text;
  v_now_iso text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_updated_items jsonb;
  v_client_cum numeric := 0;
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
    RETURN public.acknowledge_daily_progress_report(p_report_id, v_actor);
  END IF;

  -- Perbarui client_estimate_pct per WBS pada project_schedules (tanpa mengubah actual_pct Kontraktor!)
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
              it || jsonb_build_object(
                'client_estimate_pct', LEAST(100, GREATEST(0, COALESCE((p_wbs_estimates->(it->>'wbs_code')->>'pct')::numeric, COALESCE((it->>'actual_pct')::numeric, 0)))),
                'client_estimate_note', NULLIF(trim(COALESCE(p_wbs_estimates->(it->>'wbs_code')->>'note', '')), ''),
                'client_estimated_by', v_actor,
                'client_estimated_at', v_now_iso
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
