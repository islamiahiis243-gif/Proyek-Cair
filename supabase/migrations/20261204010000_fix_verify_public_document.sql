-- Koreksi AUD-05: pulihkan kontrak JSON asli verify_public_document (ok/error + kolom nyata)
-- sambil dokumen internal kontraktor untuk anon/non-finansial hanya menampilkan status keabsahan generik.
CREATE OR REPLACE FUNCTION public.verify_public_document(p_doc_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_doc record;
  v_proj record;
  v_comp_name text;
  v_caller uuid := auth.uid();
  v_internal boolean;
  v_fin boolean := false;
BEGIN
  IF p_doc_id IS NULL OR trim(p_doc_id) = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ID Dokumen tidak valid');
  END IF;

  SELECT * INTO v_doc FROM public.documents
  WHERE id::text = trim(p_doc_id) OR document_no = trim(p_doc_id) OR verification_token = trim(p_doc_id)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Dokumen tidak ditemukan pada sistem registrasi');
  END IF;

  v_internal := COALESCE(v_doc.audience_pov, 'KONTRAKTOR') = 'KONTRAKTOR'
                OR v_doc.document_type IN ('MUTASI_KAS', 'PO_PENGADAAN');

  IF v_caller IS NOT NULL AND v_doc.project_id IS NOT NULL THEN
    v_fin := private.check_user_project_financial_access(v_doc.project_id);
  END IF;

  SELECT name, workspace_id INTO v_proj FROM public.projects WHERE id = v_doc.project_id;
  SELECT w.display_name INTO v_comp_name FROM public.workspaces w WHERE w.id = v_doc.workspace_id;

  IF v_internal AND NOT v_fin THEN
    -- Status keabsahan generik saja untuk dokumen internal kontraktor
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
END;
$function$;

REVOKE ALL ON FUNCTION public.verify_public_document(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_public_document(text) TO anon, authenticated;
