import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  FileText,
  Link2,
  Paperclip,
  PenLine,
  Receipt,
  Repeat,
  Sparkles,
  Trash2,
  WalletCards,
  X,
} from 'lucide-react';
import { CurrencyInput } from './CurrencyInput';
import { SignedStorageImage } from './SignedStorageImage';
import { useApp } from '../context/AppContext';
import {
  BebanBiaya,
  ItemBarang,
  JenisMutasiKas,
  KategoriMutasiKas,
  MetodePembayaran,
  MutasiKas,
  SupplierStore,
} from '../types';
import {
  BEBAN_BIAYA_LABELS,
  buildCashMutationPayloadFromWizard,
  CASH_IN_CATEGORIES,
  CASH_OUT_CATEGORIES,
  CashWizardAnswers,
  createInitialCashWizardAnswers,
  deriveBebanBiayaFromCategory,
  detectCashCategoryFromStockReceipt,
  OpenKasbonItem,
  PAYMENT_METHOD_LABELS,
  UnreconciledStockReceiptItem,
  validateCashWizardStep,
} from '../lib/cashflowEngine';
import { buildOccurredAtIso, formatIndonesianDate } from '../lib/stockMutationEngine';
import { formatRoleLabel, formatRupiah } from '../lib/formatters';
import {
  buildProjectReceiptAlbum,
  computeFileSha256,
  fetchSupplierStores,
  findDuplicateReceiptMatch,
  saveSupplierStore,
  uploadReceiptFile,
} from '../lib/receiptStorage';
import {
  areEntitiesEquivalent,
  deduplicateEntities,
  resolveCanonicalEntity,
} from '../lib/entityDeduplication';
import { EntityDuplicateGuardHint } from './EntityDuplicateGuardHint';

interface CashMutationWizardModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultType: JenisMutasiKas;
  preselectedCategory?: KategoriMutasiKas;
  preselectedReceipt?: UnreconciledStockReceiptItem | null;
  preselectedAmount?: number;
  preselectedPurpose?: string;
  unreconciledReceipts: UnreconciledStockReceiptItem[];
  openKasbonList: OpenKasbonItem[];
  remainingClientAdvanceRp: number;
  onSubmitCash: (
    payload: Omit<MutasiKas, 'id' | 'saldo_setelah'>
  ) => Promise<{ success: boolean; message: string }>;
  onSuccessNotice: (msg: string) => void;
}

type QaCardStep = 1 | 2 | 3 | 4 | 5 | 'DONE';

const CARD_META: Array<{ step: 1 | 2 | 3 | 4 | 5; shortTitle: string; questionIn: string; questionOut: string }> = [
  {
    step: 1,
    shortTitle: '1. Arus & Pos',
    questionIn: 'Dari sumber apa dana kas masuk ini?',
    questionOut: 'Untuk pos biaya apa pengeluaran kas ini?',
  },
  {
    step: 2,
    shortTitle: '2. Nominal & Metode',
    questionIn: 'Berapa nominal masuk & metode terimanya?',
    questionOut: 'Berapa nominal keluar & metode bayarnya?',
  },
  {
    step: 3,
    shortTitle: '3. Keperluan',
    questionIn: 'Apa keterangan penerimaan dana ini?',
    questionOut: 'Untuk keperluan apa dana ini dibayarkan?',
  },
  {
    step: 4,
    shortTitle: '4. PIC & Bukti',
    questionIn: 'Siapa penerima & bagaimana bukti terimanya?',
    questionOut: 'Siapa PIC, toko/pihak, & bukti kuitansinya?',
  },
  {
    step: 5,
    shortTitle: '5. Konfirmasi',
    questionIn: 'Yakin catat dana masuk ini sekarang?',
    questionOut: 'Yakin catat pengeluaran kas ini sekarang?',
  },
];

function getSmartPurposeSuggestions(
  jenis: JenisMutasiKas,
  cat: KategoriMutasiKas,
  clientName: string
): string[] {
  if (jenis === 'MASUK') {
    switch (cat) {
      case 'Dana Termin Proyek':
        return [
          `Pencairan Uang Muka (DP) dari ${clientName}`,
          `Pembayaran Termin Progres dari ${clientName}`,
          `Pelunasan Retensi Proyek ${clientName}`,
        ];
      case 'Modal Kerja Kontraktor':
        return [
          'Setoran Modal Kerja Operasional Lapangan',
          'Tambahan Kas Kecil Proyek dari Kantor Pusat',
        ];
      case 'Pengembalian Panjar':
        return ['Setoran Sisa Uang Panjar Mandor / Staf'];
      case 'Penggantian Talangan Klien':
        return [`Penggantian Biaya Talangan dari ${clientName}`];
      default:
        return ['Penerimaan Kas Proyek Lainnya'];
    }
  }
  switch (cat) {
    case 'Material':
      return [
        'Belanja Material Bangunan Lapangan',
        'Pelunasan Nota Material Toko Bangunan',
        'Pembelian Material Pendukung Mendesak',
      ];
    case 'Upah & Konsumsi':
      return [
        'Pembayaran Upah Tukang & Pekerja Mingguan',
        'Konsumsi & Air Minum Pekerja Lapangan',
        'Lembur Pekerja Proyek',
      ];
    case 'Sewa Alat & Angkut':
      return [
        'Ongkos Angkut / Ekspedisi Material ke Lokasi',
        'Sewa Peralatan Kerja Lapangan',
      ];
    case 'Operasional':
      return [
        'BBM Kendaraan & Operasional Lapangan',
        'Kebutuhan Administrasi & Listrik Proyek',
        'Perlengkapan K3 / APD Lapangan',
      ];
    case 'Panjar / Kasbon':
      return [
        'Uang Panjar Kerja Mandor Lapangan',
        'Kasbon Belanja Operasional Staf',
      ];
    case 'Talangan Klien':
      return [`Pembelian Titipan / Talangan atas Permintaan ${clientName}`];
    case 'Bonus Klien':
      return [`Pekerjaan / Servis Tambahan Apresiasi untuk ${clientName}`];
    default:
      return ['Pengeluaran Operasional Proyek'];
  }
}

export const CashMutationWizardModal: React.FC<CashMutationWizardModalProps> = ({
  isOpen,
  onClose,
  defaultType,
  preselectedCategory,
  preselectedReceipt = null,
  preselectedAmount,
  preselectedPurpose,
  unreconciledReceipts,
  openKasbonList,
  remainingClientAdvanceRp,
  onSubmitCash,
  onSuccessNotice,
}) => {
  const {
    user,
    activeRole,
    currentCashBalance,
    cashMutations,
    stockMutations,
    projectReceipts,
    items,
    tenantBranding,
    activeProjectId,
  } = useApp();

  const [answers, setAnswers] = useState<CashWizardAnswers>(() =>
    createInitialCashWizardAnswers({
      jenis: preselectedReceipt ? 'KELUAR' : defaultType,
      defaultPic: user.name || '',
      preselectedCategory,
      preselectedReceipt,
      preselectedAmount,
      preselectedPurpose,
      boqItems: items,
    })
  );
  const [cardStep, setCardStep] = useState<QaCardStep>(preselectedReceipt ? 5 : 1);
  const [stepError, setStepError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [sessionSavedCount, setSessionSavedCount] = useState(0);
  const [lastSavedSummary, setLastSavedSummary] = useState('');
  const [stores, setStores] = useState<SupplierStore[]>([]);
  const [showExtraNote, setShowExtraNote] = useState(false);
  const [proofMode, setProofMode] = useState<'UPLOAD' | 'ALBUM'>('UPLOAD');
  const [albumSearch, setAlbumSearch] = useState('');
  const [uploadedFileHashes, setUploadedFileHashes] = useState<string[]>([]);
  const [dismissedDuplicateId, setDismissedDuplicateId] = useState<string | null>(null);

  const activeAlbumReceipts = useMemo(() => {
    return buildProjectReceiptAlbum(
      stockMutations,
      projectReceipts,
      cashMutations,
      tenantBranding.clientName
    ).filter(
      (it) =>
        !it.is_batal &&
        !it.is_ganti &&
        it.status_verifikasi !== 'BATAL' &&
        it.status_verifikasi !== 'DIGANTI'
    );
  }, [stockMutations, projectReceipts, cashMutations, tenantBranding.clientName]);

  const filteredAlbumForCash = useMemo(() => {
    const q = albumSearch.trim().toLowerCase();
    if (!q) return activeAlbumReceipts.slice(0, 12);
    return activeAlbumReceipts
      .filter(
        (it) =>
          it.receiptNo.toLowerCase().includes(q) ||
          it.storeName.toLowerCase().includes(q) ||
          it.sampleItemNames.some((n) => n.toLowerCase().includes(q))
      )
      .slice(0, 12);
  }, [activeAlbumReceipts, albumSearch]);

  const duplicateReceiptMatch = useMemo(() => {
    if (answers.receipt_id) return null;
    const match = findDuplicateReceiptMatch(activeAlbumReceipts, {
      fileHashes: uploadedFileHashes,
      referenceNo: answers.nomor_kuitansi,
      storeName: answers.nama_toko,
      attachmentUrls: answers.lampiran_nota_urls,
    });
    if (!match || match.item.id === dismissedDuplicateId) return null;
    return match;
  }, [
    answers.receipt_id,
    answers.nomor_kuitansi,
    answers.nama_toko,
    answers.lampiran_nota_urls,
    uploadedFileHashes,
    activeAlbumReceipts,
    dismissedDuplicateId,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    const init = createInitialCashWizardAnswers({
      jenis: preselectedReceipt ? 'KELUAR' : defaultType,
      defaultPic: user.name || '',
      preselectedCategory,
      preselectedReceipt,
      preselectedAmount,
      preselectedPurpose,
      boqItems: items,
    });
    setAnswers(init);
    setCardStep(preselectedReceipt ? 5 : 1);
    setStepError(null);
    setSubmitting(false);
    setUploadingFiles(false);
    setSessionSavedCount(0);
    setLastSavedSummary('');
    setShowExtraNote(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, defaultType, preselectedCategory, preselectedReceipt, preselectedAmount, preselectedPurpose, user.name]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    fetchSupplierStores(activeProjectId || tenantBranding.projectId).then((list) => {
      if (active) setStores(list);
    });
    return () => {
      active = false;
    };
  }, [isOpen, activeProjectId, tenantBranding.projectId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, submitting, onClose]);

  const picSuggestions = useMemo(() => {
    return deduplicateEntities(
      [
        user.name,
        ...(cashMutations || []).map((c) => c.pic),
        ...(stockMutations || []).map((m) => m.pic_penerima_penyerah),
      ],
      'person',
      { limit: 8 }
    );
  }, [user.name, cashMutations, stockMutations]);

  const storeSuggestions = useMemo(() => {
    return deduplicateEntities(
      [
        ...stores.map((s) => s.nama_toko),
        ...(cashMutations || []).map((c) => c.nama_toko),
        ...(stockMutations || []).map((m) => m.nama_toko),
      ],
      'store',
      {
        limit: 8,
        preferredCanonicals: [
          `Pengadaan Kontraktor (${tenantBranding.contractorName})`,
          tenantBranding.clientName,
        ],
      }
    );
  }, [stores, cashMutations, stockMutations, tenantBranding.contractorName, tenantBranding.clientName]);

  const boqServiceItems = useMemo<ItemBarang[]>(() => {
    return (items || []).filter((it) => !it.is_stock_item).slice(0, 6);
  }, [items]);

  if (!isOpen) return null;

  const isIn = answers.jenis === 'MASUK';
  const projectedBalance = isIn
    ? currentCashBalance + (Number(answers.jumlah_rp) || 0)
    : currentCashBalance - (Number(answers.jumlah_rp) || 0);
  const isInsufficientCash = !isIn && (Number(answers.jumlah_rp) || 0) > currentCashBalance;
  const categories = isIn ? CASH_IN_CATEGORIES : CASH_OUT_CATEGORIES;
  const purposeSuggestions = getSmartPurposeSuggestions(
    answers.jenis,
    answers.kategori_keperluan,
    tenantBranding.clientName || 'Klien'
  );

  const handleSwitchJenis = (nextJenis: JenisMutasiKas) => {
    const nextCat: KategoriMutasiKas = nextJenis === 'MASUK' ? 'Dana Termin Proyek' : 'Material';
    setAnswers((prev) => ({
      ...prev,
      jenis: nextJenis,
      kategori_keperluan: nextCat,
      beban_biaya: deriveBebanBiayaFromCategory(nextJenis, nextCat),
      linked_stock_receipt: null,
      receipt_id: undefined,
      kasbon_induk_id: undefined,
      boq_item_id: undefined,
      source_module: 'KAS_LANGSUNG',
      source_entity_id: undefined,
      source_entity_no: undefined,
      payment_method: nextJenis === 'MASUK' ? 'TRANSFER' : 'TUNAI',
    }));
    setStepError(null);
  };

  const handleSelectCategory = (cat: KategoriMutasiKas) => {
    setAnswers((prev) => ({
      ...prev,
      kategori_keperluan: cat,
      beban_biaya: deriveBebanBiayaFromCategory(prev.jenis, cat),
      kasbon_induk_id: cat === 'Pengembalian Panjar' ? prev.kasbon_induk_id : undefined,
      linked_stock_receipt: cat === 'Material' || cat === 'Talangan Klien' ? prev.linked_stock_receipt : null,
      receipt_id: cat === 'Material' || cat === 'Talangan Klien' ? prev.receipt_id : undefined,
      boq_item_id:
        cat === 'Material' || cat === 'Upah & Konsumsi' || cat === 'Sewa Alat & Angkut'
          ? prev.boq_item_id
          : undefined,
    }));
    setStepError(null);
  };

  const handleLinkStockReceipt = (rc: UnreconciledStockReceiptItem) => {
    const isAlreadySelected = answers.linked_stock_receipt?.key === rc.key;
    if (isAlreadySelected) {
      setAnswers((prev) => ({
        ...prev,
        linked_stock_receipt: null,
        receipt_id: undefined,
        source_module: 'KAS_LANGSUNG',
        source_entity_id: undefined,
        source_entity_no: undefined,
      }));
      return;
    }
    const cat: KategoriMutasiKas = detectCashCategoryFromStockReceipt(rc, items);
    const primaryMutationId =
      rc.receiptId ||
      (rc.mutationIds && rc.mutationIds[0]) ||
      (rc.key.startsWith('tx:') ? rc.key.replace(/^tx:/, '') : undefined);

    setAnswers((prev) => ({
      ...prev,
      jenis: 'KELUAR',
      kategori_keperluan: cat,
      beban_biaya: rc.isTalangan ? 'KLIEN' : 'PROYEK_BOQ',
      untuk_apa: `Pelunasan Nota ${rc.receiptNo} (${rc.storeName}) — ${rc.itemSummary}`,
      jumlah_rp: rc.totalAmountRp,
      nama_toko: rc.storeName,
      toko_kontak: rc.storeContact || '',
      nomor_kuitansi: rc.receiptNo,
      receipt_id: rc.receiptId,
      linked_stock_receipt: rc,
      source_module: 'MUTASI_BARANG',
      source_entity_id: primaryMutationId,
      source_entity_no: rc.receiptNo,
      status_bukti: rc.attachmentUrls.length > 0 ? 'REKONSILIASI_NOTA' : 'BUKTI_MENYUSUL',
      lampiran_nota_urls: [...rc.attachmentUrls],
      catatan: `Rekonsiliasi pembayaran nota belanja gudang (${rc.itemCount} item).`,
    }));
    setStepError(null);
    setCardStep(5); // Langsung lompat ke Kartu Konfirmasi (Ekspres 2-Klik!)
  };

  const handleSwitchToCashInFirst = () => {
    const shortfall = Math.max(0, (Number(answers.jumlah_rp) || 0) - currentCashBalance);
    setAnswers(
      createInitialCashWizardAnswers({
        jenis: 'MASUK',
        defaultPic: user.name || '',
        preselectedCategory: 'Modal Kerja Kontraktor',
        preselectedAmount: shortfall > 0 ? shortfall : 0,
        preselectedPurpose:
          shortfall > 0
            ? `Pengisian kas operasional (menutup kebutuhan ${formatRupiah(answers.jumlah_rp)})`
            : 'Pengisian kas operasional proyek',
      })
    );
    setCardStep(2);
    setStepError(null);
  };

  const handleUploadProofFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    if (files.length === 0) return;

    const remainingSlots = Math.max(0, 5 - answers.lampiran_nota_urls.length);
    const toUpload = files.slice(0, remainingSlots);
    if (toUpload.length === 0) return;

    setUploadingFiles(true);
    setStepError(null);
    try {
      const uploaded: string[] = [];
      const newHashes: string[] = [];
      for (const file of toUpload) {
        const hash = await computeFileSha256(file);
        if (hash) newHashes.push(hash);
        const url = await uploadReceiptFile(
          file,
          activeProjectId || tenantBranding.projectId || '',
          answers.nomor_kuitansi || 'kuitansi_kas'
        );
        uploaded.push(url);
      }
      if (newHashes.length > 0) {
        setUploadedFileHashes((prev) => Array.from(new Set([...prev, ...newHashes])));
      }
      setAnswers((prev) => ({
        ...prev,
        lampiran_nota_urls: [...prev.lampiran_nota_urls, ...uploaded].slice(0, 5),
        status_bukti: prev.linked_stock_receipt ? 'REKONSILIASI_NOTA' : 'TERLAMPIR',
      }));
    } catch (err: any) {
      setStepError(err?.message || 'Gagal mengunggah foto kuitansi.');
    } finally {
      setUploadingFiles(false);
      e.target.value = '';
    }
  };

  const handleNextCard = () => {
    if (cardStep === 'DONE') return;
    if (cardStep === 2) {
      if (!answers.jumlah_rp || answers.jumlah_rp <= 0) {
        setStepError('Masukkan nominal Rupiah lebih dari Rp 0.');
        return;
      }
      if (isInsufficientCash) {
        setStepError(
          `Saldo kas saat ini (${formatRupiah(currentCashBalance)}) belum mencukupi pengeluaran ini.`
        );
        return;
      }
    }
    if (cardStep === 3 && !answers.untuk_apa.trim()) {
      setStepError('Pilih salah satu saran keperluan di bawah atau ketik singkat.');
      return;
    }
    if (cardStep === 4 && !answers.pic.trim()) {
      setStepError('Pilih atau isi nama Penanggung Jawab (PIC).');
      return;
    }
    setStepError(null);
    if (cardStep < 5) {
      setCardStep((cardStep + 1) as QaCardStep);
    }
  };

  const handleConfirmSave = async () => {
    if (submitting || uploadingFiles) return;
    const err = validateCashWizardStep('REVIEW', answers, currentCashBalance);
    if (err) {
      setStepError(err);
      return;
    }

    setSubmitting(true);
    setStepError(null);
    try {
      const canonicalPic =
        resolveCanonicalEntity(answers.pic, picSuggestions, 'person').value || answers.pic.trim();
      const canonicalStore = answers.nama_toko.trim()
        ? resolveCanonicalEntity(answers.nama_toko, storeSuggestions, 'store').value
        : '';
      const normalizedAnswers = {
        ...answers,
        pic: canonicalPic,
        nama_toko: canonicalStore,
        lampiran_file_hashes: uploadedFileHashes.length > 0 ? [...uploadedFileHashes] : undefined,
      };
      const occurredAtIso = buildOccurredAtIso(normalizedAnswers.tanggal);
      const payload = buildCashMutationPayloadFromWizard(normalizedAnswers, occurredAtIso);

      if (canonicalStore) {
        void saveSupplierStore({
          nama_toko: canonicalStore,
          telepon: normalizedAnswers.toko_kontak.trim() || undefined,
          project_id: activeProjectId || tenantBranding.projectId,
        });
      }

      const res = await onSubmitCash(payload);
      if (!res.success) {
        setStepError(res.message);
        return;
      }

      setSessionSavedCount((c) => c + 1);
      setLastSavedSummary(
        `${payload.jenis === 'MASUK' ? 'Kas Masuk' : 'Kas Keluar'} ${formatRupiah(payload.jumlah_rp)} — ${payload.untuk_apa}`
      );
      onSuccessNotice(res.message);
      setCardStep('DONE');
    } catch (e: any) {
      setStepError(e?.message || 'Gagal menyimpan transaksi kas.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecordAnother = () => {
    setAnswers(
      createInitialCashWizardAnswers({
        jenis: answers.jenis,
        defaultPic: answers.pic || user.name || '',
      })
    );
    setCardStep(1);
    setStepError(null);
    setShowExtraNote(false);
  };

  const currentCardMeta =
    cardStep === 'DONE' ? null : CARD_META.find((m) => m.step === cardStep) || CARD_META[0];

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-5 bg-slate-950/75 overflow-y-auto"
    >
      <div className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 my-auto">
        {/* Header Lega Setara Laporan Harian */}
        <div className="border-b border-slate-200 bg-slate-50/95 px-6 py-4 sm:px-7 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                {cardStep !== 'DONE' && (
                  <span
                    className={`rounded-xl px-3 py-1 text-xs sm:text-sm font-extrabold text-white ${
                      isIn ? 'bg-emerald-600' : 'bg-rose-600'
                    }`}
                  >
                    Kartu {cardStep} / 5
                  </span>
                )}
                <span className="rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                  {formatRoleLabel(activeRole)}
                </span>
                <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
                  {cardStep === 'DONE'
                    ? 'Transaksi Kas Tercatat!'
                    : isIn
                    ? currentCardMeta?.questionIn
                    : currentCardMeta?.questionOut}
                </h2>
                {cardStep !== 'DONE' && (
                  <input
                    type="date"
                    value={answers.tanggal}
                    onChange={(e) => setAnswers((p) => ({ ...p, tanggal: e.target.value }))}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-1 text-xs sm:text-sm font-bold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                )}
              </div>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                Saldo kas saat ini:{' '}
                <strong className="font-mono text-slate-800 dark:text-slate-200">
                  {formatRupiah(currentCashBalance)}
                </strong>
              </p>
            </div>

            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              aria-label="Tutup"
              className="rounded-xl p-2 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Indikator 5 Kartu Q/A yang Bisa Diklik */}
          {cardStep !== 'DONE' && (
            <div className="mt-3.5 grid grid-cols-2 sm:grid-cols-5 gap-1.5">
              {CARD_META.map((m) => {
                const active = cardStep === m.step;
                const done = typeof cardStep === 'number' && m.step < cardStep;
                return (
                  <button
                    key={m.step}
                    type="button"
                    onClick={() => {
                      if (done || answers.linked_stock_receipt || m.step === 1) {
                        setStepError(null);
                        setCardStep(m.step);
                      }
                    }}
                    className={`rounded-xl px-3 py-2 text-left text-xs font-bold transition-all cursor-pointer ${
                      active
                        ? isIn
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'bg-rose-600 text-white shadow-xs'
                        : done
                        ? 'bg-blue-50 text-blue-800 dark:bg-blue-950/50 dark:text-blue-200'
                        : 'bg-slate-200/70 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    <span className="block truncate">{m.shortTitle}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Konten Fokus: 1 Kartu = 1 Pertanyaan */}
        <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-7 space-y-5">
          {stepError && (
            <div className="rounded-2xl border-2 border-rose-300 bg-rose-50/80 p-4 dark:border-rose-800 dark:bg-rose-950/40 text-sm sm:text-base text-rose-900 dark:text-rose-200 flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
              <div className="flex-1 space-y-2">
                <p className="font-bold">{stepError}</p>
                {isInsufficientCash && (
                  <button
                    type="button"
                    onClick={handleSwitchToCashInFirst}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-extrabold text-white hover:bg-emerald-700 cursor-pointer"
                  >
                    <ArrowDownLeft className="h-4 w-4" />
                    <span>+ Catat Dana Masuk Dulu</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* ================================================================
              KARTU 1: ARUS DANA & POS KATEGORI + SMART-SUGGESTION 1-KLIK
          ================================================================ */}
          {cardStep === 1 && (
            <div className="space-y-5">
              {/* Toggle Besar Arus Dana */}
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => handleSwitchJenis('MASUK')}
                  className={`min-h-[58px] rounded-2xl border-2 px-4 py-3 text-base font-extrabold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                    isIn
                      ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                  }`}
                >
                  <ArrowDownLeft className="h-5 w-5" />
                  <span>Dana Kas Masuk</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchJenis('KELUAR')}
                  className={`min-h-[58px] rounded-2xl border-2 px-4 py-3 text-base font-extrabold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                    !isIn
                      ? 'border-rose-600 bg-rose-600 text-white shadow-sm'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                  }`}
                >
                  <ArrowUpRight className="h-5 w-5" />
                  <span>Pengeluaran Kas</span>
                </button>
              </div>

              {/* Kartu Pilihan Pos Kategori */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {categories.map((cat) => {
                  const active = answers.kategori_keperluan === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => handleSelectCategory(cat)}
                      className={`min-h-[54px] rounded-2xl border-2 px-4 py-3.5 text-left text-sm sm:text-base font-bold flex items-center justify-between gap-2 transition-all cursor-pointer ${
                        active
                          ? isIn
                            ? 'border-emerald-500 bg-emerald-50 text-emerald-950 dark:bg-emerald-950/50 dark:text-emerald-100'
                            : 'border-rose-500 bg-rose-50 text-rose-950 dark:bg-rose-950/50 dark:text-rose-100'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200'
                      }`}
                    >
                      <span>{cat}</span>
                      {active && (
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-white ${
                            isIn ? 'bg-emerald-600' : 'bg-rose-600'
                          }`}
                        >
                          <Check className="h-3.5 w-3.5" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Smart-Suggestion 1-Klik Nota Gudang Belum Dibayar */}
              {!isIn && answers.kategori_keperluan === 'Material' && unreconciledReceipts.length > 0 && (
                <div className="rounded-2xl border-2 border-blue-200 bg-blue-50/70 p-4 dark:border-blue-800 dark:bg-blue-950/30 space-y-2.5">
                  <div className="flex items-center gap-2 text-sm font-extrabold text-blue-900 dark:text-blue-200">
                    <Link2 className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                    <span>Saran Pintar — Bayar langsung Nota Gudang belum lunas (1 klik beres):</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {unreconciledReceipts.slice(0, 4).map((rc) => {
                      const active = answers.linked_stock_receipt?.key === rc.key;
                      return (
                        <button
                          key={rc.key}
                          type="button"
                          onClick={() => handleLinkStockReceipt(rc)}
                          className={`rounded-xl border-2 px-3.5 py-3 text-left text-sm font-bold flex items-center justify-between gap-2 cursor-pointer transition-all ${
                            active
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-blue-200 bg-white text-slate-800 hover:bg-blue-100 dark:border-blue-800 dark:bg-slate-900 dark:text-slate-100'
                          }`}
                        >
                          <span className="truncate flex items-center gap-1.5">
                            <Receipt className="h-4 w-4 shrink-0" />
                            <span className="truncate">{rc.storeName}</span>
                          </span>
                          <span className="font-mono font-extrabold shrink-0">
                            {formatRupiah(rc.totalAmountRp)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Smart-Suggestion Pengembalian Panjar Terbuka */}
              {isIn &&
                answers.kategori_keperluan === 'Pengembalian Panjar' &&
                openKasbonList.some((k) => k.statusKasbon !== 'LUNAS') && (
                  <div className="rounded-2xl border-2 border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-800 dark:bg-emerald-950/30 space-y-2">
                    <div className="text-sm font-extrabold text-emerald-900 dark:text-emerald-200">
                      Pilih panjar terbuka yang dikembalikan:
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {openKasbonList
                        .filter((k) => k.statusKasbon !== 'LUNAS')
                        .slice(0, 5)
                        .map((k) => {
                          const active = answers.kasbon_induk_id === k.kasbonTx.id;
                          return (
                            <button
                              key={k.kasbonTx.id}
                              type="button"
                              onClick={() =>
                                setAnswers((p) => ({
                                  ...p,
                                  kasbon_induk_id: active ? undefined : k.kasbonTx.id,
                                  pic: k.picName,
                                  jumlah_rp: k.sisaTerbukaRp,
                                  untuk_apa: `Pengembalian Sisa Panjar — ${k.kasbonTx.untuk_apa}`,
                                }))
                              }
                              className={`rounded-xl border-2 px-3.5 py-2 text-sm font-bold cursor-pointer ${
                                active
                                  ? 'border-emerald-600 bg-emerald-600 text-white'
                                  : 'border-emerald-300 bg-white text-emerald-900 dark:border-emerald-700 dark:bg-slate-900 dark:text-emerald-200'
                              }`}
                            >
                              {k.picName} · Sisa {formatRupiah(k.sisaTerbukaRp)}
                            </button>
                          );
                        })}
                    </div>
                  </div>
                )}

              {/* Smart-Suggestion Piutang Talangan Klien */}
              {isIn &&
                answers.kategori_keperluan === 'Penggantian Talangan Klien' &&
                remainingClientAdvanceRp > 0 && (
                  <div className="rounded-2xl border-2 border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-800 dark:bg-emerald-950/30 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-sm font-bold text-emerald-950 dark:text-emerald-200">
                      Sisa piutang talangan {tenantBranding.clientName}:{' '}
                      <strong className="font-mono">{formatRupiah(remainingClientAdvanceRp)}</strong>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAnswers((p) => ({
                          ...p,
                          jumlah_rp: remainingClientAdvanceRp,
                          untuk_apa: `Penggantian Biaya Talangan dari ${tenantBranding.clientName}`,
                          nama_toko: tenantBranding.clientName,
                        }));
                        setCardStep(2);
                      }}
                      className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-extrabold text-white hover:bg-emerald-700 cursor-pointer"
                    >
                      Isi Penuh Otomatis
                    </button>
                  </div>
                )}

              {/* Toggle Ringkas Alokasi Beban (khusus KELUAR) */}
              {!isIn && (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-sm font-bold text-slate-700 dark:text-slate-200">
                    Beban biaya:{' '}
                    <span className="text-blue-600 dark:text-blue-400">
                      {BEBAN_BIAYA_LABELS[answers.beban_biaya]}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        {
                          id: deriveBebanBiayaFromCategory('KELUAR', answers.kategori_keperluan),
                          label: 'Bawaan Kontrak',
                        },
                        { id: 'KLIEN' as BebanBiaya, label: 'Tagih Klien' },
                        { id: 'BONUS_KLIEN' as BebanBiaya, label: 'Bonus Klien' },
                      ] as const
                    ).map((opt) => {
                      const active = answers.beban_biaya === opt.id;
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => setAnswers((p) => ({ ...p, beban_biaya: opt.id }))}
                          className={`rounded-xl border px-3.5 py-2 text-xs sm:text-sm font-bold cursor-pointer ${
                            active
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================================================================
              KARTU 2: NOMINAL RUPIAH BESAR & METODE PEMBAYARAN
          ================================================================ */}
          {cardStep === 2 && (
            <div className="space-y-5">
              <CurrencyInput
                value={answers.jumlah_rp}
                onChange={(val) => {
                  setAnswers((p) => ({ ...p, jumlah_rp: val || 0 }));
                  setStepError(null);
                }}
                placeholder="Ketik nominal Rupiah..."
                required
                inputClassName="px-5 py-4 text-2xl sm:text-3xl font-extrabold"
              />

              {/* Proyeksi Saldo Kas Langsung */}
              <div
                className={`rounded-2xl border-2 p-4 flex flex-wrap items-center justify-between gap-3 ${
                  isInsufficientCash
                    ? 'border-rose-300 bg-rose-50 dark:border-rose-800 dark:bg-rose-950/40'
                    : 'border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60'
                }`}
              >
                <span className="text-sm sm:text-base font-bold text-slate-700 dark:text-slate-200">
                  Saldo kas setelah transaksi:
                </span>
                <span
                  className={`text-lg sm:text-xl font-mono font-extrabold ${
                    projectedBalance < 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {formatRupiah(projectedBalance)}
                </span>
              </div>

              <div className="space-y-2.5">
                <div className="text-sm sm:text-base font-bold text-slate-700 dark:text-slate-200">
                  Pilih metode {isIn ? 'penerimaan' : 'pembayaran'}:
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {(['TUNAI', 'TRANSFER', 'GIRO_CEK', 'DOMPET_DIGITAL'] as MetodePembayaran[]).map((pm) => {
                    const active = answers.payment_method === pm;
                    return (
                      <button
                        key={pm}
                        type="button"
                        onClick={() => setAnswers((p) => ({ ...p, payment_method: pm }))}
                        className={`min-h-[54px] rounded-2xl border-2 px-4 py-3 text-sm sm:text-base font-bold flex items-center justify-center gap-2 cursor-pointer transition-all ${
                          active
                            ? 'border-blue-600 bg-blue-50 text-blue-950 dark:bg-blue-950/50 dark:text-blue-100'
                            : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <CreditCard className="h-4 w-4 shrink-0" />
                        <span>{PAYMENT_METHOD_LABELS[pm]}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* ================================================================
              KARTU 3: KEPERLUAN / URAIAN (DENGAN SMART-SUGGESTION TOGGLE)
          ================================================================ */}
          {cardStep === 3 && (
            <div className="space-y-5">
              <div className="space-y-2.5">
                <div className="text-sm sm:text-base font-bold text-slate-600 dark:text-slate-300">
                  Sentuh saran cepat atau ketik langsung di bawah:
                </div>
                <div className="grid grid-cols-1 gap-2.5">
                  {purposeSuggestions.map((sug) => {
                    const active = answers.untuk_apa === sug;
                    return (
                      <button
                        key={sug}
                        type="button"
                        onClick={() => {
                          setAnswers((p) => ({ ...p, untuk_apa: active ? '' : sug }));
                          setStepError(null);
                        }}
                        className={`min-h-[52px] rounded-2xl border-2 px-4 py-3 text-left text-sm sm:text-base font-bold flex items-center justify-between gap-3 cursor-pointer ${
                          active
                            ? 'border-blue-600 bg-blue-50 text-blue-950 dark:bg-blue-950/50 dark:text-blue-100'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200'
                        }`}
                      >
                        <span>{sug}</span>
                        {active && <Check className="h-4 w-4 text-blue-600 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {!isIn && answers.kategori_keperluan === 'Upah & Konsumsi' && boqServiceItems.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs sm:text-sm font-bold text-indigo-800 dark:text-indigo-200">
                    Tautkan pos Jasa / Upah BOQ (opsional, bisa di-toggle):
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {boqServiceItems.map((it) => {
                      const active = answers.boq_item_id === it.id;
                      return (
                        <button
                          key={it.id}
                          type="button"
                          onClick={() =>
                            setAnswers((p) => ({
                              ...p,
                              boq_item_id: active ? undefined : it.id,
                              untuk_apa: active ? p.untuk_apa : `Pembayaran Upah: ${it.nama_barang}`,
                            }))
                          }
                          className={`rounded-xl border px-3 py-2 text-xs sm:text-sm font-bold cursor-pointer ${
                            active
                              ? 'border-indigo-600 bg-indigo-600 text-white'
                              : 'border-indigo-200 bg-indigo-50/50 text-indigo-900 dark:border-indigo-800 dark:bg-indigo-950/30 dark:text-indigo-200'
                          }`}
                        >
                          {it.kode_boq} · {it.nama_barang.slice(0, 34)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <textarea
                rows={2}
                value={answers.untuk_apa}
                onChange={(e) => {
                  setAnswers((p) => ({ ...p, untuk_apa: e.target.value }));
                  setStepError(null);
                }}
                placeholder="Ketik atau sesuaikan uraian keperluan di sini..."
                className="w-full rounded-2xl border-2 border-slate-300 bg-white p-4 text-base sm:text-lg font-semibold text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          )}

          {/* ================================================================
              KARTU 4: PIC, PIHAK / TOKO, & STATUS BUKTI KUITANSI
          ================================================================ */}
          {cardStep === 4 && (
            <div className="space-y-5">
              {/* Toggle Chip PIC */}
              <div className="space-y-2.5">
                <div className="text-sm sm:text-base font-bold text-slate-700 dark:text-slate-200">
                  Penanggung Jawab (PIC):
                </div>
                {picSuggestions.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {picSuggestions.map((name) => {
                      const active = areEntitiesEquivalent(answers.pic, name, 'person');
                      return (
                        <button
                          key={name}
                          type="button"
                          onClick={() => setAnswers((p) => ({ ...p, pic: active ? '' : name }))}
                          className={`rounded-xl border px-3.5 py-2 text-sm font-bold cursor-pointer ${
                            active
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {name}
                        </button>
                      );
                    })}
                  </div>
                )}
                <input
                  type="text"
                  value={answers.pic}
                  onChange={(e) => setAnswers((p) => ({ ...p, pic: e.target.value }))}
                  onBlur={() =>
                    setAnswers((p) => ({
                      ...p,
                      pic: p.pic.trim()
                        ? resolveCanonicalEntity(p.pic, picSuggestions, 'person').value
                        : p.pic,
                    }))
                  }
                  placeholder="Nama staf / mandor..."
                  className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <EntityDuplicateGuardHint
                  value={answers.pic}
                  existingPool={picSuggestions}
                  kind="person"
                  entityNoun="nama PIC"
                  onSelectCanonical={(canonical) => setAnswers((p) => ({ ...p, pic: canonical }))}
                />
              </div>

              {/* Toko / Pihak & Nomor Bukti */}
              <div className="space-y-2.5">
                <div className="text-sm sm:text-base font-bold text-slate-700 dark:text-slate-200">
                  Toko / Pihak Lawan &amp; Nomor Kuitansi (opsional):
                </div>
                {storeSuggestions.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {storeSuggestions.map((st) => {
                      const active = areEntitiesEquivalent(answers.nama_toko, st, 'store');
                      return (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setAnswers((p) => ({ ...p, nama_toko: active ? '' : st }))}
                          className={`rounded-xl border px-3 py-1.5 text-xs sm:text-sm font-bold cursor-pointer inline-flex items-center gap-1.5 ${
                            active
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          <Building2 className="h-3.5 w-3.5" />
                          <span>{st}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={answers.nama_toko}
                    onChange={(e) => setAnswers((p) => ({ ...p, nama_toko: e.target.value }))}
                    onBlur={() =>
                      setAnswers((p) => ({
                        ...p,
                        nama_toko: p.nama_toko.trim()
                          ? resolveCanonicalEntity(p.nama_toko, storeSuggestions, 'store').value
                          : p.nama_toko,
                      }))
                    }
                    placeholder="Nama toko / penyedia / pihak..."
                    className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                  <input
                    type="text"
                    value={answers.nomor_kuitansi}
                    onChange={(e) => setAnswers((p) => ({ ...p, nomor_kuitansi: e.target.value }))}
                    placeholder="Nomor kuitansi / bukti transfer..."
                    className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base font-mono text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <EntityDuplicateGuardHint
                  value={answers.nama_toko}
                  existingPool={storeSuggestions}
                  kind="store"
                  entityNoun="nama toko / pihak"
                  onSelectCanonical={(canonical) => setAnswers((p) => ({ ...p, nama_toko: canonical }))}
                />
              </div>

              {/* Toggle Sumber Bukti: Unggah Baru vs Pilih dari Album */}
              <div className="space-y-3">
                <div className="inline-flex rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 p-1 gap-1">
                  <button
                    type="button"
                    onClick={() => setProofMode('UPLOAD')}
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-colors cursor-pointer ${
                      proofMode === 'UPLOAD'
                        ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Unggah Berkas Baru
                  </button>
                  <button
                    type="button"
                    onClick={() => setProofMode('ALBUM')}
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-colors cursor-pointer ${
                      proofMode === 'ALBUM'
                        ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Pilih dari Album ({activeAlbumReceipts.length})
                  </button>
                </div>

                {answers.receipt_id && (
                  <div className="rounded-2xl border border-indigo-300 bg-indigo-50/80 dark:border-indigo-700 dark:bg-indigo-950/40 px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-indigo-900 dark:text-indigo-200">
                      ✓ Tertaut ke Nota/Kuitansi Induk Album ({answers.nomor_kuitansi || 'Terpilih'})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAnswers((p) => ({
                          ...p,
                          receipt_id: undefined,
                          lampiran_nota_urls: [],
                          status_bukti: 'TANPA_BUKTI',
                        }))
                      }
                      className="text-rose-600 hover:underline font-bold cursor-pointer"
                    >
                      Lepas Tautan
                    </button>
                  </div>
                )}

                {duplicateReceiptMatch && (
                  <div className="rounded-2xl border-2 border-amber-400 bg-amber-50/90 dark:border-amber-700 dark:bg-amber-950/40 p-3.5 space-y-2.5 text-xs">
                    <div className="font-extrabold text-amber-900 dark:text-amber-200 flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Deteksi Duplikat: {duplicateReceiptMatch.label}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const matched = duplicateReceiptMatch.item;
                          setAnswers((p) => ({
                            ...p,
                            receipt_id: matched.receiptId || undefined,
                            nomor_kuitansi: matched.receiptNo || p.nomor_kuitansi,
                            nama_toko: matched.storeName || p.nama_toko,
                            toko_kontak: matched.storeContact || p.toko_kontak,
                            lampiran_nota_urls:
                              matched.attachmentUrls.length > 0
                                ? [...matched.attachmentUrls]
                                : p.lampiran_nota_urls,
                            status_bukti:
                              matched.attachmentUrls.length > 0 ? 'TERLAMPIR' : p.status_bukti,
                          }));
                        }}
                        className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold cursor-pointer"
                      >
                        Ya, Tautkan ke Nota Ini
                      </button>
                      <button
                        type="button"
                        onClick={() => setDismissedDuplicateId(duplicateReceiptMatch.item.id)}
                        className="px-3.5 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold cursor-pointer"
                      >
                        Tetap Simpan Terpisah
                      </button>
                    </div>
                  </div>
                )}

                {proofMode === 'ALBUM' ? (
                  <div className="rounded-2xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/40 dark:bg-indigo-950/20 p-3 space-y-2.5">
                    <input
                      type="text"
                      value={albumSearch}
                      onChange={(e) => setAlbumSearch(e.target.value)}
                      placeholder="Cari nomor nota/kuitansi atau nama pihak di Album..."
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs text-slate-900 dark:text-white"
                    />
                    <div className="max-h-52 overflow-y-auto space-y-1.5">
                      {filteredAlbumForCash.length === 0 ? (
                        <div className="py-4 text-center text-xs text-slate-500">
                          Belum ada nota/kuitansi aktif yang cocok di Album.
                        </div>
                      ) : (
                        filteredAlbumForCash.map((rc) => {
                          const isSelected = answers.receipt_id && answers.receipt_id === rc.receiptId;
                          return (
                            <button
                              key={rc.id}
                              type="button"
                              onClick={() => {
                                setAnswers((p) => ({
                                  ...p,
                                  receipt_id: rc.receiptId || undefined,
                                  nomor_kuitansi: rc.receiptNo || p.nomor_kuitansi,
                                  nama_toko: rc.storeName || p.nama_toko,
                                  toko_kontak: rc.storeContact || p.toko_kontak,
                                  lampiran_nota_urls:
                                    rc.attachmentUrls.length > 0
                                      ? [...rc.attachmentUrls]
                                      : p.lampiran_nota_urls,
                                  status_bukti:
                                    rc.attachmentUrls.length > 0 ? 'TERLAMPIR' : p.status_bukti,
                                }));
                              }}
                              className={`w-full text-left p-2.5 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-2 text-xs ${
                                isSelected
                                  ? 'border-indigo-600 bg-indigo-100/70 dark:bg-indigo-950/60'
                                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-indigo-400'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="font-extrabold text-slate-900 dark:text-white truncate">
                                  {rc.receiptNo} · {rc.storeName}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                  {rc.receiptDate ? rc.receiptDate.slice(0, 10) : '-'} · Rp{' '}
                                  {rc.totalPhysicalAmount.toLocaleString('id-ID')} · {rc.linkedMutationsCount} baris
                                </div>
                              </div>
                              <span className="shrink-0 px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[10px] font-bold">
                                {isSelected ? 'Terpilih' : 'Tautkan'}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="min-h-[58px] rounded-2xl border-2 border-blue-400 bg-blue-50/70 px-4 py-3 text-sm sm:text-base font-extrabold text-blue-950 dark:border-blue-700 dark:bg-blue-950/40 dark:text-blue-100 flex items-center justify-between gap-2 cursor-pointer">
                      <span className="flex items-center gap-2">
                        <Camera className="h-5 w-5 text-blue-600 dark:text-blue-400 shrink-0" />
                        <span>
                          {uploadingFiles
                            ? 'Mengunggah...'
                            : answers.lampiran_nota_urls.length > 0
                            ? `Bukti Terlampir (${answers.lampiran_nota_urls.length}/5)`
                            : 'Unggah Foto / PDF Bukti'}
                        </span>
                      </span>
                      <input
                        type="file"
                        accept="image/*,application/pdf"
                        multiple
                        disabled={uploadingFiles || answers.lampiran_nota_urls.length >= 5}
                        onChange={handleUploadProofFiles}
                        className="hidden"
                      />
                    </label>

                    <button
                      type="button"
                      onClick={() =>
                        setAnswers((p) => ({
                          ...p,
                          status_bukti:
                            p.status_bukti === 'BUKTI_MENYUSUL' ? 'TANPA_BUKTI' : 'BUKTI_MENYUSUL',
                        }))
                      }
                      className={`min-h-[58px] rounded-2xl border-2 px-4 py-3 text-left text-sm sm:text-base font-bold flex items-center justify-between gap-2 cursor-pointer ${
                        answers.status_bukti === 'BUKTI_MENYUSUL'
                          ? 'border-sky-500 bg-sky-50 text-sky-950 dark:bg-sky-950/50 dark:text-sky-100'
                          : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <Clock className="h-5 w-5 shrink-0" />
                        <span>Bukti kuitansi menyusul</span>
                      </span>
                      {answers.status_bukti === 'BUKTI_MENYUSUL' && (
                        <Check className="h-4 w-4 text-sky-600 shrink-0" />
                      )}
                    </button>
                  </div>
                )}
              </div>

              {answers.lampiran_nota_urls.length > 0 && (
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5">
                  {answers.lampiran_nota_urls.map((url, idx) => {
                    const isPdf =
                      url.toLowerCase().includes('.pdf') || url.startsWith('data:application/pdf');
                    return (
                      <div
                        key={`${url}-${idx}`}
                        className="relative h-20 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-900 flex items-center justify-center"
                      >
                        {isPdf ? (
                          <div className="flex flex-col items-center text-rose-600 dark:text-rose-400">
                            <FileText className="w-6 h-6" />
                            <span className="text-[10px] font-bold">PDF #{idx + 1}</span>
                          </div>
                        ) : (
                          <SignedStorageImage src={url} alt={`Bukti ${idx + 1}`} className="w-full h-full object-cover" />
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setAnswers((p) => {
                              const nextUrls = p.lampiran_nota_urls.filter((_, i) => i !== idx);
                              return {
                                ...p,
                                lampiran_nota_urls: nextUrls,
                                status_bukti: nextUrls.length > 0 ? p.status_bukti : 'TANPA_BUKTI',
                              };
                            })
                          }
                          aria-label="Hapus lampiran"
                          className="absolute top-1.5 right-1.5 p-1 rounded-full bg-rose-600 text-white cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ================================================================
              KARTU 5: KONFIRMASI AKHIR YA / TIDAK
          ================================================================ */}
          {cardStep === 5 && (
            <div className="space-y-5">
              {answers.linked_stock_receipt && (
                <div className="rounded-2xl border-2 border-indigo-200 bg-indigo-50/70 p-4 dark:border-indigo-800 dark:bg-indigo-950/40 flex items-start gap-3 text-sm sm:text-base text-indigo-950 dark:text-indigo-200">
                  <Sparkles className="h-5 w-5 text-indigo-600 shrink-0 mt-0.5" />
                  <div>
                    <b>Rekonsiliasi Ekspres Nota Gudang:</b> Toko, nominal, nomor nota, dan foto bukti dari Mutasi Barang terhubung otomatis.
                  </div>
                </div>
              )}

              <div className="rounded-3xl border-2 border-slate-200 bg-slate-50/80 p-5 sm:p-6 dark:border-slate-700 dark:bg-slate-800/50 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-700">
                  <div>
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold ${
                        isIn
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
                          : 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200'
                      }`}
                    >
                      {isIn ? 'KAS MASUK' : 'KAS KELUAR'} · {answers.kategori_keperluan}
                    </span>
                    <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white mt-2">
                      {answers.untuk_apa}
                    </h3>
                  </div>
                  <div
                    className={`text-2xl sm:text-3xl font-extrabold font-mono shrink-0 ${
                      isIn ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {isIn ? '+' : '-'} {formatRupiah(answers.jumlah_rp)}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <span className="text-xs text-slate-500 block">Tanggal</span>
                    <span className="font-bold text-slate-900 dark:text-white">
                      {formatIndonesianDate(answers.tanggal)}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-slate-500 block">Penanggung Jawab (PIC)</span>
                    <span className="font-bold text-slate-900 dark:text-white">{answers.pic || '-'}</span>
                  </div>
                  <div>
                    <span className="text-xs text-slate-500 block">Toko / Pihak</span>
                    <span className="font-bold text-slate-900 dark:text-white">{answers.nama_toko || '-'}</span>
                  </div>
                  <div>
                    <span className="text-xs text-slate-500 block">Bukti Kuitansi</span>
                    <span className="font-bold text-slate-900 dark:text-white">
                      {answers.lampiran_nota_urls.length > 0
                        ? `${answers.lampiran_nota_urls.length} berkas terlampir`
                        : answers.status_bukti === 'BUKTI_MENYUSUL'
                        ? 'Bukti menyusul'
                        : answers.nomor_kuitansi || 'Tanpa lampiran'}
                    </span>
                  </div>
                </div>

                {/* Toggle Cepat Metode Bayar di Kartu Konfirmasi */}
                <div className="pt-3 border-t border-slate-200 dark:border-slate-700 space-y-2">
                  <span className="text-xs sm:text-sm font-bold text-slate-600 dark:text-slate-300 block">
                    Metode pembayaran:
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(['TUNAI', 'TRANSFER', 'GIRO_CEK', 'DOMPET_DIGITAL'] as MetodePembayaran[]).map((pm) => (
                      <button
                        key={pm}
                        type="button"
                        onClick={() => setAnswers((p) => ({ ...p, payment_method: pm }))}
                        className={`rounded-xl border px-3 py-2 text-xs sm:text-sm font-bold cursor-pointer ${
                          answers.payment_method === pm
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        {PAYMENT_METHOD_LABELS[pm]}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-600 dark:text-slate-300">
                    Proyeksi saldo kas akhir:
                  </span>
                  <span
                    className={`font-mono text-lg font-extrabold ${
                      projectedBalance < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {formatRupiah(projectedBalance)}
                  </span>
                </div>
              </div>

              {/* Catatan Opsional Toggle */}
              <button
                type="button"
                onClick={() => setShowExtraNote((v) => !v)}
                className="w-full rounded-2xl border border-dashed border-slate-300 px-4 py-3 text-left text-sm font-bold text-slate-600 dark:border-slate-700 dark:text-slate-300 flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <PenLine className="h-4 w-4" />
                  <span>Tambahkan catatan opsional</span>
                </span>
                <span className="text-xs uppercase">{showExtraNote ? 'Aktif' : 'Opsional'}</span>
              </button>

              {showExtraNote && (
                <input
                  type="text"
                  autoFocus
                  value={answers.catatan}
                  onChange={(e) => setAnswers((p) => ({ ...p, catatan: e.target.value }))}
                  placeholder="Catatan tambahan..."
                  className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              )}
            </div>
          )}

          {/* LAYAR SUKSES */}
          {cardStep === 'DONE' && (
            <div className="py-8 text-center space-y-5">
              <div className="w-16 h-16 mx-auto rounded-3xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <CheckCircle2 className="w-9 h-9" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-xl font-extrabold text-slate-900 dark:text-white">
                  Berhasil Masuk Buku Kas!
                </h3>
                <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 max-w-lg mx-auto">
                  {lastSavedSummary}
                </p>
                <p className="text-sm font-bold text-emerald-700 dark:text-emerald-300 pt-1">
                  Tercatat sesi ini: {sessionSavedCount} transaksi · Saldo kas terkini:{' '}
                  <span className="font-mono font-extrabold">{formatRupiah(currentCashBalance)}</span>
                </p>
              </div>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleRecordAnother}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-sm sm:text-base cursor-pointer"
                >
                  <Repeat className="w-4 h-4" />
                  <span>Catat Transaksi Lagi</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-extrabold text-sm sm:text-base cursor-pointer"
                >
                  <span>Selesai &amp; Tutup</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer Tombol Besar */}
        {cardStep !== 'DONE' && (
          <div className="px-6 py-4 sm:px-7 border-t border-slate-200 dark:border-slate-800 bg-slate-50/95 dark:bg-slate-900/95 flex items-center justify-between gap-3">
            {cardStep === 1 ? (
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Tutup
              </button>
            ) : (
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setStepError(null);
                  setCardStep((cardStep - 1) as QaCardStep);
                }}
                className="inline-flex items-center gap-2 rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>{cardStep === 5 ? 'Tidak, Periksa Lagi' : 'Kembali'}</span>
              </button>
            )}

            {cardStep < 5 ? (
              <button
                type="button"
                onClick={handleNextCard}
                disabled={uploadingFiles}
                className="inline-flex items-center gap-2 rounded-2xl bg-blue-600 hover:bg-blue-700 px-6 py-3 text-sm sm:text-base font-extrabold text-white shadow-sm cursor-pointer disabled:opacity-45"
              >
                <span>Lanjut</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleConfirmSave}
                disabled={submitting || uploadingFiles || isInsufficientCash}
                className={`inline-flex items-center gap-2 rounded-2xl px-6 py-3 text-sm sm:text-base font-extrabold text-white shadow-sm cursor-pointer disabled:opacity-45 ${
                  isIn ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                <WalletCards className="h-5 w-5" />
                <span>{submitting ? 'Menyimpan...' : 'Ya, Simpan Transaksi'}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
