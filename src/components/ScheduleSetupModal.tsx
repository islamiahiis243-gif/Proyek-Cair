import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  FileSpreadsheet,
  Layers,
  Save,
  Upload,
  X,
} from 'lucide-react';
import type { ItemBarang, ProjectSchedule, ProjectScheduleItem } from '../types';
import {
  addDaysToIso,
  buildScheduleFromBoq,
  distributeItemWeeklyWeights,
  parseScheduleCsv,
} from '../lib/scheduleEngine';
import { getLocalDateIso } from '../lib/dailyProgressEngine';

interface ScheduleSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingSchedule: ProjectSchedule | null;
  materials: ItemBarang[];
  projectName?: string;
  contractorName?: string;
  onSave: (
    draft: Omit<ProjectSchedule, 'id' | 'project_id' | 'workspace_id' | 'created_at' | 'updated_at'>
  ) => Promise<{ success: boolean; message: string }>;
}

type SetupMode = 'CSV' | 'BOQ';

export const ScheduleSetupModal: React.FC<ScheduleSetupModalProps> = ({
  isOpen,
  onClose,
  existingSchedule,
  materials,
  projectName,
  contractorName,
  onSave,
}) => {
  const [qaStep, setQaStep] = useState<1 | 2 | 3>(1);
  const [mode, setMode] = useState<SetupMode>('CSV');
  const [csvText, setCsvText] = useState('');
  const [csvFileName, setCsvFileName] = useState('');
  const [startDate, setStartDate] = useState(() => existingSchedule?.start_date || getLocalDateIso());
  const [totalWeeks, setTotalWeeks] = useState<number>(() => existingSchedule?.total_weeks || 12);
  const [retentionDays, setRetentionDays] = useState<number>(() => existingSchedule?.retention_days ?? 30);
  const [revision, setRevision] = useState(() => existingSchedule?.revision || '01');
  const [workName, setWorkName] = useState(() => existingSchedule?.work_name || projectName || '');
  const [location, setLocation] = useState(() => existingSchedule?.location || '');
  const [boqRef, setBoqRef] = useState(() => existingSchedule?.boq_ref || '');

  const [draftItems, setDraftItems] = useState<ProjectScheduleItem[]>([]);
  const [draftWeekDates, setDraftWeekDates] = useState<ProjectSchedule['week_dates']>([]);
  const [draftRetentionDate, setDraftRetentionDate] = useState<string | null>(null);
  const [draftTotalBudgetRp, setDraftTotalBudgetRp] = useState<number>(0);

  const [warnings, setWarnings] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setQaStep(1);
    setErrorMsg('');
    setWarnings([]);
    setCsvText('');
    setCsvFileName('');
    setStartDate(existingSchedule?.start_date || getLocalDateIso());
    setTotalWeeks(existingSchedule?.total_weeks || 12);
    setRetentionDays(existingSchedule?.retention_days ?? 30);
    setRevision(existingSchedule?.revision || '01');
    setWorkName(existingSchedule?.work_name || projectName || '');
    setLocation(existingSchedule?.location || '');
    setBoqRef(existingSchedule?.boq_ref || '');
    setDraftItems(existingSchedule?.items || []);
    setDraftWeekDates(existingSchedule?.week_dates || []);
    setDraftRetentionDate(existingSchedule?.retention_date || null);
    setDraftTotalBudgetRp(existingSchedule?.total_budget_rp || 0);
  }, [isOpen, existingSchedule, projectName]);

  if (!isOpen) return null;

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvFileName(file.name);
    setErrorMsg('');
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(String(reader.result || ''));
    };
    reader.readAsText(file);
  };

  const handleNextStep = () => {
    setErrorMsg('');
    if (qaStep === 1) {
      if (mode === 'CSV') {
        if (!csvText.trim()) {
          if (existingSchedule && existingSchedule.items.length > 0) {
            // Izinkan lanjut mengedit jadwal aktif tanpa unggah ulang CSV
            setDraftItems(existingSchedule.items);
            setDraftWeekDates(existingSchedule.week_dates);
            setDraftRetentionDate(existingSchedule.retention_date || null);
            setDraftTotalBudgetRp(existingSchedule.total_budget_rp);
            setQaStep(2);
            return;
          }
          setErrorMsg('Pilih berkas CSV atau tempel isi CSV Time Schedule terlebih dahulu.');
          return;
        }
        const parsed = parseScheduleCsv(csvText);
        if (!parsed.success || !parsed.draft) {
          setErrorMsg(parsed.error || 'Format CSV tidak dikenali.');
          return;
        }
        // Pertahankan realisasi actual_pct sebelumnya jika kode WBS cocok
        const prevActualMap = new Map(
          (existingSchedule?.items || []).map((it) => [it.wbs_code.toUpperCase(), it.actual_pct])
        );
        const mergedItems = parsed.draft.items.map((it) => ({
          ...it,
          actual_pct: prevActualMap.get(it.wbs_code.toUpperCase()) ?? it.actual_pct,
        }));
        setStartDate(parsed.draft.start_date);
        setTotalWeeks(parsed.draft.total_weeks);
        setRetentionDays(parsed.draft.retention_days);
        setRevision(parsed.draft.revision || '01');
        if (parsed.draft.work_name) setWorkName(parsed.draft.work_name);
        if (parsed.draft.location) setLocation(parsed.draft.location);
        if (parsed.draft.boq_ref) setBoqRef(parsed.draft.boq_ref);
        setDraftItems(mergedItems);
        setDraftWeekDates(parsed.draft.week_dates);
        setDraftRetentionDate(parsed.draft.retention_date || null);
        setDraftTotalBudgetRp(parsed.draft.total_budget_rp);
        setWarnings(parsed.warnings);
        setQaStep(2);
        return;
      }

      // Mode BOQ (AUD-37: Pertahankan realisasi actual_pct lapangan bila kode WBS cocok)
      const built = buildScheduleFromBoq(materials, startDate, totalWeeks, retentionDays, {
        workName: workName || projectName,
        location,
        contractorName,
      });
      if (built.items.length === 0) {
        setErrorMsg('Belum ada item BOQ bernilai anggaran di proyek ini. Gunakan jalur Impor CSV atau lengkapi BOQ dulu.');
        return;
      }
      const prevActualMap = new Map(
        (existingSchedule?.items || []).map((it) => [it.wbs_code.toUpperCase(), it.actual_pct])
      );
      const mergedBoqItems = built.items.map((it) => ({
        ...it,
        actual_pct: prevActualMap.get(it.wbs_code.toUpperCase()) ?? it.actual_pct,
      }));
      setDraftItems(mergedBoqItems);
      setDraftWeekDates(built.week_dates);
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (qaStep < 3) {
      handleNextStep();
      return;
    }
    setSaving(true);
    setErrorMsg('');
    const res = await onSave({
      title: 'Time Schedule & Kurva S',
      work_name: workName.trim() || projectName || undefined,
      location: location.trim() || undefined,
      boq_ref: boqRef.trim() || undefined,
      contractor_name: contractorName || undefined,
      revision: revision.trim() || '01',
      start_date: startDate,
      total_weeks: totalWeeks,
      retention_days: retentionDays,
      retention_date: draftRetentionDate,
      total_budget_rp: draftTotalBudgetRp,
      week_dates: draftWeekDates,
      items: draftItems,
    });
    setSaving(false);
    if (!res.success) {
      setErrorMsg(res.message);
      return;
    }
    onClose();
  };

  const totalWeightPct = draftItems.reduce((s, it) => s + Number(it.weight_pct || 0), 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white sm:text-base">
              {existingSchedule ? 'Perbarui Jadwal Induk & Kurva "S"' : 'Atur Jadwal Induk & Kurva "S" Proyek'}
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Kartu {qaStep} dari 3 —{' '}
              {qaStep === 1
                ? 'Pilih Sumber Jadwal'
                : qaStep === 2
                ? 'Sesuaikan Rentang Minggu WBS'
                : 'Ringkasan & Simpan Baseline'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Progress Bar */}
        <div className="grid grid-cols-3 gap-1.5 px-5 pt-3">
          {([1, 2, 3] as const).map((s) => (
            <div
              key={s}
              className={`h-1.5 rounded-full transition-colors ${
                s <= qaStep ? 'bg-blue-600 dark:bg-blue-400' : 'bg-slate-200 dark:bg-slate-800'
              }`}
            />
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            {errorMsg && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* KARTU 1: SUMBER JADWAL */}
            {qaStep === 1 && (
              <div className="space-y-4">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    Bagaimana Anda ingin menyusun Jadwal & Kurva "S" proyek ini?
                  </h4>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Pilih impor langsung dari file CSV Time Schedule, atau biarkan sistem membentuk otomatis dari BOQ proyek.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('CSV');
                      setErrorMsg('');
                    }}
                    className={`flex flex-col items-start gap-2 rounded-2xl border p-4 text-left transition-all ${
                      mode === 'CSV'
                        ? 'border-blue-500 bg-blue-50/70 ring-1 ring-blue-500 dark:border-blue-500 dark:bg-blue-950/40'
                        : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-300">
                      <FileSpreadsheet className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        Impor CSV Time Schedule
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        Membaca otomatis divisi, bobot %, distribusi M1–Mn, tanggal timeline, dan retensi.
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMode('BOQ');
                      setErrorMsg('');
                    }}
                    className={`flex flex-col items-start gap-2 rounded-2xl border p-4 text-left transition-all ${
                      mode === 'BOQ'
                        ? 'border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-500 dark:border-emerald-500 dark:bg-emerald-950/40'
                        : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300">
                      <Layers className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        Buat Otomatis dari BOQ Proyek
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        Tarik sub-divisi & hitung bobot 100% langsung dari BOQ aktif ({materials.length} pos).
                      </p>
                    </div>
                  </button>
                </div>

                {mode === 'CSV' ? (
                  <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-800/30">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        Unggah Berkas CSV Time Schedule
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700">
                        <Upload className="h-3.5 w-3.5" />
                        <span>{csvFileName ? 'Ganti Berkas CSV' : 'Pilih Berkas (.csv)'}</span>
                        <input
                          type="file"
                          accept=".csv,text/csv"
                          onChange={handleFileUpload}
                          className="hidden"
                        />
                      </label>
                    </div>
                    {csvFileName && (
                      <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                        Berkas dimuat: {csvFileName}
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
                  <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-800/30 sm:grid-cols-3">
                    <div>
                      <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Tanggal Mulai Proyek
                      </label>
                      <input
                        type="date"
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Durasi (Minggu)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={104}
                        value={totalWeeks}
                        onChange={(e) => setTotalWeeks(Math.max(1, Number(e.target.value) || 12))}
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Masa Retensi (Hari)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={365}
                        value={retentionDays}
                        onChange={(e) => setRetentionDays(Math.max(0, Number(e.target.value) || 0))}
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* KARTU 2: PENYESUAIAN MINGGU & METADATA */}
            {qaStep === 2 && (
              <div className="space-y-4">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    Periksa rentang minggu tiap sub-divisi pekerjaan
                  </h4>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Anda dapat menyesuaikan minggu mulai–selesai atau menandai pekerjaan berbasis hari kalender (tenaga kerja/operasional).
                  </p>
                </div>

                {warnings.length > 0 && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    {warnings.map((w, i) => (
                      <div key={i}>• {w}</div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      Tanggal Mulai
                    </label>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      Durasi (Minggu)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={104}
                      value={totalWeeks}
                      onChange={(e) => setTotalWeeks(Math.max(1, Number(e.target.value) || 12))}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      Revisi Jadwal
                    </label>
                    <input
                      type="text"
                      value={revision}
                      onChange={(e) => setRevision(e.target.value)}
                      placeholder="01"
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                </div>

                <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-100 text-[11px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      <tr>
                        <th className="px-3 py-2">Kode & Uraian</th>
                        <th className="px-2 py-2 text-right">Bobot</th>
                        <th className="px-2 py-2 text-center">Mulai</th>
                        <th className="px-2 py-2 text-center">Selesai</th>
                        <th className="px-2 py-2 text-center">Berbasis Hari</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {draftItems.map((it, idx) => (
                        <tr key={it.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="px-3 py-2">
                            <span className="font-mono text-[11px] font-bold text-blue-700 dark:text-blue-300">
                              {it.wbs_code}
                            </span>{' '}
                            <span className="text-slate-800 dark:text-slate-200">{it.name}</span>
                          </td>
                          <td className="px-2 py-2 text-right font-mono font-semibold text-slate-700 dark:text-slate-300">
                            {it.weight_pct.toFixed(2)}%
                          </td>
                          <td className="px-2 py-2 text-center">
                            <select
                              value={it.start_week}
                              onChange={(e) => handleUpdateItemWeeks(idx, 'start_week', Number(e.target.value))}
                              className="rounded-lg border border-slate-300 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                            >
                              {Array.from({ length: totalWeeks }, (_, w) => (
                                <option key={w + 1} value={w + 1}>
                                  M{w + 1}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-2 text-center">
                            <select
                              value={it.end_week}
                              onChange={(e) => handleUpdateItemWeeks(idx, 'end_week', Number(e.target.value))}
                              className="rounded-lg border border-slate-300 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                            >
                              {Array.from({ length: totalWeeks }, (_, w) => (
                                <option key={w + 1} value={w + 1} disabled={w + 1 < it.start_week}>
                                  M{w + 1}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={Boolean(it.is_time_based)}
                              onChange={() => handleToggleTimeBased(idx)}
                              title="Centang jika progres disarankan dari hari kalender berjalan (mis. tenaga kerja / operasional)"
                              className="h-3.5 w-3.5 rounded text-blue-600"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* KARTU 3: RINGKASAN & KONFIRMASI */}
            {qaStep === 3 && (
              <div className="space-y-4">
                <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-800 dark:bg-emerald-950/30">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <div className="text-xs text-emerald-900 dark:text-emerald-200">
                    <div className="font-bold">Jadwal Induk & Kurva "S" Siap Disimpan</div>
                    <p className="mt-0.5">
                      Setelah disimpan, seluruh Laporan Harian, grafik Kurva "S", peringatan dini material 2 minggu ke depan, dan widget Dashboard otomatis tersinkron.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/50">
                    <div className="text-[10px] font-semibold uppercase text-slate-500">Sub-Divisi WBS</div>
                    <div className="mt-0.5 text-base font-extrabold text-slate-900 dark:text-white">
                      {draftItems.length} Pos
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/50">
                    <div className="text-[10px] font-semibold uppercase text-slate-500">Durasi Jadwal</div>
                    <div className="mt-0.5 text-base font-extrabold text-slate-900 dark:text-white">
                      {totalWeeks} Minggu
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/50">
                    <div className="text-[10px] font-semibold uppercase text-slate-500">Total Bobot</div>
                    <div className="mt-0.5 text-base font-extrabold text-blue-700 dark:text-blue-300">
                      {totalWeightPct.toFixed(2)}%
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/50">
                    <div className="text-[10px] font-semibold uppercase text-slate-500">Mulai & Retensi</div>
                    <div className="mt-0.5 flex items-center gap-1 text-xs font-bold text-slate-900 dark:text-white">
                      <Calendar className="h-3.5 w-3.5 text-slate-400" />
                      <span>{startDate}</span>
                    </div>
                    {draftRetentionDate && (
                      <div className="text-[10px] text-slate-500">Retensi: {draftRetentionDate}</div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Footer Navigasi QA Cards */}
          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/70 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
            <button
              type="button"
              disabled={saving}
              onClick={() => (qaStep === 1 ? onClose() : setQaStep((s) => (s - 1) as 1 | 2 | 3))}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {qaStep > 1 && <ArrowLeft className="h-3.5 w-3.5" />}
              <span>{qaStep === 1 ? 'Batal' : 'Kembali'}</span>
            </button>

            {qaStep < 3 ? (
              <button
                type="button"
                onClick={handleNextStep}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-blue-700"
              >
                <span>Lanjut</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? 'Menyimpan...' : 'Simpan Jadwal & Kurva "S"'}</span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
