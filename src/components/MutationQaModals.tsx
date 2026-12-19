import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Ban,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  FileEdit,
  Paperclip,
  PenLine,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import {
  CashOutCategory,
  ImpersonateRole,
  JenisMutasiKas,
  KategoriMutasiKas,
  MetodePembayaran,
  MutasiBarang,
  MutasiKas,
  ProjectReceiptAlbumItem,
  SupplierStore,
} from '../types';
import {
  CASH_IN_CATEGORIES,
  CASH_OUT_CATEGORIES,
  CashReplacementInputOptions,
  KasbonSettlementInput,
  OpenKasbonItem,
  PAYMENT_METHOD_LABELS,
  planKasbonSettlement,
} from '../lib/cashflowEngine';
import { CurrencyInput } from './CurrencyInput';
import { QuantityInput } from './QuantityInput';
import { formatDateTime, formatRoleLabel, formatRupiah } from '../lib/formatters';
import { buildOccurredAtIso, getTodayLocalDate } from '../lib/stockMutationEngine';
import { areEntitiesEquivalent, resolveCanonicalEntity } from '../lib/entityDeduplication';
import { computeFileSha256, findDuplicateReceiptMatch } from '../lib/receiptStorage';
import { SignedStorageImage } from './SignedStorageImage';
import { EntityDuplicateGuardHint } from './EntityDuplicateGuardHint';

function toLocalDateInput(isoOrDate: string | undefined): string {
  if (!isoOrDate) return getTodayLocalDate();
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrDate)) return isoOrDate;
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return getTodayLocalDate();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toggleArrayItem<T>(arr: T[], item: T): T[] {
  return arr.includes(item) ? arr.filter((x) => x !== item) : [...arr, item];
}

function composeFinalReason(selectedPresets: string[], customText: string, showCustom: boolean): string {
  const parts = [...selectedPresets];
  if (showCustom && customText.trim()) {
    parts.push(customText.trim());
  }
  return parts.join('; ').trim();
}

// ============================================================================
// 1. KARTU Q/A PEMBATALAN TRANSAKSI KAS (2 KARTU BESAR: ALASAN TOGGLE -> YA/TIDAK)
// ============================================================================
interface CashBatalQaModalProps {
  target: MutasiKas | null;
  activeRole: ImpersonateRole;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}

const CASH_BATAL_REASONS = [
  'Tercatat dua kali (ganda)',
  'Transaksi batal dilaksanakan',
  'Salah nominal atau pos biaya',
  'Koreksi hasil pemeriksaan pengawas',
] as const;

export const CashBatalQaModal: React.FC<CashBatalQaModalProps> = ({
  target,
  activeRole,
  submitting,
  onClose,
  onConfirm,
}) => {
  const [step, setStep] = useState<1 | 2>(1);
  const [selectedReasons, setSelectedReasons] = useState<string[]>(['Tercatat dua kali (ganda)']);
  const [useCustomReason, setUseCustomReason] = useState(false);
  const [customReason, setCustomReason] = useState('');

  useEffect(() => {
    if (!target) return;
    setStep(1);
    setSelectedReasons(['Tercatat dua kali (ganda)']);
    setUseCustomReason(false);
    setCustomReason('');
  }, [target]);

  if (!target) return null;

  const finalReason = composeFinalReason(selectedReasons, customReason, useCustomReason);
  const isReasonValid = finalReason.length >= 5;
  const isIn = target.jenis === 'MASUK';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-3 sm:p-5 overflow-y-auto">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 my-auto">
        {/* Header Lega + Badge Jabatan */}
        <div className="border-b border-slate-200 bg-slate-50/90 px-6 py-4 sm:px-7 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="rounded-xl bg-rose-600 px-3 py-1 text-xs sm:text-sm font-extrabold text-white">
                Kartu {step} / 2
              </span>
              <span className="rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                {formatRoleLabel(activeRole)}
              </span>
              <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
                {step === 1 ? 'Mengapa transaksi ini dibatalkan?' : 'Yakin batalkan transaksi ini?'}
              </h2>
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

          {/* Indikator 2 Kartu Bisa Diklik */}
          <div className="mt-3.5 grid grid-cols-2 gap-2">
            {[
              { s: 1 as const, label: '1. Pilih Alasan' },
              { s: 2 as const, label: '2. Konfirmasi Ya / Tidak' },
            ].map((it) => (
              <button
                key={it.s}
                type="button"
                onClick={() => {
                  if (it.s === 1 || isReasonValid) setStep(it.s);
                }}
                className={`rounded-xl px-3.5 py-2 text-left text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                  step === it.s
                    ? 'bg-rose-600 text-white shadow-xs'
                    : it.s < step
                    ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                    : 'bg-slate-200/70 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                }`}
              >
                {it.label}
              </button>
            ))}
          </div>
        </div>

        {/* Isi Kartu Q/A */}
        <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-7 space-y-5">
          {/* Ringkasan Transaksi yang Dipilih */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:p-5 dark:border-slate-700 dark:bg-slate-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-extrabold ${
                    isIn
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                      : 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300'
                  }`}
                >
                  {isIn ? <ArrowDownLeft className="w-3.5 h-3.5" /> : <ArrowUpRight className="w-3.5 h-3.5" />}
                  <span>Kas {isIn ? 'Masuk' : 'Keluar'} · {target.kategori_keperluan}</span>
                </span>
                <span className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-mono">
                  {formatDateTime(target.tanggal)}
                </span>
              </div>
              <div className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                {target.untuk_apa}
              </div>
              <div className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                PIC: <b>{target.pic}</b>
                {target.nama_toko ? ` · Pihak/Toko: ${target.nama_toko}` : ''}
              </div>
            </div>
            <div className="text-left sm:text-right shrink-0">
              <div className="text-xl sm:text-2xl font-mono font-extrabold text-slate-900 dark:text-white">
                {formatRupiah(target.jumlah_rp)}
              </div>
              <div className="text-xs font-bold text-rose-600 dark:text-rose-400">
                Akan dinolkan (Rp 0)
              </div>
            </div>
          </div>

          {step === 1 ? (
            <div className="space-y-4">
              <p className="text-sm sm:text-base font-medium text-slate-600 dark:text-slate-300">
                Sentuh satu atau beberapa alasan yang sesuai (klik ulang untuk melepas pilihan):
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {CASH_BATAL_REASONS.map((reason) => {
                  const active = selectedReasons.includes(reason);
                  return (
                    <button
                      key={reason}
                      type="button"
                      onClick={() => setSelectedReasons((prev) => toggleArrayItem(prev, reason))}
                      className={`min-h-[56px] rounded-2xl border-2 px-4 py-3.5 text-left text-sm sm:text-base font-bold transition-all cursor-pointer flex items-center justify-between gap-3 ${
                        active
                          ? 'border-rose-500 bg-rose-50 text-rose-900 dark:bg-rose-950/50 dark:text-rose-100 shadow-xs'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span>{reason}</span>
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${
                          active
                            ? 'border-rose-600 bg-rose-600 text-white'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {active && <Check className="h-3.5 w-3.5" />}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Opsi Toggle Tulis Sendiri */}
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => setUseCustomReason((v) => !v)}
                  className={`w-full min-h-[52px] rounded-2xl border-2 px-4 py-3 text-left text-sm sm:text-base font-bold transition-all cursor-pointer flex items-center justify-between gap-3 ${
                    useCustomReason
                      ? 'border-rose-500 bg-rose-50/70 text-rose-900 dark:bg-rose-950/40 dark:text-rose-100'
                      : 'border-dashed border-slate-300 bg-slate-50/50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/30 dark:text-slate-300'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <PenLine className="h-4 w-4 shrink-0" />
                    <span>Tulis keterangan tambahan sendiri</span>
                  </span>
                  <span className="text-xs font-extrabold uppercase">
                    {useCustomReason ? 'Aktif' : 'Opsional'}
                  </span>
                </button>

                {useCustomReason && (
                  <input
                    type="text"
                    autoFocus
                    value={customReason}
                    onChange={(e) => setCustomReason(e.target.value)}
                    placeholder="Ketik alasan singkat di sini..."
                    className="w-full rounded-2xl border-2 border-rose-300 bg-white px-4 py-3.5 text-base font-medium text-slate-900 focus:border-rose-500 focus:outline-none dark:border-rose-700 dark:bg-slate-800 dark:text-white"
                  />
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Kartu Dampak Otomatis yang Ringkas & Kontekstual */}
              <div className="rounded-2xl border-2 border-rose-200 bg-rose-50/70 p-5 dark:border-rose-800/80 dark:bg-rose-950/30 space-y-2.5 text-sm sm:text-base text-slate-800 dark:text-slate-100">
                <div className="font-extrabold text-rose-800 dark:text-rose-200 flex items-center gap-2">
                  <Sparkles className="h-5 w-5 shrink-0" />
                  <span>Yang ditangani otomatis oleh sistem:</span>
                </div>
                <p>
                  • {isIn
                    ? `Penerimaan ${formatRupiah(target.jumlah_rp)} dikeluarkan dari saldo kas proyek.`
                    : `Pengeluaran ${formatRupiah(target.jumlah_rp)} dikembalikan ke saldo kas proyek.`}
                </p>
                {target.source_module === 'MUTASI_BARANG' && (
                  <p>• Nota belanja gudang otomatis dikembalikan ke antrean <b>Siap Dibayar Kas</b>.</p>
                )}
                {target.is_kasbon && (
                  <p>• Baris pelunasan/pengembalian LPJ yang terhubung ke panjar ini ikut dibatalkan otomatis.</p>
                )}
                {target.kasbon_induk_id && (
                  <p>• Status panjar induk otomatis dibuka kembali sesuai sisa yang belum lunas.</p>
                )}
                <p>
                  • Alasan tercatat: <b>"{finalReason}"</b>
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Footer Tombol Besar */}
        <div className="border-t border-slate-200 bg-slate-50/90 px-6 py-4 sm:px-7 dark:border-slate-800 dark:bg-slate-900/95 flex items-center justify-between gap-3">
          {step === 1 ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                disabled={!isReasonValid}
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-2 rounded-2xl bg-rose-600 px-6 py-3 text-sm sm:text-base font-extrabold text-white hover:bg-rose-700 disabled:opacity-40 cursor-pointer shadow-sm"
              >
                <span>Lanjut Konfirmasi</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-2 rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Tidak, Kembali</span>
              </button>
              <button
                type="button"
                disabled={submitting || !isReasonValid}
                onClick={() => void onConfirm(finalReason)}
                className="inline-flex items-center gap-2 rounded-2xl bg-rose-600 px-6 py-3 text-sm sm:text-base font-extrabold text-white hover:bg-rose-700 disabled:opacity-45 cursor-pointer shadow-sm"
              >
                <Ban className="h-4 w-4" />
                <span>{submitting ? 'Membatalkan...' : 'Ya, Batalkan Sekarang'}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 2. KARTU Q/A GANTI / REVISI TRANSAKSI KAS (1 PERTANYAAN = 1 KARTU DINAMIS)
// ============================================================================
type CashGantiTopic = 'NOMINAL' | 'ARUS_KATEGORI' | 'URAIAN' | 'PIHAK_BUKTI' | 'TANGGAL_METODE';

const CASH_GANTI_TOPIC_REASON: Record<CashGantiTopic, string> = {
  NOMINAL: 'Koreksi nominal sesuai bukti kuitansi',
  ARUS_KATEGORI: 'Penyesuaian pos kategori atau arus dana',
  URAIAN: 'Perbaikan keterangan keperluan transaksi',
  PIHAK_BUKTI: 'Pembaruan data toko, PIC, atau bukti nota',
  TANGGAL_METODE: 'Penyesuaian tanggal atau metode pembayaran',
};

interface CashGantiQaModalProps {
  target: MutasiKas | null;
  activeRole: ImpersonateRole;
  defaultPic: string;
  picSuggestions: string[];
  storeSuggestions: string[];
  submitting: boolean;
  uploading: boolean;
  onUploadFiles: (files: File[]) => Promise<string[]>;
  onClose: () => void;
  onConfirm: (
    newData: Omit<MutasiKas, 'id' | 'saldo_setelah'>,
    reason: string,
    options?: CashReplacementInputOptions
  ) => Promise<void>;
}

export const CashGantiQaModal: React.FC<CashGantiQaModalProps> = ({
  target,
  activeRole,
  defaultPic,
  picSuggestions,
  storeSuggestions,
  submitting,
  uploading,
  onUploadFiles,
  onClose,
  onConfirm,
}) => {
  const [topics, setTopics] = useState<CashGantiTopic[]>(['NOMINAL']);
  const [stepIdx, setStepIdx] = useState(0); // 0 = pilih bagian, 1..N = tiap topik 1 kartu, N+1 = konfirmasi Ya/Tidak

  const [jenis, setJenis] = useState<JenisMutasiKas>('KELUAR');
  const [amount, setAmount] = useState<number>(0);
  const [dateStr, setDateStr] = useState<string>(getTodayLocalDate());
  const [purpose, setPurpose] = useState('');
  const [category, setCategory] = useState<KategoriMutasiKas>('Material');
  const [pic, setPic] = useState('');
  const [storeName, setStoreName] = useState('');
  const [method, setMethod] = useState<MetodePembayaran>('TUNAI');
  const [receiptNo, setReceiptNo] = useState('');
  const [notes, setNotes] = useState('');
  const [urls, setUrls] = useState<string[]>([]);
  const [unlinkWarehouse, setUnlinkWarehouse] = useState(false);

  const [customReasonEnabled, setCustomReasonEnabled] = useState(false);
  const [customReason, setCustomReason] = useState('');

  useEffect(() => {
    if (!target) return;
    setTopics(['NOMINAL']);
    setStepIdx(0);
    setJenis(target.jenis);
    setAmount(target.jumlah_rp);
    setDateStr(toLocalDateInput(target.tanggal));
    setPurpose(target.untuk_apa || '');
    setCategory(target.kategori_keperluan);
    setPic(target.pic || defaultPic);
    setStoreName(target.nama_toko || '');
    setMethod(target.payment_method || 'TUNAI');
    setReceiptNo(target.nomor_kuitansi || '');
    setNotes(target.catatan || '');
    setUrls(target.lampiran_nota_urls ? [...target.lampiran_nota_urls] : []);
    setUnlinkWarehouse(false);
    setCustomReasonEnabled(false);
    setCustomReason('');
  }, [target, defaultPic]);

  const orderedTopics = useMemo(() => {
    const order: CashGantiTopic[] = [
      'NOMINAL',
      'ARUS_KATEGORI',
      'URAIAN',
      'PIHAK_BUKTI',
      'TANGGAL_METODE',
    ];
    return order.filter((t) => topics.includes(t));
  }, [topics]);

  if (!target) return null;

  const totalCards = orderedTopics.length + 2; // Kartu 1 (Pilih Bagian) + Kartu Topik + Kartu Konfirmasi
  const isFirstCard = stepIdx === 0;
  const isConfirmCard = stepIdx === orderedTopics.length + 1;
  const activeTopic: CashGantiTopic | null =
    !isFirstCard && !isConfirmCard ? orderedTopics[stepIdx - 1] : null;

  const autoReasons = orderedTopics.map((t) => CASH_GANTI_TOPIC_REASON[t]);
  const finalReason = composeFinalReason(autoReasons, customReason, customReasonEnabled);

  const cardQuestion = isFirstCard
    ? 'Bagian mana yang ingin Anda koreksi?'
    : isConfirmCard
    ? 'Sudah sesuai koreksi baru ini?'
    : activeTopic === 'NOMINAL'
    ? 'Berapa nominal Rupiah yang benar?'
    : activeTopic === 'ARUS_KATEGORI'
    ? 'Arus dana dan pos kategori apa yang tepat?'
    : activeTopic === 'URAIAN'
    ? 'Apa uraian keperluan yang benar?'
    : activeTopic === 'PIHAK_BUKTI'
    ? 'Siapa pihak/toko, PIC, dan bukti kuitansinya?'
    : 'Kapan tanggal transaksi dan apa metode bayarnya?';

  const canAdvanceFromCurrent = (() => {
    if (isFirstCard) return orderedTopics.length > 0;
    if (activeTopic === 'NOMINAL') return amount > 0;
    if (activeTopic === 'URAIAN') return purpose.trim().length > 0;
    if (activeTopic === 'PIHAK_BUKTI') return pic.trim().length > 0;
    return true;
  })();

  const handleSubmitConfirm = async () => {
    const origDate = toLocalDateInput(target.tanggal);
    const preservedIso = dateStr === origDate ? target.tanggal : buildOccurredAtIso(dateStr);
    await onConfirm(
      {
        jenis,
        jumlah_rp: amount,
        untuk_apa: purpose.trim() || target.untuk_apa,
        kategori_keperluan: category,
        pic: pic.trim() || target.pic,
        nama_toko: storeName.trim() || undefined,
        payment_method: method,
        nomor_kuitansi: receiptNo.trim() || undefined,
        tanggal: preservedIso,
        catatan: notes.trim() || undefined,
        lampiran_nota_urls: urls,
      },
      finalReason.length >= 5 ? finalReason : 'Koreksi data transaksi kas proyek',
      { unlinkWarehouseReceipt: unlinkWarehouse }
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-3 sm:p-5 overflow-y-auto">
      <div className="flex max-h-[93vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 my-auto">
        {/* Header Lega */}
        <div className="border-b border-slate-200 bg-slate-50/90 px-6 py-4 sm:px-7 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="rounded-xl bg-amber-600 px-3 py-1 text-xs sm:text-sm font-extrabold text-white">
                Kartu {stepIdx + 1} / {totalCards}
              </span>
              <span className="rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                {formatRoleLabel(activeRole)}
              </span>
              <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
                {cardQuestion}
              </h2>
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

          {/* Bar Navigasi Kartu Interaktif */}
          <div className="mt-3.5 flex flex-wrap gap-1.5">
            {Array.from({ length: totalCards }).map((_, idx) => {
              const label =
                idx === 0
                  ? '1. Pilih Bagian'
                  : idx === totalCards - 1
                  ? `${totalCards}. Konfirmasi`
                  : `${idx + 1}. ${
                      orderedTopics[idx - 1] === 'NOMINAL'
                        ? 'Nominal'
                        : orderedTopics[idx - 1] === 'ARUS_KATEGORI'
                        ? 'Pos & Arus'
                        : orderedTopics[idx - 1] === 'URAIAN'
                        ? 'Uraian'
                        : orderedTopics[idx - 1] === 'PIHAK_BUKTI'
                        ? 'Toko & Bukti'
                        : 'Tanggal & Metode'
                    }`;
              const active = idx === stepIdx;
              const done = idx < stepIdx;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    if (idx <= stepIdx || orderedTopics.length > 0) setStepIdx(idx);
                  }}
                  className={`rounded-xl px-3 py-1.5 text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                    active
                      ? 'bg-amber-600 text-white shadow-xs'
                      : done
                      ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200'
                      : 'bg-slate-200/70 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Isi 1 Pertanyaan = 1 Kartu */}
        <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-7 space-y-5">
          {/* KARTU 1: TOGGLE BAGIAN YANG INGIN DIKOREKSI */}
          {isFirstCard && (
            <div className="space-y-4">
              <p className="text-sm sm:text-base font-medium text-slate-600 dark:text-slate-300">
                Sentuh bagian yang salah untuk diperbaiki (bisa pilih lebih dari satu, yang lain tetap aman seperti semula):
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(
                  [
                    {
                      id: 'NOMINAL' as CashGantiTopic,
                      title: 'Nominal Rupiah',
                      current: formatRupiah(target.jumlah_rp),
                    },
                    {
                      id: 'ARUS_KATEGORI' as CashGantiTopic,
                      title: 'Arus atau Pos Kategori',
                      current: `Kas ${target.jenis === 'MASUK' ? 'Masuk' : 'Keluar'} · ${target.kategori_keperluan}`,
                    },
                    {
                      id: 'URAIAN' as CashGantiTopic,
                      title: 'Uraian Keperluan',
                      current: target.untuk_apa,
                    },
                    {
                      id: 'PIHAK_BUKTI' as CashGantiTopic,
                      title: 'Toko, PIC, atau Bukti Nota',
                      current: `${target.nama_toko || 'Tanpa toko'} · PIC ${target.pic} · ${(target.lampiran_nota_urls || []).length} berkas`,
                    },
                    {
                      id: 'TANGGAL_METODE' as CashGantiTopic,
                      title: 'Tanggal atau Metode Bayar',
                      current: `${toLocalDateInput(target.tanggal)} · ${PAYMENT_METHOD_LABELS[target.payment_method || 'TUNAI']}`,
                    },
                  ] as const
                ).map((item) => {
                  const active = topics.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTopics((prev) => toggleArrayItem(prev, item.id))}
                      className={`rounded-2xl border-2 p-4 text-left transition-all cursor-pointer flex items-start justify-between gap-3 ${
                        active
                          ? 'border-amber-500 bg-amber-50/80 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100 shadow-xs'
                          : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="text-sm sm:text-base font-extrabold">{item.title}</div>
                        <div className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 truncate">
                          Saat ini: {item.current}
                        </div>
                      </div>
                      <span
                        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${
                          active
                            ? 'border-amber-600 bg-amber-600 text-white'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {active && <Check className="h-3.5 w-3.5" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* KARTU TOPIK: NOMINAL */}
          {activeTopic === 'NOMINAL' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/50 flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                  Nominal sebelumnya:
                </span>
                <span className="text-base sm:text-lg font-mono font-bold text-slate-800 dark:text-slate-200">
                  {formatRupiah(target.jumlah_rp)}
                </span>
              </div>

              <div className="space-y-2">
                <CurrencyInput
                  value={amount}
                  onChange={(v) => setAmount(v || 0)}
                  placeholder="Masukkan nominal yang benar"
                  required
                  inputClassName="px-4 py-4 text-xl sm:text-2xl font-extrabold"
                />
              </div>

              {target.total_nota_fisik && target.total_nota_fisik !== amount && (
                <button
                  type="button"
                  onClick={() => setAmount(Number(target.total_nota_fisik) || 0)}
                  className="inline-flex items-center gap-2 rounded-2xl border-2 border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-bold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200 cursor-pointer"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>Gunakan nilai nota fisik: {formatRupiah(target.total_nota_fisik)}</span>
                </button>
              )}
            </div>
          )}

          {/* KARTU TOPIK: ARUS & KATEGORI */}
          {activeTopic === 'ARUS_KATEGORI' && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-3">
                {(['MASUK', 'KELUAR'] as JenisMutasiKas[]).map((j) => {
                  const active = jenis === j;
                  return (
                    <button
                      key={j}
                      type="button"
                      onClick={() => {
                        setJenis(j);
                        const valid: readonly string[] =
                          j === 'MASUK' ? CASH_IN_CATEGORIES : CASH_OUT_CATEGORIES;
                        if (!valid.includes(category)) {
                          setCategory(j === 'MASUK' ? 'Dana Termin Proyek' : 'Material');
                        }
                      }}
                      className={`min-h-[56px] rounded-2xl border-2 px-4 py-3 text-sm sm:text-base font-extrabold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        active
                          ? j === 'MASUK'
                            ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                            : 'border-rose-600 bg-rose-600 text-white shadow-sm'
                          : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {j === 'MASUK' ? <ArrowDownLeft className="h-5 w-5" /> : <ArrowUpRight className="h-5 w-5" />}
                      <span>{j === 'MASUK' ? 'Dana Kas Masuk' : 'Pengeluaran Kas'}</span>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(jenis === 'MASUK' ? CASH_IN_CATEGORIES : CASH_OUT_CATEGORIES).map((cat) => {
                  const active = category === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategory(cat)}
                      className={`min-h-[50px] rounded-2xl border-2 px-4 py-3 text-left text-sm sm:text-base font-bold flex items-center justify-between gap-2 transition-all cursor-pointer ${
                        active
                          ? 'border-amber-500 bg-amber-50 text-amber-950 dark:bg-amber-950/50 dark:text-amber-100'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200'
                      }`}
                    >
                      <span>{cat}</span>
                      {active && <Check className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* KARTU TOPIK: URAIAN */}
          {activeTopic === 'URAIAN' && (
            <div className="space-y-4">
              <textarea
                rows={3}
                autoFocus
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                placeholder="Tulis uraian keperluan yang jelas..."
                className="w-full rounded-2xl border-2 border-slate-300 bg-white p-4 text-base sm:text-lg font-semibold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Catatan tambahan (opsional)..."
                className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm sm:text-base text-slate-900 dark:border-slate-700 dark:bg-slate-800/70 dark:text-white"
              />
            </div>
          )}

          {/* KARTU TOPIK: PIHAK / TOKO, PIC & BUKTI */}
          {activeTopic === 'PIHAK_BUKTI' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="text-sm font-bold text-slate-700 dark:text-slate-200">
                  Penanggung Jawab (PIC):
                </div>
                {picSuggestions.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {picSuggestions.slice(0, 6).map((name) => {
                      const active = areEntitiesEquivalent(pic, name, 'person');
                      return (
                        <button
                          key={name}
                          type="button"
                          onClick={() => setPic(active ? '' : name)}
                          className={`rounded-xl border px-3.5 py-2 text-sm font-bold cursor-pointer transition-all ${
                            active
                              ? 'border-amber-500 bg-amber-600 text-white'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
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
                  value={pic}
                  onChange={(e) => setPic(e.target.value)}
                  onBlur={() => {
                    if (pic.trim()) setPic(resolveCanonicalEntity(pic, picSuggestions, 'person').value);
                  }}
                  placeholder="Nama PIC penyerah / penerima dana"
                  className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <EntityDuplicateGuardHint
                  value={pic}
                  existingPool={picSuggestions}
                  kind="person"
                  entityNoun="nama PIC"
                  onSelectCanonical={(canonical) => setPic(canonical)}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <div className="text-sm font-bold text-slate-700 dark:text-slate-200">
                    Nama Toko / Pihak Lawan:
                  </div>
                  {storeSuggestions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {storeSuggestions.slice(0, 6).map((st) => {
                        const active = areEntitiesEquivalent(storeName, st, 'store');
                        return (
                          <button
                            key={st}
                            type="button"
                            onClick={() => setStoreName(active ? '' : st)}
                            className={`rounded-xl border px-3 py-1.5 text-xs font-bold cursor-pointer ${
                              active
                                ? 'border-amber-500 bg-amber-600 text-white'
                                : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {st}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <input
                    type="text"
                    value={storeName}
                    onChange={(e) => setStoreName(e.target.value)}
                    onBlur={() => {
                      if (storeName.trim()) {
                        setStoreName(resolveCanonicalEntity(storeName, storeSuggestions, 'store').value);
                      }
                    }}
                    placeholder="Nama toko / suplier / pihak"
                    className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                  <EntityDuplicateGuardHint
                    value={storeName}
                    existingPool={storeSuggestions}
                    kind="store"
                    entityNoun="nama toko / pihak"
                    onSelectCanonical={(canonical) => setStoreName(canonical)}
                  />
                </div>

                <div className="space-y-2">
                  <div className="text-sm font-bold text-slate-700 dark:text-slate-200">
                    Nomor Kuitansi / Bukti:
                  </div>
                  <input
                    type="text"
                    value={receiptNo}
                    onChange={(e) => setReceiptNo(e.target.value)}
                    placeholder="Contoh: KWT-001"
                    className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base font-mono text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              </div>

              {/* Kartu Unggah Bukti Besar */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/50 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                    Lampiran Foto / PDF Bukti ({urls.length} / 5 berkas)
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Otomatis masuk ke Album Kuitansi Proyek
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {urls.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setUrls([])}
                      className="rounded-xl border border-rose-300 px-3.5 py-2 text-xs sm:text-sm font-bold text-rose-700 dark:border-rose-800 dark:text-rose-300 cursor-pointer"
                    >
                      Kosongkan
                    </button>
                  )}
                  <label className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-amber-700 cursor-pointer">
                    <Camera className="h-4 w-4" />
                    <span>{uploading ? 'Mengunggah...' : '+ Unggah Bukti'}</span>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      multiple
                      disabled={uploading || urls.length >= 5}
                      onChange={async (e) => {
                        const files = e.target.files ? Array.from(e.target.files) : [];
                        e.target.value = '';
                        if (files.length === 0) return;
                        const added = await onUploadFiles(files.slice(0, Math.max(0, 5 - urls.length)));
                        if (added.length > 0) {
                          setUrls((prev) => [...prev, ...added].slice(0, 5));
                        }
                      }}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {target.receipt_id && target.source_module === 'MUTASI_BARANG' && jenis === 'KELUAR' && (
                <button
                  type="button"
                  onClick={() => setUnlinkWarehouse((v) => !v)}
                  className={`w-full rounded-2xl border-2 p-4 text-left text-sm sm:text-base font-bold flex items-center justify-between gap-3 cursor-pointer ${
                    unlinkWarehouse
                      ? 'border-amber-500 bg-amber-50 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-200'
                  }`}
                >
                  <span>
                    Lepas tautan Nota Gudang ({target.source_entity_no || target.nomor_kuitansi || 'Gudang'}) &amp; kembalikan ke antrean belum bayar
                  </span>
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${
                      unlinkWarehouse ? 'border-amber-600 bg-amber-600 text-white' : 'border-slate-400'
                    }`}
                  >
                    {unlinkWarehouse && <Check className="h-3.5 w-3.5" />}
                  </span>
                </button>
              )}
            </div>
          )}

          {/* KARTU TOPIK: TANGGAL & METODE BAYAR */}
          {activeTopic === 'TANGGAL_METODE' && (
            <div className="space-y-5">
              <div className="space-y-2">
                <div className="text-sm font-bold text-slate-700 dark:text-slate-200">
                  Tanggal Transaksi (bawaan mempertahankan tanggal asli):
                </div>
                <input
                  type="date"
                  value={dateStr}
                  onChange={(e) => setDateStr(e.target.value)}
                  className="w-full rounded-2xl border-2 border-slate-300 bg-white px-4 py-3.5 text-base sm:text-lg font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div className="space-y-2">
                <div className="text-sm font-bold text-slate-700 dark:text-slate-200">
                  Pilih Metode Pembayaran:
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {(['TUNAI', 'TRANSFER', 'GIRO_CEK', 'DOMPET_DIGITAL'] as MetodePembayaran[]).map((pm) => {
                    const active = method === pm;
                    return (
                      <button
                        key={pm}
                        type="button"
                        onClick={() => setMethod(pm)}
                        className={`min-h-[54px] rounded-2xl border-2 px-4 py-3 text-sm sm:text-base font-bold flex items-center justify-center gap-2 cursor-pointer transition-all ${
                          active
                            ? 'border-amber-500 bg-amber-50 text-amber-950 dark:bg-amber-950/50 dark:text-amber-100'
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

          {/* KARTU TERAKHIR: SANDINGAN LAMA -> BARU & KONFIRMASI YA/TIDAK */}
          {isConfirmCard && (
            <div className="space-y-4">
              <div className="rounded-2xl border-2 border-amber-200 bg-amber-50/60 p-5 dark:border-amber-800/80 dark:bg-amber-950/25 space-y-3 text-sm sm:text-base">
                <div className="font-extrabold text-amber-900 dark:text-amber-200">
                  Ringkasan Penggantian (Data Lama → Data Baru):
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl bg-white/80 dark:bg-slate-900/70 p-3.5 border border-slate-200 dark:border-slate-700">
                    <div className="text-xs font-bold uppercase text-slate-400">Sebelumnya (Dinolkan)</div>
                    <div className="text-base font-extrabold font-mono text-slate-600 dark:text-slate-300 line-through mt-0.5">
                      {formatRupiah(target.jumlah_rp)}
                    </div>
                    <div className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
                      {target.kategori_keperluan} · {target.untuk_apa}
                    </div>
                  </div>
                  <div className="rounded-xl bg-white dark:bg-slate-900 p-3.5 border-2 border-amber-400 dark:border-amber-600">
                    <div className="text-xs font-bold uppercase text-amber-700 dark:text-amber-300">
                      Pengganti Baru (Aktif)
                    </div>
                    <div className="text-lg font-extrabold font-mono text-slate-900 dark:text-white mt-0.5">
                      {formatRupiah(amount)}
                    </div>
                    <div className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 mt-1">
                      {category} · {purpose}
                    </div>
                  </div>
                </div>
                <div className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 pt-1">
                  Alasan otomatis: <b>"{finalReason}"</b>
                </div>
              </div>

              {/* Toggle Opsional Catatan Alasan Sendiri */}
              <button
                type="button"
                onClick={() => setCustomReasonEnabled((v) => !v)}
                className={`w-full rounded-2xl border px-4 py-3 text-left text-sm font-bold flex items-center justify-between cursor-pointer ${
                  customReasonEnabled
                    ? 'border-amber-500 bg-amber-50/70 text-amber-900 dark:bg-amber-950/30 dark:text-amber-100'
                    : 'border-dashed border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                <span className="flex items-center gap-2">
                  <PenLine className="h-4 w-4" />
                  <span>Tambahkan catatan alasan khusus</span>
                </span>
                <span className="text-xs uppercase">{customReasonEnabled ? 'Aktif' : 'Opsional'}</span>
              </button>

              {customReasonEnabled && (
                <input
                  type="text"
                  autoFocus
                  value={customReason}
                  onChange={(e) => setCustomReason(e.target.value)}
                  placeholder="Tulis catatan alasan tambahan..."
                  className="w-full rounded-2xl border-2 border-amber-300 bg-white px-4 py-3 text-base text-slate-900 dark:border-amber-700 dark:bg-slate-800 dark:text-white"
                />
              )}
            </div>
          )}
        </div>

        {/* Footer Navigasi Besar */}
        <div className="border-t border-slate-200 bg-slate-50/90 px-6 py-4 sm:px-7 dark:border-slate-800 dark:bg-slate-900/95 flex items-center justify-between gap-3">
          {isFirstCard ? (
            <button
              type="button"
              onClick={onClose}
              className="rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              Tutup
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={() => setStepIdx((s) => Math.max(0, s - 1))}
              className="inline-flex items-center gap-2 rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>{isConfirmCard ? 'Tidak, Periksa Lagi' : 'Kembali'}</span>
            </button>
          )}

          {!isConfirmCard ? (
            <button
              type="button"
              disabled={!canAdvanceFromCurrent || uploading}
              onClick={() => setStepIdx((s) => s + 1)}
              className="inline-flex items-center gap-2 rounded-2xl bg-amber-600 px-6 py-3 text-sm sm:text-base font-extrabold text-white hover:bg-amber-700 disabled:opacity-40 cursor-pointer shadow-sm"
            >
              <span>Lanjut</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting || uploading || amount <= 0}
              onClick={() => void handleSubmitConfirm()}
              className="inline-flex items-center gap-2 rounded-2xl bg-amber-600 px-6 py-3 text-sm sm:text-base font-extrabold text-white hover:bg-amber-700 disabled:opacity-45 cursor-pointer shadow-sm"
            >
              <CheckCircle2 className="h-5 w-5" />
              <span>{submitting ? 'Menyimpan...' : 'Ya, Simpan Pengganti'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 3. KARTU Q/A PELUNASAN / LPJ PANJAR (3 KARTU BESAR BEBAS FORM RUMIT)
// ============================================================================
interface CashLpjQaModalProps {
  target: OpenKasbonItem | null;
  activeRole: ImpersonateRole;
  submitting: boolean;
  uploading: boolean;
  onUploadFiles: (files: File[]) => Promise<string[]>;
  onClose: () => void;
  onConfirm: (input: KasbonSettlementInput) => Promise<void>;
}

export const CashLpjQaModal: React.FC<CashLpjQaModalProps> = ({
  target,
  activeRole,
  submitting,
  uploading,
  onUploadFiles,
  onClose,
  onConfirm,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [spentRp, setSpentRp] = useState<number>(0);
  const [isPartial, setIsPartial] = useState<boolean>(false);
  const [partialReturnRp, setPartialReturnRp] = useState<number>(0);
  const [category, setCategory] = useState<CashOutCategory>('Upah & Konsumsi');
  const [method, setMethod] = useState<MetodePembayaran>('TUNAI');
  const [lpjDate, setLpjDate] = useState<string>(getTodayLocalDate());
  const [urls, setUrls] = useState<string[]>([]);

  useEffect(() => {
    if (!target) return;
    setStep(1);
    setSpentRp(target.sisaTerbukaRp);
    setIsPartial(false);
    setPartialReturnRp(0);
    setCategory((target.kasbonTx.lpj_kategori_riil as CashOutCategory) || 'Upah & Konsumsi');
    setMethod(target.kasbonTx.payment_method || 'TUNAI');
    setLpjDate(getTodayLocalDate());
    setUrls([]);
  }, [target]);

  const previewPlan = useMemo(() => {
    if (!target) return null;
    return planKasbonSettlement({
      kasbonTx: target.kasbonTx,
      realSpentRp: spentRp,
      lpjCategory: category,
      isPartial,
      returnedCashRp: isPartial ? partialReturnRp : 0,
      previousReturnedRp: target.nominalKembaliRp,
      settlementDate: buildOccurredAtIso(lpjDate),
      paymentMethod: method,
      attachmentUrls: urls,
    });
  }, [target, spentRp, category, isPartial, partialReturnRp, lpjDate, method, urls]);

  if (!target) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-3 sm:p-5 overflow-y-auto">
      <div className="flex max-h-[93vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 my-auto">
        <div className="border-b border-slate-200 bg-slate-50/90 px-6 py-4 sm:px-7 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="rounded-xl bg-indigo-600 px-3 py-1 text-xs sm:text-sm font-extrabold text-white">
                Kartu {step} / 3
              </span>
              <span className="rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                {formatRoleLabel(activeRole)}
              </span>
              <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
                {step === 1
                  ? 'Berapa belanja riil dari panjar ini?'
                  : step === 2
                  ? 'Masuk pos biaya apa & bagaimana buktinya?'
                  : 'Simpan pelunasan panjar sekarang?'}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-xl p-2 text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="mt-3.5 grid grid-cols-3 gap-2">
            {[
              { s: 1 as const, label: '1. Realisasi Belanja' },
              { s: 2 as const, label: '2. Pos & Bukti Nota' },
              { s: 3 as const, label: '3. Konfirmasi Ya/Tidak' },
            ].map((it) => (
              <button
                key={it.s}
                type="button"
                onClick={() => setStep(it.s)}
                className={`rounded-xl px-3 py-2 text-left text-xs sm:text-sm font-bold cursor-pointer ${
                  step === it.s
                    ? 'bg-indigo-600 text-white'
                    : it.s < step
                    ? 'bg-indigo-50 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-200'
                    : 'bg-slate-200/70 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                }`}
              >
                {it.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-7 space-y-5">
          {/* Ringkasan Panjar Terbuka */}
          <div className="grid grid-cols-3 gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 text-center dark:border-indigo-800 dark:bg-indigo-950/30">
            <div>
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Panjar Awal</div>
              <div className="text-sm sm:text-base font-mono font-extrabold text-slate-900 dark:text-white mt-0.5">
                {formatRupiah(target.nominalAwalRp)}
              </div>
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Sudah LPJ / Kembali</div>
              <div className="text-sm sm:text-base font-mono font-extrabold text-emerald-700 dark:text-emerald-300 mt-0.5">
                {formatRupiah(target.nominalLpjDanKembaliRp)}
              </div>
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Sisa Dipertanggungjawabkan</div>
              <div className="text-sm sm:text-base font-mono font-extrabold text-indigo-700 dark:text-indigo-300 mt-0.5">
                {formatRupiah(target.sisaTerbukaRp)}
              </div>
            </div>
          </div>

          {step === 1 && (
            <div className="space-y-4">
              {/* Pilihan Pintar 1-Klik */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setIsPartial(false);
                    setSpentRp(target.sisaTerbukaRp);
                  }}
                  className={`rounded-2xl border-2 px-4 py-3.5 text-left text-sm sm:text-base font-bold flex items-center justify-between cursor-pointer ${
                    !isPartial && spentRp === target.sisaTerbukaRp
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-950 dark:bg-indigo-950/50 dark:text-indigo-100'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200'
                  }`}
                >
                  <span>Habis pas sesuai sisa ({formatRupiah(target.sisaTerbukaRp)})</span>
                  {!isPartial && spentRp === target.sisaTerbukaRp && <Check className="h-4 w-4 text-indigo-600" />}
                </button>

                <button
                  type="button"
                  onClick={() => setIsPartial((v) => !v)}
                  className={`rounded-2xl border-2 px-4 py-3.5 text-left text-sm sm:text-base font-bold flex items-center justify-between cursor-pointer ${
                    isPartial
                      ? 'border-amber-500 bg-amber-50 text-amber-950 dark:bg-amber-950/50 dark:text-amber-100'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200'
                  }`}
                >
                  <span>Pelunasan bertahap (mandor masih pegang sisa)</span>
                  {isPartial && <Check className="h-4 w-4 text-amber-600" />}
                </button>
              </div>

              <div className="space-y-2">
                <div className="text-sm font-bold text-slate-700 dark:text-slate-200">
                  Nominal belanja riil sesuai kuitansi (Rp):
                </div>
                <CurrencyInput
                  value={spentRp}
                  onChange={(v) => setSpentRp(v || 0)}
                  inputClassName="px-4 py-4 text-xl sm:text-2xl font-extrabold"
                />
              </div>

              {isPartial && (
                <div className="space-y-2">
                  <div className="text-sm font-bold text-slate-700 dark:text-slate-200">
                    Uang tunai sisa yang disetor sekarang (opsional, Rp):
                  </div>
                  <CurrencyInput
                    value={partialReturnRp}
                    onChange={(v) => setPartialReturnRp(v || 0)}
                    inputClassName="px-4 py-3 text-lg font-bold"
                  />
                </div>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {CASH_OUT_CATEGORIES.filter((c) => c !== 'Panjar / Kasbon').map((cat) => {
                  const active = category === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategory(cat)}
                      className={`min-h-[50px] rounded-2xl border-2 px-3.5 py-3 text-left text-sm font-bold flex items-center justify-between cursor-pointer ${
                        active
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-950 dark:bg-indigo-950/50 dark:text-indigo-100'
                          : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200'
                      }`}
                    >
                      <span>{cat}</span>
                      {active && <Check className="h-4 w-4 text-indigo-600 shrink-0" />}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {(['TUNAI', 'TRANSFER', 'GIRO_CEK', 'DOMPET_DIGITAL'] as MetodePembayaran[]).map((pm) => {
                  const active = method === pm;
                  return (
                    <button
                      key={pm}
                      type="button"
                      onClick={() => setMethod(pm)}
                      className={`rounded-2xl border-2 px-3 py-2.5 text-sm font-bold cursor-pointer ${
                        active
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {PAYMENT_METHOD_LABELS[pm]}
                    </button>
                  );
                })}
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/50 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                    Foto Kuitansi LPJ ({urls.length} berkas)
                  </div>
                  <div className="text-xs text-slate-500">Opsional · dikompresi otomatis</div>
                </div>
                <label className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-indigo-700 cursor-pointer">
                  <Camera className="h-4 w-4" />
                  <span>{uploading ? 'Mengunggah...' : '+ Unggah Kuitansi'}</span>
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    multiple
                    disabled={uploading}
                    onChange={async (e) => {
                      const files = e.target.files ? Array.from(e.target.files) : [];
                      e.target.value = '';
                      if (!files.length) return;
                      const added = await onUploadFiles(files);
                      if (added.length) setUrls((prev) => [...prev, ...added].slice(0, 5));
                    }}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          )}

          {step === 3 && previewPlan && (
            <div className="rounded-2xl border-2 border-emerald-300 bg-emerald-50/70 p-5 dark:border-emerald-800 dark:bg-emerald-950/30 space-y-2.5 text-sm sm:text-base text-emerald-950 dark:text-emerald-100">
              <div className="font-extrabold flex items-center gap-2">
                <ClipboardCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                <span>Perhitungan Otomatis (Bebas Hitung Ganda):</span>
              </div>
              <p className="leading-relaxed">{previewPlan.summaryText}</p>
            </div>
          )}
        </div>

        <div className="border-t border-slate-200 bg-slate-50/90 px-6 py-4 sm:px-7 dark:border-slate-800 dark:bg-slate-900/95 flex items-center justify-between gap-3">
          {step === 1 ? (
            <button
              type="button"
              onClick={onClose}
              className="rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Tutup
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
              className="inline-flex items-center gap-2 rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>{step === 3 ? 'Tidak, Periksa Lagi' : 'Kembali'}</span>
            </button>
          )}

          {step < 3 ? (
            <button
              type="button"
              onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
              className="inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3 text-sm sm:text-base font-extrabold text-white hover:bg-indigo-700 cursor-pointer"
            >
              <span>Lanjut</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting || uploading}
              onClick={() =>
                void onConfirm({
                  kasbonTx: target.kasbonTx,
                  realSpentRp: spentRp,
                  lpjCategory: category,
                  isPartial,
                  returnedCashRp: isPartial ? partialReturnRp : 0,
                  previousReturnedRp: target.nominalKembaliRp,
                  settlementDate: buildOccurredAtIso(lpjDate),
                  paymentMethod: method,
                  attachmentUrls: urls,
                })
              }
              className="inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3 text-sm sm:text-base font-extrabold text-white hover:bg-indigo-700 disabled:opacity-45 cursor-pointer"
            >
              <CheckCircle2 className="h-5 w-5" />
              <span>{submitting ? 'Menyimpan...' : 'Ya, Simpan Pelunasan'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 4. KARTU Q/A LENGKAPI BUKTI KUITANSI KAS (2 KARTU BESAR)
// ============================================================================
interface CashProofQaModalProps {
  targets: MutasiKas[];
  activeRole: ImpersonateRole;
  storeSuggestions: string[];
  albumReceipts?: ProjectReceiptAlbumItem[];
  submitting: boolean;
  uploading: boolean;
  onUploadFiles: (files: File[]) => Promise<string[]>;
  onClose: () => void;
  onConfirm: (params: {
    receiptNo: string;
    storeName: string;
    proofDate: string;
    urls: string[];
    receiptId?: string;
    fileHashes?: string[];
  }) => Promise<void>;
}

export const CashProofQaModal: React.FC<CashProofQaModalProps> = ({
  targets,
  activeRole,
  storeSuggestions,
  albumReceipts = [],
  submitting,
  uploading,
  onUploadFiles,
  onClose,
  onConfirm,
}) => {
  const [step, setStep] = useState<1 | 2>(1);
  const [proofMode, setProofMode] = useState<'UPLOAD' | 'ALBUM'>('UPLOAD');
  const [albumSearch, setAlbumSearch] = useState('');
  const [selectedAlbumReceiptId, setSelectedAlbumReceiptId] = useState<string | undefined>(undefined);
  const [urls, setUrls] = useState<string[]>([]);
  const [uploadedFileHashes, setUploadedFileHashes] = useState<string[]>([]);
  const [dismissedDuplicateId, setDismissedDuplicateId] = useState<string | null>(null);
  const [storeName, setStoreName] = useState('');
  const [receiptNo, setReceiptNo] = useState('');
  const [proofDate, setProofDate] = useState(getTodayLocalDate());

  const activeAlbumReceipts = useMemo(
    () =>
      (albumReceipts || []).filter(
        (item) =>
          !item.is_batal &&
          !item.is_ganti &&
          item.status_verifikasi !== 'BATAL' &&
          item.status_verifikasi !== 'DIGANTI'
      ),
    [albumReceipts]
  );

  const filteredAlbumReceipts = useMemo(() => {
    const q = albumSearch.toLowerCase().trim();
    if (!q) return activeAlbumReceipts;
    return activeAlbumReceipts.filter(
      (item) =>
        item.storeName.toLowerCase().includes(q) ||
        item.receiptNo.toLowerCase().includes(q) ||
        (item.receiptDate && item.receiptDate.toLowerCase().includes(q)) ||
        item.sampleItemNames.some((n) => n.toLowerCase().includes(q))
    );
  }, [activeAlbumReceipts, albumSearch]);

  const duplicateMatch = useMemo(() => {
    if (selectedAlbumReceiptId) return null;
    const match = findDuplicateReceiptMatch(activeAlbumReceipts, {
      fileHashes: uploadedFileHashes,
      referenceNo: receiptNo,
      storeName,
      attachmentUrls: urls,
    });
    if (!match || match.item.id === dismissedDuplicateId) return null;
    return match;
  }, [
    selectedAlbumReceiptId,
    activeAlbumReceipts,
    uploadedFileHashes,
    receiptNo,
    storeName,
    urls,
    dismissedDuplicateId,
  ]);

  useEffect(() => {
    if (targets.length === 0) return;
    const first = targets[0];
    setStep(1);
    setProofMode('UPLOAD');
    setAlbumSearch('');
    setSelectedAlbumReceiptId(first.receipt_id || undefined);
    setUrls(first.lampiran_nota_urls ? [...first.lampiran_nota_urls] : []);
    setUploadedFileHashes([]);
    setDismissedDuplicateId(null);
    setStoreName(first.nama_toko || '');
    setReceiptNo(first.nomor_kuitansi || '');
    setProofDate(toLocalDateInput(first.tanggal));
  }, [targets]);

  const handleSelectAlbumItem = (item: ProjectReceiptAlbumItem) => {
    const resolvedId = item.receiptId || item.id;
    setSelectedAlbumReceiptId(resolvedId);
    setUrls(item.attachmentUrls ? [...item.attachmentUrls] : []);
    setStoreName(item.storeName || '');
    setReceiptNo(item.receiptNo && item.receiptNo !== 'Tanpa No. Seri' ? item.receiptNo : '');
    if (item.receiptDate) setProofDate(item.receiptDate.slice(0, 10));
    setUploadedFileHashes([]);
    setDismissedDuplicateId(null);
  };

  if (targets.length === 0) return null;

  const canSave = urls.length > 0 || receiptNo.trim().length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-3 sm:p-5 overflow-y-auto">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 my-auto">
        <div className="border-b border-slate-200 bg-slate-50/90 px-6 py-4 sm:px-7 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="rounded-xl bg-blue-600 px-3 py-1 text-xs sm:text-sm font-extrabold text-white">
                Kartu {step} / 2
              </span>
              <span className="rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                {formatRoleLabel(activeRole)}
              </span>
              <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
                {step === 1
                  ? `Unggah foto/PDF kuitansi (${targets.length} transaksi)`
                  : 'Dari toko/pihak mana kuitansi ini?'}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-xl p-2 text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-7 space-y-5">
          {step === 1 ? (
            <div className="space-y-4">
              {activeAlbumReceipts.length > 0 && (
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setProofMode('UPLOAD');
                      if (selectedAlbumReceiptId) {
                        setSelectedAlbumReceiptId(undefined);
                      }
                    }}
                    className={`rounded-2xl border px-4 py-3 text-left transition-all cursor-pointer ${
                      proofMode === 'UPLOAD'
                        ? 'border-blue-600 bg-blue-50 text-blue-900 dark:bg-blue-950/50 dark:text-blue-100 ring-2 ring-blue-500/20'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <div className="text-sm font-extrabold">Unggah Berkas Baru</div>
                    <div className="text-[11px] opacity-80 mt-0.5">Foto / PDF kuitansi baru</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setProofMode('ALBUM')}
                    className={`rounded-2xl border px-4 py-3 text-left transition-all cursor-pointer ${
                      proofMode === 'ALBUM'
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-900 dark:bg-indigo-950/50 dark:text-indigo-100 ring-2 ring-indigo-500/20'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <div className="text-sm font-extrabold">
                      Pilih dari Album ({activeAlbumReceipts.length})
                    </div>
                    <div className="text-[11px] opacity-80 mt-0.5">Pakai ulang 1 berkas induk</div>
                  </button>
                </div>
              )}

              {duplicateMatch && (
                <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100 space-y-2">
                  <div className="flex items-start gap-2 font-bold">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      {duplicateMatch.reason} ({duplicateMatch.item.storeName} ·{' '}
                      {duplicateMatch.item.receiptNo})
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        handleSelectAlbumItem(duplicateMatch.item);
                        setProofMode('ALBUM');
                      }}
                      className="rounded-xl bg-amber-600 px-3 py-1.5 font-extrabold text-white hover:bg-amber-700 cursor-pointer"
                    >
                      Pakai Dari Album Ini
                    </button>
                    <button
                      type="button"
                      onClick={() => setDismissedDuplicateId(duplicateMatch.item.id)}
                      className="rounded-xl border border-amber-300 px-3 py-1.5 font-bold hover:bg-amber-100 dark:border-amber-700 dark:hover:bg-amber-900/40 cursor-pointer"
                    >
                      Tetap Lanjutkan
                    </button>
                  </div>
                </div>
              )}

              {proofMode === 'ALBUM' ? (
                <div className="space-y-3">
                  <input
                    type="text"
                    value={albumSearch}
                    onChange={(e) => setAlbumSearch(e.target.value)}
                    placeholder="Cari nama toko, no. kuitansi, atau uraian..."
                    className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                  <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
                    {filteredAlbumReceipts.map((item) => {
                      const itemId = item.receiptId || item.id;
                      const isSelected = selectedAlbumReceiptId === itemId;
                      const firstUrl = item.attachmentUrls?.[0];
                      const isPdf =
                        Boolean(firstUrl) &&
                        (firstUrl.toLowerCase().includes('.pdf') ||
                          firstUrl.startsWith('data:application/pdf'));
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectAlbumItem(item)}
                          className={`w-full rounded-2xl border p-3 text-left transition-all flex items-center gap-3 cursor-pointer ${
                            isSelected
                              ? 'border-indigo-600 bg-indigo-50/80 dark:border-indigo-500 dark:bg-indigo-950/40 ring-2 ring-indigo-500/20'
                              : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/70'
                          }`}
                        >
                          <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-900 flex items-center justify-center">
                            {firstUrl && !isPdf ? (
                              <SignedStorageImage
                                src={firstUrl}
                                alt={item.receiptNo}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <Paperclip className="h-5 w-5 text-slate-400" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                                {item.storeName} · {item.receiptNo}
                              </span>
                              <span className="text-xs font-bold text-indigo-700 dark:text-indigo-300 shrink-0">
                                {formatRupiah(item.totalPhysicalAmount)}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {item.receiptDate ? item.receiptDate.slice(0, 10) : '-'} ·{' '}
                              {item.sampleItemNames[0] || `${item.attachmentUrls.length} berkas`}
                            </div>
                          </div>
                          {isSelected && <CheckCircle2 className="h-5 w-5 text-indigo-600 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <>
                  <label className="flex flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed border-blue-400 bg-blue-50/60 p-8 text-center hover:bg-blue-50 dark:border-blue-700 dark:bg-blue-950/30 cursor-pointer transition-colors">
                    <Camera className="h-10 w-10 text-blue-600 dark:text-blue-400" />
                    <div className="text-base sm:text-lg font-extrabold text-blue-950 dark:text-blue-100">
                      {uploading ? 'Sedang mengunggah berkas...' : 'Sentuh untuk pilih Foto atau PDF Kuitansi'}
                    </div>
                    <div className="text-xs sm:text-sm text-blue-700 dark:text-blue-300">
                      Terunggah saat ini: <b>{urls.length} / 5 lembar</b> · Otomatis tersimpan di Album Kuitansi
                    </div>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      multiple
                      disabled={uploading || urls.length >= 5}
                      onChange={async (e) => {
                        const files = e.target.files ? Array.from(e.target.files) : [];
                        e.target.value = '';
                        if (!files.length) return;
                        const sliceFiles = files.slice(0, Math.max(0, 5 - urls.length));
                        const hashes = await Promise.all(sliceFiles.map((f) => computeFileSha256(f)));
                        const validHashes = hashes.filter(Boolean);
                        if (validHashes.length > 0) {
                          setUploadedFileHashes((prev) =>
                            Array.from(new Set([...prev, ...validHashes]))
                          );
                        }
                        const added = await onUploadFiles(sliceFiles);
                        if (added.length) {
                          setSelectedAlbumReceiptId(undefined);
                          setUrls((prev) => [...prev, ...added].slice(0, 5));
                        }
                      }}
                      className="hidden"
                    />
                  </label>
                  {urls.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {urls.map((u, idx) => (
                        <div
                          key={`${u}-${idx}`}
                          className="relative h-14 w-14 overflow-hidden rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800"
                        >
                          <SignedStorageImage
                            src={u}
                            alt={`Lampiran ${idx + 1}`}
                            className="h-full w-full object-cover"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setUrls((prev) => prev.filter((_, i) => i !== idx));
                              setUploadedFileHashes((prev) => prev.filter((_, i) => i !== idx));
                            }}
                            className="absolute right-0.5 top-0.5 rounded-full bg-slate-900/75 p-0.5 text-white hover:bg-rose-600 cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {storeSuggestions.length > 0 && (
                <div className="space-y-2">
                  <div className="text-sm font-bold text-slate-700 dark:text-slate-200">
                    Pilih cepat toko/pihak dari riwayat proyek:
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {storeSuggestions.slice(0, 6).map((st) => {
                      const active = areEntitiesEquivalent(storeName, st, 'store');
                      return (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setStoreName(active ? '' : st)}
                          className={`rounded-xl border px-3.5 py-2 text-sm font-bold cursor-pointer ${
                            active
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {st}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  onBlur={() => {
                    if (storeName.trim()) {
                      setStoreName(resolveCanonicalEntity(storeName, storeSuggestions, 'store').value);
                    }
                  }}
                  placeholder="Nama toko / penyedia..."
                  className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3.5 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <input
                  type="text"
                  value={receiptNo}
                  onChange={(e) => setReceiptNo(e.target.value)}
                  placeholder="Nomor kuitansi / referensi..."
                  className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3.5 text-base font-mono text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <EntityDuplicateGuardHint
                value={storeName}
                existingPool={storeSuggestions}
                kind="store"
                entityNoun="nama toko / pihak"
                onSelectCanonical={(canonical) => setStoreName(canonical)}
              />
            </div>
          )}
        </div>

        <div className="border-t border-slate-200 bg-slate-50/90 px-6 py-4 sm:px-7 dark:border-slate-800 dark:bg-slate-900/95 flex items-center justify-between gap-3">
          {step === 1 ? (
            <button
              type="button"
              onClick={onClose}
              className="rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Tutup
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setStep(1)}
              className="inline-flex items-center gap-2 rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Kembali</span>
            </button>
          )}

          {step === 1 ? (
            <button
              type="button"
              disabled={uploading}
              onClick={() => setStep(2)}
              className="inline-flex items-center gap-2 rounded-2xl bg-blue-600 px-6 py-3 text-sm sm:text-base font-extrabold text-white hover:bg-blue-700 cursor-pointer"
            >
              <span>Lanjut Detail Bukti</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting || uploading || !canSave}
              onClick={() =>
                void onConfirm({
                  receiptNo,
                  storeName,
                  proofDate,
                  urls,
                  receiptId: selectedAlbumReceiptId,
                  fileHashes: uploadedFileHashes.length > 0 ? uploadedFileHashes : undefined,
                })
              }
              className="inline-flex items-center gap-2 rounded-2xl bg-blue-600 px-6 py-3 text-sm sm:text-base font-extrabold text-white hover:bg-blue-700 disabled:opacity-45 cursor-pointer"
            >
              <Paperclip className="h-4 w-4" />
              <span>{submitting ? 'Menyimpan...' : 'Ya, Simpan Bukti'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 5. KARTU Q/A PEMBATALAN & PENGGANTIAN MUTASI BARANG (SETARA MUTASI DANA)
// ============================================================================
const STOCK_BATAL_REASONS = [
  'Tercatat dua kali (ganda)',
  'Salah pilih barang atau satuan',
  'Barang batal masuk / batal dipakai',
  'Koreksi hasil cek fisik gudang',
] as const;

interface StockBatalQaModalProps {
  target: MutasiBarang | null;
  activeRole: ImpersonateRole;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}

export const StockBatalQaModal: React.FC<StockBatalQaModalProps> = ({
  target,
  activeRole,
  submitting,
  onClose,
  onConfirm,
}) => {
  const [step, setStep] = useState<1 | 2>(1);
  const [selectedReasons, setSelectedReasons] = useState<string[]>(['Tercatat dua kali (ganda)']);
  const [useCustom, setUseCustom] = useState(false);
  const [customText, setCustomText] = useState('');

  useEffect(() => {
    if (!target) return;
    setStep(1);
    setSelectedReasons(['Tercatat dua kali (ganda)']);
    setUseCustom(false);
    setCustomText('');
  }, [target]);

  if (!target) return null;

  const finalReason = composeFinalReason(selectedReasons, customText, useCustom);
  const isReasonValid = finalReason.length >= 5;
  const isIn = target.jenis === 'MASUK';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-3 sm:p-5 overflow-y-auto">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 my-auto">
        <div className="border-b border-slate-200 bg-slate-50/90 px-6 py-4 sm:px-7 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="rounded-xl bg-rose-600 px-3 py-1 text-xs sm:text-sm font-extrabold text-white">
                Kartu {step} / 2
              </span>
              <span className="rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                {formatRoleLabel(activeRole)}
              </span>
              <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
                {step === 1 ? 'Mengapa mutasi barang ini dibatalkan?' : 'Yakin batalkan mutasi barang ini?'}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-xl p-2 text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-7 space-y-5">
          <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:p-5 dark:border-slate-700 dark:bg-slate-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-extrabold ${
                  isIn
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                    : 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300'
                }`}
              >
                Barang {isIn ? 'Masuk Gudang' : 'Keluar / Pakai'}
              </span>
              <div className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white mt-1">
                {target.nama_barang}
              </div>
              <div className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                {formatDateTime(target.tanggal)} · PIC: {target.pic_penerima_penyerah}
              </div>
            </div>
            <div className="text-left sm:text-right shrink-0">
              <div className="text-xl sm:text-2xl font-mono font-extrabold text-slate-900 dark:text-white">
                {target.jumlah.toLocaleString('id-ID')} {target.satuan}
              </div>
              <div className="text-xs font-bold text-rose-600 dark:text-rose-400">Dinolkan dari stok</div>
            </div>
          </div>

          {step === 1 ? (
            <div className="space-y-4">
              <p className="text-sm sm:text-base font-medium text-slate-600 dark:text-slate-300">
                Sentuh satu atau beberapa alasan pembatalan (bisa di-toggle):
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {STOCK_BATAL_REASONS.map((reason) => {
                  const active = selectedReasons.includes(reason);
                  return (
                    <button
                      key={reason}
                      type="button"
                      onClick={() => setSelectedReasons((prev) => toggleArrayItem(prev, reason))}
                      className={`min-h-[56px] rounded-2xl border-2 px-4 py-3.5 text-left text-sm sm:text-base font-bold flex items-center justify-between gap-3 cursor-pointer ${
                        active
                          ? 'border-rose-500 bg-rose-50 text-rose-900 dark:bg-rose-950/50 dark:text-rose-100'
                          : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200'
                      }`}
                    >
                      <span>{reason}</span>
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${
                          active ? 'border-rose-600 bg-rose-600 text-white' : 'border-slate-300'
                        }`}
                      >
                        {active && <Check className="h-3.5 w-3.5" />}
                      </span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setUseCustom((v) => !v)}
                className={`w-full min-h-[52px] rounded-2xl border-2 px-4 py-3 text-left text-sm sm:text-base font-bold flex items-center justify-between cursor-pointer ${
                  useCustom
                    ? 'border-rose-500 bg-rose-50/70 text-rose-900 dark:bg-rose-950/40 dark:text-rose-100'
                    : 'border-dashed border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                <span className="flex items-center gap-2">
                  <PenLine className="h-4 w-4" />
                  <span>Tulis keterangan tambahan sendiri</span>
                </span>
                <span className="text-xs uppercase">{useCustom ? 'Aktif' : 'Opsional'}</span>
              </button>

              {useCustom && (
                <input
                  type="text"
                  autoFocus
                  value={customText}
                  onChange={(e) => setCustomText(e.target.value)}
                  placeholder="Ketik alasan singkat..."
                  className="w-full rounded-2xl border-2 border-rose-300 bg-white px-4 py-3.5 text-base text-slate-900 dark:border-rose-700 dark:bg-slate-800 dark:text-white"
                />
              )}
            </div>
          ) : (
            <div className="rounded-2xl border-2 border-rose-200 bg-rose-50/70 p-5 dark:border-rose-800 dark:bg-rose-950/30 space-y-2 text-sm sm:text-base text-slate-800 dark:text-slate-100">
              <div className="font-extrabold text-rose-800 dark:text-rose-200">
                Dampak otomatis di latar belakang:
              </div>
              <p>
                • {isIn
                  ? `Stok gudang dikurangi kembali ${target.jumlah.toLocaleString('id-ID')} ${target.satuan}.`
                  : `Stok gudang dikembalikan +${target.jumlah.toLocaleString('id-ID')} ${target.satuan}.`}
              </p>
              <p>• Alasan tercatat di riwayat audit: <b>"{finalReason}"</b></p>
            </div>
          )}
        </div>

        <div className="border-t border-slate-200 bg-slate-50/90 px-6 py-4 sm:px-7 dark:border-slate-800 dark:bg-slate-900/95 flex items-center justify-between gap-3">
          {step === 1 ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                disabled={!isReasonValid}
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-2 rounded-2xl bg-rose-600 px-6 py-3 text-sm sm:text-base font-extrabold text-white hover:bg-rose-700 disabled:opacity-40 cursor-pointer"
              >
                <span>Lanjut Konfirmasi</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-2 rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Tidak, Kembali</span>
              </button>
              <button
                type="button"
                disabled={submitting || !isReasonValid}
                onClick={() => void onConfirm(finalReason)}
                className="inline-flex items-center gap-2 rounded-2xl bg-rose-600 px-6 py-3 text-sm sm:text-base font-extrabold text-white hover:bg-rose-700 disabled:opacity-45 cursor-pointer"
              >
                <Ban className="h-4 w-4" />
                <span>{submitting ? 'Membatalkan...' : 'Ya, Batalkan Sekarang'}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 6. KARTU Q/A GANTI MUTASI BARANG (1 PERTANYAAN = 1 KARTU DINAMIS)
// ============================================================================
type StockGantiTopic = 'JUMLAH' | 'HARGA_MEREK' | 'KEPERLUAN' | 'PETUGAS_TANGGAL';

const STOCK_TOPIC_REASON: Record<StockGantiTopic, string> = {
  JUMLAH: 'Koreksi kuantitas fisik sesuai cek gudang',
  HARGA_MEREK: 'Penyesuaian harga satuan nota atau merek aktual',
  KEPERLUAN: 'Perbaikan keterangan peruntukan lapangan',
  PETUGAS_TANGGAL: 'Pembaruan data PIC, tanggal, atau nomor surat jalan',
};

interface StockGantiQaModalProps {
  target: MutasiBarang | null;
  activeRole: ImpersonateRole;
  paidCashDiffWarning: { totalPaidKas: number; projectedTotal: number; diffKas: number } | null;
  qty: number | '';
  setQty: (v: number | '') => void;
  mutationDate: string;
  setMutationDate: (v: string) => void;
  suratJalan: string;
  setSuratJalan: (v: string) => void;
  pic: string;
  setPic: (v: string) => void;
  purpose: string;
  setPurpose: (v: string) => void;
  gantiHargaSatuan: number | '';
  setGantiHargaSatuan: (v: number | '') => void;
  gantiIsHargaBelumDiketahui: boolean;
  setGantiIsHargaBelumDiketahui: (v: boolean) => void;
  gantiIsNotaMenyusul: boolean;
  setGantiIsNotaMenyusul: (v: boolean) => void;
  gantiNamaItemAktual: string;
  setGantiNamaItemAktual: (v: string) => void;
  submitting: boolean;
  onClose: () => void;
  onConfirmWithReason: (reason: string) => Promise<void>;
}

export const StockGantiQaModal: React.FC<StockGantiQaModalProps> = ({
  target,
  activeRole,
  paidCashDiffWarning,
  qty,
  setQty,
  mutationDate,
  setMutationDate,
  suratJalan,
  setSuratJalan,
  pic,
  setPic,
  purpose,
  setPurpose,
  gantiHargaSatuan,
  setGantiHargaSatuan,
  gantiIsHargaBelumDiketahui,
  setGantiIsHargaBelumDiketahui,
  gantiIsNotaMenyusul,
  setGantiIsNotaMenyusul,
  gantiNamaItemAktual,
  setGantiNamaItemAktual,
  submitting,
  onClose,
  onConfirmWithReason,
}) => {
  const [topics, setTopics] = useState<StockGantiTopic[]>(['JUMLAH']);
  const [stepIdx, setStepIdx] = useState(0);
  const [customEnabled, setCustomEnabled] = useState(false);
  const [customReason, setCustomReason] = useState('');

  useEffect(() => {
    if (!target) return;
    setTopics(['JUMLAH']);
    setStepIdx(0);
    setCustomEnabled(false);
    setCustomReason('');
  }, [target]);

  const orderedTopics = useMemo(() => {
    const base: StockGantiTopic[] =
      target?.jenis === 'MASUK'
        ? ['JUMLAH', 'HARGA_MEREK', 'KEPERLUAN', 'PETUGAS_TANGGAL']
        : ['JUMLAH', 'KEPERLUAN', 'PETUGAS_TANGGAL'];
    return base.filter((t) => topics.includes(t));
  }, [topics, target?.jenis]);

  if (!target) return null;

  const totalCards = orderedTopics.length + 2;
  const isFirst = stepIdx === 0;
  const isConfirm = stepIdx === orderedTopics.length + 1;
  const activeTopic = !isFirst && !isConfirm ? orderedTopics[stepIdx - 1] : null;

  const autoReasons = orderedTopics.map((t) => STOCK_TOPIC_REASON[t]);
  const finalReason = composeFinalReason(autoReasons, customReason, customEnabled);

  const question = isFirst
    ? 'Bagian mana pada mutasi barang ini yang ingin dikoreksi?'
    : isConfirm
    ? 'Sudah sesuai koreksi mutasi barang ini?'
    : activeTopic === 'JUMLAH'
    ? `Berapa jumlah (${target.satuan}) yang benar?`
    : activeTopic === 'HARGA_MEREK'
    ? 'Berapa harga satuan riil & apa merek aktualnya?'
    : activeTopic === 'KEPERLUAN'
    ? 'Apa tujuan / keperluan yang benar?'
    : 'Siapa petugas (PIC), tanggal, & surat jalannya?';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-3 sm:p-5 overflow-y-auto">
      <div className="flex max-h-[93vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 my-auto">
        <div className="border-b border-slate-200 bg-slate-50/90 px-6 py-4 sm:px-7 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="rounded-xl bg-amber-600 px-3 py-1 text-xs sm:text-sm font-extrabold text-white">
                Kartu {stepIdx + 1} / {totalCards}
              </span>
              <span className="rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                {formatRoleLabel(activeRole)}
              </span>
              <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
                {question}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-xl p-2 text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-7 space-y-5">
          {paidCashDiffWarning && (
            <div className="rounded-2xl border-2 border-rose-300 bg-rose-50/80 p-4 dark:border-rose-800 dark:bg-rose-950/40 text-sm text-rose-900 dark:text-rose-200 flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-extrabold">
                  Nota ini sudah terbayar di Kas ({formatRupiah(paidCashDiffWarning.totalPaidKas)})
                </div>
                <p className="mt-0.5">
                  Nilai baru ({formatRupiah(paidCashDiffWarning.projectedTotal)}) berselisih{' '}
                  <b>
                    {paidCashDiffWarning.diffKas > 0
                      ? `+${formatRupiah(paidCashDiffWarning.diffKas)} (kurang bayar)`
                      : `${formatRupiah(paidCashDiffWarning.diffKas)} (lebih bayar)`}
                  </b>
                  . Sesuaikan juga di Mutasi Dana bila diperlukan.
                </p>
              </div>
            </div>
          )}

          {isFirst && (
            <div className="space-y-4">
              <p className="text-sm sm:text-base font-medium text-slate-600 dark:text-slate-300">
                Sentuh satu atau beberapa bagian yang ingin diperbaiki pada <b>{target.nama_barang}</b>:
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(
                  [
                    {
                      id: 'JUMLAH' as StockGantiTopic,
                      show: true,
                      title: `Jumlah Fisik (${target.satuan})`,
                      current: `${target.jumlah.toLocaleString('id-ID')} ${target.satuan}`,
                    },
                    {
                      id: 'HARGA_MEREK' as StockGantiTopic,
                      show: target.jenis === 'MASUK',
                      title: 'Harga Satuan atau Merek Aktual',
                      current: target.harga_satuan_beli
                        ? formatRupiah(target.harga_satuan_beli)
                        : 'Belum diisi / Jatah Klien',
                    },
                    {
                      id: 'KEPERLUAN' as StockGantiTopic,
                      show: true,
                      title: 'Tujuan / Keperluan',
                      current: target.tujuan_keperluan || '-',
                    },
                    {
                      id: 'PETUGAS_TANGGAL' as StockGantiTopic,
                      show: true,
                      title: 'PIC, Tanggal, atau Surat Jalan',
                      current: `${target.pic_penerima_penyerah} · ${toLocalDateInput(target.tanggal)}`,
                    },
                  ] as const
                )
                  .filter((x) => x.show)
                  .map((item) => {
                    const active = topics.includes(item.id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setTopics((prev) => toggleArrayItem(prev, item.id))}
                        className={`rounded-2xl border-2 p-4 text-left flex items-start justify-between gap-3 cursor-pointer ${
                          active
                            ? 'border-amber-500 bg-amber-50/80 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100'
                            : 'border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-sm sm:text-base font-extrabold">{item.title}</div>
                          <div className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            Saat ini: {item.current}
                          </div>
                        </div>
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${
                            active ? 'border-amber-600 bg-amber-600 text-white' : 'border-slate-300'
                          }`}
                        >
                          {active && <Check className="h-3.5 w-3.5" />}
                        </span>
                      </button>
                    );
                  })}
              </div>
            </div>
          )}

          {activeTopic === 'JUMLAH' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/50 flex justify-between">
                <span className="text-sm font-semibold text-slate-600 dark:text-slate-300">Jumlah sebelumnya:</span>
                <span className="text-base font-mono font-bold text-slate-900 dark:text-white">
                  {target.jumlah.toLocaleString('id-ID')} {target.satuan}
                </span>
              </div>
              <QuantityInput
                value={qty === '' ? null : qty}
                onChange={(val) => setQty(val ?? 0)}
                placeholder="0"
                inputClassName="px-4 py-4 text-xl sm:text-2xl font-extrabold"
              />
            </div>
          )}

          {activeTopic === 'HARGA_MEREK' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    const next = !gantiIsHargaBelumDiketahui;
                    setGantiIsHargaBelumDiketahui(next);
                    if (next) setGantiIsNotaMenyusul(false);
                  }}
                  className={`rounded-2xl border-2 px-4 py-3 text-left text-sm font-bold flex items-center justify-between cursor-pointer ${
                    gantiIsHargaBelumDiketahui
                      ? 'border-blue-500 bg-blue-50 text-blue-950 dark:bg-blue-950/40 dark:text-blue-100'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200'
                  }`}
                >
                  <span>Harga belum diketahui</span>
                  {gantiIsHargaBelumDiketahui && <Check className="h-4 w-4 text-blue-600" />}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const next = !gantiIsNotaMenyusul;
                    setGantiIsNotaMenyusul(next);
                    if (next) setGantiIsHargaBelumDiketahui(false);
                  }}
                  className={`rounded-2xl border-2 px-4 py-3 text-left text-sm font-bold flex items-center justify-between cursor-pointer ${
                    gantiIsNotaMenyusul
                      ? 'border-amber-500 bg-amber-50 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200'
                  }`}
                >
                  <span>Nota menyusul</span>
                  {gantiIsNotaMenyusul && <Check className="h-4 w-4 text-amber-600" />}
                </button>
              </div>

              {!gantiIsHargaBelumDiketahui && !gantiIsNotaMenyusul && (
                <CurrencyInput
                  value={Number(gantiHargaSatuan) || null}
                  onChange={(val) => setGantiHargaSatuan(val || '')}
                  placeholder="Harga beli per satuan (Rp)"
                  inputClassName="px-4 py-3.5 text-lg font-extrabold"
                />
              )}

              <input
                type="text"
                value={gantiNamaItemAktual}
                onChange={(e) => setGantiNamaItemAktual(e.target.value)}
                placeholder="Merek / tipe aktual barang yang tiba (opsional)..."
                className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3.5 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          )}

          {activeTopic === 'KEPERLUAN' && (
            <textarea
              rows={3}
              autoFocus
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder="Tulis peruntukan / area kerja..."
              className="w-full rounded-2xl border-2 border-slate-300 bg-white p-4 text-base sm:text-lg font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          )}

          {activeTopic === 'PETUGAS_TANGGAL' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <div className="text-sm font-bold text-slate-700 dark:text-slate-200">Petugas (PIC)</div>
                <input
                  type="text"
                  value={pic}
                  onChange={(e) => setPic(e.target.value)}
                  className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div className="space-y-1.5">
                <div className="text-sm font-bold text-slate-700 dark:text-slate-200">Tanggal</div>
                <input
                  type="date"
                  value={mutationDate}
                  onChange={(e) => setMutationDate(e.target.value)}
                  className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div className="space-y-1.5">
                <div className="text-sm font-bold text-slate-700 dark:text-slate-200">No. Surat Jalan</div>
                <input
                  type="text"
                  value={suratJalan}
                  onChange={(e) => setSuratJalan(e.target.value)}
                  placeholder="Opsional"
                  className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base font-mono text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
            </div>
          )}

          {isConfirm && (
            <div className="space-y-4">
              <div className="rounded-2xl border-2 border-amber-200 bg-amber-50/60 p-5 dark:border-amber-800 dark:bg-amber-950/30 space-y-2 text-sm sm:text-base">
                <div className="font-extrabold text-amber-900 dark:text-amber-200">
                  Ringkasan Penggantian ({target.nama_barang}):
                </div>
                <p>
                  • Jumlah: <b>{target.jumlah.toLocaleString('id-ID')} {target.satuan}</b> →{' '}
                  <b>{Number(qty || 0).toLocaleString('id-ID')} {target.satuan}</b>
                </p>
                <p>• Keperluan: <b>{purpose || '-'}</b></p>
                <p>• Alasan tercatat: <b>"{finalReason}"</b></p>
              </div>

              <button
                type="button"
                onClick={() => setCustomEnabled((v) => !v)}
                className={`w-full rounded-2xl border px-4 py-3 text-left text-sm font-bold flex items-center justify-between cursor-pointer ${
                  customEnabled
                    ? 'border-amber-500 bg-amber-50/70 text-amber-900 dark:bg-amber-950/30 dark:text-amber-100'
                    : 'border-dashed border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                <span className="flex items-center gap-2">
                  <PenLine className="h-4 w-4" />
                  <span>Tambahkan catatan alasan khusus</span>
                </span>
                <span className="text-xs uppercase">{customEnabled ? 'Aktif' : 'Opsional'}</span>
              </button>

              {customEnabled && (
                <input
                  type="text"
                  autoFocus
                  value={customReason}
                  onChange={(e) => setCustomReason(e.target.value)}
                  placeholder="Tulis catatan alasan tambahan..."
                  className="w-full rounded-2xl border-2 border-amber-300 bg-white px-4 py-3 text-base text-slate-900 dark:border-amber-700 dark:bg-slate-800 dark:text-white"
                />
              )}
            </div>
          )}
        </div>

        <div className="border-t border-slate-200 bg-slate-50/90 px-6 py-4 sm:px-7 dark:border-slate-800 dark:bg-slate-900/95 flex items-center justify-between gap-3">
          {isFirst ? (
            <button
              type="button"
              onClick={onClose}
              className="rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Tutup
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={() => setStepIdx((s) => Math.max(0, s - 1))}
              className="inline-flex items-center gap-2 rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>{isConfirm ? 'Tidak, Periksa Lagi' : 'Kembali'}</span>
            </button>
          )}

          {!isConfirm ? (
            <button
              type="button"
              disabled={
                (isFirst && orderedTopics.length === 0) ||
                (activeTopic === 'JUMLAH' && Number(qty || 0) <= 0)
              }
              onClick={() => setStepIdx((s) => s + 1)}
              className="inline-flex items-center gap-2 rounded-2xl bg-amber-600 px-6 py-3 text-sm sm:text-base font-extrabold text-white hover:bg-amber-700 disabled:opacity-40 cursor-pointer"
            >
              <span>Lanjut</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting || Number(qty || 0) <= 0}
              onClick={() =>
                void onConfirmWithReason(
                  finalReason.length >= 5 ? finalReason : 'Koreksi mutasi stok gudang'
                )
              }
              className="inline-flex items-center gap-2 rounded-2xl bg-amber-600 px-6 py-3 text-sm sm:text-base font-extrabold text-white hover:bg-amber-700 disabled:opacity-45 cursor-pointer"
            >
              <CheckCircle2 className="h-5 w-5" />
              <span>{submitting ? 'Menyimpan...' : 'Ya, Simpan Pengganti'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 7. KARTU Q/A BATAL & GANTI DOKUMEN RESMI (BERITA ACARA KAS / GUDANG)
// ============================================================================
const DOC_BATAL_REASONS = [
  'Ada pembaruan transaksi terbaru',
  'Dokumen diterbitkan ganda',
  'Periode atau judul perlu diganti',
  'Koreksi sebelum pengesahan pimpinan',
] as const;

export const OfficialDocBatalQaModal: React.FC<{
  isOpen: boolean;
  docLabel: string;
  activeRole: ImpersonateRole;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}> = ({ isOpen, docLabel, activeRole, submitting, onClose, onConfirm }) => {
  const [selected, setSelected] = useState<string[]>(['Ada pembaruan transaksi terbaru']);
  const [useCustom, setUseCustom] = useState(false);
  const [customText, setCustomText] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setSelected(['Ada pembaruan transaksi terbaru']);
    setUseCustom(false);
    setCustomText('');
  }, [isOpen]);

  if (!isOpen) return null;
  const finalReason = composeFinalReason(selected, customText, useCustom);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-3 sm:p-5 overflow-y-auto">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 my-auto">
        <div className="border-b border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-900 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="rounded-xl bg-rose-600 px-3 py-1 text-xs font-extrabold text-white">
              {formatRoleLabel(activeRole)}
            </span>
            <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
              Mengapa {docLabel} dibatalkan?
            </h2>
          </div>
          <button type="button" onClick={onClose} className="p-2 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {DOC_BATAL_REASONS.map((r) => {
              const active = selected.includes(r);
              return (
                <button
                  key={r}
                  type="button"
                  onClick={() => setSelected((prev) => toggleArrayItem(prev, r))}
                  className={`min-h-[54px] rounded-2xl border-2 px-4 py-3 text-left text-sm sm:text-base font-bold flex items-center justify-between gap-2 cursor-pointer ${
                    active
                      ? 'border-rose-500 bg-rose-50 text-rose-900 dark:bg-rose-950/50 dark:text-rose-100'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200'
                  }`}
                >
                  <span>{r}</span>
                  {active && <Check className="h-4 w-4 text-rose-600 shrink-0" />}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setUseCustom((v) => !v)}
            className="w-full rounded-2xl border border-dashed border-slate-300 px-4 py-3 text-left text-sm font-bold text-slate-600 dark:border-slate-700 dark:text-slate-300 flex items-center justify-between cursor-pointer"
          >
            <span>+ Tulis alasan sendiri</span>
            <span className="text-xs uppercase">{useCustom ? 'Aktif' : 'Opsional'}</span>
          </button>

          {useCustom && (
            <input
              type="text"
              autoFocus
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
              placeholder="Tulis alasan singkat..."
              className="w-full rounded-2xl border-2 border-rose-300 bg-white px-4 py-3 text-base text-slate-900 dark:border-rose-700 dark:bg-slate-800 dark:text-white"
            />
          )}
        </div>

        <div className="border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-900 flex justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Tutup
          </button>
          <button
            type="button"
            disabled={submitting || finalReason.length < 5}
            onClick={() => void onConfirm(finalReason)}
            className="rounded-2xl bg-rose-600 px-6 py-3 text-sm sm:text-base font-extrabold text-white hover:bg-rose-700 disabled:opacity-45 cursor-pointer"
          >
            {submitting ? 'Membatalkan...' : 'Ya, Batalkan Dokumen'}
          </button>
        </div>
      </div>
    </div>
  );
};

export const OfficialDocGantiQaModal: React.FC<{
  isOpen: boolean;
  docLabel: string;
  activeRole: ImpersonateRole;
  title: string;
  setTitle: (v: string) => void;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}> = ({ isOpen, docLabel, activeRole, title, setTitle, submitting, onClose, onConfirm }) => {
  const [step, setStep] = useState<1 | 2>(1);
  const [selected, setSelected] = useState<string[]>(['Pembaruan rekapitulasi setelah revisi data']);

  useEffect(() => {
    if (!isOpen) return;
    setStep(1);
    setSelected(['Pembaruan rekapitulasi setelah revisi data']);
  }, [isOpen]);

  if (!isOpen) return null;
  const finalReason = selected.join('; ') || 'Pembaruan rekapitulasi dokumen resmi';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-3 sm:p-5 overflow-y-auto">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 my-auto">
        <div className="border-b border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-900 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="rounded-xl bg-amber-600 px-3 py-1 text-xs font-extrabold text-white">
              Kartu {step} / 2 · {formatRoleLabel(activeRole)}
            </span>
            <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
              {step === 1 ? `Mengapa ${docLabel} diganti?` : 'Apa judul dokumen penggantinya?'}
            </h2>
          </div>
          <button type="button" onClick={onClose} className="p-2 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto">
          {step === 1 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                'Pembaruan rekapitulasi setelah revisi data',
                'Penyesuaian judul atau periode laporan',
                'Penambahan transaksi susulan terbaru',
                'Koreksi dari pemeriksa / pengawas',
              ].map((r) => {
                const active = selected.includes(r);
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setSelected((prev) => toggleArrayItem(prev, r))}
                    className={`min-h-[54px] rounded-2xl border-2 px-4 py-3 text-left text-sm sm:text-base font-bold flex items-center justify-between gap-2 cursor-pointer ${
                      active
                        ? 'border-amber-500 bg-amber-50 text-amber-950 dark:bg-amber-950/50 dark:text-amber-100'
                        : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200'
                    }`}
                  >
                    <span>{r}</span>
                    {active && <Check className="h-4 w-4 text-amber-600 shrink-0" />}
                  </button>
                );
              })}
            </div>
          ) : (
            <input
              type="text"
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-2xl border-2 border-amber-400 bg-white px-4 py-4 text-base sm:text-lg font-bold text-slate-900 dark:bg-slate-800 dark:text-white"
            />
          )}
        </div>

        <div className="border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-900 flex justify-between gap-3">
          {step === 1 ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                disabled={selected.length === 0}
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-2 rounded-2xl bg-amber-600 px-6 py-3 text-sm sm:text-base font-extrabold text-white hover:bg-amber-700 disabled:opacity-40 cursor-pointer"
              >
                <span>Lanjut Judul Baru</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-2 rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Kembali</span>
              </button>
              <button
                type="button"
                disabled={submitting || !title.trim()}
                onClick={() => void onConfirm(finalReason)}
                className="rounded-2xl bg-amber-600 px-6 py-3 text-sm sm:text-base font-extrabold text-white hover:bg-amber-700 disabled:opacity-45 cursor-pointer"
              >
                {submitting ? 'Menerbitkan...' : 'Ya, Terbitkan Pengganti'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export interface BatchBatalQaItemSummary {
  id: string;
  label: string;
  jenis: 'MASUK' | 'KELUAR';
  detail?: string;
}

interface BatchBatalQaModalProps {
  isOpen: boolean;
  mode: 'STOCK' | 'CASH';
  items: BatchBatalQaItemSummary[];
  activeRole: ImpersonateRole;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}

const BATCH_BATAL_REASON_PRESETS: Record<'STOCK' | 'CASH', string[]> = {
  STOCK: [
    'Salah input massal / ganda',
    'Salah pilih pos BOQ atau tanggal',
    'Pencatatan paralel keliru',
    'Transaksi batal di lapangan',
  ],
  CASH: [
    'Salah input massal / ganda',
    'Salah nominal atau kategori kas',
    'Transaksi batal dilaksanakan',
    'Koreksi pencatatan batch kas',
  ],
};

export const BatchBatalQaModal: React.FC<BatchBatalQaModalProps> = ({
  isOpen,
  mode,
  items,
  activeRole,
  submitting,
  onClose,
  onConfirm,
}) => {
  const [step, setStep] = useState<1 | 2>(1);
  const [selectedReasons, setSelectedReasons] = useState<string[]>([BATCH_BATAL_REASON_PRESETS[mode][0]]);
  const [useCustom, setUseCustom] = useState(false);
  const [customText, setCustomText] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setStep(1);
    setSelectedReasons([BATCH_BATAL_REASON_PRESETS[mode][0]]);
    setUseCustom(false);
    setCustomText('');
  }, [isOpen, mode]);

  if (!isOpen || items.length === 0) return null;

  const finalReason = composeFinalReason(selectedReasons, customText, useCustom);
  const isReasonValid = finalReason.length >= 5;
  const inCount = items.filter((i) => i.jenis === 'MASUK').length;
  const outCount = items.filter((i) => i.jenis === 'KELUAR').length;
  const entityLabel = mode === 'STOCK' ? 'mutasi barang' : 'transaksi kas';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-3 sm:p-5 overflow-y-auto">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 my-auto">
        <div className="border-b border-slate-200 bg-slate-50/90 px-6 py-4 sm:px-7 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="rounded-xl bg-rose-600 px-3 py-1 text-xs sm:text-sm font-extrabold text-white">
                Kartu {step} / 2
              </span>
              <span className="rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                {formatRoleLabel(activeRole)}
              </span>
              <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
                {step === 1
                  ? `Mengapa ${items.length} ${entityLabel} ini dibatalkan?`
                  : `Yakin batalkan ${items.length} ${entityLabel} sekaligus?`}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-xl p-2 text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-7 space-y-5">
          <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-700 dark:bg-slate-800/60 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                {items.length} Baris Terpilih untuk Dinolkan
              </span>
              <div className="flex items-center gap-1.5 text-[11px] font-bold">
                {inCount > 0 && (
                  <span className="rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 px-2.5 py-0.5">
                    {inCount} Masuk
                  </span>
                )}
                {outCount > 0 && (
                  <span className="rounded-full bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 px-2.5 py-0.5">
                    {outCount} Keluar
                  </span>
                )}
              </div>
            </div>
            <div className="max-h-32 overflow-y-auto space-y-1 text-xs text-slate-700 dark:text-slate-300 pr-1">
              {items.slice(0, 8).map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-2 py-0.5 border-b border-slate-200/60 dark:border-slate-700/60 last:border-0">
                  <span className="font-semibold truncate">{item.label}</span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                    {item.detail || item.jenis}
                  </span>
                </div>
              ))}
              {items.length > 8 && (
                <div className="text-[11px] font-semibold text-slate-500 pt-1">
                  ...dan {items.length - 8} baris lainnya.
                </div>
              )}
            </div>
          </div>

          {step === 1 ? (
            <div className="space-y-3">
              <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                Pilih satu atau lebih alasan pembatalan (bisa di-toggle):
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {BATCH_BATAL_REASON_PRESETS[mode].map((preset) => {
                  const active = selectedReasons.includes(preset);
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        setSelectedReasons((prev) =>
                          prev.includes(preset) ? prev.filter((r) => r !== preset) : [...prev, preset]
                        )
                      }
                      className={`text-left px-4 py-3 rounded-2xl border-2 text-sm font-bold transition-all cursor-pointer ${
                        active
                          ? 'border-rose-500 bg-rose-50 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200 shadow-xs'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setUseCustom((prev) => !prev)}
                className={`w-full text-left px-4 py-3 rounded-2xl border-2 text-sm font-bold transition-all cursor-pointer ${
                  useCustom
                    ? 'border-blue-500 bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-200'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                }`}
              >
                {useCustom ? '✓ Tambah Catatan Khusus' : '+ Tambah Catatan Khusus (Opsional)'}
              </button>

              {useCustom && (
                <textarea
                  rows={2}
                  value={customText}
                  onChange={(e) => setCustomText(e.target.value)}
                  placeholder="Tuliskan alasan singkat pembatalan massal..."
                  className="w-full rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-3 text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-rose-500/30"
                />
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded-2xl border border-rose-200 bg-rose-50/80 p-4 dark:border-rose-900 dark:bg-rose-950/40 text-sm text-rose-900 dark:text-rose-200 space-y-1.5">
                <div className="font-extrabold">Dampak Otomatis Sistem:</div>
                <p>
                  {mode === 'STOCK'
                    ? 'Semua baris terpilih akan dinolkan (status BATAL), stok gudang & pemakaian pos BOQ disesuaikan otomatis, dan jejak audit tetap tersimpan.'
                    : 'Semua baris terpilih akan dinolkan (status BATAL), saldo kas berjalan dihitung ulang otomatis, dan jejak audit tetap tersimpan.'}
                </p>
                <div className="pt-1 text-xs font-semibold">
                  Alasan tercatat: <span className="underline">{finalReason}</span>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="border-t border-slate-200 bg-slate-50 px-6 py-4 sm:px-7 dark:border-slate-800 dark:bg-slate-900/95 flex items-center justify-between gap-3">
          {step === 1 ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                disabled={!isReasonValid}
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-2 rounded-2xl bg-rose-600 px-6 py-3 text-sm sm:text-base font-extrabold text-white hover:bg-rose-700 disabled:opacity-40 cursor-pointer"
              >
                <span>Lanjut Konfirmasi</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setStep(1)}
                disabled={submitting}
                className="inline-flex items-center gap-2 rounded-2xl border border-slate-300 px-5 py-3 text-sm sm:text-base font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Kembali</span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void onConfirm(finalReason)}
                className="rounded-2xl bg-rose-600 px-6 py-3 text-sm sm:text-base font-extrabold text-white hover:bg-rose-700 disabled:opacity-45 cursor-pointer"
              >
                {submitting ? 'Membatalkan...' : `Ya, Batalkan ${items.length} Baris`}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
