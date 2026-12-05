import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Plus,
  Trash2,
  Sparkles,
  Package,
  ShieldCheck,
  CloudRain,
  ClipboardList,
  Camera,
  FileDown,
  Send,
  AlertTriangle,
  Users,
  Wrench,
  CheckCircle2,
  Upload,
  ChevronDown,
  ChevronUp,
  ArrowLeft,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';
import {
  DailyClientRequest,
  DailyClientRequestCategory,
  DailyEquipmentEntry,
  DailyEquipmentStatus,
  DailyHseChecklist,
  DailyHseStatus,
  DailyIssueEntry,
  DailyManpowerEntry,
  DailyNextPlanItem,
  DailyOverallStatus,
  DailyPhotoAttachment,
  DailyProgressReport,
  DailyWeatherCondition,
  DailyWeatherImpact,
  DailyWorkBoqLink,
  DailyWorkItem,
  DailyWorkStatus,
  ItemBarang,
  MutasiBarang,
  PhysicalMaterialItem,
  ProjectMediaAsset,
  ProjectSchedule,
  ProjectWeatherLog,
  TenantBranding,
} from '../types';
import {
  CLIENT_REQUEST_CATEGORY_LABEL,
  EQUIPMENT_STATUS_LABEL,
  HSE_STATUS_LABEL,
  OVERALL_STATUS_META,
  PTW_PERMIT_TYPES,
  WEATHER_CONDITION_LABEL,
  WORK_STATUS_LABEL,
  buildAutoExecutiveSummary,
  carryOverOpenItemsFromPreviousReport,
  checkBoqWarehouseSyncForDate,
  collectActiveLoanedClientEquipment,
  collectRelevantPtwPermits,
  computeManpowerTotals,
  createDefaultHseChecklist,
  deriveOverallStatusFromFacts,
  extractClientSuppliedShortageItems,
  extractDailyMaterialSummary,
  extractDailyOutgoingWorkSuggestions,
  extractDailyWeatherLogsForDate,
  generateDailyReportNo,
  getClientRequestStatusLabel,
  getLocalDateIso,
  suggestNextDayNumber,
  summarizeMultiBoqWarehouseSync,
} from '../lib/dailyProgressEngine';
import { getReceiptSignedUrl, uploadReceiptFile } from '../lib/receiptStorage';
import { generateDailyProgressPDF } from '../lib/dailyProgressPdf';
import {
  AutoDailyReportMode,
  buildAutoDailyReportFromSchedule,
  evaluateScheduleProgress,
} from '../lib/scheduleEngine';
import type { ProjectScheduleItem } from '../types';

interface DailyProgressModalProps {
  existingReports: DailyProgressReport[];
  projectWeatherLogs: ProjectWeatherLog[];
  projectSchedule?: ProjectSchedule | null;
  projectMediaAssets?: ProjectMediaAsset[];
  editingReport: DailyProgressReport | null;
  prefillDate?: string;
  prefillPhotos?: DailyPhotoAttachment[];
  readOnly: boolean;
  autoCarryOver?: boolean;
  canAssess: boolean;
  items: ItemBarang[];
  physicalMaterials: PhysicalMaterialItem[];
  stockMutations: MutasiBarang[];
  branding: TenantBranding;
  activeProjectId: string;
  actorName: string;
  onClose: () => void;
  onAddManualWeatherLog?: (params: {
    log_date: string;
    start_time: string;
    end_time: string;
    kondisi: DailyWeatherCondition;
    dampak: DailyWeatherImpact;
    catatan?: string;
  }) => Promise<{ success: boolean; message: string }>;
  onOpenScheduleTab?: () => void;
  onAutoSyncSchedule?: (updatedItems: ProjectScheduleItem[]) => Promise<{ success: boolean; message?: string }>;
  onSave: (
    payload: Omit<DailyProgressReport, 'id' | 'project_id' | 'workspace_id' | 'created_at' | 'updated_at'> & {
      id?: string;
    }
  ) => Promise<{ success: boolean; message: string }>;
}

const makeId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

const TOTAL_STEPS = 4;

export const DailyProgressModal: React.FC<DailyProgressModalProps> = ({
  existingReports,
  projectWeatherLogs,
  projectSchedule,
  projectMediaAssets = [],
  editingReport,
  prefillDate,
  prefillPhotos,
  readOnly,
  autoCarryOver = false,
  canAssess,
  items,
  physicalMaterials,
  stockMutations,
  branding,
  activeProjectId,
  actorName,
  onClose,
  onAddManualWeatherLog,
  onOpenScheduleTab,
  onAutoSyncSchedule,
  onSave,
}) => {
  const todayStr = getLocalDateIso();
  const latestPrevious = useMemo(
    () =>
      existingReports
        .filter((r) => !r.is_batal && (!editingReport || r.id !== editingReport.id))
        .sort((a, b) => (b.report_date || '').localeCompare(a.report_date || ''))[0] || null,
    [existingReports, editingReport]
  );

  // Langkah Kartu Pertanyaan (1..4) — mode baca langsung tampilkan ringkasan lengkap (step 4)
  const [step, setStep] = useState<number>(readOnly ? 4 : 1);

  const initialDate = editingReport?.report_date || prefillDate || todayStr;
  const [reportDate, setReportDate] = useState(initialDate);
  const [reportNo, setReportNo] = useState(
    editingReport?.report_no || generateDailyReportNo(existingReports, initialDate, branding.projectCode)
  );
  const [dayNumber] = useState<number>(
    editingReport?.day_number ?? suggestNextDayNumber(existingReports)
  );
  const [location] = useState(editingReport?.location || branding.projectName || '');
  const [overallStatusOverride, setOverallStatusOverride] = useState<DailyOverallStatus | null>(
    canAssess && editingReport?.overall_status ? editingReport.overall_status : null
  );
  const [executiveSummary, setExecutiveSummary] = useState(editingReport?.executive_summary || '');

  const [autoPlanMode, setAutoPlanMode] = useState<AutoDailyReportMode>('HYBRID_GUDANG_DAN_PLAN');
  const [autoSyncCurveOnSave, setAutoSyncCurveOnSave] = useState<boolean>(canAssess && !editingReport);

  const initialAutoReport = useMemo(
    () =>
      !editingReport && projectSchedule && projectSchedule.items.length > 0
        ? buildAutoDailyReportFromSchedule({
            schedule: projectSchedule,
            boqItems: items,
            stockMutations,
            reportDate: initialDate,
            mode: 'HYBRID_GUDANG_DAN_PLAN',
          })
        : null,
    // Hanya dievaluasi sekali saat mount untuk laporan baru
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [workItems, setWorkItems] = useState<DailyWorkItem[]>(
    editingReport?.work_items?.length
      ? editingReport.work_items
      : initialAutoReport && initialAutoReport.workItems.length > 0
      ? initialAutoReport.workItems
      : [
          {
            id: makeId('work'),
            area_zona: '',
            uraian_pekerjaan: '',
            target_rencana: '',
            realisasi_volume: 0,
            satuan: 'ls',
            progress_persen: 100,
            status: 'SELESAI',
          },
        ]
  );
  const [expandedWorkIds, setExpandedWorkIds] = useState<Record<string, boolean>>({});
  const [boqSearchByWorkId, setBoqSearchByWorkId] = useState<Record<string, string>>({});
  const [showAllBoqByWorkId, setShowAllBoqByWorkId] = useState<Record<string, boolean>>({});

  const getWorkBoqLinks = (w: DailyWorkItem): DailyWorkBoqLink[] => {
    if (Array.isArray(w.boq_links) && w.boq_links.length > 0) return w.boq_links;
    if (w.boq_item_id) {
      const found = items.find((b) => b.id === w.boq_item_id);
      return [
        {
          boq_item_id: w.boq_item_id,
          kode_boq: w.kode_boq || found?.kode_boq || '',
          nama_barang: found?.nama_barang || w.uraian_pekerjaan || 'Item BOQ',
        },
      ];
    }
    return [];
  };

  const setWorkBoqLinks = (idx: number, nextLinks: DailyWorkBoqLink[]) => {
    const deduped = Array.from(new Map(nextLinks.map((l) => [l.boq_item_id, l])).values());
    const first = deduped[0] || null;
    setWorkItems((prev) =>
      prev.map((x, i) =>
        i === idx
          ? {
              ...x,
              boq_links: deduped,
              boq_item_id: first?.boq_item_id || null,
              kode_boq: deduped.map((l) => l.kode_boq).filter(Boolean).join(', '),
            }
          : x
      )
    );
  };

  const [manpowerLogs, setManpowerLogs] = useState<DailyManpowerEntry[]>(
    editingReport?.manpower_logs?.length
      ? editingReport.manpower_logs
      : [
          {
            id: makeId('mp'),
            jabatan_keahlian: 'Tim Pelaksana Lapangan',
            jumlah_orang: 0,
            jam_normal: 8,
            jam_lembur: 0,
          },
        ]
  );
  const [showResourceDetail, setShowResourceDetail] = useState(
    Boolean((editingReport?.manpower_logs?.length || 0) > 1 || editingReport?.equipment_logs?.length)
  );
  const [equipmentLogs, setEquipmentLogs] = useState<DailyEquipmentEntry[]>(
    editingReport?.equipment_logs || []
  );

  const [issuesLogs, setIssuesLogs] = useState<DailyIssueEntry[]>(editingReport?.issues_logs || []);
  const [hseData, setHseData] = useState<DailyHseChecklist>(
    editingReport?.hse_data && Object.keys(editingReport.hse_data).length > 0
      ? { ...createDefaultHseChecklist(), ...editingReport.hse_data }
      : createDefaultHseChecklist()
  );
  const [nextDayPlan, setNextDayPlan] = useState<DailyNextPlanItem[]>(
    editingReport?.next_day_plan || []
  );
  const [clientRequests, setClientRequests] = useState<DailyClientRequest[]>(
    editingReport?.client_requests || []
  );
  const [photoAttachments, setPhotoAttachments] = useState<DailyPhotoAttachment[]>(() => {
    const base = editingReport?.photo_attachments || prefillPhotos || [];
    if (!editingReport?.id) return base;
    const seenIds = new Set(base.map((p) => p.id).filter(Boolean));
    const seenUrls = new Set(base.map((p) => p.url).filter(Boolean));
    const linkedFromReel: DailyPhotoAttachment[] = (projectMediaAssets || [])
      .filter(
        (a) =>
          a.daily_report_id === editingReport.id &&
          a.media_type === 'PHOTO' &&
          (a.reel_channel || 'RESMI') === 'RESMI' &&
          a.share_with_client !== false &&
          !seenIds.has(a.id) &&
          !seenUrls.has(a.media_url)
      )
      .map((a) => ({
        id: a.id,
        url: a.media_url,
        caption: a.caption || a.file_name || 'Foto Album Proyek',
        area: a.area_zona,
        taken_at: a.created_at,
      }));
    return [...base, ...linkedFromReel];
  });
  const [signedPhotoUrls, setSignedPhotoUrls] = useState<Record<string, string>>({});
  const [showAlbumPicker, setShowAlbumPicker] = useState(false);
  const [albumSignedUrls, setAlbumSignedUrls] = useState<Record<string, string>>({});

  const selectableAlbumPhotos = useMemo(
    () =>
      (projectMediaAssets || [])
        .filter((a) => a.media_type === 'PHOTO' && (a.reel_channel || 'RESMI') === 'RESMI')
        .sort((a, b) => (b.media_date || '').localeCompare(a.media_date || '')),
    [projectMediaAssets]
  );

  useEffect(() => {
    if (!showAlbumPicker || selectableAlbumPhotos.length === 0) return;
    let active = true;
    (async () => {
      const updates: Record<string, string> = {};
      await Promise.all(
        selectableAlbumPhotos.slice(0, 30).map(async (a) => {
          if (albumSignedUrls[a.id]) return;
          const resolved = await getReceiptSignedUrl(a.media_url);
          if (resolved) updates[a.id] = resolved;
        })
      );
      if (active && Object.keys(updates).length > 0) {
        setAlbumSignedUrls((prev) => ({ ...prev, ...updates }));
      }
    })();
    return () => {
      active = false;
    };
  }, [showAlbumPicker, selectableAlbumPhotos]);

  useEffect(() => {
    let active = true;
    const refreshUrls = async () => {
      const next: Record<string, string> = {};
      for (const ph of photoAttachments) {
        next[ph.id] = await getReceiptSignedUrl(ph.url);
      }
      if (active) setSignedPhotoUrls(next);
    };
    if (photoAttachments.length > 0) refreshUrls();
    return () => {
      active = false;
    };
  }, [photoAttachments]);

  // Jawaban Ya/Tidak pada Kartu 3
  const [hasIssueToday, setHasIssueToday] = useState(Boolean(editingReport?.issues_logs?.length));
  const [hasPlanTomorrow, setHasPlanTomorrow] = useState(Boolean(editingReport?.next_day_plan?.length));
  const [hasClientReqToday, setHasClientReqToday] = useState(Boolean(editingReport?.client_requests?.length));

  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const clientLabel = (branding.clientName || 'Klien').trim();

  // Tanggal esok hari (H+1) otomatis untuk Rencana Kerja Esok & pengajuan H-1 Permohonan Dukungan Klien
  const tomorrowDateStr = useMemo(() => {
    const d = new Date(`${(reportDate || todayStr).slice(0, 10)}T00:00:00`);
    if (Number.isNaN(d.getTime())) return todayStr;
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, [reportDate, todayStr]);

  const [wbsPickerScope, setWbsPickerScope] = useState<'ACTIVE' | 'ALL'>('ACTIVE');
  const [quickRainOpen, setQuickRainOpen] = useState(false);
  const [quickRainStart, setQuickRainStart] = useState('13:00');
  const [quickRainEnd, setQuickRainEnd] = useState('14:30');
  const [quickRainCond, setQuickRainCond] = useState<DailyWeatherCondition>('HUJAN_DERAS');
  const [quickRainImpact, setQuickRainImpact] = useState<DailyWeatherImpact>('HENTI_KERJA');
  const [quickRainSaving, setQuickRainSaving] = useState(false);

  // Deteksi apakah user menyebut kendala cuaca/hujan di Kartu 3
  const hasWeatherIssueKeyword = useMemo(
    () =>
      hasIssueToday &&
      issuesLogs.some((i) => /(hujan|gerimis|badai|angin|cuaca)/i.test(i.kendala || '')),
    [hasIssueToday, issuesLogs]
  );

  // AUTO-PULL 1: Log Hujan / Cuaca dari pencatatan hujan tersendiri pada tanggal laporan
  // (0% data cuaca sintetis/palsu: bersihkan entri lama wx-default-* / wx-issue-* dan jangan pernah membuat log fiktif!)
  const autoWeatherForDate = useMemo(
    () => extractDailyWeatherLogsForDate(projectWeatherLogs, reportDate),
    [projectWeatherLogs, reportDate]
  );
  const effectiveWeatherLogs = useMemo(() => {
    if (autoWeatherForDate.rainEventCount > 0) return autoWeatherForDate.entries;
    const savedRealWeather = (editingReport?.weather_logs || []).filter(
      (w) => !w.id?.startsWith('wx-default-') && !w.id?.startsWith('wx-issue-')
    );
    if (savedRealWeather.length > 0) {
      return savedRealWeather;
    }
    return [];
  }, [autoWeatherForDate, editingReport]);

  const handleSaveQuickRain = async () => {
    if (!onAddManualWeatherLog || quickRainSaving) return;
    setQuickRainSaving(true);
    const res = await onAddManualWeatherLog({
      log_date: reportDate,
      start_time: quickRainStart,
      end_time: quickRainEnd,
      kondisi: quickRainCond,
      dampak: quickRainImpact,
      catatan: 'Dicatat langsung dari Laporan Harian',
    });
    setQuickRainSaving(false);
    setFeedback({ type: res.success ? 'ok' : 'err', text: res.message });
    if (res.success) setQuickRainOpen(false);
  };

  // AUTO-PULL 2: Log Material dari Gudang pada tanggal laporan
  const dailyMaterialSummary = useMemo(
    () => extractDailyMaterialSummary(stockMutations, reportDate, clientLabel),
    [stockMutations, reportDate, clientLabel]
  );

  // AUTO-PULL 2B: Saran baris pekerjaan fisik dari transaksi Barang Keluar hari ini (anti input ganda)
  const outgoingWorkSuggestions = useMemo(
    () => extractDailyOutgoingWorkSuggestions(stockMutations, items, reportDate),
    [stockMutations, items, reportDate]
  );
  const remainingOutgoingSuggestions = useMemo(() => {
    const existingBoqIds = new Set<string>();
    for (const w of workItems) {
      if (w.boq_item_id) existingBoqIds.add(w.boq_item_id);
      for (const l of w.boq_links || []) existingBoqIds.add(l.boq_item_id);
    }
    return outgoingWorkSuggestions.filter((s) => !existingBoqIds.has(s.boqItemId));
  }, [outgoingWorkSuggestions, workItems]);

  const outgoingBoqIdSet = useMemo(
    () => new Set(outgoingWorkSuggestions.map((s) => s.boqItemId)),
    [outgoingWorkSuggestions]
  );

  const handlePullOutgoingWork = () => {
    if (remainingOutgoingSuggestions.length === 0) return;
    const addedCount = remainingOutgoingSuggestions.length;
    setWorkItems((prev) => {
      const cleaned = prev.filter((w) => w.uraian_pekerjaan.trim() !== '');
      const additions: DailyWorkItem[] = remainingOutgoingSuggestions.map((s) => ({
        id: makeId('work-out'),
        area_zona: s.areaZona,
        uraian_pekerjaan: s.uraianPekerjaan,
        boq_item_id: s.boqItemId,
        kode_boq: s.kodeBoq,
        boq_links: [{ boq_item_id: s.boqItemId, kode_boq: s.kodeBoq, nama_barang: s.namaBarang }],
        realisasi_volume: s.totalQtyKeluar,
        satuan: s.satuan,
        progress_persen: 100,
        status: 'SELESAI',
      }));
      return [...cleaned, ...additions];
    });
    setFeedback({
      type: 'ok',
      text: `Berhasil menarik ${addedCount} pos pekerjaan dari Barang Keluar Gudang (${reportDate}) tanpa memotong stok lagi.`,
    });
  };

  // AUTO-PULL 3: BOQ Jatah Klien belum tiba, Alat Pinjaman aktif & Izin PTW
  const clientShortageItems = useMemo(
    () => extractClientSuppliedShortageItems(items, physicalMaterials, clientLabel),
    [items, physicalMaterials, clientLabel]
  );
  const activeLoanedEquipment = useMemo(
    () => collectActiveLoanedClientEquipment(existingReports),
    [existingReports]
  );
  const relevantPtwPermits = useMemo(
    () => collectRelevantPtwPermits(existingReports, reportDate),
    [existingReports, reportDate]
  );

  const manpowerTotals = useMemo(
    () => computeManpowerTotals({ manpower_logs: manpowerLogs } as DailyProgressReport),
    [manpowerLogs]
  );

  const derivedOverallStatus = useMemo(
    () =>
      deriveOverallStatusFromFacts({
        workItems,
        issuesLogs,
        hseStatus: hseData.status_k3,
        weatherLogs: effectiveWeatherLogs,
      }),
    [workItems, issuesLogs, hseData.status_k3, effectiveWeatherLogs]
  );
  const overallStatus: DailyOverallStatus =
    canAssess && overallStatusOverride ? overallStatusOverride : derivedOverallStatus;

  const autoSummaryPreview = useMemo(
    () =>
      buildAutoExecutiveSummary({
        reportDate,
        projectName: branding.projectName,
        overallStatus,
        workItems,
        totalWorkers: manpowerTotals.totalWorkers,
        issuesCount: hasIssueToday ? issuesLogs.filter((x) => x.kendala.trim()).length : 0,
        issues: hasIssueToday ? issuesLogs : [],
        hseStatus: hseData.status_k3,
        clientRequestsCount: clientRequests.filter((x) => x.uraian_permohonan.trim()).length,
      }),
    [reportDate, branding.projectName, overallStatus, workItems, manpowerTotals.totalWorkers, hasIssueToday, issuesLogs, hseData.status_k3, clientRequests]
  );

  const autoSuggestionForDate = useMemo(
    () =>
      projectSchedule && projectSchedule.items.length > 0
        ? buildAutoDailyReportFromSchedule({
            schedule: projectSchedule,
            boqItems: items,
            stockMutations,
            reportDate,
            mode: autoPlanMode,
          })
        : null,
    [projectSchedule, items, stockMutations, reportDate, autoPlanMode]
  );

  const applyAutoFromScheduleForDate = (targetDate: string, targetMode: AutoDailyReportMode) => {
    if (!projectSchedule || projectSchedule.items.length === 0) return;
    const auto = buildAutoDailyReportFromSchedule({
      schedule: projectSchedule,
      boqItems: items,
      stockMutations,
      reportDate: targetDate,
      mode: targetMode,
    });
    if (auto.workItems.length > 0) {
      setWorkItems(auto.workItems);
      setFeedback({
        type: 'ok',
        text: `Progres diisi otomatis untuk ${targetDate}: ${auto.workItems.length} sub-divisi aktif (Realisasi ${auto.suggestedActualCumPct.toFixed(2)}% vs Rencana ${auto.plannedCumPct.toFixed(2)}%).`,
      });
    }
  };

  const handleDateChange = (nextDate: string) => {
    setReportDate(nextDate);
    if (!editingReport) {
      setReportNo(generateDailyReportNo(existingReports, nextDate, branding.projectCode));
      if (projectSchedule && projectSchedule.items.length > 0) {
        const auto = buildAutoDailyReportFromSchedule({
          schedule: projectSchedule,
          boqItems: items,
          stockMutations,
          reportDate: nextDate,
          mode: autoPlanMode,
        });
        if (auto.workItems.length > 0) {
          setWorkItems(auto.workItems);
        }
      }
    }
  };

  const handleApplyCarryOver = () => {
    if (!latestPrevious) return;
    const { suggestedWorkItems, carryOverWorkPlans, carryOverClientRequests } =
      carryOverOpenItemsFromPreviousReport(latestPrevious);
    let added = 0;
    if (suggestedWorkItems.length > 0) {
      setWorkItems((prev) => [...prev.filter((w) => w.uraian_pekerjaan.trim() !== ''), ...suggestedWorkItems]);
      added += suggestedWorkItems.length;
    }
    if (carryOverWorkPlans.length > 0) {
      setNextDayPlan((prev) => [...prev, ...carryOverWorkPlans]);
      setHasPlanTomorrow(true);
      added += carryOverWorkPlans.length;
    }
    if (carryOverClientRequests.length > 0) {
      setClientRequests((prev) => [...prev, ...carryOverClientRequests]);
      setHasClientReqToday(true);
      added += carryOverClientRequests.length;
    }
    setFeedback({
      type: 'ok',
      text:
        added > 0
          ? `Berhasil menarik ${added} lanjutan dari laporan kemarin (${latestPrevious.report_no}).`
          : 'Tidak ada item tertunda dari laporan kemarin.',
    });
  };

  const autoCarryOverRanRef = useRef(false);
  useEffect(() => {
    if (!autoCarryOver || autoCarryOverRanRef.current || editingReport || !latestPrevious) return;
    autoCarryOverRanRef.current = true;
    handleApplyCarryOver();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCarryOver, editingReport, latestPrevious]);

  const handlePullLoanedEquipment = () => {
    if (activeLoanedEquipment.length === 0) return;
    setShowResourceDetail(true);
    setEquipmentLogs((prev) => {
      const existingNames = new Set(prev.map((x) => x.nama_alat.trim().toLowerCase()));
      const additions: DailyEquipmentEntry[] = [];
      for (const item of activeLoanedEquipment) {
        const label = item.request.uraian_permohonan.trim();
        if (!label || existingNames.has(label.toLowerCase())) continue;
        additions.push({
          id: makeId('eq-loan'),
          nama_alat: label,
          jumlah_unit: 1,
          status: 'BEROPERASI',
          jam_operasi: 8,
          keterangan: `Pinjaman ${clientLabel}`,
        });
      }
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setUploadingPhoto(true);
    setFeedback(null);
    try {
      const uploaded: DailyPhotoAttachment[] = [];
      for (const f of files) {
        const url = await uploadReceiptFile(f, activeProjectId || 'proyek', `lph_${reportDate}`);
        uploaded.push({
          id: makeId('foto'),
          url,
          caption: f.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' '),
          area: location || 'Area Proyek',
          taken_at: new Date().toISOString(),
        });
      }
      setPhotoAttachments((prev) => [...prev, ...uploaded]);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Gagal mengunggah foto.' });
    } finally {
      setUploadingPhoto(false);
      e.target.value = '';
    }
  };

  const scheduleEval = useMemo(
    () =>
      projectSchedule
        ? evaluateScheduleProgress(projectSchedule, existingReports, projectWeatherLogs, reportDate)
        : null,
    [projectSchedule, existingReports, projectWeatherLogs, reportDate]
  );

  const buildCurrentDraft = (): Omit<
    DailyProgressReport,
    'id' | 'project_id' | 'workspace_id' | 'created_at' | 'updated_at'
  > => ({
    report_date: reportDate,
    report_no: reportNo.trim() || generateDailyReportNo(existingReports, reportDate, branding.projectCode),
    day_number: Number(dayNumber) > 0 ? Number(dayNumber) : null,
    location: location.trim(),
    overall_status: overallStatus,
    executive_summary: executiveSummary.trim() || autoSummaryPreview,
    work_items: workItems.filter((w) => w.uraian_pekerjaan.trim() !== ''),
    manpower_logs: manpowerLogs.filter((m) => m.jabatan_keahlian.trim() !== '' && m.jumlah_orang > 0),
    equipment_logs: equipmentLogs.filter((eq) => eq.nama_alat.trim() !== ''),
    issues_logs: hasIssueToday ? issuesLogs.filter((is) => is.kendala.trim() !== '') : [],
    hse_data: hseData,
    weather_logs: effectiveWeatherLogs,
    next_day_plan: hasPlanTomorrow ? nextDayPlan.filter((np) => np.rencana_pekerjaan.trim() !== '') : [],
    photo_attachments: photoAttachments,
    client_requests: hasClientReqToday
      ? clientRequests.filter((cr) => cr.uraian_permohonan.trim() !== '')
      : [],
    // AUD-57: Pertahankan snapshot Kurva S historis saat menyunting laporan lama agar progres lampau tidak tertimpa progres hari ini
    planned_cum_pct:
      editingReport && typeof editingReport.planned_cum_pct === 'number'
        ? editingReport.planned_cum_pct
        : (autoSuggestionForDate?.plannedCumPct ?? scheduleEval?.plannedCumPct ?? null),
    actual_cum_pct:
      editingReport && typeof editingReport.actual_cum_pct === 'number'
        ? editingReport.actual_cum_pct
        : (autoSuggestionForDate?.suggestedActualCumPct ?? scheduleEval?.actualCumPct ?? null),
    wbs_progress:
      editingReport && Array.isArray(editingReport.wbs_progress) && editingReport.wbs_progress.length > 0
        ? editingReport.wbs_progress
        : autoSuggestionForDate && autoSuggestionForDate.updatedScheduleItems.length > 0
        ? autoSuggestionForDate.updatedScheduleItems.map((it) => ({
            wbs_code: it.wbs_code,
            name: it.name,
            weight_pct: Number(it.weight_pct || 0),
            actual_pct: Number(it.actual_pct || 0),
            weighted_pct: Math.round((Number(it.actual_pct || 0) / 100) * Number(it.weight_pct || 0) * 100) / 100,
          }))
        : (scheduleEval?.wbsSnapshot ?? []),
    status_dokumen: editingReport?.status_dokumen || 'DITERBITKAN',
    created_by_name: editingReport?.created_by_name || actorName,
    diperiksa_oleh: editingReport?.diperiksa_oleh,
    disetujui_oleh: editingReport?.disetujui_oleh,
    mengetahui_oleh: editingReport?.mengetahui_oleh,
    client_acknowledged_by: editingReport?.client_acknowledged_by,
    tte_qr_code: editingReport?.tte_qr_code,
  });

  const existingSameDateReport = useMemo(() => {
    if (editingReport) return null;
    const target = (reportDate || '').slice(0, 10);
    if (!target) return null;
    return existingReports.find((r) => !r.is_batal && (r.report_date || '').slice(0, 10) === target) || null;
  }, [editingReport, existingReports, reportDate]);

  const handleSubmit = async () => {
    if (readOnly) return;
    if (existingSameDateReport) {
      setFeedback({
        type: 'err',
        text: `Laporan aktif tanggal ${reportDate} (${existingSameDateReport.report_no}) sudah ada. Ubah tanggal atau perbarui laporan yang sudah ada.`,
      });
      return;
    }
    const draft = buildCurrentDraft();
    if (draft.work_items.length === 0 && !executiveSummary.trim()) {
      setFeedback({ type: 'err', text: 'Isi minimal 1 pekerjaan yang dilakukan hari ini pada Kartu 1.' });
      setStep(1);
      return;
    }
    setSaving(true);
    setFeedback(null);
    const res = await onSave({ ...draft, id: editingReport?.id });
    if (
      res.success &&
      canAssess &&
      autoSyncCurveOnSave &&
      onAutoSyncSchedule &&
      autoSuggestionForDate &&
      autoSuggestionForDate.updatedScheduleItems.length > 0
    ) {
      await onAutoSyncSchedule(autoSuggestionForDate.updatedScheduleItems);
    }
    setSaving(false);
    if (res.success) onClose();
    else setFeedback({ type: 'err', text: res.message });
  };

  const handleDownloadPdf = async () => {
    setExportingPdf(true);
    try {
      await generateDailyProgressPDF(
        { ...buildCurrentDraft(), id: editingReport?.id || 'preview', project_id: activeProjectId },
        dailyMaterialSummary,
        branding,
        { printedBy: actorName, mediaAssets: projectMediaAssets, weatherLogs: projectWeatherLogs }
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const validWorkCount = workItems.filter((w) => w.uraian_pekerjaan.trim()).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-3 sm:p-5">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Header + Progress Bar Kartu */}
        <div className="border-b border-slate-200 bg-slate-50 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  {readOnly
                    ? `Detail Laporan · ${reportNo}`
                    : `Laporan Harian · Kartu ${step} dari ${TOTAL_STEPS}`}
                </h2>
                {!readOnly && (
                  <input
                    type="date"
                    value={reportDate}
                    onChange={(e) => handleDateChange(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {branding.projectName} · Klien: {clientLabel}
              </p>
            </div>

            <div className="flex items-center gap-1.5">
              {!readOnly && !editingReport && latestPrevious && step === 1 && (
                <button
                  type="button"
                  onClick={handleApplyCarryOver}
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300"
                >
                  <Sparkles className="h-3 w-3" /> Lanjutan Kemarin
                </button>
              )}
              {(Boolean(editingReport) || step === TOTAL_STEPS) && (
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  disabled={exportingPdf}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                >
                  <FileDown className="h-3 w-3" />
                  {exportingPdf ? '...' : editingReport ? 'Unduh PDF' : 'Pratinjau PDF'}
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800"
                aria-label="Tutup"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          {!readOnly && (
            <div className="mt-3 grid grid-cols-4 gap-1.5">
              {[1, 2, 3, 4].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStep(s)}
                  className={`h-1.5 rounded-full transition-colors ${
                    s <= step ? 'bg-blue-600' : 'bg-slate-200 dark:bg-slate-700'
                  }`}
                  aria-label={`Kartu ${s}`}
                />
              ))}
            </div>
          )}
        </div>

        {/* Konten Kartu Aktif */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {!readOnly && existingSameDateReport && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                Sudah ada laporan aktif untuk tanggal <strong>{reportDate}</strong> ({existingSameDateReport.report_no}). Ubah tanggal di atas atau tutup modal ini untuk memperbarui laporan yang sudah ada.
              </span>
            </div>
          )}
          {feedback && (
            <div
              className={`rounded-xl border px-3.5 py-2 text-xs font-medium ${
                feedback.type === 'ok'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* ================================================================ */}
          {/* KARTU 1: APA YANG DIKERJAKAN HARI INI? */}
          {/* ================================================================ */}
          {step === 1 && !readOnly && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
                    <ClipboardList className="h-5 w-5 text-blue-500" />
                    Apa saja yang dikerjakan hari ini?
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Otomatis terisi dari Kurva S Rencana, Jasa/Upah BOQ &amp; mutasi gudang — Anda tinggal koreksi jika ada penyesuaian lapangan.
                  </p>
                </div>
                {remainingOutgoingSuggestions.length > 0 ? (
                  <button
                    type="button"
                    onClick={handlePullOutgoingWork}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                  >
                    <Package className="h-3.5 w-3.5" />
                    Tarik dari Barang Keluar ({remainingOutgoingSuggestions.length} Pos)
                  </button>
                ) : outgoingWorkSuggestions.length > 0 ? (
                  <span className="inline-flex items-center gap-1 rounded-xl bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Barang Keluar Hari Ini Sudah Ditarik
                  </span>
                ) : null}
              </div>

              {/* Otomatisasi Progres Harian Berbasis Kurva "S" Rencana */}
              {!readOnly && projectSchedule && projectSchedule.items.length > 0 && autoSuggestionForDate && (
                <div className="rounded-xl border border-emerald-300/80 bg-emerald-50/70 p-3 text-xs dark:border-emerald-800/70 dark:bg-emerald-950/30">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-bold text-emerald-900 dark:text-emerald-200">
                      <Sparkles className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>
                        Otomatis Kurva "S": Realisasi {autoSuggestionForDate.suggestedActualCumPct.toFixed(2)}% vs Rencana {autoSuggestionForDate.plannedCumPct.toFixed(2)}%
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setAutoPlanMode('HYBRID_GUDANG_DAN_PLAN');
                          applyAutoFromScheduleForDate(reportDate, 'HYBRID_GUDANG_DAN_PLAN');
                        }}
                        className={`rounded-lg px-2.5 py-1 text-[10px] font-bold transition-colors cursor-pointer ${
                          autoPlanMode === 'HYBRID_GUDANG_DAN_PLAN'
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'bg-white text-slate-700 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-200'
                        }`}
                      >
                        Gudang + Kurva S Plan
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAutoPlanMode('IKUTI_KURVA_S_PLAN');
                          applyAutoFromScheduleForDate(reportDate, 'IKUTI_KURVA_S_PLAN');
                        }}
                        className={`rounded-lg px-2.5 py-1 text-[10px] font-bold transition-colors cursor-pointer ${
                          autoPlanMode === 'IKUTI_KURVA_S_PLAN'
                            ? 'bg-indigo-600 text-white shadow-xs'
                            : 'bg-white text-slate-700 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-200'
                        }`}
                      >
                        Samakan Target Plan ({autoSuggestionForDate.plannedCumPct.toFixed(1)}%)
                      </button>
                    </div>
                  </div>
                  {canAssess && (
                    <label className="mt-2 flex items-center gap-2 text-[11px] text-emerald-800 dark:text-emerald-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={autoSyncCurveOnSave}
                        onChange={(e) => setAutoSyncCurveOnSave(e.target.checked)}
                        className="rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500"
                      />
                      <span>
                        Otomatis perbarui Garis Hijau Kurva "S" Proyek saat laporan diterbitkan/disimpan
                      </span>
                    </label>
                  )}
                </div>
              )}

              {/* Mass-Toggle Sub-Divisi BOQ / WBS Paralel (bisa centang banyak sub-bagian sekaligus!) */}
              {!readOnly && projectSchedule && projectSchedule.items.length > 0 && (() => {
                const activeList = scheduleEval?.activeWbsThisWeek || [];
                const displayList =
                  wbsPickerScope === 'ACTIVE' && activeList.length > 0
                    ? activeList
                    : projectSchedule.items;
                const isWbsChecked = (wbsName: string, wbsCode: string) =>
                  workItems.some((wi) => {
                    const txt = wi.uraian_pekerjaan.toLowerCase();
                    return txt.includes(wbsName.toLowerCase()) || (wbsCode && txt.startsWith(wbsCode.toLowerCase()));
                  });
                const toggleWbsParallel = (wbsCode: string, wbsName: string) => {
                  const label = `${wbsCode} - ${wbsName}`;
                  if (isWbsChecked(wbsName, wbsCode)) {
                    setWorkItems((prev) => {
                      const next = prev.filter((wi) => {
                        const txt = wi.uraian_pekerjaan.toLowerCase();
                        return !(txt.includes(wbsName.toLowerCase()) || (wbsCode && txt.startsWith(wbsCode.toLowerCase())));
                      });
                      return next.length > 0
                        ? next
                        : [{ id: makeId('w'), area_zona: '', uraian_pekerjaan: '', realisasi_volume: 0, satuan: '', progress_persen: 0, status: 'BERJALAN' }];
                    });
                  } else {
                    const emptyIdx = workItems.findIndex((wi) => !wi.uraian_pekerjaan.trim());
                    if (emptyIdx >= 0) {
                      setWorkItems((prev) =>
                        prev.map((x, i) => (i === emptyIdx ? { ...x, uraian_pekerjaan: label } : x))
                      );
                    } else {
                      setWorkItems((prev) => [
                        ...prev,
                        {
                          id: makeId('w'),
                          area_zona: '',
                          uraian_pekerjaan: label,
                          realisasi_volume: 0,
                          satuan: '',
                          progress_persen: 0,
                          status: 'BERJALAN',
                        },
                      ]);
                    }
                  }
                };
                const handleMassToggleVisible = () => {
                  const toAdd = displayList.filter((wbs) => !isWbsChecked(wbs.name, wbs.wbs_code));
                  if (toAdd.length === 0) return;
                  setWorkItems((prev) => {
                    const cleaned = prev.filter((wi) => wi.uraian_pekerjaan.trim() !== '');
                    return [
                      ...cleaned,
                      ...toAdd.map((wbs) => ({
                        id: makeId('w'),
                        area_zona: '',
                        uraian_pekerjaan: `${wbs.wbs_code} - ${wbs.name}`,
                        realisasi_volume: 0,
                        satuan: '',
                        progress_persen: 0,
                        status: 'BERJALAN' as DailyWorkStatus,
                      })),
                    ];
                  });
                };

                return (
                  <div className="rounded-xl border border-blue-200/80 bg-blue-50/50 p-2.5 dark:border-blue-900/60 dark:bg-blue-950/20">
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] font-semibold text-blue-800 dark:text-blue-200">
                      <span>
                        Pilih Paralel Sub-Divisi BOQ / Kurva "S" (klik untuk centang / lepas):
                      </span>
                      <div className="flex flex-wrap items-center gap-1">
                        {activeList.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setWbsPickerScope('ACTIVE')}
                            className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                              wbsPickerScope === 'ACTIVE'
                                ? 'bg-blue-600 text-white'
                                : 'bg-white text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            Aktif M{scheduleEval?.currentWeek || 1} ({activeList.length})
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setWbsPickerScope('ALL')}
                          className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                            wbsPickerScope === 'ALL' || activeList.length === 0
                              ? 'bg-blue-600 text-white'
                              : 'bg-white text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          Semua Sub-Divisi ({projectSchedule.items.length})
                        </button>
                        <button
                          type="button"
                          onClick={handleMassToggleVisible}
                          className="rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-emerald-700"
                        >
                          Centang Semua
                        </button>
                      </div>
                    </div>
                    <div className="mt-2 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto pr-1">
                      {displayList.map((wbs) => {
                        const checked = isWbsChecked(wbs.name, wbs.wbs_code);
                        return (
                          <button
                            key={wbs.id}
                            type="button"
                            onClick={() => toggleWbsParallel(wbs.wbs_code, wbs.name)}
                            className={`rounded-lg border px-2 py-1 text-[10px] font-semibold transition-colors ${
                              checked
                                ? 'border-emerald-400 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                                : 'border-blue-200 bg-white text-blue-800 hover:bg-blue-100 dark:border-blue-800 dark:bg-slate-900 dark:text-blue-200 dark:hover:bg-blue-950/60'
                            }`}
                          >
                            {checked ? '✓ ' : '+ '}
                            {wbs.wbs_code} {wbs.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              <div className="space-y-2">
                {workItems.map((w, idx) => {
                  const isExpanded = Boolean(expandedWorkIds[w.id]);
                  const linkedBoqs = getWorkBoqLinks(w);
                  const linkedIdSet = new Set(linkedBoqs.map((l) => l.boq_item_id));
                  const multiSync = summarizeMultiBoqWarehouseSync(
                    linkedBoqs.map((l) => l.boq_item_id),
                    reportDate,
                    stockMutations,
                    items
                  );
                  const singleSync =
                    linkedBoqs.length === 1
                      ? checkBoqWarehouseSyncForDate(
                          linkedBoqs[0].boq_item_id,
                          reportDate,
                          stockMutations,
                          items
                        )
                      : null;
                  const boqQuery = (boqSearchByWorkId[w.id] || '').trim().toLowerCase();
                  const filteredBoqItems = (
                    boqQuery
                      ? items.filter(
                          (b) =>
                            b.nama_barang.toLowerCase().includes(boqQuery) ||
                            (b.kode_boq || '').toLowerCase().includes(boqQuery)
                        )
                      : items
                  ).slice().sort((a, b) => {
                    const aScore = (linkedIdSet.has(a.id) ? 2 : 0) + (outgoingBoqIdSet.has(a.id) ? 1 : 0);
                    const bScore = (linkedIdSet.has(b.id) ? 2 : 0) + (outgoingBoqIdSet.has(b.id) ? 1 : 0);
                    return bScore - aScore;
                  });
                  const showAllBoq = Boolean(showAllBoqByWorkId[w.id]);
                  const visibleBoqItems = showAllBoq ? filteredBoqItems : filteredBoqItems.slice(0, 40);
                  const canMassCheckAllFiltered =
                    filteredBoqItems.length > 0 && (boqQuery.length > 0 || filteredBoqItems.length <= 40);

                  return (
                    <div
                      key={w.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 dark:border-slate-700 dark:bg-slate-800/60"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={w.uraian_pekerjaan}
                          onChange={(e) =>
                            setWorkItems((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, uraian_pekerjaan: e.target.value } : x))
                            )
                          }
                          placeholder="Contoh: Penurunan kuda-kuda atap bangunan lama"
                          className="min-w-[180px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        <select
                          value={w.status}
                          onChange={(e) =>
                            setWorkItems((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, status: e.target.value as DailyWorkStatus } : x
                              )
                            )
                          }
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        >
                          {(Object.keys(WORK_STATUS_LABEL) as DailyWorkStatus[]).map((st) => (
                            <option key={st} value={st}>{WORK_STATUS_LABEL[st]}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => setExpandedWorkIds((p) => ({ ...p, [w.id]: !p[w.id] }))}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-2 text-[11px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                        >
                          Rincian {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                        </button>
                        {workItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setWorkItems((prev) => prev.filter((_, i) => i !== idx))}
                            className="rounded-lg p-2 text-rose-600 hover:bg-rose-500/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      {/* Chip Multi-BOQ Terpilih & Lencana Sinkronisasi Gudang */}
                      {linkedBoqs.length > 0 && (
                        <div className="mt-2 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1">
                            {linkedBoqs.map((l) => (
                              <span
                                key={l.boq_item_id}
                                className="inline-flex items-center gap-1 rounded-md border border-blue-500/25 bg-blue-500/10 px-2 py-0.5 text-[10px] font-semibold text-blue-700 dark:text-blue-300"
                              >
                                {l.kode_boq ? `[${l.kode_boq}] ` : ''}
                                {l.nama_barang}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setWorkBoqLinks(
                                      idx,
                                      linkedBoqs.filter((x) => x.boq_item_id !== l.boq_item_id)
                                    )
                                  }
                                  className="ml-0.5 text-blue-500 hover:text-rose-500"
                                  title="Lepas item BOQ"
                                >
                                  <X className="h-2.5 w-2.5" />
                                </button>
                              </span>
                            ))}
                          </div>
                          {multiSync && (
                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              {linkedBoqs.length === 1 && singleSync?.status === 'SINKRON' ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                                  <CheckCircle2 className="h-3 w-3" />
                                  Sinkron Gudang · Keluar {singleSync.qtyKeluarHariIni} {singleSync.satuan} hari ini
                                </span>
                              ) : linkedBoqs.length === 1 && singleSync?.status === 'BELUM_KELUAR_GUDANG' ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 font-semibold text-amber-700 dark:text-amber-300">
                                  <AlertTriangle className="h-3 w-3" />
                                  Belum tercatat keluar di Gudang hari ini (Stok: {singleSync.stokSaatIni} {singleSync.satuan})
                                </span>
                              ) : multiSync.notYetOutCount === 0 && multiSync.syncedCount > 0 ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                                  <CheckCircle2 className="h-3 w-3" />
                                  Sinkron Gudang · {multiSync.syncedCount}/{multiSync.totalLinked} item sudah keluar hari ini
                                </span>
                              ) : multiSync.notYetOutCount > 0 ? (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 font-semibold text-amber-700 dark:text-amber-300"
                                  title={`Belum keluar gudang hari ini: ${multiSync.notYetOutNames.join(', ')}`}
                                >
                                  <AlertTriangle className="h-3 w-3" />
                                  {multiSync.syncedCount} sinkron · {multiSync.notYetOutCount} belum keluar Gudang
                                  {multiSync.notYetOutNames.length > 0
                                    ? ` (${multiSync.notYetOutNames.slice(0, 2).join(', ')}${
                                        multiSync.notYetOutNames.length > 2 ? ', dll.' : ''
                                      })`
                                    : ''}
                                </span>
                              ) : null}
                            </div>
                          )}
                        </div>
                      )}

                      {isExpanded && (
                        <div className="mt-2.5 space-y-2.5 border-t border-slate-200 pt-2.5 dark:border-slate-700">
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                            <input
                              type="text"
                              value={w.area_zona}
                              onChange={(e) =>
                                setWorkItems((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, area_zona: e.target.value } : x))
                                )
                              }
                              placeholder="Area / Zona (opsional)"
                              className={`rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white ${
                                canAssess ? 'sm:col-span-9' : 'sm:col-span-12'
                              }`}
                            />
                            {canAssess && (
                              <div className="flex items-center gap-1 sm:col-span-3">
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  value={w.progress_persen}
                                  onChange={(e) =>
                                    setWorkItems((prev) =>
                                      prev.map((x, i) =>
                                        i === idx
                                          ? {
                                              ...x,
                                              progress_persen: Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                                            }
                                          : x
                                      )
                                    )
                                  }
                                  title="Penilaian Progres (%)"
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                                />
                                <span className="text-xs text-slate-500">%</span>
                              </div>
                            )}
                          </div>

                          {/* Multi-Select Pos BOQ + Mass Toggle (1 kegiatan bisa banyak item: pasir + gravel + semen) */}
                          <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                                Tautkan Item BOQ (Bisa Pilih Banyak · {linkedBoqs.length} dipilih)
                              </span>
                              <div className="flex flex-wrap items-center gap-1">
                                {outgoingWorkSuggestions.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const outLinks: DailyWorkBoqLink[] = outgoingWorkSuggestions.map((s) => ({
                                        boq_item_id: s.boqItemId,
                                        kode_boq: s.kodeBoq,
                                        nama_barang: s.namaBarang,
                                      }));
                                      setWorkBoqLinks(idx, [...linkedBoqs, ...outLinks]);
                                    }}
                                    className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                                  >
                                    Centang Keluar Hari Ini ({outgoingWorkSuggestions.length})
                                  </button>
                                )}
                                {canMassCheckAllFiltered && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const allFiltered: DailyWorkBoqLink[] = filteredBoqItems.map((b) => ({
                                        boq_item_id: b.id,
                                        kode_boq: b.kode_boq,
                                        nama_barang: b.nama_barang,
                                      }));
                                      setWorkBoqLinks(idx, [...linkedBoqs, ...allFiltered]);
                                    }}
                                    className="rounded-md bg-blue-500/15 px-2 py-0.5 text-[10px] font-bold text-blue-700 hover:bg-blue-500/25 dark:text-blue-300"
                                  >
                                    Centang Semua ({filteredBoqItems.length})
                                  </button>
                                )}
                                {linkedBoqs.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setWorkBoqLinks(idx, [])}
                                    className="rounded-md bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-600 hover:bg-rose-500/20"
                                  >
                                    Bersihkan
                                  </button>
                                )}
                              </div>
                            </div>

                            <input
                              type="text"
                              value={boqSearchByWorkId[w.id] || ''}
                              onChange={(e) =>
                                setBoqSearchByWorkId((prev) => ({ ...prev, [w.id]: e.target.value }))
                              }
                              placeholder="Cari cepat item BOQ (mis. pasir, gravel, semen, atap)..."
                              className="w-full rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                            />

                            <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                              {visibleBoqItems.length === 0 ? (
                                <p className="py-2 text-center text-[11px] text-slate-400">
                                  Tidak ada item BOQ yang cocok.
                                </p>
                              ) : (
                                <>
                                  {visibleBoqItems.map((b) => {
                                    const checked = linkedIdSet.has(b.id);
                                    const isOutToday = outgoingBoqIdSet.has(b.id);
                                    return (
                                      <label
                                        key={b.id}
                                        className={`flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-[11px] transition-colors ${
                                          checked
                                            ? 'bg-blue-500/10 text-blue-900 dark:text-blue-200'
                                            : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                                        }`}
                                      >
                                        <span className="flex items-center gap-2 truncate">
                                          <input
                                            type="checkbox"
                                            checked={checked}
                                            onChange={(e) => {
                                              if (e.target.checked) {
                                                setWorkBoqLinks(idx, [
                                                  ...linkedBoqs,
                                                  {
                                                    boq_item_id: b.id,
                                                    kode_boq: b.kode_boq,
                                                    nama_barang: b.nama_barang,
                                                  },
                                                ]);
                                              } else {
                                                setWorkBoqLinks(
                                                  idx,
                                                  linkedBoqs.filter((x) => x.boq_item_id !== b.id)
                                                );
                                              }
                                            }}
                                            className="h-3.5 w-3.5 rounded text-blue-600"
                                          />
                                          <span className="truncate">
                                            <strong className="font-mono text-[10px]">[{b.kode_boq}]</strong> {b.nama_barang}
                                          </span>
                                        </span>
                                        {isOutToday && (
                                          <span className="shrink-0 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-700 dark:text-emerald-300">
                                            Keluar Hari Ini
                                          </span>
                                        )}
                                      </label>
                                    );
                                  })}
                                  {filteredBoqItems.length > visibleBoqItems.length && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setShowAllBoqByWorkId((prev) => ({ ...prev, [w.id]: true }))
                                      }
                                      className="w-full rounded-md py-1 text-center text-[11px] font-semibold text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-slate-800"
                                    >
                                      Tampilkan semua {filteredBoqItems.length} item (atau gunakan kotak cari)
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() =>
                  setWorkItems((prev) => [
                    ...prev,
                    {
                      id: makeId('work'),
                      area_zona: '',
                      uraian_pekerjaan: '',
                      realisasi_volume: 0,
                      satuan: 'ls',
                      progress_persen: 100,
                      status: 'SELESAI',
                    },
                  ])
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-blue-400 px-3.5 py-2 text-xs font-semibold text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/30"
              >
                <Plus className="h-4 w-4" /> Tambah Pekerjaan Lain
              </button>
            </div>
          )}

          {/* ================================================================ */}
          {/* KARTU 2: TENAGA KERJA & FOTO LAPANGAN */}
          {/* ================================================================ */}
          {step === 2 && !readOnly && (
            <div className="space-y-4">
              <div>
                <h3 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
                  <Users className="h-5 w-5 text-teal-500" />
                  Berapa pekerja hadir & ada foto lapangan?
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Isi jumlah personel yang bekerja hari ini dan unggah foto dokumentasi bila ada.
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/60">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <input
                      type="number"
                      min={0}
                      disabled={manpowerLogs.length > 1}
                      value={manpowerTotals.totalWorkers}
                      onChange={(e) => {
                        const count = Math.max(0, Number(e.target.value) || 0);
                        setManpowerLogs([
                          {
                            id: manpowerLogs[0]?.id || makeId('mp'),
                            jabatan_keahlian: manpowerLogs[0]?.jabatan_keahlian || 'Tim Pelaksana Lapangan',
                            jumlah_orang: count,
                            jam_normal: manpowerLogs[0]?.jam_normal ?? 8,
                            jam_lembur: manpowerLogs[0]?.jam_lembur ?? 0,
                          },
                        ]);
                      }}
                      className="w-24 rounded-xl border border-slate-300 bg-white px-3 py-2 text-center text-lg font-bold text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                    />
                    <div>
                      <div className="text-xs font-bold text-slate-800 dark:text-white">Personel Hadir</div>
                      <div className="text-[11px] text-slate-500">{manpowerTotals.totalManHours} jam-orang</div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {activeLoanedEquipment.length > 0 && (
                      <button
                        type="button"
                        onClick={handlePullLoanedEquipment}
                        className="rounded-lg bg-purple-500/15 px-2.5 py-1.5 text-xs font-semibold text-purple-700 hover:bg-purple-500/25 dark:text-purple-300"
                      >
                        + Tarik Alat Pinjaman ({activeLoanedEquipment.length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowResourceDetail((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                    >
                      <Wrench className="h-3.5 w-3.5" />
                      {showResourceDetail ? 'Tutup Rincian' : 'Rinci Peran / Alat'}
                    </button>
                  </div>
                </div>

                {showResourceDetail && (
                  <div className="mt-3 space-y-3 border-t border-slate-200 pt-3 dark:border-slate-700">
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                        Rincian Peran Tenaga Kerja
                      </div>
                      {manpowerLogs.map((m, idx) => (
                        <div key={m.id} className="grid grid-cols-12 gap-1.5">
                          <input
                            type="text"
                            value={m.jabatan_keahlian}
                            onChange={(e) =>
                              setManpowerLogs((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, jabatan_keahlian: e.target.value } : x))
                              )
                            }
                            placeholder="Peran (Mandor, Tukang Las...)"
                            className="col-span-6 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                          />
                          <input
                            type="number"
                            min={0}
                            value={m.jumlah_orang}
                            onChange={(e) =>
                              setManpowerLogs((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, jumlah_orang: Number(e.target.value) || 0 } : x))
                              )
                            }
                            placeholder="Org"
                            className="col-span-2 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                          />
                          <input
                            type="number"
                            min={0}
                            step="0.5"
                            value={m.jam_lembur}
                            onChange={(e) =>
                              setManpowerLogs((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, jam_lembur: Number(e.target.value) || 0 } : x))
                              )
                            }
                            placeholder="Lembur"
                            title="Jam lembur"
                            className="col-span-3 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                          />
                          {manpowerLogs.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setManpowerLogs((prev) => prev.filter((_, i) => i !== idx))}
                              className="col-span-1 flex items-center justify-center rounded-lg text-rose-600 hover:bg-rose-500/10"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          setManpowerLogs((prev) => [
                            ...prev,
                            { id: makeId('mp'), jabatan_keahlian: '', jumlah_orang: 1, jam_normal: 8, jam_lembur: 0 },
                          ])
                        }
                        className="text-xs font-semibold text-teal-600 hover:underline dark:text-teal-400"
                      >
                        + Tambah Peran Tenaga Kerja
                      </button>
                    </div>

                    <div className="space-y-1.5 border-t border-slate-200 pt-2.5 dark:border-slate-700">
                      <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                        Peralatan Kerja
                      </div>
                      {equipmentLogs.map((eq, idx) => (
                      <div key={eq.id} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={eq.nama_alat}
                          onChange={(e) =>
                            setEquipmentLogs((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, nama_alat: e.target.value } : x))
                            )
                          }
                          placeholder="Nama alat (mis. Mobile Crane, Genset)"
                          className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        <select
                          value={eq.status}
                          onChange={(e) =>
                            setEquipmentLogs((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, status: e.target.value as DailyEquipmentStatus } : x
                              )
                            )
                          }
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        >
                          {(Object.keys(EQUIPMENT_STATUS_LABEL) as DailyEquipmentStatus[]).map((st) => (
                            <option key={st} value={st}>{EQUIPMENT_STATUS_LABEL[st]}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => setEquipmentLogs((prev) => prev.filter((_, i) => i !== idx))}
                          className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-500/10"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setEquipmentLogs((prev) => [
                          ...prev,
                          { id: makeId('eq'), nama_alat: '', jumlah_unit: 1, status: 'BEROPERASI', jam_operasi: 8 },
                        ])
                      }
                      className="text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
                    >
                      + Tambah Peralatan Kerja
                    </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/60">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-white">
                    <Camera className="h-4 w-4 text-blue-500" />
                    Foto Dokumentasi Lapangan ({photoAttachments.length})
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(() => {
                      const albumPhotosForDate = projectMediaAssets.filter(
                        (a) =>
                          a.media_type === 'PHOTO' &&
                          (a.reel_channel || 'RESMI') === 'RESMI' &&
                          a.media_date === reportDate &&
                          !photoAttachments.some((ph) => ph.url === a.media_url)
                      );
                      if (albumPhotosForDate.length === 0) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            setPhotoAttachments((prev) => [
                              ...prev,
                              ...albumPhotosForDate.map((a) => ({
                                id: a.id,
                                url: a.media_url,
                                caption: a.caption || a.file_name || 'Foto Album Proyek',
                                area: a.area_zona,
                                taken_at: a.created_at,
                              })),
                            ]);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1.5 text-[11px] font-bold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Tarik {albumPhotosForDate.length} Foto dari Album
                        </button>
                      );
                    })()}
                    {selectableAlbumPhotos.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowAlbumPicker((prev) => !prev)}
                        className="inline-flex items-center gap-1 rounded-lg border border-purple-300 bg-purple-50 px-2.5 py-1.5 text-[11px] font-bold text-purple-700 hover:bg-purple-100 dark:border-purple-700 dark:bg-purple-950/50 dark:text-purple-300"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        <span>
                          {showAlbumPicker
                            ? 'Tutup Album Feed/Reel'
                            : `Pilih dari Album Feed/Reel (${selectableAlbumPhotos.length})`}
                        </span>
                      </button>
                    )}
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700">
                      <Upload className="h-3.5 w-3.5" />
                      {uploadingPhoto ? 'Mengunggah...' : 'Unggah / Ambil Foto'}
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        disabled={uploadingPhoto}
                        onChange={handlePhotoUpload}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>
                {showAlbumPicker && selectableAlbumPhotos.length > 0 && (
                  <div className="mt-3 rounded-xl border border-purple-200 bg-purple-50/50 p-3 dark:border-purple-800/70 dark:bg-purple-950/25">
                    <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-purple-950 dark:text-purple-100">
                        Klik foto dari Album Feed/Reel untuk menautkan atau melepas (tanpa upload ulang):
                      </span>
                      <span className="font-mono text-[10px] text-purple-700 dark:text-purple-300">
                        {photoAttachments.length} terlampir
                      </span>
                    </div>
                    <div className="grid max-h-52 grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-4">
                      {selectableAlbumPhotos.slice(0, 30).map((a) => {
                        const isPicked = photoAttachments.some(
                          (ph) => ph.id === a.id || ph.url === a.media_url
                        );
                        return (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => {
                              if (isPicked) {
                                setPhotoAttachments((prev) =>
                                  prev.filter((ph) => ph.id !== a.id && ph.url !== a.media_url)
                                );
                              } else {
                                setPhotoAttachments((prev) => [
                                  ...prev,
                                  {
                                    id: a.id,
                                    url: a.media_url,
                                    caption: a.caption || a.file_name || 'Foto Album Proyek',
                                    area: a.area_zona,
                                    taken_at: a.created_at,
                                  },
                                ]);
                              }
                            }}
                            className={`group relative overflow-hidden rounded-lg border-2 text-left transition-all ${
                              isPicked
                                ? 'border-emerald-500 ring-2 ring-emerald-400/50'
                                : 'border-slate-200 hover:border-purple-400 dark:border-slate-700'
                            }`}
                          >
                            <img
                              src={albumSignedUrls[a.id] || a.media_url}
                              alt={a.caption || 'Foto Album'}
                              className="h-20 w-full object-cover"
                            />
                            <div className="bg-slate-900/80 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                              <div className="flex items-center justify-between gap-1">
                                <span className="truncate">{a.media_date}</span>
                                {a.daily_report_id && (
                                  <span className="shrink-0 rounded bg-indigo-500/80 px-1 text-[8px] font-bold">
                                    Tertaut
                                  </span>
                                )}
                              </div>
                            </div>
                            {isPicked && (
                              <span className="absolute right-1 top-1 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[9px] font-extrabold text-white shadow">
                                ✓
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                {photoAttachments.length > 0 && (
                  <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {photoAttachments.map((ph, idx) => (
                      <div key={ph.id} className="relative h-20 overflow-hidden rounded-lg border border-slate-300 dark:border-slate-600">
                        <img
                          src={signedPhotoUrls[ph.id] || ph.url}
                          alt={ph.caption}
                          className="h-full w-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() => setPhotoAttachments((prev) => prev.filter((_, i) => i !== idx))}
                          className="absolute right-1 top-1 rounded bg-rose-600/90 p-0.5 text-white"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================================================================ */}
          {/* KARTU 3: 3 PERTANYAAN YA/TIDAK (KENDALA, RENCANA, PERMOHONAN KLIEN) */}
          {/* ================================================================ */}
          {step === 3 && !readOnly && (
            <div className="space-y-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Ada hal khusus hari ini?
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Jawab "Ya" hanya bila perlu. Jika hari ini berjalan normal, langsung klik <strong>Lanjut</strong>.
                </p>
              </div>

              {/* Pertanyaan 3A: Kendala */}
              <div className="rounded-xl border border-slate-200 p-3.5 dark:border-slate-700">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-white">
                    <AlertTriangle className="h-4 w-4 text-amber-500" />
                    Apakah ada kendala di lapangan?
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setHasIssueToday(false)}
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        !hasIssueToday ? 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      Tidak
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setHasIssueToday(true);
                        if (issuesLogs.length === 0) {
                          setIssuesLogs([{ id: makeId('iss'), area_pekerjaan: '', kendala: '', tindakan_korektif: '', status: 'TERBUKA' }]);
                        }
                      }}
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        hasIssueToday ? 'bg-amber-600 text-white' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      Ya, Ada
                    </button>
                  </div>
                </div>
                {hasIssueToday && (
                  <div className="mt-3 space-y-2">
                    {issuesLogs.map((iss, idx) => (
                      <div key={iss.id} className="flex flex-wrap gap-2">
                        <input
                          type="text"
                          value={iss.kendala}
                          onChange={(e) =>
                            setIssuesLogs((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, kendala: e.target.value } : x))
                            )
                          }
                          placeholder="Catat fakta kendala lapangan..."
                          className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        {canAssess && (
                          <input
                            type="text"
                            value={iss.tindakan_korektif}
                            onChange={(e) =>
                              setIssuesLogs((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, tindakan_korektif: e.target.value } : x))
                              )
                            }
                            placeholder="Mitigasi (Pengawas/PM)..."
                            className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                          />
                        )}
                      </div>
                    ))}
                    {/* Smart-Suggestion Domino: jika kendala menyebut Hujan/Cuaca & log hujan tgl ini masih kosong */}
                    {hasWeatherIssueKeyword &&
                      autoWeatherForDate.rainEventCount === 0 &&
                      onAddManualWeatherLog && (
                        <div className="rounded-xl border border-sky-300/70 bg-sky-50/70 p-2.5 text-[11px] dark:border-sky-800 dark:bg-sky-950/40">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 font-bold text-sky-900 dark:text-sky-200">
                              <CloudRain className="h-3.5 w-3.5 text-sky-500" />
                              Terdeteksi kendala cuaca/hujan — catat jam hujan agar sinkron ke Laporan & Kurva "S"?
                            </span>
                            <button
                              type="button"
                              onClick={() => setQuickRainOpen((v) => !v)}
                              className="rounded-lg bg-sky-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-sky-700"
                            >
                              {quickRainOpen ? 'Tutup Form' : '+ Catat Jam Hujan'}
                            </button>
                          </div>
                          {quickRainOpen && (
                            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
                              <input
                                type="time"
                                value={quickRainStart}
                                onChange={(e) => setQuickRainStart(e.target.value)}
                                className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                              />
                              <input
                                type="time"
                                value={quickRainEnd}
                                onChange={(e) => setQuickRainEnd(e.target.value)}
                                className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                              />
                              <select
                                value={quickRainCond}
                                onChange={(e) => setQuickRainCond(e.target.value as DailyWeatherCondition)}
                                className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                              >
                                <option value="HUJAN_RINGAN">Hujan Ringan</option>
                                <option value="HUJAN_DERAS">Hujan Deras</option>
                                <option value="ANGIN_KENCANG">Angin Kencang</option>
                              </select>
                              <select
                                value={quickRainImpact}
                                onChange={(e) => setQuickRainImpact(e.target.value as DailyWeatherImpact)}
                                className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                              >
                                <option value="HENTI_KERJA">Henti Kerja</option>
                                <option value="NORMAL">Tetap Jalan</option>
                              </select>
                              <button
                                type="button"
                                disabled={quickRainSaving}
                                onClick={handleSaveQuickRain}
                                className="col-span-2 rounded-lg bg-emerald-600 px-3 py-1 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 sm:col-span-1"
                              >
                                {quickRainSaving ? '...' : 'Simpan'}
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                  </div>
                )}
              </div>

              {/* Pertanyaan 3B: Rencana Esok */}
              <div className="rounded-xl border border-slate-200 p-3.5 dark:border-slate-700">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 dark:text-white">
                    Ingin mencatat rencana kerja esok hari ({tomorrowDateStr})?
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setHasPlanTomorrow(false)}
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        !hasPlanTomorrow ? 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      Lewati
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setHasPlanTomorrow(true);
                        if (nextDayPlan.length === 0) {
                          setNextDayPlan([{ id: makeId('plan'), area_zona: '', rencana_pekerjaan: '' }]);
                        }
                      }}
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        hasPlanTomorrow ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      Ya, Catat
                    </button>
                  </div>
                </div>
                {hasPlanTomorrow && (
                  <div className="mt-3 space-y-2">
                    {nextDayPlan.map((p, idx) => (
                      <div key={p.id} className="flex gap-2">
                        <input
                          type="text"
                          value={p.rencana_pekerjaan}
                          onChange={(e) =>
                            setNextDayPlan((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, rencana_pekerjaan: e.target.value } : x))
                            )
                          }
                          placeholder="Contoh: Pengecoran pondasi kontainer kiri..."
                          className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        <button
                          type="button"
                          onClick={() => setNextDayPlan((prev) => prev.filter((_, i) => i !== idx))}
                          className="rounded-lg p-1.5 text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => setNextDayPlan((prev) => [...prev, { id: makeId('plan'), area_zona: '', rencana_pekerjaan: '' }])}
                      className="text-xs font-semibold text-indigo-600 dark:text-indigo-400"
                    >
                      + Tambah Rencana
                    </button>
                  </div>
                )}
              </div>

              {/* Pertanyaan 3C: Permohonan Dukungan Klien */}
              <div className="rounded-xl border border-purple-500/30 bg-purple-500/5 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="flex items-center gap-1.5 text-xs font-bold text-purple-900 dark:text-purple-200">
                      <Send className="h-4 w-4 text-purple-500" />
                      Perlu ajukan permohonan dukungan ke {clientLabel}?
                    </span>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Material jatah klien, pinjam alat, izin kerja (PTW/HSE), atau keputusan teknis.
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setHasClientReqToday(false)}
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        !hasClientReqToday ? 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900' : 'bg-white text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      Tidak
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setHasClientReqToday(true);
                        if (clientRequests.length === 0) {
                          setClientRequests([
                            {
                              id: makeId('req'),
                              kategori: 'IZIN_KERJA_PTW',
                              boq_item_id: null,
                              uraian_permohonan: '',
                              kebutuhan_tanggal: tomorrowDateStr,
                              prioritas: 'NORMAL',
                              status: 'DIAJUKAN',
                            },
                          ]);
                        }
                      }}
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        hasClientReqToday ? 'bg-purple-600 text-white' : 'bg-white text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      Ya, Ajukan
                    </button>
                  </div>
                </div>

                {hasClientReqToday && (
                  <div className="mt-3 space-y-2.5">
                    {clientRequests.map((req, idx) => (
                      <div key={req.id} className="space-y-2 rounded-xl border border-purple-500/20 bg-white p-3 dark:bg-slate-900">
                        {req.kategori === 'MATERIAL_JATAH_KLIEN' && clientShortageItems.length > 0 && (
                          <select
                            value={req.boq_item_id || ''}
                            onChange={(e) => {
                              const picked = clientShortageItems.find((s) => s.boqItemId === e.target.value);
                              if (!picked) return;
                              setClientRequests((prev) =>
                                prev.map((x, i) =>
                                  i === idx
                                    ? {
                                        ...x,
                                        boq_item_id: picked.boqItemId,
                                        uraian_permohonan: `Pengiriman ${picked.namaBarang} [${picked.kodeBoq}]`,
                                        spesifikasi_jumlah: `${picked.sisaBelumTiba} ${picked.satuan}`,
                                      }
                                    : x
                                )
                              );
                            }}
                            className="w-full rounded-lg border border-indigo-300 bg-indigo-50/60 px-2.5 py-1.5 text-xs dark:border-indigo-700 dark:bg-slate-800 dark:text-white"
                          >
                            <option value="">Tarik cepat item BOQ Jatah {clientLabel} ({clientShortageItems.length} item)...</option>
                            {clientShortageItems.map((s) => (
                              <option key={s.boqItemId} value={s.boqItemId}>
                                [{s.kodeBoq}] {s.namaBarang} — sisa {s.sisaBelumTiba} {s.satuan}
                              </option>
                            ))}
                          </select>
                        )}
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                          <select
                            value={req.kategori}
                            onChange={(e) =>
                              setClientRequests((prev) =>
                                prev.map((x, i) =>
                                  i === idx ? { ...x, kategori: e.target.value as DailyClientRequestCategory } : x
                                )
                              )
                            }
                            className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-5 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                          >
                            {(Object.keys(CLIENT_REQUEST_CATEGORY_LABEL) as DailyClientRequestCategory[]).map((k) => (
                              <option key={k} value={k}>{CLIENT_REQUEST_CATEGORY_LABEL[k]}</option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={req.uraian_permohonan}
                            onChange={(e) =>
                              setClientRequests((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, uraian_permohonan: e.target.value } : x))
                              )
                            }
                            placeholder="Uraian permohonan..."
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-6 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                          />
                          <button
                            type="button"
                            onClick={() => setClientRequests((prev) => prev.filter((_, i) => i !== idx))}
                            className="flex items-center justify-center rounded-lg bg-rose-500/10 p-1.5 text-rose-600 sm:col-span-1"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        {req.kategori === 'IZIN_KERJA_PTW' && (
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <select
                              value={req.jenis_izin_ptw || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setClientRequests((prev) =>
                                  prev.map((x, i) =>
                                    i === idx
                                      ? { ...x, jenis_izin_ptw: val, uraian_permohonan: x.uraian_permohonan || (val ? `Izin ${val}` : '') }
                                      : x
                                  )
                                );
                              }}
                              className="rounded-lg border border-emerald-300 bg-white px-2 py-1 text-xs dark:border-emerald-700 dark:bg-slate-800 dark:text-white"
                            >
                              <option value="">-- Pilih Jenis Izin PTW / HSE --</option>
                              {PTW_PERMIT_TYPES.map((t) => (
                                <option key={t} value={t}>{t}</option>
                              ))}
                            </select>
                            <input
                              type="date"
                              value={req.berlaku_sampai || ''}
                              onChange={(e) =>
                                setClientRequests((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, berlaku_sampai: e.target.value } : x))
                                )
                              }
                              title="Berlaku sampai tanggal"
                              className="rounded-lg border border-emerald-300 bg-white px-2 py-1 text-xs dark:border-emerald-700 dark:bg-slate-800 dark:text-white"
                            />
                          </div>
                        )}

                        {req.kategori === 'PEMINJAMAN_ALAT' && (
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-semibold text-amber-700 dark:text-amber-300">Rencana Kembali:</span>
                            <input
                              type="date"
                              value={req.tanggal_rencana_kembali || ''}
                              onChange={(e) =>
                                setClientRequests((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, tanggal_rencana_kembali: e.target.value } : x))
                                )
                              }
                              className="rounded-lg border border-amber-300 bg-white px-2 py-1 text-xs dark:border-amber-700 dark:bg-slate-800 dark:text-white"
                            />
                          </div>
                        )}
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setClientRequests((prev) => [
                          ...prev,
                          {
                            id: makeId('req'),
                            kategori: 'MATERIAL_JATAH_KLIEN',
                            boq_item_id: null,
                            uraian_permohonan: '',
                            kebutuhan_tanggal: tomorrowDateStr,
                            prioritas: 'NORMAL',
                            status: 'DIAJUKAN',
                          },
                        ])
                      }
                      className="text-xs font-semibold text-purple-700 dark:text-purple-300"
                    >
                      + Tambah Permohonan Lain
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================================================================ */}
          {/* KARTU 4: TINJAU OTOMATIS & TERBITKAN (JUGA TAMPILAN MODE BACA) */}
          {/* ================================================================ */}
          {(step === 4 || readOnly) && (
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-1.5 text-base font-bold text-slate-900 dark:text-white">
                    <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                    {readOnly ? 'Ringkasan Lengkap Laporan Harian' : 'Semua Siap Diterbitkan!'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Data hujan, material gudang, dan ringkasan sudah ditarik otomatis oleh sistem.
                  </p>
                </div>
                <span className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${OVERALL_STATUS_META[overallStatus].badgeClass}`}>
                  {OVERALL_STATUS_META[overallStatus].shortLabel}
                </span>
              </div>

              {/* Ringkasan Eksekutif Otomatis */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    Ringkasan Otomatis
                  </span>
                  {!readOnly &&
                    executiveSummary.trim() !== '' &&
                    executiveSummary.trim() !== autoSummaryPreview.trim() && (
                      <button
                        type="button"
                        onClick={() => setExecutiveSummary(autoSummaryPreview)}
                        className="inline-flex items-center gap-1 rounded-md bg-blue-600/15 px-2 py-0.5 text-[10px] font-bold text-blue-700 transition-colors hover:bg-blue-600/25 dark:text-blue-300"
                        title="Perbarui teks ringkasan mengikuti data pekerjaan, kendala, dan tenaga kerja terkini"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Segarkan Otomatis
                      </button>
                    )}
                </div>
                {canAssess && !readOnly ? (
                  <textarea
                    rows={2}
                    value={executiveSummary || autoSummaryPreview}
                    onChange={(e) => setExecutiveSummary(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white p-2 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                  />
                ) : (
                  <p>{executiveSummary.trim() || autoSummaryPreview}</p>
                )}
              </div>

              {/* Ringkasan Snapshot Kurva "S" pada Laporan */}
              {(scheduleEval ||
                typeof editingReport?.planned_cum_pct === 'number' ||
                typeof editingReport?.actual_cum_pct === 'number') && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 text-xs dark:border-emerald-900/60 dark:bg-emerald-950/20">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-emerald-800 dark:text-emerald-300">
                      Snapshot Kurva "S" (Tercetak di PDF Resmi)
                    </span>
                    <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] font-bold">
                      <span className="text-blue-700 dark:text-blue-300">
                        Rencana: {(scheduleEval?.plannedCumPct ?? editingReport?.planned_cum_pct ?? 0).toFixed(2)}%
                      </span>
                      <span className="text-emerald-700 dark:text-emerald-300">
                        Realisasi: {(scheduleEval?.actualCumPct ?? editingReport?.actual_cum_pct ?? 0).toFixed(2)}%
                      </span>
                      {(() => {
                        const pl = scheduleEval?.plannedCumPct ?? editingReport?.planned_cum_pct ?? 0;
                        const ac = scheduleEval?.actualCumPct ?? editingReport?.actual_cum_pct ?? 0;
                        const dev = Math.round((ac - pl) * 100) / 100;
                        return (
                          <span className={dev >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-300'}>
                            Deviasi: {dev >= 0 ? '+' : ''}
                            {dev.toFixed(2)}%
                          </span>
                        );
                      })()}
                    </div>
                  </div>
                  {/* Smart-Suggestion Sinkronisasi Kurva "S" saat ada pekerjaan dilaporkan namun Realisasi masih 0% */}
                  {!readOnly && validWorkCount > 0 && (scheduleEval?.actualCumPct ?? 0) === 0 && (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/70 bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                      <span>
                        Ada <strong>{validWorkCount} pekerjaan</strong> dilaporkan hari ini, namun Realisasi Kurva "S" masih 0,00%.
                      </span>
                      {onOpenScheduleTab && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenScheduleTab();
                          }}
                          className="font-bold underline hover:text-amber-950 dark:hover:text-white"
                        >
                          Perbarui Kurva "S" →
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Kartu Auto-Pull: Hujan & Material Gudang */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="rounded-xl border border-sky-500/25 bg-sky-500/5 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs font-bold text-sky-800 dark:text-sky-300">
                    <span className="inline-flex items-center gap-1.5">
                      <CloudRain className="h-4 w-4" />
                      Catatan Cuaca ({reportDate}) — Otomatis
                    </span>
                    {!readOnly && onAddManualWeatherLog && (
                      <button
                        type="button"
                        onClick={() => setQuickRainOpen((v) => !v)}
                        className="rounded-md bg-sky-600/15 px-2 py-0.5 text-[10px] font-bold text-sky-700 hover:bg-sky-600/25 dark:text-sky-300"
                      >
                        {quickRainOpen ? 'Tutup' : '+ Catat Hujan'}
                      </button>
                    )}
                  </div>
                  <div className="mt-1.5 space-y-1 text-[11px] text-slate-700 dark:text-slate-300">
                    {effectiveWeatherLogs.length === 0 ? (
                      hasWeatherIssueKeyword ? (
                        <p className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-1.5 text-amber-800 dark:text-amber-200">
                          Kendala hujan tercatat di Kartu 3, namun jam hujan belum dicatat. Klik <strong>+ Catat Hujan</strong> agar terhitung di Kurva &quot;S&quot; &amp; PDF.
                        </p>
                      ) : (
                        <p className="text-slate-500 dark:text-slate-400">
                          Belum ada catatan hujan/cuaca pada tanggal ini.
                        </p>
                      )
                    ) : (
                      effectiveWeatherLogs.map((wx) => (
                        <div key={wx.id} className="flex justify-between gap-2">
                          <span>{wx.rentang_jam} · {WEATHER_CONDITION_LABEL[wx.kondisi]}</span>
                          <span className="font-semibold">
                            {wx.dampak === 'HENTI_KERJA'
                              ? `Henti ${wx.durasi_henti_menit || 0} mnt`
                              : 'Tetap Jalan'}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                  {quickRainOpen && !readOnly && onAddManualWeatherLog && (
                    <div className="mt-2 space-y-1.5 border-t border-sky-500/20 pt-2">
                      <div className="grid grid-cols-2 gap-1.5">
                        <input
                          type="time"
                          value={quickRainStart}
                          onChange={(e) => setQuickRainStart(e.target.value)}
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />
                        <input
                          type="time"
                          value={quickRainEnd}
                          onChange={(e) => setQuickRainEnd(e.target.value)}
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <select
                          value={quickRainCond}
                          onChange={(e) => setQuickRainCond(e.target.value as DailyWeatherCondition)}
                          className="flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        >
                          <option value="HUJAN_RINGAN">Hujan Ringan</option>
                          <option value="HUJAN_DERAS">Hujan Deras</option>
                          <option value="ANGIN_KENCANG">Angin Kencang</option>
                        </select>
                        <select
                          value={quickRainImpact}
                          onChange={(e) => setQuickRainImpact(e.target.value as DailyWeatherImpact)}
                          className="flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        >
                          <option value="HENTI_KERJA">Henti Kerja</option>
                          <option value="NORMAL">Tetap Jalan</option>
                        </select>
                        <button
                          type="button"
                          disabled={quickRainSaving}
                          onClick={handleSaveQuickRain}
                          className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {quickRainSaving ? '...' : 'Simpan'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                    <Package className="h-4 w-4" />
                    Material Gudang ({dailyMaterialSummary.items.length} jenis) — Otomatis
                  </div>
                  <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                    {dailyMaterialSummary.items.length === 0
                      ? 'Tidak ada mutasi barang pada tanggal ini.'
                      : dailyMaterialSummary.items
                          .slice(0, 3)
                          .map((m) => {
                            const parts: string[] = [];
                            if (m.qty_masuk > 0) parts.push(`Masuk ${m.qty_masuk} ${m.satuan}`);
                            if (m.qty_keluar > 0) parts.push(`Terpakai ${m.qty_keluar} ${m.satuan}`);
                            return `${m.nama_barang} (${parts.join(' · ')})`;
                          })
                          .join(', ')}
                  </p>
                </div>
              </div>

              {/* Ringkasan Angka Cepat */}
              <div className="flex flex-wrap gap-2 text-[11px]">
                <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold dark:bg-slate-800">
                  {validWorkCount} Pekerjaan
                </span>
                <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold dark:bg-slate-800">
                  {manpowerTotals.totalWorkers} Pekerja ({manpowerTotals.totalManHours} jam)
                </span>
                <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold dark:bg-slate-800">
                  {photoAttachments.length} Foto
                </span>
                <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold dark:bg-slate-800">
                  <ShieldCheck className="mr-1 inline h-3.5 w-3.5 text-emerald-500" />
                  K3: {HSE_STATUS_LABEL[hseData.status_k3]}
                </span>
                {relevantPtwPermits.length > 0 && (
                  <span className="rounded-lg bg-emerald-500/15 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-300">
                    {relevantPtwPermits.length} Izin PTW
                  </span>
                )}
              </div>

              {/* Penilaian Pengawas (Khusus non-Clerk) */}
              {canAssess && !readOnly && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/5 p-3 text-xs">
                  <span className="font-bold text-amber-800 dark:text-amber-300">Penilaian Pengawas:</span>
                  {(['LANCAR', 'ADA_HAMBATAN', 'KRITIS'] as DailyOverallStatus[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setOverallStatusOverride(st)}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        overallStatus === st ? 'bg-amber-600 text-white' : 'bg-white text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {OVERALL_STATUS_META[st].shortLabel}
                    </button>
                  ))}
                  <select
                    value={hseData.status_k3}
                    onChange={(e) => setHseData((p) => ({ ...p, status_k3: e.target.value as DailyHseStatus }))}
                    className="ml-auto rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                  >
                    {(Object.keys(HSE_STATUS_LABEL) as DailyHseStatus[]).map((k) => (
                      <option key={k} value={k}>K3: {HSE_STATUS_LABEL[k]}</option>
                    ))}
                  </select>
                </div>
              )}

              {/* Daftar Pekerjaan & Permohonan pada Mode Baca */}
              {readOnly && validWorkCount > 0 && (
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                  <div className="mb-1.5 text-xs font-bold text-slate-800 dark:text-white">Daftar Pekerjaan</div>
                  <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                    {workItems.filter((w) => w.uraian_pekerjaan.trim()).map((w) => {
                      const links = getWorkBoqLinks(w);
                      return (
                        <li key={w.id} className="space-y-0.5">
                          <div className="flex justify-between gap-2">
                            <span>• {w.uraian_pekerjaan}</span>
                            <span className="shrink-0 font-semibold">{WORK_STATUS_LABEL[w.status]}</span>
                          </div>
                          {links.length > 0 && (
                            <div className="pl-3 text-[10px] text-blue-600 dark:text-blue-400">
                              BOQ: {links.map((l) => (l.kode_boq ? `[${l.kode_boq}] ${l.nama_barang}` : l.nama_barang)).join(', ')}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {readOnly && clientRequests.length > 0 && (
                <div className="rounded-xl border border-purple-500/25 bg-purple-500/5 p-3">
                  <div className="mb-1.5 text-xs font-bold text-purple-900 dark:text-purple-200">
                    Permohonan Dukungan Klien
                  </div>
                  <div className="space-y-1.5 text-xs">
                    {clientRequests.map((req) => (
                      <div key={req.id} className="rounded-lg bg-white p-2 dark:bg-slate-900">
                        <div className="flex justify-between gap-2">
                          <span className="font-semibold">{req.uraian_permohonan}</span>
                          <span className="text-[11px] font-bold text-purple-700 dark:text-purple-300">
                            {getClientRequestStatusLabel(req)}
                          </span>
                        </div>
                        {req.tanggapan_klien && (
                          <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                            Komentar: “{req.tanggapan_klien}”
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Navigasi Kartu */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-900">
          {!readOnly && step > 1 ? (
            <button
              type="button"
              onClick={() => setStep((s) => Math.max(1, s - 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Sebelumnya
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Tutup
            </button>
          )}

          {!readOnly && step < TOTAL_STEPS && (
            <button
              type="button"
              onClick={() => setStep((s) => Math.min(TOTAL_STEPS, s + 1))}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-blue-700"
            >
              Lanjut <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}

          {!readOnly && step === TOTAL_STEPS && (
            <button
              type="button"
              disabled={saving}
              onClick={handleSubmit}
              className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60"
            >
              {saving ? 'Menyimpan...' : editingReport ? 'Simpan Perubahan' : 'Terbitkan Laporan'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
