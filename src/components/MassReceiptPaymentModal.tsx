import React, { useEffect, useMemo, useState } from 'react';
import { getLocalDateIso } from '../lib/dailyProgressEngine';
import {
  X,
  Wallet,
  CheckCircle2,
  AlertCircle,
  Calendar,
  User,
  CreditCard,
  ArrowUpRight,
  PlusCircle,
  Loader2,
  Receipt,
  Paperclip,
  ArrowLeft,
  ArrowRight,
} from 'lucide-react';
import { MetodePembayaran, MutasiKas } from '../types';
import { UnreconciledStockReceiptItem } from '../lib/cashflowEngine';
import {
  buildBatchReceiptCashPayloads,
  evaluateBatchReceiptPayment,
} from '../lib/massActionEngine';
import { formatDateTime, formatRoleLabel, formatRupiah } from '../lib/formatters';
import { useApp } from '../context/AppContext';
import {
  areEntitiesEquivalent,
  deduplicateEntities,
  resolveCanonicalEntity,
} from '../lib/entityDeduplication';
import { EntityDuplicateGuardHint } from './EntityDuplicateGuardHint';

export interface MassReceiptPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedReceipts: UnreconciledStockReceiptItem[];
  currentCashBalanceRp: number;
  defaultPicName: string;
  onSubmitCash: (
    cash: Omit<MutasiKas, 'id' | 'saldo_setelah'>
  ) => Promise<{ success: boolean; message: string }>;
  onOpenTopUpCash: (shortfallRp: number) => void;
  onSuccessNotice: (message: string) => void;
  onComplete: () => void;
}

export const MassReceiptPaymentModal: React.FC<MassReceiptPaymentModalProps> = ({
  isOpen,
  onClose,
  selectedReceipts,
  currentCashBalanceRp,
  defaultPicName,
  onSubmitCash,
  onOpenTopUpCash,
  onSuccessNotice,
  onComplete,
}) => {
  const { activeRole, cashMutations, stockMutations } = useApp();
  const [qaStep, setQaStep] = useState<1 | 2 | 3>(1);
  const [tanggal, setTanggal] = useState<string>(() => getLocalDateIso());
  const [pic, setPic] = useState<string>(defaultPicName || '');
  const [paymentMethod, setPaymentMethod] = useState<MetodePembayaran>('TRANSFER');
  const [catatan, setCatatan] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [progressText, setProgressText] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');

  useEffect(() => {
    if (!isOpen) return;
    setQaStep(1);
    setTanggal(getLocalDateIso());
    setPic(defaultPicName || '');
    setPaymentMethod('TRANSFER');
    setCatatan('');
    setErrorMessage('');
    setProgressText('');
    setIsSubmitting(false);
  }, [isOpen, defaultPicName]);

  const evalPay = useMemo(
    () => evaluateBatchReceiptPayment(selectedReceipts, currentCashBalanceRp),
    [selectedReceipts, currentCashBalanceRp]
  );

  const suggestedCashiers = useMemo(() => {
    return deduplicateEntities(
      [
        defaultPicName,
        ...(cashMutations || []).map((c) => c.pic),
        ...(stockMutations || []).map((m) => m.pic_penerima_penyerah),
      ],
      'person',
      { limit: 6 }
    );
  }, [defaultPicName, cashMutations, stockMutations]);

  if (!isOpen) return null;

  const handleNextQaStep = () => {
    setErrorMessage('');
    if (qaStep === 1) {
      if (evalPay.payableReceipts.length === 0) {
        setErrorMessage('Belum ada nota bernominal > Rp 0 yang dapat dibayar.');
        return;
      }
      setQaStep(2);
      return;
    }
    if (qaStep === 2) {
      if (!tanggal) {
        setErrorMessage('Tanggal pembayaran wajib diisi.');
        return;
      }
      if (!pic.trim()) {
        setErrorMessage('Nama kasir / pembayar wajib diisi.');
        return;
      }
      setQaStep(3);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (evalPay.primaryAction === 'ISI_KAS_DULU') {
      onClose();
      onOpenTopUpCash(evalPay.shortfallRp);
      return;
    }

    if (qaStep < 3) {
      handleNextQaStep();
      return;
    }

    // AUD-72: Gunakan T12:00:00 agar tanggal transaksi dini hari tidak bergeser mundur 1 hari di UTC
    const occurredIso = tanggal
      ? new Date(`${tanggal.slice(0, 10)}T12:00:00`).toISOString()
      : new Date().toISOString();

    const built = buildBatchReceiptCashPayloads(selectedReceipts, currentCashBalanceRp, {
      tanggalIso: occurredIso,
      pic,
      paymentMethod,
      catatan,
    });

    if (!built.valid) {
      setErrorMessage(built.error || 'Periksa kembali data pembayaran massal.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage('');
    let paidCount = 0;
    const failedList: string[] = [];

    try {
      for (let i = 0; i < built.payloads.length; i++) {
        const payload = built.payloads[i];
        setProgressText(
          `Melunasi nota ${i + 1} dari ${built.payloads.length}: ${payload.nomor_kuitansi || payload.nama_toko}...`
        );
        const res = await onSubmitCash(payload);
        if (res.success) {
          paidCount++;
        } else {
          failedList.push(`${payload.nomor_kuitansi || payload.nama_toko} (${res.message})`);
        }
      }

      if (failedList.length === 0) {
        onSuccessNotice(
          `${paidCount} nota gudang senilai ${formatRupiah(built.totalAmountRp)} berhasil dibayar & terekonsiliasi di buku kas.`
        );
        onComplete();
        onClose();
      } else if (paidCount > 0) {
        onSuccessNotice(
          `${paidCount} nota lunas, namun ${failedList.length} nota gagal: ${failedList.join('; ')}`
        );
        onComplete();
        setErrorMessage(`Sebagian nota gagal dibayar: ${failedList.join('; ')}`);
      } else {
        setErrorMessage(`Pembayaran massal gagal: ${failedList.join('; ')}`);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Terjadi kesalahan saat melunasi nota massal.');
    } finally {
      setIsSubmitting(false);
      setProgressText('');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mass-receipt-pay-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/80 backdrop-blur-xs overflow-y-auto"
    >
      <div className="w-full max-w-3xl rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden my-auto flex flex-col max-h-[92vh] animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-800 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-rose-500/20 text-rose-300 flex items-center justify-center shrink-0">
              <Wallet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 id="mass-receipt-pay-title" className="text-base sm:text-lg font-extrabold truncate">
                  Bayar Banyak Nota Sekaligus
                </h2>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-white/15 border border-white/20">
                  {formatRoleLabel(activeRole)}
                </span>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-white/15 border border-white/20">
                  {evalPay.selectedCount} Nota · {evalPay.uniqueStores.length} Toko
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-300 mt-0.5">
                Setiap nota otomatis tertaut ke bukti gudang dan berubah menjadi Terbayar Kas.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="p-2 rounded-2xl text-white/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-40"
            title="Tutup"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-5 sm:p-6 overflow-y-auto space-y-5">
            {/* Indikator Langkah QA Cards Interaktif */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="text-rose-700 dark:text-rose-300">
                  Kartu {qaStep} dari 3 —{' '}
                  {qaStep === 1
                    ? 'Cek Daftar Nota & Saldo Kas'
                    : qaStep === 2
                    ? 'Tanggal, Metode & Kasir'
                    : 'Konfirmasi Akhir Ya / Tidak'}
                </span>
                <span className="text-slate-400">{Math.round((qaStep / 3) * 100)}%</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {([1, 2, 3] as const).map((stepNum) => (
                  <button
                    key={stepNum}
                    type="button"
                    onClick={() => {
                      if (stepNum <= qaStep) setQaStep(stepNum);
                    }}
                    className={`h-2.5 rounded-full transition-colors cursor-pointer ${
                      stepNum <= qaStep
                        ? 'bg-rose-600 dark:bg-rose-400'
                        : 'bg-slate-200 dark:bg-slate-800'
                    }`}
                  />
                ))}
              </div>
            </div>

            {/* KARTU 1: CEK DAFTAR NOTA & SALDO KAS */}
            {qaStep === 1 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-xl font-extrabold text-slate-900 dark:text-white">
                  Apakah daftar nota dan kecukupan saldo kas sudah sesuai?
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
                  Periksa total tagihan terhadap saldo kas aktif sebelum menentukan detail pembayaran.
                </p>
              </div>

              {/* Ringkasan Saldo vs Total Tagihan */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Saldo Kas Saat Ini
                  </div>
                  <div className="text-sm font-mono font-extrabold text-slate-900 dark:text-white mt-0.5">
                    {formatRupiah(evalPay.currentBalanceRp)}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-rose-50/70 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                    Total {evalPay.selectedCount} Nota
                  </div>
                  <div className="text-sm font-mono font-extrabold text-rose-700 dark:text-rose-300 mt-0.5">
                    {formatRupiah(evalPay.totalAmountRp)}
                  </div>
                </div>

                <div
                  className={`p-3 rounded-xl border ${
                    evalPay.isBalanceSufficient
                      ? 'bg-emerald-50/70 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70'
                      : 'bg-amber-50/80 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800/70'
                  }`}
                >
                  <div
                    className={`text-[10px] font-bold uppercase tracking-wider ${
                      evalPay.isBalanceSufficient
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {evalPay.isBalanceSufficient ? 'Proyeksi Sisa Saldo' : 'Kekurangan Kas'}
                  </div>
                  <div
                    className={`text-sm font-mono font-extrabold mt-0.5 ${
                      evalPay.isBalanceSufficient
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-amber-800 dark:text-amber-200'
                    }`}
                  >
                    {evalPay.isBalanceSufficient
                      ? formatRupiah(evalPay.projectedBalanceAfterRp)
                      : `-${formatRupiah(evalPay.shortfallRp)}`}
                  </div>
                </div>
              </div>

              {/* Info nota Rp 0 (harga menyusul) yang otomatis dilewati */}
              {evalPay.skippedZeroAmountCount > 0 && (
                <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-xs text-blue-900 dark:text-blue-200 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" />
                  <span>
                    <strong>{evalPay.skippedZeroAmountCount} nota</strong> bernominal <strong>Rp 0 (harga menyusul)</strong> otomatis dilewati — lengkapi harga nota terlebih dahulu di modul Gudang sebelum dibayar.
                  </span>
                </div>
              )}

              {/* Peringatan Saldo Tidak Cukup */}
              {!evalPay.isBalanceSufficient && evalPay.selectedCount > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <div>
                    Saldo kas proyek belum mencukupi untuk melunasi seluruh nota terpilih (kurang{' '}
                    <strong className="font-mono">{formatRupiah(evalPay.shortfallRp)}</strong>). Klik{' '}
                    <strong>Isi Kas Dulu</strong> di bawah agar nominal pengisian kas langsung terisi otomatis.
                  </div>
                </div>
              )}

              {/* Rincian Nota Terpilih */}
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-100">
                  <Receipt className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>Daftar Nota yang Akan Dilunasi</span>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800 max-h-56 overflow-y-auto">
                  {evalPay.payableReceipts.map((rc) => (
                    <div
                      key={rc.key}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                          <span>{rc.storeName}</span>
                          <span className="font-mono text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                            · No. {rc.receiptNo}
                          </span>
                          {rc.isTalangan && (
                            <span className="px-1.5 py-0.2 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-200 text-[10px] font-bold">
                              Talangan Klien
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
                          {rc.itemSummary}
                        </div>
                        <div className="text-[10px] text-slate-400 flex items-center gap-2 mt-0.5">
                          <span>{formatDateTime(rc.receiptDate).split(',')[0]}</span>
                          <span>·</span>
                          <span>
                            {rc.attachmentUrls.length > 0 ? (
                              <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400 font-semibold">
                                <Paperclip className="w-2.5 h-2.5" />
                                {rc.attachmentUrls.length} Lampiran
                              </span>
                            ) : (
                              'Bukti Menyusul'
                            )}
                          </span>
                        </div>
                      </div>
                      <div className="font-mono font-extrabold text-rose-700 dark:text-rose-300 whitespace-nowrap shrink-0">
                        {formatRupiah(rc.totalAmountRp)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            )}

            {/* KARTU 2: TANGGAL, METODE & KASIR */}
            {qaStep === 2 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-xl font-extrabold text-slate-900 dark:text-white">
                  Kapan dan melalui metode apa nota-nota ini dibayarkan?
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
                  Klik pilihan metode dan nama kasir untuk seluruh {evalPay.selectedCount} nota terpilih.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {([
                  { value: 'TRANSFER' as MetodePembayaran, label: 'Transfer Bank / Rekening', desc: 'Pembayaran non-tunai lewat rekening proyek' },
                  { value: 'TUNAI' as MetodePembayaran, label: 'Tunai Kas Lapangan', desc: 'Pembayaran langsung dari uang kas fisik' },
                ]).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setPaymentMethod(opt.value)}
                    className={`p-4 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                      paymentMethod === opt.value
                        ? 'border-rose-500 bg-rose-50/70 dark:bg-rose-950/40'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-300'
                    }`}
                  >
                    <div className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                      <CreditCard className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                      <span>{opt.label}</span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">{opt.desc}</div>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80">
                <div>
                  <label className="flex items-center gap-1.5 text-sm font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                    <Calendar className="w-4 h-4 text-slate-400" />
                    Tanggal Bayar *
                  </label>
                  <input
                    type="date"
                    value={tanggal}
                    onChange={(e) => setTanggal(e.target.value)}
                    required
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="flex items-center gap-1.5 text-sm font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                    <User className="w-4 h-4 text-slate-400" />
                    Kasir / Pembayar *
                  </label>
                  <input
                    type="text"
                    value={pic}
                    onChange={(e) => setPic(e.target.value)}
                    onBlur={() => {
                      if (pic.trim()) {
                        setPic(resolveCanonicalEntity(pic, suggestedCashiers, 'person').value);
                      }
                    }}
                    placeholder="Nama kasir..."
                    required
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  {suggestedCashiers.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {suggestedCashiers.map((c) => {
                        const active = areEntitiesEquivalent(pic, c, 'person');
                        return (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setPic(active ? '' : c)}
                            className={`rounded-lg border px-2.5 py-1 text-xs font-bold cursor-pointer ${
                              active
                                ? 'border-rose-600 bg-rose-600 text-white'
                                : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                            }`}
                          >
                            {c}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <EntityDuplicateGuardHint
                    value={pic}
                    existingPool={suggestedCashiers}
                    kind="person"
                    entityNoun="nama kasir"
                    onSelectCanonical={(canonical) => setPic(canonical)}
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                    Catatan Pembayaran (Opsional — Klik Saran Cepat):
                  </label>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {[
                      'Pelunasan gabungan nota mingguan toko',
                      'Lunas sesuai fisik bon gudang',
                      'Pembayaran bahan bangunan proyek',
                    ].map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => setCatatan(catatan === chip ? '' : chip)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-bold cursor-pointer ${
                          catatan === chip
                            ? 'border-rose-600 bg-rose-600 text-white'
                            : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={catatan}
                    onChange={(e) => setCatatan(e.target.value)}
                    placeholder="Contoh: Transfer gabungan pelunasan mingguan ke toko..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>
            </div>
            )}

            {/* KARTU 3: RINGKASAN KONFIRMASI */}
            {qaStep === 3 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-xl font-extrabold text-slate-900 dark:text-white">
                  Apakah Anda yakin melunasi {evalPay.selectedCount} nota ini sekarang?
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
                  Saldo kas langsung berkurang dan status seluruh nota berubah menjadi Terbayar Kas.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="text-[10px] text-slate-400 font-semibold">Tanggal Bayar</div>
                  <div className="font-bold text-slate-900 dark:text-white">{tanggal}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="text-[10px] text-slate-400 font-semibold">Metode Bayar</div>
                  <div className="font-bold text-slate-900 dark:text-white">
                    {paymentMethod === 'TRANSFER' ? 'Transfer Bank' : 'Tunai Kas Lapangan'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="text-[10px] text-slate-400 font-semibold">Kasir / Pembayar</div>
                  <div className="font-bold text-slate-900 dark:text-white truncate">{pic}</div>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/70 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] text-rose-700 dark:text-rose-300 font-semibold">
                    Total Pembayaran ({evalPay.selectedCount} Nota · {evalPay.uniqueStores.length} Toko)
                  </div>
                  <div className="text-lg font-mono font-black text-rose-700 dark:text-rose-200">
                    {formatRupiah(evalPay.totalAmountRp)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Proyeksi Sisa Saldo Kas</div>
                  <div className="text-sm font-mono font-extrabold text-emerald-700 dark:text-emerald-300">
                    {formatRupiah(evalPay.projectedBalanceAfterRp)}
                  </div>
                </div>
              </div>
            </div>
            )}

            {errorMessage && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-800 dark:text-rose-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                <span>{errorMessage}</span>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-600 dark:text-slate-300">
              {isSubmitting ? (
                <span className="inline-flex items-center gap-2 font-semibold text-blue-600 dark:text-blue-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {progressText || 'Memproses pelunasan massal...'}
                </span>
              ) : (
                <span>
                  {evalPay.talanganCount > 0
                    ? `${evalPay.contractorCount} nota proyek + ${evalPay.talanganCount} nota talangan klien`
                    : `${evalPay.selectedCount} nota belanja proyek siap dilunasi`}
                </span>
              )}
            </div>

            <div className="flex items-center justify-end gap-2">
              {qaStep > 1 ? (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => {
                    setErrorMessage('');
                    setQaStep((s) => (s - 1) as 1 | 2 | 3);
                  }}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-40 flex items-center gap-1.5"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Kembali</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={onClose}
                  className="px-5 py-2.5 rounded-2xl border border-slate-300 dark:border-slate-700 text-sm font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-40"
                >
                  Tidak, Tutup
                </button>
              )}

              {evalPay.primaryAction === 'ISI_KAS_DULU' ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenTopUpCash(evalPay.shortfallRp);
                  }}
                  className="px-5 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-extrabold shadow-sm flex items-center gap-2 transition-all cursor-pointer"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>Isi Kas Dulu (+{formatRupiah(evalPay.shortfallRp)})</span>
                </button>
              ) : qaStep < 3 ? (
                <button
                  key="mass-pay-next-btn"
                  type="button"
                  disabled={isSubmitting || evalPay.payableReceipts.length === 0}
                  onClick={handleNextQaStep}
                  className="px-6 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-extrabold shadow-sm flex items-center gap-2 transition-all cursor-pointer disabled:opacity-40"
                >
                  <span>Lanjut</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  key="mass-pay-submit-btn"
                  type="submit"
                  disabled={isSubmitting || selectedReceipts.length === 0}
                  className="px-6 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-extrabold shadow-md flex items-center gap-2 transition-all cursor-pointer disabled:opacity-40"
                >
                  {isSubmitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>
                    {isSubmitting
                      ? 'Melunasi...'
                      : `Ya, Bayar ${evalPay.selectedCount} Nota (${formatRupiah(evalPay.totalAmountRp)})`}
                  </span>
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
