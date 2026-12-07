-- ============================================================================
-- Migrasi: Mekanisme Pencegah & Eliminasi Duplikasi Entitas (Multi-Tenant)
-- 1. Fungsi kunci normalisasi baku (mengabaikan titik CV./PT./TB./UD., kurung, huruf besar/kecil, spasi ganda)
-- 2. Eliminasi baris ganda pada supplier_stores dengan menyelamatkan metadata kontak & relasi FK
-- 3. Penyeragaman penulisan nama toko/pemasok/perusahaan yang identik secara kunci baku ke bentuk kanonik terbersih
-- 4. Pemicu normalisasi & Unique Functional Index permanen pada supplier_stores
-- ============================================================================

CREATE OR REPLACE FUNCTION public.normalize_entity_dedup_key(raw_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT trim(
    regexp_replace(
      regexp_replace(
        lower(trim(coalesce(raw_text, ''))),
        '^(lainnya|toko\s+bebas)\s*:\s*',
        '',
        'i'
      ),
      '[.,:/\-_()''"\[\]{}\s]+',
      ' ',
      'g'
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.clean_entity_label_spacing(raw_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT trim(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(
            coalesce(raw_text, ''),
            '\m(PT|CV|UD|TB|PD|FA|KSU|KJPP|BUMN|BUMD)\.\s*',
            '\1 ',
            'gi'
          ),
          '\(\s+',
          '(',
          'g'
        ),
        '\s+\)',
        ')',
        'g'
      ),
      '\s+',
      ' ',
      'g'
    )
  );
$$;

-- 1. Bersihkan spasi & titik badan usaha pada supplier_stores terlebih dahulu
UPDATE public.supplier_stores
SET nama_toko = public.clean_entity_label_spacing(nama_toko)
WHERE nama_toko IS DISTINCT FROM public.clean_entity_label_spacing(nama_toko)
  AND trim(coalesce(nama_toko, '')) <> '';

-- 2. Gabungkan & eliminasi duplikasi pada supplier_stores per cakupan proyek
WITH ranked_stores AS (
  SELECT
    id,
    project_id,
    nama_toko,
    telepon,
    alamat,
    pic_toko,
    kategori,
    coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid) AS scope_key,
    public.normalize_entity_dedup_key(nama_toko) AS dedup_key,
    row_number() OVER (
      PARTITION BY
        coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid),
        public.normalize_entity_dedup_key(nama_toko)
      ORDER BY
        CASE
          WHEN length(regexp_replace(nama_toko, '[^A-Za-z]', '', 'g')) > 4
               AND nama_toko <> upper(nama_toko)
               AND nama_toko <> lower(nama_toko)
          THEN 1
          ELSE 0
        END DESC,
        CASE WHEN coalesce(is_active, true) THEN 1 ELSE 0 END DESC,
        CASE WHEN nullif(trim(coalesce(telepon, '')), '') IS NOT NULL THEN 1 ELSE 0 END DESC,
        created_at DESC,
        id ASC
    ) AS rn
  FROM public.supplier_stores
  WHERE public.normalize_entity_dedup_key(nama_toko) <> ''
),
winners AS (
  SELECT id AS winner_id, scope_key, dedup_key, nama_toko AS winner_name
  FROM ranked_stores
  WHERE rn = 1
),
duplicates AS (
  SELECT
    r.id AS dup_id,
    w.winner_id,
    r.telepon,
    r.alamat,
    r.pic_toko,
    r.kategori
  FROM ranked_stores r
  JOIN winners w
    ON w.scope_key = r.scope_key
   AND w.dedup_key = r.dedup_key
  WHERE r.rn > 1
),
enrich_winners AS (
  UPDATE public.supplier_stores s
  SET
    telepon = coalesce(nullif(trim(s.telepon), ''), d.telepon),
    alamat = coalesce(nullif(trim(s.alamat), ''), d.alamat),
    pic_toko = coalesce(nullif(trim(s.pic_toko), ''), d.pic_toko),
    kategori = coalesce(nullif(trim(s.kategori), ''), d.kategori)
  FROM (
    SELECT
      winner_id,
      max(nullif(trim(telepon), '')) AS telepon,
      max(nullif(trim(alamat), '')) AS alamat,
      max(nullif(trim(pic_toko), '')) AS pic_toko,
      max(nullif(trim(kategori), '')) AS kategori
    FROM duplicates
    GROUP BY winner_id
  ) d
  WHERE s.id = d.winner_id
  RETURNING s.id
),
repoint_pos AS (
  UPDATE public.purchase_orders po
  SET store_id = d.winner_id
  FROM duplicates d
  WHERE po.store_id = d.dup_id
  RETURNING po.id
)
DELETE FROM public.supplier_stores s
USING duplicates d
WHERE s.id = d.dup_id;

-- 3. Seragamkan variasi penulisan nama toko/pemasok pada riwayat transaksi ke nama pemenang baku di supplier_stores
UPDATE public.cash_transactions c
SET nama_toko = s.nama_toko
FROM public.supplier_stores s
WHERE (s.project_id = c.project_id OR s.project_id IS NULL)
  AND nullif(trim(coalesce(c.nama_toko, '')), '') IS NOT NULL
  AND public.normalize_entity_dedup_key(c.nama_toko) = public.normalize_entity_dedup_key(s.nama_toko)
  AND c.nama_toko IS DISTINCT FROM s.nama_toko;

UPDATE public.inventory_transactions i
SET nama_toko = s.nama_toko
FROM public.supplier_stores s
WHERE (s.project_id = i.project_id OR s.project_id IS NULL)
  AND nullif(trim(coalesce(i.nama_toko, '')), '') IS NOT NULL
  AND public.normalize_entity_dedup_key(i.nama_toko) = public.normalize_entity_dedup_key(s.nama_toko)
  AND i.nama_toko IS DISTINCT FROM s.nama_toko;

UPDATE public.inventory_transactions i
SET source_name = s.nama_toko
FROM public.supplier_stores s
WHERE (s.project_id = i.project_id OR s.project_id IS NULL)
  AND nullif(trim(coalesce(i.source_name, '')), '') IS NOT NULL
  AND public.normalize_entity_dedup_key(i.source_name) = public.normalize_entity_dedup_key(s.nama_toko)
  AND i.source_name IS DISTINCT FROM s.nama_toko;

UPDATE public.project_receipts pr
SET nama_toko = s.nama_toko
FROM public.supplier_stores s
WHERE (s.project_id = pr.project_id OR s.project_id IS NULL)
  AND nullif(trim(coalesce(pr.nama_toko, '')), '') IS NOT NULL
  AND public.normalize_entity_dedup_key(pr.nama_toko) = public.normalize_entity_dedup_key(s.nama_toko)
  AND pr.nama_toko IS DISTINCT FROM s.nama_toko;

-- 4. Pemicu normalisasi otomatis & Unique Functional Index permanen pada supplier_stores
CREATE OR REPLACE FUNCTION public.trg_fn_normalize_supplier_store()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  NEW.nama_toko := public.clean_entity_label_spacing(NEW.nama_toko);
  IF public.normalize_entity_dedup_key(NEW.nama_toko) = '' THEN
    RAISE EXCEPTION 'Nama toko rekanan tidak boleh kosong.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_normalize_supplier_store ON public.supplier_stores;
CREATE TRIGGER trg_normalize_supplier_store
BEFORE INSERT OR UPDATE OF nama_toko ON public.supplier_stores
FOR EACH ROW
EXECUTE FUNCTION public.trg_fn_normalize_supplier_store();

CREATE UNIQUE INDEX IF NOT EXISTS idx_supplier_stores_project_canonical_unique
ON public.supplier_stores (
  coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid),
  public.normalize_entity_dedup_key(nama_toko)
);
