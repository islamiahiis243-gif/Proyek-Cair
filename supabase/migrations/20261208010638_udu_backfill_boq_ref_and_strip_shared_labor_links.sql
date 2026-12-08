-- ============================================================================
-- Migrasi: Backfill boq_ref pada wbs_progress & bersihkan tautan upah bersama
-- (IV/B/1, IV/B/2, IV/B/3) dari work_items seluruh Laporan Harian UDU-01
-- ============================================================================

DO $$
DECLARE
  v_project_id uuid;
BEGIN
  SELECT id INTO v_project_id
  FROM public.projects
  WHERE project_code = 'UDU-01'
  LIMIT 1;

  IF v_project_id IS NULL THEN
    RETURN;
  END IF;

  -- 1) Backfill boq_ref pada wbs_progress dari project_schedules.items
  UPDATE public.daily_progress_reports r
  SET
    wbs_progress = (
      SELECT COALESCE(
        jsonb_agg(
          CASE
            WHEN s.boq_ref IS NOT NULL AND COALESCE(wp->>'boq_ref', '') = ''
              THEN wp || jsonb_build_object('boq_ref', s.boq_ref)
            ELSE wp
          END
          ORDER BY wp_ord
        ),
        '[]'::jsonb
      )
      FROM jsonb_array_elements(COALESCE(r.wbs_progress, '[]'::jsonb)) WITH ORDINALITY AS t(wp, wp_ord)
      LEFT JOIN LATERAL (
        SELECT sit->>'boq_ref' AS boq_ref
        FROM public.project_schedules ps,
             jsonb_array_elements(ps.items) sit
        WHERE ps.project_id = v_project_id
          AND sit->>'wbs_code' = wp->>'wbs_code'
        LIMIT 1
      ) s ON true
    ),
    -- 2) Bersihkan IV/B/1, IV/B/2, IV/B/3 dari boq_links jika work_item memiliki item BOQ eksklusif fase,
    --    serta seragamkan istilah "Kurva S Plan" menjadi "Kurva S Rencana"
    work_items = (
      SELECT COALESCE(
        jsonb_agg(
          (
            CASE
              WHEN jsonb_array_length(filtered.clean_links) > 0
                   AND jsonb_array_length(filtered.clean_links) < jsonb_array_length(COALESCE(wi->'boq_links', '[]'::jsonb))
                THEN wi || jsonb_build_object(
                  'boq_links', filtered.clean_links,
                  'kode_boq', filtered.clean_codes,
                  'boq_item_id', filtered.clean_links->0->>'boq_item_id'
                )
              ELSE wi
            END
          ) || (
            CASE
              WHEN COALESCE(wi->>'catatan', '') LIKE '%Kurva S Plan%'
                THEN jsonb_build_object('catatan', replace(wi->>'catatan', 'Kurva S Plan', 'Kurva S Rencana'))
              ELSE '{}'::jsonb
            END
          )
          ORDER BY wi_ord
        ),
        '[]'::jsonb
      )
      FROM jsonb_array_elements(COALESCE(r.work_items, '[]'::jsonb)) WITH ORDINALITY AS w(wi, wi_ord)
      CROSS JOIN LATERAL (
        SELECT
          COALESCE(jsonb_agg(bl ORDER BY bl_ord), '[]'::jsonb) AS clean_links,
          COALESCE(string_agg(bl->>'kode_boq', ', ' ORDER BY bl_ord), '') AS clean_codes
        FROM jsonb_array_elements(COALESCE(wi->'boq_links', '[]'::jsonb)) WITH ORDINALITY AS b(bl, bl_ord)
        WHERE COALESCE(bl->>'kode_boq', '') NOT IN ('IV/B/1', 'IV/B/2', 'IV/B/3')
      ) filtered
    ),
    updated_at = now()
  WHERE r.project_id = v_project_id;
END $$;
