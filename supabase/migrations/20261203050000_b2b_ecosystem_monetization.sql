-- ============================================================================
-- Migrasi Ekosistem Monetisasi B2B & Bursa P2P Kontraktor (3-Kolom Feed)
-- 100% Additive & Non-Destruktif (seluruh data tenant real tetap utuh!)
-- ============================================================================

DO $mig$
BEGIN
  CREATE TABLE IF NOT EXISTS public.b2b_partner_placements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_name text NOT NULL,
    category text NOT NULL DEFAULT 'MATERIAL'
      CHECK (category IN ('MATERIAL', 'ALAT_BERAT', 'ASURANSI', 'PEMBIAYAAN', 'JASA_SUBKON', 'LAINNYA')),
    headline text NOT NULL,
    description text NOT NULL DEFAULT '',
    promo_badge text,
    contact_whatsapp text NOT NULL,
    cta_label text NOT NULL DEFAULT 'Minta Penawaran',
    cta_url text,
    target_pov text NOT NULL DEFAULT 'CONTRACTOR'
      CHECK (target_pov IN ('CONTRACTOR', 'CLIENT', 'BOTH')),
    status text NOT NULL DEFAULT 'PENDING'
      CHECK (status IN ('PENDING', 'ACTIVE', 'PAUSED', 'EXPIRED')),
    clicks_count integer NOT NULL DEFAULT 0 CHECK (clicks_count >= 0),
    leads_count integer NOT NULL DEFAULT 0 CHECK (leads_count >= 0),
    submitted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    submitted_workspace_id uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );

  CREATE TABLE IF NOT EXISTS public.p2p_resource_listings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid,
    contractor_name text NOT NULL,
    listing_type text NOT NULL DEFAULT 'SEWA_ALAT'
      CHECK (listing_type IN ('SEWA_ALAT', 'JASA_SUBKON', 'SURPLUS_MATERIAL')),
    title text NOT NULL,
    location text NOT NULL,
    rate_label text,
    contact_whatsapp text NOT NULL,
    notes text,
    is_active boolean NOT NULL DEFAULT true,
    inquiries_count integer NOT NULL DEFAULT 0 CHECK (inquiries_count >= 0),
    created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );

  CREATE INDEX IF NOT EXISTS idx_b2b_placements_status
    ON public.b2b_partner_placements (status, target_pov, created_at DESC);

  CREATE INDEX IF NOT EXISTS idx_p2p_listings_active
    ON public.p2p_resource_listings (is_active, created_at DESC);

  ALTER TABLE public.b2b_partner_placements ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.p2p_resource_listings ENABLE ROW LEVEL SECURITY;

  DROP POLICY IF EXISTS "b2b_select_active_or_own" ON public.b2b_partner_placements;
  CREATE POLICY "b2b_select_active_or_own" ON public.b2b_partner_placements
    FOR SELECT TO authenticated
    USING (status = 'ACTIVE' OR submitted_by = auth.uid());

  DROP POLICY IF EXISTS "b2b_insert_own" ON public.b2b_partner_placements;
  CREATE POLICY "b2b_insert_own" ON public.b2b_partner_placements
    FOR INSERT TO authenticated
    WITH CHECK (submitted_by = auth.uid());

  DROP POLICY IF EXISTS "b2b_update_own" ON public.b2b_partner_placements;
  CREATE POLICY "b2b_update_own" ON public.b2b_partner_placements
    FOR UPDATE TO authenticated
    USING (submitted_by = auth.uid());

  DROP POLICY IF EXISTS "b2b_delete_own" ON public.b2b_partner_placements;
  CREATE POLICY "b2b_delete_own" ON public.b2b_partner_placements
    FOR DELETE TO authenticated
    USING (submitted_by = auth.uid());

  DROP POLICY IF EXISTS "p2p_select_active_or_own" ON public.p2p_resource_listings;
  CREATE POLICY "p2p_select_active_or_own" ON public.p2p_resource_listings
    FOR SELECT TO authenticated
    USING (is_active = true OR created_by = auth.uid());

  DROP POLICY IF EXISTS "p2p_insert_own" ON public.p2p_resource_listings;
  CREATE POLICY "p2p_insert_own" ON public.p2p_resource_listings
    FOR INSERT TO authenticated
    WITH CHECK (created_by = auth.uid());

  DROP POLICY IF EXISTS "p2p_update_own" ON public.p2p_resource_listings;
  CREATE POLICY "p2p_update_own" ON public.p2p_resource_listings
    FOR UPDATE TO authenticated
    USING (created_by = auth.uid());

  DROP POLICY IF EXISTS "p2p_delete_own" ON public.p2p_resource_listings;
  CREATE POLICY "p2p_delete_own" ON public.p2p_resource_listings
    FOR DELETE TO authenticated
    USING (created_by = auth.uid());
END
$mig$;

CREATE OR REPLACE FUNCTION public.track_b2b_interaction(
  p_kind text,
  p_target_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $func$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'message', 'Sesi login tidak ditemukan.');
  END IF;

  IF p_kind = 'B2B_LEAD' THEN
    UPDATE public.b2b_partner_placements
    SET leads_count = leads_count + 1, clicks_count = clicks_count + 1, updated_at = now()
    WHERE id = p_target_id AND status = 'ACTIVE';
  ELSIF p_kind = 'P2P_INQUIRY' THEN
    UPDATE public.p2p_resource_listings
    SET inquiries_count = inquiries_count + 1, updated_at = now()
    WHERE id = p_target_id AND is_active = true;
  ELSE
    RETURN jsonb_build_object('success', false, 'message', 'Jenis interaksi tidak valid.');
  END IF;

  RETURN jsonb_build_object('success', true);
END;
$func$;

GRANT EXECUTE ON FUNCTION public.track_b2b_interaction(text, uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
