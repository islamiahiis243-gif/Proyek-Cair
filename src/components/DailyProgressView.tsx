import React, { useEffect, useMemo, useState } from 'react';
import {
  ClipboardCheck,
  Plus,
  Search,
  FileDown,
  ShieldCheck,
  Users,
  Send,
  CheckCircle2,
  AlertTriangle,
  Eye,
  Edit3,
  Ban,
  Camera,
  Package,
  CloudRain,
  Sun,
  Trash2,
  TrendingUp,
  Film,
  Play,
  Sparkles,
  ArrowRightCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  PenLine,
  X,
  Scale,
  Lock,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { formatRoleLabel } from '../lib/formatters';
import {
  DailyClientRequestCategory,
  DailyClientRequestStatus,
  DailyPhotoAttachment,
  DailyProgressReport,
  DailyWeatherCondition,
  DailyWeatherImpact,
  ItemBarang,
  JenisMutasiBarang,
  JenisMutasiKas,
  KategoriMutasiKas,
  WarehouseNavigationTarget,
} from '../types';
import {
  CLIENT_COMMENT_QUICK_TEMPLATES,
  CLIENT_REQUEST_CATEGORY_LABEL,
  OVERALL_STATUS_META,
  PTW_PERMIT_TYPES,
  WEATHER_CONDITION_LABEL,
  checkClientRequestMaterialArrived,
  collectOpenClientRequests,
  computeManpowerTotals,
  extractClientSuppliedShortageItems,
  extractDailyMaterialSummary,
  getClientRequestStatusLabel,
  getDirectDailyReportBadge,
  getLocalDateIso,
  isClientRequestStillOpen,
} from '../lib/dailyProgressEngine';
import { generateDailyProgressPDF } from '../lib/dailyProgressPdf';
import { DailyProgressModal } from './DailyProgressModal';
import { ScheduleCurvePanel } from './ScheduleCurvePanel';
import { ProjectMediaAlbumPanel } from './ProjectMediaAlbumPanel';
import { DailyReelPlayerModal } from './DailyReelPlayerModal';
import {
  groupMediaIntoDailyReels,
  groupMediaIntoFeedPosts,
  type DailyReelGroup,
  type ProjectFeedPost,
} from '../lib/projectMediaEngine';
import {
  computeDailyReportScheduleSyncPreview,
  evaluateAutoLiveCurve,
  evaluateContractorClientMitigation,
  evaluateLookAheadMaterialAlerts,
  evaluateReportCorrectionAccess,
  evaluateScheduleProgress,
  type DailyReportScheduleSyncPreview,
} from '../lib/scheduleEngine';

interface DailyProgressViewProps {
  onOpenStockModal?: (type?: JenisMutasiBarang, item?: ItemBarang | null) => void;
  onOpenCashModal?: (type?: JenisMutasiKas, category?: KategoriMutasiKas, purpose?: string) => void;
}

export const DailyProgressView: React.FC<DailyProgressViewProps> = ({
  onOpenStockModal,
  onOpenCashModal,
}) => {
  const {
    dailyProgressReports,
    projectWeatherLogs,
    projectSchedule,
    scheduleRevisions,
    projectMediaAssets,
    addProjectMediaAsset,
    promoteMediaToOfficial,
    deleteProjectMediaAsset,
    linkMediaToDailyReport,
    reactProjectMedia,
    markMediaViewedByClient,
    saveProjectSchedule,
    updateScheduleWbsProgress,
    promoteNonBoqToAddendum,
    dailyProgressKpi,
    saveDailyProgressReport,
    updateDailyClientRequestStatus,
    submitClientProgressReview,
    createStandaloneClientRequest,
    batalDailyProgressReport,
    startRainWeatherLog,
    stopRainWeatherLog,
    addManualWeatherLog,
    deleteWeatherLog,
    items,
    physicalMaterials,
    stockMutations,
    cashMutations,
    purchaseOrders,
    setCurrentView,
    tenantBranding,
    activeWorkspaceId,
    activeProjectId,
    activeRole,
    canViewFinancials,
    rolePermissions,
    dailyProgressTargetTab,
    setDailyProgressTargetTab,
    setStockTargetTab,
    setStockFocusContext,
    user,
  } = useApp();

  const [activeTab, setActiveTab] = useState<'REPORTS' | 'SCHEDULE' | 'MEDIA' | 'CLIENT_REQUESTS' | 'WEATHER'>(() => {
    if (dailyProgressTargetTab) return dailyProgressTargetTab;
    try {
      const requested = sessionStorage.getItem('proyek_cair_dpr_initial_tab');
      if (requested === 'SCHEDULE' || requested === 'MEDIA' || requested === 'WEATHER' || requested === 'CLIENT_REQUESTS') {
        sessionStorage.removeItem('proyek_cair_dpr_initial_tab');
        return requested;
      }
    } catch {}
    return 'REPORTS';
  });

  useEffect(() => {
    if (dailyProgressTargetTab) {
      setActiveTab(dailyProgressTargetTab);
      setDailyProgressTargetTab(null);
    }
  }, [dailyProgressTargetTab, setDailyProgressTargetTab]);
  const [activeReelKey, setActiveReelKey] = useState<string | null>(null);
  const [reelStripFilter, setReelStripFilter] = useState<'ALL' | 'RESMI' | 'KOORDINASI'>('ALL');

  const isViewerEarly = activeRole === 'Viewer/Pengamat';

  const handleOpenWarehouse = (target?: WarehouseNavigationTarget) => {
    if (target?.tab) {
      setStockTargetTab(target.tab);
    }
    if (target?.boqItemIds && target.boqItemIds.length > 0) {
      setStockFocusContext({
        wbsCode: target.wbsCode,
        wbsName: target.wbsName,
        boqRef: target.boqRef,
        boqItemIds: target.boqItemIds,
        sourceLabel: target.sourceLabel,
      });
    } else {
      setStockFocusContext(null);
    }
    setCurrentView('stock-mutations');
  };
  const allDailyReels = useMemo(
    () =>
      groupMediaIntoDailyReels(projectMediaAssets, dailyProgressReports, projectWeatherLogs, {
        channelFilter: 'ALL',
        isClientViewer: isViewerEarly,
      }),
    [projectMediaAssets, dailyProgressReports, projectWeatherLogs, isViewerEarly]
  );
  const dailyReels = useMemo(
    () =>
      reelStripFilter === 'ALL'
        ? allDailyReels
        : allDailyReels.filter((r) => r.channel === reelStripFilter),
    [allDailyReels, reelStripFilter]
  );
  const totalClientReelFeedback = useMemo(
    () => allDailyReels.reduce((s, r) => s + r.clientSpecialCount, 0),
    [allDailyReels]
  );
  const feedScheduleEval = useMemo(
    () =>
      projectSchedule
        ? evaluateScheduleProgress(projectSchedule, dailyProgressReports, projectWeatherLogs, getLocalDateIso())
        : null,
    [projectSchedule, dailyProgressReports, projectWeatherLogs]
  );
  const feedLookAheadAlerts = useMemo(
    () =>
      projectSchedule && !isViewerEarly
        ? evaluateLookAheadMaterialAlerts(
            projectSchedule,
            items,
            stockMutations,
            purchaseOrders,
            getLocalDateIso(),
            2,
            tenantBranding.clientName
          )
        : [],
    [projectSchedule, isViewerEarly, items, stockMutations, purchaseOrders, tenantBranding.clientName]
  );
  const visibleMediaCount = useMemo(
    () => allDailyReels.reduce((sum, reel) => sum + reel.items.length, 0),
    [allDailyReels]
  );
  const [activePostMediaTarget, setActivePostMediaTarget] = useState<{
    postId: string;
    initialSlideIndex: number;
  } | null>(null);

  const activePostReel = useMemo<DailyReelGroup | null>(() => {
    if (!activePostMediaTarget) return null;
    const posts = groupMediaIntoFeedPosts(projectMediaAssets, dailyProgressReports, projectWeatherLogs, {
      channelFilter: 'ALL',
      isClientViewer: isViewerEarly,
    });
    const found = posts.find((p) => p.postId === activePostMediaTarget.postId);
    if (!found) return null;
    const visualItems = found.items.filter((a) => a.media_type === 'PHOTO' || a.media_type === 'VIDEO');
    const itemsToShow = visualItems.length > 0 ? visualItems : found.items;
    if (itemsToShow.length === 0) return null;
    return {
      key: `post::${found.postId}`,
      date: found.date,
      channel: found.channel,
      items: itemsToShow,
      coverItem: itemsToShow[0],
      photoCount: found.photos.length,
      videoCount: found.videos.length,
      pdfCount: found.pdfs.length,
      totalLikes: itemsToShow.reduce((s, a) => s + (a.likes_count || 0), 0),
      totalComments: found.totalComments,
      clientSpecialCount: found.clientSpecialCount,
      viewedByClient: found.viewedByClient,
      viewedByClientName: found.viewedByClientName,
      linkedReportId: found.linkedReportId,
      reportNo: found.reportNo,
      reportStatus: found.reportStatus,
      plannedCumPct: found.plannedCumPct,
      actualCumPct: found.actualCumPct,
      rainDelayMinutes: found.rainDelayMinutes,
    };
  }, [activePostMediaTarget, projectMediaAssets, dailyProgressReports, projectWeatherLogs, isViewerEarly]);

  const activeReelIndex = useMemo(() => {
    if (!activeReelKey) return null;
    const idx = allDailyReels.findIndex((r) => r.key === activeReelKey);
    return idx >= 0 ? idx : null;
  }, [activeReelKey, allDailyReels]);

  const handleOpenReelByKey = (key: string) => {
    setActivePostMediaTarget(null);
    setActiveReelKey(key);
  };

  const handleOpenPostMedia = (post: ProjectFeedPost, initialSlideIndex = 0) => {
    setActiveReelKey(null);
    setActivePostMediaTarget({ postId: post.postId, initialSlideIndex });
  };
  const [rainFormDate, setRainFormDate] = useState(() => getLocalDateIso());
  const [rainStart, setRainStart] = useState('07:00');
  const [rainEnd, setRainEnd] = useState('08:00');
  const [rainCondition, setRainCondition] = useState<DailyWeatherCondition>('HUJAN_DERAS');
  const [rainImpact, setRainImpact] = useState<DailyWeatherImpact>('HENTI_KERJA');
  const [rainNote, setRainNote] = useState('');
  const [showRainQaModal, setShowRainQaModal] = useState(false);
  const [rainQaStep, setRainQaStep] = useState<1 | 2 | 3>(1);
  const [rainSelectedNotes, setRainSelectedNotes] = useState<string[]>([]);
  const [rainShowCustomNote, setRainShowCustomNote] = useState(false);

  const ongoingRainLog = useMemo(
    () => projectWeatherLogs.find((w) => !w.ended_at) || null,
    [projectWeatherLogs]
  );
  const [rainElapsedSec, setRainElapsedSec] = useState(0);

  // Stopwatch hujan real-time (detik berjalan saat hujan aktif)
  useEffect(() => {
    if (!ongoingRainLog) {
      setRainElapsedSec(0);
      return;
    }
    const calc = () =>
      Math.max(
        0,
        Math.floor((Date.now() - new Date(ongoingRainLog.started_at).getTime()) / 1000)
      );
    setRainElapsedSec(calc());
    const timer = window.setInterval(() => setRainElapsedSec(calc()), 1000);
    return () => window.clearInterval(timer);
  }, [ongoingRainLog]);

  const formattedRainStopwatch = useMemo(() => {
    const hrs = Math.floor(rainElapsedSec / 3600);
    const mins = Math.floor((rainElapsedSec % 3600) / 60);
    const secs = rainElapsedSec % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }, [rainElapsedSec]);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'DISPUTED' | 'CORRECTED' | 'AGREED' | 'BATAL'>('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingReport, setEditingReport] = useState<DailyProgressReport | null>(null);
  const [prefillFromPost, setPrefillFromPost] = useState<{
    date: string;
    photos: DailyPhotoAttachment[];
  } | null>(null);
  const [modalReadOnly, setModalReadOnly] = useState(false);
  const [modalAutoCarryOver, setModalAutoCarryOver] = useState(false);
  const [modalClientReviewMode, setModalClientReviewMode] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // State pengajuan permohonan dukungan klien berdiri sendiri (2-arah kapan saja lewat Kartu Q/A Besar)
  const [showNewClientReqForm, setShowNewClientReqForm] = useState(false);
  const [clientReqQaStep, setClientReqQaStep] = useState<1 | 2 | 3 | 4>(1);
  const [reqDate, setReqDate] = useState(() => getLocalDateIso());
  const [reqCategory, setReqCategory] = useState<DailyClientRequestCategory>('MATERIAL_JATAH_KLIEN');
  const [reqPriority, setReqPriority] = useState<'NORMAL' | 'MENDESAK'>('NORMAL');
  const [reqBoqItemId, setReqBoqItemId] = useState('');
  const [reqPtwType, setReqPtwType] = useState<string>(PTW_PERMIT_TYPES[0]);
  const [reqTitle, setReqTitle] = useState('');
  const [reqSpec, setReqSpec] = useState('');
  const [reqTargetDate, setReqTargetDate] = useState(() => getLocalDateIso());
  const [reqReturnDate, setReqReturnDate] = useState('');
  const [actionDialog, setActionDialog] = useState<
    | null
    | {
        kind: 'VOID';
        report: DailyProgressReport;
        step: 1 | 2;
        selectedPresets: string[];
        showCustom: boolean;
        input: string;
      }
    | {
        kind: 'CLIENT_REQ_NOTE';
        reportId: string;
        requestId: string;
        nextStatus: DailyClientRequestStatus;
        label: string;
        step: 1 | 2;
        selectedPresets: string[];
        showCustom: boolean;
        input: string;
      }
  >(null);

  // Reset state saat proyek atau peran aktif berubah (mencegah kebocoran modal/filter lintas proyek)
  useEffect(() => {
    setModalOpen(false);
    setEditingReport(null);
    setModalClientReviewMode(false);
    setShowNewClientReqForm(false);
    setShowRainQaModal(false);
    setActionDialog(null);
    setSearchQuery('');
    setStatusFilter('ALL');
  }, [activeProjectId, activeRole]);

  const isViewer = activeRole === 'Viewer/Pengamat';
  const isContractorObserver = activeRole === 'Pengamat Kontraktor';
  const canCreate = !isViewer && !isContractorObserver;
  const clientLabel = (tenantBranding.clientName || 'Klien').trim();

  const openClientRequests = useMemo(
    () => collectOpenClientRequests(dailyProgressReports),
    [dailyProgressReports]
  );

  const clientSuppliedShortages = useMemo(
    () => extractClientSuppliedShortageItems(items, physicalMaterials, clientLabel),
    [items, physicalMaterials, clientLabel]
  );

  const scheduleMitigation = useMemo(
    () => evaluateContractorClientMitigation(projectSchedule),
    [projectSchedule]
  );

  // Smart-Suggestion khusus peran pelaksana (Clerk/Foreman/Spv/PM):
  // deteksi laporan hari ini, mutasi gudang keluar hari ini, dan tanggal Reel Resmi yang belum dibuatkan laporan.
  const todayIso = getLocalDateIso();
  const { reportedDates, hasTodayReport, todayActiveReport, latestActiveReport, latestActiveReportId } = useMemo(() => {
    const active = dailyProgressReports
      .filter((r) => !r.is_batal)
      .sort((a, b) => (b.report_date || '').localeCompare(a.report_date || ''));
    const dates = new Set(active.map((r) => (r.report_date || '').slice(0, 10)).filter(Boolean));
    const todayRep = active.find((r) => (r.report_date || '').slice(0, 10) === todayIso) || null;
    return {
      reportedDates: dates,
      hasTodayReport: dates.has(todayIso),
      todayActiveReport: todayRep,
      latestActiveReport: active[0] || null,
      latestActiveReportId: active[0]?.id || null,
    };
  }, [dailyProgressReports, todayIso]);

  const todayOutgoingCount = useMemo(
    () => extractDailyMaterialSummary(stockMutations, todayIso, clientLabel).totalKeluarEvents,
    [stockMutations, todayIso, clientLabel]
  );

  const unreportedOfficialReels = useMemo(
    () =>
      allDailyReels
        .filter((reel) => reel.channel === 'RESMI' && !reportedDates.has(reel.date))
        .slice(0, 3),
    [allDailyReels, reportedDates]
  );

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return dailyProgressReports.filter((r) => {
      if (statusFilter === 'BATAL') {
        if (!r.is_batal) return false;
      } else {
        if (r.is_batal) return false;
        if (statusFilter === 'DISPUTED' && r.review_meta?.client_review_status !== 'BEDA_PANDANG') {
          return false;
        }
        if (statusFilter === 'CORRECTED' && !r.review_meta?.corrected_by_role) {
          return false;
        }
        if (
          statusFilter === 'AGREED' &&
          r.review_meta?.client_review_status !== 'SEPAKAT' &&
          !r.client_acknowledged_by
        ) {
          return false;
        }
      }
      if (!q) return true;
      return (
        (r.report_no || '').toLowerCase().includes(q) ||
        (r.report_date || '').toLowerCase().includes(q) ||
        (r.executive_summary || '').toLowerCase().includes(q) ||
        (r.location || '').toLowerCase().includes(q) ||
        (r.work_items || []).some((w) => w.uraian_pekerjaan.toLowerCase().includes(q))
      );
    });
  }, [dailyProgressReports, searchQuery, statusFilter]);

  const showToast = (type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    window.setTimeout(() => setToast(null), 4500);
  };

  const handleOpenNew = () => {
    setEditingReport(null);
    setPrefillFromPost(null);
    setModalAutoCarryOver(false);
    setModalClientReviewMode(false);
    setModalReadOnly(false);
    setModalOpen(true);
  };

  const handleOpenSmartToday = () => {
    if (todayActiveReport) {
      const access = evaluateReportCorrectionAccess(activeRole, todayActiveReport);
      setEditingReport(todayActiveReport);
      setPrefillFromPost(null);
      setModalAutoCarryOver(false);
      setModalClientReviewMode(isViewer);
      setModalReadOnly(!access.canEdit || isViewer);
      setModalOpen(true);
      return;
    }
    handleOpenNew();
  };

  const handleCarryOverToday = () => {
    setEditingReport(null);
    setPrefillFromPost({ date: todayIso, photos: [] });
    setModalAutoCarryOver(true);
    setModalClientReviewMode(false);
    setModalReadOnly(false);
    setModalOpen(true);
  };

  const handleCreateFromReel = (reel: DailyReelGroup) => {
    const photos: DailyPhotoAttachment[] = reel.items
      .filter((item) => item.media_type === 'PHOTO')
      .map((item) => ({
        id: item.id,
        url: item.media_url,
        caption: item.caption || item.file_name || `Dokumentasi ${reel.date}`,
        area: item.area_zona || tenantBranding.projectName,
        taken_at: item.created_at,
      }));
    setEditingReport(null);
    setPrefillFromPost({ date: reel.date, photos });
    setModalAutoCarryOver(false);
    setModalClientReviewMode(false);
    setModalReadOnly(false);
    setModalOpen(true);
  };

  const handleOpenDetail = (
    report: DailyProgressReport,
    readOnlyMode: boolean,
    clientReviewMode = false
  ) => {
    setEditingReport(report);
    setPrefillFromPost(null);
    setModalAutoCarryOver(false);
    setModalClientReviewMode(clientReviewMode);
    setModalReadOnly(readOnlyMode || isViewer || Boolean(report.is_batal));
    setModalOpen(true);
  };

  const handleDownloadPdf = async (report: DailyProgressReport) => {
    setBusyId(report.id);
    try {
      const matSummary = extractDailyMaterialSummary(stockMutations, report.report_date, clientLabel);
      let curveChartData:
        | {
            title: string;
            subtitle: string;
            points: ReturnType<typeof evaluateScheduleProgress>['curvePoints'];
            currentWeek: number;
            autoLivePoints?: Array<{ week: number; autoLiveCumPct: number | null }>;
            isClientViewer: boolean;
          }
        | undefined;
      if (projectSchedule) {
        const evalCurve = evaluateScheduleProgress(
          projectSchedule,
          dailyProgressReports,
          projectWeatherLogs,
          report.report_date
        );
        const autoLiveCurve = !isViewer
          ? evaluateAutoLiveCurve(projectSchedule, items, stockMutations, report.report_date)
          : null;
        const weekEndPlanPct =
          evalCurve.curvePoints.find((p) => p.week === evalCurve.currentWeek)?.plannedCumPct ??
          evalCurve.plannedCumPct;
        const displayActualPct =
          typeof report.actual_cum_pct === 'number'
            ? report.actual_cum_pct
            : evalCurve.actualCumPct;
        curveChartData = {
          title: projectSchedule.title || 'Grafik Kurva "S" — Rencana, Realisasi & Deviasi (%)',
          subtitle: `Posisi s.d. ${report.report_date} (M${evalCurve.currentWeek}) · Target Harian ${evalCurve.plannedCumPct.toFixed(2)}% · Akhir M${evalCurve.currentWeek}: ${weekEndPlanPct.toFixed(2)}% · Realisasi ${displayActualPct.toFixed(2)}%`,
          points: evalCurve.curvePoints,
          currentWeek: evalCurve.currentWeek,
          autoLivePoints: autoLiveCurve?.points,
          isClientViewer: isViewer,
        };
      }
      await generateDailyProgressPDF(report, matSummary, tenantBranding, {
        printedBy: user.name || activeRole,
        mediaAssets: projectMediaAssets,
        weatherLogs: projectWeatherLogs,
        curveChartData,
      });
    } catch (err: any) {
      showToast('err', err?.message || 'Gagal membuat PDF Laporan Harian.');
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickClientAgree = async (report: DailyProgressReport) => {
    setBusyId(report.id);
    const res = await submitClientProgressReview({
      reportId: report.id,
      status: 'SEPAKAT',
    });
    setBusyId(null);
    showToast(res.success ? 'ok' : 'err', res.message);
  };

  const handleSubmitStandaloneClientReq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reqTitle.trim()) {
      showToast('err', 'Uraian permohonan dukungan ke Klien wajib diisi.');
      return;
    }
    setBusyId('new-client-req');
    const res = await createStandaloneClientRequest(
      {
        id: `req-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kategori: reqCategory,
        uraian_permohonan: reqTitle.trim(),
        spesifikasi_jumlah: reqSpec.trim() || undefined,
        prioritas: reqPriority,
        kebutuhan_tanggal: reqTargetDate || undefined,
        tanggal_rencana_kembali:
          reqCategory === 'PEMINJAMAN_ALAT' && reqReturnDate ? reqReturnDate : undefined,
        jenis_izin_ptw: reqCategory === 'IZIN_KERJA_PTW' ? reqPtwType : undefined,
        boq_item_id: reqCategory === 'MATERIAL_JATAH_KLIEN' && reqBoqItemId ? reqBoqItemId : null,
        status: 'DIAJUKAN',
      },
      reqDate
    );
    setBusyId(null);
    showToast(res.success ? 'ok' : 'err', res.message);
    if (res.success) {
      setReqTitle('');
      setReqSpec('');
      setReqBoqItemId('');
      setClientReqQaStep(1);
      setShowNewClientReqForm(false);
    }
  };

  const handleVoid = (report: DailyProgressReport) => {
    setActionDialog({
      kind: 'VOID',
      report,
      step: 1,
      selectedPresets: ['Tercatat ganda pada tanggal yang sama'],
      showCustom: false,
      input: '',
    });
  };

  const canSyncSchedule = !isViewer;

  const handleSyncReportToSchedule = async (
    report: DailyProgressReport,
    preview: DailyReportScheduleSyncPreview
  ) => {
    if (!canSyncSchedule) return;
    setBusyId(report.id);
    try {
      const res = await updateScheduleWbsProgress(preview.updatedItems);
      if (!res.success) {
        showToast('err', res.message || 'Gagal menyinkronkan progres ke Kurva "S".');
        return;
      }
      // Efek domino: perbarui snapshot actual_cum_pct pada laporan ini bila peran berhak mengedit
      const syncCorrAccess = evaluateReportCorrectionAccess(activeRole, report);
      if (!report.is_batal && syncCorrAccess.canEdit) {
        await saveDailyProgressReport({
          id: report.id,
          report_date: report.report_date,
          report_no: report.report_no,
          day_number: report.day_number,
          location: report.location,
          overall_status: report.overall_status,
          executive_summary: report.executive_summary,
          work_items: report.work_items,
          manpower_logs: report.manpower_logs,
          equipment_logs: report.equipment_logs,
          issues_logs: report.issues_logs,
          hse_data: report.hse_data,
          weather_logs: report.weather_logs,
          next_day_plan: report.next_day_plan,
          photo_attachments: report.photo_attachments,
          client_requests: report.client_requests,
          planned_cum_pct: report.planned_cum_pct ?? null,
          actual_cum_pct: preview.projectedCumPct,
          wbs_progress: preview.updatedItems.map((it) => ({
            wbs_code: it.wbs_code,
            ...(it.boq_ref ? { boq_ref: it.boq_ref } : {}),
            name: it.name,
            weight_pct: it.weight_pct,
            actual_pct: it.actual_pct,
            weighted_pct: Math.round(((it.actual_pct / 100) * it.weight_pct) * 100) / 100,
          })),
          review_meta: report.review_meta,
          status_dokumen: report.status_dokumen,
          created_by_name: report.created_by_name,
          diperiksa_oleh: report.diperiksa_oleh,
          disetujui_oleh: report.disetujui_oleh,
          mengetahui_oleh: report.mengetahui_oleh,
          client_acknowledged_by: report.client_acknowledged_by,
          tte_qr_code: report.tte_qr_code,
        });
      }
      showToast(
        'ok',
        `Kurva "S" berhasil diperbarui +${preview.deltaCumPct.toFixed(1)}% (${preview.matchedWbsCount} WBS: ${preview.currentCumPct.toFixed(1)}% → ${preview.projectedCumPct.toFixed(1)}%).`
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickUpdateClientReq = async (
    reportId: string,
    requestId: string,
    nextStatus: DailyClientRequestStatus,
    existingComment = ''
  ) => {
    setActionDialog({
      kind: 'CLIENT_REQ_NOTE',
      reportId,
      requestId,
      nextStatus,
      label:
        nextStatus === 'DIKEMBALIKAN'
          ? 'Alat Sudah Dikembalikan'
          : nextStatus === 'DIPROSES'
          ? 'Diproses / Koordinasi Pihak Terkait'
          : nextStatus === 'DISETUJUI'
          ? 'Disetujui Klien'
          : 'Ditolak / Perlu Penyesuaian',
      step: 1,
      selectedPresets: [],
      showCustom: Boolean(existingComment.trim()),
      input: existingComment,
    });
  };

  const composeActionDialogText = (dlg: NonNullable<typeof actionDialog>): string => {
    const parts = [...dlg.selectedPresets];
    if (dlg.showCustom && dlg.input.trim()) {
      parts.push(dlg.input.trim());
    }
    return parts.join('; ').trim();
  };

  const handleConfirmActionDialog = async () => {
    if (!actionDialog) return;
    const composed = composeActionDialogText(actionDialog);
    if (actionDialog.kind === 'VOID') {
      if (!composed) {
        showToast('err', 'Pilih atau tulis alasan pembatalan terlebih dahulu.');
        return;
      }
      setBusyId(actionDialog.report.id);
      const res = await batalDailyProgressReport(actionDialog.report.id, composed);
      setBusyId(null);
      setActionDialog(null);
      showToast(res.success ? 'ok' : 'err', res.message);
      return;
    }
    setBusyId(actionDialog.requestId);
    const note = composed || undefined;
    const res = await updateDailyClientRequestStatus(
      actionDialog.reportId,
      actionDialog.requestId,
      actionDialog.nextStatus,
      note
    );
    setBusyId(null);
    setActionDialog(null);
    showToast(res.success ? 'ok' : 'err', res.message);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              Laporan Progres Harian
            </h1>
          </div>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Pelaksana: <strong className="text-slate-800 dark:text-slate-200">{tenantBranding.contractorName}</strong> ·
            Klien: <strong className="text-slate-800 dark:text-slate-200">{clientLabel}</strong> ·
            Proyek: <strong className="text-slate-800 dark:text-slate-200">{tenantBranding.projectName}</strong>
          </p>
        </div>

        {isViewer ? (
          latestActiveReport && (
            <button
              type="button"
              onClick={() => handleOpenDetail(todayActiveReport || latestActiveReport, true, true)}
              className="inline-flex items-center gap-2 rounded-xl bg-purple-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-purple-700"
            >
              <Scale className="h-4 w-4" />
              {todayActiveReport
                ? 'Tinjau / Sepakati Laporan Hari Ini'
                : `Tinjau Laporan Terbaru (${latestActiveReport.report_date})`}
            </button>
          )
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {/* Stopwatch Hujan Real-Time 1-Klik (Tersedia untuk seluruh peran Kontraktor non-Viewer) */}
            {ongoingRainLog ? (
              <button
                type="button"
                disabled={busyId === ongoingRainLog.id}
                onClick={async () => {
                  setBusyId(ongoingRainLog.id);
                  const res = await stopRainWeatherLog(ongoingRainLog.id);
                  setBusyId(null);
                  showToast(res.success ? 'ok' : 'err', res.message);
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-amber-700"
              >
                <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
                <Sun className="h-4 w-4" />
                <span>Hujan {formattedRainStopwatch} · Klik Reda</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={busyId === 'rain-start'}
                onClick={async () => {
                  setBusyId('rain-start');
                  const res = await startRainWeatherLog({
                    kondisi: 'HUJAN_DERAS',
                    dampak: 'HENTI_KERJA',
                  });
                  setBusyId(null);
                  showToast(res.success ? 'ok' : 'err', res.message);
                }}
                className="inline-flex items-center gap-2 rounded-xl border border-sky-500/40 bg-sky-500/10 px-3.5 py-2.5 text-xs font-bold text-sky-700 hover:bg-sky-500/20 dark:text-sky-300"
              >
                <CloudRain className="h-4 w-4" />
                Hitung Waktu Hujan · Mulai
              </button>
            )}

            {canCreate && (() => {
              if (!todayActiveReport) {
                return (
                  <button
                    type="button"
                    onClick={handleOpenNew}
                    className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-blue-700"
                  >
                    <Plus className="h-4 w-4" />
                    Buat Laporan Hari Ini
                  </button>
                );
              }
              const todayAcc = evaluateReportCorrectionAccess(activeRole, todayActiveReport);
              if (todayAcc.canEdit) {
                return (
                  <button
                    type="button"
                    onClick={handleOpenSmartToday}
                    className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold text-white shadow-sm ${
                      todayAcc.isHigherCorrection
                        ? 'bg-indigo-600 hover:bg-indigo-700'
                        : 'bg-emerald-600 hover:bg-emerald-700'
                    }`}
                  >
                    <Edit3 className="h-4 w-4" />
                    {todayAcc.isHigherCorrection ? 'Koreksi Laporan Hari Ini' : 'Perbarui Laporan Hari Ini'}
                  </button>
                );
              }
              return (
                <button
                  type="button"
                  onClick={handleOpenSmartToday}
                  title={todayAcc.lockedReason}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-700 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-slate-800"
                >
                  <Lock className="h-4 w-4" />
                  Lihat Laporan Hari Ini (Dikunci {formatRoleLabel(todayAcc.lockedByRole)})
                </button>
              );
            })()}
          </div>
        )}
      </div>

      {toast && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-semibold ${
            toast.type === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Total Laporan Aktif</span>
            <ClipboardCheck className="h-4 w-4 text-blue-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white">
            {dailyProgressKpi.totalReports}
          </div>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Terakhir: {dailyProgressKpi.latestReportDate || 'Belum ada laporan'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Zona Sepakat Progres</span>
            <Scale className="h-4 w-4 text-purple-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900 dark:text-white">
              {scheduleMitigation.hasAnyClientReview
                ? `${scheduleMitigation.agreedSafeCumPct.toFixed(1)}%`
                : feedScheduleEval
                ? `${feedScheduleEval.actualCumPct.toFixed(1)}%`
                : `${dailyProgressKpi.totalReports} Dok`}
            </span>
            {scheduleMitigation.disputedItems.length > 0 && (
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                {scheduleMitigation.disputedItems.length} Beda Pandang
              </span>
            )}
          </div>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {scheduleMitigation.hasAnyClientReview
              ? `Kontraktor ${scheduleMitigation.contractorCumPct.toFixed(1)}% · ${clientLabel} ${scheduleMitigation.clientCumPct.toFixed(1)}%`
              : 'Berlaku langsung ke Kurva "S" & Koreksi Atasan'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Permohonan Dukungan Klien</span>
            <Send className="h-4 w-4 text-purple-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900 dark:text-white">
              {dailyProgressKpi.openClientRequestsCount}
            </span>
            {dailyProgressKpi.urgentClientRequestsCount > 0 && (
              <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                {dailyProgressKpi.urgentClientRequestsCount} Mendesak
              </span>
            )}
          </div>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Material, alat, izin kerja & keputusan teknis
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>K3 Nihil Kecelakaan</span>
            <ShieldCheck className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-600 dark:text-emerald-400">
            {dailyProgressKpi.zeroIncidentDays} Hari
          </div>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Tenaga terakhir: {dailyProgressKpi.totalWorkersLatest} org ({dailyProgressKpi.totalManHoursLatest} jam-org)
          </p>
        </div>
      </div>

      {/* Strip Reel Harian Proyek (2 Kanal: Reel Resmi vs Koordinasi Harian) */}
      {allDailyReels.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                <Film className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                <span>Reel Harian Proyek ({dailyReels.length})</span>
              </span>
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: 'ALL', label: 'Semua' },
                    { id: 'RESMI', label: 'Reel Resmi' },
                    ...(!isViewer ? [{ id: 'KOORDINASI' as const, label: 'Koordinasi' }] : []),
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setReelStripFilter(f.id)}
                    className={`rounded-lg px-2 py-0.5 text-[10px] font-bold transition-colors ${
                      reelStripFilter === f.id
                        ? f.id === 'RESMI'
                          ? 'bg-emerald-600 text-white'
                          : f.id === 'KOORDINASI'
                          ? 'bg-sky-600 text-white'
                          : 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('MEDIA')}
              className="text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
            >
              Kelola Album & Unggah →
            </button>
          </div>
          {dailyReels.length === 0 ? (
            <p className="text-[11px] text-slate-500">Belum ada Reel pada kanal ini.</p>
          ) : (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {dailyReels.slice(0, 12).map((reel) => (
                <button
                  key={reel.key}
                  type="button"
                  onClick={() => handleOpenReelByKey(reel.key)}
                  className={`group flex shrink-0 items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-all ${
                    reel.channel === 'RESMI'
                      ? 'border-emerald-200/80 bg-gradient-to-r from-emerald-50/70 to-teal-50/60 hover:border-emerald-400 dark:border-emerald-900/70 dark:from-emerald-950/35 dark:to-teal-950/25'
                      : 'border-sky-200/80 bg-gradient-to-r from-sky-50/70 to-indigo-50/60 hover:border-sky-400 dark:border-sky-900/70 dark:from-sky-950/35 dark:to-indigo-950/25'
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 items-center justify-center rounded-full text-white shadow-xs transition-transform group-hover:scale-105 ${
                      reel.channel === 'RESMI'
                        ? 'bg-gradient-to-br from-emerald-600 to-teal-600'
                        : 'bg-gradient-to-br from-sky-600 to-indigo-600'
                    }`}
                  >
                    <Play className="h-3.5 w-3.5 fill-current pl-0.5" />
                  </span>
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                      <span>{reel.date}</span>
                      <span
                        className={`rounded px-1 py-0.2 text-[9px] font-extrabold text-white ${
                          reel.channel === 'RESMI' ? 'bg-emerald-600' : 'bg-sky-600'
                        }`}
                      >
                        {reel.channel === 'RESMI' ? 'RESMI' : 'KOORD'}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      {reel.items.length} media
                      {typeof reel.actualCumPct === 'number' ? ` · ${reel.actualCumPct.toFixed(1)}%` : ''}
                      {reel.clientSpecialCount > 0 ? ` · ${reel.clientSpecialCount} Tanggapan Klien` : ''}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main Sub-Tabs & Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('REPORTS')}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === 'REPORTS'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            Daftar Laporan Harian ({dailyProgressKpi.totalReports})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('SCHEDULE')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === 'SCHEDULE'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <TrendingUp className="h-3.5 w-3.5" />
            <span>Jadwal & Kurva "S"</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('MEDIA')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
              activeTab === 'MEDIA'
                ? 'bg-gradient-to-r from-indigo-600 to-fuchsia-600 text-white shadow-sm shadow-indigo-500/30'
                : 'border border-indigo-400/50 bg-gradient-to-r from-indigo-50 to-fuchsia-50/70 text-indigo-700 hover:from-indigo-100 hover:to-fuchsia-100/80 dark:border-indigo-500/45 dark:from-indigo-950/70 dark:to-fuchsia-950/40 dark:text-indigo-200 dark:hover:border-indigo-400/70 dark:hover:from-indigo-900/70'
            }`}
          >
            <Film
              className={`h-3.5 w-3.5 ${
                activeTab === 'MEDIA' ? 'text-white' : 'text-indigo-600 dark:text-fuchsia-300'
              }`}
            />
            <span>Linimasa &amp; Klip</span>
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10px] font-extrabold ${
                activeTab === 'MEDIA'
                  ? 'bg-white/20 text-white'
                  : 'bg-indigo-600/15 text-indigo-700 dark:bg-indigo-400/20 dark:text-indigo-200'
              }`}
            >
              {visibleMediaCount}
            </span>
            {activeTab !== 'MEDIA' && visibleMediaCount > 0 && (
              <span className="h-1.5 w-1.5 rounded-full bg-fuchsia-500 dark:bg-fuchsia-400" />
            )}
            {totalClientReelFeedback > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  activeTab === 'MEDIA'
                    ? 'bg-white/25 text-white'
                    : 'bg-purple-600 text-white'
                }`}
                title={`${totalClientReelFeedback} tanggapan resmi Klien di Feed & Reel`}
              >
                {totalClientReelFeedback}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('CLIENT_REQUESTS')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === 'CLIENT_REQUESTS'
                ? 'bg-purple-600 text-white'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <span>Permohonan Dukungan Klien</span>
            {openClientRequests.length > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  activeTab === 'CLIENT_REQUESTS'
                    ? 'bg-white/20 text-white'
                    : 'bg-purple-500/15 text-purple-700 dark:text-purple-300'
                }`}
              >
                {openClientRequests.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('WEATHER')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === 'WEATHER'
                ? 'bg-sky-600 text-white'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <CloudRain className="h-3.5 w-3.5" />
            <span>Catatan Hujan ({projectWeatherLogs.length})</span>
          </button>
        </div>

        {activeTab === 'REPORTS' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari nomor, tanggal, uraian..."
                className="w-52 rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="ALL">Semua Aktif</option>
              <option value="DISPUTED">Ada Catatan / Selisih {clientLabel}</option>
              <option value="CORRECTED">Dikoreksi Atasan</option>
              <option value="AGREED">Disepakati {clientLabel}</option>
              <option value="BATAL">Arsip Dibatalkan</option>
            </select>
            {canCreate && (
              <button
                type="button"
                onClick={handleOpenNew}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-blue-700"
              >
                <Plus className="h-3.5 w-3.5" />
                {hasTodayReport ? 'Pilih Tanggal Lain' : 'Laporan Baru'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* TAB 1: LIST OF DAILY PROGRESS REPORTS */}
      {activeTab === 'REPORTS' && (
        <div className="space-y-3">
          {/* Smart-Suggestion Harian Pelaksana: Tanggal Reel Resmi belum dilaporkan & kesiapan hari ini */}
          {canCreate && (!hasTodayReport || unreportedOfficialReels.length > 0) && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-blue-500/25 bg-gradient-to-r from-blue-50/80 via-indigo-50/60 to-sky-50/70 px-4 py-3 dark:border-blue-500/30 dark:from-blue-950/35 dark:via-indigo-950/25 dark:to-sky-950/30">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
                <span className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-bold text-white">
                  <Sparkles className="h-3 w-3" />
                  Saran Cepat
                </span>
                {!hasTodayReport ? (
                  <span>
                    Laporan hari ini (<strong>{todayIso}</strong>) belum dibuat
                    {todayOutgoingCount > 0 ? (
                      <>
                        {' '}· <strong className="text-emerald-700 dark:text-emerald-300">{todayOutgoingCount} mutasi gudang keluar</strong> siap ditarik otomatis.
                      </>
                    ) : (
                      '.'
                    )}
                  </span>
                ) : (
                  <span>
                    Ada dokumentasi <strong>Reel Resmi</strong> yang belum dibuatkan Laporan Hariannya:
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {unreportedOfficialReels.map((reel) => (
                  <button
                    key={reel.key}
                    type="button"
                    onClick={() => handleCreateFromReel(reel)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-bold text-emerald-800 transition-colors hover:bg-emerald-500/25 dark:text-emerald-200"
                    title={`Buat Laporan Harian tanggal ${reel.date} dan tarik otomatis ${reel.items.length} media Reel Resmi`}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Laporan {reel.date} ({reel.items.length} media)
                  </button>
                ))}
                {!hasTodayReport &&
                  !unreportedOfficialReels.some((r) => r.date === todayIso) && (
                    <button
                      type="button"
                      onClick={latestActiveReportId ? handleCarryOverToday : handleOpenNew}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-[11px] font-bold text-white shadow-xs transition-colors hover:bg-blue-700"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {latestActiveReportId ? 'Buat & Teruskan Hari Ini' : 'Buat Laporan Hari Ini'}
                    </button>
                  )}
              </div>
            </div>
          )}
          {filteredReports.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
              <ClipboardCheck className="mx-auto h-10 w-10 text-slate-400" />
              <h3 className="mt-3 text-sm font-bold text-slate-800 dark:text-slate-100">
                Belum ada Laporan Progres Harian
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Mulai catat capaian fisik, tenaga kerja, K3, cuaca, foto dokumentasi, dan permohonan dukungan dari {clientLabel} dalam satu dokumen standar.
              </p>
              {canCreate && (
                <button
                  type="button"
                  onClick={handleOpenNew}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
                >
                  <Plus className="h-4 w-4" /> Buat Laporan Pertama
                </button>
              )}
            </div>
          ) : (
            filteredReports.map((report) => {
              const overall = OVERALL_STATUS_META[report.overall_status] || OVERALL_STATUS_META.LANCAR;
              const directBadge = getDirectDailyReportBadge(report, clientLabel);
              const corrAccess = evaluateReportCorrectionAccess(activeRole, report);
              const mp = computeManpowerTotals(report);
              const matSummary = extractDailyMaterialSummary(stockMutations, report.report_date, clientLabel);
              const openReqs = (report.client_requests || []).filter((x) =>
                isClientRequestStillOpen(x)
              ).length;
              const canCarryOverThis =
                canCreate &&
                !hasTodayReport &&
                report.id === latestActiveReportId &&
                report.report_date !== todayIso;
              const scheduleSyncPreview =
                !report.is_batal && canSyncSchedule
                  ? computeDailyReportScheduleSyncPreview(report, projectSchedule, items)
                  : null;

              return (
                <div
                  key={report.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition-colors hover:border-blue-400/50 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-blue-600 dark:text-blue-400">
                          {report.report_no}
                        </span>
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          · {report.report_date}
                          {report.day_number
                            ? ` (Hari ke-${report.day_number} · Minggu ke-${Math.ceil(report.day_number / 7)})`
                            : ''}
                        </span>
                        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${overall.badgeClass}`}>
                          {overall.shortLabel}
                        </span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${directBadge.badgeClass}`}>
                          {directBadge.label}
                        </span>
                        {typeof report.actual_cum_pct === 'number' && (
                          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                            Fisik {report.actual_cum_pct.toFixed(1)}%
                          </span>
                        )}
                        {typeof report.review_meta?.client_estimated_cum_pct === 'number' && (
                          <span className="rounded-full bg-purple-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-purple-700 dark:text-purple-300">
                            {clientLabel} {report.review_meta.client_estimated_cum_pct.toFixed(1)}%
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-slate-700 dark:text-slate-300">
                        {report.executive_summary || 'Belum ada ringkasan eksekutif.'}
                      </p>

                      {directBadge.subHint && (
                        <p className="rounded-lg border border-slate-200/80 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                          {directBadge.subHint}
                        </p>
                      )}

                      {/* Chips Ringkasan Lintas Modul */}
                      <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 dark:bg-slate-800">
                          <CheckCircle2 className="h-3 w-3 text-blue-500" />
                          {report.work_items?.length || 0} Pekerjaan
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 dark:bg-slate-800">
                          <Users className="h-3 w-3 text-teal-500" />
                          {mp.totalWorkers} Org · {mp.totalManHours} Jam
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 dark:bg-slate-800">
                          <Package className="h-3 w-3 text-emerald-500" />
                          {matSummary.items.length} Material Gudang
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 dark:bg-slate-800">
                          <Camera className="h-3 w-3 text-sky-500" />
                          {(() => {
                            const directPhotos = report.photo_attachments || [];
                            const directIds = new Set(directPhotos.map((p) => p.id).filter(Boolean));
                            const directUrls = new Set(directPhotos.map((p) => p.url).filter(Boolean));
                            const linkedReelCount = projectMediaAssets.filter(
                              (a) =>
                                a.daily_report_id === report.id &&
                                (!isViewer ||
                                  ((a.reel_channel || 'RESMI') === 'RESMI' && a.share_with_client !== false)) &&
                                !directIds.has(a.id) &&
                                !directUrls.has(a.media_url)
                            ).length;
                            const totalVisual = directPhotos.length + linkedReelCount;
                            return linkedReelCount > 0
                              ? `${totalVisual} Media (${linkedReelCount} Reel)`
                              : `${totalVisual} Foto`;
                          })()}
                        </span>
                        {openReqs > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-purple-500/15 px-2 py-0.5 font-semibold text-purple-700 dark:text-purple-300">
                            <Send className="h-3 w-3" />
                            {openReqs} Permohonan Klien
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Aksi Langsung Sesuai Peran: Koreksi Atasan vs Mitigasi Klien */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {!report.is_batal && isViewer && (
                        <>
                          {report.review_meta?.client_review_status !== 'SEPAKAT' && (
                            <button
                              type="button"
                              disabled={busyId === report.id}
                              onClick={() => handleQuickClientAgree(report)}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-60"
                              title="Sepakati progres laporan ini sesuai kondisi lapangan"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Sepakat
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleOpenDetail(report, true, true)}
                            className="inline-flex items-center gap-1 rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-purple-700"
                            title="Beri catatan atau estimasi persentase versi Klien secara berdampingan"
                          >
                            <Scale className="h-3.5 w-3.5" />
                            Estimasi / Catatan Klien
                          </button>
                        </>
                      )}

                      {!report.is_batal && !isViewer && (
                        <>
                          {corrAccess.canEdit ? (
                            <button
                              type="button"
                              onClick={() => handleOpenDetail(report, false, false)}
                              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold text-white shadow-xs transition-colors ${
                                corrAccess.isHigherCorrection
                                  ? 'bg-indigo-600 hover:bg-indigo-700'
                                  : 'bg-blue-600 hover:bg-blue-700'
                              }`}
                              title={
                                corrAccess.isHigherCorrection
                                  ? `Koreksi laporan oleh ${activeRole} (mengunci perubahan dari level di bawahnya)`
                                  : 'Perbarui isi laporan harian'
                              }
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              {corrAccess.isHigherCorrection ? 'Koreksi Atasan' : 'Perbarui'}
                            </button>
                          ) : (
                            <span
                              title={corrAccess.lockedReason}
                              className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300"
                            >
                              <Lock className="h-3.5 w-3.5" />
                              Dikunci {corrAccess.lockedByRole || 'Atasan'}
                            </span>
                          )}
                          {scheduleSyncPreview && (
                            <button
                              type="button"
                              disabled={busyId === report.id}
                              onClick={() => handleSyncReportToSchedule(report, scheduleSyncPreview)}
                              title={`Sinkronkan ${scheduleSyncPreview.matchedWbsCount} WBS dari laporan ini ke garis hijau Kurva "S" (${scheduleSyncPreview.currentCumPct.toFixed(1)}% → ${scheduleSyncPreview.projectedCumPct.toFixed(1)}%)`}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-600/15 px-2.5 py-1.5 text-xs font-bold text-emerald-700 transition-colors hover:bg-emerald-600/25 disabled:opacity-60 dark:text-emerald-300"
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                              Sinkronkan Kurva &quot;S&quot; (+{scheduleSyncPreview.deltaCumPct.toFixed(1)}%)
                            </button>
                          )}
                          {canCarryOverThis && (
                            <button
                              type="button"
                              onClick={handleCarryOverToday}
                              className="inline-flex items-center gap-1 rounded-lg border border-blue-500/35 bg-blue-500/10 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-500/20 dark:text-blue-300"
                              title="Buat laporan hari ini dengan menarik pekerjaan tertunda & rencana kerja dari laporan ini"
                            >
                              <ArrowRightCircle className="h-3.5 w-3.5" />
                              Teruskan Hari Ini
                            </button>
                          )}
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => handleOpenDetail(report, true, false)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        title="Lihat Detail Laporan"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Detail
                      </button>

                      <button
                        type="button"
                        disabled={busyId === report.id}
                        onClick={() => handleDownloadPdf(report)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        title="Unduh PDF Resmi"
                      >
                        <FileDown className="h-3.5 w-3.5" />
                        PDF
                      </button>

                      {!isViewer && !report.is_batal && corrAccess.canEdit && (
                        <button
                          type="button"
                          onClick={() => handleVoid(report)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/25 px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                          title="Batalkan Laporan (Arsip Audit)"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          Batal
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: OPEN CLIENT REQUESTS TRACKER (2-ARAH: BISA AJUKAN LANGSUNG & OTOMATIS TERSINKRON KE LAPORAN HARIAN) */}
      {activeTab === 'CLIENT_REQUESTS' && (
        <div className="space-y-3">
          {!isViewer && (
            <div className="rounded-2xl border border-purple-500/25 bg-white p-5 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900 dark:text-white">
                    <Send className="h-5 w-5 text-purple-600 dark:text-purple-400" />
                    Komunikasi &amp; Permohonan Dukungan ke {clientLabel} (2-Arah)
                  </h3>
                  <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                    Permohonan otomatis terhubung ke Laporan Harian tanggal terkait dan langsung tampil di dasbor {clientLabel}.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setClientReqQaStep(1);
                    setShowNewClientReqForm(true);
                  }}
                  className="inline-flex items-center gap-2 rounded-2xl bg-purple-600 px-5 py-3 text-sm font-extrabold text-white shadow-md hover:bg-purple-700 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>Ajukan Permohonan ke {clientLabel}</span>
                </button>
              </div>
            </div>
          )}

          {openClientRequests.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
              <h3 className="mt-3 text-sm font-bold text-slate-800 dark:text-slate-100">
                Tidak ada permohonan dukungan terbuka dari {clientLabel}
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Semua permohonan material, peminjaman alat, izin kerja, atau keputusan teknis telah tuntas atau belum ada pengajuan baru.
              </p>
            </div>
          ) : (
            openClientRequests.map(({ reportId, reportNo, reportDate, request }) => {
              const arrivalInfo = checkClientRequestMaterialArrived(
                request.boq_item_id,
                reportDate,
                stockMutations
              );
              const isActiveEquipmentLoan =
                request.kategori === 'PEMINJAMAN_ALAT' && request.status === 'DISETUJUI';
              const todayIso = getLocalDateIso();
              const isOverdueReturn =
                isActiveEquipmentLoan &&
                Boolean(request.tanggal_rencana_kembali) &&
                (request.tanggal_rencana_kembali || '') < todayIso;

              return (
                <div
                  key={`${reportId}-${request.id}`}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-purple-500/25 bg-white p-4 dark:bg-slate-900"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-purple-500/15 px-2.5 py-0.5 text-[10px] font-bold text-purple-700 dark:text-purple-300">
                        {CLIENT_REQUEST_CATEGORY_LABEL[request.kategori]}
                      </span>
                      {request.prioritas === 'MENDESAK' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                          <AlertTriangle className="h-3 w-3" /> Mendesak
                        </span>
                      )}
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          isActiveEquipmentLoan
                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {getClientRequestStatusLabel(request)}
                      </span>
                      {isOverdueReturn && (
                        <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                          Lewat Jadwal Kembali ({request.tanggal_rencana_kembali})
                        </span>
                      )}
                      {arrivalInfo.arrived && (
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                          Sudah Masuk Gudang (+{arrivalInfo.totalQtyArrived} {arrivalInfo.satuan})
                        </span>
                      )}
                      <span className="font-mono text-[11px] text-slate-500">
                        {reportNo} ({reportDate})
                      </span>
                    </div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      {request.jenis_izin_ptw ? `[${request.jenis_izin_ptw}] ` : ''}
                      {request.uraian_permohonan}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {request.spesifikasi_jumlah ? `Spesifikasi: ${request.spesifikasi_jumlah} · ` : ''}
                      {request.nomor_ptw ? `No. PTW: ${request.nomor_ptw} · ` : ''}
                      Target dibutuhkan: {request.kebutuhan_tanggal || '-'}
                      {request.berlaku_sampai ? ` · Berlaku s.d. ${request.berlaku_sampai}` : ''}
                      {request.tanggal_rencana_kembali
                        ? ` · Rencana kembali: ${request.tanggal_rencana_kembali}`
                        : ''}
                    </p>
                    {request.tanggapan_klien && (
                      <div className="mt-1.5 rounded-lg border border-purple-500/20 bg-purple-500/5 px-3 py-2 text-xs text-slate-700 dark:text-slate-200">
                        <span className="font-bold text-purple-800 dark:text-purple-300">
                          Komentar {request.sumber_konfirmasi === 'KLIEN_APLIKASI' ? clientLabel : 'Koordinasi'}:
                        </span>{' '}
                        “{request.tanggapan_klien}”
                        {request.dikonfirmasi_oleh && (
                          <span className="ml-1.5 text-[10px] text-slate-500">
                            — {request.dikonfirmasi_oleh}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Aksi 2-Arah: Siklus Peminjaman Alat (Kembalikan) atau Persetujuan & Komentar Klien */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isActiveEquipmentLoan ? (
                      <button
                        type="button"
                        disabled={busyId === request.id}
                        onClick={() =>
                          handleQuickUpdateClientReq(
                            reportId,
                            request.id,
                            'DIKEMBALIKAN',
                            request.tanggapan_klien || ''
                          )
                        }
                        className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
                      >
                        {isViewer ? 'Konfirmasi Alat Sudah Kembali' : 'Catat Pengembalian Alat'}
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={busyId === request.id}
                          onClick={() =>
                            handleQuickUpdateClientReq(
                              reportId,
                              request.id,
                              'DIPROSES',
                              request.tanggapan_klien || ''
                            )
                          }
                          className="rounded-lg bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
                        >
                          {isViewer ? 'Diproses + Komentar' : 'Catat Diproses'}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === request.id}
                          onClick={() =>
                            handleQuickUpdateClientReq(
                              reportId,
                              request.id,
                              'DISETUJUI',
                              request.tanggapan_klien || ''
                            )
                          }
                          className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          {isViewer
                            ? request.kategori === 'PEMINJAMAN_ALAT'
                              ? 'Setujui Pinjam + Komentar'
                              : request.kategori === 'IZIN_KERJA_PTW'
                              ? 'Setujui Izin PTW + Komentar'
                              : 'Setujui + Komentar'
                            : arrivalInfo.arrived
                            ? 'Tandai Terpenuhi (Masuk Gudang)'
                            : request.kategori === 'PEMINJAMAN_ALAT'
                            ? 'Catat Alat Dipinjam'
                            : request.kategori === 'IZIN_KERJA_PTW'
                            ? 'Catat Izin PTW Terbit'
                            : 'Catat Disetujui'}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === request.id}
                          onClick={() =>
                            handleQuickUpdateClientReq(
                              reportId,
                              request.id,
                              'DITOLAK',
                              request.tanggapan_klien || ''
                            )
                          }
                          className="rounded-lg border border-rose-500/30 px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-500/10"
                        >
                          {isViewer ? 'Tolak + Komentar' : 'Catat Ditolak'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: PENCATATAN HUJAN TERSENDIRI (OTOMATIS DITARIK KE LAPORAN HARIAN) */}
      {activeTab === 'WEATHER' && (
        <div className="space-y-4">
          {!isViewer && (
            <div className="rounded-2xl border border-sky-500/25 bg-white p-5 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900 dark:text-white">
                    <CloudRain className="h-5 w-5 text-sky-500" />
                    Pencatatan Kendala Cuaca &amp; Hujan Lapangan
                  </h3>
                  <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                    Seluruh catatan hujan di sini otomatis tersinkron ke Laporan Progres Harian sesuai tanggalnya (antisipasi lupa tekan hitung waktu saat hujan turun).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setRainQaStep(1);
                    setRainSelectedNotes([]);
                    setRainShowCustomNote(false);
                    setShowRainQaModal(true);
                  }}
                  className="inline-flex items-center gap-2 rounded-2xl bg-sky-600 px-5 py-3 text-sm font-extrabold text-white shadow-md hover:bg-sky-700 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>Catat Kejadian Hujan</span>
                </button>
              </div>
            </div>
          )}

          {projectWeatherLogs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900">
              Belum ada catatan hujan. Gunakan tombol <strong>Catat Hujan Mulai</strong> di atas saat hujan turun di lapangan.
            </div>
          ) : (
            <div className="space-y-2">
              {projectWeatherLogs.map((w) => {
                const startJam = new Date(w.started_at).toLocaleTimeString('id-ID', {
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false,
                });
                const endJam = w.ended_at
                  ? new Date(w.ended_at).toLocaleTimeString('id-ID', {
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })
                  : `Berlangsung (${formattedRainStopwatch})`;
                return (
                  <div
                    key={w.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-sky-700 dark:text-sky-400">{w.log_date}</span>
                        <span className="font-semibold text-slate-800 dark:text-white">
                          {startJam} – {endJam}
                        </span>
                        <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300">
                          {WEATHER_CONDITION_LABEL[w.kondisi]}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            w.dampak === 'HENTI_KERJA'
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          {w.dampak === 'HENTI_KERJA' ? `Henti Kerja (${w.durasi_henti_menit} mnt)` : 'Tetap Jalan'}
                        </span>
                      </div>
                      {w.catatan && <p className="text-xs text-slate-600 dark:text-slate-400">{w.catatan}</p>}
                    </div>
                    {!isViewer && (
                      <div className="flex items-center gap-1.5">
                        {!w.ended_at && (
                          <button
                            type="button"
                            onClick={async () => {
                              setBusyId(w.id);
                              const res = await stopRainWeatherLog(w.id);
                              setBusyId(null);
                              showToast(res.success ? 'ok' : 'err', res.message);
                            }}
                            className="rounded-lg bg-amber-600 px-2.5 py-1 text-xs font-bold text-white"
                          >
                            Hujan Reda
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            setBusyId(w.id);
                            const res = await deleteWeatherLog(w.id);
                            setBusyId(null);
                            showToast(res.success ? 'ok' : 'err', res.message);
                          }}
                          className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-500/10"
                          title="Hapus catatan"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* KARTU Q/A BESAR: AJUKAN PERMOHONAN DUKUNGAN KE KLIEN (4 KARTU INTERAKTIF) */}
      {showNewClientReqForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 sm:p-5 backdrop-blur-xs">
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 bg-purple-50/70 px-6 py-4 dark:border-slate-800 dark:bg-purple-950/30">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-purple-600 text-white shadow-sm">
                  <Send className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                      Permohonan Dukungan ke {clientLabel}
                    </h3>
                    <span className="rounded-full bg-purple-100 px-2.5 py-0.5 text-xs font-bold text-purple-800 dark:bg-purple-900/60 dark:text-purple-200">
                      {formatRoleLabel(activeRole)}
                    </span>
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Kartu {clientReqQaStep} dari 4 — Langsung terhubung ke Laporan Harian &amp; Dasbor {clientLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowNewClientReqForm(false)}
                className="rounded-2xl p-2 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-4 gap-2 px-6 pt-4">
              {([1, 2, 3, 4] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    if (s <= clientReqQaStep || reqTitle.trim()) setClientReqQaStep(s);
                  }}
                  className={`h-2.5 rounded-full transition-all cursor-pointer ${
                    s <= clientReqQaStep ? 'bg-purple-600 dark:bg-purple-400' : 'bg-slate-200 dark:bg-slate-800'
                  }`}
                />
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {clientReqQaStep === 1 && (
                <div className="space-y-5">
                  <div>
                    <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                      Dukungan apa yang dibutuhkan dari {clientLabel}?
                    </h4>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                      Pilih kategori permohonan dan tingkat kepentingannya di lapangan.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {(
                      [
                        {
                          id: 'MATERIAL_JATAH_KLIEN' as DailyClientRequestCategory,
                          title: `Material Jatah ${clientLabel}`,
                          desc: 'Permintaan pengiriman material yang disediakan klien.',
                        },
                        {
                          id: 'PEMINJAMAN_ALAT' as DailyClientRequestCategory,
                          title: 'Peminjaman Alat / Unit',
                          desc: 'Pinjam pakai alat berat, kendaraan, atau fasilitas lokasi.',
                        },
                        {
                          id: 'IZIN_KERJA_PTW' as DailyClientRequestCategory,
                          title: 'Izin Kerja Resmi',
                          desc: 'Pengajuan izin kerja keselamatan area khusus.',
                        },
                        {
                          id: 'KEPUTUSAN_TEKNIS' as DailyClientRequestCategory,
                          title: 'Keputusan Teknis / Gambar',
                          desc: 'Klarifikasi titik kerja, jalur instalasi, atau persetujuan gambar.',
                        },
                      ] as const
                    ).map((cat) => {
                      const active = reqCategory === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setReqCategory(cat.id)}
                          className={`rounded-2xl border-2 p-4 text-left transition-all cursor-pointer ${
                            active
                              ? 'border-purple-600 bg-purple-50/90 shadow-sm dark:border-purple-400 dark:bg-purple-950/40'
                              : 'border-slate-200 bg-white hover:border-purple-300 dark:border-slate-800 dark:bg-slate-900'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-base font-extrabold text-slate-900 dark:text-white">{cat.title}</span>
                            {active && <CheckCircle2 className="h-5 w-5 text-purple-600 dark:text-purple-400" />}
                          </div>
                          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{cat.desc}</p>
                        </button>
                      );
                    })}
                  </div>

                  <div className="space-y-2 pt-2">
                    <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
                      Seberapa mendesak kebutuhan ini?
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      {(
                        [
                          { id: 'NORMAL' as const, label: 'Normal (Terjadwal)', sub: 'Mengikuti jadwal kerja reguler' },
                          { id: 'MENDESAK' as const, label: 'Mendesak (Hambat Kerja)', sub: 'Pekerjaan tertahan bila belum ada' },
                        ] as const
                      ).map((p) => {
                        const active = reqPriority === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setReqPriority(p.id)}
                            className={`rounded-2xl border-2 p-3.5 text-left transition-all cursor-pointer ${
                              active
                                ? p.id === 'MENDESAK'
                                  ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                                  : 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40'
                                : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                            }`}
                          >
                            <div className="text-base font-extrabold text-slate-900 dark:text-white">{p.label}</div>
                            <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{p.sub}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {clientReqQaStep === 2 && (
                <div className="space-y-5">
                  <div>
                    <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                      Apa rincian dukungan yang diajukan?
                    </h4>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                      Klik saran pintar di bawah agar otomatis terisi, atau lengkapi sesuai kondisi lapangan.
                    </p>
                  </div>

                  {reqCategory === 'MATERIAL_JATAH_KLIEN' && clientSuppliedShortages.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-sm font-bold text-purple-800 dark:text-purple-300">
                        Pilih Material Jatah {clientLabel} yang Belum Tiba Penuh:
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {clientSuppliedShortages.slice(0, 8).map((sh) => {
                          const selected = reqBoqItemId === sh.boqItemId;
                          return (
                            <button
                              key={sh.boqItemId}
                              type="button"
                              onClick={() => {
                                if (selected) {
                                  setReqBoqItemId('');
                                } else {
                                  setReqBoqItemId(sh.boqItemId);
                                  setReqTitle(`Penyediaan ${sh.namaBarang} (${sh.kodeBoq})`);
                                  setReqSpec(`Sisa kebutuhan ${sh.sisaBelumTiba} ${sh.satuan}`);
                                }
                              }}
                              className={`rounded-2xl border-2 p-3 text-left transition-all cursor-pointer ${
                                selected
                                  ? 'border-purple-600 bg-purple-600 text-white shadow-sm'
                                  : 'border-purple-200 bg-purple-50/50 text-slate-900 hover:border-purple-400 dark:border-purple-800 dark:bg-slate-800 dark:text-white'
                              }`}
                            >
                              <div className="text-sm font-extrabold">{sh.namaBarang}</div>
                              <div className={`text-xs mt-0.5 ${selected ? 'text-purple-100' : 'text-slate-500 dark:text-slate-300'}`}>
                                Kode {sh.kodeBoq} · Sisa {sh.sisaBelumTiba} {sh.satuan}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {reqCategory === 'IZIN_KERJA_PTW' && (
                    <div className="space-y-2">
                      <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
                        Pilih Jenis Izin Kerja (Klik untuk Toggle):
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {PTW_PERMIT_TYPES.map((ptw) => {
                          const selected = reqPtwType === ptw;
                          return (
                            <button
                              key={ptw}
                              type="button"
                              onClick={() => {
                                setReqPtwType(ptw);
                                if (!reqTitle.trim()) setReqTitle(`Pengajuan ${ptw}`);
                              }}
                              className={`rounded-2xl border-2 p-3 text-left text-sm font-bold transition-all cursor-pointer ${
                                selected
                                  ? 'border-purple-600 bg-purple-50 text-purple-900 dark:border-purple-400 dark:bg-purple-950/50 dark:text-purple-100'
                                  : 'border-slate-200 bg-white text-slate-700 hover:border-purple-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {ptw}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {(reqCategory === 'PEMINJAMAN_ALAT' || reqCategory === 'KEPUTUSAN_TEKNIS') && (
                    <div className="space-y-2">
                      <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
                        Saran Cepat Uraian Permohonan:
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {(reqCategory === 'PEMINJAMAN_ALAT'
                          ? [
                              'Peminjaman alat angkat untuk penurunan material berat',
                              'Peminjaman unit angkut area lokasi proyek',
                              'Peminjaman sumber daya listrik / genset sementara',
                            ]
                          : [
                              'Konfirmasi titik koordinat & elevasi pemasangan',
                              'Persetujuan jalur instalasi pipa & kabel lapangan',
                              'Keputusan penyesuaian gambar kerja lapangan',
                            ]
                        ).map((tpl) => {
                          const selected = reqTitle === tpl;
                          return (
                            <button
                              key={tpl}
                              type="button"
                              onClick={() => setReqTitle(selected ? '' : tpl)}
                              className={`rounded-xl border px-3.5 py-2 text-sm font-semibold transition-all cursor-pointer ${
                                selected
                                  ? 'border-purple-600 bg-purple-600 text-white'
                                  : 'border-slate-300 bg-slate-50 text-slate-700 hover:border-purple-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {tpl}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="space-y-3">
                    <div>
                      <label className="mb-1.5 block text-sm font-bold text-slate-800 dark:text-slate-200">
                        Uraian Permohonan Utama *
                      </label>
                      <input
                        type="text"
                        value={reqTitle}
                        onChange={(e) => setReqTitle(e.target.value)}
                        placeholder="Contoh: Pengiriman material jatah klien / Persetujuan jalur instalasi..."
                        className="w-full rounded-2xl border-2 border-slate-300 bg-white px-4 py-3 text-base font-semibold text-slate-900 focus:border-purple-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-sm font-bold text-slate-800 dark:text-slate-200">
                        Jumlah / Spesifikasi / Lokasi Kerja (Opsional)
                      </label>
                      <input
                        type="text"
                        value={reqSpec}
                        onChange={(e) => setReqSpec(e.target.value)}
                        placeholder="Contoh: 20 batang di Area Kantor UDU..."
                        className="w-full rounded-2xl border-2 border-slate-200 bg-white px-4 py-3 text-base text-slate-900 focus:border-purple-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                    </div>
                  </div>
                </div>
              )}

              {clientReqQaStep === 3 && (
                <div className="space-y-5">
                  <div>
                    <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                      Kapan dukungan tersebut dibutuhkan di lapangan?
                    </h4>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                      Pilih target waktu cepat atau tentukan tanggal spesifik.
                    </p>
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    {[
                      { label: 'Hari Ini', offset: 0 },
                      { label: 'Besok (H+1)', offset: 1 },
                      { label: '3 Hari Lagi', offset: 3 },
                    ].map((opt) => {
                      const d = new Date();
                      d.setDate(d.getDate() + opt.offset);
                      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                      const active = reqTargetDate === iso;
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => setReqTargetDate(iso)}
                          className={`rounded-2xl border-2 p-3.5 text-center transition-all cursor-pointer ${
                            active
                              ? 'border-purple-600 bg-purple-50 text-purple-900 dark:border-purple-400 dark:bg-purple-950/50 dark:text-purple-100'
                              : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                          }`}
                        >
                          <div className="text-base font-extrabold">{opt.label}</div>
                          <div className="font-mono text-xs text-slate-500 mt-0.5">{iso}</div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/50">
                      <label className="block text-sm font-bold text-slate-700 dark:text-slate-200">
                        Tanggal Pengajuan (Tautan Laporan Harian)
                      </label>
                      <input
                        type="date"
                        value={reqDate}
                        onChange={(e) => setReqDate(e.target.value)}
                        className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base font-semibold dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/50">
                      <label className="block text-sm font-bold text-slate-700 dark:text-slate-200">
                        Target Tanggal Dibutuhkan
                      </label>
                      <input
                        type="date"
                        value={reqTargetDate}
                        onChange={(e) => setReqTargetDate(e.target.value)}
                        className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base font-semibold dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  {reqCategory === 'PEMINJAMAN_ALAT' && (
                    <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4 dark:border-amber-900/50 dark:bg-amber-950/20">
                      <label className="block text-sm font-bold text-amber-900 dark:text-amber-200">
                        Rencana Tanggal Pengembalian Alat ke {clientLabel}
                      </label>
                      <input
                        type="date"
                        value={reqReturnDate}
                        onChange={(e) => setReqReturnDate(e.target.value)}
                        className="mt-2 w-full rounded-xl border border-amber-300 bg-white px-3.5 py-2.5 text-base font-semibold sm:w-72 dark:border-amber-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                  )}
                </div>
              )}

              {clientReqQaStep === 4 && (
                <div className="space-y-5">
                  <div>
                    <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                      Apakah permohonan dukungan ini siap dikirimkan ke {clientLabel}?
                    </h4>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                      Permohonan langsung tercatat dua arah di Laporan Harian ({reqDate}) dan Dasbor {clientLabel}.
                    </p>
                  </div>

                  <div className="rounded-2xl border-2 border-purple-200 bg-purple-50/50 p-5 space-y-3 dark:border-purple-800 dark:bg-purple-950/20">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-purple-600 px-3 py-1 text-xs font-extrabold text-white">
                        {CLIENT_REQUEST_CATEGORY_LABEL[reqCategory]}
                      </span>
                      <span
                        className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                          reqPriority === 'MENDESAK'
                            ? 'bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200'
                            : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200'
                        }`}
                      >
                        Prioritas: {reqPriority === 'MENDESAK' ? 'Mendesak' : 'Normal'}
                      </span>
                    </div>
                    <div className="text-lg font-extrabold text-slate-900 dark:text-white">
                      {reqCategory === 'IZIN_KERJA_PTW' ? `[${reqPtwType}] ` : ''}
                      {reqTitle || '—'}
                    </div>
                    {reqSpec && <div className="text-sm text-slate-700 dark:text-slate-300">Rincian: {reqSpec}</div>}
                    <div className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                      Tanggal Pengajuan: {reqDate} · Target Dibutuhkan: {reqTargetDate || '-'}
                      {reqCategory === 'PEMINJAMAN_ALAT' && reqReturnDate ? ` · Rencana Kembali: ${reqReturnDate}` : ''}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-900">
              <button
                type="button"
                onClick={() =>
                  clientReqQaStep === 1
                    ? setShowNewClientReqForm(false)
                    : setClientReqQaStep((s) => (s - 1) as 1 | 2 | 3 | 4)
                }
                className="inline-flex items-center gap-2 rounded-2xl border border-slate-300 px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>{clientReqQaStep === 1 ? 'Tidak, Tutup' : 'Kembali'}</span>
              </button>

              {clientReqQaStep < 4 ? (
                <button
                  type="button"
                  onClick={() => {
                    if (clientReqQaStep === 2 && !reqTitle.trim()) {
                      showToast('err', 'Pilih saran atau isi uraian permohonan terlebih dahulu.');
                      return;
                    }
                    setClientReqQaStep((s) => (s + 1) as 1 | 2 | 3 | 4);
                  }}
                  className="inline-flex items-center gap-2 rounded-2xl bg-purple-600 px-6 py-3 text-sm font-extrabold text-white shadow-md hover:bg-purple-700 cursor-pointer"
                >
                  <span>Lanjut</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyId === 'new-client-req'}
                  onClick={(e) => void handleSubmitStandaloneClientReq(e as unknown as React.FormEvent)}
                  className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-6 py-3 text-sm font-extrabold text-white shadow-md hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                >
                  <Check className="h-4 w-4" />
                  <span>{busyId === 'new-client-req' ? 'Mengirim...' : `Ya, Kirim Permohonan`}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* KARTU Q/A BESAR: CATAT KEJADIAN HUJAN MANUAL (3 KARTU INTERAKTIF) */}
      {showRainQaModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 sm:p-5 backdrop-blur-xs">
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 bg-sky-50/70 px-6 py-4 dark:border-slate-800 dark:bg-sky-950/30">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-sky-600 text-white shadow-sm">
                  <CloudRain className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                      Catat Kendala Cuaca &amp; Hujan
                    </h3>
                    <span className="rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-bold text-sky-800 dark:bg-sky-900/60 dark:text-sky-200">
                      {formatRoleLabel(activeRole)}
                    </span>
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Kartu {rainQaStep} dari 3 — Otomatis masuk ke Laporan Harian sesuai tanggal kejadian
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowRainQaModal(false)}
                className="rounded-2xl p-2 text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 px-6 pt-4">
              {([1, 2, 3] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setRainQaStep(s)}
                  className={`h-2.5 rounded-full transition-all cursor-pointer ${
                    s <= rainQaStep ? 'bg-sky-600 dark:bg-sky-400' : 'bg-slate-200 dark:bg-slate-800'
                  }`}
                />
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {rainQaStep === 1 && (
                <div className="space-y-5">
                  <div>
                    <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                      Kondisi cuaca apa yang terjadi dan bagaimana dampaknya?
                    </h4>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                      Pilih kondisi cuaca dan dampaknya pada kegiatan kerja lapangan.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    {(
                      [
                        { id: 'HUJAN_DERAS' as DailyWeatherCondition, label: 'Hujan Deras', desc: 'Intensitas tinggi di area proyek' },
                        { id: 'HUJAN_RINGAN' as DailyWeatherCondition, label: 'Hujan Ringan / Gerimis', desc: 'Intensitas ringan atau sedang' },
                        { id: 'ANGIN_KENCANG' as DailyWeatherCondition, label: 'Angin Kencang', desc: 'Angin berisiko pada area terbuka' },
                      ] as const
                    ).map((c) => {
                      const active = rainCondition === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setRainCondition(c.id)}
                          className={`rounded-2xl border-2 p-4 text-left transition-all cursor-pointer ${
                            active
                              ? 'border-sky-600 bg-sky-50 shadow-sm dark:border-sky-400 dark:bg-sky-950/40'
                              : 'border-slate-200 bg-white hover:border-sky-300 dark:border-slate-800 dark:bg-slate-900'
                          }`}
                        >
                          <div className="text-base font-extrabold text-slate-900 dark:text-white">{c.label}</div>
                          <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">{c.desc}</div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="space-y-2">
                    <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
                      Dampak terhadap pekerjaan lapangan:
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {(
                        [
                          { id: 'HENTI_KERJA' as DailyWeatherImpact, label: 'Henti Kerja Sementara', sub: 'Durasi otomatis tercatat sebagai jam henti cuaca' },
                          { id: 'NORMAL' as DailyWeatherImpact, label: 'Pekerjaan Tetap Berjalan', sub: 'Pekerjaan dalam ruangan atau terlindung tetap lanjut' },
                        ] as const
                      ).map((imp) => {
                        const active = rainImpact === imp.id;
                        return (
                          <button
                            key={imp.id}
                            type="button"
                            onClick={() => setRainImpact(imp.id)}
                            className={`rounded-2xl border-2 p-4 text-left transition-all cursor-pointer ${
                              active
                                ? imp.id === 'HENTI_KERJA'
                                  ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40'
                                  : 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40'
                                : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                            }`}
                          >
                            <div className="text-base font-extrabold text-slate-900 dark:text-white">{imp.label}</div>
                            <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{imp.sub}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {rainQaStep === 2 && (
                <div className="space-y-5">
                  <div>
                    <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                      Kapan hujan tersebut berlangsung dan apa kondisi areanya?
                    </h4>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                      Klik rentang jam cepat atau sesuaikan jam mulai dan selesai.
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {[
                      { label: 'Pagi (07:00 – 09:00)', s: '07:00', e: '09:00' },
                      { label: 'Menjelang Siang (10:00 – 12:00)', s: '10:00', e: '12:00' },
                      { label: 'Siang (13:00 – 15:00)', s: '13:00', e: '15:00' },
                      { label: 'Sore (15:30 – 17:00)', s: '15:30', e: '17:00' },
                    ].map((slot) => {
                      const active = rainStart === slot.s && rainEnd === slot.e;
                      return (
                        <button
                          key={slot.label}
                          type="button"
                          onClick={() => {
                            setRainStart(slot.s);
                            setRainEnd(slot.e);
                          }}
                          className={`rounded-xl border-2 px-3.5 py-2 text-sm font-bold transition-all cursor-pointer ${
                            active
                              ? 'border-sky-600 bg-sky-600 text-white'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-sky-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {slot.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
                      <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">Tanggal Kejadian</label>
                      <input
                        type="date"
                        value={rainFormDate}
                        onChange={(e) => setRainFormDate(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base font-semibold dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
                      <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">Jam Mulai</label>
                      <input
                        type="time"
                        value={rainStart}
                        onChange={(e) => setRainStart(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base font-semibold dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
                      <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">Jam Reda / Selesai</label>
                      <input
                        type="time"
                        value={rainEnd}
                        onChange={(e) => setRainEnd(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base font-semibold dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
                      Catatan Kondisi Lapangan (Bisa Toggle Lebih dari Satu):
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {[
                        'Area galian / tapak kerja tergenang air',
                        'Akses jalan proyek licin',
                        'Peralatan listrik & pengelasan diamankan',
                        'Pengecoran / pekerjaan luar ditunda sementara',
                      ].map((chip) => {
                        const selected = rainSelectedNotes.includes(chip);
                        return (
                          <button
                            key={chip}
                            type="button"
                            onClick={() =>
                              setRainSelectedNotes((prev) =>
                                prev.includes(chip) ? prev.filter((x) => x !== chip) : [...prev, chip]
                              )
                            }
                            className={`rounded-xl border-2 px-3.5 py-2 text-sm font-bold transition-all cursor-pointer ${
                              selected
                                ? 'border-sky-600 bg-sky-50 text-sky-900 dark:border-sky-400 dark:bg-sky-950/60 dark:text-sky-100'
                                : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                            }`}
                          >
                            {selected ? '✓ ' : '+ '}
                            {chip}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => setRainShowCustomNote((v) => !v)}
                        className={`inline-flex items-center gap-1.5 rounded-xl border-2 px-3.5 py-2 text-sm font-bold cursor-pointer ${
                          rainShowCustomNote
                            ? 'border-indigo-600 bg-indigo-50 text-indigo-900 dark:border-indigo-400 dark:bg-indigo-950/50 dark:text-indigo-100'
                            : 'border-dashed border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <PenLine className="h-4 w-4" />
                        <span>Catatan Lainnya</span>
                      </button>
                    </div>
                    {rainShowCustomNote && (
                      <input
                        type="text"
                        value={rainNote}
                        onChange={(e) => setRainNote(e.target.value)}
                        placeholder="Tulis keterangan tambahan kondisi area..."
                        className="mt-2 w-full rounded-2xl border-2 border-slate-300 bg-white px-4 py-3 text-base dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                    )}
                  </div>
                </div>
              )}

              {rainQaStep === 3 && (
                <div className="space-y-4">
                  <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                    Apakah catatan kejadian cuaca ini sudah benar?
                  </h4>
                  <div className="rounded-2xl border-2 border-sky-200 bg-sky-50/60 p-5 space-y-2 dark:border-sky-800 dark:bg-sky-950/30">
                    <div className="text-lg font-extrabold text-slate-900 dark:text-white">
                      {WEATHER_CONDITION_LABEL[rainCondition]} · {rainFormDate} ({rainStart} – {rainEnd})
                    </div>
                    <div className="text-sm font-bold text-sky-800 dark:text-sky-200">
                      Dampak: {rainImpact === 'HENTI_KERJA' ? 'Henti Kerja Sementara' : 'Pekerjaan Tetap Berjalan'}
                    </div>
                    {[...rainSelectedNotes, ...(rainShowCustomNote && rainNote.trim() ? [rainNote.trim()] : [])].length > 0 && (
                      <div className="text-sm text-slate-700 dark:text-slate-300">
                        Catatan: {[...rainSelectedNotes, ...(rainShowCustomNote && rainNote.trim() ? [rainNote.trim()] : [])].join('; ')}
                      </div>
                    )}
                    <p className="pt-1 text-xs text-slate-600 dark:text-slate-400">
                      Otomatis disinkronkan ke Laporan Harian tanggal {rainFormDate} dan perhitungan cuaca Kurva &ldquo;S&rdquo;.
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-900">
              <button
                type="button"
                onClick={() =>
                  rainQaStep === 1 ? setShowRainQaModal(false) : setRainQaStep((s) => (s - 1) as 1 | 2 | 3)
                }
                className="inline-flex items-center gap-2 rounded-2xl border border-slate-300 px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>{rainQaStep === 1 ? 'Tidak, Tutup' : 'Kembali'}</span>
              </button>
              {rainQaStep < 3 ? (
                <button
                  type="button"
                  onClick={() => setRainQaStep((s) => (s + 1) as 1 | 2 | 3)}
                  className="inline-flex items-center gap-2 rounded-2xl bg-sky-600 px-6 py-3 text-sm font-extrabold text-white shadow-md hover:bg-sky-700 cursor-pointer"
                >
                  <span>Lanjut</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyId === 'rain-manual'}
                  onClick={async () => {
                    const finalNote = [
                      ...rainSelectedNotes,
                      ...(rainShowCustomNote && rainNote.trim() ? [rainNote.trim()] : []),
                    ].join('; ');
                    setBusyId('rain-manual');
                    const res = await addManualWeatherLog({
                      log_date: rainFormDate,
                      start_time: rainStart,
                      end_time: rainEnd,
                      kondisi: rainCondition,
                      dampak: rainImpact,
                      catatan: finalNote,
                    });
                    setBusyId(null);
                    if (res.success) {
                      setRainNote('');
                      setRainSelectedNotes([]);
                      setShowRainQaModal(false);
                    }
                    showToast(res.success ? 'ok' : 'err', res.message);
                  }}
                  className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-6 py-3 text-sm font-extrabold text-white shadow-md hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                >
                  <Check className="h-4 w-4" />
                  <span>{busyId === 'rain-manual' ? 'Menyimpan...' : 'Ya, Simpan Catatan Cuaca'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* KARTU Q/A BESAR: PEMBATALAN LAPORAN HARIAN ATAU TANGGAPAN PERMOHONAN KLIEN (2 KARTU INTERAKTIF) */}
      {actionDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 sm:p-5 backdrop-blur-xs">
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div
              className={`flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800 ${
                actionDialog.kind === 'VOID'
                  ? 'bg-rose-50/70 dark:bg-rose-950/30'
                  : 'bg-purple-50/70 dark:bg-purple-950/30'
              }`}
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                    {actionDialog.kind === 'VOID'
                      ? `Batalkan Laporan ${actionDialog.report.report_no}`
                      : `Tanggapan Permohonan: ${actionDialog.label}`}
                  </h3>
                  <span className="rounded-full bg-slate-900/10 px-2.5 py-0.5 text-xs font-bold text-slate-800 dark:bg-white/10 dark:text-slate-200">
                    {formatRoleLabel(activeRole)}
                  </span>
                </div>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Kartu {actionDialog.step} dari 2 —{' '}
                  {actionDialog.step === 1 ? 'Pilih Alasan / Tanggapan (Toggle)' : 'Konfirmasi Akhir Ya / Tidak'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActionDialog(null)}
                className="rounded-2xl p-2 text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 px-6 pt-4">
              {([1, 2] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setActionDialog({ ...actionDialog, step: s })}
                  className={`h-2.5 rounded-full transition-all cursor-pointer ${
                    s <= actionDialog.step
                      ? actionDialog.kind === 'VOID'
                        ? 'bg-rose-600'
                        : 'bg-purple-600'
                      : 'bg-slate-200 dark:bg-slate-800'
                  }`}
                />
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {actionDialog.step === 1 ? (
                <div className="space-y-4">
                  <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                    {actionDialog.kind === 'VOID'
                      ? 'Mengapa laporan harian ini perlu dibatalkan?'
                      : `Apa catatan tanggapan untuk permohonan ini?`}
                  </h4>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    {actionDialog.kind === 'VOID'
                      ? 'Klik satu atau lebih alasan di bawah. Laporan tetap tersimpan di arsip audit tanpa merusak riwayat.'
                      : `Klik pilihan tanggapan cepat di bawah (bisa digabung) atau tambahkan catatan khusus.`}
                  </p>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {(actionDialog.kind === 'VOID'
                      ? [
                          'Tercatat ganda pada tanggal yang sama',
                          'Salah tanggal atau salah lokasi laporan',
                          'Digantikan oleh laporan revisi baru',
                          'Koreksi hasil pemeriksaan atasan',
                        ]
                      : CLIENT_COMMENT_QUICK_TEMPLATES
                    ).map((preset) => {
                      const selected = actionDialog.selectedPresets.includes(preset);
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            const next = selected
                              ? actionDialog.selectedPresets.filter((x) => x !== preset)
                              : [...actionDialog.selectedPresets, preset];
                            setActionDialog({ ...actionDialog, selectedPresets: next });
                          }}
                          className={`rounded-2xl border-2 p-3.5 text-left text-sm font-bold transition-all cursor-pointer ${
                            selected
                              ? actionDialog.kind === 'VOID'
                                ? 'border-rose-600 bg-rose-50 text-rose-950 dark:border-rose-400 dark:bg-rose-950/50 dark:text-rose-100'
                                : 'border-purple-600 bg-purple-50 text-purple-950 dark:border-purple-400 dark:bg-purple-950/50 dark:text-purple-100'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {selected ? '✓ ' : '+ '}
                          {preset}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => setActionDialog({ ...actionDialog, showCustom: !actionDialog.showCustom })}
                    className={`inline-flex items-center gap-2 rounded-xl border-2 px-4 py-2.5 text-sm font-bold cursor-pointer ${
                      actionDialog.showCustom
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-900 dark:border-indigo-400 dark:bg-indigo-950/40 dark:text-indigo-100'
                        : 'border-dashed border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <PenLine className="h-4 w-4" />
                    <span>{actionDialog.showCustom ? 'Sembunyikan Ketik Manual' : 'Tambahkan Kalimat Sendiri'}</span>
                  </button>

                  {actionDialog.showCustom && (
                    <textarea
                      rows={3}
                      autoFocus
                      value={actionDialog.input}
                      onChange={(e) => setActionDialog({ ...actionDialog, input: e.target.value })}
                      placeholder="Tulis keterangan tambahan di sini..."
                      className="w-full rounded-2xl border-2 border-slate-300 bg-white px-4 py-3 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                    {actionDialog.kind === 'VOID'
                      ? `Yakin membatalkan Laporan ${actionDialog.report.report_no}?`
                      : `Yakin menyimpan status "${actionDialog.label}"?`}
                  </h4>
                  <div
                    className={`rounded-2xl border-2 p-5 space-y-2 ${
                      actionDialog.kind === 'VOID'
                        ? 'border-rose-200 bg-rose-50/70 dark:border-rose-800 dark:bg-rose-950/30'
                        : 'border-purple-200 bg-purple-50/70 dark:border-purple-800 dark:bg-purple-950/30'
                    }`}
                  >
                    <div className="text-sm font-bold text-slate-800 dark:text-slate-100">
                      Catatan / Alasan Tercatat:
                    </div>
                    <p className="text-base font-semibold text-slate-900 dark:text-white">
                      {composeActionDialogText(actionDialog) || '(Tanpa catatan tambahan)'}
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-900">
              <button
                type="button"
                onClick={() =>
                  actionDialog.step === 1
                    ? setActionDialog(null)
                    : setActionDialog({ ...actionDialog, step: 1 })
                }
                className="inline-flex items-center gap-2 rounded-2xl border border-slate-300 px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>{actionDialog.step === 1 ? 'Tidak, Tutup' : 'Kembali'}</span>
              </button>

              {actionDialog.step === 1 ? (
                <button
                  type="button"
                  onClick={() => {
                    if (actionDialog.kind === 'VOID' && !composeActionDialogText(actionDialog)) {
                      showToast('err', 'Pilih minimal satu alasan pembatalan.');
                      return;
                    }
                    setActionDialog({ ...actionDialog, step: 2 });
                  }}
                  className={`inline-flex items-center gap-2 rounded-2xl px-6 py-3 text-sm font-extrabold text-white shadow-md cursor-pointer ${
                    actionDialog.kind === 'VOID'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-purple-600 hover:bg-purple-700'
                  }`}
                >
                  <span>Lanjut Konfirmasi</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleConfirmActionDialog()}
                  className={`inline-flex items-center gap-2 rounded-2xl px-6 py-3 text-sm font-extrabold text-white shadow-md cursor-pointer ${
                    actionDialog.kind === 'VOID'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                  }`}
                >
                  <Check className="h-4 w-4" />
                  <span>{actionDialog.kind === 'VOID' ? 'Ya, Batalkan Laporan' : 'Ya, Simpan Status'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tab Jadwal Induk & Kurva "S" */}
      {activeTab === 'SCHEDULE' && (
        <ScheduleCurvePanel
          schedule={projectSchedule}
          scheduleRevisions={scheduleRevisions}
          dailyReports={dailyProgressReports}
          weatherLogs={projectWeatherLogs}
          materials={items}
          transactions={stockMutations}
          purchaseOrders={purchaseOrders}
          cashTransactions={cashMutations}
          isClientViewer={isViewer}
          activeRole={activeRole}
          canViewFinancials={!isViewer && Boolean(canViewFinancials)}
          canUpdateProgress={!isViewer && !isContractorObserver}
          canManageSchedule={!isViewer && !isContractorObserver && activeRole !== 'Clerk'}
          projectName={tenantBranding.projectName}
          contractorName={tenantBranding.contractorName}
          clientName={tenantBranding.clientName}
          onSaveSchedule={saveProjectSchedule}
          onUpdateWbsProgress={updateScheduleWbsProgress}
          onOpenClientReview={
            isViewer && latestActiveReport
              ? () => handleOpenDetail(todayActiveReport || latestActiveReport, true, true)
              : undefined
          }
          onPromoteNonBoqToAddendum={
            canCreate && Boolean(canViewFinancials) ? promoteNonBoqToAddendum : undefined
          }
          onOpenWarehouse={!isViewer ? handleOpenWarehouse : undefined}
          onOpenCashflow={!isViewer && Boolean(canViewFinancials) ? () => setCurrentView('cashflow') : undefined}
          onQuickStockAction={
            canCreate && onOpenStockModal
              ? (item, type) => onOpenStockModal(type, item)
              : undefined
          }
          onQuickCashAction={
            canCreate && Boolean(canViewFinancials) && onOpenCashModal
              ? (purpose) => onOpenCashModal('KELUAR', 'Upah & Konsumsi', purpose)
              : undefined
          }
          onNotify={showToast}
        />
      )}

      {/* Tab Feed & Reel Proyek ala Facebook */}
      {activeTab === 'MEDIA' && (
        <ProjectMediaAlbumPanel
          projectId={activeProjectId}
          workspaceId={activeWorkspaceId}
          projectName={tenantBranding.projectName}
          contractorName={tenantBranding.contractorName}
          isClientViewer={isViewer}
          currentUserId={user.id || ''}
          assets={projectMediaAssets}
          dailyReports={dailyProgressReports}
          weatherLogs={projectWeatherLogs}
          plannedCumPct={feedScheduleEval?.plannedCumPct ?? null}
          actualCumPct={feedScheduleEval?.actualCumPct ?? null}
          lookAheadAlerts={feedLookAheadAlerts}
          canUpload={canCreate}
          onAddAsset={addProjectMediaAsset}
          onPromoteToOfficial={promoteMediaToOfficial}
          onDeleteAsset={deleteProjectMediaAsset}
          onLinkMediaToReport={canCreate ? linkMediaToDailyReport : undefined}
          onReactMedia={reactProjectMedia}
          onOpenReelByKey={handleOpenReelByKey}
          onOpenPostMedia={handleOpenPostMedia}
          onOpenDailyReportById={(reportId) => {
            const found = dailyProgressReports.find((r) => r.id === reportId);
            if (found) {
              const acc = evaluateReportCorrectionAccess(activeRole, found);
              setEditingReport(found);
              setPrefillFromPost(null);
              setModalAutoCarryOver(false);
              setModalClientReviewMode(false);
              setModalReadOnly(!acc.canEdit || isViewer || Boolean(found.is_batal));
              setModalOpen(true);
            }
          }}
          onCreateReportFromPost={(date, photos) => {
            setEditingReport(null);
            setPrefillFromPost({ date, photos });
            setModalAutoCarryOver(false);
            setModalClientReviewMode(false);
            setModalReadOnly(false);
            setModalOpen(true);
          }}
          onOpenScheduleTab={() => setActiveTab('SCHEDULE')}
          onNotify={showToast}
        />
      )}

      {/* Pemutar Media Layar Penuh — HANYA menampilkan media dari Postingan / Reel yang diklik */}
      {activePostReel ? (
        <DailyReelPlayerModal
          reels={[activePostReel]}
          initialReelIndex={0}
          initialSlideIndex={activePostMediaTarget?.initialSlideIndex || 0}
          projectName={tenantBranding.projectName}
          isClientViewer={isViewer}
          currentUserId={user.id || ''}
          onClose={() => setActivePostMediaTarget(null)}
          onReact={reactProjectMedia}
          onMarkViewedByClient={markMediaViewedByClient}
        />
      ) : activeReelIndex !== null && allDailyReels[activeReelIndex] ? (
        <DailyReelPlayerModal
          reels={[allDailyReels[activeReelIndex]]}
          initialReelIndex={0}
          projectName={tenantBranding.projectName}
          isClientViewer={isViewer}
          currentUserId={user.id || ''}
          onClose={() => setActiveReelKey(null)}
          onReact={reactProjectMedia}
          onMarkViewedByClient={markMediaViewedByClient}
        />
      ) : null}

      {/* Wizard 6 Kartu QA&S Laporan Progres Harian + Mitigasi 2-Pihak */}
      {modalOpen && (
        <DailyProgressModal
          existingReports={dailyProgressReports}
          projectWeatherLogs={projectWeatherLogs}
          projectSchedule={projectSchedule}
          projectMediaAssets={projectMediaAssets}
          editingReport={editingReport}
          prefillDate={prefillFromPost?.date}
          prefillPhotos={prefillFromPost?.photos}
          readOnly={modalReadOnly}
          autoCarryOver={modalAutoCarryOver}
          initialClientReviewMode={modalClientReviewMode}
          canAssess={canCreate && activeRole !== 'Clerk'}
          activeRole={activeRole}
          items={items}
          physicalMaterials={physicalMaterials}
          stockMutations={stockMutations}
          branding={tenantBranding}
          activeProjectId={activeProjectId}
          actorName={user.name || activeRole}
          onClose={() => {
            setModalOpen(false);
            setPrefillFromPost(null);
            setModalAutoCarryOver(false);
            setModalClientReviewMode(false);
          }}
          onAddManualWeatherLog={canCreate ? addManualWeatherLog : undefined}
          onPublishPhotoToReel={
            canCreate
              ? async (p) =>
                  addProjectMediaAsset({
                    media_date: p.media_date,
                    media_type: 'PHOTO',
                    reel_channel: 'RESMI',
                    share_with_client: true,
                    storage_path: p.storage_path ?? null,
                    media_url: p.media_url,
                    file_name: p.file_name,
                    mime_type: p.mime_type,
                    file_size_bytes: p.file_size_bytes,
                    caption: p.caption,
                    area_zona: p.area_zona,
                    daily_report_id: p.daily_report_id ?? null,
                  })
              : undefined
          }
          onSubmitClientReview={submitClientProgressReview}
          onOpenScheduleTab={() => setActiveTab('SCHEDULE')}
          onOpenWarehouse={!isViewer ? handleOpenWarehouse : undefined}
          onAutoSyncSchedule={canSyncSchedule ? updateScheduleWbsProgress : undefined}
          onSave={saveDailyProgressReport}
        />
      )}
    </div>
  );
};
