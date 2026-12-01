import React, { useMemo, useState } from 'react';
import {
  X,
  Plus,
  Trash2,
  Sparkles,
  Package,
  ShieldCheck,
  CloudSun,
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
  SlidersHorizontal,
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
  DailyWeatherEntry,
  DailyWorkItem,
  DailyWorkStatus,
  ItemBarang,
  MutasiBarang,
  PhysicalMaterialItem,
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
  collectActiveLoanedClientEquipment,
  collectRelevantPtwPermits,
  computeManpowerTotals,
  createDefaultHseChecklist,
  deriveOverallStatusFromFacts,
  extractClientSuppliedShortageItems,
  extractDailyMaterialSummary,
  generateDailyReportNo,
  getClientRequestStatusLabel,
  suggestNextDayNumber,
} from '../lib/dailyProgressEngine';
import { uploadReceiptFile } from '../lib/receiptStorage';
import { generateDailyProgressPDF } from '../lib/dailyProgressPdf';

interface DailyProgressModalProps {
  existingReports: DailyProgressReport[];
  editingReport: DailyProgressReport | null;
  readOnly: boolean;
  canAssess: boolean;
  items: ItemBarang[];
  physicalMaterials: PhysicalMaterialItem[];
  stockMutations: MutasiBarang[];
  branding: TenantBranding;
  activeProjectId: string;
  actorName: string;
  onClose: () => void;
  onSave: (
    payload: Omit<DailyProgressReport, 'id' | 'project_id' | 'workspace_id' | 'created_at' | 'updated_at'> & {
      id?: string;
    }
  ) => Promise<{ success: boolean; message: string }>;
}

const makeId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

export const DailyProgressModal: React.FC<DailyProgressModalProps> = ({
  existingReports,
  editingReport,
  readOnly,
  canAssess,
  items,
  physicalMaterials,
  stockMutations,
  branding,
  activeProjectId,
  actorName,
  onClose,
  onSave,
}) => {
  const todayStr = new Date().toISOString().slice(0, 10);
  const latestPrevious = useMemo(
    () =>
      existingReports
        .filter((r) => !r.is_batal && (!editingReport || r.id !== editingReport.id))
        .sort((a, b) => (b.report_date || '').localeCompare(a.report_date || ''))[0] || null,
    [existingReports, editingReport]
  );

  // Data inti laporan (nomor referensi, hari ke-, dan lokasi diisi otomatis oleh sistem)
  const [reportDate, setReportDate] = useState(editingReport?.report_date || todayStr);
  const [reportNo, setReportNo] = useState(
    editingReport?.report_no || generateDailyReportNo(existingReports, todayStr, branding.projectCode)
  );
  const [dayNumber, setDayNumber] = useState<number>(
    editingReport?.day_number ?? suggestNextDayNumber(existingReports)
  );
  const [location, setLocation] = useState(editingReport?.location || branding.projectName || '');
  const [overallStatusOverride, setOverallStatusOverride] = useState<DailyOverallStatus | null>(
    canAssess && editingReport?.overall_status ? editingReport.overall_status : null
  );
  const [executiveSummary, setExecutiveSummary] = useState(editingReport?.executive_summary || '');

  const [workItems, setWorkItems] = useState<DailyWorkItem[]>(
    editingReport?.work_items?.length
      ? editingReport.work_items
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

  const [equipmentLogs, setEquipmentLogs] = useState<DailyEquipmentEntry[]>(
    editingReport?.equipment_logs || []
  );
  const [issuesLogs, setIssuesLogs] = useState<DailyIssueEntry[]>(editingReport?.issues_logs || []);
  const [hseData, setHseData] = useState<DailyHseChecklist>(
    editingReport?.hse_data && Object.keys(editingReport.hse_data).length > 0
      ? { ...createDefaultHseChecklist(), ...editingReport.hse_data }
      : createDefaultHseChecklist()
  );
  const [weatherLogs, setWeatherLogs] = useState<DailyWeatherEntry[]>(
    editingReport?.weather_logs?.length
      ? editingReport.weather_logs
      : [
          {
            id: makeId('wx'),
            rentang_jam: '07:00 - 17:00',
            kondisi: 'CERAH',
            dampak: 'NORMAL',
            durasi_henti_menit: 0,
          },
        ]
  );
  const [nextDayPlan, setNextDayPlan] = useState<DailyNextPlanItem[]>(
    editingReport?.next_day_plan || []
  );
  const [clientRequests, setClientRequests] = useState<DailyClientRequest[]>(
    editingReport?.client_requests || []
  );
  const [photoAttachments, setPhotoAttachments] = useState<DailyPhotoAttachment[]>(
    editingReport?.photo_attachments || []
  );

  const derivedOverallStatus = useMemo(
    () =>
      deriveOverallStatusFromFacts({
        workItems,
        issuesLogs,
        hseStatus: hseData.status_k3,
        weatherLogs,
      }),
    [workItems, issuesLogs, hseData.status_k3, weatherLogs]
  );
  const overallStatus: DailyOverallStatus =
    canAssess && overallStatusOverride ? overallStatusOverride : derivedOverallStatus;

  // Progressive Disclosure: bagian tambahan HANYA terbuka jika memang ada datanya atau diklik user!
  const [openClientReqSection, setOpenClientReqSection] = useState(
    Boolean(editingReport?.client_requests?.length)
  );
  const [openPlanSection, setOpenPlanSection] = useState(
    Boolean(editingReport?.next_day_plan?.length)
  );
  const [openFieldConditionSection, setOpenFieldConditionSection] = useState(
    Boolean(
      editingReport?.issues_logs?.length ||
        (editingReport?.overall_status && editingReport.overall_status !== 'LANCAR') ||
        (editingReport?.hse_data?.status_k3 && editingReport.hse_data.status_k3 !== 'NIHIL_KECELAKAAN')
    )
  );
  const [openResourceDetailSection, setOpenResourceDetailSection] = useState(
    Boolean((editingReport?.manpower_logs?.length || 0) > 1 || editingReport?.equipment_logs?.length)
  );
  const [openDocMetaSection, setOpenDocMetaSection] = useState(Boolean(readOnly));

  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const clientLabel = (branding.clientName || 'Klien').trim();

  // Integrasi Otomatis Latar Belakang (tanpa input ganda!)
  const dailyMaterialSummary = useMemo(
    () => extractDailyMaterialSummary(stockMutations, reportDate, clientLabel),
    [stockMutations, reportDate, clientLabel]
  );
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

  // Ringkasan eksekutif otomatis bila user tidak menulis manual
  const autoSummaryPreview = useMemo(
    () =>
      buildAutoExecutiveSummary({
        reportDate,
        projectName: branding.projectName,
        overallStatus,
        workItems,
        totalWorkers: manpowerTotals.totalWorkers,
        issuesCount: issuesLogs.filter((x) => x.kendala.trim()).length,
        hseStatus: hseData.status_k3,
        clientRequestsCount: clientRequests.filter((x) => x.uraian_permohonan.trim()).length,
      }),
    [reportDate, branding.projectName, overallStatus, workItems, manpowerTotals.totalWorkers, issuesLogs, hseData.status_k3, clientRequests]
  );

  const handleDateChange = (nextDate: string) => {
    setReportDate(nextDate);
    if (!editingReport) {
      setReportNo(generateDailyReportNo(existingReports, nextDate, branding.projectCode));
    }
  };

  const handleApplyCarryOver = () => {
    if (!latestPrevious) return;
    const { suggestedWorkItems, carryOverWorkPlans, carryOverClientRequests } =
      carryOverOpenItemsFromPreviousReport(latestPrevious);

    let addedCount = 0;
    if (suggestedWorkItems.length > 0) {
      setWorkItems((prev) => [...prev.filter((w) => w.uraian_pekerjaan.trim() !== ''), ...suggestedWorkItems]);
      addedCount += suggestedWorkItems.length;
    }
    if (carryOverWorkPlans.length > 0) {
      setNextDayPlan((prev) => [...prev, ...carryOverWorkPlans]);
      setOpenPlanSection(true);
      addedCount += carryOverWorkPlans.length;
    }
    if (carryOverClientRequests.length > 0) {
      setClientRequests((prev) => [...prev, ...carryOverClientRequests]);
      setOpenClientReqSection(true);
      addedCount += carryOverClientRequests.length;
    }
    setFeedback({
      type: 'ok',
      text:
        addedCount > 0
          ? `Berhasil menarik ${addedCount} item lanjutan dari laporan ${latestPrevious.report_no}.`
          : `Tidak ada pekerjaan tertunda atau permohonan terbuka dari laporan kemarin.`,
    });
  };

  const handlePullLoanedEquipment = () => {
    if (activeLoanedEquipment.length === 0) return;
    setOpenResourceDetailSection(true);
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
          keterangan: `Pinjaman ${clientLabel}${
            item.request.tanggal_rencana_kembali
              ? ` · Kembali ${item.request.tanggal_rencana_kembali}`
              : ''
          }`,
        });
      }
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });
    setFeedback({
      type: 'ok',
      text: `Alat pinjaman aktif dari ${clientLabel} dimasukkan ke Log Peralatan hari ini.`,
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
      setFeedback({ type: 'err', text: err?.message || 'Gagal mengunggah foto dokumentasi.' });
    } finally {
      setUploadingPhoto(false);
      e.target.value = '';
    }
  };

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
    issues_logs: issuesLogs.filter((is) => is.kendala.trim() !== ''),
    hse_data: hseData,
    weather_logs: weatherLogs.filter((wx) => wx.rentang_jam.trim() !== ''),
    next_day_plan: nextDayPlan.filter((np) => np.rencana_pekerjaan.trim() !== ''),
    photo_attachments: photoAttachments,
    client_requests: clientRequests.filter((cr) => cr.uraian_permohonan.trim() !== ''),
    status_dokumen: editingReport?.status_dokumen || 'DITERBITKAN',
    created_by_name: editingReport?.created_by_name || actorName,
    diperiksa_oleh: editingReport?.diperiksa_oleh,
    disetujui_oleh: editingReport?.disetujui_oleh,
    mengetahui_oleh: editingReport?.mengetahui_oleh,
    client_acknowledged_by: editingReport?.client_acknowledged_by,
    tte_qr_code: editingReport?.tte_qr_code,
  });

  const handleSubmit = async () => {
    if (readOnly) return;
    const draft = buildCurrentDraft();
    if (draft.work_items.length === 0 && !executiveSummary.trim()) {
      setFeedback({ type: 'err', text: 'Isi minimal 1 uraian pekerjaan yang dilakukan hari ini.' });
      return;
    }
    setSaving(true);
    setFeedback(null);
    const res = await onSave({ ...draft, id: editingReport?.id });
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
        { printedBy: actorName }
      );
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-3 sm:p-5">
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Header Ringkas */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {readOnly
                ? `Laporan Harian · ${reportDate}`
                : editingReport
                ? `Ubah Laporan Harian · ${reportDate}`
                : `Buat Laporan Harian · Hari ke-${dayNumber}`}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {branding.projectName} · Klien: {clientLabel}
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            {!readOnly && !editingReport && latestPrevious && (
              <button
                type="button"
                onClick={handleApplyCarryOver}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Lanjutan Kemarin
              </button>
            )}
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={exportingPdf}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
            >
              <FileDown className="h-3.5 w-3.5" />
              {exportingPdf ? 'Menyiapkan...' : 'PDF'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800"
              aria-label="Tutup"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* 1 Layar Mengalir (Tanpa 5 Tab Rumit) */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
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

          {/* Baris Cepat: Tanggal & Kondisi Lapangan */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-800/50">
            <div className="flex items-center gap-2">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Tanggal:</label>
              <input
                type="date"
                disabled={readOnly}
                value={reportDate}
                onChange={(e) => handleDateChange(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
              />
            </div>

            {canAssess && !readOnly ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500">Penilaian Pengawas:</span>
                {(['LANCAR', 'ADA_HAMBATAN', 'KRITIS'] as DailyOverallStatus[]).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => {
                      setOverallStatusOverride(st);
                      if (st !== 'LANCAR') setOpenFieldConditionSection(true);
                    }}
                    className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                      overallStatus === st
                        ? st === 'LANCAR'
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : st === 'ADA_HAMBATAN'
                          ? 'border-amber-600 bg-amber-600 text-white'
                          : 'border-rose-600 bg-rose-600 text-white'
                        : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    {OVERALL_STATUS_META[st].shortLabel}
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Status otomatis sistem:</span>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${OVERALL_STATUS_META[overallStatus].badgeClass}`}
                >
                  {OVERALL_STATUS_META[overallStatus].shortLabel}
                </span>
              </div>
            )}
          </div>

          {/* 1. PEKERJAAN HARI INI (Ringkas: Uraian + Status + tombol Rincian opsional) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
                <ClipboardList className="h-4 w-4 text-blue-500" />
                Apa yang dikerjakan hari ini?
              </h3>
              {!readOnly && (
                <button
                  type="button"
                  onClick={() =>
                    setWorkItems((prev) => [
                      ...prev,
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
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  <Plus className="h-3.5 w-3.5" /> Tambah Baris
                </button>
              )}
            </div>

            <div className="space-y-2">
              {workItems.map((w, idx) => {
                const isExpanded = Boolean(expandedWorkIds[w.id]);
                return (
                  <div
                    key={w.id}
                    className="rounded-xl border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-800/60"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        disabled={readOnly}
                        value={w.uraian_pekerjaan}
                        onChange={(e) =>
                          setWorkItems((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, uraian_pekerjaan: e.target.value } : x))
                          )
                        }
                        placeholder="Contoh: Penurunan kuda-kuda atap bangunan lama..."
                        className="min-w-[200px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                      />
                      <select
                        disabled={readOnly}
                        value={w.status}
                        onChange={(e) => {
                          const st = e.target.value as DailyWorkStatus;
                          setWorkItems((prev) =>
                            prev.map((x, i) =>
                              i === idx
                                ? { ...x, status: st, progress_persen: st === 'SELESAI' ? 100 : x.progress_persen }
                                : x
                            )
                          );
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                      >
                        {(Object.keys(WORK_STATUS_LABEL) as DailyWorkStatus[]).map((st) => (
                          <option key={st} value={st}>
                            {WORK_STATUS_LABEL[st]}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedWorkIds((prev) => ({ ...prev, [w.id]: !prev[w.id] }))
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                        title="Atur Area, Tautan BOQ, Volume & Progres %"
                      >
                        Rincian
                        {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                      </button>
                      {!readOnly && workItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setWorkItems((prev) => prev.filter((_, i) => i !== idx))}
                          className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-500/10"
                          title="Hapus baris"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    {/* Rincian Opsional (Hanya muncul bila diklik) */}
                    {isExpanded && (
                      <div className="mt-2.5 grid grid-cols-1 gap-2 border-t border-slate-200 pt-2.5 sm:grid-cols-12 dark:border-slate-700">
                        <div className="sm:col-span-4">
                          <label className="mb-0.5 block text-[10px] font-semibold text-slate-500">
                            Area / Zona
                          </label>
                          <input
                            type="text"
                            disabled={readOnly}
                            value={w.area_zona}
                            onChange={(e) =>
                              setWorkItems((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, area_zona: e.target.value } : x))
                              )
                            }
                            placeholder="Contoh: Zona Utara"
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="sm:col-span-5">
                          <label className="mb-0.5 block text-[10px] font-semibold text-slate-500">
                            Tautkan Pos BOQ (Opsional)
                          </label>
                          <select
                            disabled={readOnly}
                            value={w.boq_item_id || ''}
                            onChange={(e) => {
                              const boq = items.find((b) => b.id === e.target.value);
                              setWorkItems((prev) =>
                                prev.map((x, i) =>
                                  i === idx
                                    ? {
                                        ...x,
                                        boq_item_id: boq?.id || null,
                                        kode_boq: boq?.kode_boq || '',
                                        satuan: boq?.satuan || x.satuan,
                                        uraian_pekerjaan: x.uraian_pekerjaan || boq?.nama_barang || '',
                                      }
                                    : x
                                )
                              );
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                          >
                            <option value="">Tidak ditautkan</option>
                            {items.slice(0, 150).map((b) => (
                              <option key={b.id} value={b.id}>
                                [{b.kode_boq}] {b.nama_barang}
                              </option>
                            ))}
                          </select>
                        </div>
                        {canAssess && (
                          <div className="sm:col-span-3">
                            <label className="mb-0.5 block text-[10px] font-semibold text-slate-500">
                              Penilaian Progres (%)
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              disabled={readOnly}
                              value={w.progress_persen}
                              onChange={(e) =>
                                setWorkItems((prev) =>
                                  prev.map((x, i) =>
                                    i === idx
                                      ? { ...x, progress_persen: Math.min(100, Math.max(0, Number(e.target.value) || 0)) }
                                      : x
                                  )
                                )
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                            />
                          </div>
                        )}
                        <div className="sm:col-span-5">
                          <label className="mb-0.5 block text-[10px] font-semibold text-slate-500">
                            Metode / Alat Utama
                          </label>
                          <input
                            type="text"
                            disabled={readOnly}
                            value={w.metode_alat || ''}
                            onChange={(e) =>
                              setWorkItems((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, metode_alat: e.target.value } : x))
                              )
                            }
                            placeholder="Contoh: Mobile Crane & Katrol"
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="sm:col-span-4">
                          <label className="mb-0.5 block text-[10px] font-semibold text-slate-500">
                            Volume Realisasi
                          </label>
                          <input
                            type="number"
                            step="any"
                            min={0}
                            disabled={readOnly}
                            value={w.realisasi_volume}
                            onChange={(e) =>
                              setWorkItems((prev) =>
                                prev.map((x, i) =>
                                  i === idx ? { ...x, realisasi_volume: Number(e.target.value) || 0 } : x
                                )
                              )
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <label className="mb-0.5 block text-[10px] font-semibold text-slate-500">
                            Satuan
                          </label>
                          <input
                            type="text"
                            disabled={readOnly}
                            value={w.satuan}
                            onChange={(e) =>
                              setWorkItems((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, satuan: e.target.value } : x))
                              )
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 2. TENAGA KERJA CEPAT & FOTO DOKUMENTASI (Berdampingan) */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-800/50">
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                  <Users className="h-4 w-4 text-teal-500" />
                  Total Pekerja Hari Ini
                </label>
                <span className="text-[11px] text-slate-500">{manpowerTotals.totalManHours} jam-org</span>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  disabled={readOnly || manpowerLogs.length > 1}
                  value={manpowerTotals.totalWorkers}
                  onChange={(e) => {
                    const count = Math.max(0, Number(e.target.value) || 0);
                    setManpowerLogs([
                      {
                        id: manpowerLogs[0]?.id || makeId('mp'),
                        jabatan_keahlian: manpowerLogs[0]?.jabatan_keahlian || 'Tim Pelaksana Lapangan',
                        jumlah_orang: count,
                        jam_normal: manpowerLogs[0]?.jam_normal || 8,
                        jam_lembur: manpowerLogs[0]?.jam_lembur || 0,
                      },
                    ]);
                  }}
                  className="w-24 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-bold text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                />
                <span className="text-xs text-slate-600 dark:text-slate-400">personel</span>
                {activeLoanedEquipment.length > 0 && !readOnly && (
                  <button
                    type="button"
                    onClick={handlePullLoanedEquipment}
                    className="ml-auto rounded-lg bg-purple-500/15 px-2 py-1 text-[11px] font-semibold text-purple-700 hover:bg-purple-500/25 dark:text-purple-300"
                  >
                    + Alat Pinjaman ({activeLoanedEquipment.length})
                  </button>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-800/50">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                  <Camera className="h-4 w-4 text-blue-500" />
                  Foto Lapangan ({photoAttachments.length})
                </span>
                {!readOnly && (
                  <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700">
                    <Upload className="h-3 w-3" />
                    {uploadingPhoto ? 'Mengunggah...' : 'Unggah / Kamera'}
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      disabled={uploadingPhoto}
                      onChange={handlePhotoUpload}
                      className="hidden"
                    />
                  </label>
                )}
              </div>
              {photoAttachments.length === 0 ? (
                <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                  Opsional — foto otomatis masuk ke halaman lampiran PDF resmi.
                </p>
              ) : (
                <div className="mt-2 flex flex-wrap gap-2">
                  {photoAttachments.map((ph, idx) => (
                    <div key={ph.id} className="relative h-14 w-14 overflow-hidden rounded-lg border border-slate-300 dark:border-slate-600">
                      <img src={ph.url} alt={ph.caption} className="h-full w-full object-cover" />
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => setPhotoAttachments((prev) => prev.filter((_, i) => i !== idx))}
                          className="absolute right-0.5 top-0.5 rounded bg-rose-600/90 p-0.5 text-white"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 3. STRIP OTOMATIS SISTEM (Kerumitan ditangani sistem di latar belakang!) */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3.5 py-2.5 text-[11px] text-emerald-800 dark:text-emerald-300">
            <span className="inline-flex items-center gap-1 font-semibold">
              <Package className="h-3.5 w-3.5" />
              Gudang: {dailyMaterialSummary.items.length} material otomatis terlampir
            </span>
            <span>·</span>
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="h-3.5 w-3.5" />
              K3: {HSE_STATUS_LABEL[hseData.status_k3]}
            </span>
            <span>·</span>
            <span className="inline-flex items-center gap-1">
              <CloudSun className="h-3.5 w-3.5" />
              Cuaca: {WEATHER_CONDITION_LABEL[weatherLogs[0]?.kondisi || 'CERAH']}
            </span>
          </div>

          {/* 4. CHIP OPSIONAL (Tambahkan bila hari ini ada kebutuhan khusus) */}
          <div className="space-y-2">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Tambahkan jika hari ini ada hal khusus:
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setOpenClientReqSection((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                  openClientReqSection
                    ? 'border-purple-600 bg-purple-600 text-white'
                    : 'border-purple-500/30 bg-purple-500/10 text-purple-700 hover:bg-purple-500/20 dark:text-purple-300'
                }`}
              >
                <Send className="h-3 w-3" />
                Permohonan Dukungan Klien
                {clientRequests.length > 0 && ` (${clientRequests.length})`}
              </button>

              <button
                type="button"
                onClick={() => setOpenPlanSection((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                  openPlanSection
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                + Rencana Esok Hari
                {nextDayPlan.length > 0 && ` (${nextDayPlan.length})`}
              </button>

              <button
                type="button"
                onClick={() => setOpenFieldConditionSection((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                  openFieldConditionSection
                    ? 'border-amber-600 bg-amber-600 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                <AlertTriangle className="h-3 w-3" />
                Kendala / Cuaca / K3
                {issuesLogs.length > 0 && ` (${issuesLogs.length})`}
              </button>

              <button
                type="button"
                onClick={() => setOpenResourceDetailSection((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                  openResourceDetailSection
                    ? 'border-teal-600 bg-teal-600 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                <Wrench className="h-3 w-3" />
                Rincian Tenaga & Alat
              </button>

              <button
                type="button"
                onClick={() => setOpenDocMetaSection((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                  openDocMetaSection
                    ? 'border-slate-700 bg-slate-700 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                <SlidersHorizontal className="h-3 w-3" />
                Ringkasan & Info Dokumen
              </button>
            </div>
          </div>

          {/* BAGIAN OPSIONAL A: PERMOHONAN DUKUNGAN KLIEN */}
          {openClientReqSection && (
            <div className="space-y-2.5 rounded-xl border border-purple-500/30 bg-purple-500/5 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold text-purple-900 dark:text-purple-200">
                    Permohonan Dukungan Klien
                  </h4>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Pengajuan kebutuhan material, alat, izin kerja, atau keputusan teknis kepada{' '}
                    <strong>{clientLabel}</strong>.
                  </p>
                </div>
                {!readOnly && (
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
                          spesifikasi_jumlah: '',
                          kebutuhan_tanggal: reportDate,
                          prioritas: 'NORMAL',
                          status: 'DIAJUKAN',
                          tanggapan_klien: '',
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-purple-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-purple-700"
                  >
                    <Plus className="h-3.5 w-3.5" /> Ajukan
                  </button>
                )}
              </div>

              {clientRequests.map((req, idx) => (
                <div key={req.id} className="space-y-2 rounded-xl border border-purple-500/20 bg-white p-3 dark:bg-slate-900">
                  {!readOnly && req.kategori === 'MATERIAL_JATAH_KLIEN' && clientShortageItems.length > 0 && (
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
                                  spesifikasi_jumlah: `${picked.sisaBelumTiba} ${picked.satuan} (sisa belum tiba)`,
                                }
                              : x
                          )
                        );
                      }}
                      className="w-full rounded-lg border border-indigo-300 bg-indigo-50/60 px-2.5 py-1.5 text-xs dark:border-indigo-700 dark:bg-slate-800 dark:text-white"
                    >
                      <option value="">Tarik cepat dari BOQ Jatah {clientLabel} yang belum tiba ({clientShortageItems.length} item)...</option>
                      {clientShortageItems.map((s) => (
                        <option key={s.boqItemId} value={s.boqItemId}>
                          [{s.kodeBoq}] {s.namaBarang} — sisa {s.sisaBelumTiba} {s.satuan}
                        </option>
                      ))}
                    </select>
                  )}

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                    <select
                      disabled={readOnly}
                      value={req.kategori}
                      onChange={(e) =>
                        setClientRequests((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, kategori: e.target.value as DailyClientRequestCategory } : x
                          )
                        )
                      }
                      className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-4 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                    >
                      {(Object.keys(CLIENT_REQUEST_CATEGORY_LABEL) as DailyClientRequestCategory[]).map((k) => (
                        <option key={k} value={k}>
                          {CLIENT_REQUEST_CATEGORY_LABEL[k]}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      disabled={readOnly}
                      value={req.uraian_permohonan}
                      onChange={(e) =>
                        setClientRequests((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, uraian_permohonan: e.target.value } : x))
                        )
                      }
                      placeholder="Uraian permohonan..."
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-5 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                    />
                    <select
                      disabled={readOnly}
                      value={req.prioritas}
                      onChange={(e) =>
                        setClientRequests((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, prioritas: e.target.value as 'NORMAL' | 'MENDESAK' } : x
                          )
                        )
                      }
                      className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-2 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                    >
                      <option value="NORMAL">Normal</option>
                      <option value="MENDESAK">Mendesak</option>
                    </select>
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() => setClientRequests((prev) => prev.filter((_, i) => i !== idx))}
                        className="flex items-center justify-center rounded-lg bg-rose-500/10 p-1.5 text-rose-600 sm:col-span-1"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {req.kategori === 'IZIN_KERJA_PTW' && (
                    <div className="grid grid-cols-1 gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-2 text-xs sm:grid-cols-12">
                      <select
                        disabled={readOnly}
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
                        className="rounded-md border border-emerald-300 bg-white px-2 py-1 text-xs sm:col-span-5 dark:border-emerald-700 dark:bg-slate-800 dark:text-white"
                      >
                        <option value="">-- Jenis Izin Kerja / HSE --</option>
                        {PTW_PERMIT_TYPES.map((t) => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        disabled={readOnly}
                        value={req.nomor_ptw || ''}
                        onChange={(e) =>
                          setClientRequests((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, nomor_ptw: e.target.value } : x))
                          )
                        }
                        placeholder="No. PTW (opsional)"
                        className="rounded-md border border-emerald-300 bg-white px-2 py-1 text-xs sm:col-span-3 dark:border-emerald-700 dark:bg-slate-800 dark:text-white"
                      />
                      <input
                        type="date"
                        disabled={readOnly}
                        value={req.berlaku_sampai || ''}
                        onChange={(e) =>
                          setClientRequests((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, berlaku_sampai: e.target.value } : x))
                          )
                        }
                        title="Berlaku sampai tanggal"
                        className="rounded-md border border-emerald-300 bg-white px-2 py-1 text-xs sm:col-span-4 dark:border-emerald-700 dark:bg-slate-800 dark:text-white"
                      />
                    </div>
                  )}

                  {req.kategori === 'PEMINJAMAN_ALAT' && (
                    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/25 bg-amber-500/5 px-2.5 py-1.5 text-xs">
                      <span className="font-semibold text-amber-800 dark:text-amber-300">Rencana Kembali:</span>
                      <input
                        type="date"
                        disabled={readOnly}
                        value={req.tanggal_rencana_kembali || ''}
                        onChange={(e) =>
                          setClientRequests((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, tanggal_rencana_kembali: e.target.value } : x))
                          )
                        }
                        className="rounded-md border border-amber-300 bg-white px-2 py-1 text-xs dark:border-amber-700 dark:bg-slate-800 dark:text-white"
                      />
                    </div>
                  )}

                  <div className="text-[11px] text-slate-500">
                    Status: <strong className="text-purple-700 dark:text-purple-300">{getClientRequestStatusLabel(req)}</strong>
                    {req.tanggapan_klien ? ` · Tanggapan: ${req.tanggapan_klien}` : ''}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* BAGIAN OPSIONAL B: RENCANA ESOK HARI */}
          {openPlanSection && (
            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-700 dark:bg-slate-800/50">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-slate-900 dark:text-white">Rencana Kerja Esok Hari</h4>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() =>
                      setNextDayPlan((prev) => [
                        ...prev,
                        { id: makeId('plan'), area_zona: '', rencana_pekerjaan: '', target_output: '' },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    <Plus className="h-3 w-3" /> Tambah
                  </button>
                )}
              </div>
              {nextDayPlan.map((p, idx) => (
                <div key={p.id} className="flex items-center gap-2">
                  <input
                    type="text"
                    disabled={readOnly}
                    value={p.rencana_pekerjaan}
                    onChange={(e) =>
                      setNextDayPlan((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, rencana_pekerjaan: e.target.value } : x))
                      )
                    }
                    placeholder="Rencana pekerjaan esok hari..."
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                  />
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => setNextDayPlan((prev) => prev.filter((_, i) => i !== idx))}
                      className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* BAGIAN OPSIONAL C: KENDALA, CUACA & K3 */}
          {openFieldConditionSection && (
            <div className="space-y-3 rounded-xl border border-amber-500/25 bg-amber-500/5 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-slate-900 dark:text-white">Kendala, Cuaca & K3</h4>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() =>
                      setIssuesLogs((prev) => [
                        ...prev,
                        { id: makeId('iss'), area_pekerjaan: '', kendala: '', tindakan_korektif: '', status: 'TERBUKA' },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-700"
                  >
                    <Plus className="h-3 w-3" /> Catat Kendala
                  </button>
                )}
              </div>

              {issuesLogs.map((iss, idx) => (
                <div key={iss.id} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <input
                    type="text"
                    disabled={readOnly}
                    value={iss.kendala}
                    onChange={(e) =>
                      setIssuesLogs((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, kendala: e.target.value } : x))
                      )
                    }
                    placeholder="Catat fakta kendala di lapangan..."
                    className={`rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white ${
                      canAssess ? 'sm:col-span-6' : 'sm:col-span-11'
                    }`}
                  />
                  {canAssess && (
                    <input
                      type="text"
                      disabled={readOnly}
                      value={iss.tindakan_korektif}
                      onChange={(e) =>
                        setIssuesLogs((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, tindakan_korektif: e.target.value } : x))
                        )
                      }
                      placeholder="Tindakan korektif / mitigasi (Pengawas/PM)..."
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-5 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                    />
                  )}
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => setIssuesLogs((prev) => prev.filter((_, i) => i !== idx))}
                      className="flex items-center justify-center rounded-lg bg-rose-500/10 p-1.5 text-rose-600 sm:col-span-1"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <select
                  disabled={readOnly}
                  value={weatherLogs[0]?.kondisi || 'CERAH'}
                  onChange={(e) =>
                    setWeatherLogs((prev) => [
                      {
                        ...(prev[0] || { id: makeId('wx'), rentang_jam: '07:00 - 17:00', dampak: 'NORMAL' }),
                        kondisi: e.target.value as DailyWeatherCondition,
                      },
                      ...prev.slice(1),
                    ])
                  }
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                >
                  {(Object.keys(WEATHER_CONDITION_LABEL) as DailyWeatherCondition[]).map((k) => (
                    <option key={k} value={k}>Cuaca: {WEATHER_CONDITION_LABEL[k]}</option>
                  ))}
                </select>
                <select
                  disabled={readOnly}
                  value={hseData.status_k3}
                  onChange={(e) => setHseData((prev) => ({ ...prev, status_k3: e.target.value as DailyHseStatus }))}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                >
                  {(Object.keys(HSE_STATUS_LABEL) as DailyHseStatus[]).map((k) => (
                    <option key={k} value={k}>K3: {HSE_STATUS_LABEL[k]}</option>
                  ))}
                </select>
              </div>

              {relevantPtwPermits.length > 0 && (
                <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-2.5 text-[11px]">
                  <div className="mb-1 font-bold text-emerald-800 dark:text-emerald-300">
                    Izin Kerja (PTW / HSE) di Wilayah {clientLabel}:
                  </div>
                  {relevantPtwPermits.map(({ reportNo: refNo, request: ptw }) => (
                    <div key={`${refNo}-${ptw.id}`} className="flex justify-between gap-2 py-0.5">
                      <span>{ptw.jenis_izin_ptw || ptw.uraian_permohonan}</span>
                      <span className="font-semibold">{getClientRequestStatusLabel(ptw, reportDate)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* BAGIAN OPSIONAL D: RINCIAN PERAN TENAGA & PERALATAN */}
          {openResourceDetailSection && (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-700 dark:bg-slate-800/50">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-slate-900 dark:text-white">Rincian Peran Tenaga & Peralatan</h4>
                {!readOnly && (
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setManpowerLogs((prev) => [
                          ...prev,
                          { id: makeId('mp'), jabatan_keahlian: '', jumlah_orang: 1, jam_normal: 8, jam_lembur: 0 },
                        ])
                      }
                      className="rounded-lg bg-teal-600 px-2 py-1 text-[11px] font-semibold text-white"
                    >
                      + Peran
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setEquipmentLogs((prev) => [
                          ...prev,
                          { id: makeId('eq'), nama_alat: '', jumlah_unit: 1, status: 'BEROPERASI', jam_operasi: 8 },
                        ])
                      }
                      className="rounded-lg bg-slate-700 px-2 py-1 text-[11px] font-semibold text-white"
                    >
                      + Alat
                    </button>
                  </div>
                )}
              </div>

              {manpowerLogs.map((m, idx) => (
                <div key={m.id} className="grid grid-cols-12 gap-1.5">
                  <input
                    type="text"
                    disabled={readOnly}
                    value={m.jabatan_keahlian}
                    onChange={(e) =>
                      setManpowerLogs((prev) => prev.map((x, i) => (i === idx ? { ...x, jabatan_keahlian: e.target.value } : x)))
                    }
                    placeholder="Peran (Mandor, Tukang...)"
                    className="col-span-6 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                  />
                  <input
                    type="number"
                    min={0}
                    disabled={readOnly}
                    value={m.jumlah_orang}
                    onChange={(e) =>
                      setManpowerLogs((prev) => prev.map((x, i) => (i === idx ? { ...x, jumlah_orang: Number(e.target.value) || 0 } : x)))
                    }
                    placeholder="Org"
                    className="col-span-2 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                  />
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    disabled={readOnly}
                    value={m.jam_lembur}
                    onChange={(e) =>
                      setManpowerLogs((prev) => prev.map((x, i) => (i === idx ? { ...x, jam_lembur: Number(e.target.value) || 0 } : x)))
                    }
                    placeholder="Lembur"
                    className="col-span-3 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                  />
                  {!readOnly && manpowerLogs.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setManpowerLogs((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 flex items-center justify-center rounded-lg bg-rose-500/10 text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}

              {equipmentLogs.map((eq, idx) => (
                <div key={eq.id} className="grid grid-cols-12 gap-1.5">
                  <input
                    type="text"
                    disabled={readOnly}
                    value={eq.nama_alat}
                    onChange={(e) =>
                      setEquipmentLogs((prev) => prev.map((x, i) => (i === idx ? { ...x, nama_alat: e.target.value } : x)))
                    }
                    placeholder="Nama alat..."
                    className="col-span-6 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                  />
                  <select
                    disabled={readOnly}
                    value={eq.status}
                    onChange={(e) =>
                      setEquipmentLogs((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, status: e.target.value as DailyEquipmentStatus } : x))
                      )
                    }
                    className="col-span-5 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                  >
                    {(Object.keys(EQUIPMENT_STATUS_LABEL) as DailyEquipmentStatus[]).map((st) => (
                      <option key={st} value={st}>{EQUIPMENT_STATUS_LABEL[st]}</option>
                    ))}
                  </select>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => setEquipmentLogs((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 flex items-center justify-center rounded-lg bg-rose-500/10 text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* BAGIAN OPSIONAL E: RINGKASAN EKSEKUTIF, INFO DOKUMEN & PENGESAHAN */}
          {openDocMetaSection && (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-700 dark:bg-slate-800/50">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div>
                  <label className="mb-0.5 block text-[10px] font-semibold text-slate-500">Nomor Referensi</label>
                  <input
                    type="text"
                    disabled={readOnly}
                    value={reportNo}
                    onChange={(e) => setReportNo(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[10px] font-semibold text-slate-500">Hari Kerja ke-</label>
                  <input
                    type="number"
                    min={1}
                    disabled={readOnly}
                    value={dayNumber}
                    onChange={(e) => setDayNumber(Number(e.target.value) || 1)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[10px] font-semibold text-slate-500">Lokasi Utama</label>
                  <input
                    type="text"
                    disabled={readOnly}
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                  />
                </div>
              </div>
              <div>
                <label className="mb-0.5 block text-[10px] font-semibold text-slate-500">
                  Ringkasan Eksekutif (kosongkan agar disusun otomatis oleh sistem)
                </label>
                <textarea
                  rows={2}
                  disabled={readOnly}
                  value={executiveSummary}
                  onChange={(e) => setExecutiveSummary(e.target.value)}
                  placeholder={autoSummaryPreview}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                />
              </div>

              {editingReport && (
                <div className="grid grid-cols-2 gap-2 border-t border-slate-200 pt-2.5 sm:grid-cols-5 dark:border-slate-700">
                  {[
                    { step: 'Dibuat', value: editingReport.created_by_name || actorName },
                    { step: 'Diperiksa', value: editingReport.diperiksa_oleh || 'Menunggu' },
                    { step: 'Disetujui', value: editingReport.disetujui_oleh || 'Menunggu' },
                    { step: 'Sah TTE', value: editingReport.mengetahui_oleh || 'Menunggu' },
                    { step: `Klien`, value: editingReport.client_acknowledged_by || 'Menunggu' },
                  ].map((s) => (
                    <div key={s.step} className="rounded-lg bg-white p-2 text-[11px] dark:bg-slate-900">
                      <div className="text-[10px] text-slate-500">{s.step}</div>
                      <div className="truncate font-bold text-slate-800 dark:text-white">{s.value}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-900">
          <span className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
            Nomor, material gudang & ringkasan disusun otomatis.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Tutup
            </button>
            {!readOnly && (
              <button
                type="button"
                disabled={saving}
                onClick={handleSubmit}
                className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60"
              >
                {saving ? 'Menyimpan...' : editingReport ? 'Simpan Perubahan' : 'Terbitkan Laporan'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
