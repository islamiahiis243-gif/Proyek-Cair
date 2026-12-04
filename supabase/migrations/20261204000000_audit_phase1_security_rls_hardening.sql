-- ============================================================================
-- FASE 1 AUDIT KEAMANAN, RLS & PRIVASI MULTI-POV (NON-DESTRUKTIF)
-- Menutup temuan: AUD-01, AUD-02, AUD-03, AUD-05, AUD-06, AUD-26, AUD-27,
--                 AUD-28, AUD-29, AUD-51 (default source_sheet), AUD-53, AUD-54
-- 100% aman bagi data nyata tenant uji (CV Menara Megah / PT IMK / UDU Project).
-- ============================================================================

-- 1. AUD-01: Hapus 4 RPC SECURITY DEFINER mutasi stok & kas usang (0 pemanggil di frontend)
DROP FUNCTION IF EXISTS public.record_inventory_mutation_scoped(
  uuid, uuid, uuid, uuid, text, numeric, timestamptz, text, text, text, text, text, text, text, text, text, uuid
);
DROP FUNCTION IF EXISTS public.reverse_inventory_transaction_scoped(uuid, uuid, uuid, text, uuid);
DROP FUNCTION IF EXISTS public.record_cash_mutation_scoped(
  uuid, uuid, uuid, text, numeric, timestamptz, text, text, text, text, text
);
DROP FUNCTION IF EXISTS public.reverse_cash_transaction_scoped(uuid, uuid, uuid, text, uuid);

-- 2. AUD-02: Pastikan 7 policy RLS permisif lama benar-benar dihapus (sinkron git & produksi)
DROP POLICY IF EXISTS boq_sections_authenticated ON public.boq_sections;
DROP POLICY IF EXISTS boq_items_authenticated ON public.boq_items;
DROP POLICY IF EXISTS inventory_transactions_authenticated ON public.inventory_transactions;
DROP POLICY IF EXISTS cash_transactions_authenticated ON public.cash_transactions;
DROP POLICY IF EXISTS documents_authenticated ON public.documents;
DROP POLICY IF EXISTS authenticated_update_inventory_workflow ON public.inventory_transactions;
DROP POLICY IF EXISTS authenticated_update_cash_workflow ON public.cash_transactions;

-- 3. AUD-03: Pastikan supplier_stores tidak pernah terbuka untuk project_id IS NULL
DROP POLICY IF EXISTS supplier_stores_financial_access ON public.supplier_stores;
CREATE POLICY supplier_stores_financial_access
  ON public.supplier_stores
  FOR ALL
  TO authenticated
  USING (
    project_id IS NOT NULL
    AND (SELECT private.check_user_project_financial_access(supplier_stores.project_id))
  )
  WITH CHECK (
    project_id IS NOT NULL
    AND (SELECT private.check_user_project_financial_access(supplier_stores.project_id))
  );

-- 4. AUD-05: Perketat verify_public_document agar anon tidak bisa mengenumerasi dokumen internal
CREATE OR REPLACE FUNCTION public.verify_public_document(p_doc_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_doc record;
  v_caller uuid := auth.uid();
  v_is_internal boolean;
  v_has_fin boolean := false;
BEGIN
  IF p_doc_id IS NULL OR length(trim(p_doc_id)) = 0 THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  IF v_caller IS NULL THEN
    -- Akses anon wajib memakai verification_token yang tidak dapat ditebak
    SELECT d.*, p.name AS project_name, c.legal_name AS contractor_name
    INTO v_doc
    FROM public.documents d
    LEFT JOIN public.projects p ON p.id = d.project_id
    LEFT JOIN public.companies c ON c.id = p.company_id
    WHERE d.verification_token = trim(p_doc_id)
    LIMIT 1;
  ELSE
    SELECT d.*, p.name AS project_name, c.legal_name AS contractor_name
    INTO v_doc
    FROM public.documents d
    LEFT JOIN public.projects p ON p.id = d.project_id
    LEFT JOIN public.companies c ON c.id = p.company_id
    WHERE d.verification_token = trim(p_doc_id)
       OR d.document_no = trim(p_doc_id)
       OR d.id::text = trim(p_doc_id)
    LIMIT 1;
  END IF;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  v_is_internal := (
    COALESCE(v_doc.audience_pov, 'KONTRAKTOR') = 'KONTRAKTOR'
    OR v_doc.document_type IN ('MUTASI_KAS', 'PO_PENGADAAN')
  );

  IF v_caller IS NOT NULL AND v_doc.project_id IS NOT NULL THEN
    v_has_fin := private.check_user_project_financial_access(v_doc.project_id);
  END IF;

  IF v_is_internal AND NOT v_has_fin THEN
    -- Kembalikan status keabsahan generik tanpa membocorkan judul/detail finansial internal
    RETURN jsonb_build_object(
      'found', true,
      'restricted', true,
      'document_no', v_doc.document_no,
      'status_dokumen', v_doc.status_dokumen,
      'is_batal', COALESCE(v_doc.is_batal, false),
      'created_at', v_doc.created_at,
      'project_name', 'Dokumen Internal Terbatas'
    );
  END IF;

  RETURN jsonb_build_object(
    'found', true,
    'restricted', false,
    'id', v_doc.id,
    'document_no', v_doc.document_no,
    'document_type', v_doc.document_type,
    'title', v_doc.title,
    'status_dokumen', v_doc.status_dokumen,
    'audience_pov', v_doc.audience_pov,
    'is_batal', COALESCE(v_doc.is_batal, false),
    'alasan_batal', v_doc.alasan_batal,
    'created_at', v_doc.created_at,
    'project_name', v_doc.project_name,
    'contractor_name', v_doc.contractor_name,
    'verification_token', v_doc.verification_token,
    'sha256_hash', v_doc.sha256_hash
  );
END;
$$;

REVOKE ALL ON FUNCTION public.verify_public_document(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_public_document(text) TO anon, authenticated;

-- 5. AUD-06: Perketat RLS SELECT project_media_assets agar Viewer/Klien hanya melihat kanal RESMI & share_with_client = true
DROP POLICY IF EXISTS project_media_assets_select_member ON public.project_media_assets;
CREATE POLICY project_media_assets_select_member
  ON public.project_media_assets
  FOR SELECT
  TO authenticated
  USING (
    (SELECT private.check_user_project_write_access(project_media_assets.project_id))
    OR (
      public.check_user_project_access(project_media_assets.project_id, (SELECT auth.uid()))
      AND COALESCE(project_media_assets.share_with_client, true) = true
      AND COALESCE(project_media_assets.reel_channel, 'RESMI') = 'RESMI'
    )
  );

-- 6. AUD-27: Perketat moderasi & integritas metrik pada b2b_partner_placements
DROP POLICY IF EXISTS b2b_insert_own ON public.b2b_partner_placements;
CREATE POLICY b2b_insert_own
  ON public.b2b_partner_placements
  FOR INSERT
  TO authenticated
  WITH CHECK (
    submitted_by = (SELECT auth.uid())
    AND status = 'PENDING'
    AND COALESCE(clicks_count, 0) = 0
    AND COALESCE(leads_count, 0) = 0
  );

DROP POLICY IF EXISTS b2b_update_own ON public.b2b_partner_placements;
CREATE POLICY b2b_update_own
  ON public.b2b_partner_placements
  FOR UPDATE
  TO authenticated
  USING (
    (submitted_by = (SELECT auth.uid()) AND status = 'PENDING')
    OR (SELECT private.is_platform_super_admin())
  )
  WITH CHECK (
    (submitted_by = (SELECT auth.uid()) AND status = 'PENDING')
    OR (SELECT private.is_platform_super_admin())
  );

-- 7. AUD-28: Nonaktifkan CASH_READ untuk peran VIEWER di katalog izin
UPDATE public.role_permission_catalog
SET active = false,
    change_reason = 'Audit Keamanan Fase 1: Viewer/Klien tidak memiliki akses baca arus kas'
WHERE role_code = 'VIEWER' AND permission_code = 'CASH_READ' AND active = true;

-- 8. AUD-29: Perketat audit_logs INSERT & blokir hard DELETE pada buku besar abadi (inventory_transactions & cash_transactions)
DROP POLICY IF EXISTS audit_logs_insert_auth ON public.audit_logs;
CREATE POLICY audit_logs_insert_auth
  ON public.audit_logs
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (actor_id = (SELECT auth.uid()) OR actor_id IS NULL)
    AND (
      workspace_id IS NULL
      OR (SELECT private.check_user_workspace_read_access(audit_logs.workspace_id))
    )
  );

DROP POLICY IF EXISTS inventory_transactions_write_scoped ON public.inventory_transactions;
CREATE POLICY inventory_transactions_insert_scoped
  ON public.inventory_transactions
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT private.check_user_project_write_access(inventory_transactions.project_id)));

CREATE POLICY inventory_transactions_update_scoped
  ON public.inventory_transactions
  FOR UPDATE
  TO authenticated
  USING ((SELECT private.check_user_project_write_access(inventory_transactions.project_id)))
  WITH CHECK ((SELECT private.check_user_project_write_access(inventory_transactions.project_id)));

DROP POLICY IF EXISTS cash_transactions_financial_access ON public.cash_transactions;
CREATE POLICY cash_transactions_select_financial
  ON public.cash_transactions
  FOR SELECT
  TO authenticated
  USING ((SELECT private.check_user_project_financial_access(cash_transactions.project_id)));

CREATE POLICY cash_transactions_insert_financial
  ON public.cash_transactions
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT private.check_user_project_financial_access(cash_transactions.project_id)));

CREATE POLICY cash_transactions_update_financial
  ON public.cash_transactions
  FOR UPDATE
  TO authenticated
  USING ((SELECT private.check_user_project_financial_access(cash_transactions.project_id)))
  WITH CHECK ((SELECT private.check_user_project_financial_access(cash_transactions.project_id)));

-- 9. AUD-51 (non-destruktif): Hapus default hardcoded 'Trainer & UDU Office' pada boq_sections & boq_items
ALTER TABLE public.boq_sections ALTER COLUMN source_sheet SET DEFAULT '';
ALTER TABLE public.boq_items ALTER COLUMN source_sheet SET DEFAULT '';

-- 10. AUD-54: Izinkan Viewer/Klien membaca media resmi (project_media_assets) di bucket receipts tanpa membuka nota finansial
DROP POLICY IF EXISTS receipts_select_official_media ON storage.objects;
CREATE POLICY receipts_select_official_media
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'receipts'
    AND EXISTS (
      SELECT 1
      FROM public.project_media_assets pma
      WHERE (pma.media_url = storage.objects.name OR pma.media_url LIKE '%' || storage.objects.name)
        AND COALESCE(pma.share_with_client, true) = true
        AND COALESCE(pma.reel_channel, 'RESMI') = 'RESMI'
        AND public.check_user_project_access(pma.project_id, (SELECT auth.uid()))
    )
  );

-- 11. AUD-26 & AUD-54: Hapus overload usang & cabut EXECUTE dari PUBLIC/anon pada RPC SECURITY DEFINER operasional
DROP FUNCTION IF EXISTS public.revoke_rfin(uuid);
DROP FUNCTION IF EXISTS public.issue_rfin_b(uuid, text, text, uuid[], interval);

DO $$
DECLARE
  fn record;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prosecdef = true
      AND p.proname IN (
        'issue_rfin_b',
        'redeem_rfin',
        'resolve_my_active_context',
        'revoke_rfin_invitation',
        'revoke_project_member_role',
        'acknowledge_daily_progress_report',
        'respond_daily_client_request',
        'react_project_media',
        'mark_project_media_viewed',
        'add_project_media_comment',
        'track_b2b_partner_event'
      )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon;', fn.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated;', fn.sig);
  END LOOP;
END;
$$;
