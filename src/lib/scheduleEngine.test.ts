import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  applyClerkStatusUpdate,
  buildAutoDailyReportFromSchedule,
  buildScheduleFromBoq,
  buildWbsBoqDrilldown,
  computeDailyReportScheduleSyncPreview,
  computeServiceBoqProgressFromSchedule,
  computeSuggestedActualPct,
  evaluateAutoLiveCurve,
  evaluateBoqBaselineDrift,
  evaluateClientSuppliedReadiness,
  evaluateEarnedValueMetrics,
  evaluateLookAheadMaterialAlerts,
  evaluateOutOfSequenceStatus,
  evaluateProgressMaterialGuardrail,
  evaluateScheduleProgress,
  expandWbsCodePrefixes,
  extractNonBoqVoItems,
  matchBoqItemsToWbs,
  parseScheduleCsv,
  parseScheduleExcelBuffer,
  previewScheduleChangeImpact,
  recalculateScheduleWeightsFromBoq,
  reconcileScheduleDraftWithExisting,
  shiftScheduleWeeks,
  upsertWeeklyActualSeries,
  buildWbsScheduleStepTicks,
  stepWbsPctByHalfSchedule,
  getRoleHierarchyRank,
  evaluateReportCorrectionAccess,
  canRoleEditScheduleItem,
  evaluateContractorClientMitigation,
  searchWbsAndBoqForWorkAutocomplete,
} from './scheduleEngine';
import { createDefaultHseChecklist } from './dailyProgressEngine';
import type { DailyProgressReport, ItemBarang, MutasiBarang, MutasiKas, ProjectSchedule, PurchaseOrder } from '../types';

const makeItem = (overrides: Partial<ItemBarang> & { id: string; kode_boq: string; nama_barang: string }): ItemBarang => ({
  kategori: 'Sipil',
  satuan: 'unit',
  qty_boq: 10,
  is_stock_item: true,
  has_stock_history: false,
  qty_tambahan_disetujui: 0,
  target_kebutuhan_total: overrides.qty_boq ?? 10,
  qty_masuk_total: 0,
  qty_keluar_total: 0,
  qty_pemenuhan_sisa: overrides.qty_boq ?? 10,
  progress_pemenuhan: 0,
  status_pemenuhan: 'Belum dipenuhi',
  harga_satuan: 100000,
  stok_saat_ini: 0,
  stok_minimum: 0,
  status: 'Belum Dicatat',
  ...overrides,
});

const SAMPLE_CSV = `"TIME SCHEDULE & KURVA ""S"" RENCANA PELAKSANAAN PEKERJAAN",,,,,,,,,,,,,,,,
Proyek: Pembangunan Office & Trainer Room 250 m² | Kontraktor: CV. Contoh Konstruksi,,,,,,,,,,,,,,,,
Nama Pekerjaan,Pembangunan Office & Trainer Room (250 m²),,,,,,,,,,,,,,,
Lokasi Pekerjaan,Area Proyek Utama,,,,,,,,,,,,,,,
BOQ Ref,rev.03_BOQ,,,,,,,,,,,,,,,
Pelaksana Konstruksi,CV. Contoh Konstruksi,,,,,,,,,,,,,,,
Nilai Total Proyek,720000000,,,,,,,,,,,,,,,
Waktu Pelaksanaan,12 Minggu (3 Bulan); Start: 13-11-26,,,,,,,,,,,,,,,
Rev.,01,,,,,,,,,,,,,,,
No.,Uraian Pekerjaan / Sub-Divisi,Jumlah Biaya (Rp),Bobot (%),JADWAL PELAKSANAAN PEKERJAAN (MINGGU KE-),,,,,,,,,,,,Retensi
,,,,M1,M2,M3,M4,M5,M6,M7,M8,M9,M10,M11,M12,30_D
I. SIPIL,,,,,,,,,,,,,,,,
I.A,Pekerjaan Bowplank,2168500,0.30118055,0.15059028,0.15059028,,,,,,,,,,,
I.B,Pekerjaan Batu Pondasi,12401323,1.72240597,,0.57413532,0.57413532,0.57413532,,,,,,,,,
I.D.2.2-5,"Plesteran, Acian, Sloof & Kolom",14480133,2.01112958,,,0.33518826,0.33518826,0.33518826,0.33518826,0.33518826,0.33518826,,,,,
IV. JASA & MANPOWER,,,,,,,,,,,,,,,,
IV.B.1-4,"Tenaga Kerja Sipil, Plumbing, Electrical, Supervisor",180000000,25,2.08333333,2.08333333,2.08333333,2.08333333,2.08333333,2.08333333,2.08333333,2.08333333,2.08333333,2.08333333,2.08333333,2.08333333,
,,,TIMELINE,2026-11-13,2026-11-20,2026-11-27,2026-12-04,2026-12-11,2026-12-18,2026-12-25,2027-01-01,2027-01-08,2027-01-15,2027-01-22,2027-01-29,2027-02-28`;

test('parseScheduleCsv parses metadata, weeks, quoted commas, and time-based flags accurately', () => {
  const res = parseScheduleCsv(SAMPLE_CSV);
  assert.equal(res.success, true);
  assert.ok(res.draft);
  assert.equal(res.draft.total_weeks, 12);
  assert.equal(res.draft.start_date, '2026-11-13');
  assert.equal(res.draft.retention_date, '2027-02-28');
  assert.equal(res.draft.retention_days, 30);
  assert.equal(res.draft.items.length, 4);

  const bowplank = res.draft.items[0];
  assert.equal(bowplank.wbs_code, 'I.A');
  assert.equal(bowplank.start_week, 1);
  assert.equal(bowplank.end_week, 2);
  assert.equal(bowplank.is_time_based, false);

  const plesteran = res.draft.items[2];
  assert.equal(plesteran.wbs_code, 'I.D.2.2-5');
  assert.equal(plesteran.name, 'Plesteran, Acian, Sloof & Kolom');
  assert.equal(plesteran.start_week, 3);
  assert.equal(plesteran.end_week, 8);

  const manpower = res.draft.items[3];
  assert.equal(manpower.wbs_code, 'IV.B.1-4');
  assert.equal(manpower.is_time_based, true);
});

test('expandWbsCodePrefixes and matchBoqItemsToWbs handle range codes like I.D.2.2-5 and slash/repeated-letter BOQ codes', () => {
  assert.deepEqual(expandWbsCodePrefixes('I.D.2.2-5'), ['I.D.2.2', 'I.D.2.3', 'I.D.2.4', 'I.D.2.5']);
  const materials: ItemBarang[] = [
    makeItem({ id: 'm1', kode_boq: 'I.D.2.2.01', nama_barang: 'Semen', satuan: 'zak', qty_boq: 100, harga_satuan: 60000 }),
    makeItem({ id: 'm2', kode_boq: 'I/D/D.2.5/9', nama_barang: 'Pasir Plester', satuan: 'm3', qty_boq: 20, harga_satuan: 300000 }),
    makeItem({ id: 'm3', kode_boq: 'I/C/C.1/1', nama_barang: 'Beton Ready Mix', satuan: 'm3', qty_boq: 30, harga_satuan: 950000 }),
    makeItem({ id: 'm4', kode_boq: 'I/C/C.10/1', nama_barang: 'Bukan C.1', satuan: 'm3', qty_boq: 5, harga_satuan: 100000 }),
    makeItem({ id: 'm5', kode_boq: 'II/B/3', nama_barang: 'Pipa Air Bersih', satuan: 'btg', qty_boq: 25, harga_satuan: 85000 }),
    makeItem({ id: 'm6', kode_boq: 'IV/B/2', nama_barang: 'Tukang Sipil', satuan: 'oh', qty_boq: 10, harga_satuan: 200000 }),
  ];

  const matchedRange = matchBoqItemsToWbs('I.D.2.2-5', materials);
  assert.deepEqual(matchedRange.map((m) => m.id), ['m1', 'm2']);

  const matchedSlab = matchBoqItemsToWbs('I.C.1', materials);
  assert.deepEqual(matchedSlab.map((m) => m.id), ['m3']); // Anti false-match C.10

  const matchedPlumbing = matchBoqItemsToWbs('II', materials);
  assert.deepEqual(matchedPlumbing.map((m) => m.id), ['m5']);

  const matchedManpower = matchBoqItemsToWbs('IV.B.1-4', materials);
  assert.deepEqual(matchedManpower.map((m) => m.id), ['m6']);
});

test('computeSuggestedActualPct uses warehouse KELUAR ratio for physical WBS and calendar days for time-based WBS', () => {
  const schedule: ProjectSchedule = {
    id: 'sch-1',
    project_id: 'prj-1',
    title: 'Jadwal Uji',
    revision: '01',
    start_date: '2026-11-13',
    total_weeks: 12,
    retention_days: 30,
    total_budget_rp: 100000000,
    week_dates: Array.from({ length: 12 }, (_, i) => ({
      week: i + 1,
      label: `M${i + 1}`,
      date: `2026-11-${String(13 + i * 7).padStart(2, '0')}`,
    })),
    items: [
      {
        id: 'w1',
        wbs_code: 'I.B',
        division_code: 'I. SIPIL',
        name: 'Batu Pondasi',
        budget_rp: 12000000,
        weight_pct: 50,
        weekly_weights: { M2: 25, M3: 25 },
        start_week: 2,
        end_week: 3,
        is_time_based: false,
        actual_pct: 0,
      },
      {
        id: 'w2',
        wbs_code: 'IV.B.1-4',
        division_code: 'IV. JASA',
        name: 'Tenaga Kerja',
        budget_rp: 12000000,
        weight_pct: 50,
        weekly_weights: { M1: 25, M2: 25 },
        start_week: 1,
        end_week: 2,
        is_time_based: true,
        actual_pct: 0,
      },
    ],
  };

  const materials: ItemBarang[] = [
    makeItem({ id: 'm1', kode_boq: 'I.B.01', nama_barang: 'Batu Kali', satuan: 'm3', qty_boq: 10, harga_satuan: 250000 }),
  ];
  const txs: MutasiBarang[] = [
    {
      id: 't1',
      barang_id: 'm1',
      nama_barang: 'Batu Kali',
      jenis: 'KELUAR',
      jumlah: 6,
      satuan: 'm3',
      tujuan_keperluan: 'Pondasi',
      pic_penerima_penyerah: 'Mandor',
      tanggal: '2026-11-21',
      stok_sebelum: 10,
      stok_sesudah: 4,
      status_dokumen: 'DITERBITKAN',
    },
  ];

  const physSug = computeSuggestedActualPct(schedule.items[0], materials, txs, '2026-11-20', schedule);
  assert.equal(physSug.basis, 'GUDANG_KELUAR');
  assert.equal(physSug.suggestedPct, 60);

  const timeSug = computeSuggestedActualPct(schedule.items[1], materials, txs, '2026-11-20', schedule);
  assert.equal(timeSug.basis, 'HARI_KALENDER');
  assert.equal(timeSug.suggestedPct, 50); // 7 dari 14 hari
});

test('evaluateScheduleProgress interpolates planned S-curve, computes weighted actual & deviation', () => {
  const parsed = parseScheduleCsv(SAMPLE_CSV);
  assert.ok(parsed.draft);
  const schedule: ProjectSchedule = {
    id: 'sch-2',
    project_id: 'prj-1',
    ...parsed.draft,
    items: parsed.draft.items.map((it) =>
      it.wbs_code === 'I.A' ? { ...it, actual_pct: 100 } : it
    ),
  };

  const ev = evaluateScheduleProgress(schedule, [], [], '2026-11-19');
  assert.equal(ev.currentWeek, 1);
  assert.equal(ev.actualCumPct, 0.3); // 100% * 0.3012%
  assert.ok(ev.plannedCumPct > 0);
  assert.equal(ev.curvePoints.length, 12);
  assert.ok(ev.activeWbsThisWeek.some((w) => w.wbs_code === 'IV.B.1-4'));
});

test('evaluateLookAheadMaterialAlerts detects unordered materials within 2 weeks horizon', () => {
  const schedule: ProjectSchedule = {
    id: 'sch-3',
    project_id: 'prj-1',
    title: 'Jadwal',
    revision: '01',
    start_date: '2026-11-13',
    total_weeks: 6,
    retention_days: 30,
    total_budget_rp: 50000000,
    week_dates: [
      { week: 1, label: 'M1', date: '2026-11-13' },
      { week: 2, label: 'M2', date: '2026-11-20' },
      { week: 3, label: 'M3', date: '2026-11-27' },
      { week: 4, label: 'M4', date: '2026-12-04' },
      { week: 5, label: 'M5', date: '2026-12-11' },
      { week: 6, label: 'M6', date: '2026-12-18' },
    ],
    items: [
      {
        id: 'w-atap',
        wbs_code: 'I.H',
        division_code: 'I. SIPIL',
        name: 'Atap Spandek',
        budget_rp: 50000000,
        weight_pct: 100,
        weekly_weights: { M3: 50, M4: 50 },
        start_week: 3,
        end_week: 4,
        actual_pct: 0,
      },
    ],
  };

  const materials: ItemBarang[] = [
    makeItem({ id: 'm-atap', kode_boq: 'I.H.01', nama_barang: 'Spandek 0.35mm', satuan: 'lbr', qty_boq: 100, harga_satuan: 120000, kategori: 'Atap' }),
  ];
  const alerts = evaluateLookAheadMaterialAlerts(schedule, materials, [], [] as PurchaseOrder[], '2026-11-20', 2);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].wbsCode, 'I.H');
  assert.equal(alerts[0].missingItemCount, 1);
  assert.equal(alerts[0].daysUntilStart, 7);
});

test('buildScheduleFromBoq generates normalized 100% schedule from multi-tenant BOQ', () => {
  const materials: ItemBarang[] = [
    makeItem({ id: '1', kode_boq: 'I.A.01', nama_barang: 'Bowplank', satuan: 'm', qty_boq: 10, harga_satuan: 100000, kategori: 'Sipil - Bowplank' }),
    makeItem({ id: '2', kode_boq: 'II.01', nama_barang: 'Pipa PVC', satuan: 'btg', qty_boq: 30, harga_satuan: 100000, kategori: 'Plumbing' }),
  ];
  const built = buildScheduleFromBoq(materials, '2026-12-01', 8, 30);
  assert.equal(built.total_weeks, 8);
  assert.equal(built.items.length, 2);
  assert.equal(built.total_budget_rp, 4000000);
  const sumWeight = built.items.reduce((s, it) => s + it.weight_pct, 0);
  assert.equal(Math.round(sumWeight), 100);
});

test('BOQ-SCurve 4 integrations: drilldown, baseline drift & recalc, Earned Value (CPI/SPI), and material guardrail', () => {
  const materials: ItemBarang[] = [
    makeItem({ id: 'b1', kode_boq: 'I/C/C.1/1', nama_barang: 'Semen 50kg', satuan: 'sak', qty_boq: 100, harga_satuan: 80000 }),
    makeItem({ id: 'b2', kode_boq: 'I/C/C.1/2', nama_barang: 'Besi D13', satuan: 'btg', qty_boq: 50, harga_satuan: 120000 }),
    makeItem({ id: 'b3', kode_boq: 'II/1', nama_barang: 'Pipa PVC 3"', satuan: 'btg', qty_boq: 20, harga_satuan: 100000 }),
  ];
  const tx: MutasiBarang[] = [
    {
      id: 'tx-1',
      barang_id: 'b1',
      nama_barang: 'Semen 50kg',
      jenis: 'MASUK',
      jumlah: 50,
      satuan: 'sak',
      stok_sebelum: 0,
      stok_sesudah: 50,
      pic_penerima_penyerah: 'Budi',
      tujuan_keperluan: 'Pondasi',
      tanggal: '2026-11-20',
      status_dokumen: 'DISETUJUI',
    },
    {
      id: 'tx-2',
      barang_id: 'b1',
      nama_barang: 'Semen 50kg',
      jenis: 'KELUAR',
      jumlah: 20,
      satuan: 'sak',
      stok_sebelum: 50,
      stok_sesudah: 30,
      pic_penerima_penyerah: 'Budi',
      tujuan_keperluan: 'Cor',
      tanggal: '2026-11-21',
      status_dokumen: 'DISETUJUI',
    },
  ];

  // 1. Drilldown WBS -> BOQ-AllItem
  const drill = buildWbsBoqDrilldown('I.C.1', materials, tx, []);
  assert.equal(drill.length, 2);
  assert.equal(drill[0].smart_status, 'SEDANG_DIPAKAI');
  assert.equal(drill[0].smart_action_label, 'Keluarkan / Pakai');
  assert.equal(drill[1].smart_status, 'BELUM_PO');
  assert.equal(drill[1].smart_action_label, 'Catat Masuk');

  // 2. Baseline drift & Recalculate weights to exact 100%
  const schedule: ProjectSchedule = {
    id: 'sch-int',
    project_id: 'prj-1',
    title: 'Jadwal Uji',
    revision: '01',
    start_date: '2026-11-13',
    total_weeks: 4,
    retention_days: 30,
    total_budget_rp: 10000000,
    week_dates: [
      { week: 1, label: 'M1', date: '2026-11-13' },
      { week: 2, label: 'M2', date: '2026-11-20' },
      { week: 3, label: 'M3', date: '2026-11-27' },
      { week: 4, label: 'M4', date: '2026-12-04' },
    ],
    items: [
      {
        id: 'w-1',
        wbs_code: 'I.C.1',
        division_code: 'I. SIPIL',
        name: 'Pondasi',
        budget_rp: 8000000, // BOQ aktual = 14jt -> ada drift!
        weight_pct: 80,
        weekly_weights: { M1: 40, M2: 40 },
        start_week: 1,
        end_week: 2,
        actual_pct: 75, // Klaim fisik 75% sementara material baru 10% -> trigger guardrail!
      },
      {
        id: 'w-2',
        wbs_code: 'II',
        division_code: 'II. PLUMBING',
        name: 'Plumbing',
        budget_rp: 2000000,
        weight_pct: 20,
        weekly_weights: { M3: 10, M4: 10 },
        start_week: 3,
        end_week: 4,
        actual_pct: 0,
      },
    ],
  };

  const drift = evaluateBoqBaselineDrift(schedule, materials);
  assert.equal(drift.hasSignificantDrift, true);
  assert.equal(drift.boqTotalRp, 16000000);
  assert.equal(drift.diffRp, 6000000);

  const synced = recalculateScheduleWeightsFromBoq(schedule, materials);
  assert.equal(synced.total_budget_rp, 16000000);
  assert.equal(synced.revision, '2');
  const syncedWeightSum = synced.items.reduce((s, it) => s + it.weight_pct, 0);
  assert.equal(Math.round(syncedWeightSum * 100) / 100, 100);

  // 3. Earned Value vs Actual Cost (CPI & SPI)
  const ev = evaluateScheduleProgress(schedule, [], [], '2026-11-27');
  const cash: MutasiKas[] = [
    {
      id: 'k1',
      jenis: 'KELUAR',
      jumlah_rp: 5000000,
      untuk_apa: 'Panjar Material Semen',
      kategori_keperluan: 'Material',
      pic: 'Budi',
      tanggal: '2026-11-20',
      saldo_setelah: 5000000,
      status_dokumen: 'DISETUJUI',
    },
    {
      id: 'k-ret',
      jenis: 'MASUK',
      jumlah_rp: 1000000,
      untuk_apa: 'Pengembalian Sisa Panjar',
      kategori_keperluan: 'Pengembalian Panjar',
      pic: 'Budi',
      tanggal: '2026-11-21',
      saldo_setelah: 6000000,
      status_dokumen: 'DISETUJUI',
    },
    {
      id: 'k-talangan',
      jenis: 'KELUAR',
      jumlah_rp: 3000000,
      untuk_apa: 'Talangan Klien',
      kategori_keperluan: 'Talangan Klien',
      beban_biaya: 'KLIEN',
      pic: 'Budi',
      tanggal: '2026-11-21',
      saldo_setelah: 3000000,
      status_dokumen: 'DISETUJUI',
    },
    {
      id: 'k-void',
      jenis: 'KELUAR',
      jumlah_rp: 9000000,
      untuk_apa: 'Batal',
      kategori_keperluan: 'Material',
      pic: 'Budi',
      tanggal: '2026-11-21',
      saldo_setelah: 6000000,
      is_batal: true,
      status_dokumen: 'BATAL',
    },
  ];
  const evm = evaluateEarnedValueMetrics(schedule, ev, cash);
  assert.equal(evm.evRp, 6000000); // 60% * 10jt
  assert.equal(evm.acRp, 4000000); // 5jt - 1jt pengembalian panjar (Talangan Klien & BATAL diabaikan!)
  assert.equal(evm.cpi, 1.5);
  assert.equal(evm.status, 'EFISIEN');

  // 4. Material Guardrail (klaim fisik 75% vs pemakaian material 10%)
  const sug = computeSuggestedActualPct(schedule.items[0], materials, tx, '2026-11-27', schedule);
  const guard = evaluateProgressMaterialGuardrail(schedule.items[0], sug);
  assert.equal(guard.hasWarning, true);
  assert.ok(guard.gapPct >= 50);
});

test('Auto-Live warehouse curve & Hijau Semu (Out-of-Sequence) detector work accurately', () => {
  // Minggu 2 (2026-11-20): WBS-1 (wajib M1, bobot 20%) masih 0% (OVERDUE),
  // tapi WBS-2 (jadwal M4, bobot 50%) dikerjakan duluan 100% -> total 50% > rencana ~20% (+30% = Hijau Semu!)
  const schedule: ProjectSchedule = {
    id: 'sch-fg',
    project_id: 'prj-1',
    title: 'Jadwal Hijau Semu',
    revision: '01',
    start_date: '2026-11-13',
    total_weeks: 4,
    retention_days: 30,
    total_budget_rp: 100000000,
    week_dates: [
      { week: 1, label: 'M1', date: '2026-11-13' },
      { week: 2, label: 'M2', date: '2026-11-20' },
      { week: 3, label: 'M3', date: '2026-11-27' },
      { week: 4, label: 'M4', date: '2026-12-04' },
    ],
    items: [
      {
        id: 'w-overdue',
        wbs_code: 'I.A',
        division_code: 'I',
        name: 'Pondasi (Wajib M1)',
        budget_rp: 20000000,
        weight_pct: 20,
        weekly_weights: { M1: 20 },
        start_week: 1,
        end_week: 1,
        actual_pct: 0,
      },
      {
        id: 'w-mid',
        wbs_code: 'I.B',
        division_code: 'I',
        name: 'Dinding (M2-M3)',
        budget_rp: 30000000,
        weight_pct: 30,
        weekly_weights: { M2: 15, M3: 15 },
        start_week: 2,
        end_week: 3,
        actual_pct: 0,
      },
      {
        id: 'w-ahead',
        wbs_code: 'I.H',
        division_code: 'I',
        name: 'Pabrikasi Atap (Jadwal M4)',
        budget_rp: 50000000,
        weight_pct: 50,
        weekly_weights: { M4: 50 },
        start_week: 4,
        end_week: 4,
        actual_pct: 100,
      },
    ],
  };

  const ev = evaluateScheduleProgress(schedule, [], [], '2026-11-22');
  const oos = evaluateOutOfSequenceStatus(schedule, ev);
  assert.equal(oos.isFalseGreen, true);
  assert.equal(oos.onScheduleWeightedPct, 0);
  assert.equal(oos.aheadWeightedPct, 50);
  assert.equal(oos.itemTagById['w-overdue'], 'OVERDUE');
  assert.equal(oos.itemTagById['w-ahead'], 'AHEAD');
  assert.ok(oos.bannerMessage.includes('Hijau Semu'));

  const autoLive = evaluateAutoLiveCurve(schedule, [], [], '2026-11-22');
  assert.equal(autoLive.autoLiveCumPct, 50);
  assert.equal(autoLive.points.length, 4);
  assert.equal(autoLive.points[0].autoLiveCumPct, 0); // M1 tidak bocor nilai manual minggu berjalan!
  assert.equal(autoLive.points[3].autoLiveCumPct, null); // Minggu masa depan belum diplot
});

test('Audit fixes: Non-BOQ VO extraction, Addendum unmatched WBS absorption (100%), and pre-start AHEAD tag', () => {
  const schedule: ProjectSchedule = {
    id: 'sch-add',
    project_id: 'prj-1',
    title: 'Jadwal Addendum',
    revision: '01',
    start_date: '2026-11-20',
    total_weeks: 4,
    retention_days: 30,
    total_budget_rp: 100000000,
    week_dates: [
      { week: 1, label: 'M1', date: '2026-11-20' },
      { week: 2, label: 'M2', date: '2026-11-27' },
      { week: 3, label: 'M3', date: '2026-12-04' },
      { week: 4, label: 'M4', date: '2026-12-11' },
    ],
    items: [
      {
        id: 'w1',
        wbs_code: 'I.A',
        division_code: 'I',
        name: 'Struktur Utama',
        budget_rp: 100000000,
        weight_pct: 100,
        weekly_weights: { M1: 25, M2: 25, M3: 25, M4: 25 },
        start_week: 1,
        end_week: 4,
        actual_pct: 10,
      },
    ],
  };

  // 1. Pre-start (currentWeek === 0, tanggal sebelum start_date) tapi sudah kerja 10% -> harus AHEAD!
  const evPre = evaluateScheduleProgress(schedule, [], [], '2026-11-15');
  assert.equal(evPre.currentWeek, 0);
  const oosPre = evaluateOutOfSequenceStatus(schedule, evPre);
  assert.equal(oosPre.itemTagById['w1'], 'AHEAD');
  assert.equal(oosPre.aheadWeightedPct, 10);
  assert.equal(oosPre.onScheduleWeightedPct, 0);

  // 2. extractNonBoqVoItems hanya ambil TAGIH_KLIEN aktif (abaikan BEBAN_KONTRAKTOR & BATAL)
  const mat1 = makeItem({
    id: 'm1',
    kode_boq: 'I.A.01',
    nama_barang: 'Semen 50kg',
    qty_boq: 1000,
    harga_satuan: 100000,
  });
  const txList: MutasiBarang[] = [
    {
      id: 'tx-vo-1',
      barang_id: 'm1',
      nama_barang: 'Semen 50kg',
      jenis: 'KELUAR',
      jumlah: 20,
      satuan: 'zak',
      tujuan_keperluan: 'Tambahan Gazebo Taman',
      pic_penerima_penyerah: 'Budi',
      tanggal: '2026-11-22',
      stok_sebelum: 50,
      stok_sesudah: 30,
      catatan: 'Gazebo Taman',
      status_dokumen: 'DISETUJUI',
      is_non_boq: true,
      non_boq_billing_type: 'TAGIH_KLIEN',
    },
    {
      id: 'tx-internal',
      barang_id: 'm1',
      nama_barang: 'Semen 50kg',
      jenis: 'KELUAR',
      jumlah: 5,
      satuan: 'zak',
      tujuan_keperluan: 'Rework internal',
      pic_penerima_penyerah: 'Budi',
      tanggal: '2026-11-22',
      stok_sebelum: 30,
      stok_sesudah: 25,
      catatan: 'Perbaikan retak internal',
      status_dokumen: 'DISETUJUI',
      is_non_boq: true,
      non_boq_billing_type: 'BEBAN_KONTRAKTOR',
    },
    {
      id: 'tx-batal',
      barang_id: 'm1',
      nama_barang: 'Semen 50kg',
      jenis: 'KELUAR',
      jumlah: 10,
      satuan: 'zak',
      tujuan_keperluan: 'Salah input',
      pic_penerima_penyerah: 'Budi',
      tanggal: '2026-11-22',
      stok_sebelum: 25,
      stok_sesudah: 15,
      catatan: 'Salah input',
      status_dokumen: 'BATAL',
      is_non_boq: true,
      non_boq_billing_type: 'TAGIH_KLIEN',
    },
  ];
  const voList = extractNonBoqVoItems(txList, [mat1]);
  assert.equal(voList.length, 1);
  assert.equal(voList[0].txId, 'tx-vo-1');
  assert.equal(voList[0].estimatedValueRp, 2000000);

  // 3. recalculateScheduleWeightsFromBoq menyerap item Addendum baru (ADD/VO/1) ke WBS baru & total bobot tepat 100%
  const matAddendum = makeItem({
    id: 'm-add',
    kode_boq: 'ADD/VO/1',
    nama_barang: 'Gazebo Taman (Addendum)',
    kategori: 'ADDENDUM PEKERJAAN TAMBAH (VO)',
    qty_boq: 1,
    harga_satuan: 25000000,
  });
  const synced = recalculateScheduleWeightsFromBoq(schedule, [mat1, matAddendum], '2026-11-22');
  assert.equal(synced.items.length, 2);
  assert.equal(synced.total_budget_rp, 125000000);
  const wSum = synced.items.reduce((s, it) => s + it.weight_pct, 0);
  assert.equal(Math.round(wSum * 100) / 100, 100);
  assert.equal(synced.items[0].weight_pct, 80);
  assert.equal(synced.items[1].weight_pct, 20);
  assert.equal(synced.items[1].wbs_code, 'ADD.VO.1');
});

test('WBS BOQ drilldown distinguishes Material and Jasa/Upah statuses accurately', () => {
  const materials: ItemBarang[] = [
    makeItem({
      id: 'm-belum',
      kode_boq: 'I.A.01',
      nama_barang: 'Kayu Kaso',
      qty_boq: 10,
      harga_satuan: 50000,
      is_stock_item: true,
    }),
    makeItem({
      id: 'm-jasa',
      kode_boq: 'I.A.02',
      nama_barang: 'Upah Pemasangan Bowplank',
      qty_boq: 1,
      satuan: 'ls',
      harga_satuan: 1500000,
      is_stock_item: false,
    }),
  ];

  // Jasa saat jadwal sudah aktif (M2 >= startWeek 1) tapi progres 0% -> JASA_TERTINGGAL
  const rowsOverdue = buildWbsBoqDrilldown('I.A', materials, [], [], undefined, {
    actualPct: 0,
    startWeek: 1,
    endWeek: 2,
    currentWeek: 2,
  });
  assert.equal(rowsOverdue.length, 2);
  assert.equal(rowsOverdue[0].item_kind, 'MATERIAL');
  assert.equal(rowsOverdue[0].smart_status, 'BELUM_PO');
  assert.equal(rowsOverdue[1].item_kind, 'JASA');
  assert.equal(rowsOverdue[1].smart_status, 'JASA_TERTINGGAL');
  assert.equal(rowsOverdue[1].smart_action_target, 'CASHFLOW');

  // Jasa saat progres berjalan 60% -> JASA_BERJALAN
  const rowsActive = buildWbsBoqDrilldown('I.A', materials, [], [], undefined, {
    actualPct: 60,
    startWeek: 1,
    endWeek: 2,
    currentWeek: 2,
  });
  assert.equal(rowsActive[1].smart_status, 'JASA_BERJALAN');
  assert.equal(rowsActive[1].usage_pct, 60);

  // Jasa saat progres 100% -> JASA_SELESAI
  const rowsDone = buildWbsBoqDrilldown('I.A', materials, [], [], undefined, {
    actualPct: 100,
    startWeek: 1,
    endWeek: 2,
    currentWeek: 2,
  });
  assert.equal(rowsDone[1].smart_status, 'JASA_SELESAI');
  assert.equal(rowsDone[1].smart_action_target, 'NONE');
});

test('computeDailyReportScheduleSyncPreview aktif langsung pada laporan DITERBITKAN (Direct-Effect), menolak BATAL, proporsional, dan monotonik', () => {
  const matA = makeItem({
    id: 'b-a1',
    kode_boq: 'I.A.1',
    nama_barang: 'Pembongkaran Atap',
    qty_boq: 1,
    harga_satuan: 10_000_000,
  });
  const matB = makeItem({
    id: 'b-a2',
    kode_boq: 'I.A.2',
    nama_barang: 'Pembersihan Puing',
    qty_boq: 1,
    harga_satuan: 10_000_000,
  });
  const schedule: ProjectSchedule = {
    id: 'sch-sync',
    project_id: 'p1',
    title: 'Jadwal Uji',
    revision: '01',
    start_date: '2026-11-16',
    total_weeks: 4,
    retention_days: 30,
    total_budget_rp: 20_000_000,
    week_dates: [
      { week: 1, label: 'M1', date: '2026-11-16' },
      { week: 2, label: 'M2', date: '2026-11-23' },
      { week: 3, label: 'M3', date: '2026-11-30' },
      { week: 4, label: 'M4', date: '2026-12-07' },
    ],
    items: [
      {
        id: 'wbs-ia',
        division_code: 'I',
        wbs_code: 'I.A',
        name: 'Pekerjaan Persiapan',
        budget_rp: 8_000_000,
        weight_pct: 40,
        start_week: 1,
        end_week: 2,
        actual_pct: 0,
        weekly_weights: { '1': 20, '2': 20 },
      },
      {
        id: 'wbs-ib',
        division_code: 'I',
        wbs_code: 'I.B',
        name: 'Struktur Utama',
        budget_rp: 12_000_000,
        weight_pct: 60,
        start_week: 2,
        end_week: 4,
        actual_pct: 0,
        weekly_weights: { '2': 20, '3': 20, '4': 20 },
      },
    ],
  };

  const baseReport: DailyProgressReport = {
    id: 'dpr-1',
    project_id: 'p1',
    report_date: '2026-11-19',
    report_no: 'LPH-TEST-01',
    overall_status: 'LANCAR',
    executive_summary: 'Uji sinkronisasi',
    work_items: [
      {
        id: 'w1',
        area_zona: 'Zona 1',
        uraian_pekerjaan: 'Pembongkaran Atap selesai',
        boq_item_id: 'b-a1',
        kode_boq: 'I.A.1',
        boq_links: [{ boq_item_id: 'b-a1', kode_boq: 'I.A.1', nama_barang: 'Pembongkaran Atap' }],
        realisasi_volume: 1,
        satuan: 'ls',
        progress_persen: 100,
        status: 'SELESAI',
      },
    ],
    manpower_logs: [],
    equipment_logs: [],
    issues_logs: [],
    hse_data: {
      status_k3: 'NIHIL_KECELAKAAN',
      toolbox_meeting_done: true,
      apd_wajib_lengkap: true,
      izin_kerja_ptw_aktif: true,
      housekeeping_baik: true,
    },
    weather_logs: [],
    next_day_plan: [],
    photo_attachments: [],
    client_requests: [],
    status_dokumen: 'DITERBITKAN',
  };

  // 1. Laporan batal -> null
  assert.equal(
    computeDailyReportScheduleSyncPreview({ ...baseReport, is_batal: true }, schedule, [matA, matB]),
    null
  );

  // 2. Berlaku Langsung (DITERBITKAN) -> 1 dari 2 pos bernilai sama (50% dari WBS I.A berbobot 40% = +20% kumulatif)
  const preview = computeDailyReportScheduleSyncPreview(baseReport, schedule, [matA, matB]);
  assert.ok(preview);
  assert.equal(preview.matchedWbsCount, 1);
  assert.equal(preview.deltas[0].proposedActualPct, 50);
  assert.equal(preview.currentCumPct, 0);
  assert.equal(preview.projectedCumPct, 20);
  assert.equal(preview.deltaCumPct, 20);

  // 3. Setelah diterapkan (actual_pct sudah 50%) -> tombol otomatis menghilang (null)
  const syncedSchedule: ProjectSchedule = { ...schedule, items: preview.updatedItems };
  assert.equal(
    computeDailyReportScheduleSyncPreview(
      { ...baseReport, status_dokumen: 'DIPERIKSA' },
      syncedSchedule,
      [matA, matB]
    ),
    null
  );
});

test('buildAutoDailyReportFromSchedule, computeServiceBoqProgressFromSchedule & surplus pool allocation', () => {
  const schedule: ProjectSchedule = {
    id: 'sch-auto-1',
    project_id: 'prj-1',
    title: 'Jadwal Otomatis',
    revision: '01',
    start_date: '2026-11-13',
    total_weeks: 4,
    retention_days: 30,
    total_budget_rp: 100000000,
    week_dates: [
      { week: 1, label: 'M1', date: '2026-11-13' },
      { week: 2, label: 'M2', date: '2026-11-20' },
      { week: 3, label: 'M3', date: '2026-11-27' },
      { week: 4, label: 'M4', date: '2026-12-04' },
    ],
    items: [
      {
        id: 'w-mat-b',
        wbs_code: 'I.B',
        division_code: 'I. SIPIL',
        name: 'Pondasi',
        budget_rp: 40000000,
        weight_pct: 40,
        weekly_weights: { M1: 20, M2: 20 },
        start_week: 1,
        end_week: 2,
        is_time_based: false,
        actual_pct: 0,
      },
      {
        id: 'w-mat-c',
        wbs_code: 'I.C',
        division_code: 'I. SIPIL',
        name: 'Slab Concrete',
        budget_rp: 20000000,
        weight_pct: 20,
        weekly_weights: { M2: 20 },
        start_week: 2,
        end_week: 2,
        is_time_based: false,
        actual_pct: 0,
      },
      {
        id: 'w-jasa',
        wbs_code: 'IV.B',
        division_code: 'IV. JASA',
        name: 'Tenaga Kerja',
        budget_rp: 40000000,
        weight_pct: 40,
        weekly_weights: { M1: 10, M2: 10, M3: 10, M4: 10 },
        start_week: 1,
        end_week: 4,
        is_time_based: true,
        actual_pct: 0,
      },
    ],
  };

  const matB = makeItem({ id: 'm-pasir-b', kode_boq: 'I.B.1', nama_barang: 'Pasir', satuan: 'm3', qty_boq: 5 });
  const matC = makeItem({ id: 'm-pasir-c', kode_boq: 'I.C.1', nama_barang: 'Pasir', satuan: 'm3', qty_boq: 5 });
  const jasa = makeItem({ id: 'j-1', kode_boq: 'IV/B/1', nama_barang: 'Tenaga Kerja Sipil', satuan: 'H.O', qty_boq: 100, is_stock_item: false });

  // Surplus Pasir KELUAR di I.B.1 (8 m3 padahal BOQ I.B.1 = 5 m3) mengalir mengisi 3/5 = 60% ke I.C.1
  const txs: MutasiBarang[] = [
    {
      id: 'tx-pool-1',
      barang_id: 'm-pasir-b',
      nama_barang: 'Pasir',
      jenis: 'KELUAR',
      jumlah: 8,
      satuan: 'm3',
      tujuan_keperluan: 'Cor & Pondasi',
      pic_penerima_penyerah: 'Mandor',
      tanggal: '2026-11-26',
      stok_sebelum: 10,
      stok_sesudah: 2,
      status_dokumen: 'DITERBITKAN',
    },
  ];

  const poolSug = computeSuggestedActualPct(schedule.items[1], [matB, matC, jasa], txs, '2026-11-26', schedule);
  assert.equal(poolSug.basis, 'GUDANG_KELUAR');
  assert.equal(poolSug.suggestedPct, 60);

  // Pos Jasa BOQ tetap mendapat progres otomatis dari Kurva S Plan meski tidak melalui gudang
  const svcProg = computeServiceBoqProgressFromSchedule(jasa, schedule, '2026-11-26');
  assert.equal(svcProg.progressPct, 50);

  // Laporan harian terisi otomatis dari Kurva S Plan + Gudang (akhir M2: I.B 100%, I.C 60%, IV.B 50%)
  const autoDaily = buildAutoDailyReportFromSchedule({
    schedule,
    boqItems: [matB, matC, jasa],
    stockMutations: txs,
    reportDate: '2026-11-26',
    mode: 'HYBRID_GUDANG_DAN_PLAN',
  });
  assert.equal(autoDaily.workItems.length, 3);
  assert.equal(autoDaily.plannedCumPct, 80); // M1+M2 = 40 + 20 + 20 = 80
  assert.equal(autoDaily.suggestedActualCumPct, 72); // 100%*40 + 60%*20 + 50%*40 = 40 + 12 + 20 = 72
  assert.ok(autoDaily.summaryText.includes('2026-11-26'));

  // Mode Samakan Target Plan: mengikuti tepat Kurva S Plan (80%)
  const autoPlanOnly = buildAutoDailyReportFromSchedule({
    schedule,
    boqItems: [matB, matC, jasa],
    stockMutations: txs,
    reportDate: '2026-11-26',
    mode: 'IKUTI_KURVA_S_PLAN',
  });
  assert.equal(autoPlanOnly.suggestedActualCumPct, 80);
});

test('Schedule half-step ticks, Higher-Role Correction lock, Client Mitigation & QA&S Autocomplete work end-to-end', () => {
  // 1. 5 kolom di plan -> major 0, 20, 40, 60, 80, 100% & spasi setengah 0, 10, 20, 30, ..., 100%
  const wbs5Col = {
    weekly_weights: { M1: 4, M2: 4, M3: 4, M4: 4, M5: 4 },
    start_week: 1,
    end_week: 5,
  };
  const grid5 = buildWbsScheduleStepTicks(wbs5Col);
  assert.equal(grid5.spanWeeks, 5);
  assert.equal(grid5.fullStepPct, 20);
  assert.equal(grid5.halfStepPct, 10);
  assert.deepEqual(
    grid5.ticks.filter((t) => t.isMajor).map((t) => t.pct),
    [0, 20, 40, 60, 80, 100]
  );
  assert.deepEqual(
    grid5.ticks.map((t) => t.pct),
    [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]
  );
  assert.equal(stepWbsPctByHalfSchedule(wbs5Col, 20, 1), 30);
  assert.equal(stepWbsPctByHalfSchedule(wbs5Col, 20, -1), 10);
  assert.equal(stepWbsPctByHalfSchedule(wbs5Col, 0, -1), 0);
  assert.equal(stepWbsPctByHalfSchedule(wbs5Col, 100, 1), 100);

  // 2. Hierarki Koreksi Atasan: Clerk (1) < Foreman (2) < Spv. (3) < Dept. Manager (4) < PM (5) < CEO (6)
  assert.ok(getRoleHierarchyRank('Spv.') > getRoleHierarchyRank('Clerk'));
  assert.ok(getRoleHierarchyRank('KTT/Proj. Manager') > getRoleHierarchyRank('Spv.'));
  assert.equal(getRoleHierarchyRank('Viewer/Pengamat'), 0);

  const correctedReport: DailyProgressReport = {
    id: 'rep-corr',
    project_id: 'prj-1',
    report_date: '2026-12-05',
    report_no: 'LPH-01',
    overall_status: 'LANCAR',
    executive_summary: 'Tes',
    work_items: [],
    manpower_logs: [],
    equipment_logs: [],
    issues_logs: [],
    hse_data: createDefaultHseChecklist(),
    weather_logs: [],
    next_day_plan: [],
    photo_attachments: [],
    client_requests: [],
    review_meta: {
      author_role: 'Clerk',
      author_rank: 1,
      corrected_by_role: 'Spv.',
      corrected_by_rank: 3,
    },
    status_dokumen: 'DITERBITKAN',
  };

  // Clerk & Foreman terkunci setelah dikoreksi Spv.; Spv. & PM tetap bisa mengoreksi
  assert.equal(evaluateReportCorrectionAccess('Clerk', correctedReport).canEdit, false);
  assert.equal(evaluateReportCorrectionAccess('Foreman', correctedReport).canEdit, false);
  assert.equal(evaluateReportCorrectionAccess('Spv.', correctedReport).canEdit, true);
  assert.equal(evaluateReportCorrectionAccess('KTT/Proj. Manager', correctedReport).canEdit, true);
  assert.equal(evaluateReportCorrectionAccess('KTT/Proj. Manager', correctedReport).isHigherCorrection, true);
  assert.equal(evaluateReportCorrectionAccess('Viewer/Pengamat', correctedReport).canClientReview, true);

  assert.equal(
    canRoleEditScheduleItem('Clerk', { locked_by_rank: 3, locked_by_role: 'Spv.' }).canEdit,
    false
  );
  assert.equal(
    canRoleEditScheduleItem('Dept. Manager', { locked_by_rank: 3, locked_by_role: 'Spv.' }).canEdit,
    true
  );

  // 3. Mitigasi Adil Kontraktor vs Klien (Zona Sepakat Bersama = min per WBS)
  const schMit: ProjectSchedule = {
    id: 'sch-mit',
    project_id: 'prj-1',
    title: 'Jadwal Mitigasi',
    revision: '01',
    start_date: '2026-12-01',
    total_weeks: 4,
    retention_days: 30,
    total_budget_rp: 100000000,
    week_dates: [{ week: 1, label: 'M1', date: '2026-12-01' }],
    items: [
      {
        id: 'w-1',
        wbs_code: 'I.D',
        division_code: 'I',
        name: 'Pasangan Dinding Keramik',
        budget_rp: 60000000,
        weight_pct: 60,
        weekly_weights: { M1: 60 },
        start_week: 1,
        end_week: 1,
        actual_pct: 80, // Kontraktor klaim 80% (terbobot 48%)
        client_estimate_pct: 60, // Klien menilai 60% (terbobot 36%)
        client_estimate_note: 'Nat keramik sudut belum rapi',
      },
      {
        id: 'w-2',
        wbs_code: 'IV.B',
        division_code: 'IV',
        name: 'Tenaga Kerja & Operasional',
        budget_rp: 40000000,
        weight_pct: 40,
        weekly_weights: { M1: 40 },
        start_week: 1,
        end_week: 1,
        is_time_based: true,
        actual_pct: 50, // Terbobot 20%, disepakati
        client_estimate_pct: 50,
      },
    ],
  };

  const mit = evaluateContractorClientMitigation(schMit);
  assert.equal(mit.hasAnyClientReview, true);
  assert.equal(mit.contractorCumPct, 68); // 48 + 20
  assert.equal(mit.clientCumPct, 56); // 36 + 20
  assert.equal(mit.agreedSafeCumPct, 56); // min(80,60)*0.6 + min(50,50)*0.4
  assert.equal(mit.disputedItems.length, 1);
  assert.equal(mit.disputedItems[0].wbsCode, 'I.D');

  // 4. Autocomplete QA&S Kartu 1
  const boqKeramik = makeItem({
    id: 'b-krm',
    kode_boq: 'I.D.01',
    nama_barang: 'Keramik Lantai 40x40 Roman',
  });
  const hits = searchWbsAndBoqForWorkAutocomplete({
    query: 'keramik roman',
    schedule: schMit,
    boqItems: [boqKeramik],
    reportDate: '2026-12-05',
  });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].wbsCode, 'I.D');

  // 5. Kenaikan progres kontraktor pasca-SEPAKAT tidak memicu alarm sengketa palsu
  const schPostAgree: ProjectSchedule = {
    ...schMit,
    items: [
      {
        ...schMit.items[1],
        actual_pct: 80, // Kontraktor naik dari 50% ke 80%
        client_estimate_pct: 50,
        client_reviewed_actual_pct: 50,
        client_review_status: 'SEPAKAT',
      },
    ],
  };
  const mitPostAgree = evaluateContractorClientMitigation(schPostAgree);
  assert.equal(mitPostAgree.disputedItems.length, 0);

  // 6. Laporan lama berstatus MENGETAHUI tanpa review_meta terlindungi dari timpaan Foreman
  const legacySigned: DailyProgressReport = {
    ...correctedReport,
    review_meta: {},
    status_dokumen: 'MENGETAHUI',
  };
  assert.equal(evaluateReportCorrectionAccess('Foreman', legacySigned).canEdit, false);
  assert.equal(evaluateReportCorrectionAccess('KTT/Proj. Manager', legacySigned).canEdit, true);
});

test('Sequential 7-Fase 11-Week CSV format, composite BOQ Reff., phase material split, and Client-Supplied readiness work end-to-end', () => {
  const SEQUENTIAL_11W_CSV = `"TIME SCHEDULE & KURVA ""S"" RENCANA PELAKSANAAN PEKERJAAN (TRANSFORMASI RIIL BOQ)",,,,,,,,,,,,,,,,,
"PROYEK: PEMBANGUNAN KANTOR PT. UDU | KONTRAKTOR: CV. MENARA MEGAH | NILAI TOTAL BOQ: RP 720.000.000,12",,,,,,,,,,,,,,,,,
,,,,,,,,,,,,,,,,,
,Nama Proyek:,Pembangunan Kantor PT. UDU (250 m²),,,Kontraktor / Klien:,CV. Menara Megah / PT. IMK,,,,Total Biaya Riil BOQ:,720000000.12,,,,,,
,Dasar Susunan:,Transformasi Sekuensial Terpadu Riil BOQ (Smooth S-Curve),,,Waktu Pelaksanaan:,11 Minggu (13 Nov 2026 s.d 28 Jan 2027),,,,Total Bobot Fisik:,1,,,,,,
,,,,,,,,,,,,,,,,,
No.,BOQ Reff.,Uraian Pekerjaan Sekuensial (Transformasi Riil BOQ),"Jumlah Biaya Riil BOQ","Bobot Kontrak Riil","Durasi (Wk)",JADWAL PELAKSANAAN PEKERJAAN (MINGGU KE-),,,,,,,,,,,"Retensi 30 Hari (29_Jan27-27_Feb27)"
,,,,,,"M1
(13-19_Nov26)","M2
(20-26_Nov26)","M3
(27-03_Dec26)","M4
(04-10_Dec26)","M5
(11-17_Dec26)","M6
(18-24_Dec26)","M7
(25-31_Dec26)","M8
(01-07_Jan27)","M9
(08-14_Jan27)","M10
(15-21_Jan27)","M11
(22-28_Jan27)",
1,,FASE 1: PEKERJAAN PERSIAPAN & PEMBONGKARAN,,,,,,,,,,,,,,,
1.1,IV.B.10-11,"Mobilisasi Peralatan, Direksi Keet & Penyiapan APD Safety",360000000,0.5,2,0.25,0.25,-,-,-,-,-,-,-,-,-,-
,,Subtotal Fase 1: Persiapan & Pembongkaran,360000000,0.5,,0.25,0.25,0,0,0,0,0,0,0,0,0,-
5,,"FASE 5: INTERIOR RUANGAN, JALUR ELEKTRIKAL & PLAFON",,,,,,,,,,,,,,,
5.3,III.A + IV.B.3,"Instalasi Cable Ladder, Pipa Conduit & Kabel NYM Atas Plafon",216000000,0.3,2,-,-,-,-,-,-,0.15,0.15,-,-,-,-
7,,"FASE 7: PERLENGKAPAN AKHIR, ELEKTRIKAL, AKSES LUAR & SERAH TERIMA",,,,,,,,,,,,,,,
7.2,III.A + IV.B.3,"Pemasangan Armature Lampu Philips TLED, Saklar & Panel Schneider",144000000,0.2,2,-,-,-,-,-,-,-,-,-,0.1,0.1,-
,,TOTAL BIAYA & BOBOT PROYEK,720000000,1,11 Wks,,,,,,,,,,,,
Nº,Decscription,Qty,UoM,Rate (Rp),Total (Rp),Remarks
I,MATERIAL PEKERJAAN SIPIL,250,m2,,1000000,`;

  const parsed = parseScheduleCsv(SEQUENTIAL_11W_CSV);
  assert.equal(parsed.success, true);
  assert.ok(parsed.draft);
  assert.equal(parsed.draft.total_weeks, 11);
  assert.equal(parsed.draft.start_date, '2026-11-13');
  assert.equal(parsed.draft.retention_date, '2027-02-27');
  assert.equal(parsed.draft.contractor_name, 'CV Menara Megah');
  assert.equal(parsed.draft.items.length, 3); // Subtotal & lampiran BOQ di bawahnya otomatis diabaikan
  assert.equal(parsed.draft.items[0].weight_pct, 50); // 0.5 otomatis dikonversi ke 50%
  assert.equal(parsed.draft.items[0].is_time_based, true); // 1.1 Mobilisasi & APD
  assert.equal(parsed.draft.items[1].is_time_based, false); // 5.3 Fisik + Upah

  // Ekspansi ekspresi komposit & rentang huruf
  assert.deepEqual(expandWbsCodePrefixes('II.C-D + IV.B.2'), ['II.C', 'II.D', 'IV.B.2']);
  assert.deepEqual(expandWbsCodePrefixes('IV.B.4, 9'), ['IV.B.4', 'IV.B.9']);

  // Pemisahan cerdas III.A antara 5.3 (Kabel/Ladder/Conduit) vs 7.2 (Lampu/Saklar/Panel)
  const elecItems: ItemBarang[] = [
    makeItem({ id: 'e-nym', kode_boq: 'III/A/1', nama_barang: 'Cable NYM 3x2.5MM Supreme' }),
    makeItem({ id: 'e-ladder', kode_boq: 'III/A/30', nama_barang: 'Cable Ladder Type SLU 200Wx100H' }),
    makeItem({ id: 'e-lamp', kode_boq: 'III/A/15', nama_barang: 'BN011C 1xTLED L1200 Batten Philips With Lamp' }),
    makeItem({ id: 'e-mcb', kode_boq: 'III/A/39', nama_barang: 'MCB Domae 1P 6A Scheneider' }),
    makeItem({ id: 'e-jasa', kode_boq: 'IV/B/3', nama_barang: 'Tenaga Kerja installasi Kelistrikan', is_stock_item: false }),
    makeItem({ id: 'ac-imk', kode_boq: 'III/B/1', nama_barang: 'AC Split 1PK Sharp', harga_satuan: 0, keterangan: 'By IMK' }),
  ];

  const matched53 = matchBoqItemsToWbs(parsed.draft.items[1], elecItems);
  assert.deepEqual(matched53.map((m) => m.id), ['e-nym', 'e-ladder', 'e-jasa']);

  const matched72 = matchBoqItemsToWbs(parsed.draft.items[2], elecItems);
  assert.deepEqual(matched72.map((m) => m.id), ['e-lamp', 'e-mcb', 'e-jasa']);

  // Kesiapan Jatah Klien Rp 0 (By IMK)
  const readiness = evaluateClientSuppliedReadiness(elecItems, [], 'PT IMK');
  assert.equal(readiness.totalStockItems, 1);
  assert.equal(readiness.pendingStockItems, 1);
  assert.equal(readiness.overallReadinessPct, 0);
});

test('Deep Audit Regressions: zero shared-labor cross-contamination, PanelSeT 7.2 split, value-weighted warehouse ratio, proportional drilldown, sequential addendum, and partial client readiness', () => {
  const sharedSchedule: ProjectSchedule = {
    id: 'sch-udu-audit',
    project_id: 'prj-udu',
    title: 'Time Schedule 11 Minggu',
    revision: '01',
    start_date: '2026-11-13',
    total_weeks: 11,
    retention_days: 30,
    total_budget_rp: 200_000_000,
    week_dates: Array.from({ length: 11 }, (_, i) => ({
      week: i + 1,
      label: `M${i + 1}`,
      date: `2026-11-${String(13 + i).padStart(2, '0')}`,
    })),
    items: [
      {
        id: 'w-11',
        wbs_code: '1.1',
        boq_ref: 'IV.B.10-11',
        division_code: 'FASE 1',
        name: 'Mobilisasi & APD',
        budget_rp: 15_000_000,
        weight_pct: 7.5,
        weekly_weights: { M1: 3.75, M2: 3.75 },
        start_week: 1,
        end_week: 2,
        is_time_based: true,
        actual_pct: 100,
      },
      {
        id: 'w-14',
        wbs_code: '1.4',
        boq_ref: 'IV.B.4, 9',
        division_code: 'FASE 1',
        name: 'Pengawasan & Konsumsi Crew',
        budget_rp: 65_000_000,
        weight_pct: 32.5,
        weekly_weights: { M1: 32.5 },
        start_week: 1,
        end_week: 11,
        is_time_based: true,
        actual_pct: 30,
      },
      {
        id: 'w-21',
        wbs_code: '2.1',
        boq_ref: 'I.B + IV.B.1',
        division_code: 'FASE 2',
        name: 'Pondasi Batu Tapak',
        budget_rp: 30_000_000, // 10jt material eksklusif + 20jt porsi upah
        weight_pct: 15,
        weekly_weights: { M2: 15 },
        start_week: 2,
        end_week: 3,
        is_time_based: false,
        actual_pct: 100,
      },
      {
        id: 'w-32',
        wbs_code: '3.2',
        boq_ref: 'I.H.1-5 + IV.B.1',
        division_code: 'FASE 3',
        name: 'Kuda-Kuda Baja TASO',
        budget_rp: 50_000_000, // 30jt material eksklusif + 20jt porsi upah
        weight_pct: 25,
        weekly_weights: { M4: 25 },
        start_week: 4,
        end_week: 5,
        is_time_based: false,
        actual_pct: 75,
      },
      {
        id: 'w-53',
        wbs_code: '5.3',
        boq_ref: 'III.A + IV.B.3',
        division_code: 'FASE 5',
        name: 'Kabel NYM & Cable Ladder',
        budget_rp: 20_000_000,
        weight_pct: 10,
        weekly_weights: { M7: 10 },
        start_week: 7,
        end_week: 8,
        is_time_based: false,
        actual_pct: 0,
      },
      {
        id: 'w-72',
        wbs_code: '7.2',
        boq_ref: 'III.A + IV.B.3',
        division_code: 'FASE 7',
        name: 'Armature Lampu Philips & Panel Schneider',
        budget_rp: 20_000_000,
        weight_pct: 10,
        weekly_weights: { M10: 10 },
        start_week: 10,
        end_week: 11,
        is_time_based: false,
        actual_pct: 0,
      },
    ],
  };

  const boqList: ItemBarang[] = [
    // Jasa murni terkalibrasi: total Master BOQ = 30jt + 50jt = 80jt, dipecah 1.1 (15jt) & 1.4 (65jt)
    makeItem({ id: 'j-mob', kode_boq: 'IV/B/10', nama_barang: 'Mobilisasi & Demobilisasi', qty_boq: 1, harga_satuan: 30_000_000, is_stock_item: false }),
    makeItem({ id: 'j-spv', kode_boq: 'IV/B/4', nama_barang: 'Pengawasan Proyek', qty_boq: 1, harga_satuan: 50_000_000, is_stock_item: false }),
    // Upah lintas fase (shared labor)
    makeItem({ id: 'j-sipil', kode_boq: 'IV/B/1', nama_barang: 'Tenaga Kerja Sipil', qty_boq: 1, harga_satuan: 40_000_000, is_stock_item: false }),
    makeItem({ id: 'j-elec', kode_boq: 'IV/B/3', nama_barang: 'Tenaga Kerja Kelistrikan', qty_boq: 1, harga_satuan: 10_000_000, is_stock_item: false }),
    // Material Fase 2.1 + 1 item Jatah Klien Rp 0 (By IMK)
    makeItem({ id: 'm-semen-21', kode_boq: 'I/B/1', nama_barang: 'Semen Pondasi', qty_boq: 100, harga_satuan: 100_000 }), // Rp 10jt
    makeItem({ id: 'm-batu-imk', kode_boq: 'I/B/2', nama_barang: 'Batu Pondasi', qty_boq: 20, harga_satuan: 0, keterangan: 'By IMK' }), // Rp 0 By IMK
    // Material Fase 3.2: 1 item bernilai besar (Rp 29jt) & 1 baut kecil (Rp 1jt) untuk uji rasio tertimbang Rupiah
    makeItem({ id: 'm-taso', kode_boq: 'I/H/1', nama_barang: 'Canal C Baja Ringan TASO', qty_boq: 100, harga_satuan: 290_000 }), // Rp 29jt
    makeItem({ id: 'm-screw', kode_boq: 'I/H/2', nama_barang: 'Self Drilling Screw', qty_boq: 10, harga_satuan: 100_000 }), // Rp 1jt
    // Material Fase 5.3 vs 7.2 termasuk PanelSeT CRN plain door Scheneider (III/A/36)
    makeItem({ id: 'e-kabel', kode_boq: 'III/A/1', nama_barang: 'Cable NYM 3x2.5MM Supreme', qty_boq: 10, harga_satuan: 1_500_000 }),
    makeItem({ id: 'e-panelset', kode_boq: 'III/A/36', nama_barang: 'PanelSeT CRN plain door w/o mountplate H600xW400xD200 IP66 IK10 RAL7035..Scheneider', qty_boq: 1, harga_satuan: 2_500_000 }),
    makeItem({ id: 'e-lampu', kode_boq: 'III/A/15', nama_barang: 'BN011C 1xTLED L1200 Batten Philips', qty_boq: 10, harga_satuan: 1_250_000 }),
    // Lingkup jasa langsung Klien Rp 0
    makeItem({ id: 'j-imk-genset', kode_boq: 'IV/B/5', nama_barang: 'Instalasi Genset Utama', qty_boq: 1, harga_satuan: 0, is_stock_item: false, keterangan: 'By IMK' }),
  ];

  // 1) PanelSeT (III/A/36) wajib masuk ke WBS 7.2 (bukan 5.3)
  const m53 = matchBoqItemsToWbs(sharedSchedule.items[4], boqList);
  const m72 = matchBoqItemsToWbs(sharedSchedule.items[5], boqList);
  assert.equal(m53.some((b) => b.id === 'e-panelset'), false);
  assert.equal(m72.some((b) => b.id === 'e-panelset'), true);

  // 2) Rasio gudang tertimbang nilai Rupiah & eksklusi item Rp 0 By IMK:
  //    - Pada 2.1: Semen (Rp 10jt) keluar 100%, Batu By IMK (Rp 0) keluar 0% -> harus 100% (bukan 50%!)
  //    - Pada 3.2: Baut kecil (Rp 1jt) keluar 100%, Baja TASO (Rp 29jt) keluar 0% -> harus 3.33% (1/30), bukan 50%!
  const stockTxs: MutasiBarang[] = [
    {
      id: 'tx-21-full',
      barang_id: 'm-semen-21',
      nama_barang: 'Semen Pondasi',
      jenis: 'KELUAR',
      jumlah: 100,
      satuan: 'unit',
      tujuan_keperluan: 'Pondasi',
      pic_penerima_penyerah: 'Mandor',
      tanggal: '2026-11-20',
      stok_sebelum: 100,
      stok_sesudah: 0,
      status_dokumen: 'DITERBITKAN',
    },
    {
      id: 'tx-32-screw',
      barang_id: 'm-screw',
      nama_barang: 'Self Drilling Screw',
      jenis: 'KELUAR',
      jumlah: 10,
      satuan: 'unit',
      tujuan_keperluan: 'Atap',
      pic_penerima_penyerah: 'Mandor',
      tanggal: '2026-11-25',
      stok_sebelum: 10,
      stok_sesudah: 0,
      status_dokumen: 'DITERBITKAN',
    },
    {
      id: 'tx-imk-partial',
      barang_id: 'm-batu-imk',
      nama_barang: 'Batu Pondasi',
      jenis: 'MASUK',
      jumlah: 10, // Baru datang 10 dari target 20 (50% < 95% -> Parsial!)
      satuan: 'unit',
      tujuan_keperluan: 'Suplai PT IMK',
      pic_penerima_penyerah: 'Logistik IMK',
      tanggal: '2026-11-18',
      stok_sebelum: 0,
      stok_sesudah: 10,
      status_dokumen: 'DITERBITKAN',
    },
  ];

  const sug21 = computeSuggestedActualPct(sharedSchedule.items[2], boqList, stockTxs, '2026-11-25', sharedSchedule, 'PT IMK');
  assert.equal(sug21.suggestedPct, 100);
  assert.equal(evaluateProgressMaterialGuardrail(sharedSchedule.items[2], sug21).hasWarning, false);

  const sug32 = computeSuggestedActualPct(sharedSchedule.items[3], boqList, stockTxs, '2026-11-25', sharedSchedule, 'PT IMK');
  assert.equal(sug32.suggestedPct, 3.33);

  // 3) Zero Shared-Labor Cross-Contamination pada buildAutoDailyReportFromSchedule -> computeDailyReportScheduleSyncPreview:
  //    2.1 sudah 100% dan 3.2 sudah 75%, sedangkan 5.3 & 7.2 masih 0%. Upah bersama IV/B/1 TIDAK BOLEH bocor ke fase lain!
  const autoRep = buildAutoDailyReportFromSchedule({
    schedule: sharedSchedule,
    boqItems: boqList,
    stockMutations: stockTxs,
    reportDate: '2026-11-25',
    mode: 'HYBRID_GUDANG_DAN_PLAN',
  });
  for (const wi of autoRep.workItems) {
    const linkedCodes = (wi.boq_links || []).map((l) => l.kode_boq);
    assert.equal(linkedCodes.includes('IV/B/1'), false);
    assert.equal(linkedCodes.includes('IV/B/3'), false);
  }

  // Jika actual_pct jadwal disamakan dengan hasil laporan harian, preview sinkronisasi wajib NULL (0 delta kontaminasi!)
  const alignedSchedule: ProjectSchedule = {
    ...sharedSchedule,
    items: autoRep.updatedScheduleItems,
  };
  const syncReport: DailyProgressReport = {
    id: 'dpr-udu-clean',
    project_id: 'prj-udu',
    report_date: '2026-11-25',
    report_no: 'LPH-UDU-CLEAN',
    overall_status: 'LANCAR',
    executive_summary: autoRep.summaryText,
    work_items: autoRep.workItems,
    wbs_progress: autoRep.updatedScheduleItems.map((it) => ({
      wbs_code: it.wbs_code,
      boq_ref: it.boq_ref,
      name: it.name,
      weight_pct: it.weight_pct,
      actual_pct: it.actual_pct,
      weighted_pct: Math.round(((it.actual_pct * it.weight_pct) / 100) * 100) / 100,
    })),
    manpower_logs: [],
    equipment_logs: [],
    issues_logs: [],
    hse_data: createDefaultHseChecklist(),
    weather_logs: [],
    next_day_plan: [],
    photo_attachments: [],
    client_requests: [],
    status_dokumen: 'DITERBITKAN',
  };
  assert.equal(computeDailyReportScheduleSyncPreview(syncReport, alignedSchedule, boqList), null);

  // 4) Drilldown proporsional untuk Upah Bersama & Paket Jasa Terkalibrasi:
  //    - WBS 2.1 (budget 30jt = 10jt Semen + 20jt porsi IV/B/1 dari total 40jt) -> total drilldown tepat Rp 30.000.000!
  //    - WBS 1.1 (budget 15jt dari pool 80jt) -> drilldown proporsional tepat Rp 15.000.000!
  const drill21 = buildWbsBoqDrilldown(sharedSchedule.items[2], boqList, stockTxs, [], '2026-11-25', {
    actualPct: 100,
    wbsBudgetRp: sharedSchedule.items[2].budget_rp,
    allScheduleItems: sharedSchedule.items,
  });
  const sharedRow21 = drill21.find((r) => r.kode_boq === 'IV/B/1');
  assert.ok(sharedRow21);
  assert.equal(sharedRow21.is_shared_allocation, true);
  assert.equal(sharedRow21.full_boq_budget_rp, 40_000_000);
  assert.equal(sharedRow21.budget_rp, 20_000_000);
  assert.equal(drill21.reduce((s, r) => s + r.budget_rp, 0), 30_000_000);

  const drill11 = buildWbsBoqDrilldown(sharedSchedule.items[0], boqList, stockTxs, [], '2026-11-25', {
    actualPct: 100,
    wbsBudgetRp: sharedSchedule.items[0].budget_rp,
    allScheduleItems: sharedSchedule.items,
  });
  assert.equal(drill11.reduce((s, r) => s + r.budget_rp, 0), 15_000_000);

  // 5) recalculateScheduleWeightsFromBoq menjaga split 1.1 (15jt) + 1.4 (65jt) & menautkan Addendum sekuensial "3.2/ADD-1" ke WBS 3.2
  const add32 = makeItem({
    id: 'm-add-32',
    kode_boq: '3.2/ADD-1',
    nama_barang: 'Tambahan Overstek Kuda-Kuda TASO',
    kategori: 'ADDENDUM PEKERJAAN TAMBAH (VO)',
    qty_boq: 1,
    harga_satuan: 10_000_000,
  });
  const recalced = recalculateScheduleWeightsFromBoq(sharedSchedule, [...boqList, add32], '2026-11-25');
  assert.equal(recalced.items.length, sharedSchedule.items.length); // Tidak melahirkan WBS duplikat baru!
  assert.equal(recalced.items.find((i) => i.wbs_code === '1.1')?.budget_rp, 15_000_000);
  assert.equal(recalced.items.find((i) => i.wbs_code === '1.4')?.budget_rp, 65_000_000);
  assert.equal(recalced.items.find((i) => i.wbs_code === '3.2')?.budget_rp, 60_000_000); // 50jt + 10jt Addendum

  // 6) Autocomplete QA&S mengembalikan boqLinks eksklusif pada jadwal sekuensial BOQ Reff. & mencocokkan query boq_ref
  const autoHitsPhilips = searchWbsAndBoqForWorkAutocomplete({
    query: 'philips',
    schedule: sharedSchedule,
    boqItems: boqList,
    reportDate: '2026-11-25',
  });
  assert.equal(autoHitsPhilips.length, 1);
  assert.equal(autoHitsPhilips[0].wbsCode, '7.2');
  assert.ok(autoHitsPhilips[0].boqLinks.length >= 2);
  assert.equal(autoHitsPhilips[0].boqLinks.some((l) => l.kode_boq === 'IV/B/3'), false);

  const autoHitsRef = searchWbsAndBoqForWorkAutocomplete({
    query: 'III.A',
    schedule: sharedSchedule,
    boqItems: boqList,
    reportDate: '2026-11-25',
  });
  assert.deepEqual(autoHitsRef.map((h) => h.wbsCode).sort(), ['5.3', '7.2']);

  // 7) Kesiapan Jatah Klien membedakan kedatangan Parsial (<95%) vs Penuh (>=95%) & menampilkan label Lingkup Langsung Klien
  const readinessPartial = evaluateClientSuppliedReadiness(boqList, stockTxs, 'PT IMK');
  assert.equal(readinessPartial.totalStockItems, 1);
  assert.equal(readinessPartial.arrivedStockItems, 0);
  assert.equal(readinessPartial.partialStockItems, 1);
  assert.equal(readinessPartial.pendingStockItems, 1);
  assert.equal(readinessPartial.nonStockServiceCount, 1);
  assert.ok(readinessPartial.groups.some((g) => (g.serviceScopeCount || 0) === 1));

  const clientSvcProg = computeServiceBoqProgressFromSchedule(boqList[boqList.length - 1], sharedSchedule, '2026-11-25', 'PT IMK');
  assert.equal(clientSvcProg.basisLabel, 'Lingkup Langsung PT IMK');
});

test('Excel IMK parser, Clerk M/x/S/T status updates, shiftScheduleWeeks, and domino reconciliation work end-to-end', () => {
  // 1) Buat workbook Excel sintetis format IMK (13 Minggu, M-01..M-13, termasuk kode WBS 3.3 ganda)
  const aoa: unknown[][] = [
    ['DASHBOARD MONITORING PROGRES'],
    ['RINGKASAN KURVA-S MINGGUAN & DAMPAK CUACA'],
    ['2026-11-13', '2026-11-19', 'M-01', 0.035, 0.035, 0],
    ['2026-11-20', '2026-11-26', 'M-02', 0.08, 0.082, 0.002],
    ['2026-11-27', '2026-12-03', 'M-03', 0.17, 0.165, -0.005],
    ['2026-12-04', '2026-12-10', 'M-04', 0.25, 0.2392, -0.0108],
    ['RINCIAN PROGRES PEKERJAAN'],
    ['No', 'Uraian Pekerjaan', 'Bobot Kontrak (%)', 'Mulai', 'Selesai', 'Rencana (%)', 'Bobot Rencana (%)', 'Realisasi (%)'],
    ['I', 'PERSIAPAN', 0.035],
    ['1.1', 'Mobilisasi Material', 0.035, '2026-11-13', '2026-11-13', 1, 0.035, 1],
    ['III', 'STRUKTUR ATAS', 0.08],
    ['3.3', 'Dudukan Kuda-Kuda', 0.02, '2026-11-21', '2026-11-28', 1, 0.02, 1],
    ['3.3', 'Penutup Atap', 0.06, '2026-12-04', '', 1, 0.06, 0.7],
    ['TOTAL PROGRES KESELURUHAN PROYEK'],
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  XLSX.utils.book_append_sheet(wb, ws, 'Dashboard');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

  const parsed = parseScheduleExcelBuffer(buf);
  assert.equal(parsed.success, true);
  assert.ok(parsed.draft);
  assert.equal(parsed.draft.start_date, '2026-11-13');
  assert.equal(parsed.draft.items.length, 3);
  assert.equal(parsed.draft.items[1].wbs_code, '3.3');
  assert.notEqual(parsed.draft.items[2].wbs_code, '3.3'); // Duplikat dirapikan otomatis
  assert.equal(parsed.draft.weekly_actual_series?.length, 4);
  assert.equal(parsed.draft.weekly_actual_series?.[3].actualCumPct, 23.92);

  // 2) Input mudah Klerk (M = Mulai, x = Berjalan, S = Selesai, T = Tertunda) independen dari gudang
  const baseItem = parsed.draft.items[2];
  const started = applyClerkStatusUpdate({ ...baseItem, actual_pct: 0, daily_status: 'BELUM_MULAI' }, 'MULAI', '2026-12-04');
  assert.equal(started.daily_status, 'MULAI');
  assert.ok(started.actual_pct > 0 && started.actual_pct < 100);
  assert.equal(started.actual_start_date, '2026-12-04');

  const progressed = applyClerkStatusUpdate(started, 'BERJALAN', '2026-12-05');
  assert.equal(progressed.daily_status, 'BERJALAN');
  assert.ok(progressed.actual_pct >= started.actual_pct && progressed.actual_pct <= 95);

  const delayed = applyClerkStatusUpdate(progressed, 'TERTUNDA', '2026-12-06', 'Hujan deras');
  assert.equal(delayed.daily_status, 'TERTUNDA');
  assert.equal(delayed.actual_pct, progressed.actual_pct);
  assert.equal(delayed.delay_reason, 'Hujan deras');

  const finished = applyClerkStatusUpdate(delayed, 'SELESAI', '2026-12-07');
  assert.equal(finished.daily_status, 'SELESAI');
  assert.equal(finished.actual_pct, 100);
  assert.equal(finished.actual_end_date, '2026-12-07');

  // 3) Shift minggu & Domino preview + reconcile mempertahankan kunci & boq_ref
  const existing: ProjectSchedule = {
    id: 'sch-prev',
    project_id: 'prj-1',
    title: 'Jadwal Lama',
    revision: '02',
    start_date: '2026-11-13',
    total_weeks: 13,
    retention_days: 30,
    total_budget_rp: 100_000_000,
    week_dates: parsed.draft.week_dates,
    items: [
      {
        ...parsed.draft.items[0],
        boq_ref: 'IV.B.10-11',
        actual_pct: 100,
        locked_by_role: 'Spv.',
        locked_by_rank: 3,
      },
    ],
  };

  const nextItems = shiftScheduleWeeks(
    [{ ...parsed.draft.items[0], wbs_code: 'NEW.1', boq_ref: 'IV.B.10', actual_pct: 0 }],
    1,
    13
  );
  assert.equal(nextItems[0].start_week, 2);

  const domino = previewScheduleChangeImpact(existing, nextItems, 100_000_000, [], [], { preserveByBoqRef: true });
  assert.equal(domino.boqRefMatches, 1);
  assert.equal(domino.preservedLockedCount, 1);

  const reconciled = reconcileScheduleDraftWithExisting(existing, nextItems, { preserveByBoqRef: true });
  assert.equal(reconciled[0].actual_pct, 100);
  assert.equal(reconciled[0].locked_by_role, 'Spv.');

  const seriesUpdated = upsertWeeklyActualSeries(existing, '2026-11-20', 8.2);
  assert.equal(seriesUpdated.find((s) => s.week === 2)?.actualCumPct, 8.2);
});
