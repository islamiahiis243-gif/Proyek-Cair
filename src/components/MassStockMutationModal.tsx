import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  ArrowDownLeft,
  ArrowUpRight,
  Layers,
  Trash2,
  AlertCircle,
  CheckCircle2,
  Building2,
  Calendar,
  User,
  FileText,
  Info,
  Loader2,
  ArrowLeft,
  ArrowRight,
} from 'lucide-react';
import {
  AsalBarang,
  JenisMutasiBarang,
  MutasiBarang,
  PhysicalMaterialItem,
} from '../types';
import {
  WarehouseMassItemDraft,
  buildBatchStockMutationPayloads,
  buildInitialWarehouseMassDrafts,
} from '../lib/massActionEngine';
import { QuantityInput } from './QuantityInput';
import { CurrencyInput } from './CurrencyInput';
import { getLocalDateIso } from '../lib/dailyProgressEngine';
import { formatRoleLabel, formatRupiah } from '../lib/formatters';
import { useApp } from '../context/AppContext';
import {
  areEntitiesEquivalent,
  deduplicateEntities,
  resolveCanonicalEntity,
} from '../lib/entityDeduplication';
import { EntityDuplicateGuardHint } from './EntityDuplicateGuardHint';

export interface MassStockMutationModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: JenisMutasiBarang;
  selectedMaterials: PhysicalMaterialItem[];
  defaultPicName: string;
  canViewFinancials: boolean;
  contractorName?: string;
  clientName?: string;
  onSubmitOne: (
    payload: Omit<MutasiBarang, 'id' | 'stok_sebelum' | 'stok_sesudah'>
  ) => Promise<{ success: boolean; message: string; id?: string }>;
  onSuccessNotice: (message: string) => void;
  onComplete: () => void;
}

export const MassStockMutationModal: React.FC<MassStockMutationModalProps> = ({
  isOpen,
  onClose,
  mode,
  selectedMaterials,
  defaultPicName,
  canViewFinancials,
  contractorName = 'Kontraktor',
  clientName = 'Klien',
  onSubmitOne,
  onSuccessNotice,
  onComplete,
}) => {
  const { activeRole, stockMutations, cashMutations, projectSchedule } = useApp();
  const isIn = mode === 'MASUK';

  const [drafts, setDrafts] = useState<WarehouseMassItemDraft[]>([]);
  const [skippedOutCount, setSkippedOutCount] = useState<number>(0);
  const [skippedFullInCount, setSkippedFullInCount] = useState<number>(0);
  const [allAlreadyFullIn, setAllAlreadyFullIn] = useState<boolean>(false);
  const [includeFullBoqIn, setIncludeFullBoqIn] = useState<boolean>(false);

  // Header bersama (1 Surat Jalan / 1 Bon Lapangan)
  const [tanggal, setTanggal] = useState<string>(() => getLocalDateIso());
  const [pic, setPic] = useState<string>(defaultPicName || '');
  const [asalBarang, setAsalBarang] = useState<AsalBarang>('KONTRAKTOR');
  const [namaToko, setNamaToko] = useState<string>('');
  const [nomorDokumen, setNomorDokumen] = useState<string>('');
  const [tujuanKeperluan, setTujuanKeperluan] = useState<string>('');
  const [catatan, setCatatan] = useState<string>('');

  // Status eksekusi & QA step
  const [qaStep, setQaStep] = useState<1 | 2 | 3>(1);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [progressText, setProgressText] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');

  useEffect(() => {
    if (!isOpen) return;
    setIncludeFullBoqIn(false);
    const initial = buildInitialWarehouseMassDrafts(selectedMaterials, mode, false, clientName);
    setDrafts(initial);
    setSkippedOutCount(
      mode === 'KELUAR'
        ? selectedMaterials.filter((m) => (Number(m.stok_fisik) || 0) <= 0).length
        : 0
    );
    const needMoreCount = selectedMaterials.filter((m) => {
      const t = Number(m.total_qty_boq) || 0;
      const ms = Number(m.total_qty_masuk) || 0;
      return t - ms > 0;
    }).length;
    setSkippedFullInCount(
      mode === 'MASUK' && needMoreCount > 0 ? selectedMaterials.length - needMoreCount : 0
    );
    setAllAlreadyFullIn(mode === 'MASUK' && selectedMaterials.length > 0 && needMoreCount === 0);
    setTanggal(getLocalDateIso());
    setPic(defaultPicName || '');
    setAsalBarang(
      initial.length > 0 && initial.every((r) => r.isJatahKlienDominant) ? 'KLIEN' : 'KONTRAKTOR'
    );
    setNamaToko('');
    setNomorDokumen('');
    setTujuanKeperluan('');
    setCatatan('');
    setErrorMessage('');
    setProgressText('');
    setIsSubmitting(false);
    setQaStep(1);
  }, [isOpen, selectedMaterials, mode, defaultPicName, clientName]);

  const totalEstimatedRp = useMemo(() => {
    if (!isIn || asalBarang === 'KLIEN') return 0;
    return Math.round(
      drafts.reduce((sum, row) => {
        if (row.isJatahKlienDominant) return sum;
        return sum + (Number(row.qty) || 0) * (Number(row.hargaSatuanBeli) || 0);
      }, 0)
    );
  }, [drafts, isIn, asalBarang]);

  const suggestedPics = useMemo(() => {
    return deduplicateEntities(
      [
        defaultPicName,
        ...(stockMutations || []).map((m) => m.pic_penerima_penyerah),
        ...(cashMutations || []).map((c) => c.pic),
      ],
      'person',
      { limit: 8 }
    );
  }, [defaultPicName, stockMutations, cashMutations]);

  const suggestedStores = useMemo(() => {
    return deduplicateEntities(
      (stockMutations || [])
        .map((m) => m.nama_toko || m.source_name)
        .filter((v) => v && !v.toLowerCase().includes('jatah')),
      'store',
      { limit: 8 }
    );
  }, [stockMutations]);

  const suggestedPurposes = useMemo(() => {
    return deduplicateEntities(
      [
        ...(projectSchedule?.items || []).map((it) =>
          it.name?.trim() ? `${it.wbs_code} — ${it.name.trim()}` : ''
        ),
        ...(stockMutations || [])
          .filter((m) => m.jenis === 'KELUAR')
          .map((m) => m.tujuan_keperluan),
      ],
      'area',
      { limit: 6, excludePlaceholders: false }
    );
  }, [projectSchedule, stockMutations]);

  if (!isOpen) return null;

  const handleUpdateQty = (materialId: string, val: number) => {
    setDrafts((prev) =>
      prev.map((row) => (row.materialId === materialId ? { ...row, qty: val } : row))
    );
    setErrorMessage('');
  };

  const handleUpdatePrice = (materialId: string, val: number | null) => {
    setDrafts((prev) =>
      prev.map((row) =>
        row.materialId === materialId ? { ...row, hargaSatuanBeli: Math.max(0, val || 0) } : row
      )
    );
    setErrorMessage('');
  };

  const handleRemoveRow = (materialId: string) => {
    setDrafts((prev) => prev.filter((row) => row.materialId !== materialId));
  };

  const handleSetAllRemaining = () => {
    setDrafts((prev) =>
      prev.map((row) => ({
        ...row,
        qty: isIn
          ? row.sisaBelumTiba > 0
            ? row.sisaBelumTiba
            : row.qty
          : row.stokFisik,
      }))
    );
  };

  const handleNextQaStep = () => {
    setErrorMessage('');
    if (qaStep === 1) {
      if (!tanggal) {
        setErrorMessage(`Tanggal ${isIn ? 'tiba' : 'pemakaian'} wajib diisi.`);
        return;
      }
      if (!pic.trim()) {
        setErrorMessage(
          isIn
            ? 'Nama petugas penerima gudang wajib diisi.'
            : 'Nama mandor / penerima lapangan wajib diisi.'
        );
        return;
      }
      if (!isIn && !tujuanKeperluan.trim()) {
        setErrorMessage('Area pekerjaan / tujuan pemakaian wajib diisi.');
        return;
      }
      setQaStep(2);
      return;
    }
    if (qaStep === 2) {
      if (drafts.length === 0) {
        setErrorMessage('Minimal 1 material harus ada dalam daftar.');
        return;
      }
      const zeroItem = drafts.find((d) => !(Number(d.qty) > 0));
      if (zeroItem) {
        setErrorMessage(`Jumlah untuk "${zeroItem.namaBarang}" harus lebih dari 0.`);
        return;
      }
      if (!isIn) {
        const overItem = drafts.find((d) => Number(d.qty) > Number(d.stokFisik) + 1e-6);
        if (overItem) {
          setErrorMessage(
            `Jumlah keluar "${overItem.namaBarang}" (${overItem.qty}) melebihi stok tersedia (${overItem.stokFisik}).`
          );
          return;
        }
      }
      setQaStep(3);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (qaStep < 3) {
      handleNextQaStep();
      return;
    }

    // AUD-72: Gunakan T12:00:00 agar tanggal transaksi dini hari tidak bergeser mundur 1 hari di UTC
    const occurredIso = tanggal
      ? new Date(`${tanggal.slice(0, 10)}T12:00:00`).toISOString()
      : new Date().toISOString();

    const built = buildBatchStockMutationPayloads(drafts, {
      mode,
      tanggalIso: occurredIso,
      pic,
      asalBarang,
      namaToko,
      nomorDokumen,
      tujuanKeperluan,
      catatan,
      createdByName: defaultPicName,
      clientName,
    });

    if (!built.valid) {
      setErrorMessage(built.error || 'Periksa kembali isian formulir.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage('');
    let successCount = 0;
    const failedItems: string[] = [];

    try {
      for (let i = 0; i < built.payloads.length; i++) {
        const payload = built.payloads[i];
        setProgressText(`Menyimpan ${i + 1} dari ${built.payloads.length}: ${payload.nama_barang}...`);
        const res = await onSubmitOne(payload);
        if (res.success) {
          successCount++;
        } else {
          failedItems.push(`${payload.nama_barang} (${res.message})`);
        }
      }

      if (failedItems.length === 0) {
        const docLabel = nomorDokumen.trim() ? ` (${nomorDokumen.trim()})` : '';
        onSuccessNotice(
          isIn
            ? `${successCount} material berhasil dicatat MASUK sekaligus${docLabel}.`
            : `${successCount} material berhasil dicatat KELUAR / PAKAI sekaligus${docLabel}.`
        );
        onComplete();
        onClose();
      } else if (successCount > 0) {
        onSuccessNotice(
          `${successCount} material berhasil disimpan, namun ${failedItems.length} item gagal: ${failedItems.join('; ')}`
        );
        onComplete();
        setErrorMessage(`Sebagian item gagal disimpan: ${failedItems.join('; ')}`);
      } else {
        setErrorMessage(`Gagal menyimpan catatan massal: ${failedItems.join('; ')}`);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Terjadi kesalahan saat menyimpan catatan massal.');
    } finally {
      setIsSubmitting(false);
      setProgressText('');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mass-stock-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/80 backdrop-blur-xs overflow-y-auto"
    >
      <div className="w-full max-w-4xl rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden my-auto flex flex-col max-h-[92vh] animate-in fade-in zoom-in-95 duration-150">
        {/* Header Modal */}
        <div
          className={`px-6 py-4 border-b flex items-center justify-between gap-3 ${
            isIn
              ? 'bg-emerald-950 text-white border-emerald-900'
              : 'bg-rose-950 text-white border-rose-900'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                isIn ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
              }`}
            >
              {isIn ? <ArrowDownLeft className="w-6 h-6" /> : <ArrowUpRight className="w-6 h-6" />}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 id="mass-stock-modal-title" className="text-base sm:text-lg font-extrabold truncate">
                  {isIn ? 'Catat Masuk Sekaligus (1 Surat Jalan / Nota)' : 'Keluarkan / Pakai Sekaligus (1 Bon Lapangan)'}
                </h2>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-white/15 border border-white/20">
                  {formatRoleLabel(activeRole)}
                </span>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-white/15 border border-white/20">
                  {drafts.length} Material
                </span>
              </div>
              <p className="text-xs sm:text-sm text-white/80 mt-0.5">
                {isIn
                  ? 'Seluruh item otomatis terikat ke 1 Surat Jalan/Nota dan tersambung ke antrean rekonsiliasi Kas.'
                  : 'Pengambilan material serentak untuk 1 mandor / area pekerjaan dengan proteksi anti stok minus.'}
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

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-5 sm:p-6 overflow-y-auto space-y-5">
            {/* Indikator Langkah QA Cards Interaktif */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-bold">
                <span className={isIn ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}>
                  Kartu {qaStep} dari 3 —{' '}
                  {qaStep === 1
                    ? isIn
                      ? 'Asal & Identitas Pengiriman'
                      : 'Mandor & Area Pekerjaan'
                    : qaStep === 2
                    ? 'Rincian Jumlah Material'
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
                        ? isIn
                          ? 'bg-emerald-600 dark:bg-emerald-400'
                          : 'bg-rose-600 dark:bg-rose-400'
                        : 'bg-slate-200 dark:bg-slate-800'
                    }`}
                  />
                ))}
              </div>
            </div>

            {/* KARTU 1: HEADER BERSAMA */}
            {qaStep === 1 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-xl font-extrabold text-slate-900 dark:text-white">
                  {isIn
                    ? 'Kapan barang tiba, dari mana asalnya, dan siapa yang menerima?'
                    : 'Kapan barang dipakai, oleh siapa, dan untuk area mana?'}
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
                  Klik pilihan cepat di bawah agar tidak perlu ketik berulang.
                </p>
              </div>

              {isIn && (
                <div className="space-y-2">
                  <label className="block text-sm font-bold text-slate-800 dark:text-slate-200">
                    Pilih Sumber Pengadaan (Toggle):
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {(
                      [
                        { id: 'KONTRAKTOR' as AsalBarang, title: `Belanja ${contractorName}`, sub: 'Terhubung ke rekonsiliasi Kas' },
                        { id: 'KLIEN' as AsalBarang, title: `Jatah ${clientName} (Rp 0)`, sub: 'Material kiriman klien' },
                        { id: 'TOKO_BEBAS' as AsalBarang, title: 'Toko Bebas / Lapangan', sub: 'Belanja cepat toko sekitar' },
                      ] as const
                    ).map((opt) => {
                      const active = asalBarang === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setAsalBarang(opt.id)}
                          className={`rounded-2xl border-2 p-3.5 text-left transition-all cursor-pointer ${
                            active
                              ? 'border-emerald-600 bg-emerald-50 dark:border-emerald-400 dark:bg-emerald-950/40'
                              : 'border-slate-200 bg-white hover:border-emerald-300 dark:border-slate-700 dark:bg-slate-900'
                          }`}
                        >
                          <div className="text-sm font-extrabold text-slate-900 dark:text-white">{opt.title}</div>
                          <div className="text-xs text-slate-500 mt-0.5">{opt.sub}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80">
              <div>
                <label className="flex items-center gap-1.5 text-sm font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                  <Calendar className="w-4 h-4 text-slate-400" />
                  Tanggal {isIn ? 'Tiba' : 'Pemakaian'}
                </label>
                <input
                  type="date"
                  value={tanggal}
                  onChange={(e) => setTanggal(e.target.value)}
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="flex items-center gap-1.5 text-sm font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                  <User className="w-4 h-4 text-slate-400" />
                  {isIn ? 'Petugas Penerima (Gudang)' : 'Mandor / Penerima Lapangan'}
                </label>
                <input
                  type="text"
                  value={pic}
                  onChange={(e) => setPic(e.target.value)}
                  onBlur={() => {
                    if (pic.trim()) setPic(resolveCanonicalEntity(pic, suggestedPics, 'person').value);
                  }}
                  placeholder={isIn ? 'Nama petugas gudang...' : 'Nama mandor / tukang...'}
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                {suggestedPics.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {suggestedPics.map((p) => {
                      const active = areEntitiesEquivalent(pic, p, 'person');
                      return (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setPic(active ? '' : p)}
                          className={`rounded-lg border px-2.5 py-1 text-xs font-bold cursor-pointer ${
                            active
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                          }`}
                        >
                          {p}
                        </button>
                      );
                    })}
                  </div>
                )}
                <EntityDuplicateGuardHint
                  value={pic}
                  existingPool={suggestedPics}
                  kind="person"
                  entityNoun="nama petugas"
                  onSelectCanonical={(canonical) => setPic(canonical)}
                />
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-sm font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                  <FileText className="w-4 h-4 text-slate-400" />
                  {isIn ? 'No. Surat Jalan / Nota (Opsional)' : 'No. Bon Lapangan (Opsional)'}
                </label>
                <input
                  type="text"
                  value={nomorDokumen}
                  onChange={(e) => setNomorDokumen(e.target.value)}
                  placeholder={isIn ? 'Contoh: SJ-2026-041' : 'Contoh: BON-012'}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {isIn ? (
                <div className="sm:col-span-2">
                  <label className="flex items-center gap-1.5 text-sm font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                    <Building2 className="w-4 h-4 text-slate-400" />
                    Nama Toko / Suplier {asalBarang === 'KLIEN' ? '(Opsional — Jatah Klien)' : ''}
                  </label>
                  <input
                    type="text"
                    value={namaToko}
                    onChange={(e) => setNamaToko(e.target.value)}
                    onBlur={() => {
                      if (namaToko.trim()) {
                        setNamaToko(resolveCanonicalEntity(namaToko, suggestedStores, 'store').value);
                      }
                    }}
                    placeholder={asalBarang === 'KLIEN' ? `Gudang ${clientName}` : 'Contoh: TB Sumber Rejeki'}
                    disabled={asalBarang === 'KLIEN'}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
                  />
                  {asalBarang !== 'KLIEN' && suggestedStores.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {suggestedStores.map((st) => {
                        const active = areEntitiesEquivalent(namaToko, st, 'store');
                        return (
                          <button
                            key={st}
                            type="button"
                            onClick={() => setNamaToko(active ? '' : st)}
                            className={`rounded-lg border px-2.5 py-1 text-xs font-bold cursor-pointer ${
                              active
                                ? 'border-emerald-600 bg-emerald-600 text-white'
                                : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                            }`}
                          >
                            {st}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {asalBarang !== 'KLIEN' && (
                    <EntityDuplicateGuardHint
                      value={namaToko}
                      existingPool={suggestedStores}
                      kind="store"
                      entityNoun="nama toko"
                      onSelectCanonical={(canonical) => setNamaToko(canonical)}
                    />
                  )}
                </div>
              ) : (
                <div className="sm:col-span-2">
                  <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                    Area Pekerjaan / Tujuan Pemakaian <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={tujuanKeperluan}
                    onChange={(e) => setTujuanKeperluan(e.target.value)}
                    placeholder="Contoh: Pengecoran Kolom / Pemasangan Kantor UDU"
                    required
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  {suggestedPurposes.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {suggestedPurposes.map((purp) => (
                        <button
                          key={purp}
                          type="button"
                          onClick={() => setTujuanKeperluan(tujuanKeperluan === purp ? '' : purp)}
                          className={`rounded-lg border px-2.5 py-1 text-xs font-bold cursor-pointer ${
                            tujuanKeperluan === purp
                              ? 'border-rose-600 bg-rose-600 text-white'
                              : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                          }`}
                        >
                          {purp}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="sm:col-span-3">
                <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-1">
                  Catatan Tambahan (Opsional)
                </label>
                <input
                  type="text"
                  value={catatan}
                  onChange={(e) => setCatatan(e.target.value)}
                  placeholder="Contoh: Pengiriman pagi, kondisi material utuh..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              </div>
            </div>
            )}

            {/* KARTU 2: DAFTAR MATERIAL TERPILIH */}
            {qaStep === 2 && (
            <div className="space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {isIn
                    ? 'Berapa jumlah masuk dan harga satuan tiap material?'
                    : 'Berapa jumlah yang diambil untuk tiap material?'}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Periksa angka tiap baris. Sistem otomatis mencegah stok minus saat pengeluaran.
                </p>
              </div>

              {/* Info item stok 0 yang otomatis dilewati (Mode KELUAR) */}
              {skippedOutCount > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                  <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <span>
                    <strong>{skippedOutCount} material</strong> berstok <strong>0</strong> (belum pernah masuk atau sudah habis terpakai) otomatis dilewati agar tidak terjadi stok minus.
                  </span>
                </div>
              )}

              {/* Info item penuh 100% BOQ yang otomatis dilewati (Mode MASUK campuran) */}
              {isIn && skippedFullInCount > 0 && !includeFullBoqIn && (
                <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/70 text-xs text-blue-900 dark:text-blue-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" />
                    <span>
                      <strong>{skippedFullInCount} material</strong> yang sudah terpenuhi <strong>100% BOQ</strong> otomatis dilewati agar tidak kelebihan terima.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setIncludeFullBoqIn(true);
                      setDrafts(buildInitialWarehouseMassDrafts(selectedMaterials, 'MASUK', true, clientName));
                    }}
                    className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-[11px] cursor-pointer transition-colors"
                  >
                    Sertakan juga ({skippedFullInCount})
                  </button>
                </div>
              )}

              {/* Peringatan bila seluruh item memang sudah 100% BOQ */}
              {isIn && allAlreadyFullIn && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                  <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <span>
                    Seluruh material terpilih sudah memenuhi <strong>100% target BOQ</strong>. Pencatatan ini akan dihitung sebagai <strong>pemasukan tambahan</strong> di atas target BOQ.
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-100">
                  <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>Rincian Material ({drafts.length} Item)</span>
                </div>
                <button
                  type="button"
                  onClick={handleSetAllRemaining}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                >
                  {isIn ? 'Isi Otomatis Sesuai Sisa BOQ' : 'Isi Maksimal Stok Tersedia'}
                </button>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-[10px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                      <th className="py-2.5 px-3">Material</th>
                      <th className="py-2.5 px-2.5 text-right whitespace-nowrap">
                        {isIn ? 'Sisa BOQ' : 'Stok Ada'}
                      </th>
                      <th className="py-2.5 px-2.5 w-36">
                        Jumlah {isIn ? 'Masuk' : 'Pakai'}
                      </th>
                      {isIn && canViewFinancials && asalBarang !== 'KLIEN' && (
                        <th className="py-2.5 px-2.5 w-40">Harga Beli / Satuan</th>
                      )}
                      <th className="py-2.5 px-2 text-center w-10">Hapus</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {drafts.map((row) => {
                      const isOverStock = !isIn && row.qty > row.stokFisik + 1e-6;
                      return (
                        <tr
                          key={row.materialId}
                          className={isOverStock ? 'bg-rose-50/70 dark:bg-rose-950/30' : ''}
                        >
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                              <span>{row.namaBarang}</span>
                              <span
                                className={`px-1.5 py-0.2 rounded text-[9px] font-bold ${
                                  row.conditionLabel === 'Belum Masuk'
                                    ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                    : row.conditionLabel === 'Sebagian'
                                    ? 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'
                                    : row.conditionLabel === 'Habis Terpakai'
                                    ? 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300'
                                    : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                }`}
                              >
                                {row.conditionLabel}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              Satuan: <span className="font-mono font-semibold">{row.satuan}</span>
                              {row.isJatahKlienDominant && isIn && (
                                <span className="ml-1.5 px-1.5 py-0.2 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 font-bold">
                                  Jatah Klien (Rp 0)
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {(isIn ? row.sisaBelumTiba : row.stokFisik).toLocaleString('id-ID', {
                              maximumFractionDigits: 3,
                            })}{' '}
                            <span className="text-[10px] text-slate-400">{row.satuan}</span>
                          </td>
                          <td className="py-2.5 px-2.5">
                            <QuantityInput
                              value={row.qty}
                              onChange={(val) => handleUpdateQty(row.materialId, val)}
                              uom={row.satuan}
                              inputClassName={
                                isOverStock
                                  ? 'border-rose-500 text-rose-700 dark:text-rose-300'
                                  : ''
                              }
                            />
                            {isOverStock && (
                              <p className="text-[10px] font-semibold text-rose-600 dark:text-rose-400 mt-0.5">
                                Melebihi stok ({row.stokFisik})
                              </p>
                            )}
                          </td>
                          {isIn && canViewFinancials && asalBarang !== 'KLIEN' && (
                            <td className="py-2.5 px-2.5">
                              {row.isJatahKlienDominant ? (
                                <span className="text-[11px] font-mono text-slate-400">
                                  Rp 0 (Jatah {clientName})
                                </span>
                              ) : (
                                <CurrencyInput
                                  value={row.hargaSatuanBeli}
                                  onChange={(val) => handleUpdatePrice(row.materialId, val)}
                                  showTerbilang={false}
                                  placeholder="0 (Menyusul)"
                                />
                              )}
                            </td>
                          )}
                          <td className="py-2.5 px-2 text-center">
                            <button
                              type="button"
                              disabled={drafts.length <= 1 || isSubmitting}
                              onClick={() => handleRemoveRow(row.materialId)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-30 cursor-pointer"
                              title="Keluarkan dari daftar massal"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
            )}

            {/* KARTU 3: RINGKASAN KONFIRMASI */}
            {qaStep === 3 && (
            <div className="space-y-3">
              <div>
                <h3 className="text-xl font-extrabold text-slate-900 dark:text-white">
                  {isIn
                    ? `Apakah Anda yakin mencatat ${drafts.length} material masuk ini?`
                    : `Apakah Anda yakin mengeluarkan ${drafts.length} material ini?`}
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
                  Seluruh {drafts.length} material berikut langsung tercatat pada buku mutasi gudang.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="text-[10px] text-slate-400 font-semibold">Tanggal</div>
                  <div className="font-bold text-slate-900 dark:text-white">{tanggal}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="text-[10px] text-slate-400 font-semibold">{isIn ? 'Petugas Gudang' : 'Mandor / Penerima'}</div>
                  <div className="font-bold text-slate-900 dark:text-white truncate">{pic}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="text-[10px] text-slate-400 font-semibold">{isIn ? 'Sumber / Toko' : 'Area / Tujuan'}</div>
                  <div className="font-bold text-slate-900 dark:text-white truncate">
                    {isIn
                      ? asalBarang === 'KLIEN'
                        ? `Jatah ${clientName}`
                        : namaToko.trim() || `Belanja ${contractorName}`
                      : tujuanKeperluan}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="text-[10px] text-slate-400 font-semibold">No. Dokumen</div>
                  <div className="font-mono font-bold text-slate-900 dark:text-white truncate">{nomorDokumen.trim() || 'Otomatis'}</div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800 max-h-56 overflow-y-auto">
                {drafts.map((row) => (
                  <div key={row.materialId} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">{row.namaBarang}</span>
                    <div className="flex items-center gap-3 shrink-0 font-mono">
                      <span className={`font-bold ${isIn ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                        {isIn ? '+' : '-'}{row.qty.toLocaleString('id-ID', { maximumFractionDigits: 3 })} {row.satuan}
                      </span>
                      {isIn && canViewFinancials && asalBarang !== 'KLIEN' && (
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {row.isJatahKlienDominant
                            ? 'Rp 0'
                            : row.hargaSatuanBeli > 0
                            ? formatRupiah(Math.round(row.qty * row.hargaSatuanBeli))
                            : 'Harga menyusul'}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            )}

            {/* Pesan Error */}
            {errorMessage && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-800 dark:text-rose-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                <span>{errorMessage}</span>
              </div>
            )}
          </div>

          {/* Footer Aksi */}
          <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-600 dark:text-slate-300">
              {isSubmitting ? (
                <span className="inline-flex items-center gap-2 font-semibold text-blue-600 dark:text-blue-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {progressText || 'Menyimpan catatan massal...'}
                </span>
              ) : isIn && canViewFinancials && asalBarang !== 'KLIEN' ? (
                <span>
                  Estimasi Total Nota:{' '}
                  <strong className="font-mono text-slate-900 dark:text-white">
                    {totalEstimatedRp > 0 ? formatRupiah(totalEstimatedRp) : 'Harga Menyusul'}
                  </strong>
                </span>
              ) : (
                <span>
                  Siap memproses <strong>{drafts.length} material</strong> sekaligus.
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

              {qaStep < 3 ? (
                <button
                  key="mass-stock-next-btn"
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleNextQaStep}
                  className={`px-6 py-2.5 rounded-2xl text-sm font-extrabold text-white shadow-sm flex items-center gap-2 transition-all cursor-pointer disabled:opacity-40 ${
                    isIn
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  <span>Lanjut</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  key="mass-stock-submit-btn"
                  type="submit"
                  disabled={isSubmitting || drafts.length === 0}
                  className={`px-6 py-2.5 rounded-2xl text-sm font-extrabold text-white shadow-md flex items-center gap-2 transition-all cursor-pointer disabled:opacity-40 ${
                    isIn
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {isSubmitting
                      ? 'Menyimpan...'
                      : isIn
                      ? `Ya, Simpan ${drafts.length} Barang Masuk`
                      : `Ya, Keluarkan ${drafts.length} Barang`}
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
