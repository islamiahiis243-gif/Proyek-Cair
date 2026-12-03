-- ============================================================================
-- Migrasi Pemakaian Paralel Multi-Pos BOQ & Pemakaian Non-BOQ (VO / Penunjang)
-- pada public.inventory_transactions
-- 100% Additive & Non-Destruktif (seluruh data tenant real tetap utuh!)
-- ============================================================================

DO $mig$
BEGIN
  ALTER TABLE public.inventory_transactions
    ADD COLUMN IF NOT EXISTS is_non_boq boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS non_boq_billing_type text,
    ADD COLUMN IF NOT EXISTS allocation_group_id text;

  ALTER TABLE public.inventory_transactions
    DROP CONSTRAINT IF EXISTS inventory_transactions_non_boq_billing_type_check;

  ALTER TABLE public.inventory_transactions
    ADD CONSTRAINT inventory_transactions_non_boq_billing_type_check
    CHECK (
      non_boq_billing_type IS NULL
      OR non_boq_billing_type IN ('TAGIH_KLIEN', 'BEBAN_KONTRAKTOR')
    );

  CREATE INDEX IF NOT EXISTS idx_inventory_transactions_allocation_group
    ON public.inventory_transactions (project_id, allocation_group_id)
    WHERE allocation_group_id IS NOT NULL;
END
$mig$;

NOTIFY pgrst, 'reload schema';
