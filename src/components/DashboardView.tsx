import React, { useMemo, useState, useRef, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import {
  Boxes,
  WalletCards,
  ArrowDownLeft,
  ArrowUpRight,
  AlertTriangle,
  FileText,
  ShieldCheck,
  TrendingUp,
  TrendingDown,
  Scale,
  CheckCircle2,
  PackageX,
  PackageCheck,
  Clock,
  ChevronRight,
  Building,
  Receipt,
  ShoppingBag,
  Coins,
  Warehouse,
  Layers,
  ArrowLeft,
  MoreVertical,
  Sparkles,
  SlidersHorizontal,
  Tag,
  X,
} from 'lucide-react';
import { formatRupiah, formatDateTime } from '../lib/formatters';
import { ENABLE_PROCUREMENT_MODULE } from '../lib/featureFlags';
import { isClientProvidedRemark } from '../lib/stockMutationEngine';
import { resolveEvalContext, evaluateBoqPos } from '../lib/boqExecutionEngine';
import { isCashRowExcluded } from '../lib/cashflowEngine';
import { getLocalDateIso } from '../lib/dailyProgressEngine';
import { evaluateScheduleProgress, computeServiceBoqProgressFromSchedule } from '../lib/scheduleEngine';

interface DashboardViewProps {
  onOpenStockModal: (type?: 'MASUK' | 'KELUAR') => void;
  onOpenCashModal: (type?: 'MASUK' | 'KELUAR') => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  onOpenStockModal,
  onOpenCashModal,
}) => {
  const {
    items,
    stockMutations,
    cashMutations,
    physicalMaterials,
    totalStockAssetValue,
    currentCashBalance,
    cashSummaryMetrics,
    procurementSummary,
    dailyProgressKpi,
    cashAccess,
    cashWriteAccess,
    stockWriteAccess,
    outOfStockCount,
    lowStockCount,
    availableStockCount,
    setCurrentView,
    setCashTargetTab,
    setProcurementTargetTab,
    setDailyProgressTargetTab,
    goBack,
    tenantBranding,
    activeRole,
    rolePermissions,
    canViewFinancials,
    projectSchedule,
    dailyProgressReports,
    projectWeatherLogs,
  } = useApp();

  const scheduleSummary = useMemo(() => {
    if (!projectSchedule) return null;
    return evaluateScheduleProgress(
      projectSchedule,
      dailyProgressReports,
      projectWeatherLogs,
      getLocalDateIso()
    );
  }, [projectSchedule, dailyProgressReports, projectWeatherLogs]);

  const isViewer = activeRole === 'Viewer/Pengamat';
  const hasFinancialAccess = !isViewer && Boolean(canViewFinancials);

  // State menu aksi cepat "Mau nyatat apa hari ini?"
  const [isActionMenuOpen, setIsActionMenuOpen] = useState(false);
  const actionMenuRef = useRef<HTMLDivElement>(null);

  // State filter & ekspansi tabel deviasi harga satuan BOQ vs beli riil
  const [varianceFilter, setVarianceFilter] = useState<'ALL' | 'HEMAT' | 'OVER_BUDGET' | 'OTHER'>('ALL');
  const [isVarianceExpanded, setIsVarianceExpanded] = useState(false);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (actionMenuRef.current && !actionMenuRef.current.contains(event.target as Node)) {
        setIsActionMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsActionMenuOpen(false);
      }
    };

    if (isActionMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isActionMenuOpen]);

  // Cash stats (sumber tunggal cashflowEngine: bebas bug BATAL/DIGANTI)
  const totalCashIn = cashSummaryMetrics.totalMasukAktif;
  const totalCashOut = cashSummaryMetrics.totalKeluarAktif;
  const suggestCashInFirst =
    cashSummaryMetrics.healthCode === 'K-1' || cashSummaryMetrics.healthCode === 'K-4';

  // Stock mutation stats
  const totalStockInQty = stockMutations
    .filter((m) => m.jenis === 'MASUK')
    .reduce((sum, m) => sum + m.jumlah, 0);

  const totalStockOutQty = stockMutations
    .filter((m) => m.jenis === 'KELUAR')
    .reduce((sum, m) => sum + m.jumlah, 0);

  const totalItemCount = items.length;
  const contractorItemCount = useMemo(() => {
    return items.filter((it) => !isClientProvidedRemark(it.keterangan, tenantBranding.clientName)).length;
  }, [items, tenantBranding.clientName]);
  const imkItemCount = useMemo(() => {
    return items.filter((it) => isClientProvidedRemark(it.keterangan, tenantBranding.clientName)).length;
  }, [items, tenantBranding.clientName]);
  const contractStats = useMemo(() => {
    let material = 0;
    let manpower = 0;
    let clientFreeIssue = 0;
    items.forEach((it) => {
      const val = Number(it.qty_boq || 0) * Number(it.harga_satuan || 0);
      if (isClientProvidedRemark(it.keterangan, tenantBranding.clientName)) {
        clientFreeIssue += val;
      } else {
        const catUpper = (it.kategori || '').toUpperCase();
        const isManpower = !it.is_stock_item || catUpper.startsWith('IV') || catUpper.includes('JASA') || catUpper.includes('UPAH');
        if (isManpower) manpower += val;
        else material += val;
      }
    });
    const total = material + manpower;
    const bruto = total + clientFreeIssue;
    return { material, manpower, total, clientFreeIssue, bruto };
  }, [items, tenantBranding.clientName]);
  const evalContext = useMemo(
    () => resolveEvalContext(activeRole, false, tenantBranding),
    [activeRole, tenantBranding]
  );

  const boqPosCounts = useMemo(() => {
    let tuntas = 0;
    let proses = 0;
    let siapPakai = 0;
    let belumMasukAtauSerah = 0;
    let habis = 0;

    items.forEach((it) => {
      if (it.is_stock_item === false) {
        if (projectSchedule) {
          const svc = computeServiceBoqProgressFromSchedule(it, projectSchedule, getLocalDateIso());
          if (svc.progressPct >= 99.9) tuntas++;
          else if (svc.progressPct > 0) proses++;
          else belumMasukAtauSerah++;
        } else {
          proses++;
        }
        return;
      }
      const pm = (physicalMaterials || []).find(
        (p) => p.id === it.id || (p.budget_lines && p.budget_lines.some((bl) => bl.id === it.id)) || p.nama_barang === it.nama_barang
      );
      const ev = evaluateBoqPos(it, pm, stockMutations, evalContext);
      if (ev.statusKey === 'TUNTAS' || ev.statusKey === 'LEBIH') {
        tuntas++;
      } else if (ev.statusKey === 'PROSES') {
        proses++;
      } else if (ev.statusKey === 'SIAP_PAKAI') {
        siapPakai++;
      } else if (ev.statusKey === 'HABIS') {
        habis++;
      } else {
        belumMasukAtauSerah++;
      }
    });

    return { tuntas, proses, siapPakai, belumMasukAtauSerah, habis };
  }, [items, physicalMaterials, stockMutations, evalContext, projectSchedule]);

  const totalBoqValue = useMemo(() => {
    return items.reduce((sum, it) => sum + (Number(it.qty_boq || 0) * Number(it.harga_satuan || 0)), 0);
  }, [items]);
  const availablePercent = totalItemCount > 0 ? Math.round((availableStockCount / totalItemCount) * 100) : 0;
  const lowPercent = totalItemCount > 0 ? Math.round((lowStockCount / totalItemCount) * 100) : 0;
  const outPercent = totalItemCount > 0 ? Math.round((outOfStockCount / totalItemCount) * 100) : 0;

  // Realisasi Finansial Belanja Material dari Riwayat Mutasi Aktif
  const materialFinancialStats = useMemo(() => {
    let totalInValue = 0;
    let totalOutValue = 0;
    let materialOutValue = 0;
    let itemsWithPriceCount = 0;
    let itemsPendingInvoiceCount = 0;
    let mainStoreName = '';
    const storeCountMap = new Map<string, number>();

    // Buat lookup harga riil material dari physicalMaterials
    const materialPriceMap = new Map<string, number>();
    (physicalMaterials || []).forEach((pm) => {
      const price =
        pm.harga_beli_rata_rata ||
        pm.harga_beli_terakhir ||
        (pm.total_qty_masuk > 0 && pm.total_nilai_belanja_riil != null && pm.total_nilai_belanja_riil > 0
          ? Math.round(pm.total_nilai_belanja_riil / pm.total_qty_masuk)
          : 0);
      if (price > 0) {
        materialPriceMap.set(pm.id, price);
        materialPriceMap.set(pm.nama_barang.trim().toLowerCase(), price);
      }
    });

    // Lookup harga pagu BOQ
    const boqPriceMap = new Map<string, number>();
    items.forEach((it) => {
      if (it.harga_satuan > 0) {
        boqPriceMap.set(it.id, it.harga_satuan);
        boqPriceMap.set(it.nama_barang.trim().toLowerCase(), it.harga_satuan);
      }
    });

    stockMutations.forEach((m) => {
      if (m.is_batal || m.is_ganti || m.status_dokumen === 'BATAL' || m.status_dokumen === 'DIGANTI') return;

      const qty = Number(m.jumlah || 0);
      const explicitPrice =
        m.harga_satuan_beli != null && Number(m.harga_satuan_beli) > 0 ? Number(m.harga_satuan_beli) : null;
      const fallbackPrice =
        materialPriceMap.get(m.barang_id) ||
        materialPriceMap.get((m.nama_barang || '').trim().toLowerCase()) ||
        boqPriceMap.get(m.barang_id) ||
        boqPriceMap.get((m.nama_barang || '').trim().toLowerCase()) ||
        0;

      const effectivePrice = explicitPrice ?? fallbackPrice;
      const lineTotal = qty * effectivePrice;

      if (m.jenis === 'MASUK') {
        totalInValue += lineTotal;
        if (explicitPrice != null && explicitPrice > 0) {
          itemsWithPriceCount += 1;
        } else {
          itemsPendingInvoiceCount += 1;
        }
        if (m.nama_toko) {
          storeCountMap.set(m.nama_toko, (storeCountMap.get(m.nama_toko) || 0) + 1);
        }
      } else if (m.jenis === 'KELUAR') {
        totalOutValue += lineTotal;

        // Cek apakah item fisik gudang
        const targetBoq = items.find((it) => it.id === m.barang_id);
        const targetPm = (physicalMaterials || []).find(
          (pm) => pm.id === m.barang_id || pm.nama_barang === m.nama_barang
        );
        const isStock = targetBoq ? targetBoq.is_stock_item : targetPm ? targetPm.is_stock_item : true;
        if (isStock) {
          materialOutValue += lineTotal;
        }
      }
    });

    let maxCount = 0;
    storeCountMap.forEach((count, name) => {
      if (count > maxCount) {
        maxCount = count;
        mainStoreName = name;
      }
    });

    const boqMaterialBudget = contractStats.material || 0;
    const sisaPaguMaterial = Math.max(0, boqMaterialBudget - totalInValue);
    const penyerapanPercent = boqMaterialBudget > 0 ? (totalInValue / boqMaterialBudget) * 100 : 0;

    // Valuasi stok gudang dihitung riil dari saldo fisik barang di gudang dikalikan harga riilnya
    const warehouseStockValue = (physicalMaterials || [])
      .filter((pm) => pm.is_stock_item)
      .reduce((sum, pm) => {
        const p =
          pm.harga_beli_rata_rata ||
          pm.harga_beli_terakhir ||
          (pm.total_qty_masuk > 0 && pm.total_nilai_belanja_riil != null && pm.total_nilai_belanja_riil > 0
            ? Math.round(pm.total_nilai_belanja_riil / pm.total_qty_masuk)
            : 0);
        return sum + Math.max(0, pm.stok_fisik || 0) * p;
      }, 0);

    return {
      totalInValue,
      totalOutValue,
      materialOutValue,
      warehouseStockValue,
      boqMaterialBudget,
      sisaPaguMaterial,
      penyerapanPercent,
      itemsWithPriceCount,
      itemsPendingInvoiceCount,
      mainStoreName: mainStoreName || 'Penyedia Resmi'
    };
  }, [stockMutations, physicalMaterials, items, contractStats.material]);

  // Kalkulasi Analisis Laba-Rugi Proyek & Deviasi Harga Satuan BOQ vs Beli Riil
  const profitAndVarianceStats = useMemo(() => {
    // 1. Kumpulkan harga riil material dari physicalMaterials
    const materialPriceMap = new Map<string, number>();
    (physicalMaterials || []).forEach((pm) => {
      const price =
        pm.harga_beli_rata_rata ||
        pm.harga_beli_terakhir ||
        (pm.total_qty_masuk > 0 && pm.total_nilai_belanja_riil != null && pm.total_nilai_belanja_riil > 0
          ? Math.round(pm.total_nilai_belanja_riil / pm.total_qty_masuk)
          : 0);
      if (price > 0) {
        materialPriceMap.set(pm.id, price);
        materialPriceMap.set(pm.nama_barang.trim().toLowerCase(), price);
      }
    });

    // 2. Agregasi mutasi masuk aktif non-batal non-klien
    const materialAggrMap = new Map<
      string,
      {
        nama_barang: string;
        satuan: string;
        totalQtyMasuk: number;
        totalNilaiBeli: number;
        barangId?: string;
        hasExplicitPrice: boolean;
      }
    >();

    stockMutations.forEach((m) => {
      if (m.is_batal || m.is_ganti || m.status_dokumen === 'BATAL' || m.status_dokumen === 'DIGANTI') return;
      if (m.jenis !== 'MASUK') return;
      if (isClientProvidedRemark(m.tujuan_keperluan, tenantBranding.clientName)) return;
      if (m.owner_type === 'KLIEN' || m.owner_type === 'IMK') return;

      const normName = (m.nama_barang || '').trim().toLowerCase();
      if (!normName) return;

      const qty = Number(m.jumlah || 0);
      const explicitPrice =
        m.harga_satuan_beli != null && Number(m.harga_satuan_beli) > 0 ? Number(m.harga_satuan_beli) : null;
      const fallbackPrice = materialPriceMap.get(m.barang_id) || materialPriceMap.get(normName) || 0;
      const effectivePrice = explicitPrice ?? fallbackPrice;
      const lineTotal = qty * effectivePrice;

      if (!materialAggrMap.has(normName)) {
        materialAggrMap.set(normName, {
          nama_barang: m.nama_barang,
          satuan: m.satuan || 'unit',
          totalQtyMasuk: qty,
          totalNilaiBeli: lineTotal,
          barangId: m.barang_id,
          hasExplicitPrice: explicitPrice != null && explicitPrice > 0,
        });
      } else {
        const item = materialAggrMap.get(normName)!;
        item.totalQtyMasuk += qty;
        item.totalNilaiBeli += lineTotal;
        if (!item.barangId && m.barang_id) item.barangId = m.barang_id;
        if (explicitPrice != null && explicitPrice > 0) item.hasExplicitPrice = true;
      }
    });

    // 3. Buat baris deviasi per item
    interface LocalVarianceRow {
      materialId: string;
      namaBarang: string;
      satuan: string;
      kodeBoq?: string;
      kategori?: string;
      isStockItem: boolean;
      totalQtyMasuk: number;
      totalNilaiBeliRiil: number;
      hargaSatuanBeliRiil: number;
      hargaSatuanBoq: number;
      selisihUnitRp: number;
      selisihTotalRp: number;
      persenMargin: number;
      status: 'HEMAT' | 'OVER_BUDGET' | 'SESUAI' | 'BELUM_ADA_HARGA' | 'NON_BOQ';
    }

    const varianceRows: LocalVarianceRow[] = [];
    let totalPenghematanRp = 0;
    let totalPembengkakanRp = 0;

    materialAggrMap.forEach((entry, normName) => {
      const targetBoq = items.find((it) => {
        if (entry.barangId && it.id === entry.barangId) return true;
        const boqNorm = it.nama_barang.trim().toLowerCase();
        return boqNorm === normName || normName.includes(boqNorm) || boqNorm.includes(normName);
      });

      const hargaBoq = targetBoq && Number(targetBoq.harga_satuan) > 0 ? Number(targetBoq.harga_satuan) : 0;
      const hargaBeli =
        entry.totalQtyMasuk > 0 && entry.totalNilaiBeli > 0
          ? Math.round(entry.totalNilaiBeli / entry.totalQtyMasuk)
          : 0;

      let status: 'HEMAT' | 'OVER_BUDGET' | 'SESUAI' | 'BELUM_ADA_HARGA' | 'NON_BOQ' = 'SESUAI';
      let selisihUnitRp = 0;
      let selisihTotalRp = 0;
      let persenMargin = 0;

      if (hargaBeli <= 0) {
        status = 'BELUM_ADA_HARGA';
      } else if (hargaBoq <= 0) {
        status = 'NON_BOQ';
      } else if (hargaBeli < hargaBoq) {
        status = 'HEMAT';
        selisihUnitRp = hargaBoq - hargaBeli;
        selisihTotalRp = selisihUnitRp * entry.totalQtyMasuk;
        persenMargin = Math.round((selisihUnitRp / hargaBoq) * 1000) / 10;
        totalPenghematanRp += selisihTotalRp;
      } else if (hargaBeli > hargaBoq) {
        status = 'OVER_BUDGET';
        selisihUnitRp = hargaBoq - hargaBeli; // Negatif
        selisihTotalRp = selisihUnitRp * entry.totalQtyMasuk; // Negatif
        persenMargin = Math.round((selisihUnitRp / hargaBoq) * 1000) / 10;
        totalPembengkakanRp += Math.abs(selisihTotalRp);
      } else {
        status = 'SESUAI';
      }

      varianceRows.push({
        materialId: entry.barangId || normName,
        namaBarang: entry.nama_barang,
        satuan: entry.satuan,
        kodeBoq: targetBoq?.kode_boq,
        kategori: targetBoq?.kategori,
        isStockItem: targetBoq ? targetBoq.is_stock_item : true,
        totalQtyMasuk: entry.totalQtyMasuk,
        totalNilaiBeliRiil: entry.totalNilaiBeli,
        hargaSatuanBeliRiil: hargaBeli,
        hargaSatuanBoq: hargaBoq,
        selisihUnitRp,
        selisihTotalRp,
        persenMargin,
        status,
      });
    });

    // Urutkan: nominal selisih absolut terbesar paling atas
    varianceRows.sort((a, b) => Math.abs(b.selisihTotalRp) - Math.abs(a.selisihTotalRp));

    const hematCount = varianceRows.filter((r) => r.status === 'HEMAT').length;
    const overCount = varianceRows.filter((r) => r.status === 'OVER_BUDGET').length;
    const otherCount = varianceRows.filter((r) => r.status !== 'HEMAT' && r.status !== 'OVER_BUDGET').length;
    const netEfisiensiBelanjaRp = totalPenghematanRp - totalPembengkakanRp;

    // 4. Kalkulasi P&L Proyek Terpadu (Anti Double-Count: kurangkan belanja material kas dari kas keluar aktif)
    const nilaiKontrakBoq = contractStats.total || 0;
    const totalRealisasiMaterial = materialFinancialStats.totalInValue || 0;
    const totalRealisasiKasLainnya = Math.max(
      0,
      (cashSummaryMetrics.totalKeluarAktif || 0) - (cashSummaryMetrics.totalKeluarMaterial || 0)
    );
    const totalBiayaRiilProyek = totalRealisasiMaterial + totalRealisasiKasLainnya;
    const proyeksiLabaBersih = nilaiKontrakBoq - totalBiayaRiilProyek;
    const marginLabaPersen = nilaiKontrakBoq > 0 ? (proyeksiLabaBersih / nilaiKontrakBoq) * 100 : 0;

    return {
      varianceRows,
      hematCount,
      overCount,
      otherCount,
      totalPenghematanRp,
      totalPembengkakanRp,
      netEfisiensiBelanjaRp,
      nilaiKontrakBoq,
      totalRealisasiMaterial,
      totalRealisasiKasLainnya,
      totalBiayaRiilProyek,
      proyeksiLabaBersih,
      marginLabaPersen,
    };
  }, [
    physicalMaterials,
    stockMutations,
    items,
    tenantBranding.clientName,
    contractStats.total,
    materialFinancialStats.totalInValue,
    cashSummaryMetrics.totalKeluarAktif,
    cashSummaryMetrics.totalKeluarMaterial,
  ]);

  const displayedVarianceRows = useMemo(() => {
    let rows = profitAndVarianceStats.varianceRows;
    if (varianceFilter === 'HEMAT') {
      rows = rows.filter((r) => r.status === 'HEMAT');
    } else if (varianceFilter === 'OVER_BUDGET') {
      rows = rows.filter((r) => r.status === 'OVER_BUDGET');
    } else if (varianceFilter === 'OTHER') {
      rows = rows.filter((r) => r.status !== 'HEMAT' && r.status !== 'OVER_BUDGET');
    }
    return isVarianceExpanded ? rows : rows.slice(0, 4);
  }, [profitAndVarianceStats.varianceRows, varianceFilter, isVarianceExpanded]);

  return (
    <div className="space-y-6">
      {/* Top Banner & Quick Action Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 bg-white dark:bg-slate-900 p-5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm transition-colors">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setCurrentView('landing')}
              className="inline-flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors cursor-pointer mr-1"
              title="Kembali ke Beranda Proyek Cair"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Beranda</span>
            </button>
            <span className="text-slate-300 dark:text-slate-700">/</span>
            <span className="text-xs font-extrabold text-blue-600 dark:text-blue-400">
              Dasbor Proyek
            </span>
          </div>

          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Dasbor Analitik Proyek Cair
            </h1>
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
              Data Cloud Aktif
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 font-medium">
            Pemantauan arus barang keluar-masuk dan mutasi kas proyek {tenantBranding.projectName}.
          </p>
        </div>

        {/* Kolom Kanan: Logo words (Jauh Lebih Gede & Leluasa) + 1 Tombol Titik Tiga di Paling Kanan */}
        <div className="flex items-center justify-between sm:justify-end gap-3 sm:gap-4 shrink-0">
          {/* Banner Rata Kanan: words_PNG2 (Dark) & words_light (Light) dibuat jauh lebih GEDE & GAGAH */}
          <div className="flex items-center justify-center self-center shrink-0">
            <img
              src="/words_PNG2.png"
              alt="Proyek Cair"
              className="h-16 sm:h-20 lg:h-24 xl:h-28 w-auto max-w-[260px] sm:max-w-[340px] lg:max-w-[420px] xl:max-w-[480px] object-contain drop-shadow-md dark:block hidden transition-all hover:scale-[1.02]"
            />
            <img
              src="/words_light.png"
              alt="Proyek Cair"
              className="h-16 sm:h-20 lg:h-24 xl:h-28 w-auto max-w-[260px] sm:max-w-[340px] lg:max-w-[420px] xl:max-w-[480px] object-contain drop-shadow-md dark:hidden block transition-all hover:scale-[1.02]"
            />
          </div>

          {/* 1 Tombol Titik Tiga di Paling Kanan */}
          {(stockWriteAccess || (hasFinancialAccess && cashWriteAccess)) && (
            <div className="relative" ref={actionMenuRef}>
              <button
                type="button"
                onClick={() => setIsActionMenuOpen((prev) => !prev)}
                className={`p-2.5 sm:p-3 rounded-xl border transition-all cursor-pointer flex items-center justify-center shadow-xs ${
                  isActionMenuOpen
                    ? 'bg-blue-600 text-white border-blue-600 ring-2 ring-blue-500/30 shadow-md'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
                title="Pencatatan Transaksi Cepat (Mau nyatat apa hari ini?)"
                aria-label="Menu Pencatatan Transaksi Cepat"
                aria-expanded={isActionMenuOpen}
              >
                <MoreVertical className="w-5 h-5" />
              </button>

              {/* Kartu Popover: Mau nyatat apa hari ini? */}
              {isActionMenuOpen && (
                <div className="absolute right-0 top-full mt-2 w-[320px] sm:w-[360px] bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-4 z-50 animate-in fade-in zoom-in-95 duration-150">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 mb-3">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-lg bg-blue-50 dark:bg-blue-950/70 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                        <Sparkles className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-tight">
                          Mau nyatat apa hari ini?
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Pilih jenis mutasi yang ingin dibukukan:
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsActionMenuOpen(false)}
                      className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg transition-colors cursor-pointer"
                      title="Tutup Menu"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="space-y-2">
                    {/* 1. Catat Stok Masuk */}
                    {stockWriteAccess && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsActionMenuOpen(false);
                          onOpenStockModal('MASUK');
                        }}
                        className="w-full text-left p-3 rounded-xl border border-blue-100 dark:border-blue-950/60 bg-blue-50/40 dark:bg-blue-950/20 hover:bg-blue-100/60 dark:hover:bg-blue-950/50 hover:border-blue-300 dark:hover:border-blue-800 transition-all cursor-pointer group flex items-start gap-3"
                      >
                        <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0 mt-0.5 group-hover:scale-105 transition-transform">
                          <ArrowDownLeft className="w-4 h-4 text-blue-100" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-blue-900 dark:text-blue-300">
                              + Catat Stok Masuk
                            </span>
                            <span className="text-[9px] font-semibold px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300">
                              Gudang
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 leading-snug">
                            Penerimaan material/barang tiba dari toko atau supplier
                          </p>
                        </div>
                      </button>
                    )}

                    {/* 2. Catat Stok Keluar */}
                    {stockWriteAccess && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsActionMenuOpen(false);
                          onOpenStockModal('KELUAR');
                        }}
                        className="w-full text-left p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition-all cursor-pointer group flex items-start gap-3"
                      >
                        <div className="w-8 h-8 rounded-lg bg-slate-700 dark:bg-slate-700 text-white flex items-center justify-center shrink-0 mt-0.5 group-hover:scale-105 transition-transform">
                          <ArrowUpRight className="w-4 h-4 text-rose-300" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-900 dark:text-white">
                              - Catat Stok Keluar
                            </span>
                            <span className="text-[9px] font-semibold px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300">
                              Lapangan
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 leading-snug">
                            Pengeluaran material dari gudang ke pos pekerjaan fisik
                          </p>
                        </div>
                      </button>
                    )}

                    {/* 3. Catat Kas Masuk */}
                    {hasFinancialAccess && cashWriteAccess && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsActionMenuOpen(false);
                          onOpenCashModal('MASUK');
                        }}
                        className="w-full text-left p-3 rounded-xl border border-emerald-100 dark:border-emerald-950/60 bg-emerald-50/40 dark:bg-emerald-950/20 hover:bg-emerald-100/60 dark:hover:bg-emerald-950/50 hover:border-emerald-300 dark:hover:border-emerald-800 transition-all cursor-pointer group flex items-start gap-3"
                      >
                        <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 mt-0.5 group-hover:scale-105 transition-transform">
                          <ArrowDownLeft className="w-4 h-4 text-emerald-100" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-xs font-bold text-emerald-900 dark:text-emerald-300">
                              + Catat Kas Masuk
                            </span>
                            <div className="flex items-center gap-1">
                              {suggestCashInFirst && (
                                <span className="text-[9px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-600 text-white">
                                  Disarankan
                                </span>
                              )}
                              <span className="text-[9px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300">
                                Arus Kas
                              </span>
                            </div>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 leading-snug">
                            Penerimaan uang kas proyek dari termin klien atau modal
                          </p>
                        </div>
                      </button>
                    )}

                    {/* 4. Catat Kas Keluar */}
                    {hasFinancialAccess && cashWriteAccess && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsActionMenuOpen(false);
                          onOpenCashModal('KELUAR');
                        }}
                        className="w-full text-left p-3 rounded-xl border border-rose-100 dark:border-rose-950/60 bg-rose-50/40 dark:bg-rose-950/20 hover:bg-rose-100/60 dark:hover:bg-rose-950/50 hover:border-rose-300 dark:hover:border-rose-800 transition-all cursor-pointer group flex items-start gap-3"
                      >
                        <div className="w-8 h-8 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0 mt-0.5 group-hover:scale-105 transition-transform">
                          <ArrowUpRight className="w-4 h-4 text-rose-100" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-rose-900 dark:text-rose-300">
                              - Catat Kas Keluar
                            </span>
                            <span className="text-[9px] font-semibold px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300">
                              Belanja Kas
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 leading-snug">
                            Pengeluaran uang operasional atau belanja tunai lapangan
                          </p>
                        </div>
                      </button>
                    )}

                    {/* 5. Buat Surat Pesanan (PO Toko) — Khusus Clerk / Kontraktor (saat modul PO aktif) */}
                    {ENABLE_PROCUREMENT_MODULE && rolePermissions.canIssue && hasFinancialAccess && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsActionMenuOpen(false);
                          setProcurementTargetTab('NEEDS_STORES');
                          setCurrentView('procurement');
                        }}
                        className="w-full text-left p-3 rounded-xl border border-purple-100 dark:border-purple-950/60 bg-purple-50/40 dark:bg-purple-950/20 hover:bg-purple-100/60 dark:hover:bg-purple-950/50 hover:border-purple-300 dark:hover:border-purple-800 transition-all cursor-pointer group flex items-start gap-3"
                      >
                        <div className="w-8 h-8 rounded-lg bg-purple-600 text-white flex items-center justify-center shrink-0 mt-0.5 group-hover:scale-105 transition-transform">
                          <ShoppingBag className="w-4 h-4 text-purple-100" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-xs font-bold text-purple-900 dark:text-purple-300">
                              + Buat Surat Pesanan (PO)
                            </span>
                            <span className="text-[9px] font-semibold px-2 py-0.5 rounded-full bg-purple-100 dark:bg-purple-900/60 text-purple-700 dark:text-purple-300">
                              Pengadaan
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 leading-snug">
                            Pesan material BOQ ke toko rekanan dengan harga grosir terkunci
                          </p>
                        </div>
                      </button>
                    )}

                    {/* 6. Laporan Progres Harian (13 Poin + Permohonan ke Klien) */}
                    <button
                      type="button"
                      onClick={() => {
                        setIsActionMenuOpen(false);
                        setCurrentView('daily-progress');
                      }}
                      className="w-full text-left p-3 rounded-xl border border-sky-100 dark:border-sky-950/60 bg-sky-50/40 dark:bg-sky-950/20 hover:bg-sky-100/60 dark:hover:bg-sky-950/50 hover:border-sky-300 dark:hover:border-sky-800 transition-all cursor-pointer group flex items-start gap-3"
                    >
                      <div className="w-8 h-8 rounded-lg bg-sky-600 text-white flex items-center justify-center shrink-0 mt-0.5 group-hover:scale-105 transition-transform">
                        <FileText className="w-4 h-4 text-sky-100" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-xs font-bold text-sky-900 dark:text-sky-300">
                            + Laporan Progres Harian
                          </span>
                          <span className="text-[9px] font-semibold px-2 py-0.5 rounded-full bg-sky-100 dark:bg-sky-900/60 text-sky-700 dark:text-sky-300">
                            {dailyProgressKpi.openClientRequestsCount > 0
                              ? `${dailyProgressKpi.openClientRequestsCount} Permohonan`
                              : dailyProgressKpi.latestReportDate === getLocalDateIso()
                              ? 'Sudah Lapor'
                              : 'Belum Lapor'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 leading-snug">
                          Catat progres fisik, tenaga, K3, cuaca, foto & permohonan ke klien
                        </p>
                      </div>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Ringkasan Jadwal Induk & Kurva "S" (Aman Multi-POV: tanpa nominal Rp internal) */}
      {projectSchedule && scheduleSummary && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-start gap-3 flex-1 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200/70 dark:border-emerald-800/60 flex items-center justify-center shrink-0">
              <TrendingUp className="w-4 h-4" />
            </div>
            <div className="text-xs space-y-1 flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-slate-900 dark:text-white">
                  Jadwal & Kurva "S" Proyek
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold border bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
                  {scheduleSummary.isBeforeStart
                    ? 'Pra-Mulai'
                    : `Minggu ${scheduleSummary.currentWeek} / ${projectSchedule.total_weeks}`}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                    scheduleSummary.deviationPct >= 0
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                      : scheduleSummary.deviationPct >= -2
                      ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800'
                      : scheduleSummary.deviationPct >= -5
                      ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                      : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800'
                  }`}
                >
                  {scheduleSummary.statusLabel} ({scheduleSummary.deviationPct >= 0 ? '+' : ''}
                  {scheduleSummary.deviationPct.toFixed(2)}%)
                </span>
              </div>
              <div className="text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span>
                  Rencana Hari Ini:{' '}
                  <strong className="font-mono text-blue-700 dark:text-blue-300">
                    {scheduleSummary.plannedCumPct.toFixed(2)}%
                  </strong>
                </span>
                <span>·</span>
                <span>
                  Realisasi Fisik:{' '}
                  <strong className="font-mono text-emerald-700 dark:text-emerald-300">
                    {scheduleSummary.actualCumPct.toFixed(2)}%
                  </strong>
                </span>
                {scheduleSummary.activeWbsThisWeek.length > 0 && (
                  <>
                    <span>·</span>
                    <span>
                      {scheduleSummary.activeWbsThisWeek.length} sub-divisi aktif minggu ini
                    </span>
                  </>
                )}
              </div>
              {/* Mini Progress Bar Rencana vs Realisasi */}
              <div className="relative h-2 w-full max-w-md overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div
                  className="absolute inset-y-0 left-0 rounded-full bg-blue-300/70 dark:bg-blue-500/40"
                  style={{ width: `${Math.min(100, scheduleSummary.plannedCumPct)}%` }}
                />
                <div
                  className="absolute inset-y-0 left-0 rounded-full bg-emerald-500 dark:bg-emerald-400"
                  style={{ width: `${Math.min(100, scheduleSummary.actualCumPct)}%` }}
                />
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setDailyProgressTargetTab('SCHEDULE');
              setCurrentView('daily-progress');
            }}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
          >
            <span>Buka Kurva "S"</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Ringkasan Komitmen Pengadaan & PO Toko (Hanya bila modul PO diaktifkan) */}
      {ENABLE_PROCUREMENT_MODULE && hasFinancialAccess && (procurementSummary.activePoCount > 0 || procurementSummary.needOrderItemsCount > 0) && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 border border-purple-200/70 dark:border-purple-800/60 flex items-center justify-center shrink-0">
              <ShoppingBag className="w-4 h-4" />
            </div>
            <div className="text-xs space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-slate-900 dark:text-white">
                  Pengadaan & PO Toko
                </span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${procurementSummary.healthBadgeClass}`}>
                  {procurementSummary.healthLabel}
                </span>
              </div>
              <div className="text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span>
                  Komitmen Aktif: <strong className="text-slate-900 dark:text-white">{formatRupiah(procurementSummary.totalPoCommitmentRp)}</strong> ({procurementSummary.activePoCount} PO)
                </span>
                <span>·</span>
                <span>
                  Sisa Bayar PO: <strong className="text-slate-900 dark:text-white">{formatRupiah(procurementSummary.totalPoOutstandingRp)}</strong>
                </span>
                {procurementSummary.needOrderItemsCount > 0 && (
                  <>
                    <span>·</span>
                    <span className="text-amber-700 dark:text-amber-400 font-semibold">
                      {procurementSummary.needOrderItemsCount} material perlu dipesan
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setProcurementTargetTab(procurementSummary.activePoCount > 0 ? 'PO_LIST' : 'NEEDS_STORES');
              setCurrentView('procurement');
            }}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
          >
            <span>Kelola PO Toko</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Peringatan Kebutuhan Pengadaan Lanjutan BOQ (Hanya muncul jika masih ada sisa alokasi BOQ yang belum memiliki stok) */}
      {outOfStockCount > 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/50 rounded-xl p-4 flex items-start gap-3 transition-colors">
          <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="flex-1 text-xs">
            <span className="font-semibold text-amber-900 dark:text-amber-200">
              Kebutuhan Pengadaan Material: {outOfStockCount} pos pekerjaan masih memerlukan pengadaan material lanjutan.
            </span>{' '}
            <span className="text-amber-800 dark:text-amber-300/80">
              Terdapat pos pekerjaan BOQ yang belum terpenuhi dan stok gudang saat ini belum mencukupi.{' '}
              {isViewer ? (
                <span>Pantau kedatangan material melalui menu Mutasi Barang.</span>
              ) : (
                <>
                  Catat kedatangan barang dari toko langsung melalui tombol{' '}
                  <strong className="underline cursor-pointer" onClick={() => onOpenStockModal('MASUK')}>
                    + Catat Stok Masuk
                  </strong>{' '}
                  saat material tiba di lokasi proyek.
                </>
              )}
            </span>
          </div>
          <button
            onClick={() => setCurrentView('stock-mutations')}
            className="text-xs font-bold text-amber-900 dark:text-amber-300 hover:underline shrink-0"
          >
            Lihat Pos BOQ →
          </button>
        </div>
      )}

      {/* Banner Kritis Saldo Kas Habis — HANYA muncul pada K-4 (bebas alarm palsu pada K-1!) */}
      {hasFinancialAccess && cashSummaryMetrics.isCashCritical && (
        <div className="bg-rose-50 dark:bg-rose-950/35 border border-rose-300 dark:border-rose-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-3 transition-colors">
          <div className="flex items-start gap-3 flex-1 text-xs">
            <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-rose-900 dark:text-rose-200">
                Peringatan Kas Kritis (Saldo Habis): Saldo kas operasional proyek mencapai {formatRupiah(currentCashBalance)}.
              </span>{' '}
              <span className="text-rose-800 dark:text-rose-300/90">
                Pengeluaran kas lapangan tertahan sampai kas diisi ulang melalui pencairan termin atau modal kerja kontraktor.
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {cashWriteAccess && (
              <button
                type="button"
                onClick={() => onOpenCashModal('MASUK')}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs cursor-pointer"
              >
                + Catat Kas Masuk
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setCashTargetTab('SUMMARY');
                setCurrentView('cashflow');
              }}
              className="text-xs font-bold text-rose-900 dark:text-rose-200 hover:underline cursor-pointer"
            >
              Buka Mutasi Dana →
            </button>
          </div>
        </div>
      )}

      {/* KPI Cards Grid */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 ${!hasFinancialAccess ? 'lg:grid-cols-3' : 'lg:grid-cols-4'} gap-4`}>
        {/* Card 1: Saldo Kas Interaktif (Disembunyikan sepenuhnya untuk Viewer/Pengamat / Non-Finansial) */}
        {hasFinancialAccess && (
          <div
            onClick={() => {
              setCashTargetTab('SUMMARY');
              setCurrentView('cashflow');
            }}
            className={`bg-white dark:bg-slate-900 p-5 rounded-xl border shadow-sm transition-all cursor-pointer group ${
              cashSummaryMetrics.isCashCritical
                ? 'border-rose-300 dark:border-rose-800 hover:border-rose-500'
                : 'border-slate-200 dark:border-slate-800 hover:border-emerald-400 dark:hover:border-emerald-600'
            }`}
            title="Klik untuk membuka modul Mutasi Dana & Rekonsiliasi"
          >
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-300 gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                <span>Saldo Kas Proyek</span>
                <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${cashSummaryMetrics.healthBadgeClass}`}
              >
                {cashSummaryMetrics.healthLabel}
              </span>
            </div>
            <div
              className={`mt-2 text-2xl font-bold font-mono tracking-tight tabular-nums ${
                cashSummaryMetrics.isCashCritical
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              {cashAccess ? formatRupiah(currentCashBalance) : 'Akses terbatas'}
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300 font-medium border-t border-slate-100 dark:border-slate-800 pt-2">
              <span>Masuk: {cashAccess ? formatRupiah(totalCashIn) : '—'}</span>
              <span>Keluar: {cashAccess ? formatRupiah(totalCashOut) : '—'}</span>
            </div>
            {(cashSummaryMetrics.unreconciledStockReceiptsCount > 0 || cashSummaryMetrics.openKasbonCount > 0) && (
              <div className="mt-1.5 flex items-center justify-between text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
                <span>{cashSummaryMetrics.unreconciledStockReceiptsCount} Nota Belum Bayar</span>
                <span>{cashSummaryMetrics.openKasbonCount} Panjar Terbuka</span>
              </div>
            )}
          </div>
        )}

        {/* Card 2: Ruang Lingkup BOQ (Fisik untuk Viewer, Finansial Kontrak untuk Non-Viewer) */}
        {!hasFinancialAccess ? (
          <div
            onClick={() => setCurrentView('stock-mutations')}
            className="bg-white dark:bg-slate-900 p-5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm transition-all hover:border-cyan-400 dark:hover:border-cyan-600 cursor-pointer group"
            title="Klik untuk membuka Mutasi Barang & Pemantauan BOQ"
          >
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
              <span className="text-xs font-bold uppercase tracking-wider text-cyan-600 dark:text-cyan-400 flex items-center gap-1">
                <span>Ruang Lingkup Fisik BOQ</span>
                <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
              </span>
              <div className="w-8 h-8 rounded-lg bg-cyan-50 dark:bg-cyan-950/50 text-cyan-600 dark:text-cyan-400 flex items-center justify-center">
                <Boxes className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-2 text-2xl font-bold font-mono tracking-tight text-slate-900 dark:text-white tabular-nums">
              {items.length} Pos
            </div>
            <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-300 font-medium">
              Material: <span className="font-semibold text-slate-800 dark:text-slate-200">{items.filter(it => !isClientProvidedRemark(it.keterangan, tenantBranding.clientName) && it.is_stock_item !== false).length} Pos</span> · Upah &amp; Jasa: <span className="font-semibold text-slate-800 dark:text-slate-200">{items.filter(it => it.is_stock_item === false).length} Pos</span>
            </div>
            <div className="mt-2 flex items-center justify-between text-[10px] text-purple-600 dark:text-purple-400 border-t border-slate-100 dark:border-slate-800 pt-2 font-medium">
              <span>+ Aset Klien ({tenantBranding.clientName}): {imkItemCount} Pos Material</span>
              <span className="text-slate-600 dark:text-slate-300 font-normal">Fokus Fisik Lapangan</span>
            </div>
          </div>
        ) : (
          <div
            onClick={() => setCurrentView('stock-mutations')}
            className="bg-white dark:bg-slate-900 p-5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm transition-all hover:border-blue-400 dark:hover:border-blue-600 cursor-pointer group"
            title="Klik untuk membuka Mutasi Barang & Pemantauan BOQ"
          >
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
              <span className="text-xs font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400 flex items-center gap-1">
                <span>Nilai Kontrak Pelaksanaan</span>
                <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
              </span>
              <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                <Boxes className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-2 text-2xl font-bold font-mono tracking-tight text-slate-900 dark:text-white tabular-nums">
              {formatRupiah(contractStats.total)}
            </div>
            <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-300 font-medium">
              Material: <span className="font-semibold text-slate-800 dark:text-slate-200">{formatRupiah(contractStats.material)}</span> · Upah: <span className="font-semibold text-slate-800 dark:text-slate-200">{formatRupiah(contractStats.manpower)}</span>
            </div>
            <div className="mt-2 flex items-center justify-between text-[10px] text-purple-600 dark:text-purple-400 border-t border-slate-100 dark:border-slate-800 pt-2 font-medium">
              <span>+ Aset Klien ({tenantBranding.clientName}): {formatRupiah(contractStats.clientFreeIssue)}</span>
              <span className="text-slate-600 dark:text-slate-300 font-normal">Bruto: {formatRupiah(contractStats.bruto)}</span>
            </div>
          </div>
        )}

        {/* Card 3: Pos Pemenuhan BOQ */}
        <div
          onClick={() => setCurrentView('stock-mutations')}
          className="bg-white dark:bg-slate-900 p-5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm transition-all hover:border-emerald-400 dark:hover:border-emerald-600 cursor-pointer group"
          title={`Klik untuk melihat rincian pemenuhan ${items.length} pos item BOQ`}
        >
          <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200 flex items-center gap-1">
              <span>Pos Pemenuhan BOQ</span>
              <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
            </span>
            <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <PackageCheck className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums inline-block min-w-[2.5rem]">{items.length}</span>
            <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">Pos Pekerjaan & Material</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-300 font-medium flex items-center gap-1">
            <span className="font-semibold text-blue-600 dark:text-blue-400 inline-block min-w-[7rem]">{contractorItemCount} {tenantBranding.contractorName}</span>
            <span>·</span>
            <span className="font-semibold text-purple-600 dark:text-purple-400">{imkItemCount} Jatah Klien</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[10px] text-slate-600 dark:text-slate-300 border-t border-slate-100 dark:border-slate-800 pt-2">
            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{boqPosCounts.tuntas} Tuntas · {boqPosCounts.proses} Proses</span>
            <span className="text-sky-600 dark:text-sky-400 font-semibold">{boqPosCounts.siapPakai} Siap Pakai · {boqPosCounts.belumMasukAtauSerah} Belum Tiba</span>
          </div>
        </div>

        {/* Card 4: Volume Transaksi */}
        <div className="bg-white dark:bg-slate-900 p-5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm transition-colors">
          <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
            <span className="text-xs font-semibold uppercase tracking-wider">Aktivitas Mutasi</span>
            <div className="w-8 h-8 rounded-lg bg-purple-50 dark:bg-purple-950/50 text-purple-600 dark:text-purple-400 flex items-center justify-center">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
            <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {(() => {
                const activeStockCount = stockMutations.filter((m) => !m.is_batal && !m.is_ganti).length;
                const activeCashCount = cashMutations.filter((c) => !isCashRowExcluded(c)).length;
                return !hasFinancialAccess ? activeStockCount : activeStockCount + activeCashCount;
              })()}
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300 font-medium border-t border-slate-100 dark:border-slate-800 pt-2">
              <span>Stok: {stockMutations.filter((m) => !m.is_batal && !m.is_ganti).length} trx</span>
              {hasFinancialAccess && <span>Kas: {cashMutations.filter((c) => !isCashRowExcluded(c)).length} trx</span>}
            </div>
        </div>
      </div>

      {/* Bilah Khusus Finansial Pengadaan Material (Opsi B) */}
      {hasFinancialAccess && (
        <div className="bg-slate-50/90 dark:bg-slate-900/60 p-5 rounded-2xl border border-slate-200/90 dark:border-slate-800 space-y-4 transition-colors shadow-2xs">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-blue-100 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200/70 dark:border-blue-900/50">
                <Receipt className="w-4 h-4" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Realisasi Finansial Belanja Material
                  </h2>
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-100/70 dark:bg-blue-950/80 px-2 py-0.5 rounded-full border border-blue-200 dark:border-blue-800">
                    <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse"></span>
                    Audit Nota Riil
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 font-medium mt-0.5">
                  Pelacakan nilai belanja barang masuk terhadap pagu material kontrak BOQ {tenantBranding.projectName}.
                </p>
              </div>
            </div>
            <button
              onClick={() => setCurrentView('stock-mutations')}
              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 inline-flex items-center gap-1 self-start sm:self-auto py-1 px-2.5 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors"
            >
              <span>Buka Rincian Nota & Mutasi</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {/* Kartu 1: Belanja Material Masuk (Riil) */}
            <div
              onClick={() => setCurrentView('stock-mutations')}
              className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs hover:border-blue-400 dark:hover:border-blue-500 transition-all cursor-pointer group"
              title="Klik untuk melihat transaksi mutasi masuk"
            >
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  Belanja Masuk (Riil)
                </span>
                <div className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <ShoppingBag className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-2 text-xl font-bold font-mono tracking-tight text-slate-900 dark:text-white tabular-nums">
                {formatRupiah(materialFinancialStats.totalInValue)}
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-[11px]">
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                  {materialFinancialStats.penyerapanPercent.toFixed(1)}% Terserap
                </span>
                <span className="text-slate-600 dark:text-slate-300 font-medium">dari Pagu Material</span>
              </div>
              <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-[10px] text-slate-600 dark:text-slate-300 font-medium flex items-center justify-between">
                <span>Penyedia: <strong className="text-slate-800 dark:text-slate-200">{materialFinancialStats.mainStoreName}</strong></span>
                <span className="font-semibold text-blue-600 dark:text-blue-400">{materialFinancialStats.itemsWithPriceCount} item nota</span>
              </div>
            </div>

            {/* Kartu 2: Sisa Pagu Anggaran Material BOQ */}
            <div
              onClick={() => setCurrentView('stock-mutations')}
              className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs hover:border-cyan-400 dark:hover:border-cyan-500 transition-all cursor-pointer group"
              title="Klik untuk membuka pemantauan BOQ"
            >
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  Sisa Pagu Material BOQ
                </span>
                <div className="w-7 h-7 rounded-lg bg-cyan-50 dark:bg-cyan-950/60 text-cyan-600 dark:text-cyan-400 flex items-center justify-center">
                  <Coins className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-2 text-xl font-bold font-mono tracking-tight text-slate-900 dark:text-white tabular-nums">
                {formatRupiah(materialFinancialStats.sisaPaguMaterial)}
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-[11px]">
                <span className="font-semibold text-cyan-600 dark:text-cyan-400">
                  {(100 - materialFinancialStats.penyerapanPercent).toFixed(1)}% Sisa Aman
                </span>
                <span className="text-slate-600 dark:text-slate-300 font-medium">tersedia</span>
              </div>
              <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-[10px] text-slate-600 dark:text-slate-300 font-medium flex items-center justify-between">
                <span>Pagu Total Material:</span>
                <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{formatRupiah(materialFinancialStats.boqMaterialBudget)}</span>
              </div>
            </div>

            {/* Kartu 3: Valuasi Aset Stok di Gudang */}
            <div
              onClick={() => setCurrentView('stock-mutations')}
              className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs hover:border-amber-400 dark:hover:border-amber-500 transition-all cursor-pointer group"
              title="Klik untuk melihat stok barang di gudang"
            >
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  Valuasi Stok Gudang
                </span>
                <div className="w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                  <Warehouse className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-2 text-xl font-bold font-mono tracking-tight text-slate-900 dark:text-white tabular-nums">
                {formatRupiah(materialFinancialStats.warehouseStockValue)}
              </div>
              <div className="mt-1 text-[11px] text-amber-600 dark:text-amber-400 font-semibold">
                Aset fisik siap pakai ke lapangan
              </div>
              <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-[10px] text-slate-600 dark:text-slate-300 font-medium flex items-center justify-between">
                <span>Gudang Utama Proyek</span>
                <span className="font-semibold text-slate-800 dark:text-slate-200">Stok riil aktif</span>
              </div>
            </div>

            {/* Kartu 4: Realisasi Terpasang / Keluar ke Pekerjaan */}
            <div
              onClick={() => setCurrentView('stock-mutations')}
              className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs hover:border-indigo-400 dark:hover:border-indigo-500 transition-all cursor-pointer group"
              title="Klik untuk melihat pemakaian material ke lapangan"
            >
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  Material Terpakai (Keluar)
                </span>
                <div className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                  <Layers className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-2 text-xl font-bold font-mono tracking-tight text-slate-900 dark:text-white tabular-nums">
                {formatRupiah(
                  materialFinancialStats.materialOutValue > 0
                    ? materialFinancialStats.materialOutValue
                    : materialFinancialStats.totalOutValue
                )}
              </div>
              <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-300 font-medium">
                {materialFinancialStats.totalOutValue === 0 ? (
                  'Belum ada pengeluaran fisik'
                ) : (
                  <span>
                    Teralokasi ke pos pekerjaan
                    {materialFinancialStats.totalOutValue > materialFinancialStats.materialOutValue && (
                      <span className="block text-[10px] text-indigo-600 dark:text-indigo-400 font-semibold mt-0.5">
                        + {formatRupiah(materialFinancialStats.totalOutValue - materialFinancialStats.materialOutValue)} Jasa/Upah BOQ (Total: {formatRupiah(materialFinancialStats.totalOutValue)})
                      </span>
                    )}
                  </span>
                )}
              </div>
              <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-[10px] text-slate-600 dark:text-slate-300 font-medium flex items-center justify-between">
                <span>Realisasi Lapangan</span>
                <span className="font-semibold text-indigo-600 dark:text-indigo-400">Pos Pekerjaan BOQ</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Analisis Laba – Rugi & Deviasi Harga Satuan BOQ (Hanya untuk Internal / Berhak Finansial) */}
      {hasFinancialAccess && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden transition-colors">
          {/* Header Bagian */}
          <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shrink-0 shadow-sm mt-0.5">
                <Scale className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    Analisis Laba – Rugi &amp; Deviasi Harga Satuan BOQ
                  </h2>
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                      profitAndVarianceStats.proyeksiLabaBersih >= 0
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                        : 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800'
                    }`}
                  >
                    {profitAndVarianceStats.proyeksiLabaBersih >= 0 ? (
                      <TrendingUp className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <TrendingDown className="w-3 h-3 text-rose-600 dark:text-rose-400" />
                    )}
                    <span>
                      {profitAndVarianceStats.proyeksiLabaBersih >= 0 ? 'Surplus Laba' : 'Defisit Anggaran'} (
                      {profitAndVarianceStats.marginLabaPersen.toFixed(1)}%)
                    </span>
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Membandingkan akumulasi pengeluaran terhadap kontrak BOQ serta mendeteksi penghematan / pembengkakan harga beli riil per unit material.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 self-start md:self-auto">
              <button
                type="button"
                onClick={() => setCurrentView('stock-mutations')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700/80 text-xs font-bold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
              >
                <span>Buka Master BOQ</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 4 Kartu Metrik Laba Rugi */}
          <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 bg-slate-50/60 dark:bg-slate-900/40 border-b border-slate-100 dark:border-slate-800">
            {/* Metrik 1: Nilai Kontrak BOQ Kontraktor */}
            <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Pagu Kontrak BOQ Kontraktor
              </span>
              <div className="mt-1.5 text-lg font-bold font-mono tracking-tight text-slate-900 dark:text-white tabular-nums">
                {formatRupiah(profitAndVarianceStats.nilaiKontrakBoq)}
              </div>
              <div className="mt-2 text-[10px] text-slate-500 dark:text-slate-400 flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-1.5">
                <span>Material: {formatRupiah(contractStats.material)}</span>
                <span>Upah: {formatRupiah(contractStats.manpower)}</span>
              </div>
            </div>

            {/* Metrik 2: Total Realisasi Beban Riil */}
            <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Total Realisasi Beban Riil
              </span>
              <div className="mt-1.5 text-lg font-bold font-mono tracking-tight text-rose-700 dark:text-rose-400 tabular-nums">
                {formatRupiah(profitAndVarianceStats.totalBiayaRiilProyek)}
              </div>
              <div className="mt-2 text-[10px] text-slate-500 dark:text-slate-400 flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-1.5">
                <span>Belanja: {formatRupiah(profitAndVarianceStats.totalRealisasiMaterial)}</span>
                <span>Kas/Upah: {formatRupiah(profitAndVarianceStats.totalRealisasiKasLainnya)}</span>
              </div>
            </div>

            {/* Metrik 3: Proyeksi Laba Bersih Berjalan */}
            <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Proyeksi Laba Berjalan
              </span>
              <div
                className={`mt-1.5 text-lg font-bold font-mono tracking-tight tabular-nums ${
                  profitAndVarianceStats.proyeksiLabaBersih >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {profitAndVarianceStats.proyeksiLabaBersih >= 0 ? '+' : ''}
                {formatRupiah(profitAndVarianceStats.proyeksiLabaBersih)}
              </div>
              <div className="mt-2 text-[10px] text-slate-500 dark:text-slate-400 flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-1.5">
                <span>Margin Kontrak:</span>
                <span
                  className={`font-mono font-bold ${
                    profitAndVarianceStats.marginLabaPersen >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {profitAndVarianceStats.marginLabaPersen.toFixed(1)}%
                </span>
              </div>
            </div>

            {/* Metrik 4: Efisiensi Harga Satuan Material */}
            <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Efisiensi Harga Satuan Material
              </span>
              <div
                className={`mt-1.5 text-lg font-bold font-mono tracking-tight tabular-nums ${
                  profitAndVarianceStats.netEfisiensiBelanjaRp >= 0
                    ? 'text-teal-700 dark:text-teal-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {profitAndVarianceStats.netEfisiensiBelanjaRp >= 0 ? '+' : ''}
                {formatRupiah(profitAndVarianceStats.netEfisiensiBelanjaRp)}
              </div>
              <div className="mt-2 text-[10px] text-slate-500 dark:text-slate-400 flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-1.5">
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                  ✓ {profitAndVarianceStats.hematCount} Hemat
                </span>
                <span className="text-rose-600 dark:text-rose-400 font-semibold">
                  {profitAndVarianceStats.overCount > 0 ? `⚠ ${profitAndVarianceStats.overCount} Melebihi Pagu` : '0 Melebihi Pagu'}
                </span>
              </div>
            </div>
          </div>

          {/* Subheader Tabel & Filter Cepat */}
          <div className="px-5 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900">
            <div className="flex items-center gap-2">
              <Tag className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Rincian Deviasi Harga Satuan Material (Acuan BOQ vs Riil Nota):
              </span>
            </div>

            {/* Filter Tabs */}
            <div className="flex flex-wrap items-center gap-1 text-[11px]">
              <button
                type="button"
                onClick={() => setVarianceFilter('ALL')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                  varianceFilter === 'ALL'
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                Semua ({profitAndVarianceStats.varianceRows.length})
              </button>
              <button
                type="button"
                onClick={() => setVarianceFilter('HEMAT')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition-colors cursor-pointer flex items-center gap-1 ${
                  varianceFilter === 'HEMAT'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50'
                }`}
              >
                <span>🟢 Hemat</span>
                <span className="font-mono">({profitAndVarianceStats.hematCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setVarianceFilter('OVER_BUDGET')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition-colors cursor-pointer flex items-center gap-1 ${
                  varianceFilter === 'OVER_BUDGET'
                    ? 'bg-rose-600 text-white'
                    : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50'
                }`}
              >
                <span>🔴 Melebihi Pagu</span>
                <span className="font-mono">({profitAndVarianceStats.overCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setVarianceFilter('OTHER')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                  varianceFilter === 'OTHER'
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                Lainnya ({profitAndVarianceStats.otherCount})
              </button>
            </div>
          </div>

          {/* Tabel Rincian Deviasi Harga Satuan */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100/80 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 font-bold uppercase tracking-wider text-[10px]">
                  <th className="py-2.5 px-4">Nama Material &amp; Satuan</th>
                  <th className="py-2.5 px-3 text-center">Vol. Masuk</th>
                  <th className="py-2.5 px-3.5 text-right">Harga Satuan BOQ</th>
                  <th className="py-2.5 px-3.5 text-right">Harga Beli Riil</th>
                  <th className="py-2.5 px-3.5 text-right">Deviasi / Unit</th>
                  <th className="py-2.5 px-4 text-right">Dampak Total Untung/(Rugi)</th>
                  <th className="py-2.5 px-3 text-center">Status Efisiensi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {displayedVarianceRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      Tidak ada material dalam kategori filter ini.
                    </td>
                  </tr>
                ) : (
                  displayedVarianceRows.map((row) => {
                    const isHemat = row.status === 'HEMAT';
                    const isOver = row.status === 'OVER_BUDGET';
                    const isNonBoq = row.status === 'NON_BOQ';
                    const isNoPrice = row.status === 'BELUM_ADA_HARGA';

                    return (
                      <tr
                        key={row.materialId}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {row.namaBarang}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                            {row.kodeBoq && (
                              <span className="font-mono bg-slate-100 dark:bg-slate-800 px-1.5 py-0.2 rounded font-bold">
                                {row.kodeBoq}
                              </span>
                            )}
                            <span>{row.kategori || 'Material Proyek'}</span>
                          </div>
                        </td>

                        <td className="py-3 px-3 text-center font-mono text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {row.totalQtyMasuk.toLocaleString('id-ID')} {row.satuan}
                        </td>

                        <td className="py-3 px-3.5 text-right font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {row.hargaSatuanBoq > 0 ? (
                            formatRupiah(row.hargaSatuanBoq)
                          ) : (
                            <span className="text-slate-400">Non-BOQ</span>
                          )}
                        </td>

                        <td className="py-3 px-3.5 text-right font-mono font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                          {row.hargaSatuanBeliRiil > 0 ? (
                            formatRupiah(row.hargaSatuanBeliRiil)
                          ) : (
                            <span className="text-amber-600 dark:text-amber-400 text-[11px]">Nota Menyusul</span>
                          )}
                        </td>

                        <td className="py-3 px-3.5 text-right font-mono whitespace-nowrap">
                          {isHemat ? (
                            <div>
                              <div className="font-bold text-emerald-600 dark:text-emerald-400">
                                +{formatRupiah(row.selisihUnitRp)}
                              </div>
                              <div className="text-[10px] text-emerald-700 dark:text-emerald-300 font-semibold">
                                Hemat {row.persenMargin}%
                              </div>
                            </div>
                          ) : isOver ? (
                            <div>
                              <div className="font-bold text-rose-600 dark:text-rose-400">
                                {formatRupiah(row.selisihUnitRp)}
                              </div>
                              <div className="text-[10px] text-rose-700 dark:text-rose-300 font-semibold">
                                Boros {Math.abs(row.persenMargin)}%
                              </div>
                            </div>
                          ) : isNoPrice ? (
                            <span className="text-slate-400">—</span>
                          ) : (
                            <span className="text-slate-500 font-medium">Sesuai (0%)</span>
                          )}
                        </td>

                        <td className="py-3 px-4 text-right font-mono whitespace-nowrap">
                          {isHemat ? (
                            <span className="font-bold text-emerald-700 dark:text-emerald-300">
                              +{formatRupiah(row.selisihTotalRp)}
                            </span>
                          ) : isOver ? (
                            <span className="font-bold text-rose-700 dark:text-rose-300">
                              {formatRupiah(row.selisihTotalRp)}
                            </span>
                          ) : (
                            <span className="text-slate-400">Rp 0</span>
                          )}
                        </td>

                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          {isHemat ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800">
                              ✓ Hemat
                            </span>
                          ) : isOver ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-800 border border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800">
                              ⚠ Melebihi Pagu
                            </span>
                          ) : isNoPrice ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800">
                              Belum Berharga
                            </span>
                          ) : isNonBoq ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
                              Non-BOQ
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
                              Sesuai Target
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Footer Ekspansi / Ciutkan */}
          {profitAndVarianceStats.varianceRows.length > 4 && (
            <div className="p-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 flex items-center justify-between text-xs">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                Menampilkan {displayedVarianceRows.length} dari {profitAndVarianceStats.varianceRows.length} material yang telah masuk gudang.
              </span>
              <button
                type="button"
                onClick={() => setIsVarianceExpanded((prev) => !prev)}
                className="inline-flex items-center gap-1 font-bold text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer"
              >
                <span>{isVarianceExpanded ? 'Ciutkan Baris' : `Tampilkan Seluruh ${profitAndVarianceStats.varianceRows.length} Material`}</span>
                <ChevronRight className={`w-3.5 h-3.5 transition-transform ${isVarianceExpanded ? '-rotate-90' : 'rotate-90'}`} />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Two-Column Analytics: Recent Stock vs Recent Cash Mutations */}
      <div className={`grid grid-cols-1 ${!hasFinancialAccess ? 'lg:grid-cols-1' : 'lg:grid-cols-2'} gap-6`}>
        {/* Left: Recent Stock Mutations */}
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col transition-colors">
          <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Boxes className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Mutasi Barang Terkini</h2>
            </div>
            <button
              onClick={() => setCurrentView('stock-mutations')}
              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 flex items-center gap-1"
            >
              <span>Lihat Semua</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 flex-1">
            {stockMutations.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-600 dark:text-slate-300 font-medium">
                Belum ada transaksi mutasi barang.
              </div>
            ) : (
              stockMutations.slice(0, 2).map((mut) => (
                <div key={mut.id} className="p-3.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/50 transition-colors flex items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-7 h-7 rounded-lg flex items-center justify-center text-[10px] font-bold shrink-0 mt-0.5 ${
                        mut.jenis === 'MASUK'
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800'
                          : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800'
                      }`}
                      title={mut.jenis === 'MASUK' ? 'Barang Masuk' : 'Barang Keluar'}
                    >
                      {mut.jenis === 'MASUK' ? <ArrowDownLeft className="w-3.5 h-3.5" /> : <ArrowUpRight className="w-3.5 h-3.5" />}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {mut.nama_barang}
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-300 font-medium truncate mt-0.5">
                        {mut.tujuan_keperluan}
                      </div>
                      <div className="text-[10px] text-slate-600 dark:text-slate-300 mt-0.5 flex items-center gap-2">
                        <span>PIC: {mut.pic_penerima_penyerah}</span>
                        <span>·</span>
                        <span>{formatDateTime(mut.tanggal)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div
                      className={`text-xs font-bold font-mono tabular-nums ${
                        mut.jenis === 'MASUK' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {mut.jenis === 'MASUK' ? '+' : '-'} {mut.jumlah} {mut.satuan}
                    </div>
                    <div className="text-[10px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono">
                      Sisa: {mut.stok_sesudah} {mut.satuan}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right: Recent Cash Mutations (Kas Masuk/Keluar/Untuk Apa/Saldo) - Disembunyikan bila tanpa akses finansial */}
        {hasFinancialAccess && (
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col transition-colors">
            <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <WalletCards className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">Buku Mutasi Kas Terkini</h2>
              </div>
              <button
                onClick={() => setCurrentView('cashflow')}
                className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-300 flex items-center gap-1"
              >
                <span>Lihat Semua</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 flex-1">
              {cashMutations.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-600 dark:text-slate-300 font-medium">
                  {cashAccess?'Belum ada transaksi kas.':'Data kas tidak tersedia untuk role akun ini.'}
                </div>
              ) : (
                cashMutations.slice(0, 2).map((c) => {
                  const excluded = isCashRowExcluded(c);
                  return (
                  <div key={c.id} className={`p-3.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/50 transition-colors flex items-center justify-between gap-3 ${excluded ? 'opacity-55' : ''}`}>
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={`w-7 h-7 rounded-lg flex items-center justify-center text-[10px] font-bold shrink-0 mt-0.5 ${
                          c.jenis === 'MASUK'
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800'
                            : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800'
                        }`}
                        title={c.jenis === 'MASUK' ? 'Kas Masuk' : 'Kas Keluar'}
                      >
                        {c.jenis === 'MASUK' ? <ArrowDownLeft className="w-3.5 h-3.5" /> : <ArrowUpRight className="w-3.5 h-3.5" />}
                      </div>
                      <div className="min-w-0">
                        <div className={`text-xs font-semibold text-slate-900 dark:text-slate-100 truncate ${excluded ? 'line-through' : ''}`}>
                          {c.untuk_apa}
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-300 font-medium mt-0.5 flex items-center gap-2">
                          <span>{c.kategori_keperluan}</span>
                          <span>·</span>
                          <span>PIC: {c.pic}</span>
                        </div>
                        <div className="text-[10px] text-slate-600 dark:text-slate-300 mt-0.5">
                          {formatDateTime(c.tanggal)}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div
                        className={`text-xs font-bold font-mono tabular-nums ${
                          excluded ? 'line-through text-slate-400' : c.jenis === 'MASUK' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {c.jenis === 'MASUK' ? '+' : '-'} {formatRupiah(c.jumlah_rp)}
                      </div>
                      <div className="text-[10px] text-slate-600 dark:text-slate-400 mt-0.5 font-mono">
                        {excluded ? (c.is_ganti ? 'Diganti' : 'Batal') : `Saldo: ${formatRupiah(c.saldo_setelah)}`}
                      </div>
                    </div>
                  </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* Quick Export PDF Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4 border border-indigo-900/60 shadow-xl relative overflow-hidden">
        <div className="space-y-1.5 relative z-10">
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="w-8 h-8 rounded-xl bg-blue-500/20 text-blue-400 flex items-center justify-center shrink-0 border border-blue-400/30">
              <FileText className="w-4 h-4 text-blue-400" />
            </div>
            <h3 className="text-sm sm:text-base font-extrabold tracking-tight">
              Cetak Laporan Otomatis & QR Code Validasi
            </h3>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-500/30">
              PDF Siap Cetak
            </span>
          </div>
          <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
            Hasilkan dokumen laporan resmi dan rekapitulasi kerja berformat PDF langsung dari transaksi riil proyek, lengkap dengan QR code registrasi validasi, checksum snapshot integritas data, dan kop perusahaan.
          </p>
        </div>
        <button
          onClick={() => setCurrentView('reports')}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-xl transition-all shadow-md hover:shadow-blue-500/25 shrink-0 cursor-pointer relative z-10"
        >
          <ShieldCheck className="w-4 h-4" />
          <span>Buka Studio Laporan PDF ➔</span>
        </button>
      </div>
    </div>
  );
};
