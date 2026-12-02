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
} from 'lucide-react';
import { MetodePembayaran, MutasiKas } from '../types';
import { UnreconciledStockReceiptItem } from '../lib/cashflowEngine';
import {
  buildBatchReceiptCashPayloads,
  evaluateBatchReceiptPayment,
} from '../lib/massActionEngine';
import { formatDateTime, formatRupiah } from '../lib/pdfGenerator';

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
  const [tanggal, setTanggal] = useState<string>(() => getLocalDateIso());
  const [pic, setPic] = useState<string>(defaultPicName || '');
  const [paymentMethod, setPaymentMethod] = useState<MetodePembayaran>('TRANSFER');
  const [catatan, setCatatan] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [progressText, setProgressText] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');

  useEffect(() => {
    if (!isOpen) return;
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

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (evalPay.primaryAction === 'ISI_KAS_DULU') {
      onClose();
      onOpenTopUpCash(evalPay.shortfallRp);
      return;
    }

    const occurredIso = tanggal
      ? new Date(`${tanggal}T${new Date().toTimeString().slice(0, 8)}`).toISOString()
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
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-slate-950/75 overflow-y-auto"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden my-auto flex flex-col max-h-[92vh] animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-rose-500/20 text-rose-300 flex items-center justify-center shrink-0">
              <Wallet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 id="mass-receipt-pay-title" className="text-sm sm:text-base font-extrabold truncate">
                  Bayar Banyak Nota Sekaligus
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/15 border border-white/20">
                  {evalPay.selectedCount} Nota · {evalPay.uniqueStores.length} Toko
                </span>
              </div>
              <p className="text-[11px] text-slate-300 mt-0.5">
                Setiap nota otomatis tercatat tertaut ke bukti gudang dan mengubah status menjadi Terbayar Kas.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="p-2 rounded-xl text-white/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-40"
            title="Tutup"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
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
                  <strong>Isi Kas Dulu</strong> di bawah agar nominal top-up langsung terisi otomatis.
                </div>
              </div>
            )}

            {/* Form Pembayaran Bersama */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80">
              <div>
                <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  Tanggal Bayar
                </label>
                <input
                  type="date"
                  value={tanggal}
                  onChange={(e) => setTanggal(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                  <CreditCard className="w-3.5 h-3.5 text-slate-400" />
                  Metode Bayar
                </label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as MetodePembayaran)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="TRANSFER">Transfer Bank / Rekening</option>
                  <option value="TUNAI">Tunai Kas Lapangan</option>
                </select>
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                  <User className="w-3.5 h-3.5 text-slate-400" />
                  Kasir / Pembayar (PIC)
                </label>
                <input
                  type="text"
                  value={pic}
                  onChange={(e) => setPic(e.target.value)}
                  placeholder="Nama kasir..."
                  required
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                  Catatan Pembayaran (Opsional)
                </label>
                <input
                  type="text"
                  value={catatan}
                  onChange={(e) => setCatatan(e.target.value)}
                  placeholder="Contoh: Transfer gabungan pelunasan mingguan ke toko..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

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
              <button
                type="button"
                disabled={isSubmitting}
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-40"
              >
                Batal
              </button>

              {evalPay.primaryAction === 'ISI_KAS_DULU' ? (
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>Isi Kas Dulu (+{formatRupiah(evalPay.shortfallRp)})</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={isSubmitting || selectedReceipts.length === 0}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold shadow-sm flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-40"
                >
                  {isSubmitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ArrowUpRight className="w-4 h-4" />
                  )}
                  <span>
                    {isSubmitting
                      ? 'Melunasi...'
                      : `Bayar ${evalPay.selectedCount} Nota (${formatRupiah(evalPay.totalAmountRp)})`}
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
