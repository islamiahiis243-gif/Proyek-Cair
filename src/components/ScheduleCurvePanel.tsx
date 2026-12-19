import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudRain,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  Image as ImageIcon,
  Package,
  Pause,
  Play,
  RefreshCw,
  Save,
  Scale,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  Unlock,
  Wallet,
  Lock,
  Minus,
  Plus,
} from 'lucide-react';
import type {
  DailyProgressReport,
  ImpersonateRole,
  ItemBarang,
  MutasiBarang,
  MutasiKas,
  ProjectSchedule,
  ProjectScheduleItem,
  ProjectScheduleRevision,
  ProjectWeatherLog,
  PurchaseOrder,
  ScheduleProgressStatus,
  ScheduleWeeklyActualPoint,
  WarehouseNavigationTarget,
} from '../types';
import {
  addDaysToIso,
  applyClerkStatusUpdate,
  buildWbsBoqDrilldown,
  buildWbsScheduleStepTicks,
  canRoleEditScheduleItem,
  computeSuggestedActualPct,
  evaluateAutoLiveCurve,
  evaluateBoqBaselineDrift,
  evaluateClientSuppliedReadiness,
  evaluateContractorClientMitigation,
  evaluateEarnedValueMetrics,
  evaluateLookAheadMaterialAlerts,
  evaluateOutOfSequenceStatus,
  evaluateProgressMaterialGuardrail,
  evaluateScheduleProgress,
  extractNonBoqVoItems,
  getRoleHierarchyRank,
  matchBoqItemsToWbs,
  NonBoqVoSummaryItem,
  recalculateScheduleWeightsFromBoq,
  stepWbsPctByHalfSchedule,
} from '../lib/scheduleEngine';
import { exportScheduleCurve } from '../lib/curveExporter';
import { getLocalDateIso } from '../lib/dailyProgressEngine';
import { formatRoleLabel } from '../lib/formatters';
import { ScheduleSetupModal } from './ScheduleSetupModal';

interface ScheduleCurvePanelProps {
  schedule: ProjectSchedule | null;
  scheduleRevisions?: ProjectScheduleRevision[];
  dailyReports: DailyProgressReport[];
  weatherLogs: ProjectWeatherLog[];
  materials: ItemBarang[];
  transactions: MutasiBarang[];
  purchaseOrders: PurchaseOrder[];
  cashTransactions?: MutasiKas[];
  isClientViewer: boolean;
  activeRole?: ImpersonateRole;
  canViewFinancials?: boolean;
  canUpdateProgress: boolean; // Klerk & Atasan dapat input/koreksi progres (Klien tetap read-only)
  canManageSchedule: boolean; // Non-viewer yang bisa impor/atur jadwal
  projectName?: string;
  contractorName?: string;
  clientName?: string;
  onSaveSchedule: (
    draft: Omit<ProjectSchedule, 'id' | 'project_id' | 'workspace_id' | 'created_at' | 'updated_at'>,
    options?: { changeReason?: string; changeSource?: string }
  ) => Promise<{ success: boolean; message: string }>;
  onUpdateWbsProgress: (
    updatedItems: ProjectScheduleItem[],
    correctionNote?: string,
    options?: { unlockIds?: string[]; updatedWeeklySeries?: ScheduleWeeklyActualPoint[] }
  ) => Promise<{ success: boolean; message: string }>;
  onOpenClientReview?: () => void;
  onPromoteNonBoqToAddendum?: (payload: {
    txId: string;
    targetWbsCode?: string;
    namaBarang: string;
    satuan: string;
    qtyBoq: number;
    hargaSatuan: number;
    kategori?: string;
    catatanAddendum?: string;
    autoSyncSchedule?: boolean;
  }) => Promise<{ success: boolean; message: string; boqCode?: string }>;
  onOpenProcurement?: () => void;
  onOpenWarehouse?: (target?: WarehouseNavigationTarget) => void;
  onOpenCashflow?: () => void;
  onQuickStockAction?: (item: ItemBarang, type: 'MASUK' | 'KELUAR') => void;
  onQuickCashAction?: (purpose: string) => void;
  onNotify: (type: 'ok' | 'err', message: string) => void;
}

const formatRupiah = (n: number) =>
  `Rp ${Math.round(Number(n) || 0).toLocaleString('id-ID')}`;

export const ScheduleCurvePanel: React.FC<ScheduleCurvePanelProps> = ({
  schedule,
  scheduleRevisions = [],
  dailyReports,
  weatherLogs,
  materials,
  transactions,
  purchaseOrders,
  cashTransactions = [],
  isClientViewer,
  activeRole = isClientViewer ? 'Viewer/Pengamat' : 'Spv.',
  canViewFinancials = !isClientViewer,
  canUpdateProgress,
  canManageSchedule,
  projectName,
  contractorName,
  clientName,
  onSaveSchedule,
  onUpdateWbsProgress,
  onOpenClientReview,
  onPromoteNonBoqToAddendum,
  onOpenProcurement,
  onOpenWarehouse,
  onOpenCashflow,
  onQuickStockAction,
  onQuickCashAction,
  onNotify,
}) => {
  const [setupOpen, setSetupOpen] = useState(false);
  const [localItems, setLocalItems] = useState<ProjectScheduleItem[]>([]);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [savingProgress, setSavingProgress] = useState(false);
  const [syncingBaseline, setSyncingBaseline] = useState(false);
  const [expandedWbsIds, setExpandedWbsIds] = useState<Set<string>>(new Set());
  const [hoveredWeek, setHoveredWeek] = useState<number | null>(null);
  const [showAllPointLabels, setShowAllPointLabels] = useState<boolean>(false);
  const [showWeeklyNumbersTable, setShowWeeklyNumbersTable] = useState<boolean>(true);
  const [curveExportMenuOpen, setCurveExportMenuOpen] = useState<boolean>(false);
  const [exportingCurve, setExportingCurve] = useState<'png' | 'pdf' | null>(null);
  const [voPanelOpen, setVoPanelOpen] = useState(false);
  const [promotingVo, setPromotingVo] = useState<NonBoqVoSummaryItem | null>(null);
  const [addendumQaStep, setAddendumQaStep] = useState<1 | 2 | 3>(1);
  const [addendumWbsCode, setAddendumWbsCode] = useState('');
  const [addendumQty, setAddendumQty] = useState('');
  const [addendumUnitPrice, setAddendumUnitPrice] = useState('');
  const [addendumNote, setAddendumNote] = useState('');
  const [addendumAutoSync, setAddendumAutoSync] = useState(true);
  const [submittingAddendum, setSubmittingAddendum] = useState(false);
  const [revisionsModalOpen, setRevisionsModalOpen] = useState(false);
  const [confirmSaveProgressOpen, setConfirmSaveProgressOpen] = useState(false);
  const [progressCorrectionNote, setProgressCorrectionNote] = useState('');
  const [pendingUnlockIds, setPendingUnlockIds] = useState<string[]>([]);

  const todayIso = getLocalDateIso();
  const actorRank = getRoleHierarchyRank(activeRole);
  const isHigherSupervisor = actorRank > 1;

  useEffect(() => {
    setLocalItems(schedule?.items || []);
    setHasUnsavedChanges(false);
    setPendingUnlockIds([]);
  }, [schedule]);

  const effectiveSchedule = useMemo<ProjectSchedule | null>(() => {
    if (!schedule) return null;
    return { ...schedule, items: localItems };
  }, [schedule, localItems]);

  const evaluation = useMemo(() => {
    if (!effectiveSchedule) return null;
    return evaluateScheduleProgress(effectiveSchedule, dailyReports, weatherLogs, todayIso);
  }, [effectiveSchedule, dailyReports, weatherLogs, todayIso]);

  const suggestionsById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeSuggestedActualPct>>();
    if (!effectiveSchedule) return map;
    for (const item of effectiveSchedule.items) {
      map.set(
        item.id,
        computeSuggestedActualPct(
          item,
          materials,
          transactions,
          todayIso,
          effectiveSchedule,
          clientName
        )
      );
    }
    return map;
  }, [effectiveSchedule, materials, transactions, todayIso, clientName]);

  const lookAheadAlerts = useMemo(() => {
    if (!effectiveSchedule || isClientViewer) return [];
    return evaluateLookAheadMaterialAlerts(
      effectiveSchedule,
      materials,
      transactions,
      purchaseOrders,
      todayIso,
      2,
      clientName
    );
  }, [effectiveSchedule, isClientViewer, materials, transactions, purchaseOrders, todayIso, clientName]);

  const showFinancials = !isClientViewer && Boolean(canViewFinancials);

  // 1. Deteksi Selisih Baseline BOQ vs Kurva "S" (Khusus Kontraktor dengan akses finansial)
  const baselineDrift = useMemo(() => {
    if (!effectiveSchedule || !showFinancials) return null;
    return evaluateBoqBaselineDrift(effectiveSchedule, materials);
  }, [effectiveSchedule, showFinancials, materials]);

  // 2. Earned Value vs Biaya Riil (EV vs AC — Khusus Kontraktor berakses finansial, 100% tersembunyi dari Klien)
  const earnedValue = useMemo(() => {
    if (!effectiveSchedule || !evaluation || !showFinancials) return null;
    return evaluateEarnedValueMetrics(effectiveSchedule, evaluation, cashTransactions);
  }, [effectiveSchedule, evaluation, showFinancials, cashTransactions]);

  // 3. Guardrail Keselarasan Fisik vs Pemakaian Material BOQ
  const guardrailsById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateProgressMaterialGuardrail>>();
    if (!effectiveSchedule || isClientViewer) return map;
    for (const item of effectiveSchedule.items) {
      map.set(item.id, evaluateProgressMaterialGuardrail(item, suggestionsById.get(item.id)));
    }
    return map;
  }, [effectiveSchedule, isClientViewer, suggestionsById]);

  const guardrailWarningCount = useMemo(() => {
    let count = 0;
    for (const g of guardrailsById.values()) if (g.hasWarning) count++;
    return count;
  }, [guardrailsById]);

  // 4. Drill-Down Item BOQ-AllItem (Material + Jasa/Upah/Alat) untuk seluruh baris WBS (mendukung BOQ Reff. komposit, pemisahan fase, & porsi alokasi upah)
  const drilldownByWbsId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof buildWbsBoqDrilldown>>();
    if (!effectiveSchedule) return map;
    const curWeek = evaluation?.currentWeek || 0;
    for (const it of effectiveSchedule.items) {
      map.set(
        it.id,
        buildWbsBoqDrilldown(it, materials, transactions, purchaseOrders, clientName, {
          actualPct: it.actual_pct,
          startWeek: it.start_week,
          endWeek: it.end_week,
          currentWeek: curWeek,
          wbsBudgetRp: it.budget_rp,
          allScheduleItems: effectiveSchedule.items,
        })
      );
    }
    return map;
  }, [effectiveSchedule, evaluation, materials, transactions, purchaseOrders, clientName]);

  // 5. Indikator Kesiapan Material & Lingkup Jatah Klien Rp 0 (Non-Bobot Kontrak, Aman Multi-POV)
  const clientSuppliedReadiness = useMemo(
    () => evaluateClientSuppliedReadiness(materials, transactions, clientName),
    [materials, transactions, clientName]
  );
  const [showClientReadinessGroups, setShowClientReadinessGroups] = useState(false);

  const expandableWbsIds = useMemo(() => {
    const ids: string[] = [];
    for (const [id, rows] of drilldownByWbsId.entries()) {
      if (rows.length > 0) ids.push(id);
    }
    return ids;
  }, [drilldownByWbsId]);

  const allExpandableOpen =
    expandableWbsIds.length > 0 && expandableWbsIds.every((id) => expandedWbsIds.has(id));

  const toggleExpandWbs = (id: string) => {
    setExpandedWbsIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleExpandAllWbs = () => {
    if (allExpandableOpen) {
      setExpandedWbsIds(new Set());
    } else {
      setExpandedWbsIds(new Set(expandableWbsIds));
    }
  };

  // 5. Daftar VO Non-BOQ (Tagih Klien — di luar 100% kontrak) & Indikasi Auto-Live Gudang (Khusus Kontraktor)
  const nonBoqVoItems = useMemo(
    () => extractNonBoqVoItems(transactions, materials),
    [transactions, materials]
  );

  const autoLive = useMemo(() => {
    if (!effectiveSchedule || isClientViewer) return null;
    return evaluateAutoLiveCurve(effectiveSchedule, materials, transactions, todayIso, clientName);
  }, [effectiveSchedule, isClientViewer, materials, transactions, todayIso, clientName]);

  // 6. Detektor "Hijau Semu" (Out-of-Sequence Progress)
  const outOfSequence = useMemo(() => {
    if (!effectiveSchedule || !evaluation) return null;
    return evaluateOutOfSequenceStatus(effectiveSchedule, evaluation);
  }, [effectiveSchedule, evaluation]);

  // 7. Mitigasi Adil 2-Pihak: Klaim Kontraktor vs Penilaian Klien + Zona Sepakat Bersama
  const mitigation = useMemo(
    () => evaluateContractorClientMitigation(effectiveSchedule),
    [effectiveSchedule]
  );

  const openPromoteVoForm = (vo: NonBoqVoSummaryItem) => {
    setPromotingVo(vo);
    setAddendumQaStep(1);
    setAddendumWbsCode('');
    setAddendumQty(String(vo.jumlah));
    setAddendumUnitPrice(String(vo.unitPriceEst || 0));
    setAddendumNote(vo.purpose || '');
    setAddendumAutoSync(true);
  };

  const handleSubmitPromoteAddendum = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promotingVo || !onPromoteNonBoqToAddendum || submittingAddendum) return;
    const qtyNum = Number(addendumQty);
    const priceNum = Math.max(0, Number(addendumUnitPrice) || 0);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      onNotify('err', 'Volume Addendum harus lebih dari 0.');
      return;
    }
    setSubmittingAddendum(true);
    const res = await onPromoteNonBoqToAddendum({
      txId: promotingVo.txId,
      targetWbsCode: addendumWbsCode || undefined,
      namaBarang: promotingVo.namaBarang,
      satuan: promotingVo.satuan,
      qtyBoq: qtyNum,
      hargaSatuan: priceNum,
      catatanAddendum: addendumNote,
      autoSyncSchedule: addendumAutoSync,
    });
    setSubmittingAddendum(false);
    onNotify(res.success ? 'ok' : 'err', res.message);
    if (res.success) {
      setPromotingVo(null);
    }
  };

  const handleSyncBaselineFromBoq = async () => {
    if (!effectiveSchedule || syncingBaseline) return;
    setSyncingBaseline(true);
    const syncedDraft = recalculateScheduleWeightsFromBoq(effectiveSchedule, materials);
    const res = await onSaveSchedule(syncedDraft);
    setSyncingBaseline(false);
    onNotify(
      res.success ? 'ok' : 'err',
      res.success
        ? `Bobot Kurva "S" berhasil diselaraskan ke BOQ-AllItem terbaru (Rev. ${syncedDraft.revision}).`
        : res.message
    );
  };

  const handleChangeActual = (id: string, nextPct: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(nextPct * 100) / 100));
    setLocalItems((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it;
        const perm = canRoleEditScheduleItem(activeRole, it);
        if (!perm.canEdit) {
          onNotify('err', perm.lockedReason || 'Item dikunci oleh koreksi jabatan yang lebih tinggi.');
          return it;
        }
        return { ...it, actual_pct: clamped };
      })
    );
    setHasUnsavedChanges(true);
  };

  const handleClerkStatusTap = (id: string, status: ScheduleProgressStatus, delayReason?: string) => {
    setLocalItems((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it;
        const perm = canRoleEditScheduleItem(activeRole, it);
        if (!perm.canEdit) {
          onNotify('err', perm.lockedReason || 'Item dikunci oleh koreksi jabatan yang lebih tinggi.');
          return it;
        }
        return applyClerkStatusUpdate(it, status, todayIso, delayReason);
      })
    );
    setHasUnsavedChanges(true);
  };

  const handleUnlockItem = (id: string) => {
    setLocalItems((prev) =>
      prev.map((it) =>
        it.id === id ? { ...it, locked_by_rank: undefined, locked_by_role: undefined } : it
      )
    );
    setPendingUnlockIds((prev) => Array.from(new Set([...prev, id])));
    setHasUnsavedChanges(true);
  };

  const handleSaveProgress = async () => {
    setSavingProgress(true);
    const res = await onUpdateWbsProgress(
      localItems,
      progressCorrectionNote.trim() || undefined,
      pendingUnlockIds.length > 0 ? { unlockIds: pendingUnlockIds } : undefined
    );
    setSavingProgress(false);
    if (res.success) {
      setHasUnsavedChanges(false);
      setConfirmSaveProgressOpen(false);
      setProgressCorrectionNote('');
      setPendingUnlockIds([]);
    }
    onNotify(res.success ? 'ok' : 'err', res.message);
  };

  // Empty State (Multi-Tenant)
  if (!schedule || !evaluation) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center dark:border-slate-700 dark:bg-slate-900">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
          <TrendingUp className="h-6 w-6" />
        </div>
        <h3 className="mt-3 text-sm font-bold text-slate-900 dark:text-white">
          Belum Ada Jadwal Induk & Kurva "S"
        </h3>
        <p className="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
          {isClientViewer
            ? 'Tim kontraktor belum mengunggah jadwal induk dan kurva "S" untuk proyek ini.'
            : 'Impor file CSV Time Schedule atau buat otomatis dari BOQ proyek agar progres harian, deviasi jadwal, dan peringatan dini material terpantau otomatis.'}
        </p>
        {canManageSchedule && (
          <button
            type="button"
            onClick={() => setSetupOpen(true)}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-blue-700"
          >
            <FileSpreadsheet className="h-4 w-4" />
            <span>Impor CSV / Buat Jadwal dari BOQ</span>
          </button>
        )}
        <ScheduleSetupModal
          isOpen={setupOpen}
          onClose={() => setSetupOpen(false)}
          existingSchedule={null}
          materials={materials}
          projectName={projectName}
          contractorName={contractorName}
          activeRole={activeRole}
          onSave={async (draft) => {
            const res = await onSaveSchedule(draft);
            onNotify(res.success ? 'ok' : 'err', res.message);
            return res;
          }}
        />
      </div>
    );
  }

  const statusTone =
    evaluation.status === 'LEBIH_CEPAT' || evaluation.status === 'SELESAI'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
      : evaluation.status === 'SESUAI_JADWAL' || evaluation.status === 'BELUM_MULAI'
      ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800'
      : evaluation.status === 'PERLU_PERCEPATAN'
      ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
      : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800';

  // Koordinat SVG Kurva "S"
  const svgW = 720;
  const svgH = 230;
  const padL = 42;
  const padR = 18;
  const padT = 18;
  const padB = 34;
  const chartW = svgW - padL - padR;
  const chartH = svgH - padT - padB;
  const pts = evaluation.curvePoints;
  const xFor = (idx: number) =>
    pts.length <= 1 ? padL : padL + (idx / (pts.length - 1)) * chartW;
  const yFor = (pct: number) => padT + chartH - (Math.max(0, Math.min(100, pct)) / 100) * chartH;

  const plannedPath = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(p.plannedCumPct).toFixed(1)}`)
    .join(' ');
  const actualPts = pts
    .map((p, i) => ({ ...p, idx: i }))
    .filter((p) => p.actualCumPct !== null);
  const actualPath = actualPts
    .map(
      (p, i) =>
        `${i === 0 ? 'M' : 'L'} ${xFor(p.idx).toFixed(1)} ${yFor(p.actualCumPct ?? 0).toFixed(1)}`
    )
    .join(' ');

  // Kurva Indikasi Auto-Live Gudang (Garis Putus-Putus Ungu — khusus POV Kontraktor)
  const autoLivePts = !isClientViewer && autoLive
    ? autoLive.points
        .map((p, idx) => ({ ...p, idx }))
        .filter((p) => p.autoLiveCumPct !== null)
    : [];
  const autoLivePath = autoLivePts
    .map(
      (p, i) =>
        `${i === 0 ? 'M' : 'L'} ${xFor(p.idx).toFixed(1)} ${yFor(p.autoLiveCumPct ?? 0).toFixed(1)}`
    )
    .join(' ');

  // Segmen Area Deviasi (Hijau saat Realisasi >= Rencana, Merah/Oranye saat Realisasi < Rencana)
  // Jika garis Rencana dan Realisasi berpotongan di tengah minggu, pecah jadi 2 segitiga presisi (anti-bowtie)
  const deviationSegments = actualPts.slice(0, -1).flatMap((p1, i) => {
    const p2 = actualPts[i + 1];
    const x1 = xFor(p1.idx);
    const x2 = xFor(p2.idx);
    const yPlan1 = yFor(p1.plannedCumPct);
    const yPlan2 = yFor(p2.plannedCumPct);
    const yAct1 = yFor(p1.actualCumPct ?? 0);
    const yAct2 = yFor(p2.actualCumPct ?? 0);
    const dev1 = (p1.actualCumPct ?? 0) - p1.plannedCumPct;
    const dev2 = (p2.actualCumPct ?? 0) - p2.plannedCumPct;

    if ((dev1 < 0 && dev2 > 0) || (dev1 > 0 && dev2 < 0)) {
      const t = Math.abs(dev1) / (Math.abs(dev1) + Math.abs(dev2));
      const xCross = x1 + (x2 - x1) * t;
      const yCross = yPlan1 + (yPlan2 - yPlan1) * t;
      return [
        {
          key: `${p1.week}-${p2.week}-a`,
          isAhead: dev1 >= 0,
          points: `${x1.toFixed(1)},${yPlan1.toFixed(1)} ${xCross.toFixed(1)},${yCross.toFixed(1)} ${x1.toFixed(1)},${yAct1.toFixed(1)}`,
        },
        {
          key: `${p1.week}-${p2.week}-b`,
          isAhead: dev2 >= 0,
          points: `${xCross.toFixed(1)},${yCross.toFixed(1)} ${x2.toFixed(1)},${yPlan2.toFixed(1)} ${x2.toFixed(1)},${yAct2.toFixed(1)}`,
        },
      ];
    }

    return [
      {
        key: `${p1.week}-${p2.week}`,
        isAhead: dev1 + dev2 >= 0,
        points: `${x1.toFixed(1)},${yPlan1.toFixed(1)} ${x2.toFixed(1)},${yPlan2.toFixed(1)} ${x2.toFixed(1)},${yAct2.toFixed(1)} ${x1.toFixed(1)},${yAct1.toFixed(1)}`,
      },
    ];
  });

  const hoveredPoint =
    hoveredWeek !== null ? pts.find((p) => p.week === hoveredWeek) || null : null;
  const hoveredAutoLive =
    hoveredWeek !== null && autoLive
      ? autoLive.points.find((p) => p.week === hoveredWeek)?.autoLiveCumPct ?? null
      : null;

  return (
    <div className="space-y-4">
      {/* Header Info Jadwal & Tombol Aksi */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {schedule.work_name || schedule.title}
            </h3>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              Rev. {schedule.revision}
            </span>
            <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${statusTone}`}>
              {evaluation.statusLabel}
            </span>
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Calendar className="h-3.5 w-3.5" />
              Mulai {schedule.start_date} · {schedule.total_weeks} Minggu
            </span>
            {schedule.retention_date && (
              <span>Retensi ({schedule.retention_days} hr): s.d. {schedule.retention_date}</span>
            )}
            {schedule.boq_ref && <span>Ref: {schedule.boq_ref}</span>}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {scheduleRevisions.length > 0 && (
            <button
              type="button"
              onClick={() => setRevisionsModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-300 cursor-pointer"
            >
              <History className="h-3.5 w-3.5" />
              <span>Riwayat Revisi ({scheduleRevisions.length})</span>
            </button>
          )}
          {canManageSchedule && (
            <button
              type="button"
              onClick={() => setSetupOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Atur / Edit / Impor Ulang</span>
            </button>
          )}
        </div>
      </div>

      {/* Smart Banner Selisih Baseline BOQ-AllItem vs Kurva "S" (Khusus Kontraktor berakses finansial) */}
      {showFinancials && canManageSchedule && baselineDrift?.hasSignificantDrift && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 dark:border-indigo-800/80 dark:bg-indigo-950/30">
          <div className="flex items-start gap-2.5 text-xs">
            <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <div>
              <div className="font-bold text-indigo-950 dark:text-indigo-100">
                Total BOQ-AllItem ({formatRupiah(baselineDrift.boqTotalRp)}) berbeda{' '}
                {baselineDrift.diffRp > 0 ? '+' : ''}
                {formatRupiah(baselineDrift.diffRp)} ({baselineDrift.diffPct > 0 ? '+' : ''}
                {baselineDrift.diffPct}%) dari Acuan Rencana Kurva "S"
              </div>
              <p className="mt-0.5 text-[11px] text-indigo-800/80 dark:text-indigo-300/80">
                Jika ada perubahan/addendum BOQ, Anda dapat menyelaraskan bobot WBS agar tetap 100% akurat tanpa mengubah realisasi fisik yang sudah tercatat.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={syncingBaseline}
            onClick={handleSyncBaselineFromBoq}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingBaseline ? 'animate-spin' : ''}`} />
            <span>{syncingBaseline ? 'Menyelaraskan...' : 'Selaraskan Bobot dari BOQ'}</span>
          </button>
        </div>
      )}

      {/* 4 Kartu KPI Kurva "S" */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Posisi Jadwal
          </div>
          <div className="mt-1 text-lg font-extrabold text-slate-900 dark:text-white">
            {evaluation.isBeforeStart
              ? 'Pra-Mulai'
              : `Minggu ke-${evaluation.currentWeek} / ${schedule.total_weeks}`}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Hari ke-{evaluation.elapsedDays} dari {evaluation.totalDays} hari
          </div>
        </div>

        <div className="rounded-2xl border border-blue-200/80 bg-blue-50/40 p-3.5 dark:border-blue-900/60 dark:bg-blue-950/20">
          <div className="text-[11px] font-semibold text-blue-700 dark:text-blue-300">
            Target Harian Kurva "S"{evaluation.currentWeek > 0 ? ` (M${evaluation.currentWeek})` : ''}
          </div>
          <div className="mt-1 font-mono text-lg font-extrabold text-blue-700 dark:text-blue-300">
            {evaluation.plannedCumPct.toFixed(2)}%
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Per {todayIso}
            {evaluation.currentWeek > 0
              ? ` · Akhir M${evaluation.currentWeek}: ${(
                  evaluation.curvePoints.find((p) => p.week === evaluation.currentWeek)
                    ?.plannedCumPct ?? evaluation.plannedCumPct
                ).toFixed(2)}%`
              : ''}
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/40 p-3.5 dark:border-emerald-900/60 dark:bg-emerald-950/20">
          <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
            Realisasi Fisik Terbobot
          </div>
          <div className="mt-1 font-mono text-lg font-extrabold text-emerald-700 dark:text-emerald-300">
            {evaluation.actualCumPct.toFixed(2)}%
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {hasUnsavedChanges ? 'Ada perubahan belum disimpan' : 'Tersinkron ke Supabase'}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Deviasi & Dampak Cuaca
          </div>
          <div
            className={`mt-1 font-mono text-lg font-extrabold ${
              evaluation.deviationPct >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : evaluation.deviationPct >= -2
                ? 'text-blue-600 dark:text-blue-400'
                : evaluation.deviationPct >= -5
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {evaluation.deviationPct >= 0 ? '+' : ''}
            {evaluation.deviationPct.toFixed(2)}%
          </div>
          <div className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
            <CloudRain className="h-3 w-3 text-sky-500" />
            <span>
              {evaluation.totalRainDelayMinutes > 0
                ? `Henti hujan: ${(evaluation.totalRainDelayMinutes / 60).toFixed(1)} jam`
                : 'Belum ada henti hujan'}
            </span>
          </div>
        </div>
      </div>

      {/* Mitigasi 2-Pihak: Zona Sepakat Bersama Kontraktor vs Klien */}
      {(mitigation.hasAnyClientReview || isClientViewer) && (
        <div className="rounded-2xl border border-purple-300/60 bg-gradient-to-r from-purple-50/80 via-white to-emerald-50/70 p-4 dark:border-purple-800/60 dark:from-purple-950/30 dark:via-slate-900 dark:to-emerald-950/25">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                <Scale className="h-4 w-4 text-purple-600 dark:text-purple-400" />
                Mitigasi Penilaian Lapangan: {contractorName || 'Kontraktor'} &amp; {clientName || 'Klien'}
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${
                  mitigation.disputedItems.length > 0
                    ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : mitigation.hasAnyClientReview
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-200/70 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {mitigation.disputedItems.length > 0
                  ? `${mitigation.disputedItems.length} Sub-Divisi Perlu Cek Bersama`
                  : mitigation.hasAnyClientReview
                  ? 'Selaras & Disepakati Bersama'
                  : 'Menunggu Penilaian Klien'}
              </span>
            </div>
            {isClientViewer && onOpenClientReview && (
              <button
                type="button"
                onClick={onOpenClientReview}
                className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-purple-700"
              >
                <Scale className="h-3.5 w-3.5" />
                Beri Penilaian / Sepakati Progres
              </button>
            )}
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="rounded-xl border border-blue-200/80 bg-white/90 p-3 dark:border-blue-900/50 dark:bg-slate-900/80">
              <div className="text-[10px] font-semibold text-blue-700 dark:text-blue-300">
                Klaim Realisasi {contractorName || 'Kontraktor'}
              </div>
              <div className="mt-0.5 font-mono text-base font-extrabold text-blue-700 dark:text-blue-300">
                {mitigation.contractorCumPct.toFixed(2)}%
              </div>
              <div className="mt-0.5 text-[10px] text-slate-500">
                Tercatat utuh dari laporan lapangan
              </div>
            </div>

            <div className="rounded-xl border border-purple-200/80 bg-white/90 p-3 dark:border-purple-900/50 dark:bg-slate-900/80">
              <div className="text-[10px] font-semibold text-purple-700 dark:text-purple-300">
                Penilaian {clientName || 'Klien'}
              </div>
              <div className="mt-0.5 font-mono text-base font-extrabold text-purple-700 dark:text-purple-300">
                {mitigation.hasAnyClientReview ? `${mitigation.clientCumPct.toFixed(2)}%` : 'Belum Dinilai'}
              </div>
              <div className="mt-0.5 text-[10px] text-slate-500">
                {mitigation.hasAnyClientReview
                  ? `Selisih total: ${mitigation.cumGapPct >= 0 ? '+' : ''}${mitigation.cumGapPct.toFixed(2)}%`
                  : 'Klien dapat menyepakati atau memberi estimasi'}
              </div>
            </div>

            <div className="rounded-xl border border-emerald-300/80 bg-emerald-50/70 p-3 dark:border-emerald-800/60 dark:bg-emerald-950/30">
              <div className="text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">
                Zona Sepakat Bersama (Aman Tanpa Sengketa)
              </div>
              <div className="mt-0.5 font-mono text-base font-extrabold text-emerald-700 dark:text-emerald-300">
                {mitigation.agreedSafeCumPct.toFixed(2)}%
              </div>
              <div className="mt-0.5 text-[10px] text-emerald-800/80 dark:text-emerald-300/80">
                Nilai minimal yang diakui kedua belah pihak
              </div>
            </div>
          </div>

          {mitigation.disputedItems.length > 0 && (
            <div className="mt-3 rounded-xl border border-amber-300/60 bg-amber-50/70 p-2.5 dark:border-amber-800/60 dark:bg-amber-950/30">
              <div className="mb-1.5 text-[11px] font-bold text-amber-900 dark:text-amber-200">
                Daftar Sub-Divisi Berbeda Pandangan (Fokus Opname Bersama):
              </div>
              <div className="space-y-1">
                {mitigation.disputedItems.map((d) => (
                  <div
                    key={d.wbsCode}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/85 px-2.5 py-1.5 text-[11px] dark:bg-slate-900/80"
                  >
                    <div className="font-semibold text-slate-800 dark:text-slate-100">
                      <span className="font-mono text-blue-700 dark:text-blue-300">{d.wbsCode}</span> · {d.wbsName}
                      {d.clientNote && (
                        <span className="ml-1.5 font-normal italic text-purple-700 dark:text-purple-300">
                          — &ldquo;{d.clientNote}&rdquo;
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] font-bold">
                      <span className="text-blue-700 dark:text-blue-300">Kontraktor {d.contractorPct}%</span>
                      <span className="text-purple-700 dark:text-purple-300">
                        {clientName || 'Klien'} {d.clientPct}%
                      </span>
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300">
                        Sepakat {d.agreedPct}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Kartu Kendali Nilai Pekerjaan vs Biaya Riil (Khusus POV Kontraktor berakses finansial) */}
      {showFinancials && earnedValue && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                <Wallet className="h-4 w-4 text-emerald-500" />
                Kendali Nilai Pekerjaan vs Biaya Riil Proyek
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${
                  earnedValue.status === 'EFISIEN'
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : earnedValue.status === 'WASPADA_BIAYA'
                    ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                    : earnedValue.status === 'PEMBENGKAKAN'
                    ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {earnedValue.statusLabel}
              </span>
            </div>
            {onOpenCashflow && (
              <button
                type="button"
                onClick={onOpenCashflow}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <span>Buka Mutasi Kas</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/40 p-3 dark:border-emerald-900/50 dark:bg-emerald-950/20">
              <div className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                Nilai Pekerjaan Terpasang
              </div>
              <div className="mt-0.5 font-mono text-sm font-extrabold text-emerald-700 dark:text-emerald-300">
                {formatRupiah(earnedValue.evRp)}
              </div>
              <div className="mt-0.5 text-[10px] text-slate-500">
                {evaluation.actualCumPct.toFixed(1)}% × {formatRupiah(earnedValue.bacRp)}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-800/50">
              <div className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                Kas Keluar Riil Proyek
              </div>
              <div className="mt-0.5 font-mono text-sm font-extrabold text-slate-900 dark:text-white">
                {formatRupiah(earnedValue.acRp)}
              </div>
              <div className="mt-0.5 text-[10px] text-slate-500">
                Tersinkron langsung dari Mutasi Kas aktif
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-800/50">
              <div className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                Selisih &amp; Indeks Efisiensi Biaya
              </div>
              <div
                className={`mt-0.5 font-mono text-sm font-extrabold ${
                  earnedValue.costVarianceRp >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {earnedValue.costVarianceRp >= 0 ? '+' : ''}
                {formatRupiah(earnedValue.costVarianceRp)}
              </div>
              <div className="mt-0.5 text-[10px] text-slate-500">
                Efisiensi Biaya: <strong>{earnedValue.cpi !== null ? earnedValue.cpi.toFixed(2) : '—'}</strong> · Ketepatan Waktu:{' '}
                <strong>{earnedValue.spi !== null ? earnedValue.spi.toFixed(2) : '—'}</strong>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Detektor "Hijau Semu" & Pemecah Progres (Tepat Jadwal vs Dikerjakan Duluan) */}
      {outOfSequence && (outOfSequence.isFalseGreen || outOfSequence.aheadItems.length > 0) && (
        <div
          className={`rounded-2xl border px-4 py-3 text-xs ${
            outOfSequence.isFalseGreen
              ? 'border-amber-300 bg-amber-50/80 text-amber-950 dark:border-amber-800 dark:bg-amber-950/35 dark:text-amber-100'
              : 'border-indigo-200 bg-indigo-50/60 text-indigo-950 dark:border-indigo-800/70 dark:bg-indigo-950/25 dark:text-indigo-100'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-start gap-2">
              <AlertTriangle
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  outOfSequence.isFalseGreen
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-indigo-600 dark:text-indigo-400'
                }`}
              />
              <div>
                <div className="font-bold">
                  {outOfSequence.isFalseGreen
                    ? 'Peringatan Hijau Semu (Urutan Kerja Lompat Fase)'
                    : 'Info Urutan Pekerjaan (Ada Pos Dikerjakan Duluan)'}
                </div>
                <p className="mt-0.5 text-[11px] opacity-90">{outOfSequence.bannerMessage}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
              <span className="rounded-lg bg-white/80 px-2.5 py-1 font-bold text-emerald-700 dark:bg-slate-900/70 dark:text-emerald-300">
                Tepat Jadwal: {outOfSequence.onScheduleWeightedPct.toFixed(1)}%
              </span>
              <span className="rounded-lg bg-white/80 px-2.5 py-1 font-bold text-purple-700 dark:bg-slate-900/70 dark:text-purple-300">
                Dikerjakan Duluan: +{outOfSequence.aheadWeightedPct.toFixed(1)}%
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Grafik Kurva "S" SVG Responsif (3 Garis + Area Deviasi) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                Grafik Kurva "S" — Rencana, Realisasi & Deviasi Kumulatif (%)
              </h4>
              {nonBoqVoItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => setVoPanelOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-full bg-purple-100 px-2.5 py-0.5 text-[10px] font-bold text-purple-700 transition-colors hover:bg-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:hover:bg-purple-900/70"
                >
                  {voPanelOpen ? (
                    <ChevronDown className="h-3 w-3" />
                  ) : (
                    <ChevronRight className="h-3 w-3" />
                  )}
                  <span>
                    +{nonBoqVoItems.length} Catatan VO Non-BOQ (di luar 100% kontrak)
                  </span>
                </button>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              {hoveredPoint
                ? (() => {
                    const dev =
                      hoveredPoint.actualCumPct !== null
                        ? hoveredPoint.actualCumPct - hoveredPoint.plannedCumPct
                        : null;
                    const weekEndIso = addDaysToIso(hoveredPoint.date, 6);
                    return `${hoveredPoint.label} (${hoveredPoint.date} s.d. ${weekEndIso}): Target Akhir Minggu ${hoveredPoint.plannedCumPct.toFixed(2)}%${
                      hoveredPoint.actualCumPct !== null
                        ? ` · Realisasi ${hoveredPoint.actualCumPct.toFixed(2)}% · Deviasi ${dev !== null && dev >= 0 ? '+' : ''}${dev?.toFixed(2)}%`
                        : ''
                    }${
                      !isClientViewer && hoveredAutoLive !== null
                        ? ` · Pantauan Gudang ${hoveredAutoLive.toFixed(2)}%`
                        : ''
                    }`;
                  })()
                : 'Arahkan kursor ke titik minggu untuk melihat rentang tanggal, target akhir minggu, realisasi, & deviasi.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1.5 text-blue-600 dark:text-blue-400">
              <span className="h-2.5 w-2.5 rounded-full bg-blue-500" />
              Rencana (Kurva S)
            </span>
            <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
              Realisasi Resmi
            </span>
            {!isClientViewer && autoLive && (
              <span
                title="Referensi perbandingan keluar gudang saja — tidak mengubah progres aktual resmi"
                className="inline-flex items-center gap-1.5 text-purple-600 dark:text-purple-400"
              >
                <span className="h-0.5 w-4 border-t-2 border-dashed border-purple-500" />
                Info Gudang ({autoLive.autoLiveCumPct.toFixed(1)}%)
              </span>
            )}
            <div className="inline-flex items-center gap-1 border-l border-slate-200 pl-2.5 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setShowAllPointLabels((prev) => !prev)}
                className={`rounded-lg px-2 py-0.5 text-[10px] font-bold transition-colors cursor-pointer ${
                  showAllPointLabels
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
                title="Tampilkan atau sembunyikan angka % pada semua titik grafik"
              >
                {showAllPointLabels ? 'Angka Titik: Semua' : 'Angka Titik: Aktif'}
              </button>
              <button
                type="button"
                onClick={() => setShowWeeklyNumbersTable((prev) => !prev)}
                className={`rounded-lg px-2 py-0.5 text-[10px] font-bold transition-colors cursor-pointer ${
                  showWeeklyNumbersTable
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
                title="Tampilkan atau sembunyikan tabel angka mingguan di bawah grafik"
              >
                Tabel Angka
              </button>
              <div className="relative">
                <button
                  type="button"
                  disabled={exportingCurve !== null || pts.length === 0}
                  onClick={() => setCurveExportMenuOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-0.5 text-[10px] font-bold text-white shadow-2xs transition-colors hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  title="Unduh grafik Kurva S & tabel angkanya sebagai PNG atau PDF"
                >
                  <Download className="h-3 w-3" />
                  <span>{exportingCurve ? 'Menyiapkan...' : 'Ekspor'}</span>
                  <ChevronDown className="h-3 w-3" />
                </button>
                {curveExportMenuOpen && (
                  <div className="absolute right-0 top-full z-30 mt-1.5 w-44 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                    <button
                      type="button"
                      onClick={async () => {
                        setCurveExportMenuOpen(false);
                        setExportingCurve('png');
                        try {
                          const isDark = document.documentElement.classList.contains('dark');
                          await exportScheduleCurve({
                            format: 'png',
                            title: schedule?.title || 'Grafik Kurva "S" — Rencana, Realisasi & Deviasi (%)',
                            subtitle: `Minggu Aktif: M${evaluation.currentWeek} · Rencana ${evaluation.plannedCumPct.toFixed(1)}% · Realisasi ${evaluation.actualCumPct.toFixed(1)}% · Deviasi ${evaluation.deviationPct >= 0 ? '+' : ''}${evaluation.deviationPct.toFixed(1)}%`,
                            points: pts,
                            currentWeek: evaluation.currentWeek,
                            autoLivePoints: autoLive?.points,
                            isClientViewer,
                            showAllPointLabels,
                            showWeeklyTable: showWeeklyNumbersTable,
                            isDark,
                          });
                        } finally {
                          setExportingCurve(null);
                        }
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] font-bold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <ImageIcon className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>Unduh Gambar (.png)</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setCurveExportMenuOpen(false);
                        setExportingCurve('pdf');
                        try {
                          const isDark = document.documentElement.classList.contains('dark');
                          await exportScheduleCurve({
                            format: 'pdf',
                            title: schedule?.title || 'Grafik Kurva "S" — Rencana, Realisasi & Deviasi (%)',
                            subtitle: `Minggu Aktif: M${evaluation.currentWeek} · Rencana ${evaluation.plannedCumPct.toFixed(1)}% · Realisasi ${evaluation.actualCumPct.toFixed(1)}% · Deviasi ${evaluation.deviationPct >= 0 ? '+' : ''}${evaluation.deviationPct.toFixed(1)}%`,
                            points: pts,
                            currentWeek: evaluation.currentWeek,
                            autoLivePoints: autoLive?.points,
                            isClientViewer,
                            showAllPointLabels,
                            showWeeklyTable: showWeeklyNumbersTable,
                            isDark,
                          });
                        } finally {
                          setExportingCurve(null);
                        }
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] font-bold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <FileText className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" />
                      <span>Unduh Dokumen (.pdf)</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="w-full overflow-x-auto">
          <svg viewBox={`0 0 ${svgW} ${svgH}`} className="h-56 w-full min-w-[560px]">
            {/* Grid horizontal 0%, 25%, 50%, 75%, 100% */}
            {[0, 25, 50, 75, 100].map((v) => (
              <g key={v}>
                <line
                  x1={padL}
                  y1={yFor(v)}
                  x2={svgW - padR}
                  y2={yFor(v)}
                  className="stroke-slate-200 dark:stroke-slate-800"
                  strokeDasharray={v === 0 ? undefined : '3 3'}
                />
                <text
                  x={padL - 6}
                  y={yFor(v) + 3.5}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px]"
                >
                  {v}%
                </text>
              </g>
            ))}

            {/* Garis penanda minggu aktif */}
            {evaluation.currentWeek > 0 && evaluation.currentWeek <= pts.length && (
              <line
                x1={xFor(evaluation.currentWeek - 1)}
                y1={padT}
                x2={xFor(evaluation.currentWeek - 1)}
                y2={svgH - padB}
                className="stroke-amber-400/70"
                strokeDasharray="4 3"
                strokeWidth={1.5}
              />
            )}

            {/* Area Arsiran Deviasi (Hijau = Lebih Cepat, Merah/Oranye = Tertinggal) */}
            {deviationSegments.map((seg) => (
              <polygon
                key={seg.key}
                points={seg.points}
                className={
                  seg.isAhead
                    ? 'fill-emerald-500/15 dark:fill-emerald-400/15'
                    : 'fill-rose-500/15 dark:fill-rose-400/15'
                }
              />
            ))}

            {/* Kurva Indikasi Auto-Live Gudang (Putus-Putus Ungu — Khusus Kontraktor) */}
            {autoLivePath && (
              <path
                d={autoLivePath}
                fill="none"
                className="stroke-purple-500 dark:stroke-purple-400"
                strokeWidth={2}
                strokeDasharray="5 4"
              />
            )}

            {/* Kurva Rencana */}
            {plannedPath && (
              <path
                d={plannedPath}
                fill="none"
                className="stroke-blue-500 dark:stroke-blue-400"
                strokeWidth={2.5}
              />
            )}

            {/* Kurva Realisasi */}
            {actualPath && (
              <path
                d={actualPath}
                fill="none"
                className="stroke-emerald-500 dark:stroke-emerald-400"
                strokeWidth={2.8}
              />
            )}

            {/* Titik & Label Minggu */}
            {pts.map((p, i) => {
              const cx = xFor(i);
              const isFocusNode =
                showAllPointLabels ||
                hoveredWeek === p.week ||
                p.week === evaluation.currentWeek ||
                i === pts.length - 1;
              const yPlan = yFor(p.plannedCumPct);
              const yAct = p.actualCumPct !== null ? yFor(p.actualCumPct) : null;
              const planAbove = p.actualCumPct === null || p.plannedCumPct >= p.actualCumPct;
              const planLabelY = Math.max(10, planAbove ? yPlan - 7 : yPlan + 12);
              const actLabelY =
                yAct !== null
                  ? Math.min(svgH - padB - 2, Math.max(10, planAbove ? yAct + 12 : yAct - 7))
                  : null;

              return (
                <g
                  key={p.week}
                  onMouseEnter={() => setHoveredWeek(p.week)}
                  onMouseLeave={() => setHoveredWeek(null)}
                  className="cursor-pointer"
                >
                  <circle
                    cx={cx}
                    cy={yPlan}
                    r={hoveredWeek === p.week ? 5 : 3.5}
                    className="fill-blue-500 dark:fill-blue-400"
                  />
                  {isFocusNode && (
                    <text
                      x={cx}
                      y={planLabelY}
                      textAnchor={i === pts.length - 1 ? 'end' : i === 0 ? 'start' : 'middle'}
                      className="fill-blue-600 dark:fill-blue-300 text-[8.5px] font-mono font-bold select-none"
                    >
                      {p.plannedCumPct.toFixed(1)}%
                    </text>
                  )}
                  {p.actualCumPct !== null && yAct !== null && (
                    <>
                      <circle
                        cx={cx}
                        cy={yAct}
                        r={hoveredWeek === p.week ? 5.5 : 4}
                        className="fill-emerald-500 dark:fill-emerald-400"
                      />
                      {isFocusNode && actLabelY !== null && Math.abs(actLabelY - planLabelY) >= 9 && (
                        <text
                          x={cx}
                          y={actLabelY}
                          textAnchor={i === pts.length - 1 ? 'end' : i === 0 ? 'start' : 'middle'}
                          className="fill-emerald-600 dark:fill-emerald-300 text-[8.5px] font-mono font-bold select-none"
                        >
                          {p.actualCumPct.toFixed(1)}%
                        </text>
                      )}
                    </>
                  )}
                  <text
                    x={cx}
                    y={svgH - 12}
                    textAnchor="middle"
                    className={`text-[10px] font-semibold ${
                      p.week === evaluation.currentWeek
                        ? 'fill-amber-600 dark:fill-amber-400'
                        : 'fill-slate-500 dark:fill-slate-400'
                    }`}
                  >
                    {p.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Tabel Angka Mingguan Ringkas Sejajar Kolom Minggu (Rencana, Realisasi, Deviasi) */}
        {showWeeklyNumbersTable && pts.length > 0 && (
          <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200/80 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/50">
            <table className="w-full min-w-[560px] border-collapse text-[10px] font-mono">
              <thead>
                <tr className="border-b border-slate-200/80 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="py-1.5 px-2.5 text-left font-sans font-bold uppercase tracking-wider">
                    Indikator (%)
                  </th>
                  {pts.map((p) => {
                    const isCurrent = p.week === evaluation.currentWeek;
                    const isHovered = hoveredWeek === p.week;
                    return (
                      <th
                        key={p.week}
                        onMouseEnter={() => setHoveredWeek(p.week)}
                        onMouseLeave={() => setHoveredWeek(null)}
                        className={`py-1.5 px-1.5 text-center font-bold cursor-pointer transition-colors ${
                          isHovered
                            ? 'bg-blue-100/80 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                            : isCurrent
                            ? 'bg-amber-100/70 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                            : ''
                        }`}
                      >
                        {p.label}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                <tr>
                  <td className="py-1.5 px-2.5 font-sans font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                    Rencana
                  </td>
                  {pts.map((p) => (
                    <td
                      key={p.week}
                      onMouseEnter={() => setHoveredWeek(p.week)}
                      onMouseLeave={() => setHoveredWeek(null)}
                      className={`py-1.5 px-1.5 text-center text-blue-700 dark:text-blue-300 cursor-pointer ${
                        hoveredWeek === p.week ? 'bg-blue-50/70 dark:bg-blue-950/30 font-bold' : ''
                      }`}
                    >
                      {p.plannedCumPct.toFixed(1)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-1.5 px-2.5 font-sans font-bold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                    Realisasi
                  </td>
                  {pts.map((p) => (
                    <td
                      key={p.week}
                      onMouseEnter={() => setHoveredWeek(p.week)}
                      onMouseLeave={() => setHoveredWeek(null)}
                      className={`py-1.5 px-1.5 text-center cursor-pointer ${
                        p.actualCumPct !== null
                          ? 'text-emerald-700 dark:text-emerald-300 font-semibold'
                          : 'text-slate-400 dark:text-slate-600'
                      } ${hoveredWeek === p.week ? 'bg-emerald-50/70 dark:bg-emerald-950/30' : ''}`}
                    >
                      {p.actualCumPct !== null ? p.actualCumPct.toFixed(1) : '—'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-1.5 px-2.5 font-sans font-bold text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    Deviasi
                  </td>
                  {pts.map((p) => {
                    const dev = p.actualCumPct !== null ? p.actualCumPct - p.plannedCumPct : null;
                    return (
                      <td
                        key={p.week}
                        onMouseEnter={() => setHoveredWeek(p.week)}
                        onMouseLeave={() => setHoveredWeek(null)}
                        className={`py-1.5 px-1.5 text-center font-semibold cursor-pointer ${
                          dev === null
                            ? 'text-slate-400 dark:text-slate-600'
                            : dev >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {dev === null ? '—' : `${dev >= 0 ? '+' : ''}${dev.toFixed(1)}`}
                      </td>
                    );
                  })}
                </tr>
                {!isClientViewer && autoLive && (
                  <tr>
                    <td className="py-1.5 px-2.5 font-sans font-bold text-purple-600 dark:text-purple-400 whitespace-nowrap">
                      Info Gudang
                    </td>
                    {pts.map((p) => {
                      const g = autoLive.points.find((ap) => ap.week === p.week)?.autoLiveCumPct ?? null;
                      return (
                        <td
                          key={p.week}
                          onMouseEnter={() => setHoveredWeek(p.week)}
                          onMouseLeave={() => setHoveredWeek(null)}
                          className={`py-1.5 px-1.5 text-center cursor-pointer ${
                            g !== null
                              ? 'text-purple-700 dark:text-purple-300'
                              : 'text-slate-400 dark:text-slate-600'
                          }`}
                        >
                          {g !== null ? g.toFixed(1) : '—'}
                        </td>
                      );
                    })}
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Panel Rincian VO Non-BOQ (Di Luar 100% Kontrak) + Aksi 1-Klik "Jadikan Addendum BOQ" */}
        {voPanelOpen && nonBoqVoItems.length > 0 && (
          <div className="mt-3 rounded-xl border border-purple-200 bg-purple-50/50 p-3.5 dark:border-purple-800/70 dark:bg-purple-950/25">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h5 className="text-xs font-bold text-purple-950 dark:text-purple-100">
                  Catatan Pekerjaan Tambah / VO Non-BOQ ({nonBoqVoItems.length} transaksi)
                </h5>
                <p className="mt-0.5 text-[11px] text-purple-800/80 dark:text-purple-300/80">
                  Tercatat terpisah agar tidak mengacaukan bobot 100% Kurva "S" kontrak awal.
                  {showFinancials && canManageSchedule
                    ? ' Jika sudah disepakati resmi sebagai Addendum, klik "Jadikan Addendum BOQ" untuk memasukkan ke BOQ-AllItem & menghitung ulang bobot 100% otomatis.'
                    : ''}
                </p>
              </div>
              {showFinancials && (
                <div className="rounded-lg bg-white/80 px-2.5 py-1 font-mono text-[11px] font-bold text-purple-800 dark:bg-slate-900/70 dark:text-purple-300">
                  Estimasi Total VO:{' '}
                  {formatRupiah(nonBoqVoItems.reduce((s, v) => s + v.estimatedValueRp, 0))}
                </div>
              )}
            </div>

            <div className="mt-2.5 space-y-2">
              {nonBoqVoItems.map((vo) => {
                const isEditingThis = promotingVo?.txId === vo.txId;
                return (
                  <div
                    key={vo.txId}
                    className="rounded-xl border border-purple-200/80 bg-white p-2.5 text-xs dark:border-purple-900/60 dark:bg-slate-900"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                            {vo.tanggal}
                          </span>
                          <span className="font-bold text-slate-900 dark:text-white">
                            {vo.namaBarang}
                          </span>
                          <span className="rounded bg-purple-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-purple-700 dark:bg-purple-950/60 dark:text-purple-300">
                            {vo.jumlah} {vo.satuan}
                          </span>
                          {showFinancials && vo.estimatedValueRp > 0 && (
                            <span className="font-mono text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                              ≈ {formatRupiah(vo.estimatedValueRp)}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                          Keperluan VO: {vo.purpose}
                        </p>
                      </div>

                      {showFinancials && canManageSchedule && onPromoteNonBoqToAddendum && (
                        <button
                          type="button"
                          onClick={() => openPromoteVoForm(vo)}
                          className="shrink-0 rounded-xl bg-purple-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-purple-700 cursor-pointer"
                        >
                          Jadikan Addendum BOQ
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {promotingVo && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 sm:p-5 backdrop-blur-xs">
                <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex items-center justify-between border-b border-slate-200 bg-purple-50/70 px-6 py-4 dark:border-slate-800 dark:bg-purple-950/30">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                          Resmikan Pekerjaan Tambah ke Addendum BOQ
                        </h3>
                        <span className="rounded-full bg-purple-100 px-2.5 py-0.5 text-xs font-bold text-purple-800 dark:bg-purple-900/60 dark:text-purple-200">
                          {formatRoleLabel(activeRole)}
                        </span>
                      </div>
                      <p className="text-sm text-slate-600 dark:text-slate-300">
                        Kartu {addendumQaStep} dari 3 — {promotingVo.namaBarang} ({promotingVo.jumlah} {promotingVo.satuan})
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPromotingVo(null)}
                      className="rounded-2xl px-3 py-1.5 text-sm font-bold text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                    >
                      ✕
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2 px-6 pt-4">
                    {([1, 2, 3] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setAddendumQaStep(s)}
                        className={`h-2.5 rounded-full transition-all cursor-pointer ${
                          s <= addendumQaStep ? 'bg-purple-600' : 'bg-slate-200 dark:bg-slate-800'
                        }`}
                      />
                    ))}
                  </div>

                  <form onSubmit={handleSubmitPromoteAddendum} className="flex min-h-0 flex-1 flex-col">
                    <div className="flex-1 overflow-y-auto p-6 space-y-5">
                      {addendumQaStep === 1 && (
                        <div className="space-y-4">
                          <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                            Pos Addendum ini ditempatkan di sub-divisi mana?
                          </h4>
                          <p className="text-sm text-slate-600 dark:text-slate-300">
                            Pilih sub-divisi yang ada atau buat pos khusus pekerjaan tambah baru.
                          </p>
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                            <button
                              type="button"
                              onClick={() => setAddendumWbsCode('')}
                              className={`rounded-2xl border-2 p-4 text-left transition-all cursor-pointer ${
                                addendumWbsCode === ''
                                  ? 'border-purple-600 bg-purple-50 dark:border-purple-400 dark:bg-purple-950/40'
                                  : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                              }`}
                            >
                              <div className="text-base font-extrabold text-slate-900 dark:text-white">
                                Buat Sub-Divisi Addendum Baru (ADD/VO)
                              </div>
                              <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                                Dikelompokkan terpisah agar nilai kontrak awal tetap terlihat jelas.
                              </div>
                            </button>
                            {localItems.map((wbs) => {
                              const selected = addendumWbsCode === wbs.wbs_code;
                              return (
                                <button
                                  key={wbs.id}
                                  type="button"
                                  onClick={() => setAddendumWbsCode(wbs.wbs_code)}
                                  className={`rounded-2xl border-2 p-4 text-left transition-all cursor-pointer ${
                                    selected
                                      ? 'border-purple-600 bg-purple-50 dark:border-purple-400 dark:bg-purple-950/40'
                                      : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                                  }`}
                                >
                                  <div className="text-sm font-extrabold text-slate-900 dark:text-white">
                                    {wbs.wbs_code} — {wbs.name}
                                  </div>
                                  <div className="mt-0.5 text-xs text-slate-500">Bobot saat ini: {wbs.weight_pct.toFixed(2)}%</div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {addendumQaStep === 2 && (
                        <div className="space-y-4">
                          <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                            Berapa volume dan harga satuan yang disepakati?
                          </h4>
                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/50">
                              <label className="block text-sm font-bold text-slate-800 dark:text-slate-200">
                                Volume Addendum ({promotingVo.satuan})
                              </label>
                              <input
                                type="number"
                                min={0.01}
                                step="any"
                                required
                                value={addendumQty}
                                onChange={(e) => setAddendumQty(e.target.value)}
                                className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 font-mono text-lg font-extrabold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                              />
                            </div>
                            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/50">
                              <label className="block text-sm font-bold text-slate-800 dark:text-slate-200">
                                Harga Satuan Disepakati (Rp)
                              </label>
                              <input
                                type="number"
                                min={0}
                                step="any"
                                required
                                value={addendumUnitPrice}
                                onChange={(e) => setAddendumUnitPrice(e.target.value)}
                                className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 font-mono text-lg font-extrabold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="block text-sm font-bold text-slate-800 dark:text-slate-200">
                              Nomor / Catatan Persetujuan Addendum (Opsional)
                            </label>
                            <input
                              type="text"
                              value={addendumNote}
                              onChange={(e) => setAddendumNote(e.target.value)}
                              placeholder="Contoh: Disetujui bersama pada Berita Acara Pekerjaan Tambah #1"
                              className="mt-1.5 w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                            />
                          </div>
                        </div>
                      )}

                      {addendumQaStep === 3 && (
                        <div className="space-y-4">
                          <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                            Apakah Anda yakin meresmikan Addendum BOQ ini?
                          </h4>
                          <div className="rounded-2xl border-2 border-purple-200 bg-purple-50/60 p-5 space-y-2 dark:border-purple-800 dark:bg-purple-950/30">
                            <div className="text-lg font-extrabold text-slate-900 dark:text-white">
                              {promotingVo.namaBarang}
                            </div>
                            <div className="text-sm font-bold text-purple-800 dark:text-purple-200">
                              {Number(addendumQty || 0).toLocaleString('id-ID')} {promotingVo.satuan} ×{' '}
                              {formatRupiah(Number(addendumUnitPrice || 0))} ={' '}
                              {formatRupiah(Number(addendumQty || 0) * Number(addendumUnitPrice || 0))}
                            </div>
                            <div className="text-sm text-slate-700 dark:text-slate-300">
                              Sub-Divisi Tujuan: {addendumWbsCode || 'Pos Addendum Baru (ADD/VO)'}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => setAddendumAutoSync((v) => !v)}
                            className={`w-full rounded-2xl border-2 p-4 text-left transition-all cursor-pointer ${
                              addendumAutoSync
                                ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30'
                                : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                            }`}
                          >
                            <div className="text-sm font-extrabold text-slate-900 dark:text-white">
                              {addendumAutoSync ? '✓ ' : '○ '}Selaraskan bobot Kurva &ldquo;S&rdquo; otomatis kembali tepat 100%
                            </div>
                            <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                              Klik untuk mengubah pilihan penyelarasan otomatis setelah Addendum masuk Master BOQ.
                            </div>
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-900">
                      <button
                        type="button"
                        onClick={() =>
                          addendumQaStep === 1
                            ? setPromotingVo(null)
                            : setAddendumQaStep((s) => (s - 1) as 1 | 2 | 3)
                        }
                        className="rounded-2xl border border-slate-300 px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        {addendumQaStep === 1 ? 'Tidak, Tutup' : '← Kembali'}
                      </button>

                      {addendumQaStep < 3 ? (
                        <button
                          type="button"
                          onClick={() => setAddendumQaStep((s) => (s + 1) as 1 | 2 | 3)}
                          className="rounded-2xl bg-purple-600 px-6 py-3 text-sm font-extrabold text-white shadow-md hover:bg-purple-700 cursor-pointer"
                        >
                          Lanjut →
                        </button>
                      ) : (
                        <button
                          type="submit"
                          disabled={submittingAddendum}
                          className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-6 py-3 text-sm font-extrabold text-white shadow-md hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          <span>{submittingAddendum ? 'Memproses...' : 'Ya, Resmikan ke Master BOQ'}</span>
                        </button>
                      )}
                    </div>
                  </form>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Peringatan Dini Material 2 Minggu Ke Depan (Khusus Kontraktor) */}
      {!isClientViewer && lookAheadAlerts.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-800/80 dark:bg-amber-950/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <span>
                Peringatan Dini Material (Jadwal 2 Minggu Ke Depan — {lookAheadAlerts.length} Sub-Divisi)
              </span>
            </div>
            {onOpenProcurement ? (
              <button
                type="button"
                onClick={onOpenProcurement}
                className="rounded-xl bg-amber-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-amber-700"
              >
                Buka Pengadaan / PO
              </button>
            ) : onOpenWarehouse ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const allMissingIds = lookAheadAlerts.flatMap((al) => {
                      const wbsObj = schedule.items.find((s) => s.wbs_code === al.wbsCode);
                      return matchBoqItemsToWbs(wbsObj || al.wbsCode, materials)
                        .filter((m) => m.is_stock_item !== false)
                        .map((m) => m.id);
                    });
                    onOpenWarehouse({
                      tab: 'BOQ_MONITOR',
                      boqItemIds: Array.from(new Set(allMissingIds)),
                      sourceLabel: 'Material Jadwal 2 Minggu Ke Depan',
                    });
                  }}
                  className="rounded-xl bg-blue-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-blue-700 cursor-pointer"
                >
                  Pantau Pos BOQ →
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const allMissingIds = lookAheadAlerts.flatMap((al) => {
                      const wbsObj = schedule.items.find((s) => s.wbs_code === al.wbsCode);
                      return matchBoqItemsToWbs(wbsObj || al.wbsCode, materials)
                        .filter((m) => m.is_stock_item !== false)
                        .map((m) => m.id);
                    });
                    onOpenWarehouse({
                      tab: 'WAREHOUSE_SUMMARY',
                      boqItemIds: Array.from(new Set(allMissingIds)),
                      sourceLabel: 'Material Jadwal 2 Minggu Ke Depan',
                    });
                  }}
                  className="rounded-xl bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700 cursor-pointer"
                >
                  Rekap Gudang →
                </button>
              </div>
            ) : null}
          </div>
          <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {lookAheadAlerts.slice(0, 4).map((al) => (
              <div
                key={al.wbsCode}
                className="rounded-xl border border-amber-200/80 bg-white/80 p-2.5 text-xs dark:border-amber-800/60 dark:bg-slate-900/70"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 dark:text-white">
                    {al.wbsCode} · {al.wbsName}
                  </span>
                  <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                    {al.daysUntilStart <= 0 ? `Aktif (M${al.startWeek})` : `${al.daysUntilStart} hari lagi`}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                  <strong>{al.missingItemCount} material BOQ</strong> belum masuk gudang:{' '}
                  {al.sampleItemNames.join(', ')}
                </p>
                {onOpenWarehouse && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const wbsObj = schedule.items.find((s) => s.wbs_code === al.wbsCode);
                        const ids = matchBoqItemsToWbs(wbsObj || al.wbsCode, materials)
                          .filter((m) => m.is_stock_item !== false)
                          .map((m) => m.id);
                        onOpenWarehouse({
                          tab: 'BOQ_MONITOR',
                          wbsCode: al.wbsCode,
                          wbsName: al.wbsName,
                          boqRef: wbsObj?.boq_ref,
                          boqItemIds: ids,
                        });
                      }}
                      className="text-[11px] font-bold text-blue-700 underline hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-100 cursor-pointer"
                    >
                      Pantau Pos BOQ →
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const wbsObj = schedule.items.find((s) => s.wbs_code === al.wbsCode);
                        const ids = matchBoqItemsToWbs(wbsObj || al.wbsCode, materials)
                          .filter((m) => m.is_stock_item !== false)
                          .map((m) => m.id);
                        onOpenWarehouse({
                          tab: 'WAREHOUSE_SUMMARY',
                          wbsCode: al.wbsCode,
                          wbsName: al.wbsName,
                          boqRef: wbsObj?.boq_ref,
                          boqItemIds: ids,
                        });
                      }}
                      className="text-[11px] font-bold text-emerald-700 underline hover:text-emerald-900 dark:text-emerald-300 dark:hover:text-emerald-100 cursor-pointer"
                    >
                      Rekap Gudang →
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Indikator Kesiapan Material & Lingkup Jatah Klien Rp 0 (Non-Bobot Kontrak — Multi-POV) */}
      {(clientSuppliedReadiness.totalStockItems > 0 ||
        clientSuppliedReadiness.nonStockServiceCount > 0) && (
        <div className="rounded-2xl border border-teal-200/80 bg-teal-50/60 p-4 dark:border-teal-800/70 dark:bg-teal-950/25">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <Package className="mt-0.5 h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-teal-950 dark:text-teal-100">
                  <span>
                    Kesiapan Material &amp; Lingkup Jatah {clientName || 'Klien'} (Indikator Non-Bobot Kontrak)
                  </span>
                  <span className="rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-extrabold text-teal-800 dark:bg-teal-900/70 dark:text-teal-200">
                    {clientSuppliedReadiness.arrivedStockItems}/{clientSuppliedReadiness.totalStockItems} Pos Tiba Penuh ({clientSuppliedReadiness.overallReadinessPct.toFixed(0)}%)
                  </span>
                  {clientSuppliedReadiness.partialStockItems > 0 && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-900/70 dark:text-amber-200">
                      {clientSuppliedReadiness.partialStockItems} Pos Tiba Sebagian
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-teal-800/90 dark:text-teal-200/80">
                  Dipantau terpisah di luar 100% bobot kontrak Kurva &ldquo;S&rdquo;
                  {clientSuppliedReadiness.nonStockServiceCount > 0
                    ? ` (termasuk ${clientSuppliedReadiness.nonStockServiceCount} lingkup pekerjaan langsung ${clientName || 'Klien'})`
                    : ''}
                  .
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowClientReadinessGroups((v) => !v)}
              className="inline-flex items-center gap-1 rounded-xl border border-teal-300 bg-white px-3 py-1.5 text-[11px] font-bold text-teal-800 hover:bg-teal-100/70 dark:border-teal-700 dark:bg-slate-900 dark:text-teal-200 cursor-pointer"
            >
              {showClientReadinessGroups ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <span>{showClientReadinessGroups ? 'Tutup Rincian' : 'Lihat Rincian Divisi'}</span>
            </button>
          </div>

          {showClientReadinessGroups && (
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {clientSuppliedReadiness.groups.map((grp) => (
                <div
                  key={grp.groupKey}
                  className="rounded-xl border border-teal-200/70 bg-white/85 p-2.5 text-xs dark:border-teal-800/50 dark:bg-slate-900/75"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 dark:text-white truncate">
                      {grp.groupLabel}
                    </span>
                    {grp.totalItems > 0 ? (
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          grp.arrivedItems >= grp.totalItems
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200'
                            : grp.arrivedItems > 0 || grp.partialItems > 0
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200'
                            : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {grp.arrivedItems}/{grp.totalItems} Tiba
                        {grp.partialItems > 0 ? ` (+${grp.partialItems} Sebagian)` : ''}
                      </span>
                    ) : (
                      <span className="shrink-0 rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200">
                        {grp.serviceScopeCount} Lingkup Langsung
                      </span>
                    )}
                  </div>
                  {grp.samplePendingNames.length > 0 && (
                    <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400 line-clamp-2">
                      Menunggu pasokan: {grp.samplePendingNames.join(', ')}
                    </p>
                  )}
                  {grp.sampleServiceNames.length > 0 && (
                    <p className="mt-1 text-[10px] text-indigo-700 dark:text-indigo-300 line-clamp-2">
                      Dikerjakan {clientName || 'Klien'}: {grp.sampleServiceNames.join(', ')}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Matriks Sub-Divisi WBS & Update Progres Hibrida (Opsi A) */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div>
            <h4 className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
              <span>Rincian Jadwal & Realisasi per Sub-Divisi Pekerjaan ({localItems.length} Pos)</span>
              {!isClientViewer && guardrailWarningCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                  <ShieldAlert className="h-3 w-3" />
                  {guardrailWarningCount} pos perlu cek keselarasan gudang
                </span>
              )}
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {canUpdateProgress
                ? 'Klik baris WBS untuk melihat rincian item BOQ-AllItem di dalamnya. Geser atau isi % realisasi fisik, lalu klik Simpan.'
                : isClientViewer
                ? 'Tampilan transparan Klien: klik baris WBS untuk melihat volume BOQ & progres fisik real-time (nominal biaya internal disembunyikan).'
                : 'Mode pantau: klik baris WBS untuk rincian item BOQ-AllItem. Pembaruan resmi Kurva "S" dilakukan oleh Pengawas / PM.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {expandableWbsIds.length > 0 && (
              <button
                type="button"
                onClick={toggleExpandAllWbs}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {allExpandableOpen ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                <span>{allExpandableOpen ? 'Tutup Semua Rincian' : 'Buka Semua Item BOQ'}</span>
              </button>
            )}
            {canUpdateProgress && hasUnsavedChanges && (
              <button
                type="button"
                disabled={savingProgress}
                onClick={handleSaveProgress}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{savingProgress ? 'Menyimpan...' : 'Simpan Realisasi Kurva "S"'}</span>
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-bold text-slate-600 dark:bg-slate-800/70 dark:text-slate-300">
              <tr>
                <th className="px-3.5 py-2.5">Sub-Divisi Pekerjaan</th>
                {showFinancials && <th className="px-3 py-2.5 text-right">Biaya (Rp)</th>}
                <th className="px-2.5 py-2.5 text-right">Bobot</th>
                <th className="px-3 py-2.5">Jadwal Mingguan</th>
                <th className="px-3.5 py-2.5 text-right">Realisasi Fisik (%)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {localItems.map((it, rowIdx) => {
                const prevDivision = rowIdx > 0 ? localItems[rowIdx - 1]?.division_code : '';
                const showDivisionHeader =
                  Boolean(it.division_code?.trim()) && it.division_code !== prevDivision;
                const sug = suggestionsById.get(it.id);
                const guardrail = guardrailsById.get(it.id);
                const wbsDrilldownRows = drilldownByWbsId.get(it.id) || [];
                const matchedBoqCount = wbsDrilldownRows.length;
                const isExpanded = matchedBoqCount > 0 && expandedWbsIds.has(it.id);
                const weightedContrib = ((it.actual_pct || 0) / 100) * (it.weight_pct || 0);
                const isScheduledNow =
                  evaluation.currentWeek >= it.start_week && evaluation.currentWeek <= it.end_week;

                // Ringkasan cepat untuk panel expand (Material vs Jasa/Upah & statusnya)
                const matCount = wbsDrilldownRows.filter((r) => r.item_kind === 'MATERIAL').length;
                const jasaCount = wbsDrilldownRows.filter((r) => r.item_kind === 'JASA').length;
                const belumMasukCount = wbsDrilldownRows.filter(
                  (r) =>
                    r.smart_status === 'BELUM_PO' ||
                    r.smart_status === 'MENUNGGU_KIRIM' ||
                    r.smart_status === 'JATAH_KLIEN'
                ).length;
                const terpakaiCount = wbsDrilldownRows.filter(
                  (r) => r.smart_status === 'SEDANG_DIPAKAI' || r.smart_status === 'JASA_BERJALAN'
                ).length;
                const tuntasCount = wbsDrilldownRows.filter(
                  (r) => r.smart_status === 'TERPAKAI_PENUH' || r.smart_status === 'JASA_SELESAI'
                ).length;

                return (
                  <React.Fragment key={it.id}>
                    {showDivisionHeader && (
                      <tr className="bg-slate-100/80 dark:bg-slate-800/80">
                        <td
                          colSpan={showFinancials ? 5 : 4}
                          className="px-3.5 py-2 text-[11px] font-extrabold uppercase tracking-wide text-slate-700 dark:text-slate-200"
                        >
                          {it.division_code}
                        </td>
                      </tr>
                    )}
                    <tr
                      onClick={() => {
                        if (matchedBoqCount > 0) toggleExpandWbs(it.id);
                      }}
                      className={`${matchedBoqCount > 0 ? 'cursor-pointer' : ''} transition-colors ${
                        isExpanded
                          ? 'bg-indigo-50/50 dark:bg-indigo-950/25'
                          : isScheduledNow
                          ? 'bg-blue-50/30 hover:bg-blue-50/60 dark:bg-blue-950/15 dark:hover:bg-blue-950/30'
                          : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="px-3.5 py-2.5 align-top">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {matchedBoqCount > 0 && (
                            <span
                              className={`inline-flex h-5 w-5 items-center justify-center rounded-md transition-colors ${
                                isExpanded
                                  ? 'bg-indigo-600 text-white'
                                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {isExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" />
                              )}
                            </span>
                          )}
                          <span className="font-mono text-[11px] font-bold text-blue-700 dark:text-blue-300">
                            {it.wbs_code}
                          </span>
                          {it.boq_ref && (
                            <span
                              title={`Referensi Pos BOQ: ${it.boq_ref}`}
                              className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.2 font-mono text-[10px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            >
                              BOQ: {it.boq_ref}
                            </span>
                          )}
                          {isScheduledNow && (
                            <span className="rounded bg-blue-100 px-1.5 py-0.2 text-[9px] font-bold text-blue-700 dark:bg-blue-900/60 dark:text-blue-300">
                              Aktif M{evaluation.currentWeek}
                            </span>
                          )}
                          {outOfSequence?.itemTagById[it.id] === 'AHEAD' && (
                            <span className="rounded bg-purple-100 px-1.5 py-0.2 text-[9px] font-bold text-purple-700 dark:bg-purple-950/60 dark:text-purple-300">
                              Dikerjakan Duluan (Jadwal M{it.start_week})
                            </span>
                          )}
                          {outOfSequence?.itemTagById[it.id] === 'OVERDUE' && (
                            <span className="rounded bg-rose-100 px-1.5 py-0.2 text-[9px] font-bold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                              Tertinggal Jadwal (Wajib M{it.start_week}–M{it.end_week})
                            </span>
                          )}
                          {it.locked_by_role && (
                            <span
                              title={it.correction_note || `Dikoreksi oleh ${it.locked_by_role}`}
                              className="inline-flex items-center gap-0.5 rounded bg-indigo-100 px-1.5 py-0.2 text-[9px] font-bold text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300"
                            >
                              <Lock className="h-2.5 w-2.5" />
                              Koreksi {it.locked_by_role}
                            </span>
                          )}
                          {typeof it.client_estimate_pct === 'number' && (
                            <span
                              title={
                                it.client_estimate_note
                                  ? `Catatan ${clientName || 'Klien'}: ${it.client_estimate_note}`
                                  : `Penilaian ${clientName || 'Klien'}`
                              }
                              className={`rounded px-1.5 py-0.2 text-[9px] font-bold ${
                                Math.abs((it.actual_pct || 0) - it.client_estimate_pct) >= 0.5
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                                  : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                              }`}
                            >
                              {clientName || 'Klien'}: {it.client_estimate_pct.toFixed(1)}%
                            </span>
                          )}
                          {matchedBoqCount > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleExpandWbs(it.id);
                              }}
                              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold transition-colors ${
                                isExpanded
                                  ? 'bg-indigo-600 text-white'
                                  : 'bg-slate-100 text-slate-600 hover:bg-indigo-100 hover:text-indigo-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-indigo-950/60 dark:hover:text-indigo-300'
                              }`}
                            >
                              <span>
                                {matchedBoqCount} item BOQ
                                {jasaCount > 0 && matCount > 0
                                  ? ` (${matCount} Mat · ${jasaCount} Jasa)`
                                  : jasaCount > 0
                                  ? ' (Jasa/Upah)'
                                  : ''}
                              </span>
                            </button>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900 dark:text-white">{it.name}</span>
                          {it.provider_responsibility && (
                            <span
                              className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                it.provider_responsibility === 'KLIEN'
                                  ? 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300'
                                  : it.provider_responsibility === 'CAMPURAN'
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                                  : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                              }`}
                            >
                              {it.provider_responsibility === 'KLIEN'
                                ? 'Klien IMK'
                                : it.provider_responsibility === 'CAMPURAN'
                                ? 'Campuran'
                                : 'Kontraktor'}
                            </span>
                          )}
                        </div>
                        {!isClientViewer && sug && (
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                            <span>Info Gudang/Kalender: {sug.explanation}</span>
                          </div>
                        )}
                        {/* Smart-Warning Keselarasan Fisik vs Material BOQ (Non-blocking) */}
                        {!isClientViewer && guardrail?.hasWarning && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/80 px-2 py-1 text-[10px] text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
                            <ShieldAlert className="h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400" />
                            <span>{guardrail.message}</span>
                            {onOpenWarehouse && (
                              <span className="inline-flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const ids = matchBoqItemsToWbs(it, materials)
                                      .filter((m) => m.is_stock_item !== false)
                                      .map((m) => m.id);
                                    onOpenWarehouse({
                                      tab: 'BOQ_MONITOR',
                                      wbsCode: it.wbs_code,
                                      wbsName: it.name,
                                      boqRef: it.boq_ref,
                                      boqItemIds: ids,
                                    });
                                  }}
                                  className="font-bold underline hover:text-amber-950 dark:hover:text-white cursor-pointer"
                                >
                                  Pantau Pos BOQ →
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const ids = matchBoqItemsToWbs(it, materials)
                                      .filter((m) => m.is_stock_item !== false)
                                      .map((m) => m.id);
                                    onOpenWarehouse({
                                      tab: 'WAREHOUSE_SUMMARY',
                                      wbsCode: it.wbs_code,
                                      wbsName: it.name,
                                      boqRef: it.boq_ref,
                                      boqItemIds: ids,
                                    });
                                  }}
                                  className="font-bold underline hover:text-amber-950 dark:hover:text-white cursor-pointer"
                                >
                                  Rekap Gudang →
                                </button>
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      {showFinancials && (
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-[11px] text-slate-700 dark:text-slate-300 align-top">
                          {formatRupiah(it.budget_rp)}
                        </td>
                      )}

                      <td className="whitespace-nowrap px-2.5 py-2.5 text-right font-mono font-bold text-slate-800 dark:text-slate-200 align-top">
                        {it.weight_pct.toFixed(2)}%
                      </td>

                      <td className="px-3 py-2.5 align-top">
                        <div className="flex items-center gap-0.5">
                          {schedule.week_dates.map((w) => {
                            const active = w.week >= it.start_week && w.week <= it.end_week;
                            const isNow = w.week === evaluation.currentWeek;
                            return (
                              <div
                                key={w.week}
                                title={`${w.label} (${w.date})${active ? `: rencana ${(it.weekly_weights[w.label] || 0).toFixed(2)}%` : ''}`}
                                className={`h-4 min-w-[14px] flex-1 rounded-sm ${
                                  active
                                    ? it.actual_pct >= 100
                                      ? 'bg-emerald-500'
                                      : isNow
                                      ? 'bg-blue-600 ring-1 ring-amber-400'
                                      : 'bg-blue-400/80 dark:bg-blue-500/70'
                                    : isNow
                                    ? 'bg-amber-100 dark:bg-amber-900/30'
                                    : 'bg-slate-100 dark:bg-slate-800'
                                }`}
                              />
                            );
                          })}
                        </div>
                        <div className="mt-1 text-[10px] text-slate-500">
                          M{it.start_week} – M{it.end_week}
                        </div>
                      </td>

                      <td
                        className="px-3.5 py-2.5 text-right align-top"
                        onClick={(e) => {
                          if (canUpdateProgress) e.stopPropagation();
                        }}
                      >
                        {(() => {
                          const rowPerm = canRoleEditScheduleItem(activeRole, it);
                          const stepGrid = buildWbsScheduleStepTicks(it);
                          if (canUpdateProgress && rowPerm.canEdit) {
                            const activeStatus =
                              it.daily_status ||
                              (it.actual_pct >= 99.9 ? 'SELESAI' : it.actual_pct > 0 ? 'BERJALAN' : 'BELUM_MULAI');
                            return (
                              <div className="flex flex-col items-end gap-1.5">
                                {/* 4 Tombol Toggle Mudah Klerk (M / x / S / T) — Independen dari Mutasi Barang */}
                                <div className="flex flex-wrap justify-end gap-1">
                                  {(
                                    [
                                      { key: 'MULAI', label: 'Mulai', activeCls: 'bg-sky-600 text-white border-sky-600' },
                                      { key: 'BERJALAN', label: 'Berjalan', activeCls: 'bg-blue-600 text-white border-blue-600' },
                                      { key: 'SELESAI', label: 'Selesai', activeCls: 'bg-emerald-600 text-white border-emerald-600' },
                                      { key: 'TERTUNDA', label: 'Tertunda', activeCls: 'bg-amber-600 text-white border-amber-600' },
                                    ] as const
                                  ).map((btn) => (
                                    <button
                                      key={btn.key}
                                      type="button"
                                      onClick={() => handleClerkStatusTap(it.id, btn.key)}
                                      className={`rounded-lg border px-2 py-1 text-[10px] font-extrabold transition-all cursor-pointer ${
                                        activeStatus === btn.key
                                          ? btn.activeCls
                                          : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                      }`}
                                    >
                                      {btn.label}
                                    </button>
                                  ))}
                                </div>

                                {activeStatus === 'TERTUNDA' && (
                                  <div className="flex flex-wrap justify-end gap-1">
                                    {[
                                      'Hujan / Cuaca',
                                      'Tunggu Material Klien',
                                      'Tunggu Material Kontraktor',
                                    ].map((reason) => (
                                      <button
                                        key={reason}
                                        type="button"
                                        onClick={() => handleClerkStatusTap(it.id, 'TERTUNDA', reason)}
                                        className={`rounded-md border px-1.5 py-0.5 text-[9px] font-bold cursor-pointer ${
                                          it.delay_reason === reason
                                            ? 'border-amber-600 bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200'
                                            : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-amber-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                        }`}
                                      >
                                        {reason}
                                      </button>
                                    ))}
                                  </div>
                                )}

                                {isHigherSupervisor ? (
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      title={`Turun ½ kolom jadwal (-${stepGrid.halfStepPct}%)`}
                                      onClick={() =>
                                        handleChangeActual(
                                          it.id,
                                          stepWbsPctByHalfSchedule(it, it.actual_pct || 0, -1)
                                        )
                                      }
                                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                                    >
                                      <Minus className="h-3 w-3" />
                                    </button>
                                    <input
                                      type="number"
                                      min={0}
                                      max={100}
                                      step={stepGrid.halfStepPct}
                                      value={it.actual_pct || 0}
                                      onChange={(e) => handleChangeActual(it.id, Number(e.target.value))}
                                      className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-right font-mono text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                                    />
                                    <button
                                      type="button"
                                      title={`Naik ½ kolom jadwal (+${stepGrid.halfStepPct}%)`}
                                      onClick={() =>
                                        handleChangeActual(
                                          it.id,
                                          stepWbsPctByHalfSchedule(it, it.actual_pct || 0, 1)
                                        )
                                      }
                                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-emerald-400/50 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 cursor-pointer"
                                    >
                                      <Plus className="h-3 w-3" />
                                    </button>
                                  </div>
                                ) : (
                                  <div className="font-mono text-xs font-extrabold text-slate-900 dark:text-white">
                                    {(it.actual_pct || 0).toFixed(1)}%
                                  </div>
                                )}

                                <div className="flex items-center gap-1.5 text-[10px]">
                                  {it.locked_by_role && isHigherSupervisor && (
                                    <button
                                      type="button"
                                      onClick={() => handleUnlockItem(it.id)}
                                      className="inline-flex items-center gap-0.5 rounded bg-indigo-50 px-1.5 py-0.5 font-bold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:text-indigo-300 cursor-pointer"
                                    >
                                      <Unlock className="h-2.5 w-2.5" />
                                      <span>Buka Kunci</span>
                                    </button>
                                  )}
                                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                    Bobot: {weightedContrib.toFixed(2)}%
                                  </span>
                                </div>
                              </div>
                            );
                          }
                          return (
                            <div className="flex flex-col items-end">
                              <span className="inline-flex items-center gap-1 font-mono text-xs font-bold text-slate-900 dark:text-white">
                                {!rowPerm.canEdit && !isClientViewer && (
                                  <span title={rowPerm.lockedReason}>
                                    <Lock className="h-3 w-3 text-indigo-500" />
                                  </span>
                                )}
                                {it.actual_pct >= 100 && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />}
                                {(it.actual_pct || 0).toFixed(1)}%
                              </span>
                              <span className="text-[10px] text-emerald-700 dark:text-emerald-400">
                                Bobot: {weightedContrib.toFixed(2)}%
                              </span>
                            </div>
                          );
                        })()}
                      </td>
                    </tr>

                    {/* Sub-Panel Drill-Down 1-Klik: Daftar Lengkap Item BOQ-AllItem (Material & Jasa/Upah) */}
                    {isExpanded && (
                      <tr className="bg-slate-50/90 dark:bg-slate-950/60">
                        <td colSpan={showFinancials ? 5 : 4} className="px-4 py-3">
                          <div className="rounded-xl border border-indigo-200/80 bg-white p-3 dark:border-indigo-900/60 dark:bg-slate-900">
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-indigo-800 dark:text-indigo-300">
                                  <Package className="h-3.5 w-3.5" />
                                  Rincian BOQ-AllItem {it.wbs_code} ({wbsDrilldownRows.length} pos)
                                </span>
                                {matCount > 0 && (
                                  <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[9px] font-bold text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
                                    {matCount} Material
                                  </span>
                                )}
                                {jasaCount > 0 && (
                                  <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[9px] font-bold text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">
                                    {jasaCount} Jasa/Upah
                                  </span>
                                )}
                                {!isClientViewer && belumMasukCount > 0 && (
                                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[9px] font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                    {belumMasukCount} Belum Masuk
                                  </span>
                                )}
                                {!isClientViewer && terpakaiCount > 0 && (
                                  <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[9px] font-bold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                                    {terpakaiCount} Berjalan
                                  </span>
                                )}
                                {!isClientViewer && tuntasCount > 0 && (
                                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[9px] font-bold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                                    {tuntasCount} Tuntas
                                  </span>
                                )}
                              </div>
                              {!isClientViewer && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {onOpenWarehouse && matCount > 0 && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onOpenWarehouse({
                                            tab: 'BOQ_MONITOR',
                                            wbsCode: it.wbs_code,
                                            wbsName: it.name,
                                            boqRef: it.boq_ref,
                                            boqItemIds: wbsDrilldownRows
                                              .filter((r) => r.is_stock_item)
                                              .map((r) => r.id),
                                          })
                                        }
                                        className="rounded-lg bg-blue-50 px-2 py-1 text-[10px] font-bold text-blue-700 hover:bg-blue-100 dark:bg-blue-950/50 dark:text-blue-300 cursor-pointer"
                                      >
                                        Pantau Pos BOQ →
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onOpenWarehouse({
                                            tab: 'WAREHOUSE_SUMMARY',
                                            wbsCode: it.wbs_code,
                                            wbsName: it.name,
                                            boqRef: it.boq_ref,
                                            boqItemIds: wbsDrilldownRows
                                              .filter((r) => r.is_stock_item)
                                              .map((r) => r.id),
                                          })
                                        }
                                        className="rounded-lg bg-emerald-50 px-2 py-1 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-300 cursor-pointer"
                                      >
                                        Rekap Gudang →
                                      </button>
                                    </>
                                  )}
                                  {onOpenProcurement && matCount > 0 && (
                                    <button
                                      type="button"
                                      onClick={onOpenProcurement}
                                      className="rounded-lg bg-blue-50 px-2 py-1 text-[10px] font-bold text-blue-700 hover:bg-blue-100 dark:bg-blue-950/50 dark:text-blue-300"
                                    >
                                      Buka Pengadaan & PO →
                                    </button>
                                  )}
                                  {showFinancials && onOpenCashflow && jasaCount > 0 && (
                                    <button
                                      type="button"
                                      onClick={onOpenCashflow}
                                      className="rounded-lg bg-violet-50 px-2 py-1 text-[10px] font-bold text-violet-700 hover:bg-violet-100 dark:bg-violet-950/50 dark:text-violet-300"
                                    >
                                      Buka Mutasi Kas / Upah →
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>

                            <div className="max-h-72 overflow-y-auto">
                              <table className="w-full text-left text-[11px]">
                                <thead className="border-b border-slate-200 text-[10px] font-bold text-slate-500 dark:border-slate-800 dark:text-slate-400">
                                  <tr>
                                    <th className="py-1.5 pr-2">Kode, Jenis & Nama Item BOQ</th>
                                    <th className="px-2 py-1.5 text-right">Vol. BOQ</th>
                                    {showFinancials && Boolean(onOpenProcurement) && (
                                      <th className="px-2 py-1.5 text-right">PO</th>
                                    )}
                                    {!isClientViewer && (
                                      <th className="px-2 py-1.5 text-right">Masuk / Pakai</th>
                                    )}
                                    {showFinancials && <th className="px-2 py-1.5 text-right">Subtotal</th>}
                                    {!isClientViewer && (
                                      <th className="pl-2 py-1.5 text-right">Status & Aksi</th>
                                    )}
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                                  {wbsDrilldownRows.map((row) => {
                                    const statusBadgeTone =
                                      row.smart_status === 'TERPAKAI_PENUH' ||
                                      row.smart_status === 'JASA_SELESAI'
                                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                        : row.smart_status === 'JASA_TERTINGGAL'
                                        ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                                        : row.smart_status === 'BELUM_PO'
                                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                        : row.smart_status === 'SIAP_PAKAI'
                                        ? 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300'
                                        : row.smart_status === 'JASA_BELUM_MULAI'
                                        ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                        : 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300';

                                    const effectiveActionTarget =
                                      row.smart_action_target === 'PROCUREMENT' && !onOpenProcurement
                                        ? 'WAREHOUSE'
                                        : row.smart_action_target;
                                    const effectiveActionLabel =
                                      row.smart_action_target === 'PROCUREMENT' && !onOpenProcurement
                                        ? 'Catat Masuk'
                                        : row.smart_action_label;
                                    const canRunAction =
                                      !isClientViewer &&
                                      effectiveActionTarget !== 'NONE' &&
                                      (effectiveActionTarget === 'WAREHOUSE'
                                        ? Boolean(onQuickStockAction || onOpenWarehouse)
                                        : effectiveActionTarget === 'PROCUREMENT'
                                        ? Boolean(onOpenProcurement)
                                        : effectiveActionTarget === 'CASHFLOW'
                                        ? showFinancials && Boolean(onQuickCashAction || onOpenCashflow)
                                        : false);

                                    return (
                                      <tr
                                        key={row.id}
                                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                                      >
                                        <td className="py-1.5 pr-2">
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <span
                                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                                row.item_kind === 'JASA'
                                                  ? 'bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300'
                                                  : 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                                              }`}
                                            >
                                              {row.item_kind === 'JASA' ? 'Jasa/Upah' : 'Material'}
                                            </span>
                                            <span className="font-mono text-[10px] font-bold text-slate-500 dark:text-slate-400">
                                              {row.kode_boq}
                                            </span>
                                            <span className="font-semibold text-slate-900 dark:text-white">
                                              {row.nama_barang}
                                            </span>
                                            {row.is_shared_allocation && (
                                              <span
                                                title={
                                                  showFinancials && row.full_boq_budget_rp
                                                    ? `Porsi alokasi fase ini dari total BOQ ${formatRupiah(row.full_boq_budget_rp)}`
                                                    : 'Porsi alokasi proporsional untuk fase pekerjaan ini'
                                                }
                                                className="rounded bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:bg-violet-950/50 dark:text-violet-300"
                                              >
                                                Porsi Fase Ini
                                              </span>
                                            )}
                                          </div>
                                        </td>
                                        <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-slate-700 dark:text-slate-300">
                                          {row.qty_boq} {row.satuan}
                                        </td>
                                        {showFinancials && Boolean(onOpenProcurement) && (
                                          <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-slate-600 dark:text-slate-400">
                                            {row.is_stock_item ? row.qty_po : '—'}
                                          </td>
                                        )}
                                        {!isClientViewer && (
                                          <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-slate-700 dark:text-slate-300">
                                            {row.is_stock_item
                                              ? `${row.qty_masuk} / ${row.qty_keluar}`
                                              : `Progres ${row.usage_pct.toFixed(0)}%`}
                                          </td>
                                        )}
                                        {showFinancials && (
                                          <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-slate-700 dark:text-slate-300">
                                            {formatRupiah(row.budget_rp)}
                                          </td>
                                        )}
                                        {!isClientViewer && (
                                          <td className="whitespace-nowrap pl-2 py-1.5 text-right">
                                            <div className="inline-flex items-center gap-1.5">
                                              <span
                                                className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${statusBadgeTone}`}
                                              >
                                                {row.smart_status_label}
                                              </span>
                                            {canRunAction && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  if (effectiveActionTarget === 'PROCUREMENT') {
                                                    onOpenProcurement?.();
                                                  } else if (effectiveActionTarget === 'WAREHOUSE') {
                                                    const foundItem = materials.find((m) => m.id === row.id);
                                                    const txType: 'MASUK' | 'KELUAR' =
                                                      effectiveActionLabel.toLowerCase().includes('keluarkan')
                                                        ? 'KELUAR'
                                                        : 'MASUK';
                                                    if (foundItem && onQuickStockAction) {
                                                      onQuickStockAction(foundItem, txType);
                                                    } else {
                                                      onOpenWarehouse?.({
                                                        tab: 'BOQ_MONITOR',
                                                        wbsCode: it.wbs_code,
                                                        wbsName: it.name,
                                                        boqRef: it.boq_ref,
                                                        boqItemIds: [row.id],
                                                      });
                                                    }
                                                  } else if (effectiveActionTarget === 'CASHFLOW') {
                                                    if (onQuickCashAction) {
                                                      onQuickCashAction(`${it.wbs_code} — ${it.name} (${row.nama_barang})`);
                                                    } else {
                                                      onOpenCashflow?.();
                                                    }
                                                  }
                                                }}
                                                className="rounded-lg bg-indigo-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-indigo-700 cursor-pointer"
                                              >
                                                {effectiveActionLabel}
                                              </button>
                                            )}
                                          </div>
                                        </td>
                                        )}
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
            <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800/80 dark:text-white">
              <tr>
                <td className="px-3.5 py-2.5 text-xs">TOTAL KESELURUHAN</td>
                {showFinancials && (
                  <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs">
                    {formatRupiah(localItems.reduce((s, it) => s + Number(it.budget_rp || 0), 0))}
                  </td>
                )}
                <td className="whitespace-nowrap px-2.5 py-2.5 text-right font-mono text-xs">
                  {localItems.reduce((s, it) => s + Number(it.weight_pct || 0), 0).toFixed(2)}%
                </td>
                <td className="px-3 py-2.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Target Hari Ini: {evaluation.plannedCumPct.toFixed(2)}%
                </td>
                <td className="whitespace-nowrap px-3.5 py-2.5 text-right font-mono text-xs text-emerald-700 dark:text-emerald-400">
                  Realisasi: {evaluation.actualCumPct.toFixed(2)}%
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Bilah Simpan Melayang (Sticky) saat ada perubahan realisasi belum disimpan */}
      {canUpdateProgress && hasUnsavedChanges && (
        <div className="sticky bottom-3 z-30 flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-emerald-500 bg-white/95 px-4 py-3 shadow-xl backdrop-blur-xs dark:bg-slate-900/95">
          <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
            Perubahan realisasi fisik siap disimpan — Capaian baru:{' '}
            <span className="font-mono text-emerald-700 dark:text-emerald-300">
              {evaluation.actualCumPct.toFixed(2)}%
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={savingProgress}
              onClick={() => {
                setLocalItems(schedule.items || []);
                setHasUnsavedChanges(false);
              }}
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
            >
              Urungkan
            </button>
            <button
              type="button"
              disabled={savingProgress}
              onClick={() => setConfirmSaveProgressOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-4 w-4" />
              <span>{savingProgress ? 'Menyimpan...' : 'Simpan Realisasi Kurva "S"'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Simpan Progres Aktual */}
      {confirmSaveProgressOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <h4 className="text-lg font-extrabold text-slate-900 dark:text-white">
              Simpan Perubahan Progres Aktual Kurva &ldquo;S&rdquo;?
            </h4>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Total realisasi proyek akan diperbarui menjadi{' '}
              <strong className="text-emerald-700 dark:text-emerald-300">
                {evaluation.actualCumPct.toFixed(2)}%
              </strong>{' '}
              dan tercatat di seri mingguan Kurva &ldquo;S&rdquo;.
            </p>
            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
                Catatan / Alasan Koreksi (Opsional):
              </label>
              <input
                type="text"
                value={progressCorrectionNote}
                onChange={(e) => setProgressCorrectionNote(e.target.value)}
                placeholder="Mis. Opname lapangan sore ini / konfirmasi pengawas..."
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={savingProgress}
                onClick={() => setConfirmSaveProgressOpen(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={savingProgress}
                onClick={handleSaveProgress}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-700 cursor-pointer"
              >
                <Check className="h-4 w-4" />
                <span>{savingProgress ? 'Menyimpan...' : 'Ya, Simpan Progres'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Riwayat Revisi Jadwal */}
      {revisionsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <History className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
                <h4 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Arsip Riwayat Revisi Jadwal ({scheduleRevisions.length})
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setRevisionsModalOpen(false)}
                className="rounded-xl px-3 py-1.5 text-xs font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Tutup
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-3">
              {scheduleRevisions.map((rev) => (
                <div
                  key={rev.id}
                  className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded-lg bg-indigo-100 px-2 py-0.5 text-xs font-extrabold text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300">
                        Rev. {rev.revision}
                      </span>
                      <span className="rounded-lg bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                        {rev.change_source}
                      </span>
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        {rev.total_weeks} Minggu · Mulai {rev.start_date}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-500">
                      {new Date(rev.created_at).toLocaleString('id-ID')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300">{rev.change_reason}</p>
                  <div className="text-[11px] text-slate-500">
                    Diarsipkan oleh: {rev.created_by_name || 'Sistem'} ·{' '}
                    {Array.isArray(rev.snapshot?.items) ? rev.snapshot.items.length : 0} sub-pekerjaan
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <ScheduleSetupModal
        isOpen={setupOpen}
        onClose={() => setSetupOpen(false)}
        existingSchedule={schedule}
        materials={materials}
        dailyReports={dailyReports}
        projectName={projectName}
        contractorName={contractorName}
        activeRole={activeRole}
        onSave={async (draft, options) => {
          const res = await onSaveSchedule(draft, options);
          onNotify(res.success ? 'ok' : 'err', res.message);
          return res;
        }}
      />
    </div>
  );
};
