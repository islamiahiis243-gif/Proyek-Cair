import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStockMutationPayloads,
  createInitialWizardAnswers,
  distributeWizardAllocations,
  summarizeCustomNonBoqItems,
  toggleWizardBoqLine,
  toggleWizardNonBoq,
  validateWizardAllocations,
} from './stockMutationEngine';
import { buildWbsBoqDrilldown, computeSuggestedActualPct } from './scheduleEngine';
import { computeProcurementNeeds } from './procurementEngine';
import { checkBoqWarehouseSyncForDate } from './dailyProgressEngine';
import type { ItemBarang, MutasiBarang, PhysicalMaterialItem, ProjectSchedule } from '../types';

const sampleMaterial: PhysicalMaterialItem = {
  id: 'line-1',
  nama_barang: 'Batako size 15x30x8 cm',
  satuan: 'ea',
  stok_fisik: 500,
  total_qty_boq: 1948,
  total_qty_masuk: 500,
  total_qty_keluar: 0,
  is_stock_item: true,
  budget_lines: [
    {
      id: 'line-1',
      kode_boq: 'I/C/C.1/5',
      kategori: 'Slab Concrete & Lantai',
      qty_boq: 160,
      qty_keluar_total: 0,
      sisa_anggaran: 160,
    },
    {
      id: 'line-2',
      kode_boq: 'I/D/D.2.1/1',
      kategori: 'Dinding Partisi',
      qty_boq: 1260,
      qty_keluar_total: 0,
      sisa_anggaran: 1260,
    },
    {
      id: 'line-3',
      kode_boq: 'I/J/J.1/1',
      kategori: 'Toilet & Area Basah',
      qty_boq: 528,
      qty_keluar_total: 0,
      sisa_anggaran: 528,
    },
  ],
};

test('Parallel multi-pos BOQ checklist & Non-BOQ toggle validate, distribute, and build grouped payloads cleanly', () => {
  // 1. Default 1-pos selection auto-fills full qty
  let ans = createInitialWizardAnswers('KELUAR', 'Mandor Budi', sampleMaterial);
  ans = { ...ans, qty: 300, selectedAllocations: { 'line-1': 300 } };
  assert.equal(validateWizardAllocations(ans).valid, true);

  // 2. Toggle 2nd BOQ line -> remaining = 0 so 2nd line starts at 0 (invalid until user allocates or clicks distribute)
  ans = toggleWizardBoqLine(ans, 'line-2');
  assert.equal(validateWizardAllocations(ans).valid, false);

  // 3. Equal distribution splits 300 -> 150 + 150
  ans = distributeWizardAllocations(ans, 'EQUAL');
  assert.equal(ans.selectedAllocations?.['line-1'], 150);
  assert.equal(ans.selectedAllocations?.['line-2'], 150);
  assert.equal(validateWizardAllocations(ans).valid, true);

  // 4. Toggle Non-BOQ ON + split manually: 100 (line-1) + 150 (line-2) + 50 (Non-BOQ VO) = 300
  ans = toggleWizardNonBoq(ans);
  ans = {
    ...ans,
    selectedAllocations: { 'line-1': 100, 'line-2': 150 },
    useNonBoq: true,
    nonBoqQty: 50,
    nonBoqBillingType: 'TAGIH_KLIEN',
    nonBoqNote: '',
  };
  // Missing Non-BOQ note must fail validation
  assert.equal(validateWizardAllocations(ans).valid, false);

  ans = { ...ans, nonBoqNote: 'Tambah bak kontrol permintaan pengawas' };
  assert.equal(validateWizardAllocations(ans).valid, true);

  // 5. Build payloads -> 3 rows sharing 1 allocation_group_id, sum = 300
  const payloads = buildStockMutationPayloads(ans, { contractorName: 'CV Contoh', clientName: 'PT Klien' });
  assert.equal(payloads.length, 3);
  const groupId = payloads[0].payload.allocation_group_id;
  assert.ok(groupId);
  assert.equal(payloads[1].payload.allocation_group_id, groupId);
  assert.equal(payloads[2].payload.allocation_group_id, groupId);

  assert.equal(payloads[0].payload.is_non_boq, false);
  assert.equal(payloads[1].payload.is_non_boq, false);
  assert.equal(payloads[2].payload.is_non_boq, true);
  assert.equal(payloads[2].payload.non_boq_billing_type, 'TAGIH_KLIEN');
  assert.equal(payloads[2].payload.beban_biaya, 'KLIEN');
  assert.equal(
    payloads.reduce((s, p) => s + p.payload.jumlah, 0),
    300
  );
});

test('Non-BOQ withdrawals do NOT distort Kurva S progress or WBS BOQ drilldown', () => {
  const boqItem: ItemBarang = {
    id: 'line-1',
    kode_boq: 'I/C/C.1/5',
    nama_barang: 'Batako size 15x30x8 cm',
    kategori: 'Slab Concrete',
    satuan: 'ea',
    qty_boq: 100,
    harga_satuan: 5000,
    is_stock_item: true,
    has_stock_history: true,
    qty_tambahan_disetujui: 0,
    target_kebutuhan_total: 100,
    qty_masuk_total: 100,
    qty_keluar_total: 20,
    qty_pemenuhan_sisa: 80,
    progress_pemenuhan: 20,
    status_pemenuhan: 'Dalam pemenuhan',
    stok_saat_ini: 30,
    stok_minimum: 10,
    status: 'Tersedia',
  };

  const txs: MutasiBarang[] = [
    {
      id: 't1',
      barang_id: 'line-1',
      nama_barang: 'Batako size 15x30x8 cm',
      jenis: 'KELUAR',
      jumlah: 20,
      satuan: 'ea',
      tujuan_keperluan: 'Pekerjaan: I/C/C.1/5',
      pic_penerima_penyerah: 'Budi',
      tanggal: '2026-12-03',
      stok_sebelum: 100,
      stok_sesudah: 80,
      is_non_boq: false,
      status_dokumen: 'DISETUJUI',
    },
    {
      id: 't2',
      barang_id: 'line-1',
      nama_barang: 'Batako size 15x30x8 cm',
      jenis: 'KELUAR',
      jumlah: 50,
      satuan: 'ea',
      tujuan_keperluan: '[Non-BOQ · Tagih Klien / VO] Tambah bak kontrol',
      pic_penerima_penyerah: 'Budi',
      tanggal: '2026-12-03',
      stok_sebelum: 80,
      stok_sesudah: 30,
      is_non_boq: true,
      non_boq_billing_type: 'TAGIH_KLIEN',
      status_dokumen: 'DISETUJUI',
    },
  ];

  const drill = buildWbsBoqDrilldown('I.C.1', [boqItem], txs, []);
  assert.equal(drill.length, 1);
  // Hanya 20 ea BOQ yang dihitung (50 ea Non-BOQ tidak mengotori BOQ!)
  assert.equal(drill[0].qty_keluar, 20);
  assert.equal(drill[0].usage_pct, 20);

  const schedule: ProjectSchedule = {
    id: 'sch-nb',
    project_id: 'p1',
    title: 'Jadwal',
    revision: '01',
    start_date: '2026-12-01',
    total_weeks: 4,
    retention_days: 30,
    total_budget_rp: 500000,
    week_dates: [{ week: 1, label: 'M1', date: '2026-12-01' }],
    items: [
      {
        id: 'w1',
        wbs_code: 'I.C.1',
        division_code: 'I',
        name: 'Slab',
        budget_rp: 500000,
        weight_pct: 100,
        weekly_weights: { M1: 100 },
        start_week: 1,
        end_week: 1,
        actual_pct: 0,
      },
    ],
  };

  const sug = computeSuggestedActualPct(schedule.items[0], [boqItem], txs, '2026-12-03', schedule);
  assert.equal(sug.suggestedPct, 20);

  // Procurement otomatis mendeteksi kebutuhan restock 50 ea akibat pemakaian Non-BOQ
  const needs = computeProcurementNeeds([boqItem], [], txs);
  assert.equal(needs.length, 1);
  assert.equal(needs[0].sisaPerluDipesan, 50);
  assert.equal(needs[0].status, 'PERLU_DIPESAN');

  // DailyProgress BOQ sync hanya menghitung 20 ea BOQ (mengabaikan 50 ea Non-BOQ)
  const sync = checkBoqWarehouseSyncForDate('line-1', '2026-12-03', txs, [boqItem]);
  assert.ok(sync);
  assert.equal(sync.status, 'SINKRON');
  assert.equal(sync.qtyKeluarHariIni, 20);
});

test('summarizeCustomNonBoqItems aggregates Non-BOQ items accurately and isolates contractor internal rows for client POV', () => {
  const rows: MutasiBarang[] = [
    {
      id: 'm-1',
      barang_id: '',
      nama_barang: 'GRC 6mm',
      jenis: 'MASUK',
      jumlah: 50,
      satuan: 'lbr',
      tujuan_keperluan: 'Dinding partisi ruang rapat',
      pic_penerima_penyerah: 'Sumarlin',
      tanggal: '2026-12-08T10:00:00.000Z',
      stok_sebelum: 0,
      stok_sesudah: 50,
      is_custom_item: true,
      is_non_boq: true,
      non_boq_billing_type: 'TAGIH_KLIEN',
      beban_biaya: 'KLIEN',
      harga_satuan_beli: 110000,
    },
    {
      id: 'm-2',
      barang_id: '',
      nama_barang: 'GRC 6mm',
      jenis: 'KELUAR',
      jumlah: 15,
      satuan: 'lbr',
      tujuan_keperluan: 'Dinding partisi ruang rapat',
      pic_penerima_penyerah: 'Islamiah',
      tanggal: '2026-12-09T10:00:00.000Z',
      stok_sebelum: 50,
      stok_sesudah: 35,
      is_custom_item: true,
      is_non_boq: true,
      non_boq_billing_type: 'TAGIH_KLIEN',
      beban_biaya: 'KLIEN',
    },
    {
      id: 'm-3',
      barang_id: '',
      nama_barang: 'Ring TASO',
      jenis: 'MASUK',
      jumlah: 10,
      satuan: 'ea',
      tujuan_keperluan: 'Penunjang internal kuda-kuda',
      pic_penerima_penyerah: 'Sumarlin',
      tanggal: '2026-12-08T11:00:00.000Z',
      stok_sebelum: 0,
      stok_sesudah: 10,
      is_custom_item: true,
      is_non_boq: true,
      non_boq_billing_type: 'BEBAN_KONTRAKTOR',
      beban_biaya: 'OPERASIONAL',
      harga_satuan_beli: 53000,
    },
    {
      id: 'm-void',
      barang_id: '',
      nama_barang: 'GRC 6mm',
      jenis: 'MASUK',
      jumlah: 99,
      satuan: 'lbr',
      tujuan_keperluan: 'Salah input',
      pic_penerima_penyerah: 'Sumarlin',
      tanggal: '2026-12-08T12:00:00.000Z',
      stok_sebelum: 0,
      stok_sesudah: 99,
      is_custom_item: true,
      is_batal: true,
      status_dokumen: 'BATAL',
    },
  ];

  const fullSummary = summarizeCustomNonBoqItems(rows);
  assert.equal(fullSummary.length, 2);
  const grc = fullSummary.find((r) => r.nama_barang === 'GRC 6mm')!;
  assert.equal(grc.qtyMasuk, 50);
  assert.equal(grc.qtyKeluar, 15);
  assert.equal(grc.sisaStok, 35);
  assert.equal(grc.nilaiBelanjaRiil, 5_500_000);
  assert.equal(grc.hargaRataRata, 110_000);
  assert.equal(grc.kategoriLabel, 'Tagih Klien (VO)');

  // Client POV hides internal contractor Non-BOQ items
  const clientSummary = summarizeCustomNonBoqItems(rows, { hideContractorInternal: true });
  assert.equal(clientSummary.length, 1);
  assert.equal(clientSummary[0].nama_barang, 'GRC 6mm');
});
