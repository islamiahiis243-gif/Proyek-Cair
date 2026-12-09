import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  FileSpreadsheet,
  GitBranch,
  Layers,
  Pencil,
  Plus,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  DailyProgressReport,
  ItemBarang,
  ProjectSchedule,
  ProjectScheduleItem,
  ScheduleProviderTag,
  ScheduleWeeklyActualPoint,
} from '../types';
import {
  addDaysToIso,
  buildScheduleFromBoq,
  distributeItemWeeklyWeights,
  parseScheduleCsv,
  parseScheduleExcelBuffer,
  previewScheduleChangeImpact,
  reconcileScheduleDraftWithExisting,
  shiftScheduleWeeks,
} from '../lib/scheduleEngine';
import { getLocalDateIso } from '../lib/dailyProgressEngine';
import { formatRoleLabel, formatRupiah } from '../lib/formatters';

interface ScheduleSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingSchedule: ProjectSchedule | null;
  materials: ItemBarang[];
  dailyReports?: DailyProgressReport[];
  projectName?: string;
  contractorName?: string;
  activeRole?: string;
  onSave: (
    draft: Omit<ProjectSchedule, 'id' | 'project_id' | 'workspace_id' | 'created_at' | 'updated_at'>,
    options?: { changeReason?: string; changeSource?: string }
  ) => Promise<{ success: boolean; message: string }>;
}

type SetupMode = 'CSV' | 'BOQ' | 'EDIT';

export const ScheduleSetupModal: React.FC<ScheduleSetupModalProps> = ({
  isOpen,
  onClose,
  existingSchedule,
  materials,
  dailyReports = [],
  projectName,
  contractorName,
  activeRole,
  onSave,
}) => {
  const [qaStep, setQaStep] = useState<1 | 2 | 3>(1);
  const [mode, setMode] = useState<SetupMode>(() => (existingSchedule ? 'EDIT' : 'CSV'));
  const [csvText, setCsvText] = useState('');
  const [csvFileName, setCsvFileName] = useState('');
  const [excelParsedDraft, setExcelParsedDraft] = useState<
    Omit<ProjectSchedule, 'id' | 'project_id' | 'workspace_id' | 'created_at' | 'updated_at'> | null
  >(null);
  const [startDate, setStartDate] = useState(() => existingSchedule?.start_date || getLocalDateIso());
  const [totalWeeks, setTotalWeeks] = useState<number>(() => existingSchedule?.total_weeks || 13);
  const [retentionDays, setRetentionDays] = useState<number>(() => existingSchedule?.retention_days ?? 30);
  const [revision, setRevision] = useState(() => existingSchedule?.revision || '01');
  const [scheduleTitle, setScheduleTitle] = useState(
    () => existingSchedule?.title || 'Time Schedule & Kurva "S"'
  );
  const [workName, setWorkName] = useState(() => existingSchedule?.work_name || projectName || '');
  const [location, setLocation] = useState(() => existingSchedule?.location || '');
  const [boqRef, setBoqRef] = useState(() => existingSchedule?.boq_ref || '');

  const [draftItems, setDraftItems] = useState<ProjectScheduleItem[]>([]);
  const [draftWeekDates, setDraftWeekDates] = useState<ProjectSchedule['week_dates']>([]);
  const [draftWeeklySeries, setDraftWeeklySeries] = useState<ScheduleWeeklyActualPoint[]>([]);
  const [draftRetentionDate, setDraftRetentionDate] = useState<string | null>(null);
  const [draftTotalBudgetRp, setDraftTotalBudgetRp] = useState<number>(0);

  const [preserveByBoqRef, setPreserveByBoqRef] = useState(true);
  const [changeReason, setChangeReason] = useState('');

  const [warnings, setWarnings] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setQaStep(1);
    setMode(existingSchedule ? 'EDIT' : 'CSV');
    setErrorMsg('');
    setWarnings([]);
    setCsvText('');
    setCsvFileName('');
    setExcelParsedDraft(null);
    setStartDate(existingSchedule?.start_date || getLocalDateIso());
    setTotalWeeks(existingSchedule?.total_weeks || 13);
    setRetentionDays(existingSchedule?.retention_days ?? 30);
    const nextRevNum = existingSchedule
      ? String((parseInt(String(existingSchedule.revision || '1'), 10) || 1) + 1).padStart(2, '0')
      : '01';
    setRevision(nextRevNum);
    setScheduleTitle(existingSchedule?.title || 'Time Schedule & Kurva "S"');
    setWorkName(existingSchedule?.work_name || projectName || '');
    setLocation(existingSchedule?.location || '');
    setBoqRef(existingSchedule?.boq_ref || '');
    setDraftItems(existingSchedule?.items || []);
    setDraftWeekDates(existingSchedule?.week_dates || []);
    setDraftWeeklySeries(existingSchedule?.weekly_actual_series || []);
    setDraftRetentionDate(existingSchedule?.retention_date || null);
    setDraftTotalBudgetRp(existingSchedule?.total_budget_rp || 0);
    setPreserveByBoqRef(true);
    setChangeReason('');
  }, [isOpen, existingSchedule, projectName]);

  const dominoPreview = useMemo(
    () =>
      previewScheduleChangeImpact(
        existingSchedule,
        draftItems,
        draftTotalBudgetRp,
        dailyReports,
        materials,
        { preserveByBoqRef }
      ),
    [existingSchedule, draftItems, draftTotalBudgetRp, dailyReports, materials, preserveByBoqRef]
  );

  if (!isOpen) return null;

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvFileName(file.name);
    setErrorMsg('');
    setWarnings([]);
    setExcelParsedDraft(null);

    if (/\.(xlsx|xls)$/i.test(file.name)) {
      try {
        const buffer = await file.arrayBuffer();
        const parsed = parseScheduleExcelBuffer(buffer);
        if (!parsed.success || !parsed.draft) {
          setErrorMsg(parsed.error || 'Format Excel tidak dikenali.');
          return;
        }
        setExcelParsedDraft(parsed.draft);
        setWarnings(parsed.warnings);
      } catch (err: any) {
        setErrorMsg(err?.message || 'Gagal membaca berkas Excel.');
      }
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(String(reader.result || ''));
    };
    reader.readAsText(file);
  };

  const handleNextStep = () => {
    setErrorMsg('');
    if (qaStep === 1) {
      if (mode === 'EDIT') {
        if (!existingSchedule || existingSchedule.items.length === 0) {
          setErrorMsg('Belum ada jadwal aktif untuk diedit.');
          return;
        }
        setDraftItems(existingSchedule.items);
        setDraftWeekDates(existingSchedule.week_dates);
        setDraftWeeklySeries(existingSchedule.weekly_actual_series || []);
        setDraftRetentionDate(existingSchedule.retention_date || null);
        setDraftTotalBudgetRp(existingSchedule.total_budget_rp);
        setQaStep(2);
        return;
      }

      if (mode === 'CSV') {
        if (excelParsedDraft) {
          setStartDate(excelParsedDraft.start_date);
          setTotalWeeks(excelParsedDraft.total_weeks);
          setRetentionDays(excelParsedDraft.retention_days);
          if (excelParsedDraft.title) setScheduleTitle(excelParsedDraft.title);
          if (excelParsedDraft.work_name) setWorkName(excelParsedDraft.work_name);
          if (excelParsedDraft.location) setLocation(excelParsedDraft.location);
          if (excelParsedDraft.boq_ref) setBoqRef(excelParsedDraft.boq_ref);
          setDraftItems(excelParsedDraft.items);
          setDraftWeekDates(excelParsedDraft.week_dates);
          setDraftWeeklySeries(excelParsedDraft.weekly_actual_series || []);
          setDraftRetentionDate(excelParsedDraft.retention_date || null);
          setDraftTotalBudgetRp(excelParsedDraft.total_budget_rp);
          setQaStep(2);
          return;
        }

        if (!csvText.trim()) {
          if (existingSchedule && existingSchedule.items.length > 0) {
            // Izinkan lanjut mengedit jadwal aktif tanpa unggah ulang CSV
            setDraftItems(existingSchedule.items);
            setDraftWeekDates(existingSchedule.week_dates);
            setDraftWeeklySeries(existingSchedule.weekly_actual_series || []);
            setDraftRetentionDate(existingSchedule.retention_date || null);
            setDraftTotalBudgetRp(existingSchedule.total_budget_rp);
            setQaStep(2);
            return;
          }
          setErrorMsg('Pilih berkas Excel (.xlsx) / CSV atau tempel isi CSV Time Schedule terlebih dahulu.');
          return;
        }
        const parsed = parseScheduleCsv(csvText);
        if (!parsed.success || !parsed.draft) {
          setErrorMsg(parsed.error || 'Format CSV tidak dikenali.');
          return;
        }
        setStartDate(parsed.draft.start_date);
        setTotalWeeks(parsed.draft.total_weeks);
        setRetentionDays(parsed.draft.retention_days);
        if (parsed.draft.title) setScheduleTitle(parsed.draft.title);
        if (parsed.draft.work_name) setWorkName(parsed.draft.work_name);
        if (parsed.draft.location) setLocation(parsed.draft.location);
        if (parsed.draft.boq_ref) setBoqRef(parsed.draft.boq_ref);
        setDraftItems(parsed.draft.items);
        setDraftWeekDates(parsed.draft.week_dates);
        setDraftWeeklySeries(parsed.draft.weekly_actual_series || []);
        setDraftRetentionDate(parsed.draft.retention_date || null);
        setDraftTotalBudgetRp(parsed.draft.total_budget_rp);
        setWarnings(parsed.warnings);
        setQaStep(2);
        return;
      }

      // Mode BOQ
      const built = buildScheduleFromBoq(materials, startDate, totalWeeks, retentionDays, {
        workName: workName || projectName,
        location,
        contractorName,
      });
      if (built.items.length === 0) {
        setErrorMsg('Belum ada item BOQ bernilai anggaran di proyek ini. Gunakan jalur Impor Excel/CSV atau lengkapi BOQ dulu.');
        return;
      }
      setDraftItems(built.items);
      setDraftWeekDates(built.week_dates);
      setDraftWeeklySeries([]);
      setDraftRetentionDate(built.retention_date || null);
      setDraftTotalBudgetRp(built.total_budget_rp);
      setWarnings([]);
      setQaStep(2);
      return;
    }

    if (qaStep === 2) {
      if (draftItems.length === 0) {
        setErrorMsg('Minimal harus ada 1 sub-divisi pekerjaan.');
        return;
      }
      // Regenerate week_dates jika user ubah tanggal mulai / jumlah minggu
      const safeWeeks = Math.max(1, Math.min(104, Number(totalWeeks) || 12));
      const newWeeks = Array.from({ length: safeWeeks }, (_, i) => ({
        week: i + 1,
        label: `M${i + 1}`,
        date: draftWeekDates[i]?.date && draftWeekDates.length === safeWeeks && draftWeekDates[0]?.date === startDate
          ? draftWeekDates[i].date
          : addDaysToIso(startDate, i * 7),
      }));
      setDraftWeekDates(newWeeks);
      if (retentionDays > 0) {
        const lastEnd = addDaysToIso(newWeeks[newWeeks.length - 1].date, 7);
        setDraftRetentionDate(addDaysToIso(lastEnd, retentionDays));
      } else {
        setDraftRetentionDate(null);
      }
      setQaStep(3);
    }
  };

  const handleChangeTotalWeeks = (rawWeeks: number) => {
    const safeWeeks = Math.max(1, Math.min(104, Math.round(Number(rawWeeks) || 12)));
    setTotalWeeks(safeWeeks);
    setDraftItems((prev) =>
      prev.map((it) => {
        if (it.start_week <= safeWeeks && it.end_week <= safeWeeks) return it;
        const clampedStart = Math.max(1, Math.min(safeWeeks, it.start_week));
        const clampedEnd = Math.max(clampedStart, Math.min(safeWeeks, it.end_week));
        return {
          ...it,
          start_week: clampedStart,
          end_week: clampedEnd,
          weekly_weights: distributeItemWeeklyWeights(
            it.weight_pct,
            clampedStart,
            clampedEnd,
            safeWeeks
          ),
        };
      })
    );
  };

  const handleUpdateItemWeeks = (idx: number, field: 'start_week' | 'end_week', val: number) => {
    const safeWeeks = Math.max(1, totalWeeks);
    setDraftItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const nextStart = field === 'start_week' ? Math.max(1, Math.min(safeWeeks, val)) : it.start_week;
        const nextEnd =
          field === 'end_week'
            ? Math.max(nextStart, Math.min(safeWeeks, val))
            : Math.max(nextStart, it.end_week);
        if (nextStart === it.start_week && nextEnd === it.end_week) return it;
        return {
          ...it,
          start_week: nextStart,
          end_week: nextEnd,
          weekly_weights: distributeItemWeeklyWeights(it.weight_pct, nextStart, nextEnd, safeWeeks),
        };
      })
    );
  };

  const handleToggleTimeBased = (idx: number) => {
    setDraftItems((prev) =>
      prev.map((it, i) => (i === idx ? { ...it, is_time_based: !it.is_time_based } : it))
    );
  };

  const handleCycleProvider = (idx: number) => {
    const order: ScheduleProviderTag[] = ['KONTRAKTOR', 'CAMPURAN', 'KLIEN'];
    setDraftItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const curr = it.provider_responsibility || 'KONTRAKTOR';
        const next = order[(order.indexOf(curr) + 1) % order.length];
        return { ...it, provider_responsibility: next };
      })
    );
  };

  const handleShiftAllWeeks = (delta: number) => {
    setDraftItems((prev) => shiftScheduleWeeks(prev, delta, totalWeeks));
  };

  const handleNormalizeWeightsTo100 = () => {
    const sum = draftItems.reduce((s, it) => s + Number(it.weight_pct || 0), 0);
    if (sum <= 0) return;
    setDraftItems((prev) =>
      prev.map((it) => {
        const nextW = Math.round(((Number(it.weight_pct || 0) / sum) * 100) * 100) / 100;
        return {
          ...it,
          weight_pct: nextW,
          weekly_weights: distributeItemWeeklyWeights(nextW, it.start_week, it.end_week, totalWeeks),
        };
      })
    );
  };

  const handleAddBlankRow = () => {
    const nextCode = `X.${draftItems.length + 1}`;
    const newRow: ProjectScheduleItem = {
      id: `manual-${Date.now()}`,
      wbs_code: nextCode,
      boq_ref: '',
      division_code: draftItems[draftItems.length - 1]?.division_code || 'I. PEKERJAAN TAMBAHAN',
      name: 'Pekerjaan Tambahan Baru',
      budget_rp: 0,
      weight_pct: 0,
      start_week: 1,
      end_week: Math.min(totalWeeks, 2),
      weekly_weights: {},
      actual_pct: 0,
      daily_status: 'BELUM_MULAI',
      provider_responsibility: 'KONTRAKTOR',
    };
    setDraftItems((prev) => [...prev, newRow]);
  };

  const handleRemoveRow = (idx: number) => {
    if (draftItems.length <= 1) return;
    setDraftItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (qaStep < 3) {
      handleNextStep();
      return;
    }
    setSaving(true);
    setErrorMsg('');
    const reconciledItems = reconcileScheduleDraftWithExisting(existingSchedule, draftItems, {
      preserveByBoqRef,
    });
    const sourceLabel =
      mode === 'EDIT' ? 'EDIT' : mode === 'BOQ' ? 'BOQ' : excelParsedDraft ? 'EXCEL' : 'CSV';
    const res = await onSave(
      {
        title: scheduleTitle.trim() || 'Time Schedule & Kurva "S"',
        work_name: workName.trim() || projectName || undefined,
        location: location.trim() || undefined,
        boq_ref: boqRef.trim() || undefined,
        contractor_name: contractorName || undefined,
        revision: revision.trim() || '01',
        revision_reason: changeReason.trim() || undefined,
        start_date: startDate,
        total_weeks: totalWeeks,
        retention_days: retentionDays,
        retention_date: draftRetentionDate,
        total_budget_rp: draftTotalBudgetRp,
        week_dates: draftWeekDates,
        weekly_actual_series:
          draftWeeklySeries.length > 0
            ? draftWeeklySeries
            : existingSchedule?.weekly_actual_series || [],
        items: reconciledItems,
      },
      {
        changeReason: changeReason.trim() || `Pembaruan jadwal (${sourceLabel}) ke Rev. ${revision.trim() || '01'}`,
        changeSource: sourceLabel,
      }
    );
    setSaving(false);
    if (!res.success) {
      setErrorMsg(res.message);
      return;
    }
    onClose();
  };

  const totalWeightPct = draftItems.reduce((s, it) => s + Number(it.weight_pct || 0), 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 sm:p-5 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-blue-50/60 px-6 py-4 dark:border-slate-800 dark:bg-blue-950/30">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                {existingSchedule ? 'Perbarui Jadwal Induk & Kurva "S"' : 'Atur Jadwal Induk & Kurva "S" Proyek'}
              </h3>
              <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-bold text-blue-800 dark:bg-blue-900/60 dark:text-blue-200">
                {formatRoleLabel(activeRole || 'Pengawas')}
              </span>
            </div>
            <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300">
              Kartu {qaStep} dari 3 —{' '}
              {qaStep === 1
                ? 'Pilih Sumber Jadwal'
                : qaStep === 2
                ? 'Sesuaikan Rentang Minggu Sub-Divisi'
                : 'Konfirmasi Akhir Ya / Tidak'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-2xl p-2 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Progress Bar Interaktif */}
        <div className="grid grid-cols-3 gap-2 px-6 pt-4">
          {([1, 2, 3] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                if (s <= qaStep) setQaStep(s);
              }}
              className={`h-2.5 rounded-full transition-colors cursor-pointer ${
                s <= qaStep ? 'bg-blue-600 dark:bg-blue-400' : 'bg-slate-200 dark:bg-slate-800'
              }`}
            />
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-5 overflow-y-auto p-6">
            {errorMsg && (
              <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* KARTU 1: SUMBER JADWAL */}
            {qaStep === 1 && (
              <div className="space-y-5">
                <div>
                  <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                    Bagaimana Anda ingin menyusun Jadwal &amp; Kurva &ldquo;S&rdquo; proyek ini?
                  </h4>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                    Pilih impor langsung dari berkas CSV jadwal proyek, atau biarkan sistem membentuk otomatis dari BOQ aktif.
                  </p>
                </div>

                <div className={`grid grid-cols-1 gap-4 ${existingSchedule ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('CSV');
                      setErrorMsg('');
                    }}
                    className={`flex flex-col items-start gap-2.5 rounded-2xl border-2 p-5 text-left transition-all cursor-pointer ${
                      mode === 'CSV'
                        ? 'border-blue-600 bg-blue-50/80 shadow-sm dark:border-blue-400 dark:bg-blue-950/40'
                        : 'border-slate-200 hover:border-blue-300 dark:border-slate-800 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-300">
                      <FileSpreadsheet className="h-6 w-6" />
                    </div>
                    <div>
                      <div className="text-base font-extrabold text-slate-900 dark:text-white">
                        Impor Excel (.xlsx) / CSV
                      </div>
                      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                        Membaca langsung file Excel IMK / Kurva S atau CSV tanpa konversi manual.
                      </p>
                    </div>
                  </button>

                  {existingSchedule && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('EDIT');
                        setErrorMsg('');
                      }}
                      className={`flex flex-col items-start gap-2.5 rounded-2xl border-2 p-5 text-left transition-all cursor-pointer ${
                        mode === 'EDIT'
                          ? 'border-indigo-600 bg-indigo-50/80 shadow-sm dark:border-indigo-400 dark:bg-indigo-950/40'
                          : 'border-slate-200 hover:border-indigo-300 dark:border-slate-800 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-100 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-300">
                        <Pencil className="h-6 w-6" />
                      </div>
                      <div>
                        <div className="text-base font-extrabold text-slate-900 dark:text-white">
                          Edit Jadwal Aktif
                        </div>
                        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                          Geser minggu, ubah sub-pekerjaan, bobot, `boq_ref`, atau tanggungan pihak.
                        </p>
                      </div>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setMode('BOQ');
                      setErrorMsg('');
                    }}
                    className={`flex flex-col items-start gap-2.5 rounded-2xl border-2 p-5 text-left transition-all cursor-pointer ${
                      mode === 'BOQ'
                        ? 'border-emerald-600 bg-emerald-50/80 shadow-sm dark:border-emerald-400 dark:bg-emerald-950/40'
                        : 'border-slate-200 hover:border-emerald-300 dark:border-slate-800 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300">
                      <Layers className="h-6 w-6" />
                    </div>
                    <div>
                      <div className="text-base font-extrabold text-slate-900 dark:text-white">
                        Susun Otomatis dari BOQ
                      </div>
                      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                        Menarik sub-divisi &amp; menghitung bobot 100% langsung dari BOQ aktif ({materials.length} pos).
                      </p>
                    </div>
                  </button>
                </div>

                {mode === 'EDIT' ? (
                  <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 text-sm text-indigo-900 dark:border-indigo-800 dark:bg-indigo-950/30 dark:text-indigo-200">
                    Jadwal aktif saat ini (<strong>Rev. {existingSchedule?.revision}</strong> ·{' '}
                    <strong>{existingSchedule?.items.length || 0} sub-pekerjaan</strong> ·{' '}
                    <strong>{existingSchedule?.total_weeks || 0} minggu</strong>) siap disesuaikan di langkah berikutnya. Versi lama akan otomatis diarsipkan ke Riwayat Revisi.
                  </div>
                ) : mode === 'CSV' ? (
                  <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-800/30">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        Unggah Berkas Excel (.xlsx / .xls) atau CSV Time Schedule
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700">
                        <Upload className="h-3.5 w-3.5" />
                        <span>{csvFileName ? 'Ganti Berkas' : 'Pilih Excel / CSV'}</span>
                        <input
                          type="file"
                          accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                          onChange={handleFileUpload}
                          className="hidden"
                        />
                      </label>
                    </div>
                    {csvFileName && (
                      <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                        Berkas dimuat: {csvFileName}
                        {excelParsedDraft ? ` (${excelParsedDraft.items.length} sub-pekerjaan, ${excelParsedDraft.total_weeks} minggu terdeteksi)` : ''}
                      </div>
                    )}
                    <div>
                      <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        Atau tempel teks CSV langsung di sini:
                      </label>
                      <textarea
                        rows={5}
                        value={csvText}
                        onChange={(e) => setCsvText(e.target.value)}
                        placeholder='Tempel isi CSV Time Schedule & Kurva "S" di sini...'
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white p-2.5 font-mono text-[11px] text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      />
                    </div>
                    {existingSchedule && !csvText.trim() && (
                      <p className="text-[11px] text-blue-700 dark:text-blue-300">
                        Tips: Klik <strong>Lanjut</strong> tanpa mengunggah berkas jika hanya ingin menyesuaikan minggu jadwal yang sudah ada.
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50/60 p-5 dark:border-slate-800 dark:bg-slate-800/30">
                    <div className="space-y-2">
                      <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
                        Pilih Durasi Cepat Jadwal Proyek:
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {[8, 11, 12, 16, 24].map((wk) => (
                          <button
                            key={wk}
                            type="button"
                            onClick={() => handleChangeTotalWeeks(wk)}
                            className={`rounded-xl border-2 px-4 py-2 text-sm font-extrabold transition-all cursor-pointer ${
                              totalWeeks === wk
                                ? 'border-emerald-600 bg-emerald-600 text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                            }`}
                          >
                            {wk} Minggu
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                      <div>
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">
                          Tanggal Mulai Proyek
                        </label>
                        <input
                          type="date"
                          value={startDate}
                          onChange={(e) => setStartDate(e.target.value)}
                          className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">
                          Durasi (Minggu)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={104}
                          value={totalWeeks}
                          onChange={(e) => handleChangeTotalWeeks(Number(e.target.value) || 12)}
                          className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">
                          Masa Retensi (Hari)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={365}
                          value={retentionDays}
                          onChange={(e) => setRetentionDays(Math.max(0, Number(e.target.value) || 0))}
                          className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* KARTU 2: PENYESUAIAN MINGGU & METADATA */}
            {qaStep === 2 && (
              <div className="space-y-5">
                <div>
                  <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                    Apakah rentang minggu dan dasar hitung tiap paket sudah sesuai?
                  </h4>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                    Sesuaikan minggu mulai–selesai atau klik tombol dasar hitung untuk beralih antara <strong>Fisik &amp; Gudang</strong> dan <strong>Hari Kalender</strong>.
                  </p>
                </div>

                {warnings.length > 0 && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    {warnings.map((w, i) => (
                      <div key={i}>• {w}</div>
                    ))}
                  </div>
                )}

                <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                      Pilihan Cepat Durasi Jadwal:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {[8, 11, 12, 16, 24].map((wk) => (
                        <button
                          key={wk}
                          type="button"
                          onClick={() => handleChangeTotalWeeks(wk)}
                          className={`rounded-xl border px-3 py-1.5 text-xs font-extrabold transition-all cursor-pointer ${
                            totalWeeks === wk
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-slate-300 bg-white text-slate-700 hover:border-blue-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                          }`}
                        >
                          {wk} Minggu
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
                        Tanggal Mulai
                      </label>
                      <input
                        type="date"
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
                        Durasi (Minggu)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={104}
                        value={totalWeeks}
                        onChange={(e) => handleChangeTotalWeeks(Number(e.target.value) || 12)}
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
                        Nomor Revisi Jadwal
                      </label>
                      <input
                        type="text"
                        value={revision}
                        onChange={(e) => setRevision(e.target.value)}
                        placeholder="01"
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-800/40">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300">Aksi Cepat:</span>
                    <button
                      type="button"
                      onClick={() => handleShiftAllWeeks(-1)}
                      className="rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
                    >
                      ← Majukan 1 Minggu
                    </button>
                    <button
                      type="button"
                      onClick={() => handleShiftAllWeeks(1)}
                      className="rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
                    >
                      Mundurkan 1 Minggu →
                    </button>
                    {Math.abs(totalWeightPct - 100) > 0.05 && (
                      <button
                        type="button"
                        onClick={handleNormalizeWeightsTo100}
                        className="rounded-xl bg-amber-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-amber-700 cursor-pointer"
                      >
                        Normalkan Bobot ({totalWeightPct.toFixed(2)}% → 100%)
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleAddBlankRow}
                    className="inline-flex items-center gap-1 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Tambah Sub-Pekerjaan</span>
                  </button>
                </div>

                <div className="max-h-80 overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="sticky top-0 z-10 bg-slate-100 text-xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      <tr>
                        <th className="px-3.5 py-2.5">Kode, Uraian &amp; Ref. BOQ</th>
                        <th className="px-2.5 py-2.5 text-right">Bobot (%)</th>
                        <th className="px-2.5 py-2.5 text-center">Mulai</th>
                        <th className="px-2.5 py-2.5 text-center">Selesai</th>
                        <th className="px-3 py-2.5 text-center">Tanggungan</th>
                        <th className="px-2 py-2.5 text-center">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {draftItems.map((it, idx) => (
                        <tr key={it.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="px-3.5 py-2.5 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <input
                                type="text"
                                value={it.wbs_code}
                                onChange={(e) =>
                                  setDraftItems((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, wbs_code: e.target.value } : r))
                                  )
                                }
                                className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-0.5 font-mono text-xs font-extrabold text-blue-700 dark:border-slate-700 dark:bg-slate-900 dark:text-blue-300"
                              />
                              <input
                                type="text"
                                value={it.boq_ref || ''}
                                onChange={(e) =>
                                  setDraftItems((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, boq_ref: e.target.value } : r))
                                  )
                                }
                                placeholder="Ref BOQ (mis. I.B + IV.B.1)"
                                className="w-40 rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                              />
                            </div>
                            <input
                              type="text"
                              value={it.name}
                              onChange={(e) =>
                                setDraftItems((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r))
                                )
                              }
                              className="w-full rounded-lg border border-transparent bg-transparent px-1 py-0.5 font-semibold text-slate-800 hover:border-slate-300 focus:border-blue-500 focus:bg-white dark:text-slate-200 dark:focus:bg-slate-900"
                            />
                          </td>
                          <td className="px-2.5 py-2.5 text-right">
                            <input
                              type="number"
                              step="0.01"
                              min={0}
                              max={100}
                              value={it.weight_pct}
                              onChange={(e) => {
                                const nextW = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                                setDraftItems((prev) =>
                                  prev.map((r, i) =>
                                    i === idx
                                      ? {
                                          ...r,
                                          weight_pct: nextW,
                                          weekly_weights: distributeItemWeeklyWeights(
                                            nextW,
                                            r.start_week,
                                            r.end_week,
                                            totalWeeks
                                          ),
                                        }
                                      : r
                                  )
                                );
                              }}
                              className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-right font-mono text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                            />
                          </td>
                          <td className="px-2 py-2.5 text-center">
                            <select
                              value={it.start_week}
                              onChange={(e) => handleUpdateItemWeeks(idx, 'start_week', Number(e.target.value))}
                              className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold dark:border-slate-700 dark:bg-slate-900 dark:text-white cursor-pointer"
                            >
                              {Array.from({ length: totalWeeks }, (_, w) => (
                                <option key={w + 1} value={w + 1}>
                                  M{w + 1}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-2.5 text-center">
                            <select
                              value={it.end_week}
                              onChange={(e) => handleUpdateItemWeeks(idx, 'end_week', Number(e.target.value))}
                              className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold dark:border-slate-700 dark:bg-slate-900 dark:text-white cursor-pointer"
                            >
                              {Array.from({ length: totalWeeks }, (_, w) => (
                                <option key={w + 1} value={w + 1} disabled={w + 1 < it.start_week}>
                                  M{w + 1}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <button
                              type="button"
                              onClick={() => handleCycleProvider(idx)}
                              className={`inline-flex items-center justify-center rounded-xl border-2 px-2.5 py-1 text-[11px] font-extrabold transition-all cursor-pointer ${
                                it.provider_responsibility === 'KLIEN'
                                  ? 'border-sky-500 bg-sky-50 text-sky-800 dark:bg-sky-950/40 dark:text-sky-200'
                                  : it.provider_responsibility === 'CAMPURAN'
                                  ? 'border-amber-500 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
                                  : 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
                              }`}
                            >
                              {it.provider_responsibility === 'KLIEN'
                                ? 'Klien'
                                : it.provider_responsibility === 'CAMPURAN'
                                ? 'Campuran'
                                : 'Kontraktor'}
                            </button>
                          </td>
                          <td className="px-2 py-2.5 text-center">
                            <button
                              type="button"
                              onClick={() => handleRemoveRow(idx)}
                              disabled={draftItems.length <= 1}
                              title="Hapus sub-pekerjaan"
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30 cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* KARTU 3: RINGKASAN & KONFIRMASI YA / TIDAK */}
            {qaStep === 3 && (
              <div className="space-y-5">
                <div>
                  <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                    Apakah Jadwal Induk &amp; Kurva &ldquo;S&rdquo; ini siap disimpan?
                  </h4>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                    Seluruh Laporan Harian, grafik Kurva &ldquo;S&rdquo;, Pos Jasa otomatis, dan peringatan dini material 2 minggu ke depan langsung tersinkron.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/50">
                    <div className="text-xs font-bold uppercase text-slate-500">Sub-Divisi</div>
                    <div className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white">
                      {draftItems.length} Pos
                    </div>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/50">
                    <div className="text-xs font-bold uppercase text-slate-500">Durasi Jadwal</div>
                    <div className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white">
                      {totalWeeks} Minggu
                    </div>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/50">
                    <div className="text-xs font-bold uppercase text-slate-500">Total Bobot</div>
                    <div className="mt-1 text-xl font-extrabold text-blue-700 dark:text-blue-300">
                      {totalWeightPct.toFixed(2)}%
                    </div>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/50">
                    <div className="text-xs font-bold uppercase text-slate-500">Mulai &amp; Retensi</div>
                    <div className="mt-1 flex items-center gap-1.5 text-sm font-extrabold text-slate-900 dark:text-white">
                      <Calendar className="h-4 w-4 text-slate-400" />
                      <span>{startDate}</span>
                    </div>
                    {draftRetentionDate && (
                      <div className="text-xs text-slate-500 mt-0.5">Retensi: {draftRetentionDate}</div>
                    )}
                  </div>
                </div>

                {existingSchedule && (
                  <div className="space-y-3 rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 dark:border-indigo-800 dark:bg-indigo-950/30">
                    <div className="flex items-center gap-2 text-sm font-extrabold text-indigo-950 dark:text-indigo-100">
                      <GitBranch className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                      <span>Pratinjau Efek Domino &amp; Arsip Revisi (Rev. {existingSchedule.revision} → Rev. {revision})</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                      <div className="rounded-xl bg-white/80 p-2.5 dark:bg-slate-900/70">
                        <div className="text-slate-500">WBS Cocok Langsung</div>
                        <div className="font-extrabold text-emerald-700 dark:text-emerald-300">
                          {dominoPreview.exactWbsMatches} pos (progres utuh)
                        </div>
                      </div>
                      <div className="rounded-xl bg-white/80 p-2.5 dark:bg-slate-900/70">
                        <div className="text-slate-500">Cocok via Ref. BOQ</div>
                        <div className="font-extrabold text-blue-700 dark:text-blue-300">
                          {dominoPreview.boqRefMatches} pos
                        </div>
                      </div>
                      <div className="rounded-xl bg-white/80 p-2.5 dark:bg-slate-900/70">
                        <div className="text-slate-500">Pos Baru / Dihapus</div>
                        <div className="font-extrabold text-amber-700 dark:text-amber-300">
                          +{dominoPreview.newWbsCount} baru · -{dominoPreview.removedWbsCount} lama
                        </div>
                      </div>
                      <div className="rounded-xl bg-white/80 p-2.5 dark:bg-slate-900/70">
                        <div className="text-slate-500">Kunci &amp; Laporan</div>
                        <div className="font-extrabold text-slate-800 dark:text-slate-200">
                          {dominoPreview.preservedLockedCount} terkunci · {dominoPreview.affectedDailyReportsCount} laporan
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setPreserveByBoqRef((v) => !v)}
                      className={`w-full rounded-xl border-2 px-3.5 py-2.5 text-left text-xs font-bold transition-all cursor-pointer ${
                        preserveByBoqRef
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'
                          : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                      }`}
                    >
                      {preserveByBoqRef ? '✓ ' : '○ '}Pertahankan progres aktual &amp; kunci atasan otomatis lewat kecocokan Ref. BOQ bila kode WBS berubah
                    </button>

                    <div className="space-y-1.5">
                      <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                        Alasan Perubahan / Arsip Revisi:
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          'Addendum Waktu / Reschedule',
                          'Penyelarasan Format Kurva S Klien',
                          'Penyesuaian Urutan & Bobot Kerja',
                        ].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setChangeReason(preset)}
                            className={`rounded-xl border px-2.5 py-1 text-[11px] font-bold cursor-pointer ${
                              changeReason === preset
                                ? 'border-indigo-600 bg-indigo-600 text-white'
                                : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                            }`}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        value={changeReason}
                        onChange={(e) => setChangeReason(e.target.value)}
                        placeholder="Tulis alasan revisi jadwal untuk arsip audit..."
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Footer Navigasi QA Cards */}
          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-900">
            <button
              type="button"
              disabled={saving}
              onClick={() => (qaStep === 1 ? onClose() : setQaStep((s) => (s - 1) as 1 | 2 | 3))}
              className="inline-flex items-center gap-2 rounded-2xl border border-slate-300 px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
            >
              {qaStep > 1 && <ArrowLeft className="h-4 w-4" />}
              <span>{qaStep === 1 ? 'Tidak, Tutup' : 'Kembali'}</span>
            </button>

            {qaStep < 3 ? (
              <button
                key="schedule-next-btn"
                type="button"
                onClick={handleNextStep}
                className="inline-flex items-center gap-2 rounded-2xl bg-blue-600 px-6 py-3 text-sm font-extrabold text-white shadow-md hover:bg-blue-700 cursor-pointer"
              >
                <span>Lanjut</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            ) : (
              <button
                key="schedule-submit-btn"
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-6 py-3 text-sm font-extrabold text-white shadow-md hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                <Save className="h-4 w-4" />
                <span>{saving ? 'Menyimpan...' : 'Ya, Simpan Jadwal & Kurva "S"'}</span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
