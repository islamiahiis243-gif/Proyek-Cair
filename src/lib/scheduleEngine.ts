// ============================================================================
// Engine Jadwal Induk & Kurva "S" (Master Schedule & S-Curve Engine)
// 100% Multi-Tenant, Murni (Pure Functions), Terhubung ke BOQ, Gudang, PO,
// Laporan Progres Harian, & Catatan Hujan.
// ============================================================================

import type {
  DailyProgressReport,
  DailyWbsProgressSnapshot,
  DailyWorkBoqLink,
  DailyWorkItem,
  ImpersonateRole,
  ItemBarang,
  MutasiBarang,
  MutasiKas,
  ProjectSchedule,
  ProjectScheduleItem,
  ProjectScheduleWeek,
  ProjectWeatherLog,
  PurchaseOrder,
} from '../types';
import { isCashRowExcluded } from './cashflowEngine';
import { extractLocalDateFromIso, getLocalDateIso } from './dailyProgressEngine';
import { ENABLE_PROCUREMENT_MODULE } from './featureFlags';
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
 * Menghitung target persentase kumulatif rencana (0..100%) untuk 1 baris sub-divisi WBS
 * hingga tanggal asOfDate mengikuti Kurva S Rencana (weekly_weights atau proporsi hari kalender).
 */
export function computeWbsPlannedPctAtDate(
  item: ProjectScheduleItem,
  schedule: Pick<ProjectSchedule, 'start_date' | 'total_weeks' | 'week_dates'>,
  asOfDate: string = getLocalDateIso()
): number {
  const totalWeeks = Math.max(1, schedule.total_weeks || schedule.week_dates?.length || 12);
  const weekDates: ProjectScheduleWeek[] =
    Array.isArray(schedule.week_dates) && schedule.week_dates.length > 0
      ? schedule.week_dates
      : Array.from({ length: totalWeeks }, (_, i) => ({
          week: i + 1,
          label: `M${i + 1}`,
          date: addDaysToIso(schedule.start_date, i * 7),
        }));

  const startDate = weekDates[0]?.date || schedule.start_date;
  const rawElapsed = diffDaysIso(startDate, asOfDate);
  if (rawElapsed < 0) return 0;

  const totalWeeklyWeight = weekDates.reduce(
    (sum, w) => sum + Math.max(0, Number(item.weekly_weights?.[w.label] || 0)),
    0
  );

  if (totalWeeklyWeight > 0) {
    let earnedWeight = 0;
    for (const w of weekDates) {
      const weightW = Math.max(0, Number(item.weekly_weights?.[w.label] || 0));
      if (weightW <= 0) continue;
      const wStart = w.date;
      const wElapsed = diffDaysIso(wStart, asOfDate);
      if (wElapsed < 0) continue;
      if (wElapsed >= 6) {
        earnedWeight += weightW;
      } else {
        const dayFraction = Math.min(1, (wElapsed + 1) / 7);
        earnedWeight += weightW * dayFraction;
      }
    }
    return round2(Math.min(100, Math.max(0, (earnedWeight / totalWeeklyWeight) * 100)));
  }

  // Fallback linear berdasarkan rentang minggu start_week..end_week
  const startWeekDate =
    weekDates.find((w) => w.week === item.start_week)?.date ||
    addDaysToIso(schedule.start_date, (Math.max(1, item.start_week) - 1) * 7);
  const endWeekStart =
    weekDates.find((w) => w.week === item.end_week)?.date ||
    addDaysToIso(schedule.start_date, (Math.max(1, item.end_week) - 1) * 7);
  const endDate = addDaysToIso(endWeekStart, 7);
  const totalDays = Math.max(1, diffDaysIso(startWeekDate, endDate));
  const elapsed = Math.max(0, Math.min(totalDays, diffDaysIso(startWeekDate, asOfDate)));
  return round2((elapsed / totalDays) * 100);
}

/**
 * Mengambil progres otomatis pos Jasa / Upah / Operasional (is_stock_item === false) di BOQ
 * dari WBS Kurva "S" terkait (agar jasa/upah tetap menggerakkan progres tanpa jalur gudang).
 */
export function computeServiceBoqProgressFromSchedule(
  boqItem: ItemBarang,
  schedule: ProjectSchedule | null | undefined,
  asOfDate: string = getLocalDateIso()
): { progressPct: number; basisLabel: string; wbsCode?: string; wbsName?: string } {
  const existingPct = Math.max(0, Math.min(100, Number(boqItem.progress_pemenuhan || 0)));
  if (!schedule || !Array.isArray(schedule.items) || schedule.items.length === 0) {
    return { progressPct: existingPct, basisLabel: existingPct > 0 ? 'Realisasi Tercatat' : 'Belum dimulai' };
  }

  const matchedWbs = schedule.items.filter(
    (wbs) => matchBoqItemsToWbs(wbs.wbs_code, [boqItem]).length > 0
  );
  if (matchedWbs.length === 0) {
    return { progressPct: existingPct, basisLabel: existingPct > 0 ? 'Realisasi Tercatat' : 'Belum tertaut WBS' };
  }

  let totalBudgetWeight = 0;
  let weightedPct = 0;
  for (const wbs of matchedWbs) {
    const w = Math.max(0.01, Number(wbs.budget_rp || wbs.weight_pct || 1));
    const officialActual = Math.max(0, Math.min(100, Number(wbs.actual_pct || 0)));
    const planPct = computeWbsPlannedPctAtDate(wbs, schedule, asOfDate);
    const effective = Math.max(officialActual, planPct);
    totalBudgetWeight += w;
    weightedPct += effective * w;
  }

  const computedPct = round2(Math.min(100, Math.max(existingPct, weightedPct / totalBudgetWeight)));
  const primary = matchedWbs[0];
  const anyOfficial = matchedWbs.some((w) => Number(w.actual_pct || 0) > 0);
  return {
    progressPct: computedPct,
    basisLabel: anyOfficial ? `Kurva S (${primary.wbs_code})` : `Otomatis Kurva S Plan (${primary.wbs_code})`,
    wbsCode: primary.wbs_code,
    wbsName: primary.name,
  };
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

  // 2. Sub-divisi fisik/material -> rasio pemakaian gudang (KELUAR) terhadap BOQ (termasuk fallback pool sejenis)
  const physicalBoq = matchedBoq.filter(
    (m) => m.is_stock_item !== false && Number(m.qty_boq || 0) > 0
  );

  // Bila WBS hanya berisi pos Jasa/Non-Stok BOQ (tanpa item material gudang), ikuti Kurva S Rencana
  if (physicalBoq.length === 0) {
    if (matchedBoq.length > 0) {
      const planPct = computeWbsPlannedPctAtDate(item, schedule, asOfDate);
      return {
        suggestedPct: planPct,
        basis: 'HARI_KALENDER',
        explanation: `Pos jasa/non-gudang BOQ (${matchedBoq.length} pos): ${planPct}% sesuai Kurva S Rencana`,
        matchedBoqCount: matchedBoq.length,
      };
    }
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

  // Hitung pool surplus KELUAR untuk material bernama+satuan sama bila pemakaian tercatat melebihi 1 baris BOQ induk
  const surplusPoolByNameUnit = new Map<string, number>();
  const directOutByBoqId = new Map<string, number>();

  for (const tx of activeTx) {
    if (tx.jenis !== 'KELUAR' || tx.is_non_boq) continue;
    const qty = Math.max(0, Number(tx.jumlah || 0));
    if (qty <= 0) continue;
    if (tx.barang_id) {
      directOutByBoqId.set(tx.barang_id, (directOutByBoqId.get(tx.barang_id) || 0) + qty);
    } else if (tx.nama_barang) {
      const poolKey = `${tx.nama_barang.trim().toLowerCase()}|${(tx.satuan || '').trim().toLowerCase()}`;
      surplusPoolByNameUnit.set(poolKey, (surplusPoolByNameUnit.get(poolKey) || 0) + qty);
    }
  }

  for (const mat of materials) {
    if (mat.is_stock_item === false) continue;
    const boqQty = Math.max(0, Number(mat.qty_boq || 0));
    const directOut = directOutByBoqId.get(mat.id) || 0;
    if (boqQty > 0 && directOut > boqQty) {
      const surplus = directOut - boqQty;
      const poolKey = `${(mat.nama_barang || '').trim().toLowerCase()}|${(mat.satuan || '').trim().toLowerCase()}`;
      surplusPoolByNameUnit.set(poolKey, (surplusPoolByNameUnit.get(poolKey) || 0) + surplus);
    }
  }

  let sumOutRatio = 0;
  let sumInRatio = 0;
  let hasAnyOut = false;
  let hasAnyIn = false;

  for (const m of physicalBoq) {
    const qtyBoq = Number(m.qty_boq || 0);
    let outQty = directOutByBoqId.get(m.id) || 0;
    if (outQty < qtyBoq) {
      const poolKey = `${(m.nama_barang || '').trim().toLowerCase()}|${(m.satuan || '').trim().toLowerCase()}`;
      const availableSurplus = surplusPoolByNameUnit.get(poolKey) || 0;
      if (availableSurplus > 0) {
        const take = Math.min(availableSurplus, qtyBoq - outQty);
        outQty += take;
        surplusPoolByNameUnit.set(poolKey, Math.max(0, availableSurplus - take));
      }
    }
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

// ============================================================================
// 4 Penguatan Integrasi Kurva "S" ↔ BOQ-AllItem & Mutasi Kas (Earned Value)
// 1. Drill-Down 1-Klik WBS → Item BOQ-AllItem (Volume, PO, Masuk, Keluar, Smart-Status)
// 2. Deteksi Selisih Baseline BOQ & Sinkronisasi Bobot WBS 100%
// 3. Earned Value vs Biaya Riil (EV vs AC, CPI, SPI — Khusus POV Kontraktor)
// 4. Smart-Warning Keselarasan Fisik vs Pemakaian Material BOQ (Guardrail)
// ============================================================================

export type WbsBoqSmartStatus =
  | 'BELUM_PO'
  | 'MENUNGGU_KIRIM'
  | 'SIAP_PAKAI'
  | 'SEDANG_DIPAKAI'
  | 'TERPAKAI_PENUH'
  | 'JASA_BELUM_MULAI'
  | 'JASA_TERTINGGAL'
  | 'JASA_BERJALAN'
  | 'JASA_SELESAI'
  | 'JATAH_KLIEN';

export interface WbsBoqDrilldownRow {
  id: string;
  kode_boq: string;
  nama_barang: string;
  satuan: string;
  qty_boq: number;
  harga_satuan: number;
  budget_rp: number;
  is_stock_item: boolean;
  item_kind: 'MATERIAL' | 'JASA';
  is_client_supplied: boolean;
  qty_po: number;
  qty_masuk: number;
  qty_keluar: number;
  usage_pct: number;
  smart_status: WbsBoqSmartStatus;
  smart_status_label: string;
  smart_action_label: string;
  smart_action_target: 'PROCUREMENT' | 'WAREHOUSE' | 'CASHFLOW' | 'NONE';
}

export function buildWbsBoqDrilldown(
  wbsCode: string,
  materials: ItemBarang[],
  transactions: MutasiBarang[],
  purchaseOrders: PurchaseOrder[],
  clientName?: string,
  wbsContext?: { actualPct?: number; startWeek?: number; endWeek?: number; currentWeek?: number }
): WbsBoqDrilldownRow[] {
  const matched = matchBoqItemsToWbs(wbsCode, materials);
  if (matched.length === 0) return [];

  const activeTx = transactions.filter(
    (tx) => !EXCLUDED_TX_STATUSES.has(String(tx.status_dokumen || '').toUpperCase())
  );
  const activePoList = purchaseOrders.filter(
    (po) => !EXCLUDED_TX_STATUSES.has(String(po.status_dokumen || '').toUpperCase())
  );

  const wbsActual = Math.max(0, Math.min(100, Number(wbsContext?.actualPct || 0)));
  const wbsStart = Number(wbsContext?.startWeek || 0);
  const curWeek = Number(wbsContext?.currentWeek || 0);

  return matched.map((m) => {
    const qtyBoq = Math.max(0, Number(m.qty_boq || 0));
    const hargaSatuan = Math.max(0, Number(m.harga_satuan || 0));
    const budgetRp = Math.round(qtyBoq * hargaSatuan);
    const isStockItem = m.is_stock_item !== false;
    const isClientSupplied = isClientProvidedRemark(m.keterangan, clientName);

    const qtyMasuk = activeTx
      .filter((tx) => tx.barang_id === m.id && tx.jenis === 'MASUK')
      .reduce((s, tx) => s + Number(tx.jumlah || 0), 0);
    const qtyKeluar = activeTx
      .filter((tx) => tx.barang_id === m.id && tx.jenis === 'KELUAR' && !tx.is_non_boq)
      .reduce((s, tx) => s + Number(tx.jumlah || 0), 0);
    const qtyPo = activePoList.reduce((s, po) => {
      const line = (po.items || []).find((li) => li.boq_item_id === m.id);
      return s + Number(line?.qty_pesan || 0);
    }, 0);

    const usagePct = isStockItem
      ? qtyBoq > 0
        ? Math.min(100, round2((qtyKeluar / qtyBoq) * 100))
        : 0
      : round2(wbsActual);

    let smartStatus: WbsBoqSmartStatus = 'BELUM_PO';
    let smartStatusLabel = ENABLE_PROCUREMENT_MODULE ? 'Belum di-PO & Belum Masuk' : 'Belum Masuk Gudang';
    let smartActionLabel = ENABLE_PROCUREMENT_MODULE ? 'Buat PO' : 'Catat Masuk';
    let smartActionTarget: 'PROCUREMENT' | 'WAREHOUSE' | 'CASHFLOW' | 'NONE' = ENABLE_PROCUREMENT_MODULE
      ? 'PROCUREMENT'
      : 'WAREHOUSE';

    if (!isStockItem) {
      if (wbsActual >= 100) {
        smartStatus = 'JASA_SELESAI';
        smartStatusLabel = 'Selesai / Tuntas (100%)';
        smartActionLabel = 'Tuntas';
        smartActionTarget = 'NONE';
      } else if (wbsActual > 0) {
        smartStatus = 'JASA_BERJALAN';
        smartStatusLabel = `Sedang Dikerjakan (${wbsActual.toFixed(0)}%)`;
        smartActionLabel = 'Catat Bayar Upah';
        smartActionTarget = 'CASHFLOW';
      } else if (curWeek > 0 && wbsStart > 0 && curWeek >= wbsStart) {
        smartStatus = 'JASA_TERTINGGAL';
        smartStatusLabel = 'Tertinggal Jadwal (0%)';
        smartActionLabel = 'Catat Bayar Upah';
        smartActionTarget = 'CASHFLOW';
      } else {
        smartStatus = 'JASA_BELUM_MULAI';
        smartStatusLabel = 'Belum Mulai (0%)';
        smartActionLabel = 'Pantau di Jadwal';
        smartActionTarget = 'NONE';
      }
    } else if (qtyBoq > 0 && qtyKeluar >= qtyBoq - 0.001) {
      smartStatus = 'TERPAKAI_PENUH';
      smartStatusLabel = 'Terpakai Penuh (100%)';
      smartActionLabel = 'Tuntas';
      smartActionTarget = 'NONE';
    } else if (qtyKeluar > 0) {
      smartStatus = 'SEDANG_DIPAKAI';
      smartStatusLabel = `Terpakai Sebagian (${usagePct.toFixed(0)}%)`;
      smartActionLabel =
        qtyMasuk > qtyKeluar
          ? 'Keluarkan / Pakai'
          : isClientSupplied
          ? 'Catat Terima'
          : ENABLE_PROCUREMENT_MODULE
          ? 'Tambah PO'
          : 'Catat Masuk';
      smartActionTarget =
        qtyMasuk > qtyKeluar || isClientSupplied || !ENABLE_PROCUREMENT_MODULE ? 'WAREHOUSE' : 'PROCUREMENT';
    } else if (qtyMasuk > 0) {
      smartStatus = 'SIAP_PAKAI';
      smartStatusLabel = 'Di Gudang — Belum Dipakai';
      smartActionLabel = 'Keluarkan / Pakai';
      smartActionTarget = 'WAREHOUSE';
    } else if (isClientSupplied) {
      smartStatus = 'JATAH_KLIEN';
      smartStatusLabel = 'Belum Masuk (Jatah Klien)';
      smartActionLabel = 'Catat Terima';
      smartActionTarget = 'WAREHOUSE';
    } else if (qtyPo > 0) {
      smartStatus = 'MENUNGGU_KIRIM';
      smartStatusLabel = ENABLE_PROCUREMENT_MODULE ? 'Sudah PO — Menunggu Kirim' : 'Menunggu Pengiriman';
      smartActionLabel = 'Catat Masuk';
      smartActionTarget = 'WAREHOUSE';
    }

    return {
      id: m.id,
      kode_boq: m.kode_boq || '-',
      nama_barang: m.nama_barang,
      satuan: m.satuan || '-',
      qty_boq: qtyBoq,
      harga_satuan: hargaSatuan,
      budget_rp: budgetRp,
      is_stock_item: isStockItem,
      item_kind: isStockItem ? 'MATERIAL' : 'JASA',
      is_client_supplied: isClientSupplied,
      qty_po: round2(qtyPo),
      qty_masuk: round2(qtyMasuk),
      qty_keluar: round2(qtyKeluar),
      usage_pct: usagePct,
      smart_status: smartStatus,
      smart_status_label: smartStatusLabel,
      smart_action_label: smartActionLabel,
      smart_action_target: smartActionTarget,
    };
  });
}

export interface BoqBaselineDriftSummary {
  boqTotalRp: number;
  scheduleTotalRp: number;
  diffRp: number;
  diffPct: number;
  matchedWbsCount: number;
  hasSignificantDrift: boolean;
}

export function evaluateBoqBaselineDrift(
  schedule: ProjectSchedule,
  materials: ItemBarang[]
): BoqBaselineDriftSummary {
  const boqTotalRp = Math.round(
    materials.reduce((s, m) => s + Math.max(0, Number(m.qty_boq || 0)) * Math.max(0, Number(m.harga_satuan || 0)), 0)
  );
  const scheduleTotalRp = Math.round(
    schedule.items.reduce((s, it) => s + Math.max(0, Number(it.budget_rp || 0)), 0) ||
      Number(schedule.total_budget_rp || 0)
  );
  const diffRp = boqTotalRp - scheduleTotalRp;
  const diffPct = scheduleTotalRp > 0 ? round2((diffRp / scheduleTotalRp) * 100) : boqTotalRp > 0 ? 100 : 0;

  let matchedWbsCount = 0;
  for (const it of schedule.items) {
    if (matchBoqItemsToWbs(it.wbs_code, materials).length > 0) matchedWbsCount++;
  }

  return {
    boqTotalRp,
    scheduleTotalRp,
    diffRp,
    diffPct,
    matchedWbsCount,
    hasSignificantDrift:
      boqTotalRp > 0 && matchedWbsCount > 0 && Math.abs(diffRp) >= 1000 && Math.abs(diffPct) >= 0.5,
  };
}

/**
 * Menyelaraskan nilai biaya & bobot WBS Kurva "S" dengan BOQ-AllItem terbaru (100% akurat & menormalisasi total bobot = 100%).
 * Tidak mengubah actual_pct yang sudah dikonfirmasi lapangan; menaikkan nomor revisi jadwal secara rapi.
 */
export function recalculateScheduleWeightsFromBoq(
  schedule: ProjectSchedule,
  materials: ItemBarang[],
  asOfDate: string = getLocalDateIso()
): Omit<ProjectSchedule, 'id' | 'project_id' | 'workspace_id' | 'created_at' | 'updated_at'> {
  const matchedMaterialIds = new Set<string>();
  const existingBudgets = schedule.items.map((it) => {
    const matched = matchBoqItemsToWbs(it.wbs_code, materials);
    for (const m of matched) matchedMaterialIds.add(m.id);
    const matchedSum = Math.round(
      matched.reduce((s, m) => s + Math.max(0, Number(m.qty_boq || 0)) * Math.max(0, Number(m.harga_satuan || 0)), 0)
    );
    return matchedSum > 0 ? matchedSum : Math.max(0, Number(it.budget_rp || 0));
  });

  // Deteksi item BOQ baru (misal Addendum VO) yang belum tercakup WBS mana pun agar tidak hilang saat sinkronisasi
  const totalWeeks = Math.max(1, schedule.total_weeks || schedule.week_dates.length || 12);
  const startDate = schedule.week_dates[0]?.date || schedule.start_date;
  const rawElapsed = diffDaysIso(startDate, asOfDate);
  const currentWeek = rawElapsed < 0 ? 1 : Math.min(totalWeeks, Math.floor(rawElapsed / 7) + 1);

  const addendumGroups = new Map<
    string,
    { wbsCode: string; divisionCode: string; name: string; budgetRp: number }
  >();
  for (const m of materials) {
    if (matchedMaterialIds.has(m.id)) continue;
    const itemBudget = Math.max(0, Number(m.qty_boq || 0)) * Math.max(0, Number(m.harga_satuan || 0));
    if (itemBudget <= 0) continue;
    const rawCode = (m.kode_boq || '').trim();
    const parts = normalizeWbsTokens(rawCode);
    const wbsCode =
      parts.length >= 3
        ? parts.slice(0, 3).join('.')
        : parts.length >= 2
        ? parts.slice(0, 2).join('.')
        : parts[0] || 'ADD.VO';
    const key = wbsCode.toUpperCase();
    const existing = addendumGroups.get(key);
    if (existing) {
      existing.budgetRp += itemBudget;
    } else {
      addendumGroups.set(key, {
        wbsCode,
        divisionCode: (m.kategori || 'ADDENDUM VO').trim(),
        name: m.kategori && m.kategori !== 'UMUM' ? m.kategori : m.nama_barang,
        budgetRp: itemBudget,
      });
    }
  }

  const combinedItems: Array<{ item: ProjectScheduleItem; budget: number }> = schedule.items.map(
    (it, idx) => ({ item: it, budget: existingBudgets[idx] })
  );

  let addIdx = 1;
  for (const grp of addendumGroups.values()) {
    const startW = Math.max(1, Math.min(totalWeeks, currentWeek));
    const endW = totalWeeks;
    combinedItems.push({
      item: {
        id: `addendum-wbs-${Date.now()}-${addIdx++}`,
        wbs_code: grp.wbsCode,
        division_code: grp.divisionCode,
        name: grp.name,
        budget_rp: Math.round(grp.budgetRp),
        weight_pct: 0,
        weekly_weights: {},
        start_week: startW,
        end_week: endW,
        is_time_based: detectIsTimeBased(grp.wbsCode, grp.name, grp.divisionCode),
        actual_pct: 0,
      },
      budget: Math.round(grp.budgetRp),
    });
  }

  const newTotalBudget = combinedItems.reduce((s, x) => s + x.budget, 0);
  const safeTotal = newTotalBudget > 0 ? newTotalBudget : 1;

  const newItems: ProjectScheduleItem[] = combinedItems.map(({ item: it, budget: newBudget }) => {
    const newWeight = round2((newBudget / safeTotal) * 100);
    const oldWeightSum = Object.values(it.weekly_weights || {}).reduce((s, v) => s + Number(v || 0), 0);
    const scale = oldWeightSum > 0 ? newWeight / oldWeightSum : 0;
    const nextWeekly: Record<string, number> = {};

    if (oldWeightSum > 0) {
      for (const [wk, val] of Object.entries(it.weekly_weights || {})) {
        nextWeekly[wk] = round2(Number(val || 0) * scale);
      }
    } else {
      const span = Math.max(1, it.end_week - it.start_week + 1);
      const perWeek = round2(newWeight / span);
      for (let w = it.start_week; w <= it.end_week; w++) {
        nextWeekly[`M${w}`] = perWeek;
      }
    }

    return {
      ...it,
      budget_rp: newBudget,
      weight_pct: newWeight,
      weekly_weights: nextWeekly,
    };
  });

  // Koreksi pembulatan pada pos terbesar agar total bobot & total kurva mingguan tepat 100.00%
  if (newItems.length > 0 && newTotalBudget > 0) {
    const wSum = round2(newItems.reduce((s, it) => s + it.weight_pct, 0));
    const delta = round2(100 - wSum);
    if (Math.abs(delta) > 0 && Math.abs(delta) <= 0.5) {
      let maxIdx = 0;
      for (let i = 1; i < newItems.length; i++) {
        if (newItems[i].budget_rp > newItems[maxIdx].budget_rp) maxIdx = i;
      }
      newItems[maxIdx].weight_pct = round2(newItems[maxIdx].weight_pct + delta);
      const wkKeys = Object.keys(newItems[maxIdx].weekly_weights || {});
      if (wkKeys.length > 0) {
        const lastWk = wkKeys[wkKeys.length - 1];
        newItems[maxIdx].weekly_weights[lastWk] = round2(
          Number(newItems[maxIdx].weekly_weights[lastWk] || 0) + delta
        );
      }
    }
  }

  const revNum = Number(String(schedule.revision || '0').replace(/[^0-9]/g, ''));
  const nextRevision = Number.isFinite(revNum) ? String(revNum + 1) : `${schedule.revision || '0'}.1`;

  return {
    title: schedule.title,
    work_name: schedule.work_name,
    location: schedule.location,
    boq_ref: schedule.boq_ref,
    contractor_name: schedule.contractor_name,
    revision: nextRevision,
    start_date: schedule.start_date,
    total_weeks: schedule.total_weeks,
    retention_days: schedule.retention_days,
    retention_date: schedule.retention_date ?? null,
    total_budget_rp: newTotalBudget,
    week_dates: schedule.week_dates,
    items: newItems,
  };
}

export interface EarnedValueMetrics {
  bacRp: number; // Budget at Completion (Total Nilai Kontrak/BOQ)
  pvRp: number; // Planned Value (Rencana Kurva S x BAC)
  evRp: number; // Earned Value (Realisasi Fisik x BAC)
  acRp: number; // Actual Cost (Kas Keluar Riil di Mutasi Kas)
  costVarianceRp: number; // EV - AC (positif = hemat/untung berjalan)
  cpi: number | null; // EV / AC (>= 1 efisien)
  spi: number | null; // EV / PV (>= 1 tepat/lebih cepat)
  status: 'BELUM_ADA_KAS' | 'EFISIEN' | 'WASPADA_BIAYA' | 'PEMBENGKAKAN';
  statusLabel: string;
}

export function evaluateEarnedValueMetrics(
  schedule: ProjectSchedule,
  evaluation: ScheduleEvaluation,
  cashTransactions: MutasiKas[]
): EarnedValueMetrics {
  const bacRp = Math.round(
    schedule.items.reduce((s, it) => s + Math.max(0, Number(it.budget_rp || 0)), 0) ||
      Number(schedule.total_budget_rp || 0)
  );
  const pvRp = Math.round((evaluation.plannedCumPct / 100) * bacRp);
  const evRp = Math.round((evaluation.actualCumPct / 100) * bacRp);

  const activeCash = cashTransactions.filter((tx) => !isCashRowExcluded(tx));
  // Hitung biaya riil proyek kontraktor (abaikan Talangan Klien yang ditagih balik, kurangi Pengembalian Panjar)
  const grossProjectOut = activeCash
    .filter(
      (tx) =>
        tx.jenis === 'KELUAR' &&
        tx.beban_biaya !== 'KLIEN' &&
        tx.kategori_keperluan !== 'Talangan Klien'
    )
    .reduce((s, tx) => s + Math.max(0, Number(tx.jumlah_rp || 0)), 0);
  const returnedPanjar = activeCash
    .filter((tx) => tx.jenis === 'MASUK' && tx.kategori_keperluan === 'Pengembalian Panjar')
    .reduce((s, tx) => s + Math.max(0, Number(tx.jumlah_rp || 0)), 0);
  const acRp = Math.max(0, Math.round(grossProjectOut - returnedPanjar));

  const costVarianceRp = evRp - acRp;
  const cpi = acRp > 0 ? round2(evRp / acRp) : null;
  const spi = pvRp > 0 ? round2(evRp / pvRp) : null;

  let status: EarnedValueMetrics['status'] = 'BELUM_ADA_KAS';
  let statusLabel = 'Belum Ada Kas Keluar';

  if (acRp > 0) {
    if (cpi !== null && cpi >= 1.0) {
      status = 'EFISIEN';
      statusLabel = 'Biaya Efisien (Untung Berjalan)';
    } else if (cpi !== null && cpi >= 0.85) {
      status = 'WASPADA_BIAYA';
      statusLabel = 'Waspada Efisiensi Biaya';
    } else {
      status = 'PEMBENGKAKAN';
      statusLabel = 'Indikasi Pembengkakan Biaya';
    }
  }

  return {
    bacRp,
    pvRp,
    evRp,
    acRp,
    costVarianceRp,
    cpi,
    spi,
    status,
    statusLabel,
  };
}

export interface ProgressMaterialGuardrail {
  hasWarning: boolean;
  gapPct: number;
  message: string;
}

export function evaluateProgressMaterialGuardrail(
  item: ProjectScheduleItem,
  suggestion?: WbsProgressSuggestion
): ProgressMaterialGuardrail {
  if (
    item.is_time_based ||
    !suggestion ||
    suggestion.matchedBoqCount === 0 ||
    suggestion.basis === 'HARI_KALENDER'
  ) {
    return { hasWarning: false, gapPct: 0, message: '' };
  }

  const actual = Number(item.actual_pct || 0);
  const materialPct =
    suggestion.basis === 'GUDANG_KELUAR' ? Number(suggestion.suggestedPct || 0) : 0;
  const gapPct = round2(actual - materialPct);

  if (actual >= 25 && gapPct >= 30) {
    return {
      hasWarning: true,
      gapPct,
      message: `Klaim fisik ${actual.toFixed(0)}% jauh di atas pemakaian material BOQ (${materialPct.toFixed(0)}%). Pastikan mutasi keluar gudang sudah dicatat.`,
    };
  }

  return { hasWarning: false, gapPct: 0, message: '' };
}

// ============================================================================
// 5. Indikasi Auto-Live Gudang (Garis Putus-Putus Ungu) & Detektor "Hijau Semu"
// ============================================================================

export interface AutoLiveCurvePoint {
  week: number;
  label: string;
  autoLiveCumPct: number | null;
}

export interface AutoLiveScheduleSummary {
  autoLiveCumPct: number;
  points: AutoLiveCurvePoint[];
  nonBoqVoCount: number;
}

export interface NonBoqVoSummaryItem {
  txId: string;
  tanggal: string;
  barangId: string;
  namaBarang: string;
  jumlah: number;
  satuan: string;
  purpose: string;
  unitPriceEst: number;
  estimatedValueRp: number;
}

/**
 * Mengekstrak daftar transaksi pemakaian Non-BOQ yang sifatnya Pekerjaan Tambah (VO / Tagih Klien).
 * Aman untuk POV Klien maupun Kontraktor karena selalu mengabaikan transaksi BEBAN_KONTRAKTOR dan dokumen batal.
 */
export function extractNonBoqVoItems(
  transactions: MutasiBarang[],
  materials: ItemBarang[]
): NonBoqVoSummaryItem[] {
  const matById = new Map<string, ItemBarang>();
  for (const m of materials || []) matById.set(m.id, m);

  return (transactions || [])
    .filter(
      (tx) =>
        !EXCLUDED_TX_STATUSES.has(String(tx.status_dokumen || '').toUpperCase()) &&
        tx.jenis === 'KELUAR' &&
        Boolean(tx.is_non_boq) &&
        tx.non_boq_billing_type === 'TAGIH_KLIEN'
    )
    .map((tx) => {
      const mat = matById.get(tx.barang_id);
      const qty = Math.max(0, Number(tx.jumlah || 0));
      const unitPriceEst = Math.max(
        0,
        Number(tx.harga_satuan_beli || 0) || Number(mat?.harga_satuan || 0)
      );
      return {
        txId: tx.id,
        tanggal: (tx.tanggal || '').slice(0, 10) || '-',
        barangId: tx.barang_id || '',
        namaBarang: tx.nama_barang || mat?.nama_barang || 'Material Non-BOQ',
        jumlah: round2(qty),
        satuan: tx.satuan || mat?.satuan || 'Unit',
        purpose: (tx.tujuan_keperluan || tx.purpose || tx.catatan || 'Pekerjaan Tambah (VO)').trim(),
        unitPriceEst: Math.round(unitPriceEst),
        estimatedValueRp: Math.round(qty * unitPriceEst),
      };
    })
    .sort((a, b) => b.tanggal.localeCompare(a.tanggal));
}

export function evaluateAutoLiveCurve(
  schedule: ProjectSchedule,
  materials: ItemBarang[],
  transactions: MutasiBarang[],
  asOfDate: string = getLocalDateIso()
): AutoLiveScheduleSummary {
  const activeTx = (transactions || []).filter(
    (tx) => !EXCLUDED_TX_STATUSES.has(String(tx.status_dokumen || '').toUpperCase())
  );

  const nonBoqVoCount = activeTx.filter(
    (tx) => tx.jenis === 'KELUAR' && tx.is_non_boq && tx.non_boq_billing_type === 'TAGIH_KLIEN'
  ).length;

  const computeWeightedAtDate = (cutoffIso: string, isCurrentPoint: boolean): number => {
    const txUntil = activeTx.filter((tx) => {
      const d = tx.tanggal ? extractLocalDateFromIso(tx.tanggal) : '';
      return !d || d <= cutoffIso;
    });
    let total = 0;
    for (const item of schedule.items) {
      const sug = computeSuggestedActualPct(item, materials, txUntil, cutoffIso, schedule);
      const effectivePct =
        sug.basis === 'GUDANG_KELUAR' || sug.basis === 'HARI_KALENDER'
          ? sug.suggestedPct
          : isCurrentPoint
          ? Number(item.actual_pct || 0)
          : 0;
      total += (Math.max(0, Math.min(100, effectivePct)) / 100) * Number(item.weight_pct || 0);
    }
    return Math.min(100, round2(total));
  };

  const autoLiveCumPct = computeWeightedAtDate(asOfDate, true);
  const startDate = schedule.week_dates[0]?.date || schedule.start_date;
  const totalWeeks = Math.max(1, schedule.total_weeks || schedule.week_dates.length || 12);
  const rawElapsed = diffDaysIso(startDate, asOfDate);
  const currentWeek = rawElapsed < 0 ? 0 : Math.min(totalWeeks, Math.floor(rawElapsed / 7) + 1);

  const points: AutoLiveCurvePoint[] = (schedule.week_dates || []).map((w) => {
    if (w.week > currentWeek) {
      return { week: w.week, label: w.label, autoLiveCumPct: null };
    }
    const cutoff = w.week === currentWeek ? asOfDate : addDaysToIso(w.date, 6);
    return {
      week: w.week,
      label: w.label,
      autoLiveCumPct:
        w.week === currentWeek ? autoLiveCumPct : computeWeightedAtDate(cutoff, false),
    };
  });

  return { autoLiveCumPct, points, nonBoqVoCount };
}

export type WbsSequenceTag = 'AHEAD' | 'OVERDUE' | 'ON_TRACK';

export interface OutOfSequenceSummary {
  onScheduleWeightedPct: number;
  aheadWeightedPct: number;
  overdueItems: ProjectScheduleItem[];
  aheadItems: ProjectScheduleItem[];
  isFalseGreen: boolean;
  bannerMessage: string;
  itemTagById: Record<string, WbsSequenceTag>;
}

/**
 * Detektor "Hijau Semu" (Out-of-Sequence Progress):
 * Memisahkan kontribusi progres dari pos yang memang terjadwal s.d. minggu ini (Tepat Jadwal)
 * vs pos yang jadwalnya baru di minggu mendatang (Dikerjakan Duluan), serta menandai pos wajib yang tertinggal.
 */
export function evaluateOutOfSequenceStatus(
  schedule: ProjectSchedule,
  evaluation: ScheduleEvaluation
): OutOfSequenceSummary {
  const curWeek = evaluation.currentWeek;
  let onScheduleWeighted = 0;
  let aheadWeighted = 0;
  const overdueItems: ProjectScheduleItem[] = [];
  const aheadItems: ProjectScheduleItem[] = [];
  const itemTagById: Record<string, WbsSequenceTag> = {};

  for (const item of schedule.items) {
    const actual = Math.max(0, Math.min(100, Number(item.actual_pct || 0)));
    const weighted = (actual / 100) * Number(item.weight_pct || 0);

    if (item.start_week > curWeek) {
      // Jadwalnya baru di minggu mendatang (termasuk saat proyek masih Pra-Mulai / curWeek === 0)
      aheadWeighted += weighted;
      if (actual > 0) {
        aheadItems.push(item);
        itemTagById[item.id] = 'AHEAD';
      } else {
        itemTagById[item.id] = 'ON_TRACK';
      }
    } else {
      onScheduleWeighted += weighted;
      // Cek apakah pos yang sudah jatuh tempo tertinggal signifikan
      if (curWeek > 0 && item.end_week < curWeek && actual < 95) {
        overdueItems.push(item);
        itemTagById[item.id] = 'OVERDUE';
      } else if (curWeek > 0 && item.start_week <= curWeek && item.end_week >= curWeek) {
        const span = Math.max(1, item.end_week - item.start_week + 1);
        const weeksPassed = curWeek - item.start_week + 1;
        const expectedMin = Math.min(100, (weeksPassed / span) * 100);
        if (expectedMin >= 40 && actual < expectedMin - 25) {
          overdueItems.push(item);
          itemTagById[item.id] = 'OVERDUE';
        } else {
          itemTagById[item.id] = 'ON_TRACK';
        }
      } else {
        itemTagById[item.id] = 'ON_TRACK';
      }
    }
  }

  const onScheduleWeightedPct = round2(onScheduleWeighted);
  const aheadWeightedPct = round2(aheadWeighted);
  const isFalseGreen =
    evaluation.deviationPct >= 0 && overdueItems.length > 0 && aheadWeightedPct > 0;

  let bannerMessage = '';
  if (isFalseGreen) {
    bannerMessage = `Hijau Semu (+${evaluation.deviationPct.toFixed(1)}% total, tapi ${overdueItems.length} pos wajib M1–M${curWeek} masih tertinggal karena tertutup progres pekerjaan yang dikerjakan duluan).`;
  } else if (aheadItems.length > 0) {
    bannerMessage = `${aheadItems.length} pos dikerjakan mendahului jadwal (+${aheadWeightedPct.toFixed(1)}% bobot dari jadwal minggu mendatang).`;
  }

  return {
    onScheduleWeightedPct,
    aheadWeightedPct,
    overdueItems,
    aheadItems,
    isFalseGreen,
    bannerMessage,
    itemTagById,
  };
}

export interface DailyReportScheduleSyncItemDelta {
  wbsId: string;
  wbsCode: string;
  wbsName: string;
  previousActualPct: number;
  proposedActualPct: number;
  weightPct: number;
}

export interface DailyReportScheduleSyncPreview {
  currentCumPct: number;
  projectedCumPct: number;
  deltaCumPct: number;
  matchedWbsCount: number;
  deltas: DailyReportScheduleSyncItemDelta[];
  updatedItems: ProjectScheduleItem[];
}

/**
 * Jalur Tambahan Smart-Suggestion (1-Klik Pengawas/Manajer):
 * Menghitung pratinjau sinkronisasi progres pekerjaan dari Laporan Progres Harian
 * yang sudah diperiksa/disetujui (DIPERIKSA / DISETUJUI / MENGETAHUI) ke % Realisasi WBS Kurva "S".
 * - Hanya menaikkan progres (tidak pernah menurunkan actual_pct yang sudah lebih tinggi).
 * - Proporsional terhadap bobot pos BOQ di dalam WBS agar 1 item kecil tidak melompatkan WBS ke 100%.
 * - Mengembalikan null jika laporan belum diperiksa, dibatalkan, tidak ada WBS cocok, atau sudah sinkron.
 */
export function computeDailyReportScheduleSyncPreview(
  report: DailyProgressReport,
  schedule: ProjectSchedule | null | undefined,
  boqItems: ItemBarang[]
): DailyReportScheduleSyncPreview | null {
  if (!schedule || !Array.isArray(schedule.items) || schedule.items.length === 0) return null;
  if (report.is_batal || report.status_dokumen === 'BATAL' || report.status_dokumen === 'DIGANTI') {
    return null;
  }

  const workItems = report.work_items || [];
  if (workItems.length === 0) return null;

  // Petakan tiap boq_item_id & kode_boq yang dilaporkan ke persentase progres tertingginya
  const pctByBoqId = new Map<string, number>();
  const pctByBoqCode = new Map<string, number>();

  for (const w of workItems) {
    const workPct = Math.max(
      0,
      Math.min(100, Number(w.progress_persen ?? (w.status === 'SELESAI' ? 100 : 0)) || 0)
    );
    if (workPct <= 0) continue;

    if (Array.isArray(w.boq_links) && w.boq_links.length > 0) {
      for (const link of w.boq_links) {
        if (link.boq_item_id) {
          pctByBoqId.set(link.boq_item_id, Math.max(pctByBoqId.get(link.boq_item_id) || 0, workPct));
        }
        const normCode = (link.kode_boq || '').trim().toUpperCase();
        if (normCode) {
          pctByBoqCode.set(normCode, Math.max(pctByBoqCode.get(normCode) || 0, workPct));
        }
      }
    } else {
      if (w.boq_item_id) {
        pctByBoqId.set(w.boq_item_id, Math.max(pctByBoqId.get(w.boq_item_id) || 0, workPct));
      }
      const rawCodes = (w.kode_boq || '')
        .split(',')
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean);
      for (const code of rawCodes) {
        pctByBoqCode.set(code, Math.max(pctByBoqCode.get(code) || 0, workPct));
      }
    }
  }

  if (pctByBoqId.size === 0 && pctByBoqCode.size === 0) return null;

  const deltas: DailyReportScheduleSyncItemDelta[] = [];
  let currentCum = 0;
  let projectedCum = 0;

  const updatedItems: ProjectScheduleItem[] = schedule.items.map((wbs) => {
    const prevActual = Math.max(0, Math.min(100, Number(wbs.actual_pct || 0)));
    const weight = Math.max(0, Number(wbs.weight_pct || 0));
    currentCum += (prevActual / 100) * weight;

    const matchedBoq = matchBoqItemsToWbs(wbs.wbs_code, boqItems);
    let proposedFromReport = 0;

    if (matchedBoq.length > 0) {
      const values = matchedBoq.map((b) => Math.max(0, Number(b.qty_boq || 0) * Number(b.harga_satuan || 0)));
      const totalVal = values.reduce((s, v) => s + v, 0);
      let coveredWeightedPct = 0;

      for (let i = 0; i < matchedBoq.length; i++) {
        const b = matchedBoq[i];
        const share = totalVal > 0 ? values[i] / totalVal : 1 / matchedBoq.length;
        const reportedPct = Math.max(
          pctByBoqId.get(b.id) || 0,
          pctByBoqCode.get((b.kode_boq || '').trim().toUpperCase()) || 0
        );
        coveredWeightedPct += share * reportedPct;
      }
      proposedFromReport = round2(Math.min(100, coveredWeightedPct));
    } else {
      // Fallback pencocokan langsung kode WBS jika WBS belum memiliki sub-item BOQ
      const directCodePct = pctByBoqCode.get((wbs.wbs_code || '').trim().toUpperCase()) || 0;
      proposedFromReport = round2(Math.min(100, directCodePct));
    }

    const nextActual = Math.max(prevActual, proposedFromReport);
    projectedCum += (nextActual / 100) * weight;

    if (nextActual > prevActual + 0.05) {
      deltas.push({
        wbsId: wbs.id,
        wbsCode: wbs.wbs_code,
        wbsName: wbs.name,
        previousActualPct: round2(prevActual),
        proposedActualPct: round2(nextActual),
        weightPct: round2(weight),
      });
      return { ...wbs, actual_pct: round2(nextActual) };
    }

    return wbs;
  });

  const currentCumPct = round2(Math.min(100, currentCum));
  const projectedCumPct = round2(Math.min(100, projectedCum));
  const deltaCumPct = round2(projectedCumPct - currentCumPct);

  if (deltas.length === 0 || deltaCumPct <= 0.01) return null;

  return {
    currentCumPct,
    projectedCumPct,
    deltaCumPct,
    matchedWbsCount: deltas.length,
    deltas,
    updatedItems,
  };
}

export type AutoDailyReportMode = 'HYBRID_GUDANG_DAN_PLAN' | 'IKUTI_KURVA_S_PLAN';

export interface AutoDailyWorkSuggestionResult {
  workItems: DailyWorkItem[];
  plannedCumPct: number;
  suggestedActualCumPct: number;
  activeWbsCount: number;
  modeUsed: AutoDailyReportMode;
  summaryText: string;
  updatedScheduleItems: ProjectScheduleItem[];
}

/**
 * Mengisi otomatis daftar pekerjaan & persentase progres Laporan Harian berdasarkan
 * Kurva "S" Rencana + realisasi Gudang + Jasa/Upah BOQ agar pengawas tidak perlu input manual tiap hari.
 */
export function buildAutoDailyReportFromSchedule(params: {
  schedule: ProjectSchedule | null | undefined;
  boqItems: ItemBarang[];
  stockMutations: MutasiBarang[];
  reportDate: string;
  mode?: AutoDailyReportMode;
}): AutoDailyWorkSuggestionResult {
  const {
    schedule,
    boqItems,
    stockMutations,
    reportDate,
    mode = 'HYBRID_GUDANG_DAN_PLAN',
  } = params;

  if (!schedule || !Array.isArray(schedule.items) || schedule.items.length === 0) {
    return {
      workItems: [],
      plannedCumPct: 0,
      suggestedActualCumPct: 0,
      activeWbsCount: 0,
      modeUsed: mode,
      summaryText: '',
      updatedScheduleItems: [],
    };
  }

  const cleanDate = (reportDate || getLocalDateIso()).slice(0, 10);
  const startDate = schedule.week_dates?.[0]?.date || schedule.start_date;
  const totalWeeks = Math.max(1, schedule.total_weeks || schedule.week_dates?.length || 12);
  const rawElapsed = diffDaysIso(startDate, cleanDate);
  const currentWeek =
    rawElapsed < 0 ? 0 : Math.min(totalWeeks, Math.floor(Math.max(0, rawElapsed) / 7) + 1);

  const activeTxUpToDate = (stockMutations || []).filter((tx) => {
    if (EXCLUDED_TX_STATUSES.has(String(tx.status_dokumen || '').toUpperCase())) return false;
    const d = tx.tanggal ? extractLocalDateFromIso(tx.tanggal) : '';
    return !d || d <= cleanDate;
  });

  const evalSummary = evaluateScheduleProgress(schedule, [], [], cleanDate);
  const workItems: DailyWorkItem[] = [];
  let suggestedCum = 0;

  const updatedScheduleItems: ProjectScheduleItem[] = schedule.items.map((wbs) => {
    const prevActual = Math.max(0, Math.min(100, Number(wbs.actual_pct || 0)));
    const matchedBoq = matchBoqItemsToWbs(wbs.wbs_code, boqItems);
    const hasNonStockOnly =
      matchedBoq.length > 0 && matchedBoq.every((b) => b.is_stock_item === false);
    const isServiceOrTimeWbs = Boolean(wbs.is_time_based) || hasNonStockOnly;

    const plannedWbsPct = computeWbsPlannedPctAtDate(wbs, schedule, cleanDate);
    const sug = computeSuggestedActualPct(wbs, boqItems, activeTxUpToDate, cleanDate, schedule);

    // Cek apakah ada mutasi KELUAR persis di tanggal laporan untuk WBS ini
    const matchedIds = new Set(matchedBoq.map((b) => b.id));
    const hasOutOnReportDate = activeTxUpToDate.some(
      (tx) =>
        tx.jenis === 'KELUAR' &&
        !tx.is_non_boq &&
        (tx.tanggal ? extractLocalDateFromIso(tx.tanggal) : '') === cleanDate &&
        tx.barang_id &&
        matchedIds.has(tx.barang_id)
    );

    let proposedPct = prevActual;
    if (mode === 'IKUTI_KURVA_S_PLAN') {
      proposedPct = Math.max(prevActual, plannedWbsPct);
    } else if (isServiceOrTimeWbs) {
      proposedPct = Math.max(prevActual, plannedWbsPct > 0 ? plannedWbsPct : sug.suggestedPct);
    } else if (sug.basis === 'GUDANG_KELUAR') {
      proposedPct = Math.max(prevActual, sug.suggestedPct);
    } else if (currentWeek > 0 && wbs.start_week <= currentWeek && plannedWbsPct > 0 && prevActual === 0) {
      // Sub-divisi dijadwalkan aktif di Kurva S Plan minggu berjalan namun belum ada keluar gudang:
      // tetap tarik sebagai pekerjaan aktif dengan progres rencana agar tidak nol saat dibuat otomatis
      proposedPct = plannedWbsPct;
    }

    proposedPct = round2(Math.max(0, Math.min(100, proposedPct)));
    suggestedCum += (proposedPct / 100) * Number(wbs.weight_pct || 0);

    const isStartedInSchedule = currentWeek > 0 && wbs.start_week <= currentWeek;
    const isActiveThisPeriod =
      (isStartedInSchedule && (prevActual < 100 || (wbs.end_week >= currentWeek))) ||
      hasOutOnReportDate ||
      (proposedPct > 0 && proposedPct < 100);

    if (isActiveThisPeriod && (plannedWbsPct > 0 || proposedPct > 0 || hasOutOnReportDate)) {
      const boqLinks: DailyWorkBoqLink[] = matchedBoq.map((b) => ({
        boq_item_id: b.id,
        kode_boq: b.kode_boq || '',
        nama_barang: b.nama_barang,
      }));
      const status: DailyWorkItem['status'] =
        proposedPct >= 99.9 ? 'SELESAI' : proposedPct > 0 || isStartedInSchedule ? 'BERJALAN' : 'TERTUNDA';

      const basisDesc = isServiceOrTimeWbs
        ? 'Progres otomatis Jasa/Operasional sesuai Kurva S Plan'
        : hasOutOnReportDate || sug.basis === 'GUDANG_KELUAR'
        ? 'Otomatis gabungan Kurva S Plan & Mutasi Gudang'
        : 'Otomatis mengacu target Kurva S Plan';

      workItems.push({
        id: `auto-wbs-${wbs.wbs_code.replace(/[^A-Za-z0-9]/g, '')}`,
        area_zona: wbs.division_code || 'Area Proyek',
        uraian_pekerjaan: `${wbs.wbs_code} - ${wbs.name}`,
        target_rencana: `Target Kurva S s.d. ${cleanDate}: ${plannedWbsPct.toFixed(1)}% (Bobot ${Number(wbs.weight_pct || 0).toFixed(2)}%)`,
        realisasi_volume: proposedPct,
        satuan: '%',
        progress_persen: proposedPct,
        status,
        boq_item_id: boqLinks[0]?.boq_item_id || null,
        kode_boq: boqLinks.map((l) => l.kode_boq).filter(Boolean).join(', ') || wbs.wbs_code,
        boq_links: boqLinks.length > 0 ? boqLinks : undefined,
        catatan: basisDesc,
      });
    }

    return {
      ...wbs,
      actual_pct: proposedPct,
    };
  });

  const suggestedActualCumPct = round2(Math.min(100, suggestedCum));
  const summaryText =
    workItems.length > 0
      ? `Laporan harian ${cleanDate} disusun otomatis mengacu Kurva S Rencana (${evalSummary.plannedCumPct.toFixed(2)}%) & pemakaian gudang lapangan; realisasi kumulatif tercatat ${suggestedActualCumPct.toFixed(2)}% pada ${workItems.length} sub-divisi pekerjaan aktif.`
      : '';

  return {
    workItems,
    plannedCumPct: evalSummary.plannedCumPct,
    suggestedActualCumPct,
    activeWbsCount: workItems.length,
    modeUsed: mode,
    summaryText,
    updatedScheduleItems,
  };
}

// ============================================================================
// Hirarki Koreksi Pihak Lebih Tinggi, Patokan Setengah-Kolom Plan Schedule,
// Autocomplete QA&S Sub-Divisi BOQ, & Mitigasi Adil Kontraktor vs Klien
// ============================================================================

const ROLE_HIERARCHY_RANK: Record<ImpersonateRole, number> = {
  'Viewer/Pengamat': 0,
  Clerk: 1,
  Foreman: 2,
  'Spv.': 3,
  'Dept. Manager': 4,
  'KTT/Proj. Manager': 5,
  'CEO/Direktur': 6,
};

export function getRoleHierarchyRank(role?: ImpersonateRole | string | null): number {
  if (!role) return 1;
  if (role in ROLE_HIERARCHY_RANK) {
    return ROLE_HIERARCHY_RANK[role as ImpersonateRole];
  }
  if (/viewer|pengamat|observer/i.test(role)) return 0;
  if (/ceo|direktur/i.test(role)) return 6;
  if (/ktt|proj/i.test(role)) return 5;
  if (/dept/i.test(role)) return 4;
  if (/spv|supervisor/i.test(role)) return 3;
  if (/foreman/i.test(role)) return 2;
  return 1;
}

export interface ReportCorrectionAccess {
  actorRank: number;
  effectiveLockRank: number;
  lockedByRole?: ImpersonateRole;
  canEdit: boolean;
  isHigherCorrection: boolean;
  canClientReview: boolean;
  lockedReason?: string;
}

export function evaluateReportCorrectionAccess(
  actorRole: ImpersonateRole,
  report: Pick<DailyProgressReport, 'is_batal' | 'review_meta' | 'status_dokumen'> | null | undefined
): ReportCorrectionAccess {
  const actorRank = getRoleHierarchyRank(actorRole);
  if (report?.is_batal) {
    return {
      actorRank,
      effectiveLockRank: 99,
      canEdit: false,
      isHigherCorrection: false,
      canClientReview: false,
      lockedReason: 'Laporan ini sudah dibatalkan.',
    };
  }

  if (actorRank === 0) {
    return {
      actorRank: 0,
      effectiveLockRank: 0,
      canEdit: false,
      isHigherCorrection: false,
      canClientReview: true,
    };
  }

  const fallbackAuthorRank = report?.status_dokumen === 'MENGETAHUI' ? 5 : 1;
  const authorRank = report?.review_meta?.author_rank || fallbackAuthorRank;
  const correctedRank = report?.review_meta?.corrected_by_rank || 0;
  const effectiveLockRank = Math.max(authorRank, correctedRank);
  const lockedByRole = report?.review_meta?.corrected_by_role || report?.review_meta?.author_role;

  if (actorRank < effectiveLockRank) {
    return {
      actorRank,
      effectiveLockRank,
      lockedByRole,
      canEdit: false,
      isHigherCorrection: false,
      canClientReview: false,
      lockedReason: `Telah dikunci/dikoreksi oleh jabatan lebih tinggi (${lockedByRole || 'Atasan'}). Hanya jabatan setara atau lebih tinggi yang dapat mengoreksi ulang.`,
    };
  }

  return {
    actorRank,
    effectiveLockRank,
    lockedByRole,
    canEdit: true,
    isHigherCorrection: Boolean(report) && actorRank > authorRank,
    canClientReview: false,
  };
}

export function canRoleEditScheduleItem(
  actorRole: ImpersonateRole,
  item: Pick<ProjectScheduleItem, 'locked_by_rank' | 'locked_by_role'>
): { canEdit: boolean; lockedReason?: string } {
  const actorRank = getRoleHierarchyRank(actorRole);
  if (actorRank <= 0) {
    return { canEdit: false, lockedReason: 'Peran Klien menggunakan jalur Penilaian Versi Klien.' };
  }
  const lockedRank = Number(item.locked_by_rank || 0);
  if (lockedRank > 0 && actorRank < lockedRank) {
    return {
      canEdit: false,
      lockedReason: `Dikunci oleh koreksi ${item.locked_by_role || 'Atasan'}`,
    };
  }
  return { canEdit: true };
}

export interface WbsScheduleStepTick {
  pct: number;
  isMajor: boolean;
}

export interface WbsScheduleStepGrid {
  spanWeeks: number;
  fullStepPct: number;
  halfStepPct: number;
  ticks: WbsScheduleStepTick[];
}

/**
 * Membagi rentang persentase 0..100% secara proporsional terhadap jumlah kolom minggu aktif
 * pada Plan Schedule WBS, lengkap dengan spasi setengah-kolom:
 * Contoh 5 kolom -> kolom penuh: 0, 20, 40, 60, 80, 100%; spasi setengah: 0, 10, 20, ..., 100%.
 */
export function buildWbsScheduleStepTicks(
  wbsItem?: Pick<ProjectScheduleItem, 'weekly_weights' | 'start_week' | 'end_week'> | null
): WbsScheduleStepGrid {
  let activeCols = 0;
  if (wbsItem?.weekly_weights) {
    for (const val of Object.values(wbsItem.weekly_weights)) {
      if (Number(val) > 0.0001) activeCols += 1;
    }
  }
  if (activeCols <= 0 && wbsItem) {
    const start = Math.max(1, Number(wbsItem.start_week || 1));
    const end = Math.max(start, Number(wbsItem.end_week || start));
    activeCols = end - start + 1;
  }
  const spanWeeks = Math.max(1, Math.min(20, activeCols || 4));
  const totalHalfSteps = spanWeeks * 2;
  const fullStepPct = round2(100 / spanWeeks);
  const halfStepPct = round2(100 / totalHalfSteps);

  const ticks: WbsScheduleStepTick[] = [];
  for (let k = 0; k <= totalHalfSteps; k++) {
    const pct = k === totalHalfSteps ? 100 : round2((k * 100) / totalHalfSteps);
    ticks.push({
      pct,
      isMajor: k % 2 === 0,
    });
  }

  return {
    spanWeeks,
    fullStepPct,
    halfStepPct,
    ticks,
  };
}

/**
 * Menaikkan (+1) atau menurunkan (-1) persentase WBS sebesar setengah spasi kolom plan schedule.
 */
export function stepWbsPctByHalfSchedule(
  wbsItem: Pick<ProjectScheduleItem, 'weekly_weights' | 'start_week' | 'end_week'> | null | undefined,
  currentPct: number,
  direction: 1 | -1
): number {
  const grid = buildWbsScheduleStepTicks(wbsItem);
  const clamped = Math.max(0, Math.min(100, Number(currentPct) || 0));
  const eps = 0.05;
  if (direction > 0) {
    const next = grid.ticks.find((t) => t.pct > clamped + eps);
    return next ? next.pct : 100;
  }
  for (let i = grid.ticks.length - 1; i >= 0; i--) {
    if (grid.ticks[i].pct < clamped - eps) {
      return grid.ticks[i].pct;
    }
  }
  return 0;
}

export interface ClientDisputedWbsItem {
  wbsCode: string;
  wbsName: string;
  weightPct: number;
  contractorPct: number;
  clientPct: number;
  agreedPct: number;
  deltaPct: number;
  clientNote?: string | null;
  clientEstimatedBy?: string | null;
}

export interface ContractorClientMitigationSummary {
  hasAnyClientReview: boolean;
  contractorCumPct: number;
  clientCumPct: number;
  agreedSafeCumPct: number;
  cumGapPct: number;
  disputedItems: ClientDisputedWbsItem[];
}

/**
 * Menghitung mitigasi adil 2-pihak antara Capaian Kontraktor vs Penilaian Klien:
 * - Klaim Kontraktor tetap utuh (contractorCumPct).
 * - Penilaian Klien tampil berdampingan (clientCumPct).
 * - Zona Sepakat Bersama (agreedSafeCumPct = min per WBS) menjadi acuan aman bebas sengketa.
 */
export function evaluateContractorClientMitigation(
  schedule: ProjectSchedule | null | undefined
): ContractorClientMitigationSummary {
  if (!schedule || !Array.isArray(schedule.items) || schedule.items.length === 0) {
    return {
      hasAnyClientReview: false,
      contractorCumPct: 0,
      clientCumPct: 0,
      agreedSafeCumPct: 0,
      cumGapPct: 0,
      disputedItems: [],
    };
  }

  let hasAnyClientReview = false;
  let contractorCum = 0;
  let clientCum = 0;
  let agreedCum = 0;
  const disputedItems: ClientDisputedWbsItem[] = [];

  for (const it of schedule.items) {
    const weight = Math.max(0, Number(it.weight_pct || 0));
    const contractorPct = round2(Math.max(0, Math.min(100, Number(it.actual_pct || 0))));
    const hasClientVal = typeof it.client_estimate_pct === 'number' && Number.isFinite(it.client_estimate_pct);
    if (hasClientVal) hasAnyClientReview = true;

    const rawClientPct = hasClientVal
      ? round2(Math.max(0, Math.min(100, Number(it.client_estimate_pct))))
      : contractorPct;
    const isExplicitDispute =
      it.client_review_status === 'BEDA_PANDANG'
        ? Math.abs(contractorPct - rawClientPct) >= 0.5
        : it.client_review_status === 'SEPAKAT'
        ? false
        : hasClientVal && Math.abs(contractorPct - rawClientPct) >= 0.5;

    // Jika sebelumnya Klien sudah SEPAKAT pada capaian lama lalu Kontraktor menaikkan progres baru,
    // jangan anggap selisih sengketa palsu (tunggu peninjauan Klien berikutnya, namun Zona Sepakat tetap memakai nilai yang sudah disepakati).
    const clientPct =
      it.client_review_status === 'SEPAKAT' && contractorPct >= rawClientPct
        ? rawClientPct
        : rawClientPct;
    const agreedPct = Math.min(contractorPct, clientPct);
    const deltaPct = round2(contractorPct - clientPct);

    contractorCum += (contractorPct / 100) * weight;
    clientCum += (clientPct / 100) * weight;
    agreedCum += (agreedPct / 100) * weight;

    if (isExplicitDispute) {
      disputedItems.push({
        wbsCode: it.wbs_code,
        wbsName: it.name,
        weightPct: round2(weight),
        contractorPct,
        clientPct,
        agreedPct,
        deltaPct,
        clientNote: it.client_estimate_note || null,
        clientEstimatedBy: it.client_estimated_by || null,
      });
    }
  }

  const contractorCumPct = round2(Math.min(100, contractorCum));
  const clientCumPct = round2(Math.min(100, clientCum));
  const agreedSafeCumPct = round2(Math.min(100, agreedCum));

  return {
    hasAnyClientReview,
    contractorCumPct,
    clientCumPct,
    agreedSafeCumPct,
    cumGapPct: round2(contractorCumPct - clientCumPct),
    disputedItems,
  };
}

export interface QaWorkAutocompleteSuggestion {
  key: string;
  wbsCode?: string;
  title: string;
  subtitle: string;
  plannedPct: number;
  suggestedPct: number;
  isServiceOrTimeBased: boolean;
  boqLinks: DailyWorkBoqLink[];
  wbsItem?: ProjectScheduleItem;
}

/**
 * Autocomplete cerdas QA&S Kartu 1:
 * Saat Klerk mengetik kata pekerjaan (mis. "keramik", "batako", "pipa", "atap"),
 * sistem mencari Sub-Divisi WBS & item BOQ yang relevan beserta saran persentase jadwalnya.
 */
export function searchWbsAndBoqForWorkAutocomplete(params: {
  query: string;
  schedule: ProjectSchedule | null | undefined;
  boqItems: ItemBarang[];
  reportDate: string;
}): QaWorkAutocompleteSuggestion[] {
  const q = (params.query || '').trim().toLowerCase();
  if (!q) return [];
  const tokens = q.split(/\s+/).filter(Boolean);
  const results: Array<{ score: number; item: QaWorkAutocompleteSuggestion }> = [];

  if (params.schedule && Array.isArray(params.schedule.items) && params.schedule.items.length > 0) {
    for (const wbs of params.schedule.items) {
      const matchedBoq = matchBoqItemsToWbs(wbs.wbs_code, params.boqItems);
      const wbsHaystack = `${wbs.wbs_code} ${wbs.name} ${wbs.division_code || ''}`.toLowerCase();
      const matchingSubBoqs = matchedBoq.filter((b) => {
        const bHay = `${b.kode_boq} ${b.nama_barang} ${b.kategori || ''}`.toLowerCase();
        return tokens.every((t) => bHay.includes(t) || wbsHaystack.includes(t));
      });
      const directWbsMatch = tokens.every((t) => wbsHaystack.includes(t));

      if (!directWbsMatch && matchingSubBoqs.length === 0) continue;

      const score = (directWbsMatch ? 10 : 0) + Math.min(8, matchingSubBoqs.length * 2);
      const plannedPct = computeWbsPlannedPctAtDate(wbs, params.schedule, params.reportDate);
      const grid = buildWbsScheduleStepTicks(wbs);
      const defaultPct =
        Number(wbs.actual_pct || 0) > 0
          ? Number(wbs.actual_pct)
          : plannedPct > 0
          ? plannedPct
          : grid.halfStepPct;
      const isSvc =
        Boolean(wbs.is_time_based) ||
        (matchedBoq.length > 0 && matchedBoq.every((b) => b.is_stock_item === false));

      const targetBoqs = matchingSubBoqs.length > 0 ? matchingSubBoqs : matchedBoq;
      const sampleNames = targetBoqs
        .slice(0, 3)
        .map((b) => b.nama_barang)
        .join(', ');

      results.push({
        score,
        item: {
          key: `wbs:${wbs.wbs_code}`,
          wbsCode: wbs.wbs_code,
          title: `${wbs.wbs_code} - ${wbs.name}`,
          subtitle: sampleNames
            ? `Sub-Divisi BOQ (${targetBoqs.length} item: ${sampleNames}${targetBoqs.length > 3 ? '...' : ''})`
            : `Sub-Divisi Jadwal (${grid.spanWeeks} minggu · tiap ½ tahap = ${grid.halfStepPct}%)`,
          plannedPct,
          suggestedPct: round2(defaultPct),
          isServiceOrTimeBased: isSvc,
          boqLinks: matchedBoq.map((b) => ({
            boq_item_id: b.id,
            kode_boq: b.kode_boq || '',
            nama_barang: b.nama_barang,
          })),
          wbsItem: wbs,
        },
      });
    }
  } else {
    // Fallback proyek yang belum menyusun Kurva S: cari langsung dari Master BOQ
    for (const b of params.boqItems) {
      if (!b.is_stock_item) continue;
      const hay = `${b.kode_boq} ${b.nama_barang} ${b.kategori || ''}`.toLowerCase();
      if (!tokens.every((t) => hay.includes(t))) continue;
      results.push({
        score: 5,
        item: {
          key: `boq:${b.id}`,
          title: `[${b.kode_boq}] ${b.nama_barang}`,
          subtitle: `${b.kategori || 'Item BOQ'} · Target ${b.qty_boq} ${b.satuan}`,
          plannedPct: 0,
          suggestedPct: 25,
          isServiceOrTimeBased: false,
          boqLinks: [
            {
              boq_item_id: b.id,
              kode_boq: b.kode_boq || '',
              nama_barang: b.nama_barang,
            },
          ],
        },
      });
    }
  }

  return results
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((x) => x.item);
}
