// ============================================================================
// Engine Jadwal Induk & Kurva "S" (Master Schedule & S-Curve Engine)
// 100% Multi-Tenant, Murni (Pure Functions), Terhubung ke BOQ, Gudang, PO,
// Laporan Progres Harian, & Catatan Hujan.
// ============================================================================

import type {
  DailyProgressReport,
  DailyWbsProgressSnapshot,
  ItemBarang,
  MutasiBarang,
  ProjectSchedule,
  ProjectScheduleItem,
  ProjectScheduleWeek,
  ProjectWeatherLog,
  PurchaseOrder,
} from '../types';
import { getLocalDateIso } from './dailyProgressEngine';
import { isClientProvidedRemark } from './stockMutationEngine';

export type ScheduleHealthStatus =
  | 'BELUM_MULAI'
  | 'LEBIH_CEPAT'
  | 'SESUAI_JADWAL'
  | 'PERLU_PERCEPATAN'
  | 'KRITIS'
  | 'SELESAI';

export interface ScheduleCurvePoint {
  week: number;
  label: string;
  date: string;
  plannedWeeklyPct: number;
  plannedCumPct: number;
  actualCumPct: number | null;
}

export interface WbsProgressSuggestion {
  suggestedPct: number;
  basis: 'GUDANG_KELUAR' | 'GUDANG_MASUK' | 'HARI_KALENDER' | 'BELUM_ADA_DATA';
  explanation: string;
  matchedBoqCount: number;
}

export interface ScheduleEvaluation {
  asOfDate: string;
  currentWeek: number; // 0 jika sebelum start, 1..total_weeks, atau total_weeks jika selesai
  elapsedDays: number;
  totalDays: number;
  isBeforeStart: boolean;
  isAfterEnd: boolean;
  plannedCumPct: number;
  actualCumPct: number;
  deviationPct: number;
  status: ScheduleHealthStatus;
  statusLabel: string;
  curvePoints: ScheduleCurvePoint[];
  activeWbsThisWeek: ProjectScheduleItem[];
  upcomingWbsNextWeek: ProjectScheduleItem[];
  totalRainDelayMinutes: number;
  wbsSnapshot: DailyWbsProgressSnapshot[];
}

export interface LookAheadMaterialAlert {
  wbsCode: string;
  wbsName: string;
  startWeek: number;
  startDate: string;
  daysUntilStart: number;
  missingItemCount: number;
  sampleItemNames: string[];
  estimatedRemainingRp: number;
}

export interface ParsedScheduleCsvResult {
  success: boolean;
  error?: string;
  warnings: string[];
  draft?: Omit<ProjectSchedule, 'id' | 'project_id' | 'workspace_id' | 'created_at' | 'updated_at'>;
}

const EXCLUDED_TX_STATUSES = new Set(['BATAL', 'DIGANTI']);

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function round4(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 10000) / 10000;
}

export function addDaysToIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function diffDaysIso(fromIso: string, toIso: string): number {
  const [y1, m1, d1] = fromIso.split('-').map(Number);
  const [y2, m2, d2] = toIso.split('-').map(Number);
  if (!y1 || !m1 || !d1 || !y2 || !m2 || !d2) return 0;
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86400000);
}

/**
 * Parser CSV RFC-4180 sederhana (mendukung tanda kutip ganda, koma di dalam kutip, dan UTF-8 BOM).
 */
export function parseCsvRows(raw: string): string[][] {
  const text = raw.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }
  return rows;
}

function parseNumberLoose(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/Rp/gi, '').replace(/%/g, '').replace(/\s+/g, '').trim();
  if (!cleaned) return 0;
  // Format standar CSV internasional (desimal titik) vs lokal (koma desimal)
  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');
  let normalized = cleaned;
  if (hasComma && !hasDot) {
    normalized = cleaned.replace(',', '.');
  } else if (hasComma && hasDot) {
    // Jika koma muncul setelah titik -> 1.234,56
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : 0;
}

function detectIsTimeBased(wbsCode: string, name: string, division: string): boolean {
  const combined = `${wbsCode} ${name} ${division}`.toLowerCase();
  return (
    combined.includes('tenaga kerja') ||
    combined.includes('manpower') ||
    combined.includes('operasional') ||
    combined.includes('makan') ||
    combined.includes('safety apd') ||
    combined.includes('supervisor') ||
    combined.includes('mobilisasi')
  );
}

/**
 * Mengurai file CSV "TIME SCHEDULE & KURVA S" (mendukung format standar konstruksi Indonesia).
 */
export function parseScheduleCsv(csvText: string): ParsedScheduleCsvResult {
  const warnings: string[] = [];
  const rows = parseCsvRows(csvText);
  if (rows.length < 5) {
    return {
      success: false,
      error: 'Berkas CSV terlalu pendek atau kosong. Pastikan format berisi header minggu (M1, M2, ...) dan daftar pekerjaan.',
      warnings,
    };
  }

  // 1. Ekstrak metadata proyek dari baris-baris atas
  let title = 'Time Schedule & Kurva S';
  let workName = '';
  let location = '';
  let boqRef = '';
  let contractorName = '';
  let revision = '01';
  let startDateFromMeta = '';

  for (let i = 0; i < Math.min(20, rows.length); i++) {
    const c0 = (rows[i][0] || '').trim();
    const c1 = (rows[i][1] || '').trim();
    if (i === 0 && c0) title = c0.replace(/\s+/g, ' ');
    const low0 = c0.toLowerCase();
    if (low0 === 'nama pekerjaan' && c1) workName = c1;
    else if (low0 === 'lokasi pekerjaan' && c1) location = c1;
    else if (low0 === 'boq ref' && c1) boqRef = c1;
    else if ((low0 === 'pelaksana konstruksi' || low0 === 'kontraktor') && c1) contractorName = c1;
    else if ((low0 === 'rev.' || low0 === 'rev' || low0 === 'revisi') && c1) revision = c1;
    else if (low0 === 'waktu pelaksanaan' && c1) {
      const m = c1.match(/start\s*:\s*(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/i);
      if (m) {
        const dd = m[1].padStart(2, '0');
        const mm = m[2].padStart(2, '0');
        const yy = m[3].length === 2 ? `20${m[3]}` : m[3];
        startDateFromMeta = `${yy}-${mm}-${dd}`;
      }
    }
  }

  // 2. Temukan baris header minggu (M1, M2, ..., Mn)
  let weekHeaderRowIdx = -1;
  const weekCols: Array<{ colIdx: number; week: number; label: string }> = [];
  let retentionColIdx = -1;
  let retentionDays = 30;

  for (let i = 0; i < Math.min(25, rows.length); i++) {
    const r = rows[i];
    const found: Array<{ colIdx: number; week: number; label: string }> = [];
    for (let c = 0; c < r.length; c++) {
      const cell = (r[c] || '').trim().toUpperCase();
      const wm = cell.match(/^M(\d+)$/);
      if (wm) {
        found.push({ colIdx: c, week: Number(wm[1]), label: cell });
      } else if (/^(\d+)_?D$/.test(cell)) {
        retentionColIdx = c;
        const dm = cell.match(/^(\d+)/);
        if (dm) retentionDays = Number(dm[1]);
      }
    }
    if (found.length >= 2) {
      weekHeaderRowIdx = i;
      weekCols.push(...found.sort((a, b) => a.week - b.week));
      break;
    }
  }

  if (weekHeaderRowIdx === -1 || weekCols.length === 0) {
    return {
      success: false,
      error: 'Kolom minggu (M1, M2, ...) tidak ditemukan pada berkas CSV.',
      warnings,
    };
  }

  // 3. Temukan baris TIMELINE untuk tanggal masing-masing minggu & retensi
  let timelineRow: string[] | null = null;
  for (let i = weekHeaderRowIdx + 1; i < rows.length; i++) {
    const joined = rows[i].slice(0, 4).join(' ').toUpperCase();
    if (joined.includes('TIMELINE')) {
      timelineRow = rows[i];
      break;
    }
  }

  const weekDates: ProjectScheduleWeek[] = [];
  let startDate = startDateFromMeta || getLocalDateIso();
  let retentionDate: string | null = null;

  for (let idx = 0; idx < weekCols.length; idx++) {
    const wc = weekCols[idx];
    const rawDate = timelineRow ? (timelineRow[wc.colIdx] || '').trim() : '';
    const isIso = /^\d{4}-\d{2}-\d{2}$/.test(rawDate);
    if (idx === 0 && isIso) {
      startDate = rawDate;
    }
    const resolvedDate = isIso ? rawDate : addDaysToIso(startDate, idx * 7);
    weekDates.push({ week: wc.week, label: wc.label, date: resolvedDate });
  }

  if (timelineRow && retentionColIdx >= 0) {
    const rawRet = (timelineRow[retentionColIdx] || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawRet)) {
      retentionDate = rawRet;
    }
  }
  if (!retentionDate && weekDates.length > 0 && retentionDays > 0) {
    const lastWeekEnd = addDaysToIso(weekDates[weekDates.length - 1].date, 7);
    retentionDate = addDaysToIso(lastWeekEnd, retentionDays);
  }

  // 4. Ekstrak daftar divisi & sub-divisi WBS
  const items: ProjectScheduleItem[] = [];
  let currentDivision = 'UMUM';

  for (let i = weekHeaderRowIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    const col0 = (r[0] || '').trim();
    const col1 = (r[1] || '').trim();
    const col2 = (r[2] || '').trim();
    const col3 = (r[3] || '').trim();

    const rowUpper = `${col0} ${col1} ${col2} ${col3}`.toUpperCase();
    if (
      rowUpper.includes('TOTAL BIAYA') ||
      rowUpper.includes('RENCANA PROGRESS') ||
      rowUpper.includes('RENCANA KUMULATIF') ||
      rowUpper.includes('TIMELINE')
    ) {
      continue;
    }

    if (!col0 && !col1) continue;

    const budgetRp = parseNumberLoose(col2);
    const weightPct = parseNumberLoose(col3);

    // Baris header divisi (mis. "I. SIPIL", "II. PLUMBING", tidak punya uraian/biaya/bobot)
    if (col0 && !col1 && budgetRp === 0 && weightPct === 0) {
      currentDivision = col0;
      continue;
    }

    if (!col1) continue;

    const weeklyWeights: Record<string, number> = {};
    let startWeek = weekCols[0].week;
    let endWeek = weekCols[weekCols.length - 1].week;
    let foundFirst = false;

    for (const wc of weekCols) {
      const val = parseNumberLoose(r[wc.colIdx]);
      if (val > 0) {
        weeklyWeights[wc.label] = round4(val);
        if (!foundFirst) {
          startWeek = wc.week;
          foundFirst = true;
        }
        endWeek = wc.week;
      }
    }

    // Jika bobot mingguan kosong tapi bobot total ada, sebar merata
    if (!foundFirst && weightPct > 0) {
      const perWeek = round4(weightPct / weekCols.length);
      for (const wc of weekCols) {
        weeklyWeights[wc.label] = perWeek;
      }
    }

    const wbsCode = col0 || `WBS-${items.length + 1}`;
    items.push({
      id: `wbs-${wbsCode.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${items.length + 1}`,
      wbs_code: wbsCode,
      division_code: currentDivision,
      name: col1,
      budget_rp: Math.round(budgetRp),
      weight_pct: round4(weightPct),
      weekly_weights: weeklyWeights,
      start_week: startWeek,
      end_week: endWeek,
      is_time_based: detectIsTimeBased(wbsCode, col1, currentDivision),
      actual_pct: 0,
    });
  }

  if (items.length === 0) {
    return {
      success: false,
      error: 'Tidak ada baris uraian pekerjaan yang valid di dalam CSV.',
      warnings,
    };
  }

  const totalBudgetRp = Math.round(items.reduce((sum, it) => sum + it.budget_rp, 0));
  const totalWeight = round2(items.reduce((sum, it) => sum + it.weight_pct, 0));
  if (Math.abs(totalWeight - 100) > 0.5) {
    warnings.push(`Total bobot CSV terdeteksi ${totalWeight.toFixed(2)}% (idealnya tepat 100%).`);
  }

  return {
    success: true,
    warnings,
    draft: {
      title,
      work_name: workName || undefined,
      location: location || undefined,
      boq_ref: boqRef || undefined,
      contractor_name: contractorName || undefined,
      revision,
      start_date: startDate,
      total_weeks: weekCols.length,
      retention_days: retentionDays,
      retention_date: retentionDate,
      total_budget_rp: totalBudgetRp,
      week_dates: weekDates,
      items,
    },
  };
}

/**
 * Mendistribusikan bobot sub-divisi secara merata dari start_week sampai end_week.
 */
export function distributeItemWeeklyWeights(
  weightPct: number,
  startWeek: number,
  endWeek: number,
  totalWeeks: number
): Record<string, number> {
  const s = Math.max(1, Math.min(totalWeeks, Math.round(startWeek)));
  const e = Math.max(s, Math.min(totalWeeks, Math.round(endWeek)));
  const span = e - s + 1;
  const perWeek = span > 0 ? round4(weightPct / span) : 0;
  const result: Record<string, number> = {};
  for (let w = s; w <= e; w++) {
    result[`M${w}`] = perWeek;
  }
  return result;
}

/**
 * Membuat kerangka Jadwal & Kurva "S" secara otomatis dari daftar BOQ proyek (Multi-Tenant).
 */
export function buildScheduleFromBoq(
  materials: ItemBarang[],
  startDate: string,
  totalWeeks: number,
  retentionDays = 30,
  meta?: { workName?: string; location?: string; contractorName?: string }
): Omit<ProjectSchedule, 'id' | 'project_id' | 'workspace_id' | 'created_at' | 'updated_at'> {
  const safeWeeks = Math.max(1, Math.min(104, Math.round(totalWeeks || 12)));
  const weekDates: ProjectScheduleWeek[] = Array.from({ length: safeWeeks }, (_, i) => ({
    week: i + 1,
    label: `M${i + 1}`,
    date: addDaysToIso(startDate, i * 7),
  }));
  const retentionDate =
    retentionDays > 0 ? addDaysToIso(addDaysToIso(startDate, safeWeeks * 7), retentionDays) : null;

  // Kelompokkan item BOQ berdasarkan kategori / prefix kode_boq WBS
  const groups = new Map<
    string,
    { wbsCode: string; divisionCode: string; name: string; budgetRp: number }
  >();

  for (const m of materials) {
    const itemBudget = Number(m.qty_boq || 0) * Number(m.harga_satuan || 0);
    if (itemBudget <= 0) continue;

    // Ekstrak kode sub-divisi dari kode_boq (mendukung format titik "I.C.1.02" maupun garis miring "I/C/C.1/1")
    const rawCode = (m.kode_boq || '').trim();
    const sectionLabel = (m.kategori || 'UMUM').trim();
    const parts = normalizeWbsTokens(rawCode);
    const wbsCode =
      parts.length >= 3
        ? parts.slice(0, 3).join('.')
        : parts.length >= 2
        ? parts.slice(0, 2).join('.')
        : parts[0] || sectionLabel.slice(0, 12).toUpperCase();
    const divisionCode = parts[0] ? `${parts[0]}. ${sectionLabel.split('-')[0].trim()}` : sectionLabel;
    const key = wbsCode.toUpperCase();

    const existing = groups.get(key);
    if (existing) {
      existing.budgetRp += itemBudget;
    } else {
      groups.set(key, {
        wbsCode,
        divisionCode,
        name: sectionLabel !== 'UMUM' ? sectionLabel : m.nama_barang,
        budgetRp: itemBudget,
      });
    }
  }

  const groupList = Array.from(groups.values());
  const totalBudgetRp = Math.round(groupList.reduce((s, g) => s + g.budgetRp, 0));

  const items: ProjectScheduleItem[] = groupList.map((g, idx) => {
    const weightPct = totalBudgetRp > 0 ? round4((g.budgetRp / totalBudgetRp) * 100) : 0;
    const isTimeBased = detectIsTimeBased(g.wbsCode, g.name, g.divisionCode);
    const startWeek = isTimeBased
      ? 1
      : Math.max(1, Math.min(safeWeeks, Math.floor((idx / Math.max(1, groupList.length)) * safeWeeks) + 1));
    const endWeek = isTimeBased ? safeWeeks : Math.min(safeWeeks, startWeek + Math.max(1, Math.floor(safeWeeks / 4)));
    return {
      id: `boq-wbs-${idx + 1}`,
      wbs_code: g.wbsCode,
      division_code: g.divisionCode,
      name: g.name,
      budget_rp: Math.round(g.budgetRp),
      weight_pct: weightPct,
      weekly_weights: distributeItemWeeklyWeights(weightPct, startWeek, endWeek, safeWeeks),
      start_week: startWeek,
      end_week: endWeek,
      is_time_based: isTimeBased,
      actual_pct: 0,
    };
  });

  return {
    title: 'Time Schedule & Kurva S',
    work_name: meta?.workName,
    location: meta?.location,
    contractor_name: meta?.contractorName,
    revision: '01',
    start_date: startDate,
    total_weeks: safeWeeks,
    retention_days: retentionDays,
    retention_date: retentionDate,
    total_budget_rp: totalBudgetRp,
    week_dates: weekDates,
    items,
  };
}

/**
 * Menormalkan kode BOQ/WBS dari berbagai format ("I/C/C.1/1", "I/D/D.2.5/9", "I.D.2.2.01")
 * menjadi daftar token kanonik, termasuk melebur huruf sub-divisi berulang (C/C.1 -> C, 1).
 */
export function normalizeWbsTokens(rawCode: string): string[] {
  const rawTokens = rawCode
    .trim()
    .toUpperCase()
    .split(/[/.\s-]+/)
    .filter(Boolean);

  const collapsed: string[] = [];
  for (const tok of rawTokens) {
    const prev = collapsed[collapsed.length - 1];
    // Lebur huruf tunggal berulang seperti I/C/C.1 -> I, C, 1 atau I/D/D.2.5 -> I, D, 2, 5
    if (prev && prev === tok && /^[A-Z]$/.test(tok)) {
      continue;
    }
    collapsed.push(tok);
  }
  return collapsed;
}

/**
 * Mengembangkan kode rentang WBS seperti "I.D.2.2-5" menjadi ["I.D.2.2", "I.D.2.3", "I.D.2.4", "I.D.2.5"].
 */
export function expandWbsCodePrefixes(wbsCode: string): string[] {
  const clean = wbsCode.trim().toUpperCase();
  const rangeMatch = clean.match(/^(.+[./])(\d+)-(\d+)$/);
  if (rangeMatch) {
    const base = rangeMatch[1];
    const start = Number(rangeMatch[2]);
    const end = Number(rangeMatch[3]);
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start && end - start <= 25) {
      const out: string[] = [];
      for (let i = start; i <= end; i++) out.push(`${base}${i}`);
      return out;
    }
  }
  return [clean];
}

/**
 * Mencocokkan item BOQ proyek dengan satu kode sub-divisi WBS Kurva "S".
 * Mendukung format kode titik ("I.C.1.01"), garis miring ("I/C/C.1/1"), maupun rentang ("I.D.2.2-5").
 */
export function matchBoqItemsToWbs(wbsCode: string, materials: ItemBarang[]): ItemBarang[] {
  const prefixTokenLists = expandWbsCodePrefixes(wbsCode)
    .map((p) => normalizeWbsTokens(p))
    .filter((toks) => toks.length > 0);

  if (prefixTokenLists.length === 0) return [];

  return materials.filter((m) => {
    const itemTokens = normalizeWbsTokens(m.kode_boq || '');
    if (itemTokens.length === 0) return false;
    return prefixTokenLists.some((prefix) => {
      if (itemTokens.length < prefix.length) return false;
      for (let i = 0; i < prefix.length; i++) {
        if (itemTokens[i] !== prefix[i]) return false;
      }
      return true;
    });
  });
}

/**
 * Opsi A (Hibrida Cerdas): Menghitung saran otomatis % progres fisik suatu sub-divisi WBS
 * untuk membantu Supervisor/PM mengambil keputusan (bukan memaksa angka).
 */
export function computeSuggestedActualPct(
  item: ProjectScheduleItem,
  materials: ItemBarang[],
  transactions: MutasiBarang[],
  asOfDate: string,
  schedule: Pick<ProjectSchedule, 'start_date' | 'total_weeks' | 'week_dates'>
): WbsProgressSuggestion {
  const matchedBoq = matchBoqItemsToWbs(item.wbs_code, materials);

  // 1. Sub-divisi berbasis waktu (Tenaga Kerja / Operasional) -> proporsi hari kalender
  if (item.is_time_based) {
    const startWeekDate =
      schedule.week_dates.find((w) => w.week === item.start_week)?.date ||
      addDaysToIso(schedule.start_date, (item.start_week - 1) * 7);
    const endWeekStart =
      schedule.week_dates.find((w) => w.week === item.end_week)?.date ||
      addDaysToIso(schedule.start_date, (item.end_week - 1) * 7);
    const endDate = addDaysToIso(endWeekStart, 7);
    const totalDays = Math.max(1, diffDaysIso(startWeekDate, endDate));
    const elapsed = Math.max(0, Math.min(totalDays, diffDaysIso(startWeekDate, asOfDate)));
    const pct = round2((elapsed / totalDays) * 100);
    return {
      suggestedPct: pct,
      basis: 'HARI_KALENDER',
      explanation: `Saran otomatis: ${elapsed}/${totalDays} hari berjalan (${pct}%)`,
      matchedBoqCount: matchedBoq.length,
    };
  }

  // 2. Sub-divisi fisik/material -> rasio pemakaian gudang (KELUAR) terhadap BOQ
  const physicalBoq = matchedBoq.filter(
    (m) => m.is_stock_item !== false && Number(m.qty_boq || 0) > 0
  );

  if (physicalBoq.length === 0) {
    return {
      suggestedPct: item.actual_pct || 0,
      basis: 'BELUM_ADA_DATA',
      explanation: 'Belum ada pos material BOQ tertaut — isi estimasi fisik lapangan',
      matchedBoqCount: matchedBoq.length,
    };
  }

  const activeTx = transactions.filter(
    (tx) => !EXCLUDED_TX_STATUSES.has(String(tx.status_dokumen || '').toUpperCase())
  );

  let sumOutRatio = 0;
  let sumInRatio = 0;
  let hasAnyOut = false;
  let hasAnyIn = false;

  for (const m of physicalBoq) {
    const qtyBoq = Number(m.qty_boq || 0);
    const outQty = activeTx
      .filter((tx) => tx.barang_id === m.id && tx.jenis === 'KELUAR')
      .reduce((s, tx) => s + Number(tx.jumlah || 0), 0);
    const inQty = activeTx
      .filter((tx) => tx.barang_id === m.id && tx.jenis === 'MASUK')
      .reduce((s, tx) => s + Number(tx.jumlah || 0), 0);
    if (outQty > 0) hasAnyOut = true;
    if (inQty > 0) hasAnyIn = true;
    sumOutRatio += Math.min(1, outQty / qtyBoq);
    sumInRatio += Math.min(1, inQty / qtyBoq);
  }

  if (hasAnyOut) {
    const pct = round2((sumOutRatio / physicalBoq.length) * 100);
    return {
      suggestedPct: pct,
      basis: 'GUDANG_KELUAR',
      explanation: `Saran otomatis: ${pct}% material BOQ (${physicalBoq.length} pos) sudah dipakai dari gudang`,
      matchedBoqCount: physicalBoq.length,
    };
  }

  if (hasAnyIn) {
    const pctIn = round2((sumInRatio / physicalBoq.length) * 100);
    // Barang baru masuk gudang (belum dipakai) -> tampilkan info tapi sarankan 0% fisik terpasang atau setengahnya? Lebih akurat 0% dengan catatan barang sudah tiba!
    return {
      suggestedPct: 0,
      basis: 'GUDANG_MASUK',
      explanation: `${pctIn}% material sudah tiba di gudang, namun belum dicatat keluar/dipakai`,
      matchedBoqCount: physicalBoq.length,
    };
  }

  return {
    suggestedPct: 0,
    basis: 'BELUM_ADA_DATA',
    explanation: `${physicalBoq.length} pos BOQ tertaut belum memiliki transaksi gudang`,
    matchedBoqCount: physicalBoq.length,
  };
}

/**
 * Menghitung evaluasi lengkap Kurva "S": Rencana Hari Ini, Realisasi Kumulatif,
 * Deviasi, Status Kesehatan Jadwal, Titik Grafik Kurva "S", dan Daftar WBS Aktif Minggu Ini.
 */
export function evaluateScheduleProgress(
  schedule: ProjectSchedule,
  dailyReports: DailyProgressReport[],
  weatherLogs: ProjectWeatherLog[],
  asOfDate: string = getLocalDateIso()
): ScheduleEvaluation {
  const totalWeeks = Math.max(1, schedule.total_weeks || schedule.week_dates.length || 12);
  const weekDates: ProjectScheduleWeek[] =
    schedule.week_dates.length > 0
      ? schedule.week_dates
      : Array.from({ length: totalWeeks }, (_, i) => ({
          week: i + 1,
          label: `M${i + 1}`,
          date: addDaysToIso(schedule.start_date, i * 7),
        }));

  const startDate = weekDates[0]?.date || schedule.start_date;
  const endDate = addDaysToIso(weekDates[weekDates.length - 1].date, 7);
  const totalDays = Math.max(1, diffDaysIso(startDate, endDate));
  const rawElapsed = diffDaysIso(startDate, asOfDate);
  const isBeforeStart = rawElapsed < 0;
  const isAfterEnd = rawElapsed >= totalDays;
  const elapsedDays = Math.max(0, Math.min(totalDays, rawElapsed));

  // Hitung bobot mingguan & kumulatif rencana per minggu
  const weeklyPlanned: number[] = [];
  const cumPlanned: number[] = [];
  let runningPlanned = 0;

  for (const w of weekDates) {
    const wSum = schedule.items.reduce(
      (s, it) => s + Number(it.weekly_weights?.[w.label] || 0),
      0
    );
    runningPlanned += wSum;
    weeklyPlanned.push(round2(wSum));
    cumPlanned.push(round2(Math.min(100, runningPlanned)));
  }

  // Tentukan minggu aktif & interpolasi linear target harian
  let currentWeek = 0;
  let plannedCumPct = 0;

  if (isBeforeStart) {
    currentWeek = 0;
    plannedCumPct = 0;
  } else if (isAfterEnd) {
    currentWeek = totalWeeks;
    plannedCumPct = cumPlanned[cumPlanned.length - 1] ?? 100;
  } else {
    const weekIdx = Math.min(totalWeeks - 1, Math.floor(elapsedDays / 7));
    currentWeek = weekIdx + 1;
    const prevCum = weekIdx > 0 ? cumPlanned[weekIdx - 1] : 0;
    const weekGain = weeklyPlanned[weekIdx] || 0;
    const dayInWeek = (elapsedDays % 7) + 1; // Hari ke-1..7 dalam minggu aktif
    plannedCumPct = round2(Math.min(100, prevCum + (weekGain * dayInWeek) / 7));
  }

  // Realisasi aktual berbobot dari seluruh sub-divisi WBS
  const wbsSnapshot: DailyWbsProgressSnapshot[] = schedule.items.map((it) => {
    const clampedActual = Math.max(0, Math.min(100, Number(it.actual_pct || 0)));
    const weighted = round4((clampedActual / 100) * Number(it.weight_pct || 0));
    return {
      wbs_code: it.wbs_code,
      name: it.name,
      weight_pct: round4(Number(it.weight_pct || 0)),
      actual_pct: round2(clampedActual),
      weighted_pct: round2(weighted),
    };
  });
  const actualCumPct = round2(
    Math.min(
      100,
      schedule.items.reduce(
        (s, it) => s + (Math.max(0, Math.min(100, Number(it.actual_pct || 0))) / 100) * Number(it.weight_pct || 0),
        0
      )
    )
  );

  const deviationPct = round2(actualCumPct - plannedCumPct);

  // Tentukan status kesehatan jadwal
  let status: ScheduleHealthStatus = 'SESUAI_JADWAL';
  let statusLabel = 'Sesuai Jadwal';
  if (actualCumPct >= 99.9) {
    status = 'SELESAI';
    statusLabel = 'Pekerjaan Tuntas 100%';
  } else if (isBeforeStart) {
    status = 'BELUM_MULAI';
    statusLabel = 'Belum Mulai Jadwal';
  } else if (deviationPct >= 1) {
    status = 'LEBIH_CEPAT';
    statusLabel = 'Lebih Cepat dari Rencana';
  } else if (deviationPct >= -2) {
    status = 'SESUAI_JADWAL';
    statusLabel = 'Sesuai Jadwal (Aman)';
  } else if (deviationPct >= -5) {
    status = 'PERLU_PERCEPATAN';
    statusLabel = 'Perlu Percepatan';
  } else {
    status = 'KRITIS';
    statusLabel = 'Tertinggal Kritis';
  }

  // Bangun titik Kurva "S" mingguan (mengambil snapshot historis dari daily_progress_reports jika ada)
  const validReports = dailyReports
    .filter((r) => !r.is_batal && r.status_dokumen !== 'BATAL' && r.status_dokumen !== 'DIGANTI')
    .sort((a, b) => a.report_date.localeCompare(b.report_date));

  let lastKnownActual: number | null = null;
  const curvePoints: ScheduleCurvePoint[] = weekDates.map((w, idx) => {
    const weekEnd = addDaysToIso(w.date, 6);
    const reportsInOrBeforeWeek = validReports.filter(
      (r) => r.report_date <= weekEnd && typeof r.actual_cum_pct === 'number'
    );
    let actualPoint: number | null = null;

    if (reportsInOrBeforeWeek.length > 0) {
      actualPoint = round2(
        Number(reportsInOrBeforeWeek[reportsInOrBeforeWeek.length - 1].actual_cum_pct)
      );
      lastKnownActual = actualPoint;
    }

    // Pada minggu aktif saat ini (atau terakhir), gunakan realisasi live terkini
    if (currentWeek > 0 && w.week === currentWeek) {
      actualPoint = actualCumPct;
      lastKnownActual = actualCumPct;
    } else if (currentWeek > 0 && w.week < currentWeek && actualPoint === null && lastKnownActual !== null) {
      actualPoint = lastKnownActual;
    } else if (currentWeek > 0 && w.week > currentWeek) {
      actualPoint = null;
    }

    return {
      week: w.week,
      label: w.label,
      date: w.date,
      plannedWeeklyPct: weeklyPlanned[idx] || 0,
      plannedCumPct: cumPlanned[idx] || 0,
      actualCumPct: actualPoint,
    };
  });

  const targetWeekForSuggestions = currentWeek > 0 ? currentWeek : 1;
  const activeWbsThisWeek = schedule.items.filter(
    (it) =>
      targetWeekForSuggestions >= it.start_week &&
      targetWeekForSuggestions <= it.end_week &&
      it.actual_pct < 100
  );
  const nextWeek = Math.min(totalWeeks, targetWeekForSuggestions + 1);
  const upcomingWbsNextWeek = schedule.items.filter(
    (it) => nextWeek >= it.start_week && nextWeek <= it.end_week && it.actual_pct < 100
  );

  const totalRainDelayMinutes = weatherLogs
    .filter((w) => w.dampak === 'HENTI_KERJA')
    .reduce((sum, w) => sum + Number(w.durasi_henti_menit || 0), 0);

  return {
    asOfDate,
    currentWeek,
    elapsedDays,
    totalDays,
    isBeforeStart,
    isAfterEnd,
    plannedCumPct,
    actualCumPct,
    deviationPct,
    status,
    statusLabel,
    curvePoints,
    activeWbsThisWeek,
    upcomingWbsNextWeek,
    totalRainDelayMinutes,
    wbsSnapshot,
  };
}

/**
 * Look-Ahead 2 Minggu: Mendeteksi sub-divisi WBS yang akan mulai / sedang berjalan
 * dalam N minggu ke depan namun material BOQ-nya belum masuk gudang dan belum dipesan di PO.
 */
export function evaluateLookAheadMaterialAlerts(
  schedule: ProjectSchedule,
  materials: ItemBarang[],
  transactions: MutasiBarang[],
  purchaseOrders: PurchaseOrder[],
  asOfDate: string = getLocalDateIso(),
  lookAheadWeeks = 2,
  clientName?: string
): LookAheadMaterialAlert[] {
  const totalWeeks = Math.max(1, schedule.total_weeks || schedule.week_dates.length || 12);
  const startDate = schedule.week_dates[0]?.date || schedule.start_date;
  const rawElapsed = diffDaysIso(startDate, asOfDate);
  const currentWeek = rawElapsed < 0 ? 1 : Math.min(totalWeeks, Math.floor(rawElapsed / 7) + 1);
  const horizonWeek = Math.min(totalWeeks, currentWeek + lookAheadWeeks);

  const activeTx = transactions.filter(
    (tx) => !EXCLUDED_TX_STATUSES.has(String(tx.status_dokumen || '').toUpperCase())
  );
  const activePoList = purchaseOrders.filter(
    (po) => !EXCLUDED_TX_STATUSES.has(String(po.status_dokumen || '').toUpperCase())
  );

  const alerts: LookAheadMaterialAlert[] = [];

  for (const item of schedule.items) {
    if (item.is_time_based || item.actual_pct >= 100) continue;
    // Cek WBS yang sedang berjalan atau mulai dalam horizon lookAheadWeeks
    if (item.start_week > horizonWeek || item.end_week < currentWeek) continue;

    const matchedBoq = matchBoqItemsToWbs(item.wbs_code, materials).filter(
      (m) =>
        m.is_stock_item !== false &&
        !isClientProvidedRemark(m.keterangan, clientName) &&
        Number(m.qty_boq || 0) > 0
    );
    if (matchedBoq.length === 0) continue;

    const missingItems: ItemBarang[] = [];
    let estRemainingRp = 0;

    for (const m of matchedBoq) {
      const qtyIn = activeTx
        .filter((tx) => tx.barang_id === m.id && tx.jenis === 'MASUK')
        .reduce((s, tx) => s + Number(tx.jumlah || 0), 0);
      const qtyPo = activePoList.reduce((s, po) => {
        const line = (po.items || []).find((li) => li.boq_item_id === m.id);
        return s + Number(line?.qty_pesan || 0);
      }, 0);
      const sisa = Math.max(0, Number(m.qty_boq || 0) - Math.max(qtyIn, qtyPo));
      if (sisa > 0.001) {
        missingItems.push(m);
        estRemainingRp += sisa * Number(m.harga_satuan || 0);
      }
    }

    if (missingItems.length > 0) {
      const wStart =
        schedule.week_dates.find((w) => w.week === item.start_week)?.date ||
        addDaysToIso(schedule.start_date, (item.start_week - 1) * 7);
      alerts.push({
        wbsCode: item.wbs_code,
        wbsName: item.name,
        startWeek: item.start_week,
        startDate: wStart,
        daysUntilStart: diffDaysIso(asOfDate, wStart),
        missingItemCount: missingItems.length,
        sampleItemNames: missingItems.slice(0, 3).map((m) => m.nama_barang),
        estimatedRemainingRp: Math.round(estRemainingRp),
      });
    }
  }

  return alerts.sort((a, b) => a.daysUntilStart - b.daysUntilStart);
}
