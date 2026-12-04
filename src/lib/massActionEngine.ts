import {
  AsalBarang,
  BebanBiaya,
  ItemBarang,
  JenisMutasiBarang,
  MetodePembayaran,
  MutasiBarang,
  MutasiKas,
  PhysicalMaterialItem,
  ProjectReceiptAlbumItem,
  PurchaseOrder,
  StatusBuktiKas,
  StatusDokumenWorkflow,
} from '../types';
import {
  UnreconciledStockReceiptItem,
  deriveBebanBiayaFromCategory,
} from './cashflowEngine';
import { isClientProvidedRemark } from './stockMutationEngine';
import { ProcurementNeedItem } from './procurementEngine';

// ============================================================================
// 1. GUDANG: EVALUASI & PAYLOAD CATAT MASUK / PAKAI SEKALIGUS
// ============================================================================

export type WarehouseMassPrimaryAction = 'MASUK' | 'KELUAR' | 'BOTH';

export interface WarehouseMassItemDraft {
  materialId: string;
  namaBarang: string;
  satuan: string;
  stokFisik: number;
  sisaBelumTiba: number;
  qty: number;
  hargaSatuanBeli: number;
  isJatahKlienDominant: boolean;
  conditionLabel: 'Belum Masuk' | 'Sebagian' | 'Habis Terpakai' | 'Penuh BOQ';
}

export interface WarehouseMassSelectionEval {
  selectedCount: number;
  eligibleForIn: PhysicalMaterialItem[];
  skippedForIn: PhysicalMaterialItem[];
  eligibleForOut: PhysicalMaterialItem[];
  skippedForOut: PhysicalMaterialItem[];
  tuntasCount: number;
  allFulfilled: boolean;
  allTuntas: boolean;
  canQuickOut: boolean;
  primaryAction: WarehouseMassPrimaryAction;
  smartPrimaryLabel: string;
  smartHint: string;
}

function getSisaBelumTiba(m: PhysicalMaterialItem): number {
  const target = Number(m.total_qty_boq) || 0;
  const masuk = Number(m.total_qty_masuk) || 0;
  return Math.max(0, Number((target - masuk).toFixed(3)));
}

/**
 * Mengevaluasi material gudang yang dicentang pengguna untuk menentukan
 * Smart Suggestion tombol utama di Bilah Aksi Melayang (Aturan AGENTS.md #4)
 * sekaligus melindungi dari kelebihan terima (over-receiving) dan stok minus.
 */
export function evaluateWarehouseMassSelection(
  selectedMaterials: PhysicalMaterialItem[]
): WarehouseMassSelectionEval {
  const valid = (selectedMaterials || []).filter(Boolean);
  const selectedCount = valid.length;

  const needMoreIn = valid.filter((m) => getSisaBelumTiba(m) > 0);
  const fullBoqItems = valid.filter((m) => getSisaBelumTiba(m) <= 0);
  const eligibleForIn = needMoreIn.length > 0 ? needMoreIn : valid;
  const skippedForIn = needMoreIn.length > 0 ? fullBoqItems : [];

  const eligibleForOut = valid.filter((m) => (Number(m.stok_fisik) || 0) > 0);
  const skippedForOut = valid.filter((m) => (Number(m.stok_fisik) || 0) <= 0);

  const tuntasCount = valid.filter(
    (m) => getSisaBelumTiba(m) <= 0 && (Number(m.stok_fisik) || 0) <= 0
  ).length;

  const allFulfilled =
    selectedCount > 0 &&
    valid.every((m) => {
      const target = Number(m.total_qty_boq) || 0;
      const masuk = Number(m.total_qty_masuk) || 0;
      return target > 0 && masuk >= target;
    });

  const allTuntas = allFulfilled && eligibleForOut.length === 0;
  const canQuickOut = eligibleForOut.length > 0;

  let primaryAction: WarehouseMassPrimaryAction = 'MASUK';
  let smartPrimaryLabel = `Catat Masuk (${eligibleForIn.length} Item)`;
  let smartHint = 'Catat kedatangan sekaligus dalam 1 Surat Jalan / Nota.';

  if (selectedCount === 0) {
    smartPrimaryLabel = 'Pilih Material';
    smartHint = 'Centang 1 atau lebih material di tabel.';
  } else if (allTuntas) {
    primaryAction = 'MASUK';
    smartPrimaryLabel = `Masuk Tambahan (${selectedCount} Item)`;
    smartHint =
      'Seluruh item terpilih sudah Tuntas 100% (BOQ terpenuhi & stok terpakai habis). Gunakan Masuk Tambahan hanya jika di luar BOQ.';
  } else if (allFulfilled && eligibleForOut.length > 0) {
    // Seluruh item terpilih sudah terpenuhi 100% dan punya stok -> tawarkan Pakai sebagai aksi utama!
    primaryAction = 'KELUAR';
    smartPrimaryLabel = `Keluarkan / Pakai (${eligibleForOut.length} Item)`;
    smartHint =
      skippedForOut.length > 0
        ? `${eligibleForOut.length} item siap dipakai (${skippedForOut.length} item sudah habis terpakai otomatis dilewati).`
        : 'Seluruh item terpilih sudah tiba & tersedia di gudang — siap dikeluarkan dalam 1 Bon Lapangan.';
  } else if (eligibleForOut.length === 0) {
    // Seluruh item stoknya masih 0 -> hanya Catat Masuk yang relevan
    primaryAction = 'MASUK';
    smartPrimaryLabel = `Catat Masuk (${eligibleForIn.length} Item)`;
    smartHint =
      skippedForIn.length > 0
        ? `${eligibleForIn.length} item masih butuh masuk (${skippedForIn.length} item penuh BOQ otomatis dilewati).`
        : 'Stok seluruh item terpilih masih 0 — catat kedatangan sekaligus dalam 1 Surat Jalan.';
  } else {
    // Campuran: sebagian butuh masuk, sebagian punya stok untuk dipakai
    primaryAction = 'BOTH';
    smartPrimaryLabel = `Catat Masuk (${eligibleForIn.length})`;
    const parts: string[] = [];
    parts.push(
      skippedForIn.length > 0
        ? `${eligibleForIn.length} butuh masuk (${skippedForIn.length} penuh BOQ dilewati)`
        : `${eligibleForIn.length} siap dicatat masuk`
    );
    parts.push(
      skippedForOut.length > 0
        ? `${eligibleForOut.length} siap pakai (${skippedForOut.length} stok 0 dilewati)`
        : `${eligibleForOut.length} siap dipakai`
    );
    smartHint = parts.join(' · ');
  }

  return {
    selectedCount,
    eligibleForIn,
    skippedForIn,
    eligibleForOut,
    skippedForOut,
    tuntasCount,
    allFulfilled,
    allTuntas,
    canQuickOut,
    primaryAction,
    smartPrimaryLabel,
    smartHint,
  };
}

/**
 * Membangun daftar draft awal per baris untuk Modal Catat Masuk / Pakai Sekaligus.
 * - Mode KELUAR: otomatis menyaring hanya item berstok > 0 (anti stok minus).
 * - Mode MASUK: bila campuran, otomatis menyaring hanya item yang masih punya sisa BOQ > 0
 *   (anti kelebihan terima) kecuali `includeFullBoqIn = true`.
 */
export function buildInitialWarehouseMassDrafts(
  materials: PhysicalMaterialItem[],
  mode: JenisMutasiBarang,
  includeFullBoqIn = false,
  clientName?: string
): WarehouseMassItemDraft[] {
  let source: PhysicalMaterialItem[];
  if (mode === 'KELUAR') {
    source = materials.filter((m) => (Number(m.stok_fisik) || 0) > 0);
  } else if (includeFullBoqIn) {
    source = materials;
  } else {
    const needMore = materials.filter((m) => getSisaBelumTiba(m) > 0);
    source = needMore.length > 0 ? needMore : materials;
  }

  return source.map((pm) => {
    const target = Number(pm.total_qty_boq) || 0;
    const masuk = Number(pm.total_qty_masuk) || 0;
    const stok = Math.max(0, Number(pm.stok_fisik) || 0);
    const sisaBelumTiba = Math.max(0, Number((target - masuk).toFixed(3)));

    const clientLines = (pm.budget_lines || []).filter((bl) =>
      isClientProvidedRemark(bl.keterangan, clientName)
    );
    const isJatahKlienDominant =
      pm.budget_lines.length > 0 && clientLines.length === pm.budget_lines.length;

    const fallbackPrice =
      Number(pm.harga_beli_terakhir) ||
      Number(pm.harga_beli_rata_rata) ||
      0;

    const defaultQty =
      mode === 'MASUK'
        ? sisaBelumTiba > 0
          ? sisaBelumTiba
          : 1
        : Math.min(stok, 1);

    const conditionLabel: WarehouseMassItemDraft['conditionLabel'] =
      masuk <= 0
        ? 'Belum Masuk'
        : sisaBelumTiba <= 0
        ? stok <= 0
          ? 'Habis Terpakai'
          : 'Penuh BOQ'
        : stok <= 0
        ? 'Habis Terpakai'
        : 'Sebagian';

    return {
      materialId: pm.id,
      namaBarang: pm.nama_barang,
      satuan: pm.satuan,
      stokFisik: stok,
      sisaBelumTiba,
      qty: defaultQty,
      hargaSatuanBeli: isJatahKlienDominant ? 0 : Math.round(fallbackPrice),
      isJatahKlienDominant,
      conditionLabel,
    };
  });
}

export interface BatchStockMutationHeaderInput {
  mode: JenisMutasiBarang;
  tanggalIso: string;
  pic: string;
  asalBarang?: AsalBarang;
  namaToko?: string;
  nomorDokumen?: string; // No. Surat Jalan / Nota (MASUK) atau No. Bon (KELUAR)
  tujuanKeperluan?: string; // Khusus KELUAR (misal: "Pengecoran Kolom Lt. 1")
  catatan?: string;
  createdByName?: string;
  clientName?: string;
}

export interface BatchStockPayloadBuildResult {
  valid: boolean;
  error?: string;
  payloads: Array<Omit<MutasiBarang, 'id' | 'stok_sebelum' | 'stok_sesudah'>>;
  totalEstimatedRp: number;
}

/**
 * Memvalidasi & membangun array payload MutasiBarang untuk eksekusi massal.
 * Menjamin:
 * - Anti stok minus pada mode KELUAR
 * - Kesamaan nomor nota & nama toko pada mode MASUK agar otomatis jadi 1 kartu rekonsiliasi di Kas
 * - Jatah Klien otomatis Rp 0 dengan status_harga 'JATAH_KLIEN' & owner_type 'IMK'
 */
export function buildBatchStockMutationPayloads(
  drafts: WarehouseMassItemDraft[],
  header: BatchStockMutationHeaderInput
): BatchStockPayloadBuildResult {
  if (!drafts || drafts.length === 0) {
    return { valid: false, error: 'Minimal 1 material harus dipilih.', payloads: [], totalEstimatedRp: 0 };
  }

  const pic = (header.pic || '').trim();
  if (!pic) {
    return {
      valid: false,
      error: header.mode === 'MASUK' ? 'Nama penerima / petugas gudang wajib diisi.' : 'Nama mandor / penerima lapangan wajib diisi.',
      payloads: [],
      totalEstimatedRp: 0,
    };
  }

  if (header.mode === 'KELUAR' && !(header.tujuanKeperluan || '').trim()) {
    return {
      valid: false,
      error: 'Tujuan pekerjaan / area pemakaian wajib diisi (misal: Pengecoran Kolom Lt. 1).',
      payloads: [],
      totalEstimatedRp: 0,
    };
  }

  const payloads: Array<Omit<MutasiBarang, 'id' | 'stok_sebelum' | 'stok_sesudah'>> = [];
  let totalEstimatedRp = 0;

  const isClientSupply = header.mode === 'MASUK' && header.asalBarang === 'KLIEN';
  const cleanDocNo = (header.nomorDokumen || '').trim();
  const cleanStore = (header.namaToko || '').trim();
  const cleanNotes = (header.catatan || '').trim();

  for (const row of drafts) {
    const qty = Number(row.qty);
    if (!Number.isFinite(qty) || qty <= 0) {
      return {
        valid: false,
        error: `Jumlah untuk "${row.namaBarang}" harus lebih dari 0.`,
        payloads: [],
        totalEstimatedRp: 0,
      };
    }

    if (header.mode === 'KELUAR' && qty > row.stokFisik + 1e-6) {
      return {
        valid: false,
        error: `Stok "${row.namaBarang}" tidak mencukupi (tersedia ${row.stokFisik.toLocaleString('id-ID')} ${row.satuan}, diminta ${qty.toLocaleString('id-ID')} ${row.satuan}).`,
        payloads: [],
        totalEstimatedRp: 0,
      };
    }

    if (header.mode === 'MASUK') {
      // AUD-42: Item Jatah Klien tetap KLIEN (Rp 0) bila tanpa harga beli; bila user sengaja mengisi harga beli di mode Belanja Kontraktor, dicatat sebagai Talangan Kontraktor
      const rowIsClient =
        isClientSupply || (row.isJatahKlienDominant && !(Number(row.hargaSatuanBeli) > 0));
      const unitPrice = rowIsClient ? 0 : Math.max(0, Math.round(Number(row.hargaSatuanBeli) || 0));
      const lineTotal = unitPrice * qty;
      totalEstimatedRp += lineTotal;

      const statusHarga: MutasiBarang['status_harga'] = rowIsClient
        ? 'JATAH_KLIEN'
        : unitPrice > 0
        ? 'TERCATAT'
        : 'NOTA_MENYUSUL';

      payloads.push({
        barang_id: row.materialId,
        nama_barang: row.namaBarang,
        jenis: 'MASUK',
        jumlah: qty,
        satuan: row.satuan,
        tujuan_keperluan: rowIsClient
          ? 'Penerimaan Material Jatah Klien (Batch)'
          : `Penerimaan Material Gudang${cleanStore ? ` — ${cleanStore}` : ''}`,
        pic_penerima_penyerah: pic,
        nomor_surat_jalan: cleanDocNo || undefined,
        nomor_nota: !rowIsClient && cleanDocNo ? cleanDocNo : undefined,
        tanggal: header.tanggalIso,
        tanggal_nota: header.tanggalIso,
        catatan: cleanNotes || undefined,
        source_name: rowIsClient
          ? `Jatah Klien (${(header.clientName || 'Klien').trim()})`
          : cleanStore || 'Toko / Suplier',
        nama_toko: rowIsClient ? undefined : cleanStore || 'Toko / Suplier',
        owner_type: rowIsClient ? 'KLIEN' : 'KONTRAKTOR',
        asal_barang: rowIsClient ? 'KLIEN' : header.asalBarang || 'KONTRAKTOR',
        beban_biaya: rowIsClient ? 'KLIEN' : 'PROYEK_BOQ',
        harga_satuan_beli: unitPrice,
        status_harga: statusHarga,
        created_by_name: header.createdByName,
      });
    } else {
      const purpose = (header.tujuanKeperluan || '').trim();
      payloads.push({
        barang_id: row.materialId,
        nama_barang: row.namaBarang,
        jenis: 'KELUAR',
        jumlah: qty,
        satuan: row.satuan,
        tujuan_keperluan: purpose,
        purpose,
        pic_penerima_penyerah: pic,
        recipient_name: pic,
        destination_name: purpose,
        nomor_surat_jalan: cleanDocNo || undefined,
        tanggal: header.tanggalIso,
        catatan: cleanNotes || undefined,
        beban_biaya: 'PROYEK_BOQ',
        created_by_name: header.createdByName,
      });
    }
  }

  return { valid: true, payloads, totalEstimatedRp: Math.round(totalEstimatedRp) };
}

// ============================================================================
// 2. ARUS KAS: EVALUASI & PAYLOAD BAYAR BANYAK NOTA SEKALIGUS
// ============================================================================

export type BatchReceiptPaymentAction = 'BAYAR_SEKALIGUS' | 'ISI_KAS_DULU';

export interface BatchReceiptPaymentEval {
  selectedCount: number;
  payableReceipts: UnreconciledStockReceiptItem[];
  skippedZeroAmountCount: number;
  totalAmountRp: number;
  currentBalanceRp: number;
  projectedBalanceAfterRp: number;
  isBalanceSufficient: boolean;
  shortfallRp: number;
  talanganCount: number;
  contractorCount: number;
  uniqueStores: string[];
  primaryAction: BatchReceiptPaymentAction;
  smartButtonLabel: string;
}

/**
 * Mengevaluasi daftar nota gudang belum terbayar yang dicentang di Arus Kas.
 * - Nota bernominal Rp 0 (harga menyusul) otomatis dilewati agar tidak memblokir pelunasan nota valid.
 * - Jika saldo kas proyek tidak cukup, Smart Button otomatis menyarankan "Isi Kas Dulu".
 */
export function evaluateBatchReceiptPayment(
  selectedReceipts: UnreconciledStockReceiptItem[],
  currentCashBalanceRp: number
): BatchReceiptPaymentEval {
  const valid = (selectedReceipts || []).filter(Boolean);
  const payableReceipts = valid.filter((rc) => Math.round(Number(rc.totalAmountRp) || 0) > 0);
  const skippedZeroAmountCount = valid.length - payableReceipts.length;
  const selectedCount = payableReceipts.length;
  const totalAmountRp = Math.round(
    payableReceipts.reduce((sum, rc) => sum + Math.max(0, Number(rc.totalAmountRp) || 0), 0)
  );
  const currentBalanceRp = Math.round(Number(currentCashBalanceRp) || 0);
  const isBalanceSufficient = selectedCount > 0 && currentBalanceRp >= totalAmountRp && totalAmountRp > 0;
  const shortfallRp = Math.max(0, totalAmountRp - currentBalanceRp);
  const projectedBalanceAfterRp = currentBalanceRp - totalAmountRp;

  const talanganCount = payableReceipts.filter((r) => r.isTalangan).length;
  const contractorCount = selectedCount - talanganCount;
  const uniqueStores = Array.from(
    new Set(payableReceipts.map((r) => (r.storeName || 'Toko / Suplier').trim()).filter(Boolean))
  );

  const primaryAction: BatchReceiptPaymentAction =
    selectedCount > 0 && (currentBalanceRp <= 0 || shortfallRp > 0)
      ? 'ISI_KAS_DULU'
      : 'BAYAR_SEKALIGUS';

  const smartButtonLabel =
    selectedCount === 0
      ? 'Lengkapi Harga Nota di Gudang'
      : primaryAction === 'ISI_KAS_DULU'
      ? `Isi Kas Dulu (Kurang Rp ${shortfallRp.toLocaleString('id-ID')})`
      : `Bayar ${selectedCount} Nota (Rp ${totalAmountRp.toLocaleString('id-ID')})`;

  return {
    selectedCount,
    payableReceipts,
    skippedZeroAmountCount,
    totalAmountRp,
    currentBalanceRp,
    projectedBalanceAfterRp,
    isBalanceSufficient,
    shortfallRp,
    talanganCount,
    contractorCount,
    uniqueStores,
    primaryAction,
    smartButtonLabel,
  };
}

export interface BatchReceiptPaymentFormInput {
  tanggalIso: string;
  pic: string;
  paymentMethod: MetodePembayaran;
  catatan?: string;
}

export interface BatchReceiptCashPayloadResult {
  valid: boolean;
  error?: string;
  payloads: Array<Omit<MutasiKas, 'id' | 'saldo_setelah'>>;
  totalAmountRp: number;
}

/**
 * Membangun array payload MutasiKas untuk melunasi banyak nota gudang sekaligus.
 * Setiap nota menghasilkan 1 transaksi kas tertaut penuh (source_module: 'MUTASI_BARANG',
 * receipt_id, source_entity_id, source_entity_no, nomor_kuitansi, nama_toko)
 * sehingga langsung terekonsiliasi sempurna dengan Gudang & Laporan Terpadu.
 */
export function buildBatchReceiptCashPayloads(
  selectedReceipts: UnreconciledStockReceiptItem[],
  currentCashBalanceRp: number,
  form: BatchReceiptPaymentFormInput
): BatchReceiptCashPayloadResult {
  if (!selectedReceipts || selectedReceipts.length === 0) {
    return { valid: false, error: 'Pilih minimal 1 nota untuk dibayar.', payloads: [], totalAmountRp: 0 };
  }

  const pic = (form.pic || '').trim();
  if (!pic) {
    return { valid: false, error: 'Nama kasir / pembayar (PIC) wajib diisi.', payloads: [], totalAmountRp: 0 };
  }

  const evaluation = evaluateBatchReceiptPayment(selectedReceipts, currentCashBalanceRp);
  if (evaluation.totalAmountRp <= 0) {
    return {
      valid: false,
      error: 'Total nominal nota terpilih Rp 0. Lengkapi harga nota terlebih dahulu di Gudang.',
      payloads: [],
      totalAmountRp: 0,
    };
  }

  if (!evaluation.isBalanceSufficient) {
    return {
      valid: false,
      error: `Saldo kas proyek tidak cukup (kurang Rp ${evaluation.shortfallRp.toLocaleString('id-ID')}). Silakan isi kas terlebih dahulu.`,
      payloads: [],
      totalAmountRp: evaluation.totalAmountRp,
    };
  }

  const cleanNote = (form.catatan || '').trim();
  const payloads: Array<Omit<MutasiKas, 'id' | 'saldo_setelah'>> = [];

  for (const rc of evaluation.payableReceipts) {
    const amount = Math.round(Number(rc.totalAmountRp) || 0);
    const kategori = rc.isTalangan ? 'Talangan Klien' : 'Material';
    const bebanBiaya: BebanBiaya = deriveBebanBiayaFromCategory('KELUAR', kategori);
    const hasAttachments = Array.isArray(rc.attachmentUrls) && rc.attachmentUrls.length > 0;
    const statusBukti: StatusBuktiKas = hasAttachments ? 'REKONSILIASI_NOTA' : 'BUKTI_MENYUSUL';

    payloads.push({
      jenis: 'KELUAR',
      jumlah_rp: amount,
      untuk_apa: `Pelunasan Nota ${rc.receiptNo} — ${rc.storeName} (${rc.itemSummary})`,
      kategori_keperluan: kategori,
      beban_biaya: bebanBiaya,
      pic,
      nomor_kuitansi: rc.receiptNo,
      tanggal: form.tanggalIso,
      catatan: cleanNote
        ? `${cleanNote} [Bayar Massal ${evaluation.payableReceipts.length} Nota]`
        : `Pembayaran massal (${evaluation.payableReceipts.length} nota gudang)`,
      payment_method: form.paymentMethod || 'TUNAI',
      status_bukti: statusBukti,
      nama_toko: rc.storeName,
      toko_kontak: rc.storeContact || undefined,
      tanggal_nota: rc.receiptDate || form.tanggalIso,
      total_nota_fisik: amount,
      lampiran_nota_urls: hasAttachments ? [...rc.attachmentUrls] : [],
      receipt_id: rc.receiptId || undefined,
      is_kasbon: false,
      status_kasbon: 'TIDAK_BERLAKU',
      nominal_lpj: 0,
      source_module: 'MUTASI_BARANG',
      source_entity_id: rc.receiptId || rc.mutationIds?.[0] || undefined,
      source_entity_no: rc.receiptNo,
    });
  }

  return {
    valid: true,
    payloads,
    totalAmountRp: evaluation.totalAmountRp,
  };
}

// ============================================================================
// 3. PENGADAAN: BUAT PO GABUNGAN DARI BANYAK ITEM KEBUTUHAN BOQ
// ============================================================================

export interface BatchProcurementNeedsEval {
  selectedCount: number;
  eligibleNeeds: ProcurementNeedItem[];
  skippedCount: number;
  totalEstimatedBoqRp: number;
  canCreatePo: boolean;
  smartHint: string;
}

/**
 * Mengevaluasi item kebutuhan PO yang dicentang di Tab 1 Pengadaan.
 * Otomatis menyaring hanya item yang masih memiliki sisaPerluDipesan > 0 (anti beli ganda).
 */
export function evaluateBatchProcurementNeeds(
  selectedNeeds: ProcurementNeedItem[]
): BatchProcurementNeedsEval {
  const valid = (selectedNeeds || []).filter(Boolean);
  const eligibleNeeds = valid.filter((n) => (Number(n.sisaPerluDipesan) || 0) > 0);
  const skippedCount = valid.length - eligibleNeeds.length;
  const totalEstimatedBoqRp = Math.round(
    eligibleNeeds.reduce(
      (sum, n) => sum + (Number(n.sisaPerluDipesan) || 0) * (Number(n.hargaPaguBoq) || 0),
      0
    )
  );
  const canCreatePo = eligibleNeeds.length > 0;
  const smartHint =
    eligibleNeeds.length === 0
      ? 'Seluruh item terpilih sudah masuk pesanan PO aktif (tidak ada sisa yang perlu dipesan).'
      : skippedCount > 0
      ? `${eligibleNeeds.length} item siap masuk 1 PO Gabungan (${skippedCount} item sudah terpenuhi otomatis dilewati).`
      : `Seluruh ${eligibleNeeds.length} item siap digabung ke dalam 1 Surat Pesanan (PO) ke toko.`;

  return {
    selectedCount: valid.length,
    eligibleNeeds,
    skippedCount,
    totalEstimatedBoqRp,
    canCreatePo,
    smartHint,
  };
}

// ============================================================================
// 4. PENGESAHAN MASSAL (BATCH APPROVAL) — PO, DOKUMEN STOK, & TRANSAKSI KAS
// ============================================================================

export interface BatchApprovalTarget {
  id: string;
  nextStatus: StatusDokumenWorkflow;
  actionLabel: string;
  title: string;
}

export interface BatchApprovalEval {
  selectedCount: number;
  eligibleTargets: BatchApprovalTarget[];
  skippedCount: number;
  canApprove: boolean;
  primaryActionLabel: string;
  smartHint: string;
}

/**
 * Mengevaluasi antrean persetujuan yang dicentang pengguna secara ketat sesuai giliran otoritas.
 * Baris yang bukan giliran jabatan aktif otomatis dilewati (anti bypass otoritas).
 */
export function evaluateBatchApprovalCandidates<T>(
  selectedItems: T[],
  resolveCandidate: (item: T) => BatchApprovalTarget | null
): BatchApprovalEval {
  const valid = (selectedItems || []).filter(Boolean);
  const eligibleTargets: BatchApprovalTarget[] = [];

  for (const item of valid) {
    const target = resolveCandidate(item);
    if (target) {
      eligibleTargets.push(target);
    }
  }

  const skippedCount = valid.length - eligibleTargets.length;
  const canApprove = eligibleTargets.length > 0;

  const uniqueLabels = Array.from(new Set(eligibleTargets.map((t) => t.actionLabel)));
  const verb = uniqueLabels.length === 1 ? uniqueLabels[0] : 'Sahkan';
  const primaryActionLabel = canApprove
    ? `${verb} (${eligibleTargets.length} Terpilih)`
    : 'Tidak Ada Giliran Anda';

  const smartHint = !canApprove
    ? 'Baris terpilih sudah sah atau sedang menunggu giliran jabatan lain.'
    : skippedCount > 0
    ? `${eligibleTargets.length} siap disahkan pada giliran Anda (${skippedCount} baris lain otomatis dilewati).`
    : `${eligibleTargets.length} baris siap disahkan sekaligus sesuai wewenang Anda.`;

  return {
    selectedCount: valid.length,
    eligibleTargets,
    skippedCount,
    canApprove,
    primaryActionLabel,
    smartHint,
  };
}

// ============================================================================
// 5. PRIORITAS 3A: EDIT MASSAL MASTER BOQ (100% MULTI-TENANT DINAMIS)
// ============================================================================

/**
 * Menghasilkan label keterangan Jatah Klien yang 100% dinamis sesuai proyek & tenant aktif
 * (tidak pernah hardcode nama klien tertentu).
 */
export function buildClientSupplyRemark(clientName?: string): string {
  const clean = (clientName || '').trim();
  return clean && clean.toLowerCase() !== 'klien'
    ? `Jatah Klien (${clean})`
    : 'Jatah Klien';
}

export interface BatchBoqEditEval {
  selectedCount: number;
  clientSupplyCount: number;
  contractorSupplyCount: number;
  stockItemCount: number;
  serviceItemCount: number;
  deletableDraftItems: ItemBarang[];
  protectedHistoryItems: ItemBarang[];
  canDeleteAny: boolean;
  smartHint: string;
}

/**
 * Mengevaluasi item BOQ yang dicentang di InventoryView:
 * - Memisahkan sumber pengadaan (Jatah Klien proyek aktif vs Kontraktor)
 * - Melindungi item yang sudah memiliki riwayat mutasi atau PO agar tidak bisa dihapus massal
 */
export function evaluateBatchBoqEdit(
  selectedItems: ItemBarang[],
  stockMutations: MutasiBarang[],
  purchaseOrders: PurchaseOrder[],
  clientName?: string
): BatchBoqEditEval {
  const valid = (selectedItems || []).filter(Boolean);
  const usedItemIds = new Set<string>();

  for (const m of stockMutations || []) {
    if (!m.is_batal && m.barang_id) usedItemIds.add(m.barang_id);
  }
  for (const po of purchaseOrders || []) {
    if (po.is_batal || po.status_dokumen === 'BATAL') continue;
    for (const pi of po.items || []) {
      if (pi.boq_item_id) usedItemIds.add(pi.boq_item_id);
    }
  }

  let clientSupplyCount = 0;
  let stockItemCount = 0;
  const deletableDraftItems: ItemBarang[] = [];
  const protectedHistoryItems: ItemBarang[] = [];

  for (const item of valid) {
    if (isClientProvidedRemark(item.keterangan, clientName)) {
      clientSupplyCount++;
    }
    if (item.is_stock_item) {
      stockItemCount++;
    }
    const hasLedgerHistory =
      usedItemIds.has(item.id) ||
      Boolean(item.has_stock_history) ||
      (Number(item.qty_masuk_total) || 0) > 0 ||
      (Number(item.qty_keluar_total) || 0) > 0;

    if (hasLedgerHistory) {
      protectedHistoryItems.push(item);
    } else {
      deletableDraftItems.push(item);
    }
  }

  const contractorSupplyCount = valid.length - clientSupplyCount;
  const serviceItemCount = valid.length - stockItemCount;
  const canDeleteAny = deletableDraftItems.length > 0;

  const clientLabel = (clientName || 'Klien').trim();
  const smartHint =
    valid.length === 0
      ? 'Centang item BOQ untuk mengedit sumber pengadaan atau tipe stok secara massal.'
      : `${contractorSupplyCount} Kontraktor · ${clientSupplyCount} Jatah ${clientLabel}${
          protectedHistoryItems.length > 0
            ? ` · ${protectedHistoryItems.length} item sudah bertransaksi (dilindungi dari hapus)`
            : ''
        }`;

  return {
    selectedCount: valid.length,
    clientSupplyCount,
    contractorSupplyCount,
    stockItemCount,
    serviceItemCount,
    deletableDraftItems,
    protectedHistoryItems,
    canDeleteAny,
    smartHint,
  };
}

// ============================================================================
// 6. PRIORITAS 3B: BUNDEL PDF NOTA TERPILIH (PATUH POV KLIEN VS KONTRAKTOR)
// ============================================================================

export interface BatchReceiptBundleEval {
  selectedCount: number;
  eligibleItems: ProjectReceiptAlbumItem[];
  skippedVoidCount: number;
  totalAttachmentCount: number;
  totalValueRp: number;
  canExportPdf: boolean;
}

/**
 * Mengevaluasi nota yang dicentang di Album Nota Proyek untuk diekspor menjadi 1 bundel PDF.
 * Otomatis menyaring nota BATAL/DIGANTI (hanya nota aktif sah) dan menghormati POV Klien.
 */
export function evaluateBatchReceiptBundle(
  selectedItems: ProjectReceiptAlbumItem[],
  hideCashDetails = false
): BatchReceiptBundleEval {
  const valid = (selectedItems || []).filter(Boolean);
  const eligibleItems = valid.filter((it) => {
    if (
      it.is_batal ||
      it.is_ganti ||
      it.status_verifikasi === 'BATAL' ||
      it.status_verifikasi === 'DIGANTI'
    ) {
      return false;
    }
    if (hideCashDetails && it.receiptScope === 'KAS_OPERASIONAL') return false;
    return true;
  });
  const skippedVoidCount = valid.length - eligibleItems.length;
  const totalAttachmentCount = eligibleItems.reduce(
    (sum, it) => sum + (it.attachmentUrls?.length || 0),
    0
  );
  const totalValueRp = hideCashDetails
    ? 0
    : Math.round(
        eligibleItems.reduce(
          (sum, it) => sum + Math.max(0, Number(it.totalPhysicalAmount) || 0),
          0
        )
      );

  return {
    selectedCount: valid.length,
    eligibleItems,
    skippedVoidCount,
    totalAttachmentCount,
    totalValueRp,
    canExportPdf: eligibleItems.length > 0,
  };
}

