-- 1. Tambah kolom riwayat aktual mingguan & alasan revisi pada project_schedules
ALTER TABLE public.project_schedules
  ADD COLUMN IF NOT EXISTS weekly_actual_series jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS revision_reason text;

-- 2. Buat tabel arsip riwayat revisi jadwal proyek
CREATE TABLE IF NOT EXISTS public.project_schedule_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  workspace_id uuid,
  schedule_id uuid,
  revision text NOT NULL,
  change_reason text NOT NULL,
  change_source text NOT NULL DEFAULT 'MANUAL',
  start_date date NOT NULL,
  total_weeks integer NOT NULL,
  total_budget_rp numeric NOT NULL DEFAULT 0,
  snapshot jsonb NOT NULL,
  created_by uuid,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_project_schedule_revisions_project_created
  ON public.project_schedule_revisions (project_id, created_at DESC);

ALTER TABLE public.project_schedule_revisions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "project_schedule_revisions_select_policy" ON public.project_schedule_revisions;
CREATE POLICY "project_schedule_revisions_select_policy"
  ON public.project_schedule_revisions FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "project_schedule_revisions_insert_policy" ON public.project_schedule_revisions;
CREATE POLICY "project_schedule_revisions_insert_policy"
  ON public.project_schedule_revisions FOR INSERT
  TO authenticated
  WITH CHECK (true);

-- 3. Arsipkan jadwal 11 minggu existing milik UDU-01 sebelum migrasi ke Format Klien IMK (13 Minggu)
INSERT INTO public.project_schedule_revisions (
  project_id,
  workspace_id,
  schedule_id,
  revision,
  change_reason,
  change_source,
  start_date,
  total_weeks,
  total_budget_rp,
  snapshot,
  created_by,
  created_by_name
)
SELECT
  ps.project_id,
  ps.workspace_id,
  ps.id,
  ps.revision,
  'Arsip jadwal 11 minggu sebelum penyelarasan ke Format 6 Tahapan Klien PT. IMK (13 Minggu)',
  'MIGRATION',
  ps.start_date,
  ps.total_weeks,
  ps.total_budget_rp,
  jsonb_build_object(
    'title', ps.title,
    'work_name', ps.work_name,
    'location', ps.location,
    'boq_ref', ps.boq_ref,
    'contractor_name', ps.contractor_name,
    'revision', ps.revision,
    'start_date', ps.start_date,
    'total_weeks', ps.total_weeks,
    'retention_days', ps.retention_days,
    'retention_date', ps.retention_date,
    'total_budget_rp', ps.total_budget_rp,
    'week_dates', ps.week_dates,
    'items', ps.items,
    'weekly_actual_series', COALESCE(ps.weekly_actual_series, '[]'::jsonb)
  ),
  ps.created_by,
  COALESCE(ps.created_by_name, 'Sistem Migrasi')
FROM public.project_schedules ps
WHERE ps.project_id = '2506245e-ff3f-4313-b821-920ab368a5df'
  AND ps.total_weeks = 11
  AND NOT EXISTS (
    SELECT 1 FROM public.project_schedule_revisions r
    WHERE r.project_id = ps.project_id AND r.revision = ps.revision AND r.change_source = 'MIGRATION'
  );

-- 4. Perbarui jadwal UDU-01 ke Format 6 Tahapan Klien IMK (13 Minggu, mulai 2026-11-13, realisasi awal 23,92%)
UPDATE public.project_schedules
SET
  title = 'Time Schedule & Kurva "S" Pembangunan Gedung Kantor Operasional PT. UDU (Format IMK 13 Minggu)',
  work_name = 'Pembangunan Gedung Kantor Operasional PT. UDU Site PT. IMK',
  location = 'Site PT. IMK',
  boq_ref = 'BOQ Rev.03 + Pembobotan 6 Tahapan IMK',
  contractor_name = 'CV. Menara Megah',
  revision = '03',
  revision_reason = 'Penyelarasan pembobotan 6 tahapan Klien PT. IMK (13 Minggu, mulai 13-11-2026, realisasi awal 23,92%)',
  start_date = '2026-11-13',
  total_weeks = 13,
  retention_days = 30,
  retention_date = '2027-03-14',
  total_budget_rp = 720000000,
  week_dates = '[
    {"week": 1, "label": "M1", "date": "2026-11-13"},
    {"week": 2, "label": "M2", "date": "2026-11-20"},
    {"week": 3, "label": "M3", "date": "2026-11-27"},
    {"week": 4, "label": "M4", "date": "2026-12-04"},
    {"week": 5, "label": "M5", "date": "2026-12-11"},
    {"week": 6, "label": "M6", "date": "2026-12-18"},
    {"week": 7, "label": "M7", "date": "2026-12-25"},
    {"week": 8, "label": "M8", "date": "2027-01-01"},
    {"week": 9, "label": "M9", "date": "2027-01-08"},
    {"week": 10, "label": "M10", "date": "2027-01-15"},
    {"week": 11, "label": "M11", "date": "2027-01-22"},
    {"week": 12, "label": "M12", "date": "2027-01-29"},
    {"week": 13, "label": "M13", "date": "2027-02-05"}
  ]'::jsonb,
  weekly_actual_series = '[
    {"week": 1, "label": "M-01", "plannedCumPct": 3.5, "actualCumPct": 3.5},
    {"week": 2, "label": "M-02", "plannedCumPct": 8.0, "actualCumPct": 8.2},
    {"week": 3, "label": "M-03", "plannedCumPct": 17.0, "actualCumPct": 16.5},
    {"week": 4, "label": "M-04", "plannedCumPct": 25.0, "actualCumPct": 23.92},
    {"week": 5, "label": "M-05", "plannedCumPct": 37.0, "actualCumPct": null},
    {"week": 6, "label": "M-06", "plannedCumPct": 44.0, "actualCumPct": null},
    {"week": 7, "label": "M-07", "plannedCumPct": 50.0, "actualCumPct": null},
    {"week": 8, "label": "M-08", "plannedCumPct": 58.0, "actualCumPct": null},
    {"week": 9, "label": "M-09", "plannedCumPct": 66.0, "actualCumPct": null},
    {"week": 10, "label": "M-10", "plannedCumPct": 74.0, "actualCumPct": null},
    {"week": 11, "label": "M-11", "plannedCumPct": 82.0, "actualCumPct": null},
    {"week": 12, "label": "M-12", "plannedCumPct": 90.0, "actualCumPct": null},
    {"week": 13, "label": "M-13", "plannedCumPct": 100.0, "actualCumPct": null}
  ]'::jsonb,
  items = '[
    {"id": "imk-1.1", "wbs_code": "1.1", "boq_ref": "IV.B.10-11, IV.B.5-8", "division_code": "I. PERSIAPAN & PEMBONGKARAN", "name": "Persiapan & Mobilisasi Material", "budget_rp": 7200000, "weight_pct": 1.0, "start_week": 1, "end_week": 1, "weekly_weights": {"M1": 1.0}, "actual_pct": 100, "daily_status": "SELESAI", "actual_start_date": "2026-11-13", "actual_end_date": "2026-11-13", "provider_responsibility": "CAMPURAN"},
    {"id": "imk-1.2", "wbs_code": "1.2", "boq_ref": "IV.A.1-5", "division_code": "I. PERSIAPAN & PEMBONGKARAN", "name": "Pembongkaran Bangunan Lama", "budget_rp": 14400000, "weight_pct": 2.0, "start_week": 1, "end_week": 1, "weekly_weights": {"M1": 2.0}, "actual_pct": 100, "daily_status": "SELESAI", "actual_start_date": "2026-11-14", "actual_end_date": "2026-11-16", "provider_responsibility": "CAMPURAN"},
    {"id": "imk-1.3", "wbs_code": "1.3", "boq_ref": "I.A", "division_code": "I. PERSIAPAN & PEMBONGKARAN", "name": "Pembersihan Area & Pengukuran Bouwplank", "budget_rp": 3600000, "weight_pct": 0.5, "start_week": 1, "end_week": 1, "weekly_weights": {"M1": 0.5}, "actual_pct": 100, "daily_status": "SELESAI", "actual_start_date": "2026-11-16", "actual_end_date": "2026-11-17", "provider_responsibility": "KONTRAKTOR"},

    {"id": "imk-2.1", "wbs_code": "2.1", "boq_ref": "I.B + IV.B.1", "division_code": "II. PEKERJAAN STRUKTUR BAWAH", "name": "Pekerjaan Pondasi", "budget_rp": 36000000, "weight_pct": 5.0, "start_week": 2, "end_week": 3, "weekly_weights": {"M2": 2.5, "M3": 2.5}, "actual_pct": 90, "daily_status": "BERJALAN", "actual_start_date": "2026-11-18", "provider_responsibility": "KONTRAKTOR"},
    {"id": "imk-2.2", "wbs_code": "2.2", "boq_ref": "IV.B.7 + IV.B.1", "division_code": "II. PEKERJAAN STRUKTUR BAWAH", "name": "Urugan Tanah & Pemadatan Lantai Dasar", "budget_rp": 14400000, "weight_pct": 2.0, "start_week": 3, "end_week": 3, "weekly_weights": {"M3": 2.0}, "actual_pct": 100, "daily_status": "SELESAI", "actual_start_date": "2026-11-29", "actual_end_date": "2026-12-03", "provider_responsibility": "CAMPURAN"},
    {"id": "imk-2.3", "wbs_code": "2.3", "boq_ref": "I.C.1 + IV.B.1", "division_code": "II. PEKERJAAN STRUKTUR BAWAH", "name": "Pengecoran Lantai", "budget_rp": 28800000, "weight_pct": 4.0, "start_week": 3, "end_week": 4, "weekly_weights": {"M3": 2.0, "M4": 2.0}, "actual_pct": 0, "daily_status": "BELUM_MULAI", "provider_responsibility": "CAMPURAN"},

    {"id": "imk-3.1", "wbs_code": "3.1", "boq_ref": "I.H.1-5 + IV.B.1", "division_code": "III. PEKERJAAN STRUKTUR ATAS", "name": "Fabrikasi Kuda-Kuda Atap", "budget_rp": 21600000, "weight_pct": 3.0, "start_week": 2, "end_week": 3, "weekly_weights": {"M2": 1.5, "M3": 1.5}, "actual_pct": 100, "daily_status": "SELESAI", "actual_start_date": "2026-11-20", "actual_end_date": "2026-11-23", "provider_responsibility": "KONTRAKTOR"},
    {"id": "imk-3.2", "wbs_code": "3.2", "boq_ref": "I.D.2.4-5 + I.H.2-3", "division_code": "III. PEKERJAAN STRUKTUR ATAS", "name": "Pemasangan Struktur Dudukan Kuda-Kuda Atap", "budget_rp": 14400000, "weight_pct": 2.0, "start_week": 2, "end_week": 3, "weekly_weights": {"M2": 0.5, "M3": 1.5}, "actual_pct": 100, "daily_status": "SELESAI", "actual_start_date": "2026-11-21", "actual_end_date": "2026-11-28", "provider_responsibility": "CAMPURAN"},
    {"id": "imk-3.3", "wbs_code": "3.3", "boq_ref": "I.H.1-5 + IV.B.1", "division_code": "III. PEKERJAAN STRUKTUR ATAS", "name": "Instal Kuda-Kuda Atap", "budget_rp": 10800000, "weight_pct": 1.5, "start_week": 3, "end_week": 3, "weekly_weights": {"M3": 1.5}, "actual_pct": 100, "daily_status": "SELESAI", "actual_start_date": "2026-11-30", "actual_end_date": "2026-12-03", "provider_responsibility": "KONTRAKTOR"},
    {"id": "imk-3.4", "wbs_code": "3.4", "boq_ref": "I.H.6 + IV.B.1", "division_code": "III. PEKERJAAN STRUKTUR ATAS", "name": "Pemasangan Rangka Atap Baja Ringan & Penutup Atap", "budget_rp": 43200000, "weight_pct": 6.0, "start_week": 4, "end_week": 5, "weekly_weights": {"M4": 4.0, "M5": 2.0}, "actual_pct": 70, "daily_status": "BERJALAN", "actual_start_date": "2026-12-04", "provider_responsibility": "KONTRAKTOR"},
    {"id": "imk-3.5", "wbs_code": "3.5", "boq_ref": "I.H.7-8 + IV.B.1", "division_code": "III. PEKERJAAN STRUKTUR ATAS", "name": "Pemasangan Dinding Gebelan & Talang", "budget_rp": 14400000, "weight_pct": 2.0, "start_week": 5, "end_week": 5, "weekly_weights": {"M5": 2.0}, "actual_pct": 0, "daily_status": "BELUM_MULAI", "provider_responsibility": "KONTRAKTOR"},

    {"id": "imk-4.1", "wbs_code": "4.1", "boq_ref": "I.D.2.1-3 + IV.B.1", "division_code": "IV. PEKERJAAN ARSITEKTUR & FINISHING", "name": "Pemasangan Dinding Batako & Plester Aci", "budget_rp": 50400000, "weight_pct": 7.0, "start_week": 4, "end_week": 6, "weekly_weights": {"M4": 2.0, "M5": 3.0, "M6": 2.0}, "actual_pct": 25, "daily_status": "BERJALAN", "actual_start_date": "2026-11-25", "provider_responsibility": "KONTRAKTOR"},
    {"id": "imk-4.2", "wbs_code": "4.2", "boq_ref": "I.G.1-2 + IV.B.1", "division_code": "IV. PEKERJAAN ARSITEKTUR & FINISHING", "name": "Pembuatan & Pemasangan Kusen Jendela, Kaca & Pintu", "budget_rp": 36000000, "weight_pct": 5.0, "start_week": 6, "end_week": 8, "weekly_weights": {"M6": 2.0, "M7": 2.0, "M8": 1.0}, "actual_pct": 0, "daily_status": "BELUM_MULAI", "provider_responsibility": "KONTRAKTOR"},
    {"id": "imk-4.3", "wbs_code": "4.3", "boq_ref": "I.E + I.F + IV.B.1", "division_code": "IV. PEKERJAAN ARSITEKTUR & FINISHING", "name": "Pekerjaan Pemasangan Plafon", "budget_rp": 50400000, "weight_pct": 7.0, "start_week": 7, "end_week": 9, "weekly_weights": {"M7": 2.0, "M8": 3.0, "M9": 2.0}, "actual_pct": 0, "daily_status": "BELUM_MULAI", "provider_responsibility": "CAMPURAN"},
    {"id": "imk-4.4", "wbs_code": "4.4", "boq_ref": "I.D.1 + IV.B.1", "division_code": "IV. PEKERJAAN ARSITEKTUR & FINISHING", "name": "Pekerjaan Pemasangan Dinding Dalam (Sekat & Lapisan Kontainer)", "budget_rp": 64800000, "weight_pct": 9.0, "start_week": 5, "end_week": 8, "weekly_weights": {"M5": 3.0, "M6": 2.0, "M7": 2.0, "M8": 2.0}, "actual_pct": 0, "daily_status": "BELUM_MULAI", "provider_responsibility": "KONTRAKTOR"},
    {"id": "imk-4.5", "wbs_code": "4.5", "boq_ref": "I.D.1.13 + I.E.7,13 + I.F.6", "division_code": "IV. PEKERJAAN ARSITEKTUR & FINISHING", "name": "Pengecatan Dinding (Luar/Dalam) & Plafon", "budget_rp": 36000000, "weight_pct": 5.0, "start_week": 9, "end_week": 11, "weekly_weights": {"M9": 2.0, "M10": 2.0, "M11": 1.0}, "actual_pct": 0, "daily_status": "BELUM_MULAI", "provider_responsibility": "CAMPURAN"},
    {"id": "imk-4.6", "wbs_code": "4.6", "boq_ref": "I.C.2 + IV.B.1", "division_code": "IV. PEKERJAAN ARSITEKTUR & FINISHING", "name": "Pemasangan Keramik Lantai & Vinyl", "budget_rp": 36000000, "weight_pct": 5.0, "start_week": 10, "end_week": 12, "weekly_weights": {"M10": 2.0, "M11": 2.0, "M12": 1.0}, "actual_pct": 0, "daily_status": "BELUM_MULAI", "provider_responsibility": "KONTRAKTOR"},
    {"id": "imk-4.7", "wbs_code": "4.7", "boq_ref": "I.K + IV.B.1", "division_code": "IV. PEKERJAAN ARSITEKTUR & FINISHING", "name": "Pembuatan Teras, Ramp & Kanopi Atap", "budget_rp": 14400000, "weight_pct": 2.0, "start_week": 12, "end_week": 13, "weekly_weights": {"M12": 1.0, "M13": 1.0}, "actual_pct": 0, "daily_status": "BELUM_MULAI", "provider_responsibility": "CAMPURAN"},

    {"id": "imk-5.1", "wbs_code": "5.1", "boq_ref": "I.J.4 + IV.B.1", "division_code": "V. PEKERJAAN AREA TOILET & PANTRY", "name": "Pemasangan Pondasi & Sloof Toilet", "budget_rp": 7200000, "weight_pct": 1.0, "start_week": 3, "end_week": 3, "weekly_weights": {"M3": 1.0}, "actual_pct": 100, "daily_status": "SELESAI", "actual_start_date": "2026-11-20", "actual_end_date": "2026-11-27", "provider_responsibility": "CAMPURAN"},
    {"id": "imk-5.2", "wbs_code": "5.2", "boq_ref": "I.J.1-3 + IV.B.1", "division_code": "V. PEKERJAAN AREA TOILET & PANTRY", "name": "Pemasangan Dinding & Plafon Toilet", "budget_rp": 21600000, "weight_pct": 3.0, "start_week": 5, "end_week": 6, "weekly_weights": {"M5": 2.0, "M6": 1.0}, "actual_pct": 5, "daily_status": "BERJALAN", "provider_responsibility": "KONTRAKTOR"},
    {"id": "imk-5.3", "wbs_code": "5.3", "boq_ref": "I.J.5 + IV.B.1", "division_code": "V. PEKERJAAN AREA TOILET & PANTRY", "name": "Pemasangan Keramik Lantai & Dinding Toilet", "budget_rp": 14400000, "weight_pct": 2.0, "start_week": 8, "end_week": 9, "weekly_weights": {"M8": 1.0, "M9": 1.0}, "actual_pct": 0, "daily_status": "BELUM_MULAI", "provider_responsibility": "KONTRAKTOR"},
    {"id": "imk-5.4", "wbs_code": "5.4", "boq_ref": "I.G.1 + IV.B.1", "division_code": "V. PEKERJAAN AREA TOILET & PANTRY", "name": "Pembuatan & Pemasangan Kusen dan Pintu Toilet", "budget_rp": 10800000, "weight_pct": 1.5, "start_week": 9, "end_week": 10, "weekly_weights": {"M9": 1.0, "M10": 0.5}, "actual_pct": 0, "daily_status": "BELUM_MULAI", "provider_responsibility": "KONTRAKTOR"},
    {"id": "imk-5.5", "wbs_code": "5.5", "boq_ref": "I.H.6-8 + IV.B.1", "division_code": "V. PEKERJAAN AREA TOILET & PANTRY", "name": "Pemasangan Atap Area Toilet", "budget_rp": 10800000, "weight_pct": 1.5, "start_week": 10, "end_week": 11, "weekly_weights": {"M10": 1.0, "M11": 0.5}, "actual_pct": 0, "daily_status": "BELUM_MULAI", "provider_responsibility": "KONTRAKTOR"},
    {"id": "imk-5.6", "wbs_code": "5.6", "boq_ref": "I.E.7,13 + IV.B.1", "division_code": "V. PEKERJAAN AREA TOILET & PANTRY", "name": "Pengecatan Dinding & Plafon Toilet", "budget_rp": 14400000, "weight_pct": 2.0, "start_week": 11, "end_week": 12, "weekly_weights": {"M11": 1.0, "M12": 1.0}, "actual_pct": 0, "daily_status": "BELUM_MULAI", "provider_responsibility": "KONTRAKTOR"},

    {"id": "imk-6.1", "wbs_code": "6.1", "boq_ref": "II.A-D + IV.B.2", "division_code": "VI. PEKERJAAN MEP (MEKANIKAL, ELEKTRIKAL & PLUMBING)", "name": "Instalasi Pipa Air Bersih, Air Kotor & Sanitary", "budget_rp": 28800000, "weight_pct": 4.0, "start_week": 8, "end_week": 12, "weekly_weights": {"M8": 1.0, "M9": 1.0, "M10": 1.0, "M11": 1.0}, "actual_pct": 8, "daily_status": "BERJALAN", "provider_responsibility": "CAMPURAN"},
    {"id": "imk-6.2", "wbs_code": "6.2", "boq_ref": "III.A + IV.B.3", "division_code": "VI. PEKERJAAN MEP (MEKANIKAL, ELEKTRIKAL & PLUMBING)", "name": "Instalasi Kabel Listrik, Panel & Penerangan", "budget_rp": 86400000, "weight_pct": 12.0, "start_week": 9, "end_week": 13, "weekly_weights": {"M9": 1.0, "M10": 1.5, "M11": 2.5, "M12": 4.0, "M13": 3.0}, "actual_pct": 0, "daily_status": "BELUM_MULAI", "provider_responsibility": "KONTRAKTOR"},
    {"id": "imk-6.3", "wbs_code": "6.3", "boq_ref": "III.B + IV.B.3", "division_code": "VI. PEKERJAAN MEP (MEKANIKAL, ELEKTRIKAL & PLUMBING)", "name": "Instalasi Tata Udara (AC)", "budget_rp": 28800000, "weight_pct": 4.0, "start_week": 12, "end_week": 13, "weekly_weights": {"M12": 1.0, "M13": 3.0}, "actual_pct": 0, "daily_status": "BELUM_MULAI", "provider_responsibility": "CAMPURAN"}
  ]'::jsonb,
  updated_at = now()
WHERE project_id = '2506245e-ff3f-4313-b821-920ab368a5df';

-- 5. Sinkronkan log kendala cuaca dari file IMK (hanya tambah tanggal yang belum ada agar data real tidak terhapus)
INSERT INTO public.project_weather_logs (
  workspace_id,
  project_id,
  log_date,
  started_at,
  ended_at,
  kondisi,
  dampak,
  durasi_henti_menit,
  catatan,
  created_by_name
)
SELECT
  p.workspace_id,
  '2506245e-ff3f-4313-b821-920ab368a5df'::uuid,
  v.log_date::date,
  v.started_at::timestamptz,
  v.ended_at::timestamptz,
  v.kondisi,
  v.dampak,
  v.durasi_henti_menit,
  v.catatan,
  'Sinkronisasi Log Cuaca IMK'
FROM public.projects p
CROSS JOIN (
  VALUES
    ('2026-11-17', '2026-11-17T13:00:00+07:00', '2026-11-17T15:00:00+07:00', 'HUJAN_RINGAN', 'HENTI_KERJA', 120, '[IMK] Hujan Sedang 1,5 jam — Galian Tanah Pondasi'),
    ('2026-11-18', '2026-11-18T14:00:00+07:00', '2026-11-18T15:00:00+07:00', 'HUJAN_RINGAN', 'HENTI_KERJA', 60, '[IMK] Hujan Sedang 1 jam — Galian & Bekisting Pondasi'),
    ('2026-11-24', '2026-11-24T13:00:00+07:00', '2026-11-24T15:30:00+07:00', 'HUJAN_RINGAN', 'HENTI_KERJA', 150, '[IMK] Hujan Sedang 1,5 jam (hilang 2,5 jam kerja)'),
    ('2026-11-26', '2026-11-26T15:00:00+07:00', '2026-11-26T16:00:00+07:00', 'HUJAN_RINGAN', 'HENTI_KERJA', 60, '[IMK] Hujan Sedang 1 jam'),
    ('2026-11-29', '2026-11-29T13:00:00+07:00', '2026-11-29T16:00:00+07:00', 'HUJAN_DERAS', 'HENTI_KERJA', 180, '[IMK] Hujan Lebat 3 jam'),
    ('2026-11-30', '2026-11-30T11:00:00+07:00', '2026-11-30T16:00:00+07:00', 'HUJAN_DERAS', 'HENTI_KERJA', 300, '[IMK] Hujan Lebat 5 jam — Pemasangan Atap'),
    ('2026-12-01', '2026-12-01T12:00:00+07:00', '2026-12-01T16:00:00+07:00', 'HUJAN_DERAS', 'HENTI_KERJA', 240, '[IMK] Hujan Lebat 4 jam — Pemasangan Atap')
) AS v(log_date, started_at, ended_at, kondisi, dampak, durasi_henti_menit, catatan)
WHERE p.id = '2506245e-ff3f-4313-b821-920ab368a5df'::uuid
  AND NOT EXISTS (
    SELECT 1 FROM public.project_weather_logs w
    WHERE w.project_id = '2506245e-ff3f-4313-b821-920ab368a5df'::uuid
      AND w.log_date = v.log_date::date
  );
