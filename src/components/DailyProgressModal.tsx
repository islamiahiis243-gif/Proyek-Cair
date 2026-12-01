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
} from 'lucide-react';
import {
  DailyClientRequest,
  DailyClientRequestCategory,
  DailyClientRequestStatus,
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
  CLIENT_REQUEST_STATUS_LABEL,
  EQUIPMENT_STATUS_LABEL,
  HSE_STATUS_LABEL,
  OVERALL_STATUS_META,
  PTW_PERMIT_TYPES,
  WEATHER_CONDITION_LABEL,
  WORK_STATUS_LABEL,
  carryOverOpenItemsFromPreviousReport,
  collectActiveLoanedClientEquipment,
  collectRelevantPtwPermits,
  computeManpowerTotals,
  createDefaultHseChecklist,
  extractClientSuppliedShortageItems,
  extractDailyMaterialSummary,
  generateDailyReportNo,
  getClientRequestStatusLabel,
  suggestNextDayNumber,
} from '../lib/dailyProgressEngine';
import { uploadReceiptFile } from '../lib/receiptStorage';
import { generateDailyProgressPDF } from '../lib/dailyProgressPdf';

type ModalTab = 'FISIK' | 'SUMBER_DAYA' | 'K3_CUACA' | 'RENCANA_KLIEN' | 'FOTO_SAH';

interface DailyProgressModalProps {
  existingReports: DailyProgressReport[];
  editingReport: DailyProgressReport | null;
  readOnly: boolean;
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

  const [activeTab, setActiveTab] = useState<ModalTab>('FISIK');
  const [reportDate, setReportDate] = useState(editingReport?.report_date || todayStr);
  const [reportNo, setReportNo] = useState(
    editingReport?.report_no || generateDailyReportNo(existingReports, todayStr, branding.projectCode)
  );
  const [dayNumber, setDayNumber] = useState<number>(
    editingReport?.day_number ?? suggestNextDayNumber(existingReports)
  );
  const [location, setLocation] = useState(editingReport?.location || branding.projectName || '');
  const [overallStatus, setOverallStatus] = useState<DailyOverallStatus>(
    editingReport?.overall_status || 'LANCAR'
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
            progress_persen: 0,
            status: 'BERJALAN',
          },
        ]
  );

  const [manpowerLogs, setManpowerLogs] = useState<DailyManpowerEntry[]>(
    editingReport?.manpower_logs?.length
      ? editingReport.manpower_logs
      : [
          {
            id: makeId('mp'),
            jabatan_keahlian: 'Tukang / Pekerja Lapangan',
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
            rentang_jam: '07:00 - 12:00',
            kondisi: 'CERAH',
            dampak: 'NORMAL',
            durasi_henti_menit: 0,
          },
          {
            id: makeId('wx2'),
            rentang_jam: '13:00 - 17:00',
            kondisi: 'BERAWAN',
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

  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const clientLabel = (branding.clientName || 'Klien').trim();

  // Poin #6: Auto-pull mutasi material fisik pada tanggal laporan terpilih (POV-safe)
  const dailyMaterialSummary = useMemo(
    () => extractDailyMaterialSummary(stockMutations, reportDate, clientLabel),
    [stockMutations, reportDate, clientLabel]
  );

  // Efek Domino Gudang/BOQ: daftar otomatis item BOQ Jatah Klien yang masih kurang tiba
  const clientShortageItems = useMemo(
    () => extractClientSuppliedShortageItems(items, physicalMaterials, clientLabel),
    [items, physicalMaterials, clientLabel]
  );

  // Efek Domino Pinjaman Alat Klien -> Log Peralatan Harian
  const activeLoanedEquipment = useMemo(
    () => collectActiveLoanedClientEquipment(existingReports),
    [existingReports]
  );

  // Efek Domino Izin Kerja (PTW / HSE Klien) -> Tab K3 Harian
  const relevantPtwPermits = useMemo(
    () => collectRelevantPtwPermits(existingReports, reportDate),
    [existingReports, reportDate]
  );

  const handlePullLoanedEquipment = () => {
    if (activeLoanedEquipment.length === 0) return;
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
              ? ` · Rencana kembali ${item.request.tanggal_rencana_kembali}`
              : ''
          }`,
        });
      }
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });
    setFeedback({
      type: 'ok',
      text: `Alat pinjaman aktif dari ${clientLabel} berhasil ditarik ke Log Peralatan hari ini.`,
    });
  };

  const manpowerTotals = useMemo(
    () => computeManpowerTotals({ manpower_logs: manpowerLogs } as DailyProgressReport),
    [manpowerLogs]
  );

  const handleApplyCarryOver = () => {
    if (!latestPrevious) return;
    const { suggestedWorkItems, carryOverWorkPlans, carryOverClientRequests } =
      carryOverOpenItemsFromPreviousReport(latestPrevious);

    let addedCount = 0;
    if (suggestedWorkItems.length > 0) {
      setWorkItems((prev) => {
        const cleaned = prev.filter((w) => w.uraian_pekerjaan.trim() !== '');
        return [...cleaned, ...suggestedWorkItems];
      });
      addedCount += suggestedWorkItems.length;
    }
    if (carryOverWorkPlans.length > 0) {
      setNextDayPlan((prev) => [...prev, ...carryOverWorkPlans]);
      addedCount += carryOverWorkPlans.length;
    }
    if (carryOverClientRequests.length > 0) {
      setClientRequests((prev) => [...prev, ...carryOverClientRequests]);
      addedCount += carryOverClientRequests.length;
    }

    setFeedback({
      type: 'ok',
      text:
        addedCount > 0
          ? `Berhasil menarik ${addedCount} item lanjutan & permohonan klien terbuka dari laporan ${latestPrevious.report_no}.`
          : `Tidak ada pekerjaan tertunda atau permohonan terbuka dari laporan ${latestPrevious.report_no}.`,
    });
  };

  const handleDateChange = (nextDate: string) => {
    setReportDate(nextDate);
    if (!editingReport) {
      setReportNo(generateDailyReportNo(existingReports, nextDate, branding.projectCode));
    }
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
    executive_summary: executiveSummary.trim(),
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
    if (!reportDate) {
      setFeedback({ type: 'err', text: 'Tanggal laporan wajib diisi.' });
      return;
    }
    const draft = buildCurrentDraft();
    if (!draft.executive_summary && draft.work_items.length === 0) {
      setFeedback({
        type: 'err',
        text: 'Isi minimal Ringkasan Eksekutif atau 1 baris Capaian Pekerjaan Fisik.',
      });
      setActiveTab('FISIK');
      return;
    }
    setSaving(true);
    setFeedback(null);
    const res = await onSave({ ...draft, id: editingReport?.id });
    setSaving(false);
    if (res.success) {
      onClose();
    } else {
      setFeedback({ type: 'err', text: res.message });
    }
  };

  const handleDownloadPdf = async () => {
    setExportingPdf(true);
    try {
      const draft = buildCurrentDraft();
      const fullReport: DailyProgressReport = {
        ...draft,
        id: editingReport?.id || 'preview',
        project_id: activeProjectId,
      };
      await generateDailyProgressPDF(fullReport, dailyMaterialSummary, branding, {
        printedBy: actorName,
      });
    } finally {
      setExportingPdf(false);
    }
  };

  const tabs: Array<{ id: ModalTab; label: string; badge?: number }> = [
    { id: 'FISIK', label: '1. Ringkasan & Fisik', badge: workItems.filter((w) => w.uraian_pekerjaan.trim()).length },
    { id: 'SUMBER_DAYA', label: '2. Tenaga, Alat & Material', badge: dailyMaterialSummary.items.length },
    { id: 'K3_CUACA', label: '3. K3, Cuaca & Kendala', badge: issuesLogs.length },
    { id: 'RENCANA_KLIEN', label: '4. Rencana & Permohonan Klien', badge: clientRequests.length },
    { id: 'FOTO_SAH', label: '5. Foto & Pengesahan', badge: photoAttachments.length },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-3 sm:p-5">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-4 dark:border-slate-800 dark:bg-slate-900/90">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                {readOnly
                  ? `Detail Laporan Harian · ${reportNo}`
                  : editingReport
                  ? `Ubah Laporan Harian · ${reportNo}`
                  : 'Buat Laporan Progres Harian Baru'}
              </h2>
              <span className="rounded-full border border-blue-500/30 bg-blue-500/10 px-2.5 py-0.5 text-xs font-semibold text-blue-700 dark:text-blue-300">
                13 Poin Standar
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Pelaksana: <strong className="text-slate-800 dark:text-slate-200">{branding.contractorName}</strong> ·
              Klien: <strong className="text-slate-800 dark:text-slate-200">{clientLabel}</strong> ·
              Proyek: <strong className="text-slate-800 dark:text-slate-200">{branding.projectName}</strong>
            </p>
          </div>
          <div className="flex items-center gap-2">
            {!readOnly && !editingReport && latestPrevious && (
              <button
                type="button"
                onClick={handleApplyCarryOver}
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300"
                title="Tarik otomatis rencana kerja kemarin dan permohonan klien yang masih terbuka"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Tarik Lanjutan Kemarin
              </button>
            )}
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={exportingPdf}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
            >
              <FileDown className="h-3.5 w-3.5" />
              {exportingPdf ? 'Menyiapkan PDF...' : 'Unduh PDF'}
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

        {/* Navigation Tabs */}
        <div className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === t.id
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <span>{t.label}</span>
              {typeof t.badge === 'number' && t.badge > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                    activeTab === t.id
                      ? 'bg-white/20 text-white'
                      : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                  }`}
                >
                  {t.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {feedback && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                feedback.type === 'ok'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* TAB 1: RINGKASAN & CAPAIAN FISIK */}
          {activeTab === 'FISIK' && (
            <div className="space-y-5">
              {/* Poin #1 & #2 */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Tanggal Laporan
                  </label>
                  <input
                    type="date"
                    disabled={readOnly}
                    value={reportDate}
                    onChange={(e) => handleDateChange(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Nomor Referensi
                  </label>
                  <input
                    type="text"
                    disabled={readOnly}
                    value={reportNo}
                    onChange={(e) => setReportNo(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Hari Kerja ke-
                  </label>
                  <input
                    type="number"
                    min={1}
                    disabled={readOnly}
                    value={dayNumber}
                    onChange={(e) => setDayNumber(Number(e.target.value) || 1)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Status Lapangan Harian
                  </label>
                  <select
                    disabled={readOnly}
                    value={overallStatus}
                    onChange={(e) => setOverallStatus(e.target.value as DailyOverallStatus)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    {(Object.keys(OVERALL_STATUS_META) as DailyOverallStatus[]).map((k) => (
                      <option key={k} value={k}>
                        {OVERALL_STATUS_META[k].label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Lokasi / Area Utama
                  </label>
                  <input
                    type="text"
                    disabled={readOnly}
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Contoh: Gedung A / Area Kantor Lapangan"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Ringkasan Eksekutif Hari Ini
                  </label>
                  <textarea
                    rows={2}
                    disabled={readOnly}
                    value={executiveSummary}
                    onChange={(e) => setExecutiveSummary(e.target.value)}
                    placeholder="Ringkas capaian utama hari ini, kondisi lapangan, dan sorotan penting untuk pimpinan / klien..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              </div>

              {/* Poin #3: Capaian Pekerjaan Fisik (Tertaut BOQ) */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
                    <ClipboardList className="h-4 w-4 text-blue-500" />
                    Capaian Pekerjaan Fisik (Tertaut Pos BOQ)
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
                            progress_persen: 0,
                            status: 'BERJALAN',
                          },
                        ])
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                    >
                      <Plus className="h-3.5 w-3.5" /> Tambah Pekerjaan
                    </button>
                  )}
                </div>

                <div className="space-y-2.5">
                  {workItems.map((w, idx) => (
                    <div
                      key={w.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/60"
                    >
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                        <input
                          type="text"
                          disabled={readOnly}
                          value={w.area_zona}
                          onChange={(e) =>
                            setWorkItems((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, area_zona: e.target.value } : x))
                            )
                          }
                          placeholder="Area / Zona"
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-3 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        <input
                          type="text"
                          disabled={readOnly}
                          value={w.uraian_pekerjaan}
                          onChange={(e) =>
                            setWorkItems((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, uraian_pekerjaan: e.target.value } : x))
                            )
                          }
                          placeholder="Uraian pekerjaan yang dilaksanakan hari ini..."
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-5 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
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
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-4 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        >
                          <option value="">Tautkan Pos BOQ (Opsional)</option>
                          {items.slice(0, 150).map((b) => (
                            <option key={b.id} value={b.id}>
                              [{b.kode_boq}] {b.nama_barang}
                            </option>
                          ))}
                        </select>

                        <input
                          type="text"
                          disabled={readOnly}
                          value={w.target_rencana || ''}
                          onChange={(e) =>
                            setWorkItems((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, target_rencana: e.target.value } : x))
                            )
                          }
                          placeholder="Target rencana (mis. 50 m2)"
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-3 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        <div className="flex gap-1.5 sm:col-span-3">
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
                            placeholder="Vol."
                            className="w-1/2 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                          />
                          <input
                            type="text"
                            disabled={readOnly}
                            value={w.satuan}
                            onChange={(e) =>
                              setWorkItems((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, satuan: e.target.value } : x))
                              )
                            }
                            placeholder="Satuan"
                            className="w-1/2 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="flex items-center gap-1 sm:col-span-2">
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
                                    ? {
                                        ...x,
                                        progress_persen: Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                                      }
                                    : x
                                )
                              )
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                          />
                          <span className="text-xs text-slate-500">%</span>
                        </div>
                        <select
                          disabled={readOnly}
                          value={w.status}
                          onChange={(e) =>
                            setWorkItems((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, status: e.target.value as DailyWorkStatus } : x
                              )
                            )
                          }
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-3 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        >
                          {(Object.keys(WORK_STATUS_LABEL) as DailyWorkStatus[]).map((st) => (
                            <option key={st} value={st}>
                              {WORK_STATUS_LABEL[st]}
                            </option>
                          ))}
                        </select>
                        {!readOnly && (
                          <button
                            type="button"
                            onClick={() => setWorkItems((prev) => prev.filter((_, i) => i !== idx))}
                            className="flex items-center justify-center rounded-lg border border-rose-500/20 bg-rose-500/10 p-1.5 text-rose-600 hover:bg-rose-500/20 sm:col-span-1"
                            title="Hapus baris"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: TENAGA KERJA, PERALATAN & MATERIAL AUTO-PULL */}
          {activeTab === 'SUMBER_DAYA' && (
            <div className="space-y-5">
              {/* Poin #4: Manpower */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
                    <Users className="h-4 w-4 text-teal-500" />
                    Rekap Tenaga Kerja · {manpowerTotals.totalWorkers} Personel ({manpowerTotals.totalManHours} Jam-Orang)
                  </h3>
                  {!readOnly && (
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
                      className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
                    >
                      <Plus className="h-3.5 w-3.5" /> Tambah Peran
                    </button>
                  )}
                </div>
                <div className="space-y-2">
                  {manpowerLogs.map((m, idx) => (
                    <div key={m.id} className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 sm:grid-cols-12 dark:border-slate-700 dark:bg-slate-800/60">
                      <input
                        type="text"
                        disabled={readOnly}
                        value={m.jabatan_keahlian}
                        onChange={(e) =>
                          setManpowerLogs((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, jabatan_keahlian: e.target.value } : x))
                          )
                        }
                        placeholder="Peran / Keahlian (mis. Mandor, Tukang Las, Helper)"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-5 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                      />
                      <input
                        type="number"
                        min={0}
                        disabled={readOnly}
                        value={m.jumlah_orang}
                        onChange={(e) =>
                          setManpowerLogs((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, jumlah_orang: Number(e.target.value) || 0 } : x))
                          )
                        }
                        placeholder="Orang"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-2 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                      />
                      <input
                        type="number"
                        min={0}
                        step="0.5"
                        disabled={readOnly}
                        value={m.jam_normal}
                        onChange={(e) =>
                          setManpowerLogs((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, jam_normal: Number(e.target.value) || 0 } : x))
                          )
                        }
                        placeholder="Jam Normal"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-2 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                      />
                      <input
                        type="number"
                        min={0}
                        step="0.5"
                        disabled={readOnly}
                        value={m.jam_lembur}
                        onChange={(e) =>
                          setManpowerLogs((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, jam_lembur: Number(e.target.value) || 0 } : x))
                          )
                        }
                        placeholder="Lembur"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-2 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                      />
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => setManpowerLogs((prev) => prev.filter((_, i) => i !== idx))}
                          className="flex items-center justify-center rounded-lg border border-rose-500/20 bg-rose-500/10 p-1.5 text-rose-600 sm:col-span-1"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Poin #5: Equipment */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
                    <Wrench className="h-4 w-4 text-slate-500" />
                    Log Peralatan & Alat Berat
                  </h3>
                  {!readOnly && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {activeLoanedEquipment.length > 0 && (
                        <button
                          type="button"
                          onClick={handlePullLoanedEquipment}
                          className="inline-flex items-center gap-1 rounded-lg border border-purple-500/30 bg-purple-500/10 px-2.5 py-1.5 text-xs font-semibold text-purple-700 hover:bg-purple-500/20 dark:text-purple-300"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Tarik Alat Pinjaman {clientLabel} ({activeLoanedEquipment.length})
                        </button>
                      )}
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
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        <Plus className="h-3.5 w-3.5" /> Tambah Alat
                      </button>
                    </div>
                  )}
                </div>
                {equipmentLogs.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-300 p-3 text-xs text-slate-500 dark:border-slate-700">
                    Belum ada peralatan dicatat. Klik "Tambah Alat" untuk mencatat mesin las, scaffolding, genset, atau alat berat.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {equipmentLogs.map((eq, idx) => (
                      <div key={eq.id} className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 sm:grid-cols-12 dark:border-slate-700 dark:bg-slate-800/60">
                        <input
                          type="text"
                          disabled={readOnly}
                          value={eq.nama_alat}
                          onChange={(e) =>
                            setEquipmentLogs((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, nama_alat: e.target.value } : x))
                            )
                          }
                          placeholder="Nama alat (mis. Mesin Las 200A, Scaffolding)"
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-5 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        <input
                          type="number"
                          min={1}
                          disabled={readOnly}
                          value={eq.jumlah_unit}
                          onChange={(e) =>
                            setEquipmentLogs((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, jumlah_unit: Number(e.target.value) || 1 } : x))
                            )
                          }
                          placeholder="Unit"
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-2 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        <select
                          disabled={readOnly}
                          value={eq.status}
                          onChange={(e) =>
                            setEquipmentLogs((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, status: e.target.value as DailyEquipmentStatus } : x
                              )
                            )
                          }
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-2 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        >
                          {(Object.keys(EQUIPMENT_STATUS_LABEL) as DailyEquipmentStatus[]).map((st) => (
                            <option key={st} value={st}>
                              {EQUIPMENT_STATUS_LABEL[st]}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={0}
                          step="0.5"
                          disabled={readOnly}
                          value={eq.jam_operasi}
                          onChange={(e) =>
                            setEquipmentLogs((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, jam_operasi: Number(e.target.value) || 0 } : x))
                            )
                          }
                          placeholder="Jam"
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-2 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        {!readOnly && (
                          <button
                            type="button"
                            onClick={() => setEquipmentLogs((prev) => prev.filter((_, i) => i !== idx))}
                            className="flex items-center justify-center rounded-lg border border-rose-500/20 bg-rose-500/10 p-1.5 text-rose-600 sm:col-span-1"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Poin #6: Auto-Pulled Material Log */}
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-sm font-bold text-emerald-800 dark:text-emerald-300">
                    <Package className="h-4 w-4" />
                    Log Material Masuk & Terpakai ({reportDate}) — Otomatis dari Gudang
                  </h3>
                  <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                    Aman POV Klien (Tanpa Harga Beli)
                  </span>
                </div>
                {dailyMaterialSummary.items.length === 0 ? (
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Tidak ada transaksi Mutasi Barang pada tanggal {reportDate}. Data akan tampil otomatis saat gudang mencatat barang masuk/keluar pada tanggal ini.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-emerald-500/20 text-slate-600 dark:text-slate-300">
                          <th className="py-1.5 pr-3">Material</th>
                          <th className="py-1.5 pr-3">Masuk</th>
                          <th className="py-1.5 pr-3">Terpakai</th>
                          <th className="py-1.5 pr-3">Sumber</th>
                          <th className="py-1.5">Peruntukan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-emerald-500/10">
                        {dailyMaterialSummary.items.map((m) => (
                          <tr key={`${m.nama_barang}-${m.satuan}`}>
                            <td className="py-1.5 pr-3 font-medium text-slate-900 dark:text-white">{m.nama_barang}</td>
                            <td className="py-1.5 pr-3 font-semibold text-emerald-600 dark:text-emerald-400">
                              {m.qty_masuk > 0 ? `+${m.qty_masuk} ${m.satuan}` : '-'}
                            </td>
                            <td className="py-1.5 pr-3 font-semibold text-amber-600 dark:text-amber-400">
                              {m.qty_keluar > 0 ? `-${m.qty_keluar} ${m.satuan}` : '-'}
                            </td>
                            <td className="py-1.5 pr-3 text-slate-600 dark:text-slate-300">{m.sumber_label}</td>
                            <td className="py-1.5 text-slate-600 dark:text-slate-400">{m.catatan_ringkas}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: K3, CUACA & KENDALA */}
          {activeTab === 'K3_CUACA' && (
            <div className="space-y-5">
              {/* Poin #8: K3 / SMKK */}
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/60">
                <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
                  <ShieldCheck className="h-4 w-4 text-emerald-500" />
                  Pengendalian K3 (SMKK / HSE) & Catatan Mutu
                </h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Status K3 Hari Ini
                    </label>
                    <select
                      disabled={readOnly}
                      value={hseData.status_k3}
                      onChange={(e) =>
                        setHseData((prev) => ({ ...prev, status_k3: e.target.value as DailyHseStatus }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                    >
                      {(Object.keys(HSE_STATUS_LABEL) as DailyHseStatus[]).map((k) => (
                        <option key={k} value={k}>
                          {HSE_STATUS_LABEL[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Acuan Standar K3 Proyek
                    </label>
                    <input
                      type="text"
                      disabled={readOnly}
                      value={hseData.standar_k3_proyek || ''}
                      onChange={(e) => setHseData((prev) => ({ ...prev, standar_k3_proyek: e.target.value }))}
                      placeholder="Contoh: SMKK PUPR / ISO 45001 / Standar K3 Site"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    { key: 'toolbox_meeting_done', label: 'Pengarahan K3 Pagi (P5M)' },
                    { key: 'apd_wajib_lengkap', label: 'APD Wajib Lengkap' },
                    { key: 'izin_kerja_ptw_aktif', label: 'Izin Kerja (PTW) Aktif' },
                    { key: 'housekeeping_baik', label: 'Kebersihan & Kerapian Area' },
                  ].map((chk) => (
                    <label
                      key={chk.key}
                      className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      <input
                        type="checkbox"
                        disabled={readOnly}
                        checked={Boolean((hseData as any)[chk.key])}
                        onChange={(e) =>
                          setHseData((prev) => ({ ...prev, [chk.key]: e.target.checked }))
                        }
                        className="h-4 w-4 rounded text-emerald-600"
                      />
                      <span>{chk.label}</span>
                    </label>
                  ))}
                </div>
                <textarea
                  rows={2}
                  disabled={readOnly}
                  value={hseData.catatan_k3_mutu || ''}
                  onChange={(e) => setHseData((prev) => ({ ...prev, catatan_k3_mutu: e.target.value }))}
                  placeholder="Catatan K3, inspeksi mutu, atau temuan pengawasan hari ini..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                />

                {/* Efek Domino Izin Kerja (PTW / HSE) dari Klien pada Tab K3 */}
                {relevantPtwPermits.length > 0 && (
                  <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3">
                    <div className="mb-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                      Status Izin Kerja (PTW / HSE) di Wilayah {clientLabel}
                    </div>
                    <div className="space-y-1.5">
                      {relevantPtwPermits.map(({ reportNo: refNo, request: ptw, isExpired }) => (
                        <div
                          key={`${refNo}-${ptw.id}`}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white/80 px-2.5 py-1.5 text-[11px] dark:bg-slate-900/80"
                        >
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {ptw.jenis_izin_ptw ? `${ptw.jenis_izin_ptw}: ` : ''}
                            {ptw.uraian_permohonan}
                            {ptw.nomor_ptw ? ` (No. ${ptw.nomor_ptw})` : ''}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              isExpired
                                ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                                : ptw.status === 'DISETUJUI'
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {getClientRequestStatusLabel(ptw, reportDate)}
                            {ptw.berlaku_sampai ? ` · s.d. ${ptw.berlaku_sampai}` : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Poin #9: Cuaca */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
                    <CloudSun className="h-4 w-4 text-sky-500" />
                    Log Cuaca Lapangan & Dampak Henti Kerja
                  </h3>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() =>
                        setWeatherLogs((prev) => [
                          ...prev,
                          {
                            id: makeId('wx'),
                            rentang_jam: '17:00 - 19:00',
                            kondisi: 'CERAH',
                            dampak: 'NORMAL',
                            durasi_henti_menit: 0,
                          },
                        ])
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
                    >
                      <Plus className="h-3.5 w-3.5" /> Tambah Rentang Jam
                    </button>
                  )}
                </div>
                <div className="space-y-2">
                  {weatherLogs.map((wx, idx) => (
                    <div key={wx.id} className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 sm:grid-cols-12 dark:border-slate-700 dark:bg-slate-800/60">
                      <input
                        type="text"
                        disabled={readOnly}
                        value={wx.rentang_jam}
                        onChange={(e) =>
                          setWeatherLogs((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, rentang_jam: e.target.value } : x))
                          )
                        }
                        placeholder="07:00 - 12:00"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-3 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                      />
                      <select
                        disabled={readOnly}
                        value={wx.kondisi}
                        onChange={(e) =>
                          setWeatherLogs((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, kondisi: e.target.value as DailyWeatherCondition } : x
                            )
                          )
                        }
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-3 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                      >
                        {(Object.keys(WEATHER_CONDITION_LABEL) as DailyWeatherCondition[]).map((k) => (
                          <option key={k} value={k}>
                            {WEATHER_CONDITION_LABEL[k]}
                          </option>
                        ))}
                      </select>
                      <select
                        disabled={readOnly}
                        value={wx.dampak}
                        onChange={(e) =>
                          setWeatherLogs((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, dampak: e.target.value as 'NORMAL' | 'HENTI_KERJA' } : x
                            )
                          )
                        }
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-3 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                      >
                        <option value="NORMAL">Kerja Normal</option>
                        <option value="HENTI_KERJA">Henti Kerja</option>
                      </select>
                      <input
                        type="number"
                        min={0}
                        disabled={readOnly || wx.dampak !== 'HENTI_KERJA'}
                        value={wx.durasi_henti_menit || 0}
                        onChange={(e) =>
                          setWeatherLogs((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, durasi_henti_menit: Number(e.target.value) || 0 } : x
                            )
                          )
                        }
                        placeholder="Menit"
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs disabled:opacity-50 sm:col-span-2 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                      />
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => setWeatherLogs((prev) => prev.filter((_, i) => i !== idx))}
                          className="flex items-center justify-center rounded-lg border border-rose-500/20 bg-rose-500/10 p-1.5 text-rose-600 sm:col-span-1"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Poin #7: Kendala & Mitigasi */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
                    <AlertTriangle className="h-4 w-4 text-amber-500" />
                    Kendala Lapangan & Tindakan Korektif
                  </h3>
                  {!readOnly && (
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
                            pic: '',
                            status: 'TERBUKA',
                          },
                        ])
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                    >
                      <Plus className="h-3.5 w-3.5" /> Tambah Kendala
                    </button>
                  )}
                </div>
                {issuesLogs.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-300 p-3 text-xs text-slate-500 dark:border-slate-700">
                    Tidak ada kendala lapangan tercatat hari ini.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {issuesLogs.map((iss, idx) => (
                      <div key={iss.id} className="grid grid-cols-1 gap-2 rounded-xl border border-amber-500/20 bg-amber-500/5 p-2.5 sm:grid-cols-12">
                        <input
                          type="text"
                          disabled={readOnly}
                          value={iss.area_pekerjaan}
                          onChange={(e) =>
                            setIssuesLogs((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, area_pekerjaan: e.target.value } : x))
                            )
                          }
                          placeholder="Area / Pekerjaan"
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-3 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        <input
                          type="text"
                          disabled={readOnly}
                          value={iss.kendala}
                          onChange={(e) =>
                            setIssuesLogs((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, kendala: e.target.value } : x))
                            )
                          }
                          placeholder="Uraian kendala..."
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-4 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        <input
                          type="text"
                          disabled={readOnly}
                          value={iss.tindakan_korektif}
                          onChange={(e) =>
                            setIssuesLogs((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, tindakan_korektif: e.target.value } : x))
                            )
                          }
                          placeholder="Tindakan korektif / mitigasi..."
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-4 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        {!readOnly && (
                          <button
                            type="button"
                            onClick={() => setIssuesLogs((prev) => prev.filter((_, i) => i !== idx))}
                            className="flex items-center justify-center rounded-lg border border-rose-500/20 bg-rose-500/10 p-1.5 text-rose-600 sm:col-span-1"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: RENCANA ESOK HARI & PERMOHONAN KE KLIEN (POIN #10 & #13) */}
          {activeTab === 'RENCANA_KLIEN' && (
            <div className="space-y-5">
              {/* Poin #10: Rencana Esok Hari */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Rencana Kerja Esok Hari
                  </h3>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() =>
                        setNextDayPlan((prev) => [
                          ...prev,
                          {
                            id: makeId('plan'),
                            area_zona: '',
                            rencana_pekerjaan: '',
                            target_output: '',
                            kebutuhan_sumber_daya: '',
                          },
                        ])
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                    >
                      <Plus className="h-3.5 w-3.5" /> Tambah Rencana
                    </button>
                  )}
                </div>
                {nextDayPlan.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-300 p-3 text-xs text-slate-500 dark:border-slate-700">
                    Belum ada rencana kerja esok hari.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {nextDayPlan.map((p, idx) => (
                      <div key={p.id} className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 sm:grid-cols-12 dark:border-slate-700 dark:bg-slate-800/60">
                        <input
                          type="text"
                          disabled={readOnly}
                          value={p.area_zona}
                          onChange={(e) =>
                            setNextDayPlan((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, area_zona: e.target.value } : x))
                            )
                          }
                          placeholder="Area / Zona"
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-3 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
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
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-5 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        <input
                          type="text"
                          disabled={readOnly}
                          value={p.target_output || ''}
                          onChange={(e) =>
                            setNextDayPlan((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, target_output: e.target.value } : x))
                            )
                          }
                          placeholder="Target output"
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-3 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                        />
                        {!readOnly && (
                          <button
                            type="button"
                            onClick={() => setNextDayPlan((prev) => prev.filter((_, i) => i !== idx))}
                            className="flex items-center justify-center rounded-lg border border-rose-500/20 bg-rose-500/10 p-1.5 text-rose-600 sm:col-span-1"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* PERMOHONAN DUKUNGAN KLIEN */}
              <div className="space-y-2.5 rounded-xl border border-purple-500/30 bg-purple-500/5 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-sm font-bold text-purple-900 dark:text-purple-200">
                      <Send className="h-4 w-4 text-purple-500" />
                      Permohonan Dukungan Klien
                    </h3>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Pengajuan kebutuhan material, alat, izin kerja, atau keputusan teknis kepada{' '}
                      <strong className="text-slate-800 dark:text-slate-200">{clientLabel}</strong>.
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
                      className="inline-flex items-center gap-1 rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-700"
                    >
                      <Plus className="h-3.5 w-3.5" /> Ajukan Permohonan
                    </button>
                  )}
                </div>

                {clientRequests.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-purple-400/40 p-3 text-xs text-slate-600 dark:text-slate-400">
                    Tidak ada pengajuan permohonan dukungan kepada {clientLabel} pada tanggal ini.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {clientRequests.map((req, idx) => (
                      <div key={req.id} className="space-y-2 rounded-xl border border-purple-500/20 bg-white p-3 dark:bg-slate-900">
                        {/* Smart-Suggestion BOQ Jatah Klien saat kategori Material Jatah Klien dipilih */}
                        {!readOnly && req.kategori === 'MATERIAL_JATAH_KLIEN' && clientShortageItems.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-indigo-500/20 bg-indigo-500/5 px-2.5 py-1.5">
                            <span className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                              Tarik otomatis dari BOQ Jatah {clientLabel}:
                            </span>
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
                              className="flex-1 rounded-md border border-indigo-300 bg-white px-2 py-1 text-xs dark:border-indigo-700 dark:bg-slate-800 dark:text-white"
                            >
                              <option value="">-- Pilih item jatah klien yang belum tiba ({clientShortageItems.length} item) --</option>
                              {clientShortageItems.map((s) => (
                                <option key={s.boqItemId} value={s.boqItemId}>
                                  [{s.kodeBoq}] {s.namaBarang} — sisa {s.sisaBelumTiba} {s.satuan}
                                </option>
                              ))}
                            </select>
                          </div>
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
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-4 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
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
                            placeholder="Uraian permohonan (mis. Peminjaman forklift 2 jam / Pengiriman plat baja)..."
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-5 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                          />
                          <input
                            type="text"
                            disabled={readOnly}
                            value={req.spesifikasi_jumlah || ''}
                            onChange={(e) =>
                              setClientRequests((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, spesifikasi_jumlah: e.target.value } : x))
                              )
                            }
                            placeholder="Jumlah / Spesifikasi"
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-3 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                          />

                          <input
                            type="date"
                            disabled={readOnly}
                            value={req.kebutuhan_tanggal || ''}
                            onChange={(e) =>
                              setClientRequests((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, kebutuhan_tanggal: e.target.value } : x))
                              )
                            }
                            className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-3 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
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
                          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs sm:col-span-6 dark:border-slate-700 dark:bg-slate-800/70">
                            <span className="font-semibold text-purple-700 dark:text-purple-300">
                              Status: {getClientRequestStatusLabel(req)}
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              {req.tanggapan_klien
                                ? `· Tanggapan: ${req.tanggapan_klien}`
                                : `· Menunggu tanggapan ${clientLabel} di tab Permohonan`}
                            </span>
                          </div>
                          {!readOnly && (
                            <button
                              type="button"
                              onClick={() => setClientRequests((prev) => prev.filter((_, i) => i !== idx))}
                              className="flex items-center justify-center rounded-lg border border-rose-500/20 bg-rose-500/10 p-1.5 text-rose-600 sm:col-span-1"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>

                        {/* Input Khusus Izin Kerja (PTW) & Izin HSE di Wilayah Klien */}
                        {req.kategori === 'IZIN_KERJA_PTW' && (
                          <div className="grid grid-cols-1 gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-2.5 text-xs sm:grid-cols-12">
                            <select
                              disabled={readOnly}
                              value={req.jenis_izin_ptw || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setClientRequests((prev) =>
                                  prev.map((x, i) =>
                                    i === idx
                                      ? {
                                          ...x,
                                          jenis_izin_ptw: val,
                                          uraian_permohonan:
                                            x.uraian_permohonan ||
                                            (val ? `Permohonan Izin ${val}` : ''),
                                        }
                                      : x
                                  )
                                );
                              }}
                              className="rounded-md border border-emerald-300 bg-white px-2 py-1 text-xs sm:col-span-5 dark:border-emerald-700 dark:bg-slate-800 dark:text-white"
                            >
                              <option value="">-- Pilih Jenis Izin Kerja / HSE Klien --</option>
                              {PTW_PERMIT_TYPES.map((t) => (
                                <option key={t} value={t}>
                                  {t}
                                </option>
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
                              placeholder="No. PTW / Izin HSE (opsional)"
                              className="rounded-md border border-emerald-300 bg-white px-2 py-1 text-xs sm:col-span-3 dark:border-emerald-700 dark:bg-slate-800 dark:text-white"
                            />
                            <div className="flex items-center gap-1.5 sm:col-span-4">
                              <span className="shrink-0 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                                Berlaku s.d.
                              </span>
                              <input
                                type="date"
                                disabled={readOnly}
                                value={req.berlaku_sampai || ''}
                                onChange={(e) =>
                                  setClientRequests((prev) =>
                                    prev.map((x, i) =>
                                      i === idx ? { ...x, berlaku_sampai: e.target.value } : x
                                    )
                                  )
                                }
                                className="w-full rounded-md border border-emerald-300 bg-white px-2 py-1 text-xs dark:border-emerald-700 dark:bg-slate-800 dark:text-white"
                              />
                            </div>
                          </div>
                        )}

                        {/* Input Rencana Tanggal Kembali khusus Peminjaman Alat Klien */}
                        {req.kategori === 'PEMINJAMAN_ALAT' && (
                          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/25 bg-amber-500/5 px-2.5 py-1.5 text-xs">
                            <span className="font-semibold text-amber-800 dark:text-amber-300">
                              Rencana Tanggal Pengembalian Alat ke {clientLabel}:
                            </span>
                            <input
                              type="date"
                              disabled={readOnly}
                              value={req.tanggal_rencana_kembali || ''}
                              onChange={(e) =>
                                setClientRequests((prev) =>
                                  prev.map((x, i) =>
                                    i === idx ? { ...x, tanggal_rencana_kembali: e.target.value } : x
                                  )
                                )
                              }
                              className="rounded-md border border-amber-300 bg-white px-2 py-1 text-xs dark:border-amber-700 dark:bg-slate-800 dark:text-white"
                            />
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              (Setelah disetujui, alat otomatis terlacak di Log Peralatan sampai ditandai kembali)
                            </span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 5: FOTO DOKUMENTASI & PENGESAHAN */}
          {activeTab === 'FOTO_SAH' && (
            <div className="space-y-5">
              {/* Poin #11: Foto */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
                    <Camera className="h-4 w-4 text-blue-500" />
                    Lampiran Foto Dokumentasi Lapangan ({photoAttachments.length})
                  </h3>
                  {!readOnly && (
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
                  )}
                </div>

                {photoAttachments.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-slate-700">
                    Belum ada foto dokumentasi dilampirkan. Foto yang diunggah akan otomatis masuk ke halaman lampiran PDF resmi.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {photoAttachments.map((ph, idx) => (
                      <div
                        key={ph.id}
                        className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/70"
                      >
                        <div className="relative h-40 w-full bg-slate-200 dark:bg-slate-900">
                          <img src={ph.url} alt={ph.caption} className="h-full w-full object-cover" />
                          {!readOnly && (
                            <button
                              type="button"
                              onClick={() =>
                                setPhotoAttachments((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="absolute right-2 top-2 rounded-lg bg-rose-600/90 p-1.5 text-white hover:bg-rose-700"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        <div className="space-y-1.5 p-2.5">
                          <input
                            type="text"
                            disabled={readOnly}
                            value={ph.caption}
                            onChange={(e) =>
                              setPhotoAttachments((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, caption: e.target.value } : x))
                              )
                            }
                            placeholder="Keterangan foto..."
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                          />
                          <input
                            type="text"
                            disabled={readOnly}
                            value={ph.area || ''}
                            onChange={(e) =>
                              setPhotoAttachments((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, area: e.target.value } : x))
                              )
                            }
                            placeholder="Area / Zona"
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Pengesahan Internal Kontraktor & Tanda Terima Klien */}
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/60">
                <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  Pengesahan Internal Kontraktor & Tanda Terima Klien
                </h3>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-5">
                  {[
                    { step: '1. Dibuat', value: editingReport?.created_by_name || actorName },
                    { step: '2. Diperiksa', value: editingReport?.diperiksa_oleh || 'Menunggu Pengawas' },
                    { step: '3. Disetujui', value: editingReport?.disetujui_oleh || 'Menunggu Pimpinan' },
                    {
                      step: '4. Sah TTE Kontraktor',
                      value: editingReport?.mengetahui_oleh || 'Menunggu Pengesahan',
                    },
                    {
                      step: `5. Diketahui (${clientLabel})`,
                      value: editingReport?.client_acknowledged_by || 'Menunggu Tanda Terima Klien',
                    },
                  ].map((s) => (
                    <div
                      key={s.step}
                      className="rounded-lg border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900"
                    >
                      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{s.step}</div>
                      <div className="mt-0.5 text-xs font-bold text-slate-900 dark:text-white">{s.value}</div>
                    </div>
                  ))}
                </div>
                {editingReport?.tte_qr_code && (
                  <p className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                    Kode Verifikasi TTE: {editingReport.tte_qr_code}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {readOnly
              ? 'Mode baca — Anda dapat mengunduh PDF resmi yang bebas dari harga beli internal.'
              : 'Data material harian ditarik otomatis dari Gudang tanpa input ganda.'}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Tutup
            </button>
            {!readOnly && (
              <button
                type="button"
                disabled={saving}
                onClick={handleSubmit}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60"
              >
                {saving ? 'Menyimpan...' : editingReport ? 'Simpan Perubahan' : 'Terbitkan Laporan Harian'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
