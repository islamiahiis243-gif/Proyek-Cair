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
  ArrowLeft,
  ArrowRight,
  RefreshCw,
  Search,
  Lock,
  Scale,
  Film,
  Minus,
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
  ImpersonateRole,
  ItemBarang,
  MutasiBarang,
  PhysicalMaterialItem,
  ProjectMediaAsset,
  ProjectSchedule,
  ProjectScheduleItem,
  ProjectWeatherLog,
  TenantBranding,
  WarehouseNavigationTarget,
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
  collectOpenClientRequests,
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
  getDirectDailyReportBadge,
  getLocalDateIso,
  suggestNextDayNumber,
  summarizeMultiBoqWarehouseSync,
} from '../lib/dailyProgressEngine';
import { getReceiptSignedUrl } from '../lib/receiptStorage';
import { uploadProjectMediaFile } from '../lib/projectMediaEngine';
import { generateDailyProgressPDF } from '../lib/dailyProgressPdf';
import { formatRoleLabel } from '../lib/formatters';
import {
  buildAutoDailyReportFromSchedule,
  buildWbsScheduleStepTicks,
  canRoleEditScheduleItem,
  evaluateContractorClientMitigation,
  evaluateReportCorrectionAccess,
  evaluateScheduleProgress,
  matchBoqItemsToWbs,
  searchWbsAndBoqForWorkAutocomplete,
  stepWbsPctByHalfSchedule,
} from '../lib/scheduleEngine';

export interface DailyProgressModalProps {
  existingReports: DailyProgressReport[];
  projectWeatherLogs: ProjectWeatherLog[];
  projectSchedule?: ProjectSchedule | null;
  projectMediaAssets?: ProjectMediaAsset[];
  editingReport: DailyProgressReport | null;
  prefillDate?: string;
  prefillPhotos?: DailyPhotoAttachment[];
  readOnly: boolean;
  autoCarryOver?: boolean;
  initialClientReviewMode?: boolean;
  canAssess: boolean;
  activeRole?: ImpersonateRole;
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
  onPublishPhotoToReel?: (params: {
    media_date: string;
    storage_path?: string | null;
    media_url: string;
    file_name: string;
    mime_type: string;
    file_size_bytes: number;
    caption: string;
    area_zona?: string;
    daily_report_id?: string | null;
  }) => Promise<{ success: boolean; message: string; asset?: ProjectMediaAsset }>;
  onSubmitClientReview?: (params: {
    reportId: string;
    status: 'SEPAKAT' | 'BEDA_PANDANG';
    note?: string;
    wbsEstimates?: Record<string, { pct: number; note?: string }>;
  }) => Promise<{ success: boolean; message: string }>;
  onOpenScheduleTab?: () => void;
  onOpenWarehouse?: (target?: WarehouseNavigationTarget) => void;
  onAutoSyncSchedule?: (
    updatedItems: ProjectScheduleItem[],
    correctionNote?: string
  ) => Promise<{ success: boolean; message?: string }>;
  onSave: (
    payload: Omit<DailyProgressReport, 'id' | 'project_id' | 'workspace_id' | 'created_at' | 'updated_at'> & {
      id?: string;
    }
  ) => Promise<{ success: boolean; message: string; report?: DailyProgressReport }>;
}

const makeId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

const TOTAL_STEPS = 6;

const STEP_META: Array<{ step: number; shortTitle: string; question: string }> = [
  { step: 1, shortTitle: '1. Pekerjaan', question: 'Pekerjaan apa yang berjalan hari ini?' },
  { step: 2, shortTitle: '2. Pekerja', question: 'Berapa pekerja yang hadir hari ini?' },
  { step: 3, shortTitle: '3. K3 & Insiden', question: 'Apakah ada insiden atau hal K3 yang perlu diperhatikan?' },
  { step: 4, shortTitle: '4. Foto & Reels', question: 'Dokumentasi Foto & Reels Hari Ini' },
  { step: 5, shortTitle: '5. Kondisi Lapangan', question: 'Apakah kegiatan hari ini berjalan lancar?' },
  { step: 6, shortTitle: '6. Terbitkan', question: 'Ringkasan Otomatis & Konfirmasi Akhir' },
];

export const DailyProgressModal: React.FC<DailyProgressModalProps> = ({
  existingReports,
  projectWeatherLogs,
  projectSchedule,
  projectMediaAssets = [],
  editingReport: editingReportProp,
  prefillDate,
  prefillPhotos,
  readOnly: readOnlyProp,
  autoCarryOver = false,
  initialClientReviewMode = false,
  canAssess,
  activeRole = 'Clerk',
  items,
  physicalMaterials,
  stockMutations,
  branding,
  activeProjectId,
  actorName,
  onClose,
  onAddManualWeatherLog,
  onPublishPhotoToReel,
  onSubmitClientReview,
  onOpenWarehouse,
  onAutoSyncSchedule,
  onSave,
}) => {
  const todayStr = getLocalDateIso();
  const clientLabel = (branding.clientName || 'Klien').trim();
  const isClientRole = activeRole === 'Viewer/Pengamat';

  const initialTargetDate = (editingReportProp?.report_date || prefillDate || todayStr).slice(0, 10);

  // Deteksi cerdas: bila membuka "Buat Laporan" pada tanggal yang sudah punya laporan aktif,
  // otomatis arahkan ke laporan aktif tanggal tsb (tanpa form kosong berbanner kuning!)
  const autoMatchedExistingForInitialDate = useMemo(() => {
    if (editingReportProp) return editingReportProp;
    return (
      existingReports.find(
        (r) => !r.is_batal && (r.report_date || '').slice(0, 10) === initialTargetDate
      ) || null
    );
  }, [editingReportProp, existingReports, initialTargetDate]);

  const [activeEditingReport, setActiveEditingReport] = useState<DailyProgressReport | null>(
    autoMatchedExistingForInitialDate
  );

  const correctionAccess = useMemo(
    () => evaluateReportCorrectionAccess(activeRole, activeEditingReport),
    [activeRole, activeEditingReport]
  );

  const readOnly =
    readOnlyProp ||
    isClientRole ||
    Boolean(activeEditingReport?.is_batal) ||
    Boolean(activeEditingReport && !correctionAccess.canEdit);

  const [clientReviewOpen, setClientReviewOpen] = useState<boolean>(
    Boolean(isClientRole && initialClientReviewMode && activeEditingReport && !activeEditingReport.is_batal)
  );

  const latestPrevious = useMemo(
    () =>
      existingReports
        .filter((r) => !r.is_batal && (!activeEditingReport || r.id !== activeEditingReport.id))
        .sort((a, b) => (b.report_date || '').localeCompare(a.report_date || ''))[0] || null,
    [existingReports, activeEditingReport]
  );

  const previousWorkersSuggestion = useMemo(() => {
    if (!latestPrevious) return 0;
    return computeManpowerTotals(latestPrevious).totalWorkers;
  }, [latestPrevious]);

  // Tarik otomatis permohonan klien terbuka agar terlihat 2-arah di Kartu 5 tanpa menduplikasi ke laporan baru
  const openProjectClientRequests = useMemo(
    () => collectOpenClientRequests(existingReports),
    [existingReports]
  );

  // Helper terpusat untuk hidrasi penuh Kartu 1–6 (baik saat buka modal pertama kali maupun saat ganti tanggal)
  const buildHydratedStateForDate = (
    targetDate: string,
    targetReport: DailyProgressReport | null,
    includePrefillPhotos: boolean
  ) => {
    const prevLatest =
      existingReports
        .filter((r) => !r.is_batal && (!targetReport || r.id !== targetReport.id))
        .sort((a, b) => (b.report_date || '').localeCompare(a.report_date || ''))[0] || null;
    const prevWorkers = prevLatest ? computeManpowerTotals(prevLatest).totalWorkers : 0;

    const rejectedIds = targetReport?.review_meta?.rejected_reel_ids || [];
    const rejectedSet = new Set(rejectedIds);

    const reelPhotos = projectMediaAssets
      .filter(
        (a) =>
          a.media_type === 'PHOTO' &&
          (a.reel_channel || 'RESMI') === 'RESMI' &&
          (a.media_date || '').slice(0, 10) === targetDate &&
          !rejectedSet.has(a.id)
      )
      .map((a) => ({
        id: a.id,
        url: a.media_url,
        caption: a.caption || a.file_name || `Dokumentasi ${targetDate}`,
        area: a.area_zona || branding.projectName || 'Area Proyek',
        taken_at: a.created_at,
      }));

    const fromPost = includePrefillPhotos ? prefillPhotos || [] : [];

    if (targetReport) {
      const existingPhotos = targetReport.photo_attachments || [];
      const mergedPhotos = [...existingPhotos];
      for (const p of fromPost) {
        if (!mergedPhotos.some((m) => m.id === p.id || m.url === p.url)) mergedPhotos.push(p);
      }
      if (existingPhotos.length === 0 && rejectedIds.length === 0) {
        for (const r of reelPhotos) {
          if (!mergedPhotos.some((m) => m.id === r.id || m.url === r.url)) mergedPhotos.push(r);
        }
      }

      const h = { ...createDefaultHseChecklist(), ...(targetReport.hse_data || {}) };
      const k3Flag =
        (h.status_k3 && h.status_k3 !== 'NIHIL_KECELAKAAN') ||
        Boolean(h.catatan_k3_mutu?.trim()) ||
        h.apd_wajib_lengkap === false ||
        h.toolbox_meeting_done === false ||
        h.housekeeping_baik === false;

      const mpLogs =
        Array.isArray(targetReport.manpower_logs) && targetReport.manpower_logs.length > 0
          ? targetReport.manpower_logs
          : [
              {
                id: makeId('mp'),
                jabatan_keahlian: 'Tim Pelaksana Lapangan',
                jumlah_orang: 0,
                jam_normal: 8,
                jam_lembur: 0,
              },
            ];

      const eqLogs = targetReport.equipment_logs || [];
      const issLogs = targetReport.issues_logs || [];
      const ndPlan = targetReport.next_day_plan || [];
      const cReqs = targetReport.client_requests || [];
      const specialFlag = issLogs.length > 0 || ndPlan.length > 0 || cReqs.length > 0;

      const wbsDraft: Record<string, { pct: number; note: string }> = {};
      if (projectSchedule?.items) {
        for (const it of projectSchedule.items) {
          const savedEst = targetReport.review_meta?.client_wbs_estimates?.[it.wbs_code];
          const pct =
            savedEst && typeof savedEst.pct === 'number'
              ? savedEst.pct
              : typeof it.client_estimate_pct === 'number'
              ? it.client_estimate_pct
              : Number(it.actual_pct || 0);
          wbsDraft[it.wbs_code] = {
            pct,
            note: savedEst?.note || it.client_estimate_note || '',
          };
        }
      }

      return {
        reportNo: targetReport.report_no,
        dayNumber: targetReport.day_number ?? suggestNextDayNumber(existingReports, targetReport.report_date, projectSchedule?.start_date),
        location: targetReport.location || branding.projectName || 'Area Proyek',
        executiveSummary: targetReport.executive_summary || '',
        correctionNote: targetReport.review_meta?.correction_note || '',
        workItems: targetReport.work_items || [],
        manpowerLogs: mpLogs,
        equipmentLogs: eqLogs,
        showResourceDetail: mpLogs.length > 1 || eqLogs.length > 0,
        hseData: h,
        hasK3Attention: k3Flag,
        rejectedReelAssetIds: rejectedIds,
        photoAttachments: mergedPhotos,
        issuesLogs: issLogs,
        nextDayPlan: ndPlan,
        clientRequests: cReqs,
        hasSpecialConditionToday: specialFlag,
        clientReviewNote: targetReport.review_meta?.client_review_note || '',
        clientWbsDraft: wbsDraft,
      };
    }

    // Laporan Baru pada tanggal targetDate: gabungkan saran Kurva S + Barang Keluar Gudang hari tsb
    const autoSched =
      projectSchedule && projectSchedule.items.length > 0
        ? buildAutoDailyReportFromSchedule({
            schedule: projectSchedule,
            boqItems: items,
            stockMutations,
            reportDate: targetDate,
            mode: 'HYBRID_GUDANG_DAN_PLAN',
          })
        : null;

    const baseWorks: DailyWorkItem[] = autoSched ? [...autoSched.workItems] : [];
    const coveredBoqIds = new Set<string>();
    for (const w of baseWorks) {
      if (w.boq_item_id) coveredBoqIds.add(w.boq_item_id);
      for (const l of w.boq_links || []) {
        if (l.boq_item_id) coveredBoqIds.add(l.boq_item_id);
      }
    }

    const outSuggestions = extractDailyOutgoingWorkSuggestions(stockMutations, items, targetDate);
    for (const s of outSuggestions) {
      if (coveredBoqIds.has(s.boqItemId)) continue;
      baseWorks.push({
        id: makeId('work-out'),
        area_zona: s.areaZona || 'Area Proyek',
        uraian_pekerjaan: s.uraianPekerjaan,
        target_rencana: `${s.totalQtyKeluar} ${s.satuan} keluar gudang`,
        realisasi_volume: s.totalQtyKeluar,
        satuan: s.satuan,
        progress_persen: 50,
        status: 'BERJALAN',
        boq_item_id: s.boqItemId,
        kode_boq: s.kodeBoq,
        boq_links: [{ boq_item_id: s.boqItemId, kode_boq: s.kodeBoq, nama_barang: s.namaBarang }],
      });
    }

    const mergedNewPhotos = [...fromPost];
    for (const r of reelPhotos) {
      if (!mergedNewPhotos.some((m) => m.id === r.id || m.url === r.url)) mergedNewPhotos.push(r);
    }

    const wbsDraftNew: Record<string, { pct: number; note: string }> = {};
    if (projectSchedule?.items) {
      for (const it of projectSchedule.items) {
        wbsDraftNew[it.wbs_code] = {
          pct:
            typeof it.client_estimate_pct === 'number'
              ? it.client_estimate_pct
              : Number(it.actual_pct || 0),
          note: it.client_estimate_note || '',
        };
      }
    }

    return {
      reportNo: generateDailyReportNo(existingReports, targetDate, branding.projectCode),
      dayNumber: suggestNextDayNumber(existingReports, targetDate, projectSchedule?.start_date),
      location: branding.projectName || 'Area Proyek',
      executiveSummary: '',
      correctionNote: '',
      workItems: baseWorks,
      manpowerLogs: [
        {
          id: makeId('mp'),
          jabatan_keahlian: 'Tim Pelaksana Lapangan',
          jumlah_orang: prevWorkers > 0 ? prevWorkers : 0,
          jam_normal: 8,
          jam_lembur: 0,
        },
      ],
      equipmentLogs: [] as DailyEquipmentEntry[],
      showResourceDetail: false,
      hseData: createDefaultHseChecklist(),
      hasK3Attention: false,
      rejectedReelAssetIds: [] as string[],
      photoAttachments: mergedNewPhotos,
      issuesLogs: [] as DailyIssueEntry[],
      nextDayPlan: [] as DailyNextPlanItem[],
      clientRequests: [] as DailyClientRequest[],
      hasSpecialConditionToday: false,
      clientReviewNote: '',
      clientWbsDraft: wbsDraftNew,
    };
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const initialHydrated = useMemo(() => buildHydratedStateForDate(initialTargetDate, autoMatchedExistingForInitialDate, true), []);

  const [step, setStep] = useState<number>(readOnly ? 6 : 1);
  const [reportDate, setReportDate] = useState<string>(initialTargetDate);
  const [reportNo, setReportNo] = useState<string>(initialHydrated.reportNo);
  const [dayNumber, setDayNumber] = useState<number>(initialHydrated.dayNumber);
  const [location, setLocation] = useState<string>(initialHydrated.location);
  const [executiveSummary, setExecutiveSummary] = useState<string>(initialHydrated.executiveSummary);
  const [correctionNote, setCorrectionNote] = useState<string>(initialHydrated.correctionNote);
  const [workItems, setWorkItems] = useState<DailyWorkItem[]>(initialHydrated.workItems);

  // Kartu 1: Pencarian cerdas QA&S Sub-Divisi BOQ / WBS
  const [workSearchQuery, setWorkSearchQuery] = useState<string>('');
  const [expandedWorkNoteIds, setExpandedWorkNoteIds] = useState<Record<string, boolean>>({});

  // Kartu 2: Tenaga kerja & peralatan
  const [manpowerLogs, setManpowerLogs] = useState<DailyManpowerEntry[]>(initialHydrated.manpowerLogs);
  const [showResourceDetail, setShowResourceDetail] = useState<boolean>(initialHydrated.showResourceDetail);
  const [equipmentLogs, setEquipmentLogs] = useState<DailyEquipmentEntry[]>(initialHydrated.equipmentLogs);

  // Kartu 3: K3 & Insiden
  const [hseData, setHseData] = useState<DailyHseChecklist>(initialHydrated.hseData);
  const [hasK3Attention, setHasK3Attention] = useState<boolean>(initialHydrated.hasK3Attention);

  // Kartu 4: Foto & Reels 2-Arah Otomatis
  const [rejectedReelAssetIds, setRejectedReelAssetIds] = useState<string[]>(
    initialHydrated.rejectedReelAssetIds
  );
  const [autoSendLocalPhotoToReel, setAutoSendLocalPhotoToReel] = useState<boolean>(true);
  const [photoAttachments, setPhotoAttachments] = useState<DailyPhotoAttachment[]>(
    initialHydrated.photoAttachments
  );
  const [uploadingPhoto, setUploadingPhoto] = useState<boolean>(false);
  const [signedPhotoUrls, setSignedPhotoUrls] = useState<Record<string, string>>({});

  // Kartu 5: Gerbang Kondisi Lapangan (Lancar vs Ada Kendala / Hujan / Permohonan Klien)
  const [issuesLogs, setIssuesLogs] = useState<DailyIssueEntry[]>(initialHydrated.issuesLogs);
  const [nextDayPlan, setNextDayPlan] = useState<DailyNextPlanItem[]>(initialHydrated.nextDayPlan);
  const [clientRequests, setClientRequests] = useState<DailyClientRequest[]>(
    initialHydrated.clientRequests
  );

  const autoWeatherForDate = useMemo(
    () => extractDailyWeatherLogsForDate(projectWeatherLogs, reportDate),
    [projectWeatherLogs, reportDate]
  );

  const [hasSpecialConditionToday, setHasSpecialConditionToday] = useState<boolean>(
    initialHydrated.hasSpecialConditionToday
  );

  // Form Hujan Susulan (selalu tersedia di Kartu 5 untuk antisipasi lupa catat hujan sebelumnya!)
  const [rainAdderOpen, setRainAdderOpen] = useState<boolean>(false);
  const [rainDateInput, setRainDateInput] = useState<string>(initialTargetDate);
  const [rainStartInput, setRainStartInput] = useState<string>('13:00');
  const [rainEndInput, setRainEndInput] = useState<string>('14:30');
  const [rainCondInput, setRainCondInput] = useState<DailyWeatherCondition>('HUJAN_DERAS');
  const [rainImpactInput, setRainImpactInput] = useState<DailyWeatherImpact>('HENTI_KERJA');
  const [rainNoteInput, setRainNoteInput] = useState<string>('');
  const [savingRain, setSavingRain] = useState<boolean>(false);

  // Kartu 6: Konfirmasi Akhir Eksplisit YA / TIDAK
  const [confirmFinalOpen, setConfirmFinalOpen] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // State Mode Mitigasi / Penilaian Versi Klien
  const [clientReviewNote, setClientReviewNote] = useState<string>(initialHydrated.clientReviewNote);
  const [clientWbsDraft, setClientWbsDraft] = useState<Record<string, { pct: number; note: string }>>(
    initialHydrated.clientWbsDraft
  );
  const [confirmClientSubmit, setConfirmClientSubmit] = useState<'SEPAKAT' | 'BEDA_PANDANG' | null>(null);

  // Signed URL untuk thumbnail foto
  useEffect(() => {
    let cancelled = false;
    const resolveUrls = async () => {
      const next: Record<string, string> = {};
      for (const ph of photoAttachments) {
        if (!ph.url) continue;
        const signed = await getReceiptSignedUrl(ph.url);
        if (signed) next[ph.id] = signed;
      }
      if (!cancelled) setSignedPhotoUrls(next);
    };
    resolveUrls();
    return () => {
      cancelled = true;
    };
  }, [photoAttachments]);

  // Sinkronkan foto Reel tanggal terpilih secara otomatis kecuali yang ditolak Klerk
  const reelPhotosForReportDate = useMemo(
    () =>
      projectMediaAssets.filter(
        (a) =>
          a.media_type === 'PHOTO' &&
          (a.reel_channel || 'RESMI') === 'RESMI' &&
          (a.media_date || '').slice(0, 10) === reportDate
      ),
    [projectMediaAssets, reportDate]
  );

  const rejectedReelPhotos = useMemo(
    () => reelPhotosForReportDate.filter((a) => rejectedReelAssetIds.includes(a.id)),
    [reelPhotosForReportDate, rejectedReelAssetIds]
  );

  // Carry-over saat dipicu khusus dari tombol Lanjutkan Kemarin
  const autoCarryOverRanRef = useRef(false);
  useEffect(() => {
    if (!autoCarryOver || autoCarryOverRanRef.current || activeEditingReport || !latestPrevious) return;
    autoCarryOverRanRef.current = true;
    const carried = carryOverOpenItemsFromPreviousReport(latestPrevious);
    if (carried.carryOverWorkPlans.length > 0) {
      setNextDayPlan((prev) => [...prev, ...carried.carryOverWorkPlans]);
    }
    if (carried.carryOverClientRequests.length > 0) {
      setClientRequests((prev) => {
        const ids = new Set(prev.map((p) => p.id));
        return [...prev, ...carried.carryOverClientRequests.filter((c) => !ids.has(c.id))];
      });
    }
  }, [autoCarryOver, activeEditingReport, latestPrevious]);

  // Pemetaan WBS Schedule yang presisi (kode WBS / tautan BOQ lebih dulu sebelum nama lengkap)
  const findMatchedWbsForWorkItem = (w: DailyWorkItem): ProjectScheduleItem | undefined => {
    if (!projectSchedule?.items?.length) return undefined;
    const txt = (w.uraian_pekerjaan || '').trim().toLowerCase();
    for (const wbs of projectSchedule.items) {
      const codeLow = wbs.wbs_code.toLowerCase();
      if (
        txt.startsWith(`${codeLow} `) ||
        txt.startsWith(`${codeLow}-`) ||
        txt === codeLow
      ) {
        return wbs;
      }
    }
    if (w.boq_links && w.boq_links.length > 0) {
      const linkIds = new Set(w.boq_links.map((l) => l.boq_item_id));
      const matchedItems = items.filter((it) => linkIds.has(it.id));
      const exclusiveItem =
        matchedItems.find(
          (mi) =>
            projectSchedule.items.filter((wbs) => matchBoqItemsToWbs(wbs, [mi]).length > 0)
              .length === 1
        ) || matchedItems[0];
      if (exclusiveItem) {
        const candidates = projectSchedule.items.filter(
          (wbs) => matchBoqItemsToWbs(wbs, [exclusiveItem]).length > 0
        );
        if (candidates.length === 1) return candidates[0];
      }
    }
    if (w.boq_item_id) {
      const matchedSingle = items.find((it) => it.id === w.boq_item_id);
      if (matchedSingle) {
        const candidates = projectSchedule.items.filter(
          (wbs) => matchBoqItemsToWbs(wbs, [matchedSingle]).length > 0
        );
        if (candidates.length === 1) return candidates[0];
      }
    }
    if (w.kode_boq) {
      const rawCode = w.kode_boq.split(',')[0].trim();
      if (rawCode) {
        const exactWbs = projectSchedule.items.find(
          (wbs) => wbs.wbs_code.toLowerCase() === rawCode.toLowerCase()
        );
        if (exactWbs) return exactWbs;
      }
    }
    for (const wbs of projectSchedule.items) {
      const fullNameLow = wbs.name.trim().toLowerCase();
      if (fullNameLow.length >= 6 && txt.includes(`- ${fullNameLow}`)) {
        return wbs;
      }
    }
    return undefined;
  };

  const isServiceWorkRow = (w: DailyWorkItem, matchedWbs?: ProjectScheduleItem): boolean => {
    if (matchedWbs?.is_time_based) return true;
    if (matchedWbs) {
      const mBoqs = matchBoqItemsToWbs(matchedWbs, items);
      if (mBoqs.length > 0 && mBoqs.every((b) => b.is_stock_item === false)) return true;
    }
    return false;
  };

  // Pisahkan baris Pekerjaan Fisik vs Pos Jasa/Operasional Otomatis di Kartu 1
  const { physicalWorkRows, serviceAutoRows } = useMemo(() => {
    const phys: Array<{ item: DailyWorkItem; index: number; wbs?: ProjectScheduleItem }> = [];
    const svc: Array<{ item: DailyWorkItem; index: number; wbs?: ProjectScheduleItem }> = [];
    workItems.forEach((w, index) => {
      const wbs = findMatchedWbsForWorkItem(w);
      if (isServiceWorkRow(w, wbs)) {
        svc.push({ item: w, index, wbs });
      } else {
        phys.push({ item: w, index, wbs });
      }
    });
    return { physicalWorkRows: phys, serviceAutoRows: svc };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workItems, projectSchedule, items]);

  // Autocomplete QA&S Kartu 1 saat Klerk mengetik kata pekerjaan
  const qaAutocompleteMatches = useMemo(
    () =>
      searchWbsAndBoqForWorkAutocomplete({
        query: workSearchQuery,
        schedule: projectSchedule,
        boqItems: items,
        reportDate,
      }).filter(
        (sug) =>
          !workItems.some(
            (w) =>
              w.uraian_pekerjaan.toLowerCase() === sug.title.toLowerCase() ||
              (sug.wbsCode &&
                w.uraian_pekerjaan.toLowerCase().startsWith(sug.wbsCode.toLowerCase() + ' '))
          )
      ),
    [workSearchQuery, projectSchedule, items, reportDate, workItems]
  );

  const scheduleEval = useMemo(
    () =>
      projectSchedule
        ? evaluateScheduleProgress(projectSchedule, existingReports, projectWeatherLogs, reportDate)
        : null,
    [projectSchedule, existingReports, projectWeatherLogs, reportDate]
  );

  // Hitung proyeksi jadwal & kumulatif aktual langsung dari workItems yang aktif di modal
  const liveProjectedSchedule = useMemo(() => {
    if (!projectSchedule || !projectSchedule.items.length) {
      return {
        plannedCumPct: scheduleEval?.plannedCumPct ?? 0,
        projectedCumPct: activeEditingReport?.actual_cum_pct ?? 0,
        updatedItems: [] as ProjectScheduleItem[],
      };
    }

    const autoBase = buildAutoDailyReportFromSchedule({
      schedule: projectSchedule,
      boqItems: items,
      stockMutations,
      reportDate,
      mode: 'HYBRID_GUDANG_DAN_PLAN',
    });

    const overrideByWbsCode = new Map<string, number>();
    for (const w of workItems) {
      if (!w.uraian_pekerjaan.trim()) continue;
      const wbs = findMatchedWbsForWorkItem(w);
      if (wbs) {
        overrideByWbsCode.set(
          wbs.wbs_code,
          Math.max(0, Math.min(100, Number(w.progress_persen ?? 0)))
        );
      }
    }

    let cum = 0;
    const updatedItems = autoBase.updatedScheduleItems.map((wbs) => {
      const orig = projectSchedule.items.find((o) => o.id === wbs.id);
      const lockCheck = orig ? canRoleEditScheduleItem(activeRole, orig) : { canEdit: true };
      let finalPct = orig ? Number(orig.actual_pct || 0) : Number(wbs.actual_pct || 0);

      if (lockCheck.canEdit) {
        if (overrideByWbsCode.has(wbs.wbs_code)) {
          finalPct = overrideByWbsCode.get(wbs.wbs_code)!;
        } else if (!activeEditingReport) {
          // Untuk sub-divisi yang dilepas centangnya oleh Klerk, pertahankan angka jadwal sebelumnya
          const isSvc = Boolean(wbs.is_time_based);
          finalPct = isSvc ? Number(wbs.actual_pct || 0) : Number(orig?.actual_pct || 0);
        }
      }

      finalPct = Math.round(Math.max(0, Math.min(100, finalPct)) * 100) / 100;
      cum += (finalPct / 100) * Number(wbs.weight_pct || 0);
      return {
        ...(orig || wbs),
        actual_pct: finalPct,
      };
    });

    return {
      plannedCumPct: autoBase.plannedCumPct,
      projectedCumPct: Math.round(Math.min(100, cum) * 100) / 100,
      updatedItems,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectSchedule, items, stockMutations, reportDate, workItems, activeRole, activeEditingReport, scheduleEval]);

  const manpowerTotals = useMemo(
    () =>
      computeManpowerTotals({
        manpower_logs: manpowerLogs,
      } as DailyProgressReport),
    [manpowerLogs]
  );

  // Sumber kebenaran catatan hujan adalah project_weather_logs agar log hujan yang sudah dihapus tidak bangkit lagi
  const effectiveWeatherLogs = useMemo(
    () => autoWeatherForDate.entries,
    [autoWeatherForDate.entries]
  );

  const effectiveIssuesForSave = useMemo(
    () => issuesLogs.filter((is) => is.kendala.trim() !== ''),
    [issuesLogs]
  );
  const effectiveNextPlanForSave = useMemo(
    () => nextDayPlan.filter((np) => np.rencana_pekerjaan.trim() !== ''),
    [nextDayPlan]
  );
  const effectiveClientReqsForSave = useMemo(
    () => clientRequests.filter((cr) => cr.uraian_permohonan.trim() !== ''),
    [clientRequests]
  );

  const overallStatus: DailyOverallStatus = useMemo(
    () =>
      deriveOverallStatusFromFacts({
        workItems,
        issuesLogs: effectiveIssuesForSave,
        hseStatus: hasK3Attention ? hseData.status_k3 : 'NIHIL_KECELAKAAN',
        weatherLogs: effectiveWeatherLogs,
      }),
    [workItems, effectiveIssuesForSave, hasK3Attention, hseData.status_k3, effectiveWeatherLogs]
  );

  const autoSummaryPreview = useMemo(
    () =>
      buildAutoExecutiveSummary({
        reportDate,
        projectName: branding.projectName,
        overallStatus,
        workItems: workItems.filter((w) => w.uraian_pekerjaan.trim() !== ''),
        totalWorkers: manpowerTotals.totalWorkers,
        issues: effectiveIssuesForSave,
        issuesCount: effectiveIssuesForSave.length,
        hseStatus: hasK3Attention ? hseData.status_k3 : 'NIHIL_KECELAKAAN',
        clientRequestsCount: effectiveClientReqsForSave.length,
      }),
    [
      reportDate,
      branding.projectName,
      overallStatus,
      workItems,
      manpowerTotals.totalWorkers,
      effectiveIssuesForSave,
      hasK3Attention,
      hseData.status_k3,
      effectiveClientReqsForSave.length,
    ]
  );

  const activeLoanedEquipment = useMemo(
    () => collectActiveLoanedClientEquipment(existingReports),
    [existingReports]
  );

  const relevantPtwPermits = useMemo(
    () => collectRelevantPtwPermits(existingReports, reportDate),
    [existingReports, reportDate]
  );

  const clientShortageItems = useMemo(
    () => extractClientSuppliedShortageItems(items, physicalMaterials, branding.clientName),
    [items, physicalMaterials, branding.clientName]
  );

  const dailyMaterialSummary = useMemo(
    () => extractDailyMaterialSummary(stockMutations, reportDate, clientLabel),
    [stockMutations, reportDate, clientLabel]
  );

  const mitigationSummary = useMemo(
    () => evaluateContractorClientMitigation(projectSchedule),
    [projectSchedule]
  );

  // Ganti tanggal dengan mulus: hidrasi penuh Kartu 1–6 tanpa kebocoran state antar tanggal!
  const handleDateChange = (nextDateRaw: string) => {
    const nextDate = nextDateRaw.slice(0, 10);
    if (!nextDate) return;
    setReportDate(nextDate);
    setRainDateInput(nextDate);
    setFeedback(null);
    setConfirmFinalOpen(false);
    setConfirmClientSubmit(null);

    const existingOnDate =
      existingReports.find(
        (r) => !r.is_batal && (r.report_date || '').slice(0, 10) === nextDate
      ) || null;

    const hydrated = buildHydratedStateForDate(nextDate, existingOnDate, false);
    const nextAcc = evaluateReportCorrectionAccess(activeRole, existingOnDate);
    const nextIsReadOnly =
      readOnlyProp ||
      isClientRole ||
      Boolean(existingOnDate?.is_batal) ||
      Boolean(existingOnDate && !nextAcc.canEdit);

    setActiveEditingReport(existingOnDate);
    setReportNo(hydrated.reportNo);
    setDayNumber(hydrated.dayNumber);
    setLocation(hydrated.location);
    setExecutiveSummary(hydrated.executiveSummary);
    setCorrectionNote(hydrated.correctionNote);
    setWorkItems(hydrated.workItems);
    setManpowerLogs(hydrated.manpowerLogs);
    setEquipmentLogs(hydrated.equipmentLogs);
    setShowResourceDetail(hydrated.showResourceDetail);
    setHseData(hydrated.hseData);
    setHasK3Attention(hydrated.hasK3Attention);
    setRejectedReelAssetIds(hydrated.rejectedReelAssetIds);
    setPhotoAttachments(hydrated.photoAttachments);
    setIssuesLogs(hydrated.issuesLogs);
    setNextDayPlan(hydrated.nextDayPlan);
    setClientRequests(hydrated.clientRequests);
    setHasSpecialConditionToday(hydrated.hasSpecialConditionToday);
    setClientReviewNote(hydrated.clientReviewNote);
    setClientWbsDraft(hydrated.clientWbsDraft);
    setStep(nextIsReadOnly ? 6 : 1);

    if (existingOnDate) {
      setFeedback({
        type: 'ok',
        text: `Membuka laporan aktif tanggal ${nextDate} (${existingOnDate.report_no}).`,
      });
    }
  };

  const handleAddAutocompleteSuggestion = (
    sug: ReturnType<typeof searchWbsAndBoqForWorkAutocomplete>[number]
  ) => {
    setWorkItems((prev) => [
      ...prev.filter((x) => x.uraian_pekerjaan.trim() !== ''),
      {
        id: makeId('work-qa'),
        area_zona: sug.wbsItem?.division_code || 'Area Proyek',
        uraian_pekerjaan: sug.title,
        target_rencana:
          sug.plannedPct > 0 ? `Target jadwal: ${sug.plannedPct.toFixed(1)}%` : sug.subtitle,
        realisasi_volume: sug.suggestedPct,
        satuan: '%',
        progress_persen: sug.suggestedPct,
        status: sug.suggestedPct >= 99.9 ? 'SELESAI' : 'BERJALAN',
        boq_item_id: sug.boqLinks[0]?.boq_item_id || null,
        kode_boq: sug.boqLinks.map((l) => l.kode_boq).filter(Boolean).join(', ') || sug.wbsCode,
        boq_links: sug.boqLinks.length > 0 ? sug.boqLinks : undefined,
      },
    ]);
    setWorkSearchQuery('');
  };

  const handleAddCustomTypedWork = () => {
    const clean = workSearchQuery.trim();
    if (!clean) return;
    setWorkItems((prev) => [
      ...prev.filter((x) => x.uraian_pekerjaan.trim() !== ''),
      {
        id: makeId('work-custom'),
        area_zona: 'Area Proyek',
        uraian_pekerjaan: clean,
        target_rencana: 'Pekerjaan lapangan tambahan',
        realisasi_volume: 50,
        satuan: '%',
        progress_persen: 50,
        status: 'BERJALAN',
      },
    ]);
    setWorkSearchQuery('');
  };

  const handleStepWorkPct = (idx: number, wbsItem: ProjectScheduleItem | undefined, dir: 1 | -1) => {
    setWorkItems((prev) =>
      prev.map((x, i) => {
        if (i !== idx) return x;
        const nextPct = stepWbsPctByHalfSchedule(wbsItem, x.progress_persen || 0, dir);
        return {
          ...x,
          progress_persen: nextPct,
          realisasi_volume: nextPct,
          status: nextPct >= 99.9 ? 'SELESAI' : nextPct > 0 ? 'BERJALAN' : 'TERTUNDA',
        };
      })
    );
  };

  const handleSelectTickPct = (idx: number, pct: number) => {
    setWorkItems((prev) =>
      prev.map((x, i) =>
        i === idx
          ? {
              ...x,
              progress_persen: pct,
              realisasi_volume: pct,
              status: pct >= 99.9 ? 'SELESAI' : pct > 0 ? 'BERJALAN' : 'TERTUNDA',
            }
          : x
      )
    );
  };

  // Unggah foto lokal terkompresi WebP + Watermark Proyek Cair + otomatis kirim ke Reels Proyek (2-Arah!)
  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setUploadingPhoto(true);
    setFeedback(null);
    try {
      const uploaded: DailyPhotoAttachment[] = [];
      for (const f of files) {
        const upRes = await uploadProjectMediaFile(f, activeProjectId || 'proyek', 'PHOTO', {
          watermark: {
            projectName: branding.projectName,
            contractorName: branding.contractorName,
            mediaDate: reportDate,
            areaZona: location || 'Area Proyek',
            channel: 'RESMI',
          },
        });
        const cleanCaption =
          f.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ') ||
          `Dokumentasi Lapangan ${reportDate}`;
        let mediaId = makeId('foto');

        if (autoSendLocalPhotoToReel && onPublishPhotoToReel) {
          const pubRes = await onPublishPhotoToReel({
            media_date: reportDate,
            storage_path: upRes.storagePath,
            media_url: upRes.mediaUrl,
            file_name: f.name,
            mime_type: upRes.mimeType,
            file_size_bytes: upRes.fileSizeBytes,
            caption: cleanCaption,
            area_zona: location || 'Area Proyek',
            // Tautkan ke daily_report_id hanya saat laporan disimpan akhir agar batal/tutup modal tetap bersih
            daily_report_id: null,
          });
          if (pubRes.success && pubRes.asset?.id) {
            mediaId = pubRes.asset.id;
          }
        }

        uploaded.push({
          id: mediaId,
          url: upRes.mediaUrl,
          caption: cleanCaption,
          area: location || 'Area Proyek',
          taken_at: new Date().toISOString(),
        });
      }
      setPhotoAttachments((prev) => [...prev, ...uploaded]);
      setFeedback({
        type: 'ok',
        text: autoSendLocalPhotoToReel
          ? `${uploaded.length} foto terkompresi berhasil dilampirkan & otomatis tayang di Reels Proyek.`
          : `${uploaded.length} foto berhasil dilampirkan ke laporan.`,
      });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Gagal mengunggah foto.' });
    } finally {
      setUploadingPhoto(false);
      e.target.value = '';
    }
  };

  const handleRejectOrDetachPhoto = (ph: DailyPhotoAttachment, idx: number) => {
    const matchingReel = reelPhotosForReportDate.find(
      (a) => a.id === ph.id || a.media_url === ph.url
    );
    if (matchingReel) {
      setRejectedReelAssetIds((prev) =>
        prev.includes(matchingReel.id) ? prev : [...prev, matchingReel.id]
      );
    }
    setPhotoAttachments((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleReattachRejectedReelPhoto = (asset: ProjectMediaAsset) => {
    setRejectedReelAssetIds((prev) => prev.filter((id) => id !== asset.id));
    setPhotoAttachments((prev) => {
      if (prev.some((p) => p.id === asset.id || p.url === asset.media_url)) return prev;
      return [
        ...prev,
        {
          id: asset.id,
          url: asset.media_url,
          caption: asset.caption || asset.file_name || `Dokumentasi ${reportDate}`,
          area: asset.area_zona || location,
          taken_at: asset.created_at,
        },
      ];
    });
  };

  // Simpan Hujan Susulan (2-Arah langsung ke project_weather_logs!)
  const handleSaveRetroactiveRain = async () => {
    if (!onAddManualWeatherLog) return;
    setSavingRain(true);
    setFeedback(null);
    const res = await onAddManualWeatherLog({
      log_date: rainDateInput || reportDate,
      start_time: rainStartInput,
      end_time: rainEndInput,
      kondisi: rainCondInput,
      dampak: rainImpactInput,
      catatan: rainNoteInput.trim() || 'Catatan hujan susulan dari Laporan Harian',
    });
    setSavingRain(false);
    if (res.success) {
      const savedRainDate = (rainDateInput || reportDate).slice(0, 10);
      setRainAdderOpen(false);
      setRainNoteInput('');
      setFeedback({
        type: 'ok',
        text:
          savedRainDate === reportDate
            ? 'Catatan hujan susulan berhasil disimpan ke Log Cuaca Proyek & laporan ini.'
            : `Catatan hujan susulan tanggal ${savedRainDate} berhasil disimpan ke Log Cuaca Proyek.`,
      });
    } else {
      setFeedback({ type: 'err', text: res.message });
    }
  };

  const displayedCumPct =
    readOnly && typeof activeEditingReport?.actual_cum_pct === 'number'
      ? activeEditingReport.actual_cum_pct
      : liveProjectedSchedule.projectedCumPct;

  const displayedPlannedPct =
    readOnly && typeof activeEditingReport?.planned_cum_pct === 'number'
      ? activeEditingReport.planned_cum_pct
      : liveProjectedSchedule.plannedCumPct;

  const buildCurrentDraft = (): Omit<
    DailyProgressReport,
    'id' | 'project_id' | 'workspace_id' | 'created_at' | 'updated_at'
  > => ({
    report_date: reportDate,
    report_no:
      reportNo.trim() || generateDailyReportNo(existingReports, reportDate, branding.projectCode),
    day_number: Number(dayNumber) > 0 ? Number(dayNumber) : null,
    location: location.trim(),
    overall_status: overallStatus,
    executive_summary: executiveSummary.trim() || autoSummaryPreview,
    work_items: workItems.filter((w) => w.uraian_pekerjaan.trim() !== ''),
    manpower_logs: manpowerLogs.filter(
      (m) => m.jabatan_keahlian.trim() !== '' && m.jumlah_orang > 0
    ),
    equipment_logs: equipmentLogs.filter((eq) => eq.nama_alat.trim() !== ''),
    issues_logs: effectiveIssuesForSave,
    hse_data: hasK3Attention ? hseData : createDefaultHseChecklist(),
    weather_logs: effectiveWeatherLogs,
    next_day_plan: effectiveNextPlanForSave,
    photo_attachments: photoAttachments,
    client_requests: effectiveClientReqsForSave,
    planned_cum_pct: displayedPlannedPct,
    actual_cum_pct: displayedCumPct,
    wbs_progress:
      readOnly && activeEditingReport?.wbs_progress?.length
        ? activeEditingReport.wbs_progress
        : liveProjectedSchedule.updatedItems.length > 0
        ? liveProjectedSchedule.updatedItems.map((it) => ({
            wbs_code: it.wbs_code,
            ...(it.boq_ref ? { boq_ref: it.boq_ref } : {}),
            name: it.name,
            weight_pct: Number(it.weight_pct || 0),
            actual_pct: Number(it.actual_pct || 0),
            weighted_pct:
              Math.round((Number(it.actual_pct || 0) / 100) * Number(it.weight_pct || 0) * 100) /
              100,
            client_estimate_pct: it.client_estimate_pct ?? null,
            client_estimate_note: it.client_estimate_note ?? null,
          }))
        : scheduleEval?.wbsSnapshot ?? [],
    review_meta: {
      ...(activeEditingReport?.review_meta || {}),
      rejected_reel_ids: rejectedReelAssetIds,
      ...(correctionAccess.isHigherCorrection && correctionNote.trim()
        ? { correction_note: correctionNote.trim() }
        : {}),
    },
    status_dokumen: activeEditingReport?.status_dokumen || 'DITERBITKAN',
    created_by_name: activeEditingReport?.created_by_name || actorName,
    diperiksa_oleh: activeEditingReport?.diperiksa_oleh,
    disetujui_oleh: activeEditingReport?.disetujui_oleh,
    mengetahui_oleh: activeEditingReport?.mengetahui_oleh,
    client_acknowledged_by: activeEditingReport?.client_acknowledged_by,
    tte_qr_code: activeEditingReport?.tte_qr_code,
  });

  const handleExecuteFinalSave = async () => {
    if (readOnly) return;
    const draft = buildCurrentDraft();
    if (
      draft.work_items.length === 0 &&
      draft.weather_logs.length === 0 &&
      draft.client_requests.length === 0 &&
      draft.issues_logs.length === 0
    ) {
      setConfirmFinalOpen(false);
      setStep(1);
      setFeedback({ type: 'err', text: 'Pilih atau ketik minimal 1 pekerjaan pada Kartu 1.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    const res = await onSave({ ...draft, id: activeEditingReport?.id });

    // Langsung berlaku ke Kurva "S" tanpa menunggu persetujuan berantai!
    // Perlindungan tanggal lampau: bila mengedit laporan tanggal lama (ada laporan lebih baru),
    // hanya naikkan actual_pct (monotonik) agar tidak menurunkan progres Kurva S terbaru!
    if (
      res.success &&
      onAutoSyncSchedule &&
      liveProjectedSchedule.updatedItems.length > 0
    ) {
      const latestOtherDate = existingReports
        .filter((r) => !r.is_batal && r.id !== activeEditingReport?.id)
        .reduce((mx, r) => {
          const d = (r.report_date || '').slice(0, 10);
          return d > mx ? d : mx;
        }, '');
      const isEditingPastDate = Boolean(latestOtherDate && reportDate < latestOtherDate);
      const itemsToSync =
        isEditingPastDate && projectSchedule
          ? liveProjectedSchedule.updatedItems.map((upd) => {
              const liveOrig = projectSchedule.items.find((o) => o.id === upd.id);
              if (!liveOrig) return upd;
              return {
                ...upd,
                actual_pct: Math.max(Number(liveOrig.actual_pct || 0), Number(upd.actual_pct || 0)),
              };
            })
          : liveProjectedSchedule.updatedItems;

      await onAutoSyncSchedule(
        itemsToSync,
        correctionAccess.isHigherCorrection
          ? correctionNote.trim() || `Dikoreksi oleh ${formatRoleLabel(activeRole)}`
          : undefined
      );
    }

    setSaving(false);
    if (res.success) {
      onClose();
    } else {
      setConfirmFinalOpen(false);
      setFeedback({ type: 'err', text: res.message });
    }
  };

  const handleExecuteClientReview = async (status: 'SEPAKAT' | 'BEDA_PANDANG') => {
    if (!activeEditingReport || !onSubmitClientReview) return;
    setSaving(true);
    setFeedback(null);
    const payloadEstimates: Record<string, { pct: number; note?: string }> = {};
    for (const [code, val] of Object.entries(clientWbsDraft)) {
      payloadEstimates[code] = {
        pct: val.pct,
        note: val.note.trim() || undefined,
      };
    }
    const res = await onSubmitClientReview({
      reportId: activeEditingReport.id,
      status,
      note: clientReviewNote.trim() || undefined,
      wbsEstimates: payloadEstimates,
    });
    setSaving(false);
    if (res.success) {
      onClose();
    } else {
      setConfirmClientSubmit(null);
      setFeedback({ type: 'err', text: res.message });
    }
  };

  const handleDownloadPdf = async () => {
    setExportingPdf(true);
    try {
      await generateDailyProgressPDF(
        {
          ...buildCurrentDraft(),
          id: activeEditingReport?.id || 'preview',
          project_id: activeProjectId,
        },
        dailyMaterialSummary,
        branding,
        { printedBy: actorName, mediaAssets: projectMediaAssets, weatherLogs: projectWeatherLogs }
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const validWorkCount = workItems.filter((w) => w.uraian_pekerjaan.trim() !== '').length;
  const currentMeta = STEP_META[Math.max(0, Math.min(TOTAL_STEPS - 1, step - 1))];
  const directBadge = activeEditingReport
    ? getDirectDailyReportBadge(activeEditingReport, clientLabel)
    : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-2 sm:p-4 md:p-6">
      <div className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* ================================================================ */}
        {/* HEADER LEGA & JELAS */}
        {/* ================================================================ */}
        <div className="border-b border-slate-200 bg-slate-50/90 px-5 py-4 sm:px-7 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-extrabold text-white">
                  {readOnly
                    ? isClientRole
                      ? `Tinjauan ${clientLabel}`
                      : 'Rincian Laporan'
                    : correctionAccess.isHigherCorrection
                    ? `Koreksi ${formatRoleLabel(activeRole)}`
                    : `Kartu ${step} / ${TOTAL_STEPS}`}
                </span>
                <h2 className="text-base font-extrabold text-slate-900 sm:text-lg dark:text-white">
                  {readOnly ? reportNo : currentMeta.question}
                </h2>
                {!readOnlyProp && !isClientRole && (
                  <input
                    type="date"
                    value={reportDate}
                    onChange={(e) => handleDateChange(e.target.value)}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-1 text-xs font-bold text-slate-800 shadow-2xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                )}
                {directBadge && (
                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${directBadge.badgeClass}`}>
                    {directBadge.label}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {branding.projectName} · Klien: {clientLabel}
                {activeEditingReport ? ` · No. ${reportNo}` : ''}
              </p>
            </div>

            <div className="flex items-center gap-2">
              {(Boolean(activeEditingReport) || step === TOTAL_STEPS) && (
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  disabled={exportingPdf}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300 cursor-pointer"
                >
                  <FileDown className="h-4 w-4" />
                  <span>{exportingPdf ? 'Menyiapkan...' : 'PDF Resmi'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup"
                className="rounded-xl p-2 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* Indikator 6 Kartu QA&S yang Bisa Diklik Cepat */}
          {!readOnly && (
            <div className="mt-3.5 grid grid-cols-3 gap-1.5 sm:grid-cols-6">
              {STEP_META.map((m) => {
                const isActive = m.step === step;
                const isDone = m.step < step;
                return (
                  <button
                    key={m.step}
                    type="button"
                    onClick={() => {
                      setConfirmFinalOpen(false);
                      setStep(m.step);
                    }}
                    className={`rounded-xl px-2.5 py-1.5 text-left text-[11px] font-bold transition-all cursor-pointer ${
                      isActive
                        ? 'bg-blue-600 text-white shadow-xs'
                        : isDone
                        ? 'bg-blue-50 text-blue-700 hover:bg-blue-100 dark:bg-blue-950/50 dark:text-blue-300'
                        : 'bg-slate-200/70 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    <span className="block truncate">{m.shortTitle}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* ================================================================ */}
        {/* AREA KONTEN LEGA (1 KARTU = 1 PERTANYAAN FOKUS) */}
        {/* ================================================================ */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-7 sm:py-6">
          {feedback && (
            <div
              className={`rounded-2xl border px-4 py-3 text-xs sm:text-sm font-semibold ${
                feedback.type === 'ok'
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-800 dark:text-rose-200'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {activeEditingReport && !correctionAccess.canEdit && !isClientRole && (
            <div className="flex items-center gap-2.5 rounded-2xl border border-indigo-300 bg-indigo-50/80 px-4 py-3 text-xs sm:text-sm font-semibold text-indigo-900 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200">
              <Lock className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
              <span>{correctionAccess.lockedReason}</span>
            </div>
          )}

          {/* ================================================================ */}
          {/* KARTU 1: PEKERJAAN HARI INI + POS JASA OTOMATIS + AUTOCOMPLETE BOQ */}
          {/* ================================================================ */}
          {step === 1 && !readOnly && (
            <div className="space-y-5">
              {/* Bar Info Progres Kurva S Ringkas */}
              {projectSchedule && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/60 px-4 py-3 text-xs sm:text-sm dark:border-emerald-800/70 dark:bg-emerald-950/25">
                  <div className="flex items-center gap-2 font-bold text-emerald-900 dark:text-emerald-200">
                    <Sparkles className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>
                      Capaian Proyek: <strong>{liveProjectedSchedule.projectedCumPct.toFixed(2)}%</strong>{' '}
                      <span className="font-normal text-slate-600 dark:text-slate-300">
                        (Target Rencana Kurva S: {liveProjectedSchedule.plannedCumPct.toFixed(2)}%)
                      </span>
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const autoPlan = buildAutoDailyReportFromSchedule({
                        schedule: projectSchedule,
                        boqItems: items,
                        stockMutations,
                        reportDate,
                        mode: 'IKUTI_KURVA_S_PLAN',
                      });
                      if (autoPlan.workItems.length > 0) {
                        setWorkItems((prev) => {
                          const customRows = prev.filter(
                            (w) => w.uraian_pekerjaan.trim() !== '' && !findMatchedWbsForWorkItem(w)
                          );
                          const mergedPlan = autoPlan.workItems.map((nw) => {
                            const wbs = findMatchedWbsForWorkItem(nw);
                            if (wbs && !canRoleEditScheduleItem(activeRole, wbs).canEdit) {
                              const existingLocked = prev.find(
                                (pw) => findMatchedWbsForWorkItem(pw)?.id === wbs.id
                              );
                              return (
                                existingLocked || {
                                  ...nw,
                                  progress_persen: Number(wbs.actual_pct || 0),
                                  realisasi_volume: Number(wbs.actual_pct || 0),
                                }
                              );
                            }
                            return nw;
                          });
                          return [...mergedPlan, ...customRows];
                        });
                      }
                    }}
                    className="rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-emerald-700 shadow-2xs border border-emerald-200 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-slate-800 dark:text-emerald-300 cursor-pointer"
                  >
                    Samakan ke Target Jadwal
                  </button>
                </div>
              )}

              {/* Kotak Ketik Cerdas QA&S: Ketik nama pekerjaan -> muncul Sub-Divisi BOQ relevan */}
              <div className="space-y-2">
                <label className="block text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-200">
                  Tambah atau cari pekerjaan (ketik kata kunci maka saran Sub-Divisi BOQ langsung muncul):
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={workSearchQuery}
                      onChange={(e) => setWorkSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          if (qaAutocompleteMatches.length > 0) {
                            handleAddAutocompleteSuggestion(qaAutocompleteMatches[0]);
                          } else {
                            handleAddCustomTypedWork();
                          }
                        }
                      }}
                      placeholder="Contoh: pasang keramik, batako, atap spandek, pipa, plafon..."
                      className="w-full rounded-2xl border-2 border-slate-300 bg-slate-50 py-3 pl-10 pr-4 text-sm font-semibold text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:placeholder:text-slate-500 dark:focus:border-blue-400 dark:focus:bg-slate-900"
                    />
                  </div>
                  {workSearchQuery.trim() && (
                    <button
                      type="button"
                      onClick={handleAddCustomTypedWork}
                      title="Tambahkan sebagai pekerjaan tambahan di luar jadwal BOQ / Kurva S"
                      className="shrink-0 rounded-2xl bg-slate-800 px-4 py-3 text-xs font-bold text-white hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 cursor-pointer"
                    >
                      + Pekerjaan di Luar BOQ
                    </button>
                  )}
                </div>

                {/* Dropdown Saran Sub-Divisi BOQ / WBS */}
                {workSearchQuery.trim() && qaAutocompleteMatches.length > 0 && (
                  <div className="divide-y divide-slate-200/80 overflow-hidden rounded-2xl border border-blue-200 bg-blue-50/50 shadow-sm dark:divide-slate-700 dark:border-blue-800 dark:bg-slate-800/90">
                    {qaAutocompleteMatches.map((sug) => (
                      <button
                        key={sug.key}
                        type="button"
                        onClick={() => handleAddAutocompleteSuggestion(sug)}
                        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-blue-100/70 dark:hover:bg-slate-700/70 cursor-pointer"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                            {sug.title}
                          </div>
                          <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 truncate">
                            {sug.subtitle}
                          </div>
                        </div>
                        <span className="shrink-0 rounded-xl bg-blue-600 px-3 py-1 text-xs font-bold text-white">
                          + Pilih ({sug.suggestedPct}%)
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Daftar Pekerjaan Fisik Aktif Hari Ini (Lega, Tombol Spasi Setengah Plan Schedule) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-200">
                    Pekerjaan Fisik Hari Ini ({physicalWorkRows.length} pos — lepas/hapus bila tidak berjalan):
                  </span>
                </div>

                {physicalWorkRows.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
                    Belum ada pekerjaan fisik yang dipilih hari ini. Ketik di kotak pencarian di atas untuk menambahkan.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {physicalWorkRows.map(({ item: w, index: idx, wbs }) => {
                      const stepGrid = buildWbsScheduleStepTicks(wbs);
                      const lockInfo = wbs ? canRoleEditScheduleItem(activeRole, wbs) : { canEdit: true };
                      const linkedIds = (w.boq_links || []).map((l) => l.boq_item_id);
                      const syncInfo =
                        linkedIds.length > 0
                          ? summarizeMultiBoqWarehouseSync(linkedIds, reportDate, stockMutations, items)
                          : null;

                      return (
                        <div
                          key={w.id}
                          className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/60"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <input
                                type="text"
                                value={w.uraian_pekerjaan}
                                disabled={!lockInfo.canEdit}
                                onChange={(e) =>
                                  setWorkItems((prev) =>
                                    prev.map((x, i) =>
                                      i === idx ? { ...x, uraian_pekerjaan: e.target.value } : x
                                    )
                                  )
                                }
                                className="w-full bg-transparent text-sm sm:text-base font-bold text-slate-900 focus:outline-none dark:text-white"
                              />
                              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                                {wbs && (
                                  <span>
                                    Rentang Plan: {stepGrid.spanWeeks} minggu (tiap ½ kolom ={' '}
                                    <strong>{stepGrid.halfStepPct}%</strong>)
                                  </span>
                                )}
                                {wbs?.locked_by_role && (
                                  <span className="inline-flex items-center gap-1 rounded-md bg-indigo-500/15 px-2 py-0.5 text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                                    <Lock className="h-3 w-3" /> Dikoreksi {wbs.locked_by_role}
                                  </span>
                                )}
                                {syncInfo && syncInfo.syncedCount > 0 && (
                                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                                    <CheckCircle2 className="h-3 w-3" /> {syncInfo.syncedCount} material keluar Gudang hari ini
                                  </span>
                                )}
                                {syncInfo && syncInfo.syncedCount === 0 && syncInfo.notYetOutCount > 0 && onOpenWarehouse && (
                                  <span className="inline-flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onOpenWarehouse({
                                          tab: 'BOQ_MONITOR',
                                          wbsCode: wbs?.wbs_code,
                                          wbsName: wbs?.name || w.uraian_pekerjaan,
                                          boqRef: wbs?.boq_ref,
                                          boqItemIds: linkedIds,
                                        })
                                      }
                                      className="inline-flex items-center gap-1 rounded-md bg-blue-500/15 px-2 py-0.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-500/25 dark:text-blue-300 cursor-pointer"
                                    >
                                      <Package className="h-3 w-3" /> Pantau Pos BOQ →
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onOpenWarehouse({
                                          tab: 'WAREHOUSE_SUMMARY',
                                          wbsCode: wbs?.wbs_code,
                                          wbsName: wbs?.name || w.uraian_pekerjaan,
                                          boqRef: wbs?.boq_ref,
                                          boqItemIds: linkedIds,
                                        })
                                      }
                                      className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-500/25 dark:text-emerald-300 cursor-pointer"
                                    >
                                      <Package className="h-3 w-3" /> Rekap Gudang →
                                    </button>
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Kontrol Naik/Turun Setengah Rentang Jadwal + Hapus */}
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={!lockInfo.canEdit}
                                onClick={() => handleStepWorkPct(idx, wbs, -1)}
                                title={`Turun ½ kolom jadwal (-${stepGrid.halfStepPct}%)`}
                                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
                              >
                                <Minus className="h-4 w-4" />
                              </button>
                              <div className="min-w-[74px] rounded-xl bg-white px-3 py-1.5 text-center font-mono text-sm font-extrabold text-blue-700 border border-blue-200 dark:border-blue-800 dark:bg-slate-900 dark:text-blue-300">
                                {Number(w.progress_persen || 0).toFixed(
                                  Number(w.progress_persen || 0) % 1 === 0 ? 0 : 1
                                )}
                                %
                              </div>
                              <button
                                type="button"
                                disabled={!lockInfo.canEdit}
                                onClick={() => handleStepWorkPct(idx, wbs, 1)}
                                title={`Naik ½ kolom jadwal (+${stepGrid.halfStepPct}%)`}
                                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
                              >
                                <Plus className="h-4 w-4" />
                              </button>
                              {lockInfo.canEdit && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setWorkItems((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  title="Lepas pekerjaan ini dari laporan hari ini"
                                  className="ml-1 flex h-9 w-9 items-center justify-center rounded-xl text-rose-600 hover:bg-rose-500/10 cursor-pointer"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Pilihan Cepat Status Lapangan (Mulai / Berjalan / Selesai / Tertunda) */}
                          {lockInfo.canEdit && (
                            <div className="mt-3 flex flex-wrap gap-1.5">
                              {(
                                [
                                  { key: 'MULAI', label: 'Mulai (M)', pctHint: Math.max(Number(w.progress_persen || 0), stepGrid.halfStepPct || 5), activeCls: 'bg-sky-600 text-white border-sky-600' },
                                  { key: 'BERJALAN', label: 'Berjalan (x)', pctHint: Math.min(95, Math.max(Number(w.progress_persen || 0), stepGrid.halfStepPct || 25)), activeCls: 'bg-blue-600 text-white border-blue-600' },
                                  { key: 'SELESAI', label: 'Selesai (S · 100%)', pctHint: 100, activeCls: 'bg-emerald-600 text-white border-emerald-600' },
                                  { key: 'TERTUNDA', label: 'Tertunda (T)', pctHint: Number(w.progress_persen || 0), activeCls: 'bg-amber-600 text-white border-amber-600' },
                                ] as const
                              ).map((st) => (
                                <button
                                  key={st.key}
                                  type="button"
                                  onClick={() =>
                                    setWorkItems((prev) =>
                                      prev.map((x) =>
                                        x.id === w.id
                                          ? {
                                              ...x,
                                              status: st.key,
                                              progress_persen: st.pctHint,
                                              realisasi_volume: st.pctHint,
                                            }
                                          : x
                                      )
                                    )
                                  }
                                  className={`rounded-xl border px-3 py-1.5 text-xs font-extrabold transition-all cursor-pointer ${
                                    w.status === st.key
                                      ? st.activeCls
                                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200'
                                  }`}
                                >
                                  {st.label}
                                </button>
                              ))}
                            </div>
                          )}

                          {/* Deretan Pil Patokan Kolom Plan Schedule + Spasi Setengah */}
                          {lockInfo.canEdit && stepGrid.ticks.length <= 17 && (
                            <div className="mt-3 flex flex-wrap gap-1.5">
                              {stepGrid.ticks.map((t) => {
                                const selected = Math.abs(Number(w.progress_persen || 0) - t.pct) < 0.2;
                                return (
                                  <button
                                    key={t.pct}
                                    type="button"
                                    onClick={() => handleSelectTickPct(idx, t.pct)}
                                    className={`rounded-lg px-2.5 py-1 font-mono text-[11px] font-bold transition-colors cursor-pointer ${
                                      selected
                                        ? 'bg-blue-600 text-white shadow-2xs'
                                        : t.isMajor
                                        ? 'border border-slate-300 bg-white text-slate-800 hover:bg-blue-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200'
                                        : 'bg-slate-200/70 text-slate-600 hover:bg-slate-300/70 dark:bg-slate-700/60 dark:text-slate-300'
                                    }`}
                                  >
                                    {t.pct % 1 === 0 ? t.pct.toFixed(0) : t.pct.toFixed(1)}%
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {/* Toggle Catatan Detail Aktivitas Hari Ini per Pos Pekerjaan */}
                          {(expandedWorkNoteIds[w.id] || Boolean(w.catatan?.trim())) ? (
                            <div className="mt-3 flex items-center gap-2">
                              <input
                                type="text"
                                value={w.catatan || ''}
                                disabled={readOnly || !lockInfo.canEdit}
                                onChange={(e) =>
                                  setWorkItems((prev) =>
                                    prev.map((x, i) =>
                                      i === idx ? { ...x, catatan: e.target.value } : x
                                    )
                                  )
                                }
                                placeholder="Detail aktivitas hari ini (mis. pasang paku & skrup sisi utara)..."
                                className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                              />
                              {!readOnly && lockInfo.canEdit && !w.catatan?.trim() && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedWorkNoteIds((prev) => ({ ...prev, [w.id]: false }))
                                  }
                                  className="rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-slate-500 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-700/60 cursor-pointer"
                                >
                                  Tutup
                                </button>
                              )}
                            </div>
                          ) : (
                            !readOnly &&
                            lockInfo.canEdit && (
                              <div className="mt-2.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedWorkNoteIds((prev) => ({ ...prev, [w.id]: true }))
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-dashed border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:border-blue-400 hover:text-blue-600 dark:border-slate-600 dark:text-slate-300 dark:hover:border-blue-500 dark:hover:text-blue-400 cursor-pointer"
                                >
                                  + Catatan Hari Ini
                                </button>
                              </div>
                            )
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Pos Jasa & Operasional BOQ — Terisi & Terlapor Otomatis Sesuai Rentang Schedule */}
              {serviceAutoRows.length > 0 && (
                <div className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4 dark:border-indigo-800/70 dark:bg-indigo-950/25">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs sm:text-sm font-bold text-indigo-950 dark:text-indigo-200">
                      Pos Jasa &amp; Operasional BOQ (Terisi Otomatis Sesuai Rentang Jadwal):
                    </span>
                    <span className="rounded-full bg-indigo-600/15 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                      Otomatis Tanpa Input Klerk
                    </span>
                  </div>
                  <div className="mt-2.5 space-y-2">
                    {serviceAutoRows.map(({ item: w, index: idx, wbs }) => (
                      <div
                        key={w.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/90 px-3.5 py-2.5 text-xs sm:text-sm dark:bg-slate-900/80"
                      >
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          ✓ {w.uraian_pekerjaan}
                        </span>
                        <div className="flex items-center gap-2">
                          {canAssess && (!wbs || canRoleEditScheduleItem(activeRole, wbs).canEdit) ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleStepWorkPct(idx, wbs, -1)}
                                className="rounded-lg border border-slate-300 px-2 py-0.5 text-xs font-bold dark:border-slate-700 cursor-pointer"
                              >
                                -
                              </button>
                              <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">
                                {Number(w.progress_persen || 0).toFixed(1)}%
                              </span>
                              <button
                                type="button"
                                onClick={() => handleStepWorkPct(idx, wbs, 1)}
                                className="rounded-lg border border-slate-300 px-2 py-0.5 text-xs font-bold dark:border-slate-700 cursor-pointer"
                              >
                                +
                              </button>
                            </>
                          ) : (
                            <span className="rounded-lg bg-indigo-500/10 px-2.5 py-1 font-mono text-xs font-bold text-indigo-700 dark:text-indigo-300">
                              {wbs?.locked_by_role
                                ? `Dikoreksi ${wbs.locked_by_role} · ${Number(w.progress_persen || 0).toFixed(1)}%`
                                : `Otomatis Jadwal · ${Number(w.progress_persen || 0).toFixed(1)}%`}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* KARTU 2: BERAPA PEKERJA YANG HADIR HARI INI? */}
          {/* ================================================================ */}
          {step === 2 && !readOnly && (
            <div className="space-y-5">
              <div className="rounded-3xl border border-slate-200 bg-slate-50/70 p-6 text-center dark:border-slate-700 dark:bg-slate-800/50">
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Masukkan total personel yang bekerja di lapangan pada tanggal{' '}
                  <strong>{reportDate}</strong>:
                </p>

                <div className="mt-5 flex items-center justify-center gap-4">
                  <button
                    type="button"
                    disabled={manpowerLogs.length > 1}
                    onClick={() => {
                      const next = Math.max(0, manpowerTotals.totalWorkers - 1);
                      setManpowerLogs([
                        {
                          id: manpowerLogs[0]?.id || makeId('mp'),
                          jabatan_keahlian:
                            manpowerLogs[0]?.jabatan_keahlian || 'Tim Pelaksana Lapangan',
                          jumlah_orang: next,
                          jam_normal: manpowerLogs[0]?.jam_normal ?? 8,
                          jam_lembur: manpowerLogs[0]?.jam_lembur ?? 0,
                        },
                      ]);
                    }}
                    className="flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-300 bg-white text-xl font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-600 dark:bg-slate-900 dark:text-white cursor-pointer"
                  >
                    −
                  </button>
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
                          jabatan_keahlian:
                            manpowerLogs[0]?.jabatan_keahlian || 'Tim Pelaksana Lapangan',
                          jumlah_orang: count,
                          jam_normal: manpowerLogs[0]?.jam_normal ?? 8,
                          jam_lembur: manpowerLogs[0]?.jam_lembur ?? 0,
                        },
                      ]);
                    }}
                    className="w-32 rounded-2xl border-2 border-blue-400 bg-white px-4 py-3 text-center font-mono text-3xl font-extrabold text-slate-900 focus:outline-none dark:border-blue-500 dark:bg-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={manpowerLogs.length > 1}
                    onClick={() => {
                      const next = manpowerTotals.totalWorkers + 1;
                      setManpowerLogs([
                        {
                          id: manpowerLogs[0]?.id || makeId('mp'),
                          jabatan_keahlian:
                            manpowerLogs[0]?.jabatan_keahlian || 'Tim Pelaksana Lapangan',
                          jumlah_orang: next,
                          jam_normal: manpowerLogs[0]?.jam_normal ?? 8,
                          jam_lembur: manpowerLogs[0]?.jam_lembur ?? 0,
                        },
                      ]);
                    }}
                    className="flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-300 bg-white text-xl font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-600 dark:bg-slate-900 dark:text-white cursor-pointer"
                  >
                    +
                  </button>
                </div>

                <div className="mt-3 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Setara <strong>{manpowerTotals.totalManHours}</strong> jam-orang hari ini
                </div>

                {previousWorkersSuggestion > 0 &&
                  manpowerLogs.length <= 1 &&
                  manpowerTotals.totalWorkers !== previousWorkersSuggestion && (
                    <button
                      type="button"
                      onClick={() =>
                        setManpowerLogs([
                          {
                            id: manpowerLogs[0]?.id || makeId('mp'),
                            jabatan_keahlian: 'Tim Pelaksana Lapangan',
                            jumlah_orang: previousWorkersSuggestion,
                            jam_normal: 8,
                            jam_lembur: 0,
                          },
                        ])
                      }
                      className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-teal-600/15 px-3.5 py-2 text-xs font-bold text-teal-800 hover:bg-teal-600/25 dark:text-teal-300 cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Gunakan Jumlah Laporan Terakhir ({previousWorkersSuggestion} Orang)
                    </button>
                  )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowResourceDetail((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
                >
                  <Wrench className="h-4 w-4" />
                  <span>
                    {showResourceDetail
                      ? 'Sembunyikan Rincian Peran & Alat'
                      : `Opsional: Rinci Keahlian Tukang / Lembur / Alat Kerja${equipmentLogs.length > 0 ? ` (${equipmentLogs.length} Alat)` : ''}`}
                  </span>
                </button>
                {activeLoanedEquipment.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowResourceDetail(true);
                      setEquipmentLogs((prev) => {
                        const existingNames = new Set(
                          prev.map((x) => x.nama_alat.trim().toLowerCase())
                        );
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
                        return [...prev, ...additions];
                      });
                    }}
                    className="rounded-xl bg-purple-600/15 px-3.5 py-2 text-xs font-bold text-purple-700 hover:bg-purple-600/25 dark:text-purple-300 cursor-pointer"
                  >
                    + Tarik Alat Pinjaman {clientLabel} ({activeLoanedEquipment.length})
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-700/80 dark:bg-slate-800/40">
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mr-1">
                  Alat Kerja Hari Ini (klik toggle):
                </span>
                {['Genset', 'Molen / Mixer', 'Scaffolding', 'Gerinda & Bor', 'Pompa Air', 'Mesin Las'].map((eqName) => {
                  const isAdded = equipmentLogs.some(
                    (e) => e.nama_alat.trim().toLowerCase() === eqName.toLowerCase()
                  );
                  return (
                    <button
                      key={eqName}
                      type="button"
                      onClick={() => {
                        if (isAdded) {
                          setEquipmentLogs((prev) =>
                            prev.filter((e) => e.nama_alat.trim().toLowerCase() !== eqName.toLowerCase())
                          );
                        } else {
                          setShowResourceDetail(true);
                          setEquipmentLogs((prev) => [
                            ...prev,
                            {
                              id: makeId('eq'),
                              nama_alat: eqName,
                              jumlah_unit: 1,
                              status: 'BEROPERASI',
                              jam_operasi: 8,
                            },
                          ]);
                        }
                      }}
                      className={`rounded-xl px-2.5 py-1 text-[11px] font-bold transition-all cursor-pointer ${
                        isAdded
                          ? 'bg-teal-600 text-white shadow-2xs'
                          : 'bg-white text-slate-700 border border-slate-200 hover:border-teal-400 dark:bg-slate-900 dark:text-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {isAdded ? `✓ ${eqName}` : `+ ${eqName}`}
                    </button>
                  );
                })}
              </div>

              {showResourceDetail && (
                <div className="space-y-4 rounded-2xl border border-slate-200 p-4 dark:border-slate-700">
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                      Rincian Peran &amp; Jam Lembur:
                    </div>
                    {manpowerLogs.map((m, idx) => (
                      <div key={m.id} className="grid grid-cols-12 gap-2">
                        <input
                          type="text"
                          value={m.jabatan_keahlian}
                          onChange={(e) =>
                            setManpowerLogs((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, jabatan_keahlian: e.target.value } : x
                              )
                            )
                          }
                          placeholder="Peran (Mandor, Tukang Batu, Las...)"
                          className="col-span-6 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        <input
                          type="number"
                          min={0}
                          value={m.jumlah_orang}
                          onChange={(e) =>
                            setManpowerLogs((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, jumlah_orang: Number(e.target.value) || 0 } : x
                              )
                            )
                          }
                          placeholder="Orang"
                          className="col-span-2 rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        <input
                          type="number"
                          min={0}
                          step="0.5"
                          value={m.jam_lembur}
                          onChange={(e) =>
                            setManpowerLogs((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, jam_lembur: Number(e.target.value) || 0 } : x
                              )
                            )
                          }
                          placeholder="Jam Lembur"
                          className="col-span-3 rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        {manpowerLogs.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setManpowerLogs((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="col-span-1 flex items-center justify-center rounded-xl text-rose-600 hover:bg-rose-500/10 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setManpowerLogs((prev) => [
                          ...prev,
                          {
                            id: makeId('mp'),
                            jabatan_keahlian: '',
                            jumlah_orang: 1,
                            jam_normal: 8,
                            jam_lembur: 0,
                          },
                        ])
                      }
                      className="text-xs font-bold text-teal-600 hover:underline dark:text-teal-400 cursor-pointer"
                    >
                      + Tambah Baris Peran
                    </button>
                  </div>

                  <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700">
                    <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                      Peralatan Kerja Aktif:
                    </div>
                    {equipmentLogs.map((eq, idx) => (
                      <div key={eq.id} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={eq.nama_alat}
                          onChange={(e) =>
                            setEquipmentLogs((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, nama_alat: e.target.value } : x
                              )
                            )
                          }
                          placeholder="Nama alat (Genset, Scaffolding, Molen...)"
                          className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        <select
                          value={eq.status}
                          onChange={(e) =>
                            setEquipmentLogs((prev) =>
                              prev.map((x, i) =>
                                i === idx
                                  ? { ...x, status: e.target.value as DailyEquipmentStatus }
                                  : x
                              )
                            )
                          }
                          className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        >
                          {(Object.keys(EQUIPMENT_STATUS_LABEL) as DailyEquipmentStatus[]).map(
                            (st) => (
                              <option key={st} value={st}>
                                {EQUIPMENT_STATUS_LABEL[st]}
                              </option>
                            )
                          )}
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            setEquipmentLogs((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="rounded-xl p-2 text-rose-600 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setEquipmentLogs((prev) => [
                          ...prev,
                          {
                            id: makeId('eq'),
                            nama_alat: '',
                            jumlah_unit: 1,
                            status: 'BEROPERASI',
                            jam_operasi: 8,
                          },
                        ])
                      }
                      className="text-xs font-bold text-blue-600 hover:underline dark:text-blue-400 cursor-pointer"
                    >
                      + Tambah Alat Kerja
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* KARTU 3: APAKAH ADA INSIDEN ATAU HAL K3 YANG PERLU DIPERHATIKAN? */}
          {/* ================================================================ */}
          {step === 3 && !readOnly && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => {
                    setHasK3Attention(false);
                    setHseData(createDefaultHseChecklist());
                  }}
                  className={`flex flex-col items-start gap-2 rounded-2xl border-2 p-5 text-left transition-all cursor-pointer ${
                    !hasK3Attention
                      ? 'border-emerald-500 bg-emerald-50/70 shadow-sm dark:border-emerald-500 dark:bg-emerald-950/35'
                      : 'border-slate-200 bg-white hover:border-emerald-300 dark:border-slate-700 dark:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center gap-2 text-base font-extrabold text-emerald-800 dark:text-emerald-300">
                    <ShieldCheck className="h-5 w-5" />
                    <span>Tidak Ada — Aman &amp; Nihil Insiden</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    APD lengkap, pengarahan K3 berjalan, dan area kerja tertib tanpa insiden.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setHasK3Attention(true)}
                  className={`flex flex-col items-start gap-2 rounded-2xl border-2 p-5 text-left transition-all cursor-pointer ${
                    hasK3Attention
                      ? 'border-amber-500 bg-amber-50/70 shadow-sm dark:border-amber-500 dark:bg-amber-950/35'
                      : 'border-slate-200 bg-white hover:border-amber-300 dark:border-slate-700 dark:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center gap-2 text-base font-extrabold text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="h-5 w-5" />
                    <span>Ya — Ada Catatan K3 / Hampir Celaka / Insiden</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Catat temuan APD, area berbahaya, hampir celaka (near-miss), P3K, atau insiden kerja.
                  </p>
                </button>
              </div>

              {relevantPtwPermits.length > 0 && (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-3.5 text-xs dark:border-emerald-900/60 dark:bg-emerald-950/20">
                  <span className="font-bold text-emerald-800 dark:text-emerald-300">
                    Izin Kerja (PTW) Terkait dari {clientLabel}:
                  </span>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {relevantPtwPermits.map((p) => (
                      <span
                        key={p.request.id}
                        className={`rounded-lg px-2.5 py-1 font-semibold ${
                          p.isExpired
                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                            : p.request.status === 'DISETUJUI'
                            ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200'
                            : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {p.request.jenis_izin_ptw || p.request.uraian_permohonan} (
                        {p.isExpired
                          ? 'Kedaluwarsa'
                          : p.request.status === 'DISETUJUI'
                          ? 'Aktif'
                          : 'Menunggu Izin'}
                        )
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {hasK3Attention && (
                <div className="space-y-4 rounded-2xl border border-amber-300/80 bg-amber-50/40 p-4 dark:border-amber-800/70 dark:bg-amber-950/20">
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-slate-800 dark:text-slate-200">
                      Status K3 Hari Ini:
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {(Object.keys(HSE_STATUS_LABEL) as DailyHseStatus[]).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setHseData((prev) => ({ ...prev, status_k3: st }))}
                          className={`rounded-xl px-3.5 py-2 text-xs font-bold cursor-pointer ${
                            hseData.status_k3 === st
                              ? 'bg-amber-600 text-white'
                              : 'border border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {HSE_STATUS_LABEL[st]}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs">
                    {[
                      { key: 'apd_wajib_lengkap' as const, label: 'APD Wajib Lengkap Dipakai' },
                      { key: 'toolbox_meeting_done' as const, label: 'Pengarahan K3 (Toolbox) Dilakukan' },
                      { key: 'izin_kerja_ptw_aktif' as const, label: 'Izin Kerja / PTW Terpenuhi' },
                      { key: 'housekeeping_baik' as const, label: 'Kebersihan & Kerapian Area Kerja Baik' },
                    ].map((chk) => (
                      <label
                        key={chk.key}
                        className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 font-semibold dark:border-slate-700 dark:bg-slate-900 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(hseData[chk.key])}
                          onChange={(e) =>
                            setHseData((prev) => ({ ...prev, [chk.key]: e.target.checked }))
                          }
                          className="h-4 w-4 rounded text-emerald-600"
                        />
                        <span>{chk.label}</span>
                      </label>
                    ))}
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-bold text-slate-800 dark:text-slate-200">
                      Catatan Perhatian K3 / Tindak Lanjut Keselamatan:
                    </label>
                    <textarea
                      rows={2}
                      value={hseData.catatan_k3_mutu || ''}
                      onChange={(e) =>
                        setHseData((prev) => ({ ...prev, catatan_k3_mutu: e.target.value }))
                      }
                      placeholder="Contoh: Penambahan rambu batas galian dan penertiban pemakaian helm di area atap..."
                      className="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs sm:text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* KARTU 4: DOKUMENTASI FOTO & REELS (OTOMATIS 2 ARAH!) */}
          {/* ================================================================ */}
          {step === 4 && !readOnly && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50/50 p-4 dark:border-blue-800/70 dark:bg-blue-950/25">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                    <Film className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                    <span>Terhubung 2-Arah Otomatis dengan Feed &amp; Reels Proyek</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Foto Reels tanggal <strong>{reportDate}</strong> langsung terlampir otomatis (klik{' '}
                    <b>Tolak/Lepas</b> bila tidak ingin disertakan). Foto baru yang Anda unggah dari sini juga otomatis terkirim ke Reels.
                  </p>
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 rounded-2xl bg-blue-600 px-4 py-2.5 text-xs sm:text-sm font-bold text-white shadow-xs hover:bg-blue-700">
                  <Upload className="h-4 w-4" />
                  <span>{uploadingPhoto ? 'Mengunggah...' : '+ Unggah / Ambil Foto'}</span>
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

              {onPublishPhotoToReel && (
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoSendLocalPhotoToReel}
                    onChange={(e) => setAutoSendLocalPhotoToReel(e.target.checked)}
                    className="h-4 w-4 rounded text-blue-600"
                  />
                  <span>Otomatis kirim foto unggahan lokal ke Feed &amp; Reels Proyek</span>
                </label>
              )}

              {photoAttachments.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
                  <Camera className="mx-auto mb-2 h-8 w-8 text-slate-400" />
                  Belum ada foto pada tanggal {reportDate}. Anda dapat mengunggah foto di atas atau langsung klik <b>Lanjut</b>.
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                  {photoAttachments.map((ph, idx) => (
                    <div
                      key={`${ph.id}-${idx}`}
                      className="group relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800"
                    >
                      <img
                        src={signedPhotoUrls[ph.id] || ph.url}
                        alt={ph.caption}
                        className="h-32 w-full object-cover"
                      />
                      <div className="p-2 text-[11px]">
                        <div className="truncate font-semibold text-slate-800 dark:text-slate-200">
                          {ph.caption}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRejectOrDetachPhoto(ph, idx)}
                        className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-lg bg-rose-600/95 px-2 py-1 text-[10px] font-bold text-white shadow cursor-pointer hover:bg-rose-700"
                      >
                        <X className="h-3 w-3" /> Lepas
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {rejectedReelPhotos.length > 0 && (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-700 dark:bg-slate-800/50">
                  <span className="font-bold text-slate-700 dark:text-slate-300">
                    Foto Reels yang dilepas dari laporan ({rejectedReelPhotos.length}):
                  </span>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {rejectedReelPhotos.map((asset) => (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() => handleReattachRejectedReelPhoto(asset)}
                        className="inline-flex items-center gap-1 rounded-xl border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-bold text-blue-700 hover:bg-blue-50 dark:border-blue-700 dark:bg-slate-900 dark:text-blue-300 cursor-pointer"
                      >
                        + Sertakan Kembali: {asset.caption || asset.file_name || 'Foto Reel'}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* KARTU 5: GERBANG KONDISI LAPANGAN (2 ARAH HUJAN SUSULAN & PERMOHONAN KLIEN) */}
          {/* ================================================================ */}
          {step === 5 && !readOnly && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setHasSpecialConditionToday(false)}
                  className={`flex flex-col items-start gap-2 rounded-2xl border-2 p-5 text-left transition-all cursor-pointer ${
                    !hasSpecialConditionToday
                      ? 'border-emerald-500 bg-emerald-50/70 shadow-sm dark:border-emerald-500 dark:bg-emerald-950/35'
                      : 'border-slate-200 bg-white hover:border-emerald-300 dark:border-slate-700 dark:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center gap-2 text-base font-extrabold text-emerald-800 dark:text-emerald-300">
                    <CheckCircle2 className="h-5 w-5" />
                    <span>Lancar Normal</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Tidak ada kendala tambahan maupun permohonan baru ke {clientLabel}. Klik Lanjut ke Ringkasan!
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setHasSpecialConditionToday(true)}
                  className={`flex flex-col items-start gap-2 rounded-2xl border-2 p-5 text-left transition-all cursor-pointer ${
                    hasSpecialConditionToday
                      ? 'border-amber-500 bg-amber-50/70 shadow-sm dark:border-amber-500 dark:bg-amber-950/35'
                      : 'border-slate-200 bg-white hover:border-amber-300 dark:border-slate-700 dark:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center gap-2 text-base font-extrabold text-amber-800 dark:text-amber-300">
                    <CloudRain className="h-5 w-5" />
                    <span>Ada Hujan / Kendala / Permohonan ke {clientLabel}</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Tambah catatan hujan susulan, kendala lapangan, rencana besok, atau permohonan ke {clientLabel}.
                  </p>
                </button>
              </div>

              {/* Log hujan & pintasan Catat Jam Hujan Susulan selalu tampil transparan di Kartu 5 */}
              <div className="rounded-2xl border border-sky-200 bg-sky-50/50 p-3.5 text-xs dark:border-sky-800/70 dark:bg-sky-950/20">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-sky-900 dark:text-sky-200">
                    {effectiveWeatherLogs.length > 0
                      ? `Catatan Hujan / Cuaca Tanggal ${reportDate} (${effectiveWeatherLogs.length} kejadian · Henti kerja ${autoWeatherForDate.totalStopMinutes} menit)`
                      : `Belum ada catatan hujan pada ${reportDate}. Lupa mencatat hujan sebelumnya?`}
                  </div>
                  {onAddManualWeatherLog && (
                    <button
                      type="button"
                      onClick={() => setRainAdderOpen((v) => !v)}
                      className="rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-700 cursor-pointer"
                    >
                      {rainAdderOpen ? 'Tutup Form Hujan' : '+ Catat Jam Hujan Susulan'}
                    </button>
                  )}
                </div>

                {effectiveWeatherLogs.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {effectiveWeatherLogs.map((w) => (
                      <span
                        key={w.id}
                        className="rounded-lg bg-white px-2.5 py-1 font-semibold text-sky-800 border border-sky-200 dark:border-sky-800 dark:bg-slate-900 dark:text-sky-200"
                      >
                        {w.rentang_jam} · {WEATHER_CONDITION_LABEL[w.kondisi]} ({w.durasi_henti_menit} mnt)
                      </span>
                    ))}
                  </div>
                )}

                {onAddManualWeatherLog && rainAdderOpen && (
                  <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-6">
                    <input
                      type="date"
                      value={rainDateInput}
                      onChange={(e) => setRainDateInput(e.target.value)}
                      className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                    <input
                      type="time"
                      value={rainStartInput}
                      onChange={(e) => setRainStartInput(e.target.value)}
                      className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                    <input
                      type="time"
                      value={rainEndInput}
                      onChange={(e) => setRainEndInput(e.target.value)}
                      className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                    <select
                      value={rainCondInput}
                      onChange={(e) => setRainCondInput(e.target.value as DailyWeatherCondition)}
                      className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    >
                      <option value="HUJAN_RINGAN">Hujan Ringan</option>
                      <option value="HUJAN_DERAS">Hujan Deras</option>
                      <option value="ANGIN_KENCANG">Angin Kencang</option>
                    </select>
                    <select
                      value={rainImpactInput}
                      onChange={(e) => setRainImpactInput(e.target.value as DailyWeatherImpact)}
                      className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    >
                      <option value="HENTI_KERJA">Henti Kerja</option>
                      <option value="NORMAL">Tetap Jalan</option>
                    </select>
                    <button
                      type="button"
                      disabled={savingRain}
                      onClick={handleSaveRetroactiveRain}
                      className="col-span-2 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 sm:col-span-1 cursor-pointer"
                    >
                      {savingRain ? '...' : 'Simpan Hujan'}
                    </button>
                  </div>
                )}
              </div>

              {(hasSpecialConditionToday ||
                effectiveIssuesForSave.length > 0 ||
                effectiveClientReqsForSave.length > 0) && (
                <div className="space-y-4">

                  {/* 5B. KENDALA LAPANGAN */}
                  <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-700">
                    <div className="flex items-center justify-between">
                      <span className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">
                        Kendala Teknis / Lapangan ({issuesLogs.length}):
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setIssuesLogs((prev) => [
                            ...prev,
                            {
                              id: makeId('iss'),
                              area_pekerjaan: '',
                              kendala: '',
                              tindakan_korektif: '',
                              status: 'TERBUKA',
                            },
                          ])
                        }
                        className="text-xs font-bold text-amber-600 hover:underline dark:text-amber-400 cursor-pointer"
                      >
                        + Tambah Kendala
                      </button>
                    </div>
                    {issuesLogs.length > 0 && (
                      <div className="mt-2.5 space-y-2">
                        {issuesLogs.map((iss, idx) => (
                          <div key={iss.id} className="flex flex-wrap gap-2">
                            <input
                              type="text"
                              value={iss.kendala}
                              onChange={(e) =>
                                setIssuesLogs((prev) =>
                                  prev.map((x, i) =>
                                    i === idx ? { ...x, kendala: e.target.value } : x
                                  )
                                )
                              }
                              placeholder="Uraian kendala lapangan..."
                              className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                            />
                            <input
                              type="text"
                              value={iss.tindakan_korektif}
                              onChange={(e) =>
                                setIssuesLogs((prev) =>
                                  prev.map((x, i) =>
                                    i === idx ? { ...x, tindakan_korektif: e.target.value } : x
                                  )
                                )
                              }
                              placeholder="Solusi / tindak lanjut..."
                              className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setIssuesLogs((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="rounded-xl p-2 text-rose-600 hover:bg-rose-500/10 cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 5C. PERMOHONAN DUKUNGAN KLIEN (2-ARAH DENGAN TAB PERMOHONAN KLIEN) */}
                  <div className="rounded-2xl border border-purple-300/70 bg-purple-50/30 p-4 dark:border-purple-800/60 dark:bg-purple-950/20">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="flex items-center gap-1.5 text-xs sm:text-sm font-bold text-purple-950 dark:text-purple-200">
                          <Send className="h-4 w-4 text-purple-600" />
                          Permohonan Dukungan ke {clientLabel} ({clientRequests.length} terhubung 2-arah)
                        </span>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400">
                          Otomatis sinkron dengan Tab Permohonan Klien (Material Jatah Klien, Alat, PTW, Keputusan).
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setClientRequests((prev) => [
                            ...prev,
                            {
                              id: makeId('req'),
                              kategori:
                                clientShortageItems.length > 0
                                  ? 'MATERIAL_JATAH_KLIEN'
                                  : 'IZIN_KERJA_PTW',
                              boq_item_id: null,
                              uraian_permohonan: '',
                              kebutuhan_tanggal: reportDate,
                              prioritas: 'NORMAL',
                              status: 'DIAJUKAN',
                            },
                          ])
                        }
                        className="rounded-xl bg-purple-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-purple-700 cursor-pointer"
                      >
                        + Tambah Permohonan
                      </button>
                    </div>

                    {clientRequests.length > 0 && (
                      <div className="mt-3 space-y-2.5">
                        {clientRequests.map((req, idx) => (
                          <div
                            key={req.id}
                            className="space-y-2 rounded-xl border border-purple-200 bg-white p-3 dark:border-purple-800 dark:bg-slate-900"
                          >
                            {req.kategori === 'MATERIAL_JATAH_KLIEN' &&
                              clientShortageItems.length > 0 && (
                                <select
                                  value={req.boq_item_id || ''}
                                  onChange={(e) => {
                                    const picked = clientShortageItems.find(
                                      (s) => s.boqItemId === e.target.value
                                    );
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
                                  className="w-full rounded-xl border border-indigo-300 bg-indigo-50/60 px-3 py-1.5 text-xs dark:border-indigo-700 dark:bg-slate-800 dark:text-white"
                                >
                                  <option value="">
                                    Pilih cepat Material Jatah {clientLabel} yang belum tiba (
                                    {clientShortageItems.length} item)...
                                  </option>
                                  {clientShortageItems.map((s) => (
                                    <option key={s.boqItemId} value={s.boqItemId}>
                                      [{s.kodeBoq}] {s.namaBarang} — sisa {s.sisaBelumTiba}{' '}
                                      {s.satuan}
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
                                      i === idx
                                        ? {
                                            ...x,
                                            kategori: e.target
                                              .value as DailyClientRequestCategory,
                                          }
                                        : x
                                    )
                                  )
                                }
                                className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs sm:col-span-4 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                              >
                                {(
                                  Object.keys(
                                    CLIENT_REQUEST_CATEGORY_LABEL
                                  ) as DailyClientRequestCategory[]
                                ).map((k) => (
                                  <option key={k} value={k}>
                                    {CLIENT_REQUEST_CATEGORY_LABEL[k]}
                                  </option>
                                ))}
                              </select>
                              <input
                                type="text"
                                value={req.uraian_permohonan}
                                onChange={(e) =>
                                  setClientRequests((prev) =>
                                    prev.map((x, i) =>
                                      i === idx
                                        ? { ...x, uraian_permohonan: e.target.value }
                                        : x
                                    )
                                  )
                                }
                                placeholder="Uraian permohonan dukungan..."
                                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:col-span-5 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                              />
                              <select
                                value={req.prioritas}
                                onChange={(e) =>
                                  setClientRequests((prev) =>
                                    prev.map((x, i) =>
                                      i === idx
                                        ? {
                                            ...x,
                                            prioritas: e.target.value as 'NORMAL' | 'MENDESAK',
                                          }
                                        : x
                                    )
                                  )
                                }
                                className="rounded-xl border border-slate-300 bg-white px-2 py-2 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                              >
                                <option value="NORMAL">Normal</option>
                                <option value="MENDESAK">Mendesak</option>
                              </select>
                              <button
                                type="button"
                                onClick={() =>
                                  setClientRequests((prev) => prev.filter((_, i) => i !== idx))
                                }
                                title="Lepas dari laporan ini"
                                className="flex items-center justify-center rounded-xl bg-rose-500/10 p-2 text-rose-600 sm:col-span-1 cursor-pointer"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>

                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                              <input
                                type="text"
                                value={req.spesifikasi_jumlah || ''}
                                onChange={(e) =>
                                  setClientRequests((prev) =>
                                    prev.map((x, i) =>
                                      i === idx
                                        ? { ...x, spesifikasi_jumlah: e.target.value }
                                        : x
                                    )
                                  )
                                }
                                placeholder="Spesifikasi / jumlah / lokasi (opsional)..."
                                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs sm:col-span-5 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                              />
                              <input
                                type="date"
                                value={req.kebutuhan_tanggal || reportDate}
                                onChange={(e) =>
                                  setClientRequests((prev) =>
                                    prev.map((x, i) =>
                                      i === idx
                                        ? { ...x, kebutuhan_tanggal: e.target.value }
                                        : x
                                    )
                                  )
                                }
                                title="Tanggal target dibutuhkan"
                                className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs sm:col-span-3 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                              />
                              {req.kategori === 'IZIN_KERJA_PTW' && (
                                <select
                                  value={req.jenis_izin_ptw || PTW_PERMIT_TYPES[0]}
                                  onChange={(e) =>
                                    setClientRequests((prev) =>
                                      prev.map((x, i) =>
                                        i === idx
                                          ? { ...x, jenis_izin_ptw: e.target.value }
                                          : x
                                      )
                                    )
                                  }
                                  className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs sm:col-span-4 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                                >
                                  {PTW_PERMIT_TYPES.map((ptw) => (
                                    <option key={ptw} value={ptw}>
                                      {ptw}
                                    </option>
                                  ))}
                                </select>
                              )}
                              {req.kategori === 'PEMINJAMAN_ALAT' && (
                                <input
                                  type="date"
                                  value={req.tanggal_rencana_kembali || ''}
                                  onChange={(e) =>
                                    setClientRequests((prev) =>
                                      prev.map((x, i) =>
                                        i === idx
                                          ? { ...x, tanggal_rencana_kembali: e.target.value }
                                          : x
                                      )
                                    )
                                  }
                                  title="Rencana tanggal pengembalian alat"
                                  className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs sm:col-span-4 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                                />
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {openProjectClientRequests.length > 0 && (
                      <div className="mt-3 rounded-xl border border-purple-200/70 bg-white/80 p-2.5 text-[11px] dark:border-purple-800/60 dark:bg-slate-900/70">
                        <div className="font-bold text-purple-800 dark:text-purple-300">
                          Permohonan Aktif Saat Ini di Tab Permohonan Klien ({openProjectClientRequests.length}):
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {openProjectClientRequests.slice(0, 5).map((op) => (
                            <span
                              key={op.request.id}
                              className="rounded-lg bg-purple-500/10 px-2 py-0.5 font-medium text-purple-900 dark:text-purple-200"
                            >
                              {op.request.uraian_permohonan} ({getClientRequestStatusLabel(op.request)})
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Rencana Kerja Operasional Esok Hari — Selalu tersedia meski hari ini Lancar Normal */}
              <div className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4 dark:border-indigo-800/70 dark:bg-indigo-950/20 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs sm:text-sm font-bold text-indigo-950 dark:text-indigo-100">
                      Rencana Kerja Operasional Esok Hari ({effectiveNextPlanForSave.length}):
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      Klik saran pekerjaan lanjutan di bawah atau tambah rencana manual agar Bagian 8 laporan terisi otomatis.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setNextDayPlan((prev) => [
                        ...prev,
                        {
                          id: makeId('np'),
                          area_zona: 'Area Proyek',
                          rencana_pekerjaan: '',
                          target_output: '',
                          kebutuhan_sumber_daya: '',
                        },
                      ])
                    }
                    className="rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 cursor-pointer"
                  >
                    + Tambah Rencana Besok
                  </button>
                </div>

                {/* Smart-Suggestion dari pekerjaan berjalan hari ini (< 100%) */}
                {(() => {
                  const ongoingSuggestions = workItems
                    .filter((w) => w.uraian_pekerjaan.trim() !== '' && w.progress_persen < 100)
                    .slice(0, 6);
                  if (ongoingSuggestions.length === 0) return null;
                  return (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 mr-1">
                        Saran Lanjutan:
                      </span>
                      {ongoingSuggestions.map((w) => {
                        const planText = `Lanjutkan ${w.uraian_pekerjaan.trim()}`;
                        const isPicked = nextDayPlan.some(
                          (np) => np.rencana_pekerjaan.trim().toLowerCase() === planText.toLowerCase()
                        );
                        return (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => {
                              if (isPicked) {
                                setNextDayPlan((prev) =>
                                  prev.filter((np) => np.rencana_pekerjaan.trim().toLowerCase() !== planText.toLowerCase())
                                );
                              } else {
                                setNextDayPlan((prev) => [
                                  ...prev,
                                  {
                                    id: makeId('np'),
                                    area_zona: w.area_zona || 'Area Proyek',
                                    rencana_pekerjaan: planText,
                                    target_output: `Target lanjutan (> ${w.progress_persen}%)`,
                                    kebutuhan_sumber_daya: `${manpowerTotals.totalWorkers || 1} personel`,
                                  },
                                ]);
                              }
                            }}
                            className={`rounded-xl px-2.5 py-1 text-[11px] font-bold transition-all cursor-pointer max-w-[260px] truncate ${
                              isPicked
                                ? 'bg-indigo-600 text-white shadow-2xs'
                                : 'bg-white text-indigo-800 border border-indigo-200 hover:border-indigo-400 dark:bg-slate-900 dark:text-indigo-200 dark:border-indigo-800'
                            }`}
                            title={planText}
                          >
                            {isPicked ? `✓ ${planText}` : `+ ${planText}`}
                          </button>
                        );
                      })}
                    </div>
                  );
                })()}

                {nextDayPlan.length > 0 && (
                  <div className="space-y-2">
                    {nextDayPlan.map((np, idx) => (
                      <div
                        key={np.id}
                        className="grid grid-cols-1 gap-2 sm:grid-cols-12 rounded-xl border border-indigo-200/80 bg-white p-2.5 dark:border-indigo-800/60 dark:bg-slate-900"
                      >
                        <input
                          type="text"
                          value={np.area_zona}
                          onChange={(e) =>
                            setNextDayPlan((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, area_zona: e.target.value } : x))
                            )
                          }
                          placeholder="Area / Zona"
                          className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs sm:col-span-3 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                        <input
                          type="text"
                          value={np.rencana_pekerjaan}
                          onChange={(e) =>
                            setNextDayPlan((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, rencana_pekerjaan: e.target.value } : x))
                            )
                          }
                          placeholder="Rencana pekerjaan esok hari..."
                          className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs sm:col-span-4 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                        <input
                          type="text"
                          value={np.target_output}
                          onChange={(e) =>
                            setNextDayPlan((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, target_output: e.target.value } : x))
                            )
                          }
                          placeholder="Target output"
                          className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                        <div className="flex items-center gap-1.5 sm:col-span-3">
                          <input
                            type="text"
                            value={np.kebutuhan_sumber_daya}
                            onChange={(e) =>
                              setNextDayPlan((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, kebutuhan_sumber_daya: e.target.value } : x))
                              )
                            }
                            placeholder="Sumber daya"
                            className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                          />
                          <button
                            type="button"
                            onClick={() => setNextDayPlan((prev) => prev.filter((_, i) => i !== idx))}
                            className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-500/10 cursor-pointer shrink-0"
                            title="Hapus baris rencana"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================================================================ */}
          {/* KARTU 6 (ATAU MODE BACA / TINJAUAN KLIEN): RINGKASAN & KONFIRMASI YA/TIDAK */}
          {/* ================================================================ */}
          {(step === 6 || readOnly) && (
            <div className="space-y-4">
              {/* Ringkasan Angka Cepat */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-700 dark:bg-slate-800/60">
                  <div className="text-[11px] font-semibold text-slate-500">Pekerjaan Aktif</div>
                  <div className="mt-1 text-lg font-extrabold text-slate-900 dark:text-white">
                    {validWorkCount} Pos
                  </div>
                  {effectiveNextPlanForSave.length > 0 && (
                    <div className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">
                      +{effectiveNextPlanForSave.length} Rencana Besok
                    </div>
                  )}
                </div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-700 dark:bg-slate-800/60">
                  <div className="text-[11px] font-semibold text-slate-500">Tenaga Kerja</div>
                  <div className="mt-1 text-lg font-extrabold text-slate-900 dark:text-white">
                    {manpowerTotals.totalWorkers} Orang
                  </div>
                  {equipmentLogs.filter((e) => e.nama_alat.trim() !== '').length > 0 && (
                    <div className="text-[10px] font-semibold text-teal-600 dark:text-teal-400">
                      +{equipmentLogs.filter((e) => e.nama_alat.trim() !== '').length} Alat Kerja
                    </div>
                  )}
                </div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-700 dark:bg-slate-800/60">
                  <div className="text-[11px] font-semibold text-slate-500">Status K3</div>
                  <div className="mt-1 text-sm font-extrabold text-emerald-700 dark:text-emerald-400">
                    {HSE_STATUS_LABEL[hseData.status_k3]}
                  </div>
                </div>
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3.5 dark:border-emerald-800/70 dark:bg-emerald-950/25">
                  <div className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                    Capaian Kurva "S"
                  </div>
                  <div className="mt-1 font-mono text-lg font-extrabold text-emerald-700 dark:text-emerald-300">
                    {displayedCumPct.toFixed(2)}%
                  </div>
                </div>
              </div>

              {/* Ringkasan Eksekutif Otomatis */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 text-xs sm:text-sm dark:border-slate-700 dark:bg-slate-800/60">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="font-bold text-slate-700 dark:text-slate-200">
                    Ringkasan Laporan Harian:
                  </span>
                  {!readOnly && executiveSummary.trim() !== '' && (
                    <button
                      type="button"
                      onClick={() => setExecutiveSummary('')}
                      className="inline-flex items-center gap-1 text-xs font-bold text-blue-600 dark:text-blue-400 cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3" /> Gunakan Ringkasan Otomatis
                    </button>
                  )}
                </div>
                {!readOnly ? (
                  <textarea
                    rows={3}
                    value={executiveSummary || autoSummaryPreview}
                    onChange={(e) => setExecutiveSummary(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs sm:text-sm text-slate-800 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                  />
                ) : (
                  <p className="leading-relaxed text-slate-700 dark:text-slate-200">
                    {executiveSummary.trim() || autoSummaryPreview}
                  </p>
                )}
              </div>

              {/* Catatan Alasan Koreksi Pihak Lebih Tinggi (bila sedang mode koreksi atasan) */}
              {!readOnly && correctionAccess.isHigherCorrection && (
                <div className="rounded-2xl border border-indigo-300 bg-indigo-50/60 p-4 dark:border-indigo-800 dark:bg-indigo-950/30">
                  <label className="mb-1.5 block text-xs sm:text-sm font-bold text-indigo-950 dark:text-indigo-200">
                    Catatan Koreksi {formatRoleLabel(activeRole)} (mengunci perubahan dari jabatan di bawah Anda):
                  </label>
                  <input
                    type="text"
                    value={correctionNote}
                    onChange={(e) => setCorrectionNote(e.target.value)}
                    placeholder={`Contoh: Penyesuaian capaian fisik lapangan hasil pemeriksaan ${formatRoleLabel(activeRole)}...`}
                    className="w-full rounded-xl border border-indigo-300 bg-white px-3.5 py-2.5 text-xs sm:text-sm dark:border-indigo-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
              )}

              {/* Daftar Pekerjaan pada Mode Baca / Tinjauan */}
              {validWorkCount > 0 && (
                <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-700">
                  <div className="mb-2 text-xs sm:text-sm font-bold text-slate-800 dark:text-white">
                    Rincian Pekerjaan Tercatat ({validWorkCount} pos):
                  </div>
                  <div className="divide-y divide-slate-100 text-xs sm:text-sm dark:divide-slate-800">
                    {workItems
                      .filter((w) => w.uraian_pekerjaan.trim() !== '')
                      .map((w) => (
                        <div key={w.id} className="flex items-center justify-between gap-3 py-2">
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {w.uraian_pekerjaan}
                          </span>
                          <span className="shrink-0 rounded-lg bg-slate-100 px-2.5 py-0.5 font-mono text-xs font-bold text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                            {Number(w.progress_persen || 0).toFixed(
                              Number(w.progress_persen || 0) % 1 === 0 ? 0 : 1
                            )}
                            % · {WORK_STATUS_LABEL[w.status]}
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {/* ============================================================ */}
              {/* PANEL MITIGASI ADIL UNTUK KLIEN (SEPAKAT / ESTIMASI KLIEN) */}
              {/* ============================================================ */}
              {isClientRole && activeEditingReport && !activeEditingReport.is_batal && onSubmitClientReview && (
                <div className="space-y-4 rounded-3xl border-2 border-purple-400/60 bg-purple-50/40 p-5 dark:border-purple-700 dark:bg-purple-950/25">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="flex items-center gap-2 text-sm sm:text-base font-extrabold text-purple-950 dark:text-purple-100">
                        <Scale className="h-5 w-5 text-purple-600 dark:text-purple-400" />
                        <span>Tinjauan &amp; Mitigasi Penilaian Lapangan ({clientLabel})</span>
                      </h4>
                      <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                        Bila cara pandang persentase lapangan berbeda, Anda dapat mencatat penilaian versi {clientLabel} tanpa menghapus klaim Kontraktor. Sistem otomatis menghitung <b>Zona Sepakat Bersama</b>.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setClientReviewOpen((v) => !v)}
                      className="rounded-xl border border-purple-300 bg-white px-3.5 py-2 text-xs font-bold text-purple-800 hover:bg-purple-100 dark:border-purple-700 dark:bg-slate-900 dark:text-purple-200 cursor-pointer"
                    >
                      {clientReviewOpen
                        ? 'Tutup Rincian Estimasi'
                        : '⚖️ Beri Catatan / Estimasi Versi Klien'}
                    </button>
                  </div>

                  {mitigationSummary.hasAnyClientReview && (
                    <div className="grid grid-cols-3 gap-2 rounded-2xl bg-white/90 p-3 text-center text-xs dark:bg-slate-900/80">
                      <div>
                        <div className="text-slate-500">Klaim Kontraktor</div>
                        <div className="font-mono text-sm font-extrabold text-blue-700 dark:text-blue-300">
                          {mitigationSummary.contractorCumPct.toFixed(2)}%
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Penilaian {clientLabel}</div>
                        <div className="font-mono text-sm font-extrabold text-purple-700 dark:text-purple-300">
                          {mitigationSummary.clientCumPct.toFixed(2)}%
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Zona Sepakat Aman</div>
                        <div className="font-mono text-sm font-extrabold text-emerald-700 dark:text-emerald-300">
                          {mitigationSummary.agreedSafeCumPct.toFixed(2)}%
                        </div>
                      </div>
                    </div>
                  )}

                  {clientReviewOpen && projectSchedule && (
                    <div className="space-y-3">
                      {projectSchedule.items
                        .filter(
                          (it) =>
                            Number(it.actual_pct || 0) > 0 ||
                            (clientWbsDraft[it.wbs_code]?.pct || 0) > 0 ||
                            Boolean(scheduleEval && it.start_week <= Math.max(1, scheduleEval.currentWeek))
                        )
                        .map((wbs) => {
                          const stepGrid = buildWbsScheduleStepTicks(wbs);
                          const curClient = clientWbsDraft[wbs.wbs_code] || {
                            pct: Number(wbs.actual_pct || 0),
                            note: '',
                          };
                          return (
                            <div
                              key={wbs.id}
                              className="rounded-2xl border border-purple-200 bg-white p-3.5 dark:border-purple-800 dark:bg-slate-900"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                                    {wbs.wbs_code} — {wbs.name}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    Klaim Kontraktor: <strong>{Number(wbs.actual_pct || 0).toFixed(1)}%</strong> · Zona Sepakat:{' '}
                                    <strong className="text-emerald-600">
                                      {Math.min(Number(wbs.actual_pct || 0), curClient.pct).toFixed(1)}%
                                    </strong>
                                  </div>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const nextPct = stepWbsPctByHalfSchedule(wbs, curClient.pct, -1);
                                      setClientWbsDraft((p) => ({
                                        ...p,
                                        [wbs.wbs_code]: { ...curClient, pct: nextPct },
                                      }));
                                    }}
                                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 text-sm font-bold dark:border-slate-700 cursor-pointer"
                                  >
                                    −
                                  </button>
                                  <span className="min-w-[64px] text-center font-mono text-sm font-extrabold text-purple-700 dark:text-purple-300">
                                    {curClient.pct.toFixed(curClient.pct % 1 === 0 ? 0 : 1)}%
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const nextPct = stepWbsPctByHalfSchedule(wbs, curClient.pct, 1);
                                      setClientWbsDraft((p) => ({
                                        ...p,
                                        [wbs.wbs_code]: { ...curClient, pct: nextPct },
                                      }));
                                    }}
                                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 text-sm font-bold dark:border-slate-700 cursor-pointer"
                                  >
                                    +
                                  </button>
                                </div>
                              </div>
                              {stepGrid.ticks.length <= 17 && (
                                <div className="mt-2 flex flex-wrap gap-1">
                                  {stepGrid.ticks.map((t) => (
                                    <button
                                      key={t.pct}
                                      type="button"
                                      onClick={() =>
                                        setClientWbsDraft((p) => ({
                                          ...p,
                                          [wbs.wbs_code]: { ...curClient, pct: t.pct },
                                        }))
                                      }
                                      className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold cursor-pointer ${
                                        Math.abs(curClient.pct - t.pct) < 0.2
                                          ? 'bg-purple-600 text-white'
                                          : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                      }`}
                                    >
                                      {t.pct % 1 === 0 ? t.pct.toFixed(0) : t.pct.toFixed(1)}%
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}

                      <input
                        type="text"
                        value={clientReviewNote}
                        onChange={(e) => setClientReviewNote(e.target.value)}
                        placeholder={`Catatan tinjauan lapangan ${clientLabel} (mis. bagian belakang masih tahap perapian)...`}
                        className="w-full rounded-xl border border-purple-300 bg-white px-3.5 py-2.5 text-xs sm:text-sm dark:border-purple-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                  )}

                  {confirmClientSubmit ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-purple-500 bg-white p-4 dark:bg-slate-900">
                      <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                        Konfirmasi simpan penilaian {clientLabel} (
                        {confirmClientSubmit === 'SEPAKAT'
                          ? 'Sepakat Penuh'
                          : 'Simpan Estimasi Berdampingan'}
                        )?
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmClientSubmit(null)}
                          className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          TIDAK
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleExecuteClientReview(confirmClientSubmit)}
                          className="rounded-xl bg-purple-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-purple-700 disabled:opacity-50 cursor-pointer"
                        >
                          {saving ? 'Menyimpan...' : 'YA, Simpan'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2.5">
                      <button
                        type="button"
                        onClick={() => setConfirmClientSubmit('SEPAKAT')}
                        className="rounded-2xl bg-emerald-600 px-4 py-2.5 text-xs sm:text-sm font-extrabold text-white hover:bg-emerald-700 cursor-pointer"
                      >
                        ✓ Sepakat Sesuai Lapangan
                      </button>
                      {clientReviewOpen && (
                        <button
                          type="button"
                          onClick={() => setConfirmClientSubmit('BEDA_PANDANG')}
                          className="rounded-2xl bg-purple-600 px-4 py-2.5 text-xs sm:text-sm font-extrabold text-white hover:bg-purple-700 cursor-pointer"
                        >
                          ⚖️ Simpan Estimasi Versi {clientLabel}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* ============================================================ */}
              {/* KONFIRMASI AKHIR EKSPLISIT YA / TIDAK SEBELUM TERBITKAN */}
              {/* ============================================================ */}
              {!readOnly && confirmFinalOpen && (
                <div className="rounded-3xl border-2 border-emerald-500 bg-emerald-50/90 p-5 shadow-md dark:border-emerald-500 dark:bg-emerald-950/50">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-sm sm:text-base font-extrabold text-emerald-950 dark:text-emerald-100">
                        Apakah Anda yakin ingin menerbitkan &amp; memberlakukan laporan ini sekarang?
                      </div>
                      <p className="mt-0.5 text-xs text-emerald-800 dark:text-emerald-300">
                        Laporan langsung berlaku aktif pada Kurva "S" ({liveProjectedSchedule.projectedCumPct.toFixed(2)}%) tanpa antrean birokrasi persetujuan.
                      </p>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setConfirmFinalOpen(false)}
                        className="rounded-2xl border border-slate-300 bg-white px-5 py-2.5 text-xs sm:text-sm font-extrabold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
                      >
                        TIDAK, Periksa Lagi
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleExecuteFinalSave}
                        className="rounded-2xl bg-emerald-600 px-5 py-2.5 text-xs sm:text-sm font-extrabold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                      >
                        {saving ? 'Menyimpan...' : 'YA, Terbitkan Sekarang'}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ================================================================ */}
        {/* FOOTER NAVIGASI ANTAR KARTU */}
        {/* ================================================================ */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5 sm:px-7 dark:border-slate-800 dark:bg-slate-900">
          {!readOnly && step > 1 ? (
            <button
              type="button"
              onClick={() => {
                setConfirmFinalOpen(false);
                setStep((s) => Math.max(1, s - 1));
              }}
              className="inline-flex items-center gap-1.5 rounded-2xl border border-slate-300 bg-white px-4 py-2 text-xs sm:text-sm font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" /> Kartu Sebelumnya
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="rounded-2xl border border-slate-300 bg-white px-4 py-2 text-xs sm:text-sm font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
            >
              Tutup
            </button>
          )}

          {!readOnly && step < TOTAL_STEPS && (
            <button
              type="button"
              onClick={() => setStep((s) => Math.min(TOTAL_STEPS, s + 1))}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-blue-600 px-5 py-2.5 text-xs sm:text-sm font-extrabold text-white shadow-sm hover:bg-blue-700 cursor-pointer"
            >
              <span>Lanjut ke Kartu {step + 1}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          )}

          {!readOnly && step === TOTAL_STEPS && !confirmFinalOpen && (
            <button
              type="button"
              disabled={saving}
              onClick={() => setConfirmFinalOpen(true)}
              className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-6 py-2.5 text-xs sm:text-sm font-extrabold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>
                {correctionAccess.isHigherCorrection
                  ? `Simpan Koreksi ${formatRoleLabel(activeRole)}`
                  : activeEditingReport
                  ? 'Simpan Pembaruan Laporan'
                  : 'Terbitkan Laporan'}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
