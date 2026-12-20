import {
  CustomRolePermissions,
  DailyClientRequest,
  DailyClientRequestCategory,
  DailyClientRequestStatus,
  DailyEquipmentStatus,
  DailyHseChecklist,
  DailyHseStatus,
  DailyIssueEntry,
  DailyNextPlanItem,
  DailyOverallStatus,
  DailyProgressReport,
  DailyWeatherCondition,
  DailyWeatherEntry,
  DailyWorkItem,
  DailyWorkStatus,
  ImpersonateRole,
  ItemBarang,
  MutasiBarang,
  PhysicalMaterialItem,
  ProjectWeatherLog,
  StatusDokumenWorkflow,
} from '../types';
import { isClientProvidedRemark } from './stockMutationEngine';

export interface DailyMaterialLogSummaryItem {
  nama_barang: string;
  satuan: string;
  qty_masuk: number;
  qty_keluar: number;
  sumber_label: string;
  catatan_ringkas: string;
}

export interface DailyMaterialDaySummary {
  reportDate: string;
  totalMasukEvents: number;
  totalKeluarEvents: number;
  items: DailyMaterialLogSummaryItem[];
}

export interface DailyProgressKpiSummary {
  totalReports: number;
  latestReportDate: string | null;
  pendingApprovalCount: number;
  openClientRequestsCount: number;
  urgentClientRequestsCount: number;
  zeroIncidentDays: number;
  totalManHoursLatest: number;
  totalWorkersLatest: number;
}

export interface DailyReportSmartAction {
  type: 'PERIKSA' | 'SETUJUI' | 'SAHKAN' | 'AKUI_KLIEN' | 'UNDUH_PDF' | 'DETAIL';
  label: string;
  nextStatus?: StatusDokumenWorkflow;
  tone: 'amber' | 'indigo' | 'emerald' | 'purple' | 'slate';
  hint: string;
}

export interface ClientSuppliedShortageItem {
  boqItemId: string;
  kodeBoq: string;
  namaBarang: string;
  satuan: string;
  targetBoq: number;
  sudahMasuk: number;
  sisaBelumTiba: number;
}

export interface OpenClientRequestAggregate {
  reportId: string;
  reportNo: string;
  reportDate: string;
  request: DailyClientRequest;
}

export const OVERALL_STATUS_META: Record<
  DailyOverallStatus,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  LANCAR: {
    label: 'Lancar Sesuai Rencana',
    shortLabel: 'Lancar',
    badgeClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
  },
  ADA_HAMBATAN: {
    label: 'Ada Hambatan Terkendali',
    shortLabel: 'Ada Hambatan',
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30',
  },
  KRITIS: {
    label: 'Kritis / Perlu Eskalasi',
    shortLabel: 'Kritis',
    badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-500/30',
  },
};

export const WORK_STATUS_LABEL: Record<DailyWorkStatus, string> = {
  MULAI: 'Mulai',
  SELESAI: 'Selesai',
  BERJALAN: 'Berjalan',
  TERTUNDA: 'Tertunda',
};

export const EQUIPMENT_STATUS_LABEL: Record<DailyEquipmentStatus, string> = {
  BEROPERASI: 'Beroperasi',
  STANDBY: 'Siaga',
  RUSAK: 'Rusak / Perbaikan',
};

export const HSE_STATUS_LABEL: Record<DailyHseStatus, string> = {
  NIHIL_KECELAKAAN: 'Nihil Kecelakaan',
  NEAR_MISS: 'Nyaris Celaka',
  INSIDEN: 'Ada Insiden K3',
};

export const WEATHER_CONDITION_LABEL: Record<DailyWeatherCondition, string> = {
  CERAH: 'Cerah',
  BERAWAN: 'Berawan',
  HUJAN_RINGAN: 'Hujan Ringan',
  HUJAN_DERAS: 'Hujan Deras',
  ANGIN_KENCANG: 'Angin Kencang',
};

export const CLIENT_REQUEST_CATEGORY_LABEL: Record<DailyClientRequestCategory, string> = {
  MATERIAL_JATAH_KLIEN: 'Material Jatah Klien',
  PEMINJAMAN_ALAT: 'Peminjaman / Dukungan Alat',
  IZIN_KERJA_PTW: 'Izin Kerja (PTW) & Akses Area',
  KEPUTUSAN_TEKNIS: 'Keputusan Teknis / Revisi',
  LAINNYA: 'Permohonan Lainnya',
};

export const PTW_PERMIT_TYPES: string[] = [
  'Bekerja di Ketinggian (Atap / Perancah)',
  'Pekerjaan Panas (Pengelasan / Gerinda)',
  'Pengangkatan Berat (Crane / Katrol)',
  'Penggalian / Ruang Terbatas',
  'Pekerjaan Kelistrikan / Isolasi Energi (LOTO)',
  'Izin Akses Area / Mobilisasi di Wilayah Klien',
];

export const CLIENT_REQUEST_STATUS_LABEL: Record<DailyClientRequestStatus, string> = {
  DIAJUKAN: 'Menunggu Persetujuan Klien',
  DIPROSES: 'Diproses / Koordinasi Pihak Terkait',
  DISETUJUI: 'Disetujui Klien',
  DITOLAK: 'Ditolak / Perlu Penyesuaian',
  DIKEMBALIKAN: 'Alat Sudah Dikembalikan',
};

export const CLIENT_COMMENT_QUICK_TEMPLATES: string[] = [
  'Disetujui oleh user, sedang dimintakan izin ke pihak terkait.',
  'Disetujui, silakan koordinasi dengan pengawas area sebelum mulai.',
  'Mohon pengajuan izin/peminjaman dilakukan minimal sehari sebelumnya (H-1).',
  'Alat tersedia dan dapat digunakan sesuai jadwal; mohon dikembalikan dalam kondisi baik.',
];

/**
 * Menurunkan status lapangan harian secara otomatis dari fakta objektif
 * (agar Clerk tidak dibebani membuat penilaian manajerial).
 */
export function deriveOverallStatusFromFacts(params: {
  workItems: DailyWorkItem[];
  issuesLogs: Array<{ kendala?: string }>;
  hseStatus: DailyHseStatus;
  weatherLogs: Array<{ dampak?: string }>;
}): DailyOverallStatus {
  if (params.hseStatus === 'INSIDEN') return 'KRITIS';

  const hasIssues = (params.issuesLogs || []).some((i) => Boolean(i.kendala?.trim()));
  const hasDelayedWork = (params.workItems || []).some(
    (w) => Boolean(w.uraian_pekerjaan?.trim()) && w.status === 'TERTUNDA'
  );
  const hasWeatherStop = (params.weatherLogs || []).some((wx) => wx.dampak === 'HENTI_KERJA');
  const hasNearMiss = params.hseStatus === 'NEAR_MISS';

  if (hasIssues || hasDelayedWork || hasWeatherStop || hasNearMiss) {
    return 'ADA_HAMBATAN';
  }
  return 'LANCAR';
}

/**
 * Mengembalikan label status kontekstual:
 * - PEMINJAMAN_ALAT + DISETUJUI -> "Sedang Dipinjam"
 * - IZIN_KERJA_PTW + DISETUJUI -> "Izin PTW Aktif" / "Izin PTW Kedaluwarsa"
 */
export function getClientRequestStatusLabel(
  req: Pick<DailyClientRequest, 'kategori' | 'status' | 'berlaku_sampai'>,
  todayDate?: string
): string {
  if (req.kategori === 'PEMINJAMAN_ALAT' && req.status === 'DISETUJUI') {
    return 'Sedang Dipinjam';
  }
  if (req.kategori === 'IZIN_KERJA_PTW' && req.status === 'DISETUJUI') {
    const today = (todayDate || getLocalDateIso()).slice(0, 10);
    if (req.berlaku_sampai && req.berlaku_sampai.slice(0, 10) < today) {
      return 'Izin PTW Kedaluwarsa';
    }
    return 'Izin PTW Aktif';
  }
  return CLIENT_REQUEST_STATUS_LABEL[req.status] || req.status;
}

/**
 * Apakah sebuah permohonan dukungan klien masih aktif/memerlukan tindak lanjut?
 * - Semua kategori: DIAJUKAN / DIPROSES
 * - Khusus PEMINJAMAN_ALAT: DISETUJUI juga tetap aktif sampai ditandai DIKEMBALIKAN!
 */
export function isClientRequestStillOpen(req: Pick<DailyClientRequest, 'kategori' | 'status'>): boolean {
  if (req.status === 'DIAJUKAN' || req.status === 'DIPROSES') return true;
  if (req.kategori === 'PEMINJAMAN_ALAT' && req.status === 'DISETUJUI') return true;
  return false;
}

/**
 * Menghasilkan tanggal lokal perangkat dalam format YYYY-MM-DD (aman untuk WIB/WITA/WIT;
 * mencegah bug UTC di mana jam 00:00–08:59 pagi Indonesia masih terbaca tanggal kemarin).
 */
export function getLocalDateIso(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Mengonversi tanggal/timestamp (baik "YYYY-MM-DD" maupun ISO UTC "2026-12-01T23:15:00Z")
 * menjadi tanggal lokal perangkat YYYY-MM-DD agar transaksi pagi WIB/WITA/WIT cocok 100%.
 */
export function extractLocalDateFromIso(isoOrDate?: string | null): string {
  const raw = (isoOrDate || '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw.slice(0, 10);
  return getLocalDateIso(parsed);
}

export function createDefaultHseChecklist(): DailyHseChecklist {
  return {
    status_k3: 'NIHIL_KECELAKAAN',
    toolbox_meeting_done: true,
    apd_wajib_lengkap: true,
    izin_kerja_ptw_aktif: true,
    housekeeping_baik: true,
    standar_k3_proyek: 'Standar K3 Konstruksi (SMKK / PUPR)',
    catatan_k3_mutu: '',
  };
}

/**
 * Menghasilkan nomor referensi laporan harian standar & multi-tenant.
 * Format: LPH-{PROJECT_CODE}-{YYYYMMDD}-{SEQ}
 */
export function generateDailyReportNo(
  existingReports: DailyProgressReport[],
  reportDate: string,
  projectCode?: string
): string {
  const cleanCode = (projectCode || 'PRY')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6) || 'PRY';
  const datePart = (reportDate || getLocalDateIso()).replace(/-/g, '').slice(0, 8);
  const prefix = `LPH-${cleanCode}-${datePart}-`;

  let maxSeq = 0;
  for (const r of existingReports) {
    if (r.report_no?.startsWith(prefix)) {
      const tail = Number(r.report_no.slice(prefix.length));
      if (Number.isFinite(tail) && tail > maxSeq) maxSeq = tail;
    }
  }
  const nextSeq = String(maxSeq + 1).padStart(2, '0');
  return `${prefix}${nextSeq}`;
}

/**
 * Menghitung nomor hari kalender laporan berdasarkan tanggal mulai jadwal proyek (jika tersedia),
 * atau fallback berurutan dari laporan aktif sebelumnya.
 */
export function suggestNextDayNumber(
  existingReports: DailyProgressReport[],
  reportDate?: string | null,
  projectStartDate?: string | null
): number {
  if (reportDate && projectStartDate) {
    const startMs = Date.parse(`${projectStartDate.slice(0, 10)}T00:00:00Z`);
    const repMs = Date.parse(`${reportDate.slice(0, 10)}T00:00:00Z`);
    if (Number.isFinite(startMs) && Number.isFinite(repMs)) {
      const diffDays = Math.floor((repMs - startMs) / 86_400_000);
      if (diffDays >= 0) return diffDays + 1;
    }
  }
  const active = existingReports.filter((r) => !r.is_batal);
  if (active.length === 0) return 1;
  const maxDay = active.reduce((max, r) => Math.max(max, Number(r.day_number) || 0), 0);
  return maxDay > 0 ? maxDay + 1 : active.length + 1;
}

/**
 * Memastikan apakah baris mutasi barang merupakan pasokan/jatah klien (kompatibel lintas tenant & data lama).
 */
function isClientOwnedMutation(m: MutasiBarang): boolean {
  return (
    m.asal_barang === 'KLIEN' ||
    m.owner_type === 'KLIEN' ||
    (m.owner_type as string) === 'IMK'
  );
}

/**
 * Validasi ketat transisi pengesahan berantai Laporan Progres Harian (anti-bypass tahapan & otoritas peran).
 */
export function validateDailyProgressTransition(
  currentStatus: StatusDokumenWorkflow,
  nextStatus: StatusDokumenWorkflow,
  activeRole: ImpersonateRole,
  rolePermissions?: CustomRolePermissions | null
): { ok: boolean; reason?: string } {
  if (/viewer|pengamat|observer/i.test(activeRole || '')) {
    return { ok: false, reason: 'Peran Viewer/Pengamat tidak memiliki wewenang pengesahan laporan.' };
  }
  if (currentStatus === 'BATAL' || currentStatus === 'DIGANTI') {
    return { ok: false, reason: 'Laporan yang sudah dibatalkan/diganti tidak dapat diproses lagi.' };
  }
  if (currentStatus === 'MENGETAHUI') {
    return { ok: false, reason: 'Laporan sudah disahkan penuh (TTE QR).' };
  }

  const canCheck =
    rolePermissions?.canCheck ?? (activeRole === 'Foreman' || activeRole === 'Spv.');
  const canApprove =
    rolePermissions?.canApprove ??
    (activeRole === 'Spv.' || activeRole === 'Dept. Manager' || activeRole === 'KTT/Proj. Manager');
  const canAcknowledge =
    rolePermissions?.canAcknowledge ??
    (activeRole === 'KTT/Proj. Manager' || activeRole === 'CEO/Direktur');

  if (currentStatus === 'DITERBITKAN' && nextStatus === 'DIPERIKSA') {
    return canCheck
      ? { ok: true }
      : { ok: false, reason: `Jabatan ${activeRole} tidak memiliki wewenang memeriksa laporan.` };
  }
  if (currentStatus === 'DIPERIKSA' && nextStatus === 'DISETUJUI') {
    return canApprove
      ? { ok: true }
      : { ok: false, reason: `Jabatan ${activeRole} tidak memiliki wewenang menyetujui laporan.` };
  }
  if (currentStatus === 'DISETUJUI' && nextStatus === 'MENGETAHUI') {
    return canAcknowledge
      ? { ok: true }
      : { ok: false, reason: `Jabatan ${activeRole} tidak memiliki wewenang mengesahkan (TTE) laporan.` };
  }

  return {
    ok: false,
    reason: `Transisi tidak valid (${currentStatus} → ${nextStatus}). Pengesahan wajib berurutan tanpa melompati tahap.`,
  };
}

/**
 * Poin #6: Menarik otomatis log material masuk & terpakai pada tanggal laporan
 * dari modul Mutasi Barang (zero duplicate input, 100% aman untuk POV Klien — tanpa harga beli).
 */
export function extractDailyMaterialSummary(
  stockMutations: MutasiBarang[],
  reportDate: string,
  clientName?: string
): DailyMaterialDaySummary {
  const targetDate = (reportDate || '').slice(0, 10);
  const clientLabel = (clientName || 'Klien').trim();
  const byKey = new Map<
    string,
    {
      nama_barang: string;
      satuan: string;
      qty_masuk: number;
      qty_keluar: number;
      sources: Set<string>;
      purposes: Set<string>;
    }
  >();

  let totalMasukEvents = 0;
  let totalKeluarEvents = 0;

  for (const m of stockMutations || []) {
    if (m.is_batal || m.is_ganti) continue;
    const txDate = extractLocalDateFromIso(m.tanggal);
    if (!targetDate || txDate !== targetDate) continue;

    const name = (m.nama_barang || 'Material').trim();
    const uom = (m.satuan || 'Unit').trim();
    const key = `${name.toLowerCase()}__${uom.toLowerCase()}`;

    let entry = byKey.get(key);
    if (!entry) {
      entry = {
        nama_barang: name,
        satuan: uom,
        qty_masuk: 0,
        qty_keluar: 0,
        sources: new Set<string>(),
        purposes: new Set<string>(),
      };
      byKey.set(key, entry);
    }

    const qty = Number(m.jumlah) || 0;
    if (m.jenis === 'MASUK') {
      entry.qty_masuk = Number((entry.qty_masuk + qty).toFixed(3));
      totalMasukEvents += 1;
      if (isClientOwnedMutation(m)) {
        entry.sources.add(`Jatah ${clientLabel}`);
      } else {
        entry.sources.add('Pasokan Kontraktor');
      }
    } else if (m.jenis === 'KELUAR') {
      entry.qty_keluar = Number((entry.qty_keluar + qty).toFixed(3));
      totalKeluarEvents += 1;
      if (m.tujuan_keperluan?.trim()) {
        entry.purposes.add(m.tujuan_keperluan.trim());
      }
    }
  }

  const items: DailyMaterialLogSummaryItem[] = Array.from(byKey.values())
    .sort((a, b) => a.nama_barang.localeCompare(b.nama_barang, 'id'))
    .map((e) => ({
      nama_barang: e.nama_barang,
      satuan: e.satuan,
      qty_masuk: e.qty_masuk,
      qty_keluar: e.qty_keluar,
      sumber_label: Array.from(e.sources).join(', ') || 'Gudang Proyek',
      catatan_ringkas: Array.from(e.purposes).slice(0, 2).join('; ') || '-',
    }));

  return {
    reportDate: targetDate,
    totalMasukEvents,
    totalKeluarEvents,
    items,
  };
}

/**
 * Smart Carry-Over: menarik otomatis pekerjaan tertunda/berjalan (< 100%)
 * dan permohonan klien (Poin #13) yang belum selesai dari laporan terakhir
 * agar tidak ada pekerjaan atau permohonan yang terlupakan esok harinya.
 */
export function carryOverOpenItemsFromPreviousReport(
  previousReport: DailyProgressReport | null | undefined
): {
  carryOverWorkPlans: DailyNextPlanItem[];
  carryOverClientRequests: DailyClientRequest[];
  suggestedWorkItems: DailyWorkItem[];
} {
  if (!previousReport || previousReport.is_batal) {
    return {
      carryOverWorkPlans: [],
      carryOverClientRequests: [],
      suggestedWorkItems: [],
    };
  }

  const carryOverWorkPlans: DailyNextPlanItem[] = [];
  const suggestedWorkItems: DailyWorkItem[] = [];

  // 1. Tarik dari rencana esok hari milik laporan kemarin -> jadi daftar pekerjaan hari ini
  for (const plan of previousReport.next_day_plan || []) {
    if (!plan.rencana_pekerjaan?.trim()) continue;
    suggestedWorkItems.push({
      id: `work-co-${Math.random().toString(36).slice(2, 8)}`,
      area_zona: plan.area_zona || 'Area Proyek',
      uraian_pekerjaan: plan.rencana_pekerjaan,
      target_rencana: plan.target_output || '',
      realisasi_volume: 0,
      satuan: 'ls',
      progress_persen: 0,
      status: 'BERJALAN',
      catatan: 'Tindak lanjut rencana kerja kemarin',
    });
  }

  // 2. Tarik pekerjaan kemarin yang masih BERJALAN / TERTUNDA (< 100%)
  for (const w of previousReport.work_items || []) {
    if (w.status === 'TERTUNDA' || (w.status === 'BERJALAN' && (Number(w.progress_persen) || 0) < 100)) {
      carryOverWorkPlans.push({
        id: `plan-co-${Math.random().toString(36).slice(2, 8)}`,
        area_zona: w.area_zona,
        rencana_pekerjaan: `Lanjutan: ${w.uraian_pekerjaan}`,
        target_output: w.target_rencana || `Sisa progres dari ${w.progress_persen || 0}%`,
        dari_carry_over: true,
      });
    }
  }

  // 3. Tarik Permohonan Dukungan Klien yang masih terbuka (termasuk alat pinjaman yg belum dikembalikan)
  const carryOverClientRequests: DailyClientRequest[] = (previousReport.client_requests || [])
    .filter((req) => isClientRequestStillOpen(req))
    .map((req) => ({
      ...req,
      id: `req-co-${Math.random().toString(36).slice(2, 8)}`,
      dari_carry_over: true,
    }));

  return {
    carryOverWorkPlans,
    carryOverClientRequests,
    suggestedWorkItems,
  };
}

/**
 * Menghitung total pekerja & total jam kerja (man-hours) pada 1 laporan.
 */
export function computeManpowerTotals(report: DailyProgressReport): {
  totalWorkers: number;
  totalNormalHours: number;
  totalOvertimeHours: number;
  totalManHours: number;
} {
  let totalWorkers = 0;
  let totalNormalHours = 0;
  let totalOvertimeHours = 0;

  for (const m of report.manpower_logs || []) {
    const count = Math.max(0, Number(m.jumlah_orang) || 0);
    const normal = Math.max(0, Number(m.jam_normal) || 0);
    const ot = Math.max(0, Number(m.jam_lembur) || 0);
    totalWorkers += count;
    totalNormalHours += count * normal;
    totalOvertimeHours += count * ot;
  }

  return {
    totalWorkers,
    totalNormalHours: Number(totalNormalHours.toFixed(1)),
    totalOvertimeHours: Number(totalOvertimeHours.toFixed(1)),
    totalManHours: Number((totalNormalHours + totalOvertimeHours).toFixed(1)),
  };
}

/**
 * Mengagregasi KPI utama modul Laporan Progres Harian.
 */
export function summarizeDailyProgressMetrics(
  reports: DailyProgressReport[]
): DailyProgressKpiSummary {
  const active = (reports || [])
    .filter((r) => !r.is_batal)
    .sort((a, b) => (b.report_date || '').localeCompare(a.report_date || ''));

  const latest = active[0] || null;
  const latestManpower = latest
    ? computeManpowerTotals(latest)
    : { totalWorkers: 0, totalManHours: 0 };

  let pendingApprovalCount = 0;
  let openClientRequestsCount = 0;
  let urgentClientRequestsCount = 0;
  let zeroIncidentDays = 0;
  const seenRequestKeys = new Set<string>();

  for (const r of active) {
    if (r.review_meta?.client_review_status === 'BEDA_PANDANG') {
      pendingApprovalCount += 1;
    }
    if ((r.hse_data?.status_k3 || 'NIHIL_KECELAKAAN') === 'NIHIL_KECELAKAAN') {
      zeroIncidentDays += 1;
    }
    for (const req of r.client_requests || []) {
      const reqKey = (req.id || `${req.kategori}::${(req.uraian_permohonan || '').trim().toLowerCase()}`).trim();
      if (!reqKey || seenRequestKeys.has(reqKey)) continue;
      seenRequestKeys.add(reqKey);
      if (isClientRequestStillOpen(req)) {
        openClientRequestsCount += 1;
        if (req.prioritas === 'MENDESAK') urgentClientRequestsCount += 1;
      }
    }
  }

  return {
    totalReports: active.length,
    latestReportDate: latest?.report_date || null,
    pendingApprovalCount,
    openClientRequestsCount,
    urgentClientRequestsCount,
    zeroIncidentDays,
    totalManHoursLatest: latestManpower.totalManHours,
    totalWorkersLatest: latestManpower.totalWorkers,
  };
}

/**
 * Mengumpulkan semua Permohonan ke Klien (Poin #13) yang masih terbuka lintas laporan.
 */
export function collectOpenClientRequests(
  reports: DailyProgressReport[]
): OpenClientRequestAggregate[] {
  const result: OpenClientRequestAggregate[] = [];
  const seenRequestKeys = new Set<string>();
  const active = (reports || [])
    .filter((r) => !r.is_batal)
    .sort((a, b) => (b.report_date || '').localeCompare(a.report_date || ''));

  for (const r of active) {
    for (const req of r.client_requests || []) {
      const reqKey = (req.id || `${req.kategori}::${(req.uraian_permohonan || '').trim().toLowerCase()}`).trim();
      if (!reqKey || seenRequestKeys.has(reqKey)) continue;
      seenRequestKeys.add(reqKey);
      if (isClientRequestStillOpen(req)) {
        result.push({
          reportId: r.id,
          reportNo: r.report_no,
          reportDate: r.report_date,
          request: req,
        });
      }
    }
  }
  return result;
}

/**
 * Mengumpulkan daftar Alat Pinjaman Klien yang sedang aktif dipakai (DISETUJUI & belum DIKEMBALIKAN)
 * untuk ditarik 1-klik ke Log Peralatan Harian (efek domino).
 */
export function collectActiveLoanedClientEquipment(
  reports: DailyProgressReport[]
): Array<{ reportNo: string; request: DailyClientRequest }> {
  const seen = new Set<string>();
  const list: Array<{ reportNo: string; request: DailyClientRequest }> = [];
  const active = (reports || [])
    .filter((r) => !r.is_batal)
    .sort((a, b) => (b.report_date || '').localeCompare(a.report_date || ''));

  for (const r of active) {
    for (const req of r.client_requests || []) {
      if (req.kategori !== 'PEMINJAMAN_ALAT' || req.status !== 'DISETUJUI') continue;
      const norm = req.uraian_permohonan.trim().toLowerCase();
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      list.push({ reportNo: r.report_no, request: req });
    }
  }
  return list;
}

/**
 * Efek Domino Izin Kerja (PTW / HSE Klien) -> Tab K3 Harian:
 * Mengumpulkan izin kerja yang sedang diajukan atau masih aktif berlaku pada tanggal laporan.
 */
export function collectRelevantPtwPermits(
  reports: DailyProgressReport[],
  reportDate: string
): Array<{ reportNo: string; request: DailyClientRequest; isExpired: boolean }> {
  const refDate = (reportDate || getLocalDateIso()).slice(0, 10);
  const seen = new Set<string>();
  const out: Array<{ reportNo: string; request: DailyClientRequest; isExpired: boolean }> = [];
  const active = (reports || [])
    .filter((r) => !r.is_batal)
    .sort((a, b) => (b.report_date || '').localeCompare(a.report_date || ''));

  for (const r of active) {
    for (const req of r.client_requests || []) {
      if (req.kategori !== 'IZIN_KERJA_PTW') continue;
      if (req.status === 'DITOLAK') continue;
      const key = `${(req.jenis_izin_ptw || '').toLowerCase()}__${req.uraian_permohonan.trim().toLowerCase()}`;
      if (!req.uraian_permohonan.trim() || seen.has(key)) continue;
      const isExpired = Boolean(
        req.status === 'DISETUJUI' && req.berlaku_sampai && req.berlaku_sampai.slice(0, 10) < refDate
      );
      seen.add(key);
      out.push({ reportNo: r.report_no, request: req, isExpired });
    }
  }
  return out;
}

/**
 * Smart-Button per baris laporan sesuai peran & status workflow dokumen.
 */
export function evaluateDailyReportRow(
  report: DailyProgressReport,
  activeRole: ImpersonateRole,
  rolePermissions?: CustomRolePermissions | null
): DailyReportSmartAction {
  if (report.is_batal || report.status_dokumen === 'BATAL') {
    return {
      type: 'DETAIL',
      label: 'Lihat Arsip',
      tone: 'slate',
      hint: 'Laporan dibatalkan (arsip audit).',
    };
  }

  const canCheck =
    rolePermissions?.canCheck ?? (activeRole === 'Foreman' || activeRole === 'Spv.');
  const canApprove =
    rolePermissions?.canApprove ??
    (activeRole === 'Spv.' || activeRole === 'Dept. Manager' || activeRole === 'KTT/Proj. Manager');
  const canAcknowledge =
    rolePermissions?.canAcknowledge ??
    (activeRole === 'KTT/Proj. Manager' || activeRole === 'CEO/Direktur');

  if (report.status_dokumen === 'DITERBITKAN' && canCheck) {
    return {
      type: 'PERIKSA',
      label: 'Periksa Laporan',
      nextStatus: 'DIPERIKSA',
      tone: 'amber',
      hint: 'Menunggu pemeriksaan lapangan sebelum diteruskan untuk persetujuan.',
    };
  }

  if (report.status_dokumen === 'DIPERIKSA' && canApprove) {
    return {
      type: 'SETUJUI',
      label: 'Setujui Laporan',
      nextStatus: 'DISETUJUI',
      tone: 'indigo',
      hint: 'Sudah diperiksa — siap disetujui pimpinan lapangan.',
    };
  }

  if (report.status_dokumen === 'DISETUJUI' && canAcknowledge) {
    return {
      type: 'SAHKAN',
      label: 'Sahkan (TTE)',
      nextStatus: 'MENGETAHUI',
      tone: 'emerald',
      hint: 'Finalisasi & terbitkan QR verifikasi resmi untuk Klien.',
    };
  }

  if (report.status_dokumen === 'MENGETAHUI') {
    if (activeRole === 'Viewer/Pengamat' && !report.client_acknowledged_by) {
      return {
        type: 'AKUI_KLIEN',
        label: 'Tandai Diketahui',
        tone: 'purple',
        hint: 'Konfirmasi tanda terima laporan resmi ini sebagai perwakilan Klien.',
      };
    }
    return {
      type: 'UNDUH_PDF',
      label: 'Unduh PDF Resmi',
      tone: 'emerald',
      hint: 'Laporan telah disahkan penuh dan siap diunduh.',
    };
  }

  return {
    type: 'DETAIL',
    label: 'Buka Laporan',
    tone: 'slate',
    hint: 'Lihat rincian laporan progres harian.',
  };
}

/**
 * Mengembalikan label status pengesahan yang jelas dan tidak ambigu untuk seluruh POV,
 * termasuk pihak/jabatan yang sedang ditunggu pada tahap berjalan.
 */
export function getDailyReportStatusDisplay(status: StatusDokumenWorkflow): {
  label: string;
  waitingRole: string | null;
  badgeClass: string;
} {
  switch (status) {
    case 'DITERBITKAN':
      return {
        label: 'Menunggu Diperiksa · Foreman/Spv.',
        waitingRole: 'Foreman / Supervisor',
        badgeClass:
          'border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
      };
    case 'DIPERIKSA':
      return {
        label: 'Menunggu Disetujui · Dept. Manager',
        waitingRole: 'Dept. Manager',
        badgeClass:
          'border border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300',
      };
    case 'DISETUJUI':
      return {
        label: 'Menunggu TTE · PM/KTT',
        waitingRole: 'PM / KTT',
        badgeClass:
          'border border-purple-500/30 bg-purple-500/10 text-purple-700 dark:text-purple-300',
      };
    case 'MENGETAHUI':
      return {
        label: 'Disahkan (TTE)',
        waitingRole: null,
        badgeClass:
          'border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
      };
    case 'BATAL':
      return {
        label: 'Dibatalkan',
        waitingRole: null,
        badgeClass:
          'border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
      };
    default:
      return {
        label: status,
        waitingRole: null,
        badgeClass:
          'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      };
  }
}

/**
 * Efek Domino Gudang/BOQ:
 * Menyaring otomatis item BOQ Jatah Klien yang masih memiliki sisa belum tiba di gudang,
 * agar Kontraktor dapat memilih langsung saat mengajukan Permohonan Dukungan Klien (Material Jatah Klien).
 */
export function extractClientSuppliedShortageItems(
  items: ItemBarang[],
  physicalMaterials: PhysicalMaterialItem[],
  clientName?: string
): ClientSuppliedShortageItem[] {
  const byName = new Map<string, PhysicalMaterialItem>();
  for (const pm of physicalMaterials || []) {
    byName.set(pm.nama_barang.trim().toLowerCase(), pm);
  }

  const results: ClientSuppliedShortageItem[] = [];
  for (const it of items || []) {
    if (!it.is_stock_item) continue;
    if (!isClientProvidedRemark(it.keterangan, clientName)) continue;

    const target = Number(it.qty_boq) || 0;
    const pm = byName.get(it.nama_barang.trim().toLowerCase());
    const sudahMasuk = Number(pm?.total_qty_masuk ?? it.qty_masuk_total ?? 0);
    const sisa = Math.max(0, Number((target - sudahMasuk).toFixed(3)));
    if (sisa <= 0) continue;

    results.push({
      boqItemId: it.id,
      kodeBoq: it.kode_boq,
      namaBarang: it.nama_barang,
      satuan: it.satuan || 'Unit',
      targetBoq: target,
      sudahMasuk,
      sisaBelumTiba: sisa,
    });
  }
  return results.sort((a, b) => a.namaBarang.localeCompare(b.namaBarang, 'id'));
}

/**
 * Efek Domino Gudang -> Permohonan Klien:
 * Mendeteksi apakah material jatah klien yang dimohonkan sudah masuk ke Gudang pada atau setelah tanggal laporan.
 */
export function checkClientRequestMaterialArrived(
  boqItemId: string | null | undefined,
  reportDate: string,
  stockMutations: MutasiBarang[]
): { arrived: boolean; totalQtyArrived: number; satuan: string } {
  if (!boqItemId) return { arrived: false, totalQtyArrived: 0, satuan: '' };
  const fromDate = (reportDate || '').slice(0, 10);
  let qty = 0;
  let uom = '';

  for (const m of stockMutations || []) {
    if (m.is_batal || m.is_ganti || m.jenis !== 'MASUK') continue;
    if (m.barang_id !== boqItemId) continue;
    const txDate = extractLocalDateFromIso(m.tanggal);
    if (fromDate && txDate < fromDate) continue;
    qty += Number(m.jumlah) || 0;
    if (!uom) uom = m.satuan || '';
  }

  return {
    arrived: qty > 0,
    totalQtyArrived: Number(qty.toFixed(3)),
    satuan: uom,
  };
}

function formatJamMenit(iso?: string | null): string {
  if (!iso) return 'Sekarang';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false });
}

/**
 * Efek Domino Pencatatan Hujan Tersendiri -> Laporan Progres Harian:
 * Menarik otomatis seluruh catatan hujan/cuaca dari tabel `project_weather_logs`
 * pada tanggal laporan menjadi format DailyWeatherEntry[] (zero duplicate input!).
 */
export function extractDailyWeatherLogsForDate(
  weatherLogs: ProjectWeatherLog[],
  reportDate: string
): { entries: DailyWeatherEntry[]; totalStopMinutes: number; rainEventCount: number } {
  const targetDate = (reportDate || '').slice(0, 10);
  const matched = (weatherLogs || [])
    .filter((w) => (w.log_date || '').slice(0, 10) === targetDate)
    .sort((a, b) => (a.started_at || '').localeCompare(b.started_at || ''));

  if (matched.length === 0) {
    return {
      entries: [],
      totalStopMinutes: 0,
      rainEventCount: 0,
    };
  }

  let totalStopMinutes = 0;
  const entries: DailyWeatherEntry[] = matched.map((w) => {
    const startStr = formatJamMenit(w.started_at);
    const endStr = w.ended_at ? formatJamMenit(w.ended_at) : 'Berlangsung';
    const durasi =
      Number(w.durasi_henti_menit) > 0
        ? Number(w.durasi_henti_menit)
        : w.ended_at
        ? Math.max(0, Math.round((new Date(w.ended_at).getTime() - new Date(w.started_at).getTime()) / 60000))
        : 0;
    if (w.dampak === 'HENTI_KERJA') totalStopMinutes += durasi;
    return {
      id: w.id,
      rentang_jam: `${startStr} - ${endStr}`,
      kondisi: w.kondisi,
      dampak: w.dampak,
      durasi_henti_menit: durasi,
      catatan: w.catatan || undefined,
    };
  });

  return {
    entries,
    totalStopMinutes,
    rainEventCount: matched.length,
  };
}

export interface DailyOutgoingWorkSuggestion {
  boqItemId: string;
  kodeBoq: string;
  namaBarang: string;
  areaZona: string;
  uraianPekerjaan: string;
  totalQtyKeluar: number;
  satuan: string;
}

export interface BoqWarehouseSyncStatus {
  status: 'SINKRON' | 'BELUM_KELUAR_GUDANG' | 'INFO_SAJA';
  qtyKeluarHariIni: number;
  satuan: string;
  stokSaatIni: number;
  kodeBoq?: string;
}

/**
 * Arah 1 (Gudang -> Laporan Harian):
 * Menarik otomatis saran baris pekerjaan fisik dari transaksi Barang Keluar (KELUAR)
 * pada tanggal laporan agar Clerk tidak perlu input ulang & tidak memotong stok ganda.
 */
export function extractDailyOutgoingWorkSuggestions(
  stockMutations: MutasiBarang[],
  items: ItemBarang[],
  reportDate: string
): DailyOutgoingWorkSuggestion[] {
  const targetDate = (reportDate || getLocalDateIso()).slice(0, 10);
  const itemById = new Map<string, ItemBarang>();
  for (const it of items || []) itemById.set(it.id, it);

  const grouped = new Map<
    string,
    {
      boqItemId: string;
      kodeBoq: string;
      namaBarang: string;
      purposes: Set<string>;
      areas: Set<string>;
      totalQtyKeluar: number;
      satuan: string;
    }
  >();

  for (const m of stockMutations || []) {
    if (m.is_batal || m.is_ganti || m.jenis !== 'KELUAR' || m.is_non_boq) continue;
    const txDate = extractLocalDateFromIso(m.tanggal);
    if (txDate !== targetDate) continue;
    if (!m.barang_id) continue;

    const boq = itemById.get(m.barang_id);
    const existing = grouped.get(m.barang_id);
    const qty = Number(m.jumlah) || 0;
    const purpose = (m.tujuan_keperluan || m.purpose || '').trim();
    const area = (m.destination_name || '').trim();

    if (!existing) {
      grouped.set(m.barang_id, {
        boqItemId: m.barang_id,
        kodeBoq: boq?.kode_boq || '',
        namaBarang: boq?.nama_barang || m.nama_barang || 'Material BOQ',
        purposes: new Set(purpose && purpose !== '-' ? [purpose] : []),
        areas: new Set(area ? [area] : []),
        totalQtyKeluar: Number(qty.toFixed(3)),
        satuan: m.satuan || boq?.satuan || 'Unit',
      });
    } else {
      existing.totalQtyKeluar = Number((existing.totalQtyKeluar + qty).toFixed(3));
      if (purpose && purpose !== '-') existing.purposes.add(purpose);
      if (area) existing.areas.add(area);
    }
  }

  return Array.from(grouped.values()).map((g) => {
    const purposeText = Array.from(g.purposes).slice(0, 2).join('; ');
    return {
      boqItemId: g.boqItemId,
      kodeBoq: g.kodeBoq,
      namaBarang: g.namaBarang,
      areaZona: Array.from(g.areas)[0] || '',
      uraianPekerjaan: purposeText
        ? `${purposeText} (${g.namaBarang})`
        : `Pemasangan / pemakaian ${g.namaBarang}`,
      totalQtyKeluar: g.totalQtyKeluar,
      satuan: g.satuan,
    };
  });
}

/**
 * Arah 2 (Laporan Harian -> Gudang):
 * Mengecek konsistensi Pos BOQ yang ditautkan di Kartu 1 terhadap transaksi Barang Keluar hari ini.
 */
export function checkBoqWarehouseSyncForDate(
  boqItemId: string | null | undefined,
  reportDate: string,
  stockMutations: MutasiBarang[],
  items: ItemBarang[]
): BoqWarehouseSyncStatus | null {
  if (!boqItemId) return null;
  const targetDate = (reportDate || getLocalDateIso()).slice(0, 10);
  const boq = (items || []).find((i) => i.id === boqItemId);

  let qtyOut = 0;
  let uom = boq?.satuan || 'Unit';

  for (const m of stockMutations || []) {
    if (m.is_batal || m.is_ganti || m.jenis !== 'KELUAR' || m.is_non_boq) continue;
    if (m.barang_id !== boqItemId) continue;
    if (extractLocalDateFromIso(m.tanggal) !== targetDate) continue;
    qtyOut += Number(m.jumlah) || 0;
    if (m.satuan) uom = m.satuan;
  }

  const stokSaatIni = Number(boq?.stok_saat_ini || 0);
  if (qtyOut > 0) {
    return {
      status: 'SINKRON',
      qtyKeluarHariIni: Number(qtyOut.toFixed(3)),
      satuan: uom,
      stokSaatIni,
      kodeBoq: boq?.kode_boq,
    };
  }

  if (boq?.is_stock_item && stokSaatIni > 0) {
    return {
      status: 'BELUM_KELUAR_GUDANG',
      qtyKeluarHariIni: 0,
      satuan: uom,
      stokSaatIni,
      kodeBoq: boq?.kode_boq,
    };
  }

  return {
    status: 'INFO_SAJA',
    qtyKeluarHariIni: 0,
    satuan: uom,
    stokSaatIni,
    kodeBoq: boq?.kode_boq,
  };
}

export interface MultiBoqWarehouseSyncSummary {
  totalLinked: number;
  syncedCount: number;
  notYetOutCount: number;
  notYetOutNames: string[];
}

/**
 * Mengecek sinkronisasi Gudang untuk BANYAK Pos BOQ sekaligus dalam 1 kegiatan fisik
 * (misal: Pengecoran menggunakan Semen + Pasir + Gravel secara bersamaan).
 */
export function summarizeMultiBoqWarehouseSync(
  boqItemIds: string[],
  reportDate: string,
  stockMutations: MutasiBarang[],
  items: ItemBarang[]
): MultiBoqWarehouseSyncSummary | null {
  const uniqueIds = Array.from(new Set((boqItemIds || []).filter(Boolean)));
  if (uniqueIds.length === 0) return null;

  let syncedCount = 0;
  let notYetOutCount = 0;
  const notYetOutNames: string[] = [];

  for (const id of uniqueIds) {
    const res = checkBoqWarehouseSyncForDate(id, reportDate, stockMutations, items);
    if (!res) continue;
    if (res.status === 'SINKRON') {
      syncedCount += 1;
    } else if (res.status === 'BELUM_KELUAR_GUDANG') {
      notYetOutCount += 1;
      const boq = items.find((i) => i.id === id);
      if (boq) notYetOutNames.push(boq.nama_barang);
    }
  }

  return {
    totalLinked: uniqueIds.length,
    syncedCount,
    notYetOutCount,
    notYetOutNames,
  };
}

/**
 * Menyusun Ringkasan Eksekutif otomatis dalam Bahasa Indonesia yang rapi
 * berdasarkan pekerjaan, tenaga kerja, K3, kendala, dan permohonan klien
 * sehingga user lapangan tidak perlu repot mengarang paragraf setiap hari.
 */
function truncateAtWordBoundary(text: string, maxLen = 110): string {
  const clean = (text || '').trim().replace(/\s+/g, ' ');
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  const base = lastSpace > Math.floor(maxLen * 0.55) ? sliced.slice(0, lastSpace) : sliced;
  return `${base.replace(/[,;:\s]+$/, '')}…`;
}

export function buildAutoExecutiveSummary(params: {
  reportDate: string;
  projectName?: string;
  overallStatus: DailyOverallStatus;
  workItems: DailyWorkItem[];
  totalWorkers: number;
  issuesCount: number;
  issues?: DailyIssueEntry[];
  hseStatus: DailyHseStatus;
  clientRequestsCount: number;
}): string {
  const doneItems = (params.workItems || [])
    .filter((w) => w.uraian_pekerjaan.trim() && w.status === 'SELESAI')
    .map((w) =>
      truncateAtWordBoundary(
        `${w.uraian_pekerjaan}${w.catatan?.trim() ? ` (${w.catatan.trim()})` : ''}`,
        125
      )
    );
  const ongoingItems = (params.workItems || [])
    .filter((w) => w.uraian_pekerjaan.trim() && w.status !== 'SELESAI')
    .map((w) =>
      truncateAtWordBoundary(
        `${w.uraian_pekerjaan}${w.catatan?.trim() ? ` (${w.catatan.trim()})` : ''}`,
        125
      )
    );

  const parts: string[] = [];
  const statusText =
    params.overallStatus === 'LANCAR'
      ? 'berjalan lancar sesuai rencana'
      : params.overallStatus === 'ADA_HAMBATAN'
      ? 'berjalan dengan beberapa hambatan terkendali'
      : 'memerlukan perhatian dan eskalasi segera';

  parts.push(
    `Pelaksanaan pekerjaan${params.projectName ? ` ${params.projectName}` : ''} tanggal ${params.reportDate} ${statusText}.`
  );

  if (doneItems.length > 0) {
    parts.push(`Pekerjaan selesai: ${doneItems.slice(0, 3).join('; ')}.`);
  }
  if (ongoingItems.length > 0) {
    parts.push(`Pekerjaan berjalan/lanjutan: ${ongoingItems.slice(0, 3).join('; ')}.`);
  }
  if (params.totalWorkers > 0) {
    parts.push(`Total tenaga kerja aktif ${params.totalWorkers} personel.`);
  }
  if (params.issuesCount > 0) {
    const validIssues = (params.issues || []).filter((i) => i.kendala.trim());
    const hasFollowUp = validIssues.some((i) => (i.tindakan_korektif || '').trim().length > 0);
    const sampleNames = validIssues
      .slice(0, 2)
      .map((i) => truncateAtWordBoundary(i.kendala, 45))
      .join(', ');
    const issueLabel = sampleNames ? ` (${sampleNames})` : '';
    parts.push(
      hasFollowUp
        ? `Tercatat ${params.issuesCount} kendala lapangan${issueLabel} beserta tindak lanjutnya.`
        : `Tercatat ${params.issuesCount} kendala lapangan${issueLabel}.`
    );
  }
  if (params.clientRequestsCount > 0) {
    parts.push(`Terdapat ${params.clientRequestsCount} permohonan dukungan kepada klien.`);
  }
  if (params.hseStatus === 'NIHIL_KECELAKAAN') {
    parts.push('Kondisi K3 terjaga dengan status Nihil Kecelakaan.');
  }

  return parts.join(' ');
}

export interface DirectDailyReportBadge {
  label: string;
  badgeClass: string;
  subHint?: string | null;
}

/**
 * Menampilkan status langsung berlaku (tanpa antrean persetujuan berantai)
 * beserta informasi Koreksi Atasan & Kesepakatan / Estimasi Klien.
 */
export function getDirectDailyReportBadge(
  report: DailyProgressReport,
  clientName?: string
): DirectDailyReportBadge {
  const cLabel = (clientName || 'Klien').trim();
  if (report.is_batal || report.status_dokumen === 'BATAL') {
    return {
      label: 'Dibatalkan',
      badgeClass: 'border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    };
  }

  if (report.review_meta?.client_review_status === 'BEDA_PANDANG') {
    const est =
      typeof report.review_meta.client_estimated_cum_pct === 'number'
        ? ` (${report.review_meta.client_estimated_cum_pct.toFixed(1)}%)`
        : '';
    return {
      label: `Catatan ${cLabel}${est}`,
      badgeClass: 'border border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300',
      subHint: report.review_meta.client_review_note || `Terdapat penilaian pembanding dari ${cLabel}`,
    };
  }

  if (report.review_meta?.client_review_status === 'SEPAKAT' || report.client_acknowledged_by) {
    return {
      label: `Disepakati ${cLabel}`,
      badgeClass: 'border border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      subHint: report.client_acknowledged_by ? `Oleh ${report.client_acknowledged_by}` : null,
    };
  }

  if (report.review_meta?.corrected_by_role) {
    return {
      label: `Aktif · Dikoreksi ${report.review_meta.corrected_by_role}`,
      badgeClass: 'border border-indigo-500/35 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
      subHint: report.review_meta.correction_note || null,
    };
  }

  return {
    label: 'Aktif · Berlaku Langsung',
    badgeClass: 'border border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300',
  };
}
