-- Pisahkan peran Pengamat menjadi Pengamat (Klien) [VIEWER] dan Pengamat (Kontraktor) [CONTRACTOR_OBSERVER]
UPDATE public.role_catalog
SET
  display_name = 'Pengamat (Klien)',
  description = 'Akses pantau eksternal untuk pihak Klien: progres Kurva S, laporan harian resmi, media resmi, dan kesiapan Jatah Klien. Terkunci dari data internal kontraktor.'
WHERE role_code = 'VIEWER';

INSERT INTO public.role_catalog (role_code, display_name, description, sort_order, active)
VALUES (
  'CONTRACTOR_OBSERVER',
  'Pengamat (Kontraktor)',
  'Akses pantau read-only internal kontraktor (Auditor/Owner): seluruh dasbor, gudang, kas, album nota, kurva S, dan laporan PDF tanpa hak ubah.',
  75,
  true
)
ON CONFLICT (role_code) DO UPDATE
SET
  display_name = EXCLUDED.display_name,
  description = EXCLUDED.description,
  sort_order = EXCLUDED.sort_order,
  active = true;
