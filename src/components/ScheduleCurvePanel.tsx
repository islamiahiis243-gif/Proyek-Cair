import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  CloudRain,
  FileSpreadsheet,
  Save,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type {
  DailyProgressReport,
  ItemBarang,
  MutasiBarang,
  ProjectSchedule,
  ProjectScheduleItem,
  ProjectWeatherLog,
  PurchaseOrder,
} from '../types';
import {
  computeSuggestedActualPct,
  evaluateLookAheadMaterialAlerts,
  evaluateScheduleProgress,
} from '../lib/scheduleEngine';
import { getLocalDateIso } from '../lib/dailyProgressEngine';
import { ScheduleSetupModal } from './ScheduleSetupModal';

interface ScheduleCurvePanelProps {
  schedule: ProjectSchedule | null;
  dailyReports: DailyProgressReport[];
  weatherLogs: ProjectWeatherLog[];
  materials: ItemBarang[];
  transactions: MutasiBarang[];
  purchaseOrders: PurchaseOrder[];
  isClientViewer: boolean;
  canUpdateProgress: boolean; // Supervisor / PM / Admin (bukan Clerk, bukan Klien)
  canManageSchedule: boolean; // Non-viewer yang bisa impor/atur jadwal
  projectName?: string;
  contractorName?: string;
  clientName?: string;
  onSaveSchedule: (
    draft: Omit<ProjectSchedule, 'id' | 'project_id' | 'workspace_id' | 'created_at' | 'updated_at'>
  ) => Promise<{ success: boolean; message: string }>;
  onUpdateWbsProgress: (
    updatedItems: ProjectScheduleItem[]
  ) => Promise<{ success: boolean; message: string }>;
  onOpenProcurement?: () => void;
  onNotify: (type: 'ok' | 'err', message: string) => void;
}

const formatRupiah = (n: number) =>
  `Rp ${Math.round(Number(n) || 0).toLocaleString('id-ID')}`;

export const ScheduleCurvePanel: React.FC<ScheduleCurvePanelProps> = ({
  schedule,
  dailyReports,
  weatherLogs,
  materials,
  transactions,
  purchaseOrders,
  isClientViewer,
  canUpdateProgress,
  canManageSchedule,
  projectName,
  contractorName,
  clientName,
  onSaveSchedule,
  onUpdateWbsProgress,
  onOpenProcurement,
  onNotify,
}) => {
  const [setupOpen, setSetupOpen] = useState(false);
  const [localItems, setLocalItems] = useState<ProjectScheduleItem[]>([]);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [savingProgress, setSavingProgress] = useState(false);
  const [hoveredWeek, setHoveredWeek] = useState<number | null>(null);

  const todayIso = getLocalDateIso();

  useEffect(() => {
    setLocalItems(schedule?.items || []);
    setHasUnsavedChanges(false);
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
        computeSuggestedActualPct(item, materials, transactions, todayIso, effectiveSchedule)
      );
    }
    return map;
  }, [effectiveSchedule, materials, transactions, todayIso]);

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

  const handleChangeActual = (id: string, nextPct: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(nextPct * 10) / 10));
    setLocalItems((prev) =>
      prev.map((it) => (it.id === id ? { ...it, actual_pct: clamped } : it))
    );
    setHasUnsavedChanges(true);
  };

  const handleApplyAllSuggestions = () => {
    setLocalItems((prev) =>
      prev.map((it) => {
        const sug = suggestionsById.get(it.id);
        if (!sug || sug.basis === 'BELUM_ADA_DATA' || sug.basis === 'GUDANG_MASUK') return it;
        return { ...it, actual_pct: sug.suggestedPct };
      })
    );
    setHasUnsavedChanges(true);
  };

  const handleSaveProgress = async () => {
    setSavingProgress(true);
    const res = await onUpdateWbsProgress(localItems);
    setSavingProgress(false);
    if (res.success) setHasUnsavedChanges(false);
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

  const hoveredPoint =
    hoveredWeek !== null ? pts.find((p) => p.week === hoveredWeek) || null : null;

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
          {canUpdateProgress && (
            <button
              type="button"
              onClick={handleApplyAllSuggestions}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-300"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Terapkan Saran Sistem</span>
            </button>
          )}
          {canManageSchedule && (
            <button
              type="button"
              onClick={() => setSetupOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Atur / Impor Ulang</span>
            </button>
          )}
        </div>
      </div>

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
            Rencana Kurva "S" Hari Ini
          </div>
          <div className="mt-1 font-mono text-lg font-extrabold text-blue-700 dark:text-blue-300">
            {evaluation.plannedCumPct.toFixed(2)}%
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Target baseline per {todayIso}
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

      {/* Grafik Kurva "S" SVG Responsif */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-bold text-slate-900 dark:text-white">
              Grafik Kurva "S" — Rencana vs Realisasi Kumulatif (%)
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {hoveredPoint
                ? `${hoveredPoint.label} (${hoveredPoint.date}): Rencana ${hoveredPoint.plannedCumPct.toFixed(2)}%${
                    hoveredPoint.actualCumPct !== null
                      ? ` · Realisasi ${hoveredPoint.actualCumPct.toFixed(2)}%`
                      : ''
                  }`
                : 'Arahkan kursor ke titik minggu untuk melihat detail persentase.'}
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1.5 text-blue-600 dark:text-blue-400">
              <span className="h-2.5 w-2.5 rounded-full bg-blue-500" />
              Rencana (Kurva S)
            </span>
            <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
              Realisasi Aktual
            </span>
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
              return (
                <g
                  key={p.week}
                  onMouseEnter={() => setHoveredWeek(p.week)}
                  onMouseLeave={() => setHoveredWeek(null)}
                  className="cursor-pointer"
                >
                  <circle
                    cx={cx}
                    cy={yFor(p.plannedCumPct)}
                    r={hoveredWeek === p.week ? 5 : 3.5}
                    className="fill-blue-500 dark:fill-blue-400"
                  />
                  {p.actualCumPct !== null && (
                    <circle
                      cx={cx}
                      cy={yFor(p.actualCumPct)}
                      r={hoveredWeek === p.week ? 5.5 : 4}
                      className="fill-emerald-500 dark:fill-emerald-400"
                    />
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
            {onOpenProcurement && (
              <button
                type="button"
                onClick={onOpenProcurement}
                className="rounded-xl bg-amber-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-amber-700"
              >
                Buka Pengadaan / PO
              </button>
            )}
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
                  <strong>{al.missingItemCount} material BOQ</strong> belum masuk & belum di-PO:{' '}
                  {al.sampleItemNames.join(', ')}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Matriks Sub-Divisi WBS & Update Progres Hibrida (Opsi A) */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div>
            <h4 className="text-xs font-bold text-slate-900 dark:text-white">
              Rincian Jadwal & Realisasi per Sub-Divisi Pekerjaan ({localItems.length} Pos)
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {canUpdateProgress
                ? 'Geser atau isi % realisasi fisik tiap sub-divisi (dibantu saran otomatis gudang & hari kalender), lalu klik Simpan.'
                : isClientViewer
                ? 'Tampilan transparan Klien: Bobot % dan progres fisik real-time (nominal biaya internal kontraktor disembunyikan).'
                : 'Mode pantau: pembaruan persentase resmi Kurva "S" dilakukan oleh Pengawas / PM.'}
            </p>
          </div>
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

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-bold text-slate-600 dark:bg-slate-800/70 dark:text-slate-300">
              <tr>
                <th className="px-3.5 py-2.5">Sub-Divisi Pekerjaan</th>
                {!isClientViewer && <th className="px-3 py-2.5 text-right">Biaya (Rp)</th>}
                <th className="px-2.5 py-2.5 text-right">Bobot</th>
                <th className="px-3 py-2.5">Jadwal Mingguan</th>
                <th className="px-3.5 py-2.5 text-right">Realisasi Fisik (%)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {localItems.map((it) => {
                const sug = suggestionsById.get(it.id);
                const weightedContrib = ((it.actual_pct || 0) / 100) * (it.weight_pct || 0);
                const isScheduledNow =
                  evaluation.currentWeek >= it.start_week && evaluation.currentWeek <= it.end_week;

                return (
                  <tr
                    key={it.id}
                    className={`${
                      isScheduledNow
                        ? 'bg-blue-50/30 dark:bg-blue-950/15'
                        : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                    }`}
                  >
                    <td className="px-3.5 py-2.5 align-top">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[11px] font-bold text-blue-700 dark:text-blue-300">
                          {it.wbs_code}
                        </span>
                        {isScheduledNow && (
                          <span className="rounded bg-blue-100 px-1.5 py-0.2 text-[9px] font-bold text-blue-700 dark:bg-blue-900/60 dark:text-blue-300">
                            Aktif M{evaluation.currentWeek}
                          </span>
                        )}
                      </div>
                      <div className="font-semibold text-slate-900 dark:text-white">{it.name}</div>
                      {sug && (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                          <span>{sug.explanation}</span>
                          {canUpdateProgress &&
                            sug.basis !== 'BELUM_ADA_DATA' &&
                            sug.basis !== 'GUDANG_MASUK' &&
                            Math.abs((it.actual_pct || 0) - sug.suggestedPct) >= 0.5 && (
                              <button
                                type="button"
                                onClick={() => handleChangeActual(it.id, sug.suggestedPct)}
                                className="rounded-md bg-indigo-50 px-1.5 py-0.5 font-bold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:text-indigo-300"
                              >
                                Pakai {sug.suggestedPct}%
                              </button>
                            )}
                        </div>
                      )}
                    </td>

                    {!isClientViewer && (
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

                    <td className="px-3.5 py-2.5 text-right align-top">
                      {canUpdateProgress ? (
                        <div className="flex flex-col items-end gap-1">
                          <div className="flex items-center gap-2">
                            <input
                              type="range"
                              min={0}
                              max={100}
                              step={5}
                              value={it.actual_pct || 0}
                              onChange={(e) => handleChangeActual(it.id, Number(e.target.value))}
                              className="h-1.5 w-20 cursor-pointer accent-emerald-600"
                            />
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={0.5}
                              value={it.actual_pct || 0}
                              onChange={(e) => handleChangeActual(it.id, Number(e.target.value))}
                              className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-right font-mono text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                            />
                          </div>
                          <div className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                            Bobot: {weightedContrib.toFixed(2)}%
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col items-end">
                          <span className="inline-flex items-center gap-1 font-mono text-xs font-bold text-slate-900 dark:text-white">
                            {it.actual_pct >= 100 && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />}
                            {(it.actual_pct || 0).toFixed(1)}%
                          </span>
                          <span className="text-[10px] text-emerald-700 dark:text-emerald-400">
                            Bobot: {weightedContrib.toFixed(2)}%
                          </span>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800/80 dark:text-white">
              <tr>
                <td className="px-3.5 py-2.5 text-xs">TOTAL KESELURUHAN</td>
                {!isClientViewer && (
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

      <ScheduleSetupModal
        isOpen={setupOpen}
        onClose={() => setSetupOpen(false)}
        existingSchedule={schedule}
        materials={materials}
        projectName={projectName}
        contractorName={contractorName}
        onSave={async (draft) => {
          const res = await onSaveSchedule(draft);
          onNotify(res.success ? 'ok' : 'err', res.message);
          return res;
        }}
      />
    </div>
  );
};
