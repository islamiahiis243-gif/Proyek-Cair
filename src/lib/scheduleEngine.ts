// ============================================================================
// Engine Jadwal Induk & Kurva "S" (Master Schedule & S-Curve Engine)
// 100% Multi-Tenant, Murni (Pure Functions), Terhubung ke BOQ, Gudang, PO,
// Laporan Progres Harian, & Catatan Hujan.
// ============================================================================

import * as XLSX from 'xlsx';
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
  ScheduleProgressStatus,
  ScheduleWeeklyActualPoint,
} from '../types';
import { isCashRowExcluded } from './cashflowEngine';
import { extractLocalDateFromIso, getLocalDateIso } from './dailyProgressEngine';
import { formatCanonicalEntityLabel } from './entityDeduplication';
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

function detectIsTimeBased(
  wbsCode: string,
  name: string,
  division: string,
  boqRef?: string
): boolean {
  const refUpper = (boqRef || wbsCode || '').toUpperCase();
  // Jika menautkan divisi fisik konstruksi (I.*, II.*, III.*) atau pembongkaran fisik (IV.A*),
  // maka paket pekerjaan bergerak berdasarkan realisasi fisik lapangan/gudang (bukan sekadar hari kalender)
  if (/(^|[\s+,;&])(I|II|III)[./\s]/.test(refUpper) || /(^|[\s+,;&])IV[./]A\b/.test(refUpper)) {
    return false;
  }
  if (name.toLowerCase().includes('pembongkaran')) return false;
  const combined = `${wbsCode} ${boqRef || ''} ${name}`.toLowerCase();
  return (
    combined.includes('tenaga kerja') ||
    combined.includes('manpower') ||
    combined.includes('operasional') ||
    combined.includes('makan') ||
    combined.includes('konsumsi') ||
    combined.includes('safety') ||
    combined.includes('apd') ||
    combined.includes('supervisor') ||
    combined.includes('pengawasan') ||
    combined.includes('mobilisasi')
  );
}

const INDONESIAN_MONTH_MAP: Record<string, string> = {
  jan: '01',
  januari: '01',
  feb: '02',
  februari: '02',
  mar: '03',
  maret: '03',
  apr: '04',
  april: '04',
  may: '05',
  mei: '05',
  jun: '06',
  juni: '06',
  jul: '07',
  juli: '07',
  aug: '08',
  agu: '08',
  agustus: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  okt: '10',
  oktober: '10',
  nov: '11',
  november: '11',
  dec: '12',
  des: '12',
  desember: '12',
};

function parseFlexibleDateToken(raw: string): string | null {
  const text = (raw || '').trim();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;

  // Format "Start: 13-11-26" atau "13/11/2026"
  const numMatch = text.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (numMatch && !/[A-Za-z]{3}/.test(text)) {
    const dd = numMatch[1].padStart(2, '0');
    const mm = numMatch[2].padStart(2, '0');
    const yy = numMatch[3].length === 2 ? `20${numMatch[3]}` : numMatch[3];
    return `${yy}-${mm}-${dd}`;
  }

  // Format "(13-19_Nov26)" atau "(27-03_Dec26)" -> ambil tanggal awal
  const rangeMonthMatch = text.match(/(\d{1,2})\s*[-–]\s*(\d{1,2})[\s_-]*([A-Za-z]{3,9})[\s_-]*(\d{2,4})/i);
  if (rangeMonthMatch) {
    const d1 = Number(rangeMonthMatch[1]);
    const d2 = Number(rangeMonthMatch[2]);
    const monKey = rangeMonthMatch[3].toLowerCase();
    const endMm = INDONESIAN_MONTH_MAP[monKey] || INDONESIAN_MONTH_MAP[monKey.slice(0, 3)];
    if (endMm) {
      let yyNum = Number(rangeMonthMatch[4].length === 2 ? `20${rangeMonthMatch[4]}` : rangeMonthMatch[4]);
      let startMmNum = Number(endMm);
      // Jika tanggal awal > tanggal akhir (mis. 27-03_Dec26 = 27 Nov s.d. 03 Des 26), mundurkan 1 bulan
      if (d1 > d2) {
        startMmNum -= 1;
        if (startMmNum <= 0) {
          startMmNum = 12;
          yyNum -= 1;
        }
      }
      return `${yyNum}-${String(startMmNum).padStart(2, '0')}-${String(d1).padStart(2, '0')}`;
    }
  }

  // Format "(29_Jan27-27_Feb27)" -> ambil tanggal pertama atau terakhir
  const explicitWordDate = text.match(/(\d{1,2})[\s_-]+([A-Za-z]{3,9})[\s_-]*(\d{2,4})/i);
  if (explicitWordDate) {
    const dd = explicitWordDate[1].padStart(2, '0');
    const monKey = explicitWordDate[2].toLowerCase();
    const mm = INDONESIAN_MONTH_MAP[monKey] || INDONESIAN_MONTH_MAP[monKey.slice(0, 3)];
    if (mm) {
      const yy = explicitWordDate[3].length === 2 ? `20${explicitWordDate[3]}` : explicitWordDate[3];
      return `${yy}-${mm}-${dd}`;
    }
  }
  return null;
}

function parseLastFlexibleDateToken(raw: string): string | null {
  const matches = Array.from(
    (raw || '').matchAll(/(\d{1,2})[\s_-]+([A-Za-z]{3,9})[\s_-]*(\d{2,4})/gi)
  );
  if (matches.length === 0) return null;
  const last = matches[matches.length - 1];
  const dd = last[1].padStart(2, '0');
  const monKey = last[2].toLowerCase();
  const mm = INDONESIAN_MONTH_MAP[monKey] || INDONESIAN_MONTH_MAP[monKey.slice(0, 3)];
  if (!mm) return null;
  const yy = last[3].length === 2 ? `20${last[3]}` : last[3];
  return `${yy}-${mm}-${dd}`;
}

/**
 * Mengurai file CSV "TIME SCHEDULE & KURVA S" (mendukung format standar konstruksi Indonesia
 * baik 4-kolom klasik maupun 6-kolom Transformasi Sekuensial Riil BOQ lengkap dengan BOQ Reff.,
 * Subtotal Fase, dan bobot desimal 0..1 maupun persentase 0..100%).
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

  // 1. Ekstrak metadata proyek dari baris-baris atas (mendukung tata letak multi-kolom)
  let title = 'Time Schedule & Kurva S';
  let workName = '';
  let location = '';
  let boqRef = '';
  let contractorName = '';
  let revision = '01';
  let startDateFromMeta = '';

  for (let i = 0; i < Math.min(20, rows.length); i++) {
    const r = rows[i];
    if (i === 0 && (r[0] || '').trim()) {
      title = r[0].trim().replace(/\s+/g, ' ');
    }
    for (let c = 0; c < r.length - 1; c++) {
      const label = (r[c] || '').trim().replace(/:$/, '').toLowerCase();
      if (!label) continue;
      // Cari nilai non-kosong terdekat di sebelah kanan
      let val = '';
      for (let k = c + 1; k <= Math.min(r.length - 1, c + 3); k++) {
        if ((r[k] || '').trim()) {
          val = r[k].trim();
          break;
        }
      }
      if (!val) continue;

      if ((label === 'nama pekerjaan' || label === 'nama proyek') && !workName) {
        workName = val;
      } else if (label === 'lokasi pekerjaan' && !location) {
        location = val;
      } else if ((label === 'boq ref' || label === 'dasar susunan') && !boqRef) {
        boqRef = val;
      } else if (
        (label === 'pelaksana konstruksi' ||
          label === 'kontraktor' ||
          label === 'kontraktor / klien') &&
        !contractorName
      ) {
        const firstPart = val.split('/')[0]?.trim() || val;
        contractorName = formatCanonicalEntityLabel(firstPart, 'company') || firstPart;
      } else if (label === 'rev.' || label === 'rev' || label === 'revisi') {
        revision = val;
      } else if (label === 'waktu pelaksanaan' && !startDateFromMeta) {
        const startExplicit = val.match(/start\s*:\s*(\d{1,2}[-/]\d{1,2}[-/]\d{2,4})/i);
        const parsed = parseFlexibleDateToken(startExplicit ? startExplicit[1] : val);
        if (parsed) startDateFromMeta = parsed;
      }
    }
  }

  // 2. Temukan baris header minggu (M1, M2, ..., Mn — termasuk multi-baris "M1\n(13-19_Nov26)")
  let weekHeaderRowIdx = -1;
  const weekCols: Array<{ colIdx: number; week: number; label: string; headerDate: string | null }> = [];
  let retentionColIdx = -1;
  let retentionDays = 30;
  let retentionEndDateFromHeader: string | null = null;

  for (let i = 0; i < Math.min(25, rows.length); i++) {
    const r = rows[i];
    const found: Array<{ colIdx: number; week: number; label: string; headerDate: string | null }> = [];
    for (let c = 0; c < r.length; c++) {
      const rawCell = (r[c] || '').trim();
      const firstToken = rawCell.split(/[\r\n(\s]+/)[0]?.trim().toUpperCase() || '';
      const wm = firstToken.match(/^M(\d+)$/);
      if (wm) {
        found.push({
          colIdx: c,
          week: Number(wm[1]),
          label: `M${Number(wm[1])}`,
          headerDate: parseFlexibleDateToken(rawCell),
        });
      } else if (/^(\d+)_?D$/i.test(firstToken) || /retensi\s+(\d+)\s*hari/i.test(rawCell)) {
        retentionColIdx = c;
        const dm = rawCell.match(/(\d+)/);
        if (dm) retentionDays = Number(dm[1]);
        const retEnd = parseLastFlexibleDateToken(rawCell);
        if (retEnd) retentionEndDateFromHeader = retEnd;
      }
    }
    if (found.length >= 2) {
      weekHeaderRowIdx = i;
      weekCols.push(...found.sort((a, b) => a.week - b.week));
      // Cek juga baris tepat di atas weekHeaderRowIdx apabila kolom Retensi berada 1 baris di atasnya
      if (retentionColIdx === -1 && i > 0) {
        const prevRow = rows[i - 1];
        for (let c = 0; c < prevRow.length; c++) {
          const prevCell = (prevRow[c] || '').trim();
          if (/retensi/i.test(prevCell)) {
            retentionColIdx = c;
            const dm = prevCell.match(/(\d+)/);
            if (dm) retentionDays = Number(dm[1]);
            const retEnd = parseLastFlexibleDateToken(prevCell);
            if (retEnd) retentionEndDateFromHeader = retEnd;
          }
        }
      }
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

  // Deteksi posisi kolom sebelum M1 (format 4-kolom klasik vs 6-kolom Transformasi Riil BOQ dengan BOQ Reff.)
  const firstWeekColIdx = weekCols[0].colIdx;
  let codeColIdx = 0;
  let boqRefColIdx = -1;
  let nameColIdx = 1;
  let budgetColIdx = 2;
  let weightColIdx = 3;

  const headerSearchStart = Math.max(0, weekHeaderRowIdx - 2);
  for (let h = headerSearchStart; h <= weekHeaderRowIdx; h++) {
    const hr = rows[h];
    for (let c = 0; c < Math.min(hr.length, firstWeekColIdx); c++) {
      const hLow = (hr[c] || '').toLowerCase().replace(/\s+/g, ' ').trim();
      if (!hLow) continue;
      if (hLow === 'no.' || hLow === 'no' || hLow === 'kode') codeColIdx = c;
      else if (hLow.includes('boq ref')) boqRefColIdx = c;
      else if (hLow.includes('uraian')) nameColIdx = c;
      else if (hLow.includes('biaya') || hLow.includes('nilai')) budgetColIdx = c;
      else if (hLow.includes('bobot')) weightColIdx = c;
    }
  }
  if (boqRefColIdx === -1 && firstWeekColIdx >= 6) {
    boqRefColIdx = 1;
    nameColIdx = 2;
    budgetColIdx = 3;
    weightColIdx = 4;
  }

  // 3. Temukan baris TIMELINE untuk tanggal masing-masing minggu & retensi
  let timelineRow: string[] | null = null;
  for (let i = weekHeaderRowIdx + 1; i < rows.length; i++) {
    const joined = rows[i].slice(0, Math.max(4, firstWeekColIdx)).join(' ').toUpperCase();
    if (joined.includes('TIMELINE')) {
      timelineRow = rows[i];
      break;
    }
  }

  const weekDates: ProjectScheduleWeek[] = [];
  let startDate = weekCols[0].headerDate || startDateFromMeta || getLocalDateIso();
  let retentionDate: string | null = retentionEndDateFromHeader;

  for (let idx = 0; idx < weekCols.length; idx++) {
    const wc = weekCols[idx];
    const rawDate = timelineRow ? (timelineRow[wc.colIdx] || '').trim() : '';
    const isIso = /^\d{4}-\d{2}-\d{2}$/.test(rawDate);
    if (idx === 0 && isIso) {
      startDate = rawDate;
    }
    const resolvedDate = isIso
      ? rawDate
      : wc.headerDate || addDaysToIso(startDate, idx * 7);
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

  // 4. Ekstrak daftar divisi/fase & sub-divisi WBS
  const items: ProjectScheduleItem[] = [];
  let currentDivision = 'UMUM';

  for (let i = weekHeaderRowIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    const colCode = (r[codeColIdx] || '').trim();
    const colBoqRef = boqRefColIdx >= 0 ? (r[boqRefColIdx] || '').trim() : '';
    const colName = (r[nameColIdx] || '').trim();
    const colBudgetRaw = (r[budgetColIdx] || '').trim();
    const colWeightRaw = (r[weightColIdx] || '').trim();

    const rowUpper = `${colCode} ${colBoqRef} ${colName} ${colBudgetRaw} ${colWeightRaw}`.toUpperCase();

    // Berhenti jika masuk ke tabel lampiran BOQ di bawah Kurva S (mis. "Nº,Decscription,Qty,UoM")
    if (
      (colCode.toUpperCase() === 'Nº' || colCode.toUpperCase() === 'NO') &&
      /DESCRIPTION|DECSCRIPTION|URAIAN/i.test(r[1] || '') &&
      /QTY|VOLUME/i.test(r[2] || '')
    ) {
      break;
    }

    if (
      rowUpper.includes('SUBTOTAL') ||
      rowUpper.includes('TOTAL BIAYA') ||
      rowUpper.includes('RENCANA PROGRESS') ||
      rowUpper.includes('RENCANA KUMULATIF') ||
      rowUpper.includes('TIMELINE')
    ) {
      continue;
    }

    if (!colCode && !colName) continue;

    const budgetRp = parseNumberLoose(colBudgetRaw);
    const weightPct = parseNumberLoose(colWeightRaw);

    // Baris header Fase / Divisi (mis. "1 | | FASE 1: PEKERJAAN PERSIAPAN..." atau "I. SIPIL" tanpa biaya & bobot)
    if (budgetRp === 0 && weightPct === 0 && !colBoqRef && (colName.toUpperCase().startsWith('FASE ') || (colCode && !colName))) {
      currentDivision = colName || colCode;
      continue;
    }

    if (!colName) continue;

    const weeklyWeights: Record<string, number> = {};
    let startWeek = weekCols[0].week;
    let endWeek = weekCols[weekCols.length - 1].week;
    let foundFirst = false;

    for (const wc of weekCols) {
      const rawCell = (r[wc.colIdx] || '').trim();
      const val = rawCell === '-' ? 0 : parseNumberLoose(rawCell);
      if (val > 0) {
        weeklyWeights[wc.label] = val;
        if (!foundFirst) {
          startWeek = wc.week;
          foundFirst = true;
        }
        endWeek = wc.week;
      }
    }

    if (!foundFirst && weightPct > 0) {
      const perWeek = weightPct / weekCols.length;
      for (const wc of weekCols) {
        weeklyWeights[wc.label] = perWeek;
      }
    }

    const wbsCode = colCode || `WBS-${items.length + 1}`;
    items.push({
      id: `wbs-${wbsCode.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${items.length + 1}`,
      wbs_code: wbsCode,
      ...(colBoqRef ? { boq_ref: colBoqRef } : {}),
      division_code: currentDivision,
      name: colName,
      budget_rp: Math.round(budgetRp),
      weight_pct: weightPct,
      weekly_weights: weeklyWeights,
      start_week: startWeek,
      end_week: endWeek,
      is_time_based: detectIsTimeBased(wbsCode, colName, currentDivision, colBoqRef || undefined),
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

  // Konversi otomatis skala desimal 0..1 (total bobot ~ 1.0 dari formula Excel) ke persentase 0..100%
  const rawWeightSum = items.reduce((sum, it) => sum + it.weight_pct, 0);
  const weightMultiplier = rawWeightSum > 0.5 && rawWeightSum <= 1.5 ? 100 : 1;

  for (const it of items) {
    it.weight_pct = round4(it.weight_pct * weightMultiplier);
    const scaledWeekly: Record<string, number> = {};
    for (const [wk, val] of Object.entries(it.weekly_weights)) {
      scaledWeekly[wk] = round4(val * weightMultiplier);
    }
    it.weekly_weights = scaledWeekly;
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

function expandSingleWbsSegment(segment: string): string[] {
  const clean = segment.trim().toUpperCase();
  if (!clean) return [];

  // Rentang angka: "I.D.2.2-5" -> ["I.D.2.2", "I.D.2.3", "I.D.2.4", "I.D.2.5"]
  const numRange = clean.match(/^(.+[./])(\d+)-(\d+)$/);
  if (numRange) {
    const base = numRange[1];
    const start = Number(numRange[2]);
    const end = Number(numRange[3]);
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start && end - start <= 50) {
      const out: string[] = [];
      for (let i = start; i <= end; i++) out.push(`${base}${i}`);
      return out;
    }
  }

  // Rentang huruf tunggal: "II.C-D" -> ["II.C", "II.D"]
  const letterRange = clean.match(/^(.+[./])([A-Z])-([A-Z])$/);
  if (letterRange) {
    const base = letterRange[1];
    const startChar = letterRange[2].charCodeAt(0);
    const endChar = letterRange[3].charCodeAt(0);
    if (endChar >= startChar && endChar - startChar <= 15) {
      const out: string[] = [];
      for (let ch = startChar; ch <= endChar; ch++) {
        out.push(`${base}${String.fromCharCode(ch)}`);
      }
      return out;
    }
  }

  return [clean];
}

/**
 * Mengembangkan kode WBS / BOQ Reff. tunggal maupun komposit:
 * - "I.D.2.2-5" -> ["I.D.2.2", "I.D.2.3", "I.D.2.4", "I.D.2.5"]
 * - "II.C-D + IV.B.2" -> ["II.C", "II.D", "IV.B.2"]
 * - "IV.B.4, 9" -> ["IV.B.4", "IV.B.9"]
 */
export function expandWbsCodePrefixes(wbsCode: string): string[] {
  const raw = (wbsCode || '').trim().toUpperCase();
  if (!raw) return [];

  const parts = raw
    .split(/[+,;&]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const expanded: string[] = [];
  let lastParentPrefix = '';

  for (const part of parts) {
    let resolvedPart = part;
    const parentMatch = part.match(/^(.+[./])([^./]+)$/);
    if (parentMatch) {
      lastParentPrefix = parentMatch[1];
    } else if (/^\d+(-\d+)?$/.test(part) && lastParentPrefix) {
      // Mewarisi prefix induk pada penulisan singkat koma seperti "IV.B.4, 9" -> "IV.B.9"
      resolvedPart = `${lastParentPrefix}${part}`;
    }

    for (const item of expandSingleWbsSegment(resolvedPart)) {
      if (!expanded.includes(item)) expanded.push(item);
    }
  }

  return expanded;
}

const DOOR_FINISHING_ITEM_RE =
  /\b(engsel|handle|grendel|kaca|hook|cantolan|cat\b|thinner|kwas|kuas|plywood|playwood|kunci|paku\s*1)/i;

const ELECTRICAL_FIXTURE_PANEL_ITEM_RE =
  /\b(philips|phillips|tled|batten|lamp|emergency|exhaust|kipas|socket|switch|saklar|surface\s+mounting|panel\w*|mounting\s+plate|circuit\s+breaker|compac\w*|mcb|rcbo|arrester|busbar|din\s+rail)\b/i;

function filterBoqBySemanticPhase(
  matched: ItemBarang[],
  wbsName?: string
): ItemBarang[] {
  const lowName = (wbsName || '').trim().toLowerCase();
  if (!lowName) return matched;

  // 1. Pemisahan Tahap Pintu & Jendela (I.G*): Kusen (Tahap Awal) vs Daun/Kaca/Kunci/Handle (Finishing)
  const mentionsKusenOnly =
    lowName.includes('kusen') &&
    !/\b(daun|kaca|kunci|handle|engsel)\b/.test(lowName);
  const mentionsDoorLeafFinishingOnly =
    /\b(daun\s+pintu|daun\s+jendela|kaca|kunci|handle)\b/.test(lowName) &&
    !lowName.includes('kusen');

  // 2. Pemisahan Tahap Kelistrikan (III.A*): Jalur Kabel/Conduit/Cable Ladder vs Armature Lampu/Saklar/Panel
  const mentionsRoughInCableOnly =
    /\b(cable\s+ladder|conduit|kabel\s+nym|jalur\s+elektrikal|atas\s+plafon)\b/.test(lowName) &&
    !/\b(armature|lampu|saklar|panel|tled)\b/.test(lowName);
  const mentionsFixturePanelOnly =
    /\b(armature|lampu|saklar|panel|tled)\b/.test(lowName) &&
    !/\b(cable\s+ladder|conduit|kabel\s+nym)\b/.test(lowName);

  if (
    !mentionsKusenOnly &&
    !mentionsDoorLeafFinishingOnly &&
    !mentionsRoughInCableOnly &&
    !mentionsFixturePanelOnly
  ) {
    return matched;
  }

  const filtered = matched.filter((m) => {
    if (m.is_stock_item === false) return true; // Pos Jasa/Upah selalu dipertahankan
    const tokens = normalizeWbsTokens(m.kode_boq || '');
    const topPair = `${tokens[0] || ''}.${tokens[1] || ''}`;

    if (topPair === 'I.G') {
      const isFinishingMat = DOOR_FINISHING_ITEM_RE.test(m.nama_barang || '');
      if (mentionsKusenOnly) return !isFinishingMat;
      if (mentionsDoorLeafFinishingOnly) return isFinishingMat;
    }

    if (topPair === 'III.A') {
      const isFixtureMat = ELECTRICAL_FIXTURE_PANEL_ITEM_RE.test(m.nama_barang || '');
      if (mentionsRoughInCableOnly) return !isFixtureMat;
      if (mentionsFixturePanelOnly) return isFixtureMat;
    }

    return true;
  });

  return filtered.length > 0 ? filtered : matched;
}

export type WbsMatchTarget =
  | string
  | Pick<ProjectScheduleItem, 'wbs_code' | 'boq_ref' | 'name'>;

/**
 * Mencocokkan item BOQ proyek dengan satu kode/item sub-divisi WBS Kurva "S".
 * Mendukung format kode titik ("I.C.1.01"), garis miring ("I/C/C.1/1"), rentang ("I.D.2.2-5", "II.C-D"),
 * ekspresi komposit BOQ Reff. ("I.H.1-5 + IV.B.1", "IV.B.4, 9"), serta pemisahan cerdas material tahap awal vs finishing.
 */
export function matchBoqItemsToWbs(
  wbsCodeOrItem: WbsMatchTarget,
  materials: ItemBarang[]
): ItemBarang[] {
  const rawExpr =
    typeof wbsCodeOrItem === 'string'
      ? wbsCodeOrItem
      : wbsCodeOrItem.boq_ref?.trim() || wbsCodeOrItem.wbs_code;
  const wbsName = typeof wbsCodeOrItem === 'string' ? undefined : wbsCodeOrItem.name;
  const explicitWbsCode =
    typeof wbsCodeOrItem === 'string' ? undefined : wbsCodeOrItem.wbs_code?.trim();

  const expandedStrings = expandWbsCodePrefixes(rawExpr);
  // Dukung juga item Addendum VO yang ditautkan langsung ke kode WBS sekuensial (mis. "3.2/ADD-1")
  if (
    explicitWbsCode &&
    typeof wbsCodeOrItem !== 'string' &&
    wbsCodeOrItem.boq_ref?.trim() &&
    explicitWbsCode.toUpperCase() !== wbsCodeOrItem.boq_ref.trim().toUpperCase()
  ) {
    expandedStrings.push(`${explicitWbsCode}/ADD`);
  }

  const prefixTokenLists = expandedStrings
    .map((p) => normalizeWbsTokens(p))
    .filter((toks) => toks.length > 0);

  if (prefixTokenLists.length === 0) return [];

  const matched = materials.filter((m) => {
    const itemTokens = normalizeWbsTokens(m.kode_boq || '');
    if (itemTokens.length === 0) return false;
    return prefixTokenLists.some((prefix) => {
      if (itemTokens.length < prefix.length) return false;
      for (let i = 0; i < prefix.length; i++) {
        const pTok = prefix[i];
        const iTok = itemTokens[i];
        if (pTok === 'ADD' && iTok.startsWith('ADD')) continue;
        if (iTok !== pTok) return false;
      }
      return true;
    });
  });

  return filterBoqBySemanticPhase(matched, wbsName);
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
  asOfDate: string = getLocalDateIso(),
  clientName?: string
): { progressPct: number; basisLabel: string; wbsCode?: string; wbsName?: string } {
  const existingPct = Math.max(0, Math.min(100, Number(boqItem.progress_pemenuhan || 0)));
  const isClientScope = isClientProvidedRemark(boqItem.keterangan, clientName);
  if (!schedule || !Array.isArray(schedule.items) || schedule.items.length === 0) {
    return {
      progressPct: existingPct,
      basisLabel:
        existingPct > 0
          ? 'Realisasi Tercatat'
          : isClientScope
          ? `Lingkup Langsung ${clientName?.trim() || 'Klien'}`
          : 'Belum dimulai',
    };
  }

  const matchedWbs = schedule.items.filter(
    (wbs) => matchBoqItemsToWbs(wbs, [boqItem]).length > 0
  );
  if (matchedWbs.length === 0) {
    return {
      progressPct: existingPct,
      basisLabel:
        existingPct > 0
          ? 'Realisasi Tercatat'
          : isClientScope
          ? `Lingkup Langsung ${clientName?.trim() || 'Klien'}`
          : 'Belum tertaut WBS',
    };
  }

  let totalBudgetWeight = 0;
  let weightedPct = 0;
  for (const wbs of matchedWbs) {
    const w = Math.max(0.01, Number(wbs.budget_rp || wbs.weight_pct || 1));
    const officialActual = Math.max(0, Math.min(100, Number(wbs.actual_pct || 0)));
    const planPct = computeWbsPlannedPctAtDate(wbs, schedule, asOfDate);
    // WBS fisik+upah bergerak mengikuti capaian fisik nyata; WBS overhead/waktu bergerak mengikuti maks(aktual, rencana)
    const effective = wbs.is_time_based ? Math.max(officialActual, planPct) : officialActual;
    totalBudgetWeight += w;
    weightedPct += effective * w;
  }

  const computedPct = round2(Math.min(100, Math.max(existingPct, weightedPct / totalBudgetWeight)));
  const primary = matchedWbs[0];
  const anyOfficial = matchedWbs.some((w) => Number(w.actual_pct || 0) > 0);
  const labelCode = matchedWbs.length > 1 ? `${matchedWbs.length} Fase WBS` : primary.wbs_code;
  return {
    progressPct: computedPct,
    basisLabel: anyOfficial ? `Kurva S (${labelCode})` : primary.is_time_based ? `Otomatis Kurva S Plan (${labelCode})` : `Menunggu Progres Fisik (${labelCode})`,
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
  schedule: Pick<ProjectSchedule, 'start_date' | 'total_weeks' | 'week_dates'>,
  clientName?: string
): WbsProgressSuggestion {
  const matchedBoq = matchBoqItemsToWbs(item, materials);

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

  // 2. Sub-divisi fisik/material -> rasio pemakaian gudang (KELUAR) tertimbang nilai BOQ
  //    Kecualikan item Jatah Klien Rp 0 agar tidak menahan rasio kontraktor atau memicu peringatan palsu
  const allPhysicalBoq = matchedBoq.filter(
    (m) => m.is_stock_item !== false && Number(m.qty_boq || 0) > 0
  );
  const contractorPhysicalBoq = allPhysicalBoq.filter(
    (m) => !(isClientProvidedRemark(m.keterangan, clientName) && Number(m.harga_satuan || 0) <= 0)
  );
  const physicalBoq = contractorPhysicalBoq.length > 0 ? contractorPhysicalBoq : allPhysicalBoq;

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

  const itemValues = physicalBoq.map(
    (m) => Math.max(0, Number(m.qty_boq || 0)) * Math.max(0, Number(m.harga_satuan || 0))
  );
  const totalPhysicalValue = itemValues.reduce((s, v) => s + v, 0);

  let weightedOutRatio = 0;
  let weightedInRatio = 0;
  let hasAnyOut = false;
  let hasAnyIn = false;

  for (let idx = 0; idx < physicalBoq.length; idx++) {
    const m = physicalBoq[idx];
    const itemShare =
      totalPhysicalValue > 0 ? itemValues[idx] / totalPhysicalValue : 1 / physicalBoq.length;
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
    weightedOutRatio += Math.min(1, outQty / qtyBoq) * itemShare;
    weightedInRatio += Math.min(1, inQty / qtyBoq) * itemShare;
  }

  if (hasAnyOut) {
    const pct = round2(weightedOutRatio * 100);
    return {
      suggestedPct: pct,
      basis: 'GUDANG_KELUAR',
      explanation: `Saran otomatis: ${pct}% nilai material BOQ (${physicalBoq.length} pos) sudah dipakai dari gudang`,
      matchedBoqCount: physicalBoq.length,
    };
  }

  if (hasAnyIn) {
    const pctIn = round2(weightedInRatio * 100);
    return {
      suggestedPct: 0,
      basis: 'GUDANG_MASUK',
      explanation: `${pctIn}% nilai material sudah tiba di gudang, namun belum dicatat keluar/dipakai`,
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
      ...(it.boq_ref ? { boq_ref: it.boq_ref } : {}),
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
  const recordedSeriesMap = new Map<number, number>();
  for (const pt of schedule.weekly_actual_series || []) {
    if (typeof pt.actualCumPct === 'number' && Number.isFinite(pt.actualCumPct)) {
      recordedSeriesMap.set(Number(pt.week), round2(pt.actualCumPct));
    }
  }

  const isHistoricalAsOf = asOfDate < getLocalDateIso();

  const curvePoints: ScheduleCurvePoint[] = weekDates.map((w, idx) => {
    const weekEnd = addDaysToIso(w.date, 6);
    const cutoffDate = isHistoricalAsOf && w.week === currentWeek ? asOfDate : weekEnd;
    const reportsInOrBeforeWeek = validReports.filter(
      (r) => r.report_date <= cutoffDate && typeof r.actual_cum_pct === 'number'
    );
    let actualPoint: number | null = null;

    if (recordedSeriesMap.has(w.week) && !(isHistoricalAsOf && w.week === currentWeek)) {
      actualPoint = recordedSeriesMap.get(w.week) ?? null;
      if (actualPoint !== null) lastKnownActual = actualPoint;
    } else if (reportsInOrBeforeWeek.length > 0) {
      actualPoint = round2(
        Number(reportsInOrBeforeWeek[reportsInOrBeforeWeek.length - 1].actual_cum_pct)
      );
      lastKnownActual = actualPoint;
    } else if (recordedSeriesMap.has(w.week)) {
      actualPoint = recordedSeriesMap.get(w.week) ?? null;
      if (actualPoint !== null) lastKnownActual = actualPoint;
    }

    // Pada minggu aktif saat ini, gunakan realisasi live terkini (kecuali saat mengevaluasi tanggal historis yang sudah punya laporan pada tanggal tsb)
    if (currentWeek > 0 && w.week === currentWeek) {
      if (!isHistoricalAsOf || actualPoint === null) {
        actualPoint = actualCumPct;
        lastKnownActual = actualCumPct;
      }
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

    const matchedBoq = matchBoqItemsToWbs(item, materials).filter(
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
  full_boq_budget_rp?: number;
  is_shared_allocation?: boolean;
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

function computeScheduleBoqSharingMeta(
  scheduleItems: ProjectScheduleItem[],
  materials: ItemBarang[]
): {
  shareCountByBoqId: Map<string, number>;
  sharingWbsBudgetSumByBoqId: Map<string, number>;
} {
  const shareCountByBoqId = new Map<string, number>();
  const sharingWbsBudgetSumByBoqId = new Map<string, number>();
  for (const wbs of scheduleItems) {
    const wbsBudget = Math.max(0, Number(wbs.budget_rp || 0));
    const list = matchBoqItemsToWbs(wbs, materials);
    for (const m of list) {
      shareCountByBoqId.set(m.id, (shareCountByBoqId.get(m.id) || 0) + 1);
      sharingWbsBudgetSumByBoqId.set(
        m.id,
        (sharingWbsBudgetSumByBoqId.get(m.id) || 0) + wbsBudget
      );
    }
  }
  return { shareCountByBoqId, sharingWbsBudgetSumByBoqId };
}

export function buildWbsBoqDrilldown(
  wbsCodeOrItem: WbsMatchTarget,
  materials: ItemBarang[],
  transactions: MutasiBarang[],
  purchaseOrders: PurchaseOrder[],
  clientName?: string,
  wbsContext?: {
    actualPct?: number;
    startWeek?: number;
    endWeek?: number;
    currentWeek?: number;
    wbsBudgetRp?: number;
    allScheduleItems?: ProjectScheduleItem[];
  }
): WbsBoqDrilldownRow[] {
  const matched = matchBoqItemsToWbs(wbsCodeOrItem, materials);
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
  const wbsBudgetRp = Math.max(
    0,
    Number(
      wbsContext?.wbsBudgetRp ??
        (typeof wbsCodeOrItem !== 'string' && 'budget_rp' in wbsCodeOrItem
          ? (wbsCodeOrItem as ProjectScheduleItem).budget_rp
          : 0)
    ) || 0
  );

  const sharingMeta =
    wbsContext?.allScheduleItems && wbsContext.allScheduleItems.length > 0
      ? computeScheduleBoqSharingMeta(wbsContext.allScheduleItems, materials)
      : null;

  // Hitung porsi alokasi proporsional untuk pos Jasa/Upah bersama (mis. + IV.B.1 / IV.B.2 / IV.B.3)
  // maupun paket operasional terkalibrasi (mis. 1.1 vs 1.4) agar subtotal drilldown selaras dengan anggaran WBS
  const rawBudgets = matched.map(
    (m) => Math.max(0, Number(m.qty_boq || 0)) * Math.max(0, Number(m.harga_satuan || 0))
  );
  const isSharedFlags = matched.map(
    (m) => m.is_stock_item === false && (sharingMeta?.shareCountByBoqId.get(m.id) || 1) > 1
  );
  const hasAnySharedService = isSharedFlags.some(Boolean);
  const allNonStockService = matched.every((m) => m.is_stock_item === false);
  const exclusiveSumRp = matched.reduce(
    (s, _, i) => (isSharedFlags[i] ? s : s + rawBudgets[i]),
    0
  );
  const sharedRawSumRp = matched.reduce(
    (s, _, i) => (isSharedFlags[i] ? s + rawBudgets[i] : s),
    0
  );
  const totalRawSumRp = exclusiveSumRp + sharedRawSumRp;

  return matched.map((m, idx) => {
    const rawQtyBoq = Math.max(0, Number(m.qty_boq || 0));
    const hargaSatuan = Math.max(0, Number(m.harga_satuan || 0));
    const rawBudgetRp = Math.round(rawBudgets[idx]);
    const isStockItem = m.is_stock_item !== false;
    const isClientSupplied = isClientProvidedRemark(m.keterangan, clientName);

    let budgetRp = rawBudgetRp;
    let qtyBoq = rawQtyBoq;
    let isSharedAllocation = false;

    if (isSharedFlags[idx] && wbsBudgetRp > 0 && rawBudgetRp > 0) {
      isSharedAllocation = true;
      if (wbsBudgetRp > exclusiveSumRp && sharedRawSumRp > 0) {
        const allocatedPool = wbsBudgetRp - exclusiveSumRp;
        budgetRp = Math.round(allocatedPool * (rawBudgetRp / sharedRawSumRp));
      } else {
        const sharingTotal = sharingMeta?.sharingWbsBudgetSumByBoqId.get(m.id) || 0;
        const shareCount = sharingMeta?.shareCountByBoqId.get(m.id) || 1;
        budgetRp =
          sharingTotal > 0
            ? Math.round(rawBudgetRp * (wbsBudgetRp / sharingTotal))
            : Math.round(rawBudgetRp / shareCount);
      }
      if (hargaSatuan > 0) {
        qtyBoq = round2(budgetRp / hargaSatuan);
      }
    } else if (
      !hasAnySharedService &&
      allNonStockService &&
      wbsBudgetRp > 0 &&
      totalRawSumRp > 0 &&
      Math.abs(totalRawSumRp - wbsBudgetRp) >= 1000
    ) {
      // Paket operasional murni dengan alokasi lintas fase terkalibrasi (mis. 1.1 Mobilisasi vs 1.4 Pengawasan/Konsumsi)
      isSharedAllocation = true;
      budgetRp = Math.round(wbsBudgetRp * (rawBudgetRp / totalRawSumRp));
      if (hargaSatuan > 0) {
        qtyBoq = round2(budgetRp / hargaSatuan);
      }
    }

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
      ...(isSharedAllocation ? { full_boq_budget_rp: rawBudgetRp, is_shared_allocation: true } : {}),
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
    if (matchBoqItemsToWbs(it, materials).length > 0) matchedWbsCount++;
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
  const matchedByItemIdx = schedule.items.map((it) => {
    const matched = matchBoqItemsToWbs(it, materials);
    for (const m of matched) matchedMaterialIds.add(m.id);
    return matched;
  });

  // Hitung berapa baris WBS yang berbagi satu item BOQ (mis. Jasa Upah IV.B.1 dibagi ke banyak Fase)
  const shareCountByMatId = new Map<string, number>();
  for (const list of matchedByItemIdx) {
    for (const m of list) {
      shareCountByMatId.set(m.id, (shareCountByMatId.get(m.id) || 0) + 1);
    }
  }

  // Deteksi apakah paket-paket jasa/operasional murni (seperti 1.1 Mobilisasi & 1.4 Pengawasan/Konsumsi)
  // sudah memiliki alokasi anggaran terkalibrasi yang totalnya sama dengan total pos BOQ jasa murni terkait
  let pureServiceWbsExistingSum = 0;
  const pureServiceBoqIds = new Set<string>();
  schedule.items.forEach((it, idx) => {
    const list = matchedByItemIdx[idx];
    if (list.length > 0 && list.every((m) => m.is_stock_item === false && (shareCountByMatId.get(m.id) || 0) === 1)) {
      pureServiceWbsExistingSum += Math.max(0, Number(it.budget_rp || 0));
      for (const m of list) pureServiceBoqIds.add(m.id);
    }
  });
  let pureServiceBoqSum = 0;
  for (const m of materials) {
    if (pureServiceBoqIds.has(m.id)) {
      pureServiceBoqSum += Math.max(0, Number(m.qty_boq || 0)) * Math.max(0, Number(m.harga_satuan || 0));
    }
  }
  const preserveCalibratedPureServiceSplit =
    pureServiceWbsExistingSum > 0 && Math.abs(pureServiceWbsExistingSum - pureServiceBoqSum) <= 2000;

  const existingBudgets = schedule.items.map((it, idx) => {
    const matched = matchedByItemIdx[idx];
    const hasSharedItems = matched.some((m) => (shareCountByMatId.get(m.id) || 0) > 1);
    const isPureExclusiveService =
      matched.length > 0 &&
      matched.every((m) => m.is_stock_item === false && (shareCountByMatId.get(m.id) || 0) === 1);

    // Hitung nilai Addendum eksplisit yang ditempelkan langsung ke kode WBS sekuensial (mis. "3.2/ADD-1")
    const wbsAddPrefixTokens =
      it.boq_ref?.trim() && it.wbs_code?.trim()
        ? normalizeWbsTokens(`${it.wbs_code.trim()}/ADD`)
        : [];
    const explicitWbsAddendumSum =
      wbsAddPrefixTokens.length >= 2
        ? Math.round(
            matched
              .filter((m) => {
                const toks = normalizeWbsTokens(m.kode_boq || '');
                if (toks.length < wbsAddPrefixTokens.length) return false;
                for (let k = 0; k < wbsAddPrefixTokens.length; k++) {
                  const pTok = wbsAddPrefixTokens[k];
                  const iTok = toks[k];
                  if (pTok === 'ADD' && iTok.startsWith('ADD')) continue;
                  if (pTok !== iTok) return false;
                }
                return true;
              })
              .reduce(
                (s, m) => s + Math.max(0, Number(m.qty_boq || 0)) * Math.max(0, Number(m.harga_satuan || 0)),
                0
              )
          )
        : 0;

    // Pertahankan budget_rp terkalibrasi pada paket berbagi upah (+ IV.B.1/2/3) maupun paket operasional terkalibrasi,
    // ditambah nilai Addendum baru bila ada
    if ((hasSharedItems || (isPureExclusiveService && preserveCalibratedPureServiceSplit)) && Number(it.budget_rp || 0) > 0) {
      return Math.round(Number(it.budget_rp)) + explicitWbsAddendumSum;
    }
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
  asOfDate: string = getLocalDateIso(),
  clientName?: string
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
      const sug = computeSuggestedActualPct(item, materials, txUntil, cutoffIso, schedule, clientName);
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

function findDirectWbsMatchForDailyWork(
  work: DailyWorkItem,
  scheduleItems: ProjectScheduleItem[]
): ProjectScheduleItem | undefined {
  const txt = (work.uraian_pekerjaan || '').trim().toLowerCase();
  const workId = (work.id || '').trim();
  const singleCode = (work.kode_boq || '').trim().toLowerCase();

  for (const wbs of scheduleItems) {
    const codeLow = (wbs.wbs_code || '').trim().toLowerCase();
    if (!codeLow) continue;
    const autoId = `auto-wbs-${wbs.wbs_code.replace(/[^A-Za-z0-9]/g, '')}`;
    if (
      workId === autoId ||
      txt === codeLow ||
      txt.startsWith(`${codeLow} `) ||
      txt.startsWith(`${codeLow}-`) ||
      singleCode === codeLow
    ) {
      return wbs;
    }
  }
  return undefined;
}

/**
 * Jalur Tambahan Smart-Suggestion (1-Klik Pengawas/Manajer):
 * Menghitung pratinjau sinkronisasi progres pekerjaan dari Laporan Progres Harian
 * ke % Realisasi WBS Kurva "S".
 * - Hanya menaikkan progres (monotonik: tidak pernah menurunkan actual_pct yang sudah lebih tinggi).
 * - Mengisolasi pos Jasa/Upah bersama (+ IV.B.1, + IV.B.2, + IV.B.3) serta baris payung lintas-fase
 *   agar progres satu fase tidak pernah bocor/mengontaminasi fase lain yang belum dimulai.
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

  // Petakan tiap item BOQ ke daftar WBS yang menaunginya untuk mendeteksi pos bersama (shared labor)
  const wbsIdsByBoqId = new Map<string, Set<string>>();
  const wbsIdsByBoqCode = new Map<string, Set<string>>();
  const matchedBoqByWbsId = new Map<string, ItemBarang[]>();

  for (const wbs of schedule.items) {
    const list = matchBoqItemsToWbs(wbs, boqItems);
    matchedBoqByWbsId.set(wbs.id, list);
    for (const b of list) {
      const idSet = wbsIdsByBoqId.get(b.id) || new Set<string>();
      idSet.add(wbs.id);
      wbsIdsByBoqId.set(b.id, idSet);

      const normCode = (b.kode_boq || '').trim().toUpperCase();
      if (normCode) {
        const codeSet = wbsIdsByBoqCode.get(normCode) || new Set<string>();
        codeSet.add(wbs.id);
        wbsIdsByBoqCode.set(normCode, codeSet);
      }
    }
  }

  const pctByDirectWbsId = new Map<string, number>();
  const pctByBoqId = new Map<string, number>();
  const pctByBoqCode = new Map<string, number>();

  for (const w of workItems) {
    const workPct = Math.max(
      0,
      Math.min(100, Number(w.progress_persen ?? (w.status === 'SELESAI' ? 100 : 0)) || 0)
    );
    if (workPct <= 0) continue;

    // 1. Jika baris pekerjaan menunjuk langsung ke satu kode WBS jadwal aktif (mis. "3.2 - ..."),
    //    petakan 1-ke-1 ke WBS tersebut tanpa menyebarkan boq_links ke fase lain
    const directWbs = findDirectWbsMatchForDailyWork(w, schedule.items);
    if (directWbs) {
      pctByDirectWbsId.set(
        directWbs.id,
        Math.max(pctByDirectWbsId.get(directWbs.id) || 0, workPct)
      );
      continue;
    }

    // 2. Jalur tautan item BOQ (mis. mutasi keluar gudang atau baris pekerjaan per item BOQ):
    //    Abaikan baris payung warisan yang merentang >1 WBS berbeda sekaligus agar tidak mencemari fase yang belum mulai
    const candidateBoqIds: string[] = [];
    const candidateBoqCodes: string[] = [];

    if (Array.isArray(w.boq_links) && w.boq_links.length > 0) {
      for (const link of w.boq_links) {
        if (link.boq_item_id) candidateBoqIds.push(link.boq_item_id);
        const normCode = (link.kode_boq || '').trim().toUpperCase();
        if (normCode) candidateBoqCodes.push(normCode);
      }
    } else {
      if (w.boq_item_id) candidateBoqIds.push(w.boq_item_id);
      const rawCodes = (w.kode_boq || '')
        .split(',')
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean);
      candidateBoqCodes.push(...rawCodes);
    }

    const touchedExclusiveWbsIds = new Set<string>();
    for (const bid of candidateBoqIds) {
      const owners = wbsIdsByBoqId.get(bid);
      if (owners && owners.size === 1) {
        owners.forEach((id) => touchedExclusiveWbsIds.add(id));
      }
    }
    for (const bcode of candidateBoqCodes) {
      const owners = wbsIdsByBoqCode.get(bcode);
      if (owners && owners.size === 1) {
        owners.forEach((id) => touchedExclusiveWbsIds.add(id));
      }
    }

    // Jika 1 baris pekerjaan tunggal menggabungkan item eksklusif dari >1 WBS berbeda (mis. baris lama I.H gabungan 3.2 & 3.3),
    // lewati propagasi BOQ-nya karena tidak bisa menentukan porsi masing-masing fase secara jujur
    if (touchedExclusiveWbsIds.size > 1) {
      continue;
    }

    for (const bid of candidateBoqIds) {
      const owners = wbsIdsByBoqId.get(bid);
      if (owners && owners.size > 1) continue; // Blokir kontaminasi pos upah bersama (+ IV.B.1/2/3)
      pctByBoqId.set(bid, Math.max(pctByBoqId.get(bid) || 0, workPct));
    }
    for (const bcode of candidateBoqCodes) {
      const owners = wbsIdsByBoqCode.get(bcode);
      if (owners && owners.size > 1) continue;
      pctByBoqCode.set(bcode, Math.max(pctByBoqCode.get(bcode) || 0, workPct));
    }
  }

  if (pctByDirectWbsId.size === 0 && pctByBoqId.size === 0 && pctByBoqCode.size === 0) {
    return null;
  }

  const deltas: DailyReportScheduleSyncItemDelta[] = [];
  let currentCum = 0;
  let projectedCum = 0;

  const updatedItems: ProjectScheduleItem[] = schedule.items.map((wbs) => {
    const prevActual = Math.max(0, Math.min(100, Number(wbs.actual_pct || 0)));
    const weight = Math.max(0, Number(wbs.weight_pct || 0));
    currentCum += (prevActual / 100) * weight;

    let proposedFromReport = pctByDirectWbsId.get(wbs.id) || 0;
    const allMatchedBoq = matchedBoqByWbsId.get(wbs.id) || [];
    const exclusiveBoq = allMatchedBoq.filter(
      (b) => (wbsIdsByBoqId.get(b.id)?.size || 0) <= 1
    );

    if (exclusiveBoq.length > 0 && (pctByBoqId.size > 0 || pctByBoqCode.size > 0)) {
      const values = exclusiveBoq.map((b) =>
        Math.max(0, Number(b.qty_boq || 0) * Number(b.harga_satuan || 0))
      );
      const totalVal = values.reduce((s, v) => s + v, 0);
      let coveredWeightedPct = 0;

      for (let i = 0; i < exclusiveBoq.length; i++) {
        const b = exclusiveBoq[i];
        const share = totalVal > 0 ? values[i] / totalVal : 1 / exclusiveBoq.length;
        const reportedPct = Math.max(
          pctByBoqId.get(b.id) || 0,
          pctByBoqCode.get((b.kode_boq || '').trim().toUpperCase()) || 0
        );
        coveredWeightedPct += share * reportedPct;
      }
      proposedFromReport = Math.max(proposedFromReport, round2(Math.min(100, coveredWeightedPct)));
    } else if (allMatchedBoq.length === 0) {
      const directCodePct = pctByBoqCode.get((wbs.wbs_code || '').trim().toUpperCase()) || 0;
      proposedFromReport = Math.max(proposedFromReport, round2(Math.min(100, directCodePct)));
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
      return {
        ...wbs,
        actual_pct: round2(nextActual),
        daily_status: nextActual >= 99.9 ? 'SELESAI' : prevActual <= 0 ? 'MULAI' : 'BERJALAN',
        actual_start_date: wbs.actual_start_date || report.report_date,
        actual_end_date: nextActual >= 99.9 ? wbs.actual_end_date || report.report_date : wbs.actual_end_date ?? null,
        delay_reason: null,
      };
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
  const sharingMeta = computeScheduleBoqSharingMeta(schedule.items, boqItems);
  const workItems: DailyWorkItem[] = [];
  let suggestedCum = 0;

  const updatedScheduleItems: ProjectScheduleItem[] = schedule.items.map((wbs) => {
    const prevActual = Math.max(0, Math.min(100, Number(wbs.actual_pct || 0)));
    const matchedBoq = matchBoqItemsToWbs(wbs, boqItems);
    const exclusiveBoq = matchedBoq.filter(
      (b) => (sharingMeta.shareCountByBoqId.get(b.id) || 1) <= 1
    );
    const linkableBoq = exclusiveBoq.length > 0 ? exclusiveBoq : matchedBoq;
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
      const boqLinks: DailyWorkBoqLink[] = linkableBoq.map((b) => ({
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
  'Pengamat Kontraktor': 0,
};

export function getRoleHierarchyRank(role?: ImpersonateRole | string | null): number {
  if (!role) return 1;
  if (role in ROLE_HIERARCHY_RANK) {
    return ROLE_HIERARCHY_RANK[role as ImpersonateRole];
  }
  if (/pengamat\s*\(?kontraktor\)?|contractor_observer/i.test(role)) return 0;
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
    const isContractorObserver = /pengamat\s*\(?kontraktor\)?|contractor_observer/i.test(actorRole || '');
    return {
      actorRank: 0,
      effectiveLockRank: 0,
      canEdit: false,
      isHigherCorrection: false,
      canClientReview: !isContractorObserver,
      lockedReason: isContractorObserver
        ? 'Peran Pengamat (Kontraktor) hanya memiliki akses pantau (read-only).'
        : undefined,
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
    const isContractorObserver = /pengamat\s*\(?kontraktor\)?|contractor_observer/i.test(actorRole || '');
    return {
      canEdit: false,
      lockedReason: isContractorObserver
        ? 'Peran Pengamat (Kontraktor) hanya memiliki akses pantau (read-only).'
        : 'Peran Pengamat (Klien) menggunakan jalur Penilaian Versi Klien.',
    };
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
    const sharingMeta = computeScheduleBoqSharingMeta(params.schedule.items, params.boqItems);
    for (const wbs of params.schedule.items) {
      const matchedBoq = matchBoqItemsToWbs(wbs, params.boqItems);
      const exclusiveBoq = matchedBoq.filter(
        (b) => (sharingMeta.shareCountByBoqId.get(b.id) || 1) <= 1
      );
      const linkableBoq = exclusiveBoq.length > 0 ? exclusiveBoq : matchedBoq;
      const wbsHaystack = `${wbs.wbs_code} ${wbs.boq_ref || ''} ${wbs.name} ${wbs.division_code || ''}`.toLowerCase();
      const matchingSubBoqs = linkableBoq.filter((b) => {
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

      const targetBoqs = matchingSubBoqs.length > 0 ? matchingSubBoqs : linkableBoq;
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
          boqLinks: linkableBoq.map((b) => ({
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

export interface ClientSuppliedGroupReadiness {
  groupKey: string;
  groupLabel: string;
  totalItems: number;
  arrivedItems: number;
  partialItems: number;
  installedItems: number;
  pendingItems: number;
  serviceScopeCount: number;
  readinessPct: number;
  samplePendingNames: string[];
  sampleServiceNames: string[];
}

export interface ClientSuppliedReadinessSummary {
  totalStockItems: number;
  arrivedStockItems: number;
  partialStockItems: number;
  installedStockItems: number;
  pendingStockItems: number;
  nonStockServiceCount: number;
  overallReadinessPct: number;
  groups: ClientSuppliedGroupReadiness[];
}

/**
 * Memantau kesiapan pasokan material & lingkup pekerjaan Jatah Klien Rp 0 (mis. By IMK:
 * Plafond Akustik I.F, Sanitary II.A, AC Split III.B, Gravel 2/3, Batu Pondasi, serta
 * 5 lingkup jasa langsung IV.A.5 & IV.B.5-8) sebagai indikator kesiapan non-bobot
 * tanpa mengganggu 100% bobot kontrak Kurva "S".
 */
export function evaluateClientSuppliedReadiness(
  materials: ItemBarang[],
  transactions: MutasiBarang[],
  clientName?: string
): ClientSuppliedReadinessSummary {
  const clientItems = (materials || []).filter((m) =>
    isClientProvidedRemark(m.keterangan, clientName)
  );
  if (clientItems.length === 0) {
    return {
      totalStockItems: 0,
      arrivedStockItems: 0,
      partialStockItems: 0,
      installedStockItems: 0,
      pendingStockItems: 0,
      nonStockServiceCount: 0,
      overallReadinessPct: 100,
      groups: [],
    };
  }

  const activeTx = (transactions || []).filter(
    (tx) => !EXCLUDED_TX_STATUSES.has(String(tx.status_dokumen || '').toUpperCase())
  );

  let totalStockItems = 0;
  let arrivedStockItems = 0;
  let partialStockItems = 0;
  let installedStockItems = 0;
  let nonStockServiceCount = 0;

  const groupMap = new Map<
    string,
    {
      label: string;
      total: number;
      arrived: number;
      partial: number;
      installed: number;
      serviceCount: number;
      pendingNames: string[];
      serviceNames: string[];
    }
  >();

  for (const m of clientItems) {
    const tokens = normalizeWbsTokens(m.kode_boq || '');
    const groupKey = tokens.length >= 2 ? `${tokens[0]}.${tokens[1]}` : tokens[0] || 'LAINNYA';
    const rawCat = (m.kategori || groupKey).split('/').pop()?.trim() || groupKey;
    const cleanLabel = `${groupKey} · ${rawCat.replace(/^[A-Z0-9.]+\s*-\s*/i, '').trim()}`;

    const grp = groupMap.get(groupKey) || {
      label: cleanLabel,
      total: 0,
      arrived: 0,
      partial: 0,
      installed: 0,
      serviceCount: 0,
      pendingNames: [],
      serviceNames: [],
    };

    if (m.is_stock_item === false || Number(m.qty_boq || 0) <= 0) {
      if (m.is_stock_item === false) {
        nonStockServiceCount += 1;
        grp.serviceCount += 1;
        if (grp.serviceNames.length < 4) grp.serviceNames.push(m.nama_barang);
        groupMap.set(groupKey, grp);
      }
      continue;
    }

    totalStockItems += 1;
    const targetQty = Number(m.qty_boq || 0);
    const qtyIn = activeTx
      .filter((tx) => tx.barang_id === m.id && tx.jenis === 'MASUK')
      .reduce((s, tx) => s + Number(tx.jumlah || 0), 0);
    const qtyOut = activeTx
      .filter((tx) => tx.barang_id === m.id && tx.jenis === 'KELUAR' && !tx.is_non_boq)
      .reduce((s, tx) => s + Number(tx.jumlah || 0), 0);

    const hasArrived = targetQty > 0 ? qtyIn >= targetQty * 0.95 : qtyIn > 0;
    const isPartial = !hasArrived && qtyIn > 0;
    const isInstalled = targetQty > 0 && qtyOut >= targetQty * 0.95;

    if (hasArrived) arrivedStockItems += 1;
    else if (isPartial) partialStockItems += 1;
    if (isInstalled) installedStockItems += 1;

    grp.total += 1;
    if (hasArrived) grp.arrived += 1;
    else {
      if (isPartial) grp.partial += 1;
      if (grp.pendingNames.length < 3) grp.pendingNames.push(m.nama_barang);
    }
    if (isInstalled) grp.installed += 1;
    groupMap.set(groupKey, grp);
  }

  const pendingStockItems = Math.max(0, totalStockItems - arrivedStockItems);
  const overallReadinessPct =
    totalStockItems > 0 ? round2((arrivedStockItems / totalStockItems) * 100) : 100;

  const groups: ClientSuppliedGroupReadiness[] = Array.from(groupMap.entries()).map(
    ([groupKey, g]) => ({
      groupKey,
      groupLabel: g.label,
      totalItems: g.total,
      arrivedItems: g.arrived,
      partialItems: g.partial,
      installedItems: g.installed,
      pendingItems: Math.max(0, g.total - g.arrived),
      serviceScopeCount: g.serviceCount,
      readinessPct: g.total > 0 ? round2((g.arrived / g.total) * 100) : 100,
      samplePendingNames: g.pendingNames,
      sampleServiceNames: g.serviceNames,
    })
  );

  return {
    totalStockItems,
    arrivedStockItems,
    partialStockItems,
    installedStockItems,
    pendingStockItems,
    nonStockServiceCount,
    overallReadinessPct,
    groups,
  };
}

// ============================================================================
// PARSER EXCEL (.xlsx/.xls), UPDATE STATUS KLERK (M/x/S), & PREVIEW DOMINO
// ============================================================================

function parseImkFlexibleNumber(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const str = String(raw || '').trim();
  if (!str || str === '-' || str === '#DIV/0!' || str === '#VALUE!') return 0;
  const isPct = str.includes('%');
  let cleaned = str.replace(/[%Rp\s]/gi, '');
  if (cleaned.includes(',') && cleaned.includes('.')) {
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (cleaned.includes(',')) {
    const parts = cleaned.split(',');
    cleaned = parts.length === 2 && parts[1].length <= 4 ? cleaned.replace(',', '.') : cleaned.replace(/,/g, '');
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return 0;
  return isPct ? num : num;
}

function parseImkFractionToPct(raw: unknown): number {
  const str = String(raw || '').trim();
  const hasPct = str.includes('%');
  const val = parseImkFlexibleNumber(raw);
  if (hasPct) return round4(val);
  // Format Excel IMK menyimpan persentase dalam desimal 0..1 (mis. 0.035 = 3.5%, 1 = 100%)
  if (val > 0 && val <= 1.0001) return round4(val * 100);
  return round4(val);
}

/**
 * Mengurai file Excel (.xlsx / .xls) baik format standar Kurva S maupun format IMK_Format_Laporan Progres.
 */
export function parseScheduleExcelBuffer(buffer: ArrayBuffer): ParsedScheduleCsvResult {
  try {
    const wb = XLSX.read(buffer, { type: 'array', cellDates: false });
    if (!wb.SheetNames || wb.SheetNames.length === 0) {
      return { success: false, warnings: [], error: 'File Excel tidak memiliki lembar kerja (sheet).' };
    }

    // 1. Cek apakah ada sheet standar Kurva S yang langsung cocok dengan parseScheduleCsv
    for (const sheetName of wb.SheetNames) {
      const sheet = wb.Sheets[sheetName];
      const csv = XLSX.utils.sheet_to_csv(sheet);
      const tryStd = parseScheduleCsv(csv);
      if (tryStd.success && tryStd.draft && tryStd.draft.items.length > 0) {
        return tryStd;
      }
    }

    // 2. Cek format IMK Multi-Section (RINGKASAN KURVA-S MINGGUAN + RINCIAN PROGRES PEKERJAAN)
    const allRows: string[][] = [];
    for (const sheetName of wb.SheetNames) {
      const sheet = wb.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: '' });
      for (const r of rows) {
        allRows.push((r || []).map((c) => String(c ?? '').trim()));
      }
    }

    const warnings: string[] = [];
    let startDate = getLocalDateIso();
    const weeklySeries: ScheduleWeeklyActualPoint[] = [];
    let inWeeklySummary = false;

    for (const row of allRows) {
      const joined = row.join(' ').toUpperCase();
      if (joined.includes('RINGKASAN KURVA-S MINGGUAN')) {
        inWeeklySummary = true;
        continue;
      }
      if (inWeeklySummary) {
        if (joined.includes('PERBANDINGAN PROGRES') || joined.includes('RINCIAN PROGRES')) {
          inWeeklySummary = false;
          continue;
        }
        const mCellIdx = row.findIndex((c) => /^M-?\d{1,2}$/i.test(c.trim()));
        if (mCellIdx >= 0) {
          const wkNum = Number(row[mCellIdx].replace(/[^0-9]/g, ''));
          if (wkNum === 1 && /^\d{4}-\d{2}-\d{2}/.test(row[0] || '')) {
            startDate = row[0].slice(0, 10);
          }
          const plannedPct = parseImkFractionToPct(row[mCellIdx + 1]);
          const rawAct = row[mCellIdx + 2];
          const actualPct =
            rawAct && rawAct !== '-' && !Number.isNaN(Number(parseImkFlexibleNumber(rawAct)))
              ? round2(parseImkFractionToPct(rawAct))
              : null;
          weeklySeries.push({
            week: wkNum,
            label: `M-${String(wkNum).padStart(2, '0')}`,
            plannedCumPct: round2(plannedPct),
            actualCumPct: actualPct,
          });
        }
      }
    }

    // Parse RINCIAN PROGRES PEKERJAAN
    const items: ProjectScheduleItem[] = [];
    let inDetail = false;
    let currentDivision = 'I. PEKERJAAN UTAMA';
    const seenWbsCodes = new Set<string>();
    const totalWeeks = Math.max(1, weeklySeries.length || 13);

    for (const row of allRows) {
      const joined = row.join(' ').toUpperCase();
      if (joined.includes('RINCIAN PROGRES PEKERJAAN')) {
        inDetail = true;
        continue;
      }
      if (!inDetail) continue;
      if (joined.includes('TOTAL PROGRES KESELURUHAN') || joined.includes('LOG MONITORING KENDALA CUACA')) {
        break;
      }
      const noColIdx = row.findIndex((c) => /^(?:[IVX]+|\d+\.\d+)$/i.test(c.trim()));
      if (noColIdx < 0) continue;
      const code = row[noColIdx].trim();
      const name = (row[noColIdx + 1] || '').trim();
      if (!name || /uraian pekerjaan/i.test(name)) continue;

      if (/^[IVX]+$/i.test(code)) {
        currentDivision = `${code.toUpperCase()}. ${name}`;
        continue;
      }

      // Sub-pekerjaan (e.g. 1.1, 2.1, 3.3)
      let uniqueCode = code;
      if (seenWbsCodes.has(uniqueCode.toUpperCase())) {
        const prefix = uniqueCode.split('.')[0];
        let subIdx = 1;
        while (seenWbsCodes.has(`${prefix}.${subIdx}`.toUpperCase())) subIdx += 1;
        uniqueCode = `${prefix}.${subIdx}`;
        warnings.push(`Kode WBS ganda "${code}" pada "${name}" dirapikan otomatis menjadi "${uniqueCode}".`);
      }
      seenWbsCodes.add(uniqueCode.toUpperCase());

      // Cari kolom angka bobot (antara col+2 .. col+5 tergantung ada tidaknya kolom BOQ)
      let weightPct = 0;
      let actualPct = 0;
      let actualStartDate: string | null = null;
      let actualEndDate: string | null = null;
      for (let c = noColIdx + 2; c < Math.min(row.length, noColIdx + 8); c += 1) {
        const val = row[c];
        if (!val) continue;
        const parsed = parseImkFractionToPct(val);
        if (weightPct === 0 && parsed > 0 && parsed <= 100 && !/^\d{4}-\d{2}-\d{2}$/.test(val)) {
          weightPct = parsed;
          const startCell = (row[c + 1] || '').trim();
          const endCell = (row[c + 2] || '').trim();
          if (/^\d{4}-\d{2}-\d{2}/.test(startCell)) actualStartDate = startCell.slice(0, 10);
          if (/^\d{4}-\d{2}-\d{2}/.test(endCell)) actualEndDate = endCell.slice(0, 10);
          // Cek kolom Realisasi (%) biasanya beberapa kolom setelah bobot
          const realCandidate = row[c + 5] || row[c + 4] || '';
          if (realCandidate && !/^\d{4}-\d{2}-\d{2}$/.test(realCandidate)) {
            actualPct = Math.max(0, Math.min(100, round2(parseImkFractionToPct(realCandidate))));
          }
          break;
        }
      }

      const fallbackStart = Math.min(totalWeeks, Math.max(1, Math.ceil((Number(code.split('.')[0]) || 1) * (totalWeeks / 7))));
      const startWk = actualStartDate
        ? Math.min(totalWeeks, Math.max(1, Math.floor(Math.max(0, diffDaysIso(startDate, actualStartDate)) / 7) + 1))
        : fallbackStart;
      const endWk = actualEndDate
        ? Math.min(totalWeeks, Math.max(startWk, Math.floor(Math.max(0, diffDaysIso(startDate, actualEndDate)) / 7) + 1))
        : Math.min(totalWeeks, startWk + 1);

      items.push({
        id: `xl-${uniqueCode}-${items.length + 1}`,
        wbs_code: uniqueCode,
        division_code: currentDivision,
        name,
        budget_rp: 0,
        weight_pct: round4(weightPct),
        start_week: startWk,
        end_week: endWk,
        weekly_weights: distributeItemWeeklyWeights(weightPct, startWk, endWk, totalWeeks),
        actual_pct: actualPct,
        daily_status: actualPct >= 99.9 ? 'SELESAI' : actualPct > 0 ? 'BERJALAN' : 'BELUM_MULAI',
        actual_start_date: actualStartDate,
        actual_end_date: actualEndDate,
      });
    }

    if (items.length === 0) {
      return {
        success: false,
        warnings,
        error: 'Format Excel tidak dikenali. Gunakan template CSV/Excel Kurva S atau format IMK Progres.',
      };
    }

    const weekDates: ProjectScheduleWeek[] = Array.from({ length: totalWeeks }, (_, i) => ({
      week: i + 1,
      label: `M${i + 1}`,
      date: addDaysToIso(startDate, i * 7),
    }));

    return {
      success: true,
      warnings,
      draft: {
        title: 'Time Schedule & Kurva "S" (Impor Excel)',
        revision: '01',
        start_date: startDate,
        total_weeks: totalWeeks,
        retention_days: 30,
        retention_date: addDaysToIso(addDaysToIso(weekDates[weekDates.length - 1].date, 7), 30),
        total_budget_rp: 0,
        week_dates: weekDates,
        weekly_actual_series: weeklySeries,
        items,
      },
    };
  } catch (err: any) {
    return {
      success: false,
      warnings: [],
      error: err?.message || 'Gagal membaca file Excel (.xlsx).',
    };
  }
}

/**
 * Memperbarui atau menyisipkan titik realisasi kumulatif mingguan pada minggu aktif.
 */
export function upsertWeeklyActualSeries(
  schedule: Pick<ProjectSchedule, 'start_date' | 'total_weeks' | 'week_dates' | 'weekly_actual_series'>,
  activeDateIso: string,
  newActualCumPct: number
): ScheduleWeeklyActualPoint[] {
  const totalWeeks = Math.max(1, schedule.total_weeks || schedule.week_dates.length || 12);
  const weekDates =
    schedule.week_dates.length > 0
      ? schedule.week_dates
      : Array.from({ length: totalWeeks }, (_, i) => ({
          week: i + 1,
          label: `M${i + 1}`,
          date: addDaysToIso(schedule.start_date, i * 7),
        }));
  const startDate = weekDates[0]?.date || schedule.start_date;
  const elapsedDays = Math.max(0, diffDaysIso(startDate, activeDateIso));
  const activeWeek = Math.min(totalWeeks, Math.max(1, Math.floor(elapsedDays / 7) + 1));

  const existingMap = new Map<number, ScheduleWeeklyActualPoint>();
  for (const pt of schedule.weekly_actual_series || []) {
    existingMap.set(Number(pt.week), { ...pt });
  }

  return weekDates.map((w) => {
    const prev = existingMap.get(w.week);
    if (w.week === activeWeek) {
      return {
        week: w.week,
        label: prev?.label || `M-${String(w.week).padStart(2, '0')}`,
        plannedCumPct: prev?.plannedCumPct ?? null,
        actualCumPct: round2(Math.max(0, Math.min(100, newActualCumPct))),
      };
    }
    return (
      prev || {
        week: w.week,
        label: `M-${String(w.week).padStart(2, '0')}`,
        plannedCumPct: null,
        actualCumPct: null,
      }
    );
  });
}

/**
 * Mekanisme input mudah untuk Klerk (M = Mulai, x = Berjalan, S = Selesai, T = Tertunda).
 * 100% independen dari Mutasi Barang gudang.
 */
export function applyClerkStatusUpdate(
  item: ProjectScheduleItem,
  status: ScheduleProgressStatus,
  dateIso: string = getLocalDateIso(),
  delayReason?: string
): ProjectScheduleItem {
  const durationWeeks = Math.max(1, Number(item.end_week || 1) - Number(item.start_week || 1) + 1);
  const dailyStepPct = round2(100 / (durationWeeks * 7));
  const prevPct = Math.max(0, Math.min(100, Number(item.actual_pct || 0)));

  if (status === 'SELESAI') {
    return {
      ...item,
      daily_status: 'SELESAI',
      actual_pct: 100,
      actual_start_date: item.actual_start_date || dateIso,
      actual_end_date: dateIso,
      delay_reason: null,
    };
  }

  if (status === 'MULAI') {
    const nextPct = prevPct > 0 ? prevPct : Math.min(95, Math.max(dailyStepPct, 5));
    return {
      ...item,
      daily_status: 'MULAI',
      actual_pct: round2(nextPct),
      actual_start_date: item.actual_start_date || dateIso,
      actual_end_date: null,
      delay_reason: null,
    };
  }

  if (status === 'BERJALAN') {
    const nextPct = Math.min(95, round2(prevPct + dailyStepPct));
    return {
      ...item,
      daily_status: 'BERJALAN',
      actual_pct: Math.max(prevPct, nextPct),
      actual_start_date: item.actual_start_date || dateIso,
      actual_end_date: null,
      delay_reason: null,
    };
  }

  if (status === 'TERTUNDA') {
    return {
      ...item,
      daily_status: 'TERTUNDA',
      delay_reason: delayReason?.trim() || item.delay_reason || 'Kendala lapangan / cuaca',
    };
  }

  return {
    ...item,
    daily_status: 'BELUM_MULAI',
    actual_pct: 0,
    actual_start_date: null,
    actual_end_date: null,
    delay_reason: null,
  };
}

/**
 * Menggeser minggu pelaksanaan seluruh sub-pekerjaan secara serentak (+N / -N minggu).
 */
export function shiftScheduleWeeks(
  items: ProjectScheduleItem[],
  deltaWeeks: number,
  totalWeeks: number
): ProjectScheduleItem[] {
  const safeTotal = Math.max(1, totalWeeks);
  return items.map((it) => {
    const span = Math.max(0, it.end_week - it.start_week);
    const nextStart = Math.max(1, Math.min(safeTotal, it.start_week + deltaWeeks));
    const nextEnd = Math.max(nextStart, Math.min(safeTotal, nextStart + span));
    return {
      ...it,
      start_week: nextStart,
      end_week: nextEnd,
      weekly_weights: distributeItemWeeklyWeights(it.weight_pct, nextStart, nextEnd, safeTotal),
    };
  });
}

export interface ScheduleDominoImpactPreview {
  exactWbsMatches: number;
  boqRefMatches: number;
  newWbsCount: number;
  removedWbsCount: number;
  preservedLockedCount: number;
  preservedClientReviewCount: number;
  affectedDailyReportsCount: number;
  totalBudgetDiffRp: number;
}

/**
 * Menghitung dampak domino sebelum menyimpan perubahan / penggantian jadwal induk.
 */
export function previewScheduleChangeImpact(
  existingSchedule: ProjectSchedule | null,
  nextItems: ProjectScheduleItem[],
  nextTotalBudgetRp: number,
  dailyReports: DailyProgressReport[],
  materials: ItemBarang[],
  options: { preserveByBoqRef: boolean }
): ScheduleDominoImpactPreview {
  if (!existingSchedule) {
    const boqTotal = materials.reduce(
      (s, m) => s + Math.max(0, Number(m.qty_boq || 0)) * Math.max(0, Number(m.harga_satuan || 0)),
      0
    );
    return {
      exactWbsMatches: 0,
      boqRefMatches: 0,
      newWbsCount: nextItems.length,
      removedWbsCount: 0,
      preservedLockedCount: 0,
      preservedClientReviewCount: 0,
      affectedDailyReportsCount: 0,
      totalBudgetDiffRp: round2(nextTotalBudgetRp - boqTotal),
    };
  }

  const prevByCode = new Map(existingSchedule.items.map((it) => [it.wbs_code.trim().toUpperCase(), it]));
  const nextCodes = new Set(nextItems.map((it) => it.wbs_code.trim().toUpperCase()));

  let exactWbsMatches = 0;
  let boqRefMatches = 0;
  let newWbsCount = 0;
  let preservedLockedCount = 0;
  let preservedClientReviewCount = 0;

  for (const nextIt of nextItems) {
    const exact = prevByCode.get(nextIt.wbs_code.trim().toUpperCase());
    if (exact) {
      exactWbsMatches += 1;
      if (Number(exact.locked_by_rank || 0) > 1) preservedLockedCount += 1;
      if (exact.client_review_status) preservedClientReviewCount += 1;
      continue;
    }

    if (options.preserveByBoqRef && nextIt.boq_ref) {
      const nextTokens = new Set(normalizeWbsTokens(nextIt.boq_ref));
      const matchedPrev = existingSchedule.items.find((prevIt) => {
        if (!prevIt.boq_ref) return false;
        return normalizeWbsTokens(prevIt.boq_ref).some((t) => nextTokens.has(t));
      });
      if (matchedPrev) {
        boqRefMatches += 1;
        if (Number(matchedPrev.locked_by_rank || 0) > 1) preservedLockedCount += 1;
        if (matchedPrev.client_review_status) preservedClientReviewCount += 1;
        continue;
      }
    }
    newWbsCount += 1;
  }

  const removedCodes = new Set<string>();
  for (const prevIt of existingSchedule.items) {
    if (!nextCodes.has(prevIt.wbs_code.trim().toUpperCase())) {
      removedCodes.add(prevIt.wbs_code.trim().toUpperCase());
    }
  }

  const affectedDailyReportsCount = dailyReports.filter(
    (r) =>
      !r.is_batal &&
      (r.work_items || []).some((wi) => wi.kode_boq && removedCodes.has(wi.kode_boq.trim().toUpperCase()))
  ).length;

  const boqTotal = materials.reduce(
    (s, m) => s + Math.max(0, Number(m.qty_boq || 0)) * Math.max(0, Number(m.harga_satuan || 0)),
    0
  );
  return {
    exactWbsMatches,
    boqRefMatches,
    newWbsCount,
    removedWbsCount: removedCodes.size,
    preservedLockedCount,
    preservedClientReviewCount,
    affectedDailyReportsCount,
    totalBudgetDiffRp: round2((nextTotalBudgetRp || existingSchedule.total_budget_rp) - boqTotal),
  };
}

/**
 * Mempertahankan progres aktual, status harian, kunci jabatan atasan, dan review klien saat ganti/update jadwal.
 */
export function reconcileScheduleDraftWithExisting(
  existingSchedule: ProjectSchedule | null,
  nextItems: ProjectScheduleItem[],
  options: { preserveByBoqRef: boolean }
): ProjectScheduleItem[] {
  if (!existingSchedule) return nextItems;
  const prevByCode = new Map(existingSchedule.items.map((it) => [it.wbs_code.trim().toUpperCase(), it]));

  return nextItems.map((it) => {
    let matched = prevByCode.get(it.wbs_code.trim().toUpperCase());
    if (!matched && options.preserveByBoqRef && it.boq_ref) {
      const nextTokens = new Set(normalizeWbsTokens(it.boq_ref));
      matched = existingSchedule.items.find(
        (prevIt) => prevIt.boq_ref && normalizeWbsTokens(prevIt.boq_ref).some((t) => nextTokens.has(t))
      );
    }
    if (!matched) return it;

    const incomingPct = Number(it.actual_pct || 0);
    return {
      ...it,
      actual_pct: incomingPct > 0 ? incomingPct : Number(matched.actual_pct || 0),
      daily_status: matched.daily_status ?? it.daily_status,
      actual_start_date: matched.actual_start_date ?? it.actual_start_date,
      actual_end_date: matched.actual_end_date ?? it.actual_end_date,
      delay_reason: matched.delay_reason ?? it.delay_reason,
      provider_responsibility: it.provider_responsibility ?? matched.provider_responsibility,
      actual_updated_at: matched.actual_updated_at,
      actual_updated_by: matched.actual_updated_by,
      locked_by_role: matched.locked_by_role,
      locked_by_rank: matched.locked_by_rank,
      correction_note: matched.correction_note,
      client_estimate_pct: matched.client_estimate_pct ?? null,
      client_reviewed_actual_pct: matched.client_reviewed_actual_pct ?? null,
      client_review_status: matched.client_review_status ?? null,
      client_estimate_note: matched.client_estimate_note ?? null,
      client_estimated_by: matched.client_estimated_by ?? null,
      client_estimated_at: matched.client_estimated_at ?? null,
    };
  });
}
