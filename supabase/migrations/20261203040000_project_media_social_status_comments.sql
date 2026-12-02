-- ============================================================================
-- Migrasi Upgrade Fitur Sosial Feed ala Facebook & Perbaikan Mekanisme Komentar
-- - Kolom feeling_activity ("Merasa...") & tagged_people ("Bersama...")
-- - Dukungan media_type = 'TEXT' (Status Teks / Pre-Unggah tanpa wajib berkas)
-- - Hapus overload RPC react_project_media lama (anti-ambiguitas PostgREST)
-- - Upgrade RPC react_project_media: author_id, balas komentar (reply_to),
--   hapus komentar milik sendiri/pemilik post, & sinkronisasi likes_count akurat.
-- 100% Additive & Non-Destruktif (seluruh data & foto real existing tetap utuh!)
-- ============================================================================

DO $mig$
BEGIN
  ALTER TABLE public.project_media_assets
    ADD COLUMN IF NOT EXISTS feeling_activity text,
    ADD COLUMN IF NOT EXISTS tagged_people jsonb NOT NULL DEFAULT '[]'::jsonb;

  ALTER TABLE public.project_media_assets
    ALTER COLUMN media_url SET DEFAULT '';

  ALTER TABLE public.project_media_assets
    DROP CONSTRAINT IF EXISTS project_media_assets_media_type_check;

  ALTER TABLE public.project_media_assets
    ADD CONSTRAINT project_media_assets_media_type_check
    CHECK (media_type IN ('PHOTO', 'VIDEO', 'PDF', 'TEXT'));

  DROP FUNCTION IF EXISTS public.react_project_media(uuid, boolean, text, text, text);
  DROP FUNCTION IF EXISTS public.react_project_media(uuid, boolean, text, text, text, text, text, boolean);
END
$mig$;

CREATE OR REPLACE FUNCTION public.react_project_media(
  p_media_id uuid,
  p_add_like boolean DEFAULT false,
  p_comment text DEFAULT NULL,
  p_author_name text DEFAULT NULL,
  p_role text DEFAULT NULL,
  p_reaction_key text DEFAULT NULL,
  p_feedback_tag text DEFAULT NULL,
  p_is_client_special boolean DEFAULT false,
  p_reply_to_id text DEFAULT NULL,
  p_reply_to_author text DEFAULT NULL,
  p_delete_comment_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $func$
DECLARE
  v_row public.project_media_assets%ROWTYPE;
  v_uid uuid := auth.uid();
  v_uid_text text;
  v_notes jsonb;
  v_reactions jsonb;
  v_arr jsonb;
  v_key text;
  v_trimmed text;
  v_del_id text;
  v_target_note jsonb;
  v_likes integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'message', 'Sesi login tidak ditemukan.');
  END IF;

  SELECT * INTO v_row FROM public.project_media_assets WHERE id = p_media_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'Postingan atau media tidak ditemukan.');
  END IF;

  IF NOT public.check_user_project_access(v_row.project_id, v_uid) THEN
    RETURN jsonb_build_object('success', false, 'message', 'Anda tidak memiliki akses ke proyek ini.');
  END IF;

  v_uid_text := v_uid::text;
  v_notes := COALESCE(v_row.client_notes, '[]'::jsonb);
  v_reactions := COALESCE(v_row.reactions, '{}'::jsonb);

  -- 1. Toggle reaksi berbasis key ('mantap' | 'cepat' | 'k3_aman' | 'perlu_cek')
  v_key := LOWER(BTRIM(COALESCE(p_reaction_key, CASE WHEN p_add_like THEN 'mantap' ELSE '' END)));
  IF v_key IN ('mantap', 'cepat', 'k3_aman', 'perlu_cek') THEN
    v_arr := COALESCE(v_reactions -> v_key, '[]'::jsonb);
    IF v_arr ? v_uid_text THEN
      SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
      INTO v_arr
      FROM jsonb_array_elements_text(v_arr) AS elem
      WHERE elem <> v_uid_text;
    ELSE
      v_arr := v_arr || to_jsonb(v_uid_text);
    END IF;
    v_reactions := jsonb_set(v_reactions, ARRAY[v_key], v_arr, true);
  END IF;

  -- Hitung ulang total reaksi secara akurat agar tidak pernah drift
  SELECT COALESCE(SUM(jsonb_array_length(val)), 0)::integer
  INTO v_likes
  FROM jsonb_each(v_reactions) AS kv(k, val)
  WHERE jsonb_typeof(val) = 'array';

  -- 2. Hapus komentar (hanya penulis komentar atau pembuat postingan)
  v_del_id := NULLIF(BTRIM(COALESCE(p_delete_comment_id, '')), '');
  IF v_del_id IS NOT NULL THEN
    SELECT elem INTO v_target_note
    FROM jsonb_array_elements(v_notes) AS elem
    WHERE elem ->> 'id' = v_del_id
    LIMIT 1;

    IF v_target_note IS NULL THEN
      RETURN jsonb_build_object('success', false, 'message', 'Komentar tidak ditemukan atau sudah dihapus.');
    END IF;

    IF COALESCE(v_target_note ->> 'author_id', '') <> v_uid_text AND v_row.created_by <> v_uid THEN
      RETURN jsonb_build_object('success', false, 'message', 'Anda hanya dapat menghapus komentar milik sendiri.');
    END IF;

    SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
    INTO v_notes
    FROM jsonb_array_elements(v_notes) AS elem
    WHERE elem ->> 'id' <> v_del_id;
  END IF;

  -- 3. Tambah komentar biasa / balasan / Special Comment Klien
  v_trimmed := NULLIF(BTRIM(COALESCE(p_comment, '')), '');
  IF v_trimmed IS NOT NULL THEN
    v_notes := v_notes || jsonb_build_array(
      jsonb_build_object(
        'id', 'cmt-' || (extract(epoch from now()) * 1000)::bigint::text || '-' || substr(md5(random()::text), 1, 5),
        'author_id', v_uid_text,
        'author_name', COALESCE(NULLIF(BTRIM(p_author_name), ''), 'Anggota Proyek'),
        'role', COALESCE(NULLIF(BTRIM(p_role), ''), 'Anggota'),
        'text', LEFT(v_trimmed, 500),
        'is_client_special', COALESCE(p_is_client_special, false),
        'feedback_tag', NULLIF(UPPER(BTRIM(COALESCE(p_feedback_tag, ''))), ''),
        'reply_to_id', NULLIF(BTRIM(COALESCE(p_reply_to_id, '')), ''),
        'reply_to_author', NULLIF(BTRIM(COALESCE(p_reply_to_author, '')), ''),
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
$func$;

GRANT EXECUTE ON FUNCTION public.react_project_media(uuid, boolean, text, text, text, text, text, boolean, text, text, text) TO authenticated;
NOTIFY pgrst, 'reload schema';
