-- ============================================================================
-- Migrasi Upgrade Sosial & 2 Kanal Reel Harian (project_media_assets)
-- 100% Additive & Non-Destruktif (seluruh foto real existing tetap utuh!)
-- Tanggal: 2026-12-03
-- ============================================================================

ALTER TABLE public.project_media_assets
  ADD COLUMN IF NOT EXISTS reel_channel text NOT NULL DEFAULT 'RESMI'
    CHECK (reel_channel IN ('KOORDINASI', 'RESMI')),
  ADD COLUMN IF NOT EXISTS share_with_client boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS reactions jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS client_viewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS client_viewed_by text;

CREATE INDEX IF NOT EXISTS idx_project_media_assets_channel
  ON public.project_media_assets (project_id, reel_channel, media_date DESC);

-- Upgrade RPC react_project_media: mendukung 4 reaksi toggle (1 user = 1 toggle per reaksi)
-- serta Special Comment Klien dengan tag feedback (OK / PERBAIKAN / KLARIFIKASI)
CREATE OR REPLACE FUNCTION public.react_project_media(
  p_media_id uuid,
  p_add_like boolean DEFAULT false,
  p_comment text DEFAULT NULL,
  p_author_name text DEFAULT NULL,
  p_role text DEFAULT NULL,
  p_reaction_key text DEFAULT NULL,
  p_feedback_tag text DEFAULT NULL,
  p_is_client_special boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.project_media_assets%ROWTYPE;
  v_uid uuid := auth.uid();
  v_uid_text text;
  v_notes jsonb;
  v_reactions jsonb;
  v_arr jsonb;
  v_key text;
  v_trimmed text;
  v_likes integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'message', 'Sesi login tidak ditemukan.');
  END IF;

  SELECT * INTO v_row FROM public.project_media_assets WHERE id = p_media_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'Media tidak ditemukan.');
  END IF;

  IF NOT public.check_user_project_access(v_row.project_id, v_uid) THEN
    RETURN jsonb_build_object('success', false, 'message', 'Anda tidak memiliki akses ke proyek ini.');
  END IF;

  v_uid_text := v_uid::text;
  v_notes := COALESCE(v_row.client_notes, '[]'::jsonb);
  v_reactions := COALESCE(v_row.reactions, '{}'::jsonb);
  v_likes := COALESCE(v_row.likes_count, 0);

  -- Toggle reaksi berbasis key ('mantap' | 'cepat' | 'k3_aman' | 'perlu_cek')
  v_key := LOWER(BTRIM(COALESCE(p_reaction_key, CASE WHEN p_add_like THEN 'mantap' ELSE '' END)));
  IF v_key IN ('mantap', 'cepat', 'k3_aman', 'perlu_cek') THEN
    v_arr := COALESCE(v_reactions -> v_key, '[]'::jsonb);
    IF v_arr ? v_uid_text THEN
      -- Lepas toggle reaksi user
      SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
      INTO v_arr
      FROM jsonb_array_elements_text(v_arr) AS elem
      WHERE elem <> v_uid_text;
      v_likes := GREATEST(0, v_likes - 1);
    ELSE
      -- Tambah reaksi user
      v_arr := v_arr || to_jsonb(v_uid_text);
      v_likes := v_likes + 1;
    END IF;
    v_reactions := jsonb_set(v_reactions, ARRAY[v_key], v_arr, true);
  END IF;

  -- Tambah komentar biasa / Special Comment Klien
  v_trimmed := NULLIF(BTRIM(COALESCE(p_comment, '')), '');
  IF v_trimmed IS NOT NULL THEN
    v_notes := v_notes || jsonb_build_array(
      jsonb_build_object(
        'id', 'cmt-' || (extract(epoch from now()) * 1000)::bigint::text,
        'author_name', COALESCE(NULLIF(BTRIM(p_author_name), ''), 'Anggota Proyek'),
        'role', COALESCE(NULLIF(BTRIM(p_role), ''), 'Anggota'),
        'text', LEFT(v_trimmed, 500),
        'is_client_special', COALESCE(p_is_client_special, false),
        'feedback_tag', NULLIF(UPPER(BTRIM(COALESCE(p_feedback_tag, ''))), ''),
        'created_at', now()
      )
    );
  END IF;

  UPDATE public.project_media_assets
  SET
    likes_count = v_likes,
    reactions = v_reactions,
    client_notes = v_notes,
    updated_at = now()
  WHERE id = p_media_id;

  RETURN jsonb_build_object('success', true, 'message', 'Tanggapan berhasil disimpan.');
END;
$$;

GRANT EXECUTE ON FUNCTION public.react_project_media(uuid, boolean, text, text, text, text, text, boolean) TO authenticated;

-- RPC Jejak "Sudah Dilihat Klien" pada Reel
CREATE OR REPLACE FUNCTION public.mark_project_media_viewed(
  p_media_ids uuid[],
  p_viewer_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'message', 'Sesi login tidak ditemukan.');
  END IF;

  UPDATE public.project_media_assets
  SET
    client_viewed_at = COALESCE(client_viewed_at, now()),
    client_viewed_by = COALESCE(client_viewed_by, NULLIF(BTRIM(p_viewer_name), ''), 'Klien')
  WHERE id = ANY(p_media_ids)
    AND public.check_user_project_access(project_id, v_uid);

  RETURN jsonb_build_object('success', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.mark_project_media_viewed(uuid[], text) TO authenticated;

NOTIFY pgrst, 'reload schema';
