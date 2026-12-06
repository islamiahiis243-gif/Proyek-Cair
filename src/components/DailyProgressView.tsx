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
  Scale,
  Lock,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ENABLE_PROCUREMENT_MODULE } from '../lib/featureFlags';
import {
  DailyClientRequestCategory,
  DailyClientRequestStatus,
  DailyPhotoAttachment,
  DailyProgressReport,
  DailyWeatherCondition,
  DailyWeatherImpact,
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
  evaluateContractorClientMitigation,
  evaluateLookAheadMaterialAlerts,
  evaluateReportCorrectionAccess,
  evaluateScheduleProgress,
  type DailyReportScheduleSyncPreview,
} from '../lib/scheduleEngine';

export const DailyProgressView: React.FC = () => {
  const {
    dailyProgressReports,
    projectWeatherLogs,
    projectSchedule,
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

  // State pengajuan permohonan dukungan klien berdiri sendiri (2-arah kapan saja tanpa harus buka wizard penuh)
  const [showNewClientReqForm, setShowNewClientReqForm] = useState(false);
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
    | { kind: 'VOID'; report: DailyProgressReport; input: string }
    | {
        kind: 'CLIENT_REQ_NOTE';
        reportId: string;
        requestId: string;
        nextStatus: DailyClientRequestStatus;
        label: string;
        input: string;
      }
  >(null);

  // Reset state saat proyek atau peran aktif berubah (mencegah kebocoran modal/filter lintas proyek)
  useEffect(() => {
    setModalOpen(false);
    setEditingReport(null);
    setModalClientReviewMode(false);
    setShowNewClientReqForm(false);
    setActionDialog(null);
    setSearchQuery('');
    setStatusFilter('ALL');
  }, [activeProjectId, activeRole]);

  const isViewer = activeRole === 'Viewer/Pengamat';
  const canCreate = !isViewer;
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
      await generateDailyProgressPDF(report, matSummary, tenantBranding, {
        printedBy: user.name || activeRole,
        mediaAssets: projectMediaAssets,
        weatherLogs: projectWeatherLogs,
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
      setShowNewClientReqForm(false);
    }
  };

  const handleVoid = (report: DailyProgressReport) => {
    setActionDialog({ kind: 'VOID', report, input: '' });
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
      input: existingComment,
    });
  };

  const handleConfirmActionDialog = async () => {
    if (!actionDialog) return;
    if (actionDialog.kind === 'VOID') {
      const reason = actionDialog.input.trim();
      if (!reason) {
        showToast('err', 'Alasan pembatalan wajib diisi.');
        return;
      }
      setBusyId(actionDialog.report.id);
      const res = await batalDailyProgressReport(actionDialog.report.id, reason);
      setBusyId(null);
      setActionDialog(null);
      showToast(res.success ? 'ok' : 'err', res.message);
      return;
    }
    setBusyId(actionDialog.requestId);
    const note = actionDialog.input.trim() || undefined;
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
                Stopwatch Hujan · Mulai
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
                  Lihat Laporan Hari Ini (Dikunci {todayAcc.lockedByRole})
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
                      {reel.clientSpecialCount > 0 ? ` · ${reel.clientSpecialCount} Feedback Klien` : ''}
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
            <span>Feed & Reel</span>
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
                          {report.day_number ? ` (Hari ke-${report.day_number})` : ''}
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
            <div className="rounded-2xl border border-purple-500/25 bg-white p-4 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
                    <Send className="h-4 w-4 text-purple-600 dark:text-purple-400" />
                    Komunikasi &amp; Permohonan Dukungan ke {clientLabel} (2-Arah)
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Permohonan yang diajukan di sini otomatis terhubung ke Laporan Harian tanggal terkait dan langsung tampil di dasbor {clientLabel}.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewClientReqForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:bg-purple-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {showNewClientReqForm ? 'Tutup Form' : `Ajukan Permohonan ke ${clientLabel}`}
                </button>
              </div>

              {showNewClientReqForm && (
                <form
                  onSubmit={handleSubmitStandaloneClientReq}
                  className="mt-3 space-y-3 rounded-xl border border-purple-200/80 bg-purple-50/40 p-3.5 dark:border-purple-900/60 dark:bg-purple-950/20"
                >
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Tanggal Pengajuan
                      </label>
                      <input
                        type="date"
                        value={reqDate}
                        onChange={(e) => setReqDate(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Kategori Dukungan
                      </label>
                      <select
                        value={reqCategory}
                        onChange={(e) => setReqCategory(e.target.value as DailyClientRequestCategory)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      >
                        <option value="MATERIAL_JATAH_KLIEN">Material Jatah Klien</option>
                        <option value="PEMINJAMAN_ALAT">Peminjaman Alat / Unit</option>
                        <option value="IZIN_KERJA_PTW">Izin Kerja / PTW</option>
                        <option value="KEPUTUSAN_TEKNIS">Keputusan Teknis / Gambar</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Prioritas
                      </label>
                      <select
                        value={reqPriority}
                        onChange={(e) => setReqPriority(e.target.value as 'NORMAL' | 'MENDESAK')}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      >
                        <option value="NORMAL">Normal</option>
                        <option value="MENDESAK">Mendesak (Hambat Kerja)</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Target Dibutuhkan
                      </label>
                      <input
                        type="date"
                        value={reqTargetDate}
                        onChange={(e) => setReqTargetDate(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                    </div>
                  </div>

                  {reqCategory === 'MATERIAL_JATAH_KLIEN' && clientSuppliedShortages.length > 0 && (
                    <div>
                      <div className="mb-1 text-[11px] font-semibold text-purple-800 dark:text-purple-300">
                        Saran Cepat Material Jatah {clientLabel} yang Belum Tiba Penuh:
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {clientSuppliedShortages.slice(0, 6).map((sh) => (
                          <button
                            key={sh.boqItemId}
                            type="button"
                            onClick={() => {
                              setReqBoqItemId(sh.boqItemId);
                              setReqTitle(`Penyediaan ${sh.namaBarang} (${sh.kodeBoq})`);
                              setReqSpec(`Sisa kebutuhan ${sh.sisaBelumTiba} ${sh.satuan}`);
                            }}
                            className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                              reqBoqItemId === sh.boqItemId
                                ? 'border-purple-600 bg-purple-600 text-white'
                                : 'border-purple-300 bg-white text-purple-800 hover:bg-purple-100 dark:border-purple-800 dark:bg-slate-800 dark:text-purple-200'
                            }`}
                          >
                            {sh.namaBarang} (Sisa {sh.sisaBelumTiba} {sh.satuan})
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {reqCategory === 'IZIN_KERJA_PTW' && (
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Jenis Izin Kerja (PTW)
                      </label>
                      <select
                        value={reqPtwType}
                        onChange={(e) => setReqPtwType(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      >
                        {PTW_PERMIT_TYPES.map((ptw) => (
                          <option key={ptw} value={ptw}>
                            {ptw}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {reqCategory === 'PEMINJAMAN_ALAT' && (
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Rencana Tanggal Pengembalian Alat
                      </label>
                      <input
                        type="date"
                        value={reqReturnDate}
                        onChange={(e) => setReqReturnDate(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:w-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                    <input
                      type="text"
                      value={reqTitle}
                      onChange={(e) => setReqTitle(e.target.value)}
                      placeholder="Uraian permohonan (mis. Persetujuan jalur instalasi pipa / Pengiriman material jatah)..."
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:col-span-7 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                    <input
                      type="text"
                      value={reqSpec}
                      onChange={(e) => setReqSpec(e.target.value)}
                      placeholder="Spesifikasi / jumlah / lokasi (opsional)..."
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:col-span-3 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                    <button
                      type="submit"
                      disabled={busyId === 'new-client-req'}
                      className="rounded-lg bg-purple-600 px-3 py-2 text-xs font-bold text-white hover:bg-purple-700 disabled:opacity-60 sm:col-span-2"
                    >
                      {busyId === 'new-client-req' ? 'Mengirim...' : 'Kirim Permohonan'}
                    </button>
                  </div>
                </form>
              )}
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
            <div className="rounded-2xl border border-sky-500/25 bg-white p-4 dark:bg-slate-900">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
                    <CloudRain className="h-4 w-4 text-sky-500" />
                    Catat Kejadian Hujan (Rentang Jam)
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Seluruh catatan hujan di sini otomatis ditarik ke Laporan Progres Harian sesuai tanggalnya.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                <input
                  type="date"
                  value={rainFormDate}
                  onChange={(e) => setRainFormDate(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <input
                  type="time"
                  value={rainStart}
                  onChange={(e) => setRainStart(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <input
                  type="time"
                  value={rainEnd}
                  onChange={(e) => setRainEnd(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <select
                  value={rainCondition}
                  onChange={(e) => setRainCondition(e.target.value as DailyWeatherCondition)}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="HUJAN_DERAS">Hujan Deras</option>
                  <option value="HUJAN_RINGAN">Hujan Ringan</option>
                  <option value="ANGIN_KENCANG">Angin Kencang</option>
                </select>
                <select
                  value={rainImpact}
                  onChange={(e) => setRainImpact(e.target.value as DailyWeatherImpact)}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="HENTI_KERJA">Henti Kerja</option>
                  <option value="NORMAL">Tetap Jalan</option>
                </select>
                <button
                  type="button"
                  disabled={busyId === 'rain-manual'}
                  onClick={async () => {
                    setBusyId('rain-manual');
                    const res = await addManualWeatherLog({
                      log_date: rainFormDate,
                      start_time: rainStart,
                      end_time: rainEnd,
                      kondisi: rainCondition,
                      dampak: rainImpact,
                      catatan: rainNote,
                    });
                    setBusyId(null);
                    if (res.success) setRainNote('');
                    showToast(res.success ? 'ok' : 'err', res.message);
                  }}
                  className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-700 sm:col-span-2"
                >
                  Simpan
                </button>
              </div>
              <input
                type="text"
                value={rainNote}
                onChange={(e) => setRainNote(e.target.value)}
                placeholder="Catatan singkat (opsional, mis. Area tapak cor tergenang)..."
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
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

      {/* Dialog Konfirmasi Ringan Non-Blocking (Pengganti window.prompt) */}
      {actionDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {actionDialog.kind === 'VOID'
                ? `Batalkan Laporan ${actionDialog.report.report_no}`
                : `Tandai Permohonan: ${actionDialog.label}`}
            </h3>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              {actionDialog.kind === 'VOID'
                ? 'Laporan tidak akan dihapus permanen dan tetap tersimpan sebagai arsip audit.'
                : `Tambahkan catatan tanggapan dari ${clientLabel} (opsional) sebelum menyimpan status.`}
            </p>
            <textarea
              rows={3}
              autoFocus
              value={actionDialog.input}
              onChange={(e) => setActionDialog({ ...actionDialog, input: e.target.value })}
              placeholder={
                actionDialog.kind === 'VOID'
                  ? 'Tulis alasan pembatalan (wajib)...'
                  : 'Tulis komentar/catatan (mis. disetujui user dan sedang dimintakan izin pihak terkait, atau mohon pengajuan H-1)...'
              }
              className="mt-3 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            {actionDialog.kind === 'CLIENT_REQ_NOTE' && (
              <div className="mt-2.5 space-y-1.5">
                <div className="text-[10px] font-semibold text-slate-500">Pilih cepat contoh komentar:</div>
                <div className="flex flex-wrap gap-1">
                  {CLIENT_COMMENT_QUICK_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl}
                      type="button"
                      onClick={() => setActionDialog({ ...actionDialog, input: tpl })}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-left text-[10px] text-slate-700 hover:border-purple-400 hover:bg-purple-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    >
                      {tpl}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setActionDialog(null)}
                className="rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmActionDialog}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-bold text-white ${
                  actionDialog.kind === 'VOID'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {actionDialog.kind === 'VOID' ? 'Batalkan Laporan' : 'Simpan Status'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tab Jadwal Induk & Kurva "S" */}
      {activeTab === 'SCHEDULE' && (
        <ScheduleCurvePanel
          schedule={projectSchedule}
          dailyReports={dailyProgressReports}
          weatherLogs={projectWeatherLogs}
          materials={items}
          transactions={stockMutations}
          purchaseOrders={purchaseOrders}
          cashTransactions={cashMutations}
          isClientViewer={isViewer}
          activeRole={activeRole}
          canViewFinancials={!isViewer && Boolean(canViewFinancials)}
          canUpdateProgress={!isViewer && activeRole !== 'Clerk'}
          canManageSchedule={!isViewer && activeRole !== 'Clerk'}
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
            !isViewer && Boolean(canViewFinancials) ? promoteNonBoqToAddendum : undefined
          }
          onOpenProcurement={
            ENABLE_PROCUREMENT_MODULE && !isViewer && Boolean(canViewFinancials)
              ? () => setCurrentView('procurement')
              : undefined
          }
          onOpenWarehouse={!isViewer ? () => setCurrentView('stock-mutations') : undefined}
          onOpenCashflow={!isViewer && Boolean(canViewFinancials) ? () => setCurrentView('cashflow') : undefined}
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
          canUpload={!isViewer}
          onAddAsset={addProjectMediaAsset}
          onPromoteToOfficial={promoteMediaToOfficial}
          onDeleteAsset={deleteProjectMediaAsset}
          onLinkMediaToReport={!isViewer ? linkMediaToDailyReport : undefined}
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
          onOpenProcurement={
            ENABLE_PROCUREMENT_MODULE && !isViewer && Boolean(canViewFinancials)
              ? () => setCurrentView('procurement')
              : undefined
          }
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
          canAssess={!isViewer && activeRole !== 'Clerk'}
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
          onAddManualWeatherLog={!isViewer ? addManualWeatherLog : undefined}
          onPublishPhotoToReel={
            !isViewer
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
          onOpenWarehouse={!isViewer ? () => setCurrentView('stock-mutations') : undefined}
          onAutoSyncSchedule={canSyncSchedule ? updateScheduleWbsProgress : undefined}
          onSave={saveDailyProgressReport}
        />
      )}
    </div>
  );
};
