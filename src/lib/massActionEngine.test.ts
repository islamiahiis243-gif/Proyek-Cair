import test from 'node:test';
import assert from 'node:assert/strict';
import { PhysicalMaterialItem } from '../types';
import { UnreconciledStockReceiptItem } from './cashflowEngine';
import {
  buildBatchReceiptCashPayloads,
  buildBatchStockMutationPayloads,
  buildClientSupplyRemark,
  buildInitialWarehouseMassDrafts,
  evaluateBatchApprovalCandidates,
  evaluateBatchBoqEdit,
  evaluateBatchProcurementNeeds,
  evaluateBatchReceiptBundle,
  evaluateBatchReceiptPayment,
  evaluateWarehouseMassSelection,
} from './massActionEngine';
import { ProcurementNeedItem } from './procurementEngine';

const makeMat = (overrides: Partial<PhysicalMaterialItem> = {}): PhysicalMaterialItem => ({
  id: 'mat-1',
  nama_barang: 'Semen Portland 50kg',
  satuan: 'sak',
  stok_fisik: 0,
  total_qty_boq: 100,
  total_qty_masuk: 0,
  total_qty_keluar: 0,
  is_stock_item: true,
  budget_lines: [
    {
      id: 'line-1',
      kode_boq: 'B.01',
      kategori: 'Material Utama',
      qty_boq: 100,
      qty_keluar_total: 0,
      sisa_anggaran: 100,
      keterangan: '',
    },
  ],
  harga_beli_terakhir: 66000,
  ...overrides,
});

const makeReceipt = (
  overrides: Partial<UnreconciledStockReceiptItem> = {}
): UnreconciledStockReceiptItem => ({
  key: 'nota:INV-001|tb sumber rejeki',
  receiptId: 'rc-1',
  mutationIds: ['mut-1'],
  receiptNo: 'INV-001',
  storeName: 'TB Sumber Rejeki',
  receiptDate: '2026-11-28T09:00:00.000Z',
  totalAmountRp: 1500000,
  attachmentUrls: ['https://example.com/nota1.jpg'],
  itemSummary: 'Semen Portland 50kg (20 sak)',
  itemCount: 1,
  isTalangan: false,
  ...overrides,
});

test('1. evaluateWarehouseMassSelection: semua stok 0 menyarankan MASUK dan menonaktifkan Pakai', () => {
  const res = evaluateWarehouseMassSelection([
    makeMat({ id: 'm1', stok_fisik: 0, total_qty_masuk: 0 }),
    makeMat({ id: 'm2', nama_barang: 'Pasir Beton', stok_fisik: 0, total_qty_masuk: 0 }),
  ]);
  assert.equal(res.primaryAction, 'MASUK');
  assert.equal(res.canQuickOut, false);
  assert.equal(res.eligibleForIn.length, 2);
  assert.equal(res.eligibleForOut.length, 0);
});

test('2. evaluateWarehouseMassSelection: semua item sudah 100% tiba & ada stok otomatis menyarankan KELUAR', () => {
  const res = evaluateWarehouseMassSelection([
    makeMat({ id: 'm1', total_qty_boq: 50, total_qty_masuk: 50, stok_fisik: 30 }),
    makeMat({ id: 'm2', nama_barang: 'Besi 10mm', total_qty_boq: 20, total_qty_masuk: 20, stok_fisik: 20 }),
  ]);
  assert.equal(res.primaryAction, 'KELUAR');
  assert.equal(res.allFulfilled, true);
  assert.equal(res.canQuickOut, true);
  assert.equal(res.eligibleForOut.length, 2);
});

test('3. evaluateWarehouseMassSelection: campuran item stok 0 dan ada stok mengembalikan BOTH dan memisahkan skippedForOut', () => {
  const res = evaluateWarehouseMassSelection([
    makeMat({ id: 'm1', stok_fisik: 10, total_qty_masuk: 10 }),
    makeMat({ id: 'm2', nama_barang: 'Paku 5cm', stok_fisik: 0, total_qty_masuk: 0 }),
  ]);
  assert.equal(res.primaryAction, 'BOTH');
  assert.equal(res.eligibleForOut.length, 1);
  assert.equal(res.skippedForOut.length, 1);
});

test('4. buildBatchStockMutationPayloads MASUK: mengikat 1 nomor nota & toko yang sama dan menangani Jatah Klien Rp 0', () => {
  const mats = [
    makeMat({ id: 'm1', nama_barang: 'Semen', total_qty_boq: 50, total_qty_masuk: 10 }),
    makeMat({
      id: 'm2',
      nama_barang: 'Keramik Klien',
      total_qty_boq: 30,
      total_qty_masuk: 0,
      budget_lines: [
        {
          id: 'l2',
          kode_boq: 'B.02',
          kategori: 'Finishing',
          qty_boq: 30,
          qty_keluar_total: 0,
          sisa_anggaran: 30,
          keterangan: 'Provided by IMK (Jatah Klien)',
        },
      ],
    }),
  ];

  const drafts = buildInitialWarehouseMassDrafts(mats, 'MASUK');
  assert.equal(drafts[0].qty, 40);
  assert.equal(drafts[1].isJatahKlienDominant, true);
  assert.equal(drafts[1].hargaSatuanBeli, 0);

  const built = buildBatchStockMutationPayloads(drafts, {
    mode: 'MASUK',
    tanggalIso: '2026-12-01T09:00:00.000Z',
    pic: 'Budi Gudang',
    asalBarang: 'KONTRAKTOR',
    namaToko: 'TB Sumber Rejeki',
    nomorDokumen: 'SJ-999',
  });

  assert.equal(built.valid, true);
  assert.equal(built.payloads.length, 2);
  assert.equal(built.payloads[0].nomor_nota, 'SJ-999');
  assert.equal(built.payloads[0].nama_toko, 'TB Sumber Rejeki');
  assert.equal(built.payloads[0].status_harga, 'TERCATAT');
  assert.equal(built.payloads[1].owner_type, 'KLIEN');
  assert.equal(built.payloads[1].status_harga, 'JATAH_KLIEN');
  assert.equal(built.payloads[1].harga_satuan_beli, 0);
  assert.equal(built.totalEstimatedRp, 40 * 66000);
});

test('5. buildBatchStockMutationPayloads KELUAR: menolak jika qty melebihi stok fisik (anti stok minus)', () => {
  const mats = [makeMat({ id: 'm1', nama_barang: 'Semen', stok_fisik: 5 })];
  const drafts = buildInitialWarehouseMassDrafts(mats, 'KELUAR');
  drafts[0].qty = 10; // melebihi stok 5

  const built = buildBatchStockMutationPayloads(drafts, {
    mode: 'KELUAR',
    tanggalIso: '2026-12-01T10:00:00.000Z',
    pic: 'Mandor Dedi',
    tujuanKeperluan: 'Pengecoran Kolom Lt 1',
  });

  assert.equal(built.valid, false);
  assert.match(built.error || '', /tidak mencukupi/i);
});

test('6. evaluateBatchReceiptPayment: menyarankan ISI_KAS_DULU saat saldo kurang dan BAYAR_SEKALIGUS saat saldo cukup', () => {
  const rcs = [
    makeReceipt({ key: 'r1', receiptNo: 'INV-001', totalAmountRp: 1500000 }),
    makeReceipt({ key: 'r2', receiptNo: 'INV-002', storeName: 'TB Maju', totalAmountRp: 2000000, isTalangan: true }),
  ];

  const lowBalance = evaluateBatchReceiptPayment(rcs, 1000000);
  assert.equal(lowBalance.primaryAction, 'ISI_KAS_DULU');
  assert.equal(lowBalance.shortfallRp, 2500000);
  assert.equal(lowBalance.uniqueStores.length, 2);
  assert.equal(lowBalance.talanganCount, 1);

  const enoughBalance = evaluateBatchReceiptPayment(rcs, 5000000);
  assert.equal(enoughBalance.primaryAction, 'BAYAR_SEKALIGUS');
  assert.equal(enoughBalance.isBalanceSufficient, true);
  assert.equal(enoughBalance.projectedBalanceAfterRp, 1500000);
});

test('7. buildBatchReceiptCashPayloads: membangun payload rekonsiliasi tertaut penuh dan membedakan Talangan Klien', () => {
  const rcs = [
    makeReceipt({ key: 'r1', receiptId: 'rc-1', receiptNo: 'INV-001', totalAmountRp: 1500000, isTalangan: false }),
    makeReceipt({
      key: 'r2',
      receiptId: 'rc-2',
      receiptNo: 'INV-002',
      storeName: 'TB Maju',
      totalAmountRp: 500000,
      isTalangan: true,
      attachmentUrls: [],
    }),
  ];

  const built = buildBatchReceiptCashPayloads(rcs, 3000000, {
    tanggalIso: '2026-12-01T11:00:00.000Z',
    pic: 'Kasir Ani',
    paymentMethod: 'TRANSFER',
    catatan: 'Transfer mingguan',
  });

  assert.equal(built.valid, true);
  assert.equal(built.payloads.length, 2);
  assert.equal(built.totalAmountRp, 2000000);

  assert.equal(built.payloads[0].source_module, 'MUTASI_BARANG');
  assert.equal(built.payloads[0].receipt_id, 'rc-1');
  assert.equal(built.payloads[0].nomor_kuitansi, 'INV-001');
  assert.equal(built.payloads[0].kategori_keperluan, 'Material');
  assert.equal(built.payloads[0].beban_biaya, 'PROYEK_BOQ');
  assert.equal(built.payloads[0].status_bukti, 'REKONSILIASI_NOTA');

  assert.equal(built.payloads[1].kategori_keperluan, 'Talangan Klien');
  assert.equal(built.payloads[1].beban_biaya, 'KLIEN');
  assert.equal(built.payloads[1].status_bukti, 'BUKTI_MENYUSUL');
});

test('8. evaluateBatchProcurementNeeds: menyaring hanya sisaPerluDipesan > 0 (anti beli ganda) dan hitung estimasi pagu', () => {
  const needs = [
    {
      boqItemId: 'b1',
      kodeBoq: 'A.1',
      namaBarang: 'Semen 50kg',
      kategori: 'Struktur',
      satuan: 'sak',
      hargaPaguBoq: 65000,
      qtyBoq: 100,
      qtyMasukGudang: 20,
      qtySedangDipesanPo: 30,
      sisaPerluDipesan: 50,
      statusKey: 'PERLU_DIPESAN',
      statusLabel: 'Perlu Dipesan',
      statusBadgeClass: '',
      actionType: 'PESAN',
      activePoNos: [],
    },
    {
      boqItemId: 'b2',
      kodeBoq: 'A.2',
      namaBarang: 'Besi 10mm (Sudah Penuh di PO)',
      kategori: 'Struktur',
      satuan: 'btg',
      hargaPaguBoq: 80000,
      qtyBoq: 50,
      qtyMasukGudang: 0,
      qtySedangDipesanPo: 50,
      sisaPerluDipesan: 0,
      statusKey: 'SEDANG_DIPESAN',
      statusLabel: 'Sedang Dipesan',
      statusBadgeClass: '',
      actionType: 'PANTAU',
      activePoNos: ['PO-001'],
    },
  ] as unknown as ProcurementNeedItem[];

  const res = evaluateBatchProcurementNeeds(needs);
  assert.equal(res.canCreatePo, true);
  assert.equal(res.eligibleNeeds.length, 1);
  assert.equal(res.skippedCount, 1);
  assert.equal(res.totalEstimatedBoqRp, 50 * 65000);
});

test('9. evaluateBatchApprovalCandidates: hanya meloloskan baris sesuai giliran jabatan (anti bypass otoritas)', () => {
  const rows = [
    { id: 'po-1', status: 'DITERBITKAN', label: 'PO-001' },
    { id: 'po-2', status: 'DITERBITKAN', label: 'PO-002' },
    { id: 'po-3', status: 'DIPERIKSA', label: 'PO-003' }, // bukan giliran Foreman
  ];

  const evalRes = evaluateBatchApprovalCandidates(rows, (r) =>
    r.status === 'DITERBITKAN'
      ? { id: r.id, nextStatus: 'DIPERIKSA', actionLabel: 'Periksa', title: r.label }
      : null
  );

  assert.equal(evalRes.canApprove, true);
  assert.equal(evalRes.eligibleTargets.length, 2);
  assert.equal(evalRes.skippedCount, 1);
  assert.equal(evalRes.primaryActionLabel, 'Periksa (2 Terpilih)');
});

test('10. Campuran item belum masuk, masuk sebagian, habis terpakai & penuh BOQ disaring cerdas (anti over-receiving & anti minus)', () => {
  const mixed = [
    makeMat({ id: 'm-belum', nama_barang: 'Pasir', total_qty_boq: 10, total_qty_masuk: 0, stok_fisik: 0 }),
    makeMat({ id: 'm-sebagian', nama_barang: 'Semen', total_qty_boq: 50, total_qty_masuk: 20, stok_fisik: 15 }),
    makeMat({ id: 'm-habis-sebagian', nama_barang: 'Batu Split', total_qty_boq: 30, total_qty_masuk: 10, stok_fisik: 0 }),
    makeMat({ id: 'm-penuh-tuntas', nama_barang: 'Paku', total_qty_boq: 10, total_qty_masuk: 10, stok_fisik: 0 }),
    makeMat({ id: 'm-penuh-ada', nama_barang: 'Cat', total_qty_boq: 5, total_qty_masuk: 5, stok_fisik: 3 }),
  ];

  const evalRes = evaluateWarehouseMassSelection(mixed);
  // 3 item butuh masuk (Pasir, Semen, Batu Split); 2 item penuh BOQ (Paku, Cat) otomatis dilewati
  assert.equal(evalRes.eligibleForIn.length, 3);
  assert.equal(evalRes.skippedForIn.length, 2);
  // 2 item punya stok siap pakai (Semen, Cat); 3 item stok 0 (Pasir, Batu Split, Paku) otomatis dilewati
  assert.equal(evalRes.eligibleForOut.length, 2);
  assert.equal(evalRes.skippedForOut.length, 3);
  assert.equal(evalRes.tuntasCount, 1);

  const inDrafts = buildInitialWarehouseMassDrafts(mixed, 'MASUK');
  assert.equal(inDrafts.length, 3);
  assert.equal(inDrafts.find((d) => d.materialId === 'm-belum')?.conditionLabel, 'Belum Masuk');
  assert.equal(inDrafts.find((d) => d.materialId === 'm-sebagian')?.qty, 30);
  assert.equal(inDrafts.find((d) => d.materialId === 'm-habis-sebagian')?.conditionLabel, 'Habis Terpakai');

  // Opsional sertakan item penuh BOQ bila user sengaja klik tombol tambahan
  const inDraftsAll = buildInitialWarehouseMassDrafts(mixed, 'MASUK', true);
  assert.equal(inDraftsAll.length, 5);

  const outDrafts = buildInitialWarehouseMassDrafts(mixed, 'KELUAR');
  assert.equal(outDrafts.length, 2);
});

test('11. Bayar Banyak Nota Sekaligus: otomatis melewati nota Rp 0 (harga menyusul) tanpa memblokir nota valid', () => {
  const rcs = [
    makeReceipt({ key: 'r1', receiptNo: 'INV-101', totalAmountRp: 1200000 }),
    makeReceipt({ key: 'r2', receiptNo: 'INV-102', storeName: 'TB Maju', totalAmountRp: 0 }),
  ];

  const evalRes = evaluateBatchReceiptPayment(rcs, 2000000);
  assert.equal(evalRes.selectedCount, 1);
  assert.equal(evalRes.skippedZeroAmountCount, 1);
  assert.equal(evalRes.totalAmountRp, 1200000);
  assert.equal(evalRes.isBalanceSufficient, true);

  const built = buildBatchReceiptCashPayloads(rcs, 2000000, {
    tanggalIso: '2026-12-01T12:00:00.000Z',
    pic: 'Kasir Ani',
    paymentMethod: 'TRANSFER',
  });
  assert.equal(built.valid, true);
  assert.equal(built.payloads.length, 1);
  assert.equal(built.payloads[0].nomor_kuitansi, 'INV-101');
});

test('12. Prioritas 3A (Multi-Tenant): buildClientSupplyRemark & evaluateBatchBoqEdit dinamis sesuai klien proyek dan melindungi item bertransaksi', () => {
  assert.equal(buildClientSupplyRemark('PT Nusantara Energi'), 'Jatah Klien (PT Nusantara Energi)');
  assert.equal(buildClientSupplyRemark('Klien'), 'Jatah Klien');

  const items: any[] = [
    {
      id: 'i-draft',
      kode_boq: 'A.1',
      nama_barang: 'Semen Draft',
      is_stock_item: true,
      qty_masuk_total: 0,
      qty_keluar_total: 0,
      keterangan: '',
    },
    {
      id: 'i-used',
      kode_boq: 'A.2',
      nama_barang: 'Keramik Klien',
      is_stock_item: true,
      qty_masuk_total: 10,
      qty_keluar_total: 0,
      keterangan: 'Jatah Klien (PT Nusantara Energi)',
    },
  ];

  const evalBoq = evaluateBatchBoqEdit(items, [], [], 'PT Nusantara Energi');
  assert.equal(evalBoq.clientSupplyCount, 1);
  assert.equal(evalBoq.contractorSupplyCount, 1);
  assert.equal(evalBoq.deletableDraftItems.length, 1);
  assert.equal(evalBoq.protectedHistoryItems.length, 1);
  assert.match(evalBoq.smartHint, /PT Nusantara Energi/);
});

test('13. Prioritas 3B: evaluateBatchReceiptBundle menyaring nota BATAL/DIGANTI dan patuh POV Klien', () => {
  const album: any[] = [
    { id: 'a1', receiptNo: 'INV-1', totalPhysicalAmount: 1000000, attachmentUrls: ['u1', 'u2'], receiptScope: 'BELANJA_BARANG' },
    { id: 'a2', receiptNo: 'KAS-1', totalPhysicalAmount: 500000, attachmentUrls: ['u3'], receiptScope: 'KAS_OPERASIONAL' },
    { id: 'a3', receiptNo: 'INV-VOID', totalPhysicalAmount: 300000, attachmentUrls: ['u4'], is_batal: true },
  ];

  const contractorBundle = evaluateBatchReceiptBundle(album, false);
  assert.equal(contractorBundle.eligibleItems.length, 2);
  assert.equal(contractorBundle.skippedVoidCount, 1);
  assert.equal(contractorBundle.totalValueRp, 1500000);
  assert.equal(contractorBundle.totalAttachmentCount, 3);

  const clientBundle = evaluateBatchReceiptBundle(album, true);
  assert.equal(clientBundle.eligibleItems.length, 1);
  assert.equal(clientBundle.totalValueRp, 0);
});
