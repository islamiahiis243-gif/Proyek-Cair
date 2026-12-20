import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import QRCode from 'qrcode';
import { DailyPhotoAttachment, DailyProgressReport, ProjectMediaAsset, ProjectWeatherLog, TenantBranding } from '../types';
import {
  CLIENT_REQUEST_CATEGORY_LABEL,
  DailyMaterialDaySummary,
  EQUIPMENT_STATUS_LABEL,
  HSE_STATUS_LABEL,
  OVERALL_STATUS_META,
  WEATHER_CONDITION_LABEL,
  WORK_STATUS_LABEL,
  computeManpowerTotals,
  extractDailyWeatherLogsForDate,
  getClientRequestStatusLabel,
  getDirectDailyReportBadge,
} from './dailyProgressEngine';
import { formatDateTime } from './pdfGenerator';
import { getReceiptSignedUrl } from './receiptStorage';
import { renderScheduleCurveToCanvas } from './curveExporter';
import type { ScheduleCurvePoint } from './scheduleEngine';

export interface DailyProgressPdfOptions {
  printedBy?: string;
  mediaAssets?: ProjectMediaAsset[];
  weatherLogs?: ProjectWeatherLog[];
  curveChartData?: {
    title: string;
    subtitle: string;
    points: ScheduleCurvePoint[];
    currentWeek: number;
    autoLivePoints?: Array<{ week: number; autoLiveCumPct: number | null }>;
    isClientViewer: boolean;
  };
}

function addOneDayIso(dateStr?: string | null): string {
  if (!dateStr) return '';
  const d = new Date(`${dateStr.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatIndoDate(dateStr?: string | null): string {
  if (!dateStr) return '-';
  const d = new Date(`${dateStr.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

async function fetchImageAsDataUrl(url: string): Promise<string | null> {
  try {
    if (!url) return null;
    if (url.startsWith('data:image/')) return url;
    if (url.toLowerCase().includes('.pdf') || url.startsWith('data:application/pdf')) return null;
    const resolvedUrl = await getReceiptSignedUrl(url);
    if (!resolvedUrl) return null;
    const resp = await fetch(resolvedUrl, { mode: 'cors' });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    if (!blob.type.startsWith('image/')) return null;
    const rawDataUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
    if (!rawDataUrl) return null;
    // AUD-33: Konversi image/webp ke JPEG via canvas agar jsPDF dapat merender foto dari Feed/Reel
    if (blob.type === 'image/webp' || rawDataUrl.startsWith('data:image/webp')) {
      return await new Promise<string | null>((resolve) => {
        const img = new Image();
        img.onload = () => {
          try {
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth || img.width || 800;
            canvas.height = img.naturalHeight || img.height || 600;
            const ctx = canvas.getContext('2d');
            if (!ctx) return resolve(null);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0);
            resolve(canvas.toDataURL('image/jpeg', 0.88));
          } catch {
            resolve(null);
          }
        };
        img.onerror = () => resolve(null);
        img.src = rawDataUrl;
      });
    }
    return rawDataUrl;
  } catch {
    return null;
  }
}

function ensureSpace(doc: jsPDF, currentY: number, neededHeight: number): number {
  const pageHeight = doc.internal.pageSize.getHeight();
  if (currentY + neededHeight > pageHeight - 16) {
    doc.addPage();
    return 18;
  }
  return currentY;
}

function drawSectionHeading(doc: jsPDF, title: string, y: number): number {
  const nextY = ensureSpace(doc, y, 16);
  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setFillColor(241, 245, 249);
  doc.rect(14, nextY, pageWidth - 28, 7, 'F');
  doc.setDrawColor(59, 130, 246);
  doc.setLineWidth(0.8);
  doc.line(14, nextY, 14, nextY + 7);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(title, 17, nextY + 4.8);
  return nextY + 9.5;
}

/**
 * Menghasilkan PDF resmi Laporan Progres Harian (13 Poin Standar Konstruksi).
 * - 100% dinamis mengikuti tenantBranding (Kontraktor, Klien, Proyek).
 * - Aman untuk POV Klien (tidak memuat harga beli internal kontraktor).
 */
export async function generateDailyProgressPDF(
  report: DailyProgressReport,
  materialSummary: DailyMaterialDaySummary,
  branding: TenantBranding,
  options: DailyProgressPdfOptions = {}
): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  const contractorName = (branding.contractorName || 'Kontraktor Pelaksana').trim();
  const clientName = (branding.clientName || 'Pemilik Proyek / Klien').trim();
  const projectName = (branding.projectName || 'Proyek Aktif').trim();
  const overallLabel = OVERALL_STATUS_META[report.overall_status]?.label || report.overall_status;
  const weekNumber = report.day_number
    ? Math.ceil(report.day_number / 7)
    : options.curveChartData?.currentWeek || null;
  const showLocation =
    Boolean(report.location) &&
    report.location!.trim().toLowerCase() !== projectName.toLowerCase();

  // ============================================================================
  // HEADER KOP RESMI (POIN #1: IDENTITAS PROYEK, LOGO TENANT & PROYEK CAIR)
  // ============================================================================
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 36, 'F');

  let textStartX = 14;
  if (branding.contractorLogoUrl) {
    const logoDataUrl = await fetchImageAsDataUrl(branding.contractorLogoUrl);
    if (logoDataUrl) {
      const logoFormat = logoDataUrl.includes('image/png') ? 'PNG' : 'JPEG';
      try {
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(14, 6.5, 18, 18, 2, 2, 'F');
        doc.addImage(logoDataUrl, logoFormat, 15, 7.5, 16, 16, undefined, 'FAST');
        textStartX = 36;
      } catch {
        textStartX = 14;
      }
    }
  }

  // Identitas Aplikasi (Logo resmi Proyek Cair kanan atas, dengan fallback teks)
  const appLogoDataUrl = await fetchImageAsDataUrl('/wordsJPEG.JPG');
  let appLogoRendered = false;
  if (appLogoDataUrl) {
    try {
      const appLogoW = 36.3;
      const appLogoH = 10.5;
      doc.addImage(
        appLogoDataUrl,
        'JPEG',
        pageWidth - 14 - appLogoW,
        5.5,
        appLogoW,
        appLogoH,
        undefined,
        'FAST'
      );
      appLogoRendered = true;
    } catch {
      appLogoRendered = false;
    }
  }
  if (!appLogoRendered) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(96, 165, 250);
    doc.text('PROYEK CAIR', pageWidth - 14, 10.5, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(203, 213, 225);
    doc.text('Platform Operasional Proyek Konstruksi', pageWidth - 14, 14.5, { align: 'right' });
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('LAPORAN PROGRES HARIAN PROYEK', textStartX, 12);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.text(
    `Pelaksana: ${contractorName}   |   Pemilik Proyek / Klien: ${clientName}`,
    textStartX,
    18.5,
    { maxWidth: pageWidth - textStartX - 14 }
  );
  doc.text(
    `Proyek: ${projectName}${showLocation ? ` (${report.location})` : ''}`,
    textStartX,
    24,
    { maxWidth: pageWidth - textStartX - 14 }
  );
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(191, 219, 254);
  doc.text(
    `No. Laporan: ${report.report_no}   ·   Tanggal: ${formatIndoDate(report.report_date)}${report.day_number ? `   ·   Hari ke-${report.day_number}` : ''}${weekNumber ? `   ·   Minggu ke-${weekNumber} (M${weekNumber})` : ''}`,
    14,
    31.5
  );

  let y = 41;

  // ============================================================================
  // POIN #2: RINGKASAN EKSEKUTIF & STATUS LAPANGAN HARIAN
  // ============================================================================
  y = drawSectionHeading(doc, '1. Ringkasan Eksekutif & Status Lapangan Harian', y);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(30, 41, 59);
  const directBadge = getDirectDailyReportBadge(report, clientName);
  doc.text(`Status Lapangan: ${overallLabel}   |   Status Dokumen: ${directBadge.label}`, 14, y);
  y += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  const summaryLines = doc.splitTextToSize(
    report.executive_summary?.trim() || 'Belum ada ringkasan eksekutif tertulis.',
    pageWidth - 28
  );
  doc.text(summaryLines, 14, y);
  y += summaryLines.length * 4.2 + 4;

  // Ringkasan Baseline Kurva "S" vs Realisasi + Mitigasi 2-Pihak (aman multi-baris untuk nama klien panjang)
  if (typeof report.planned_cum_pct === 'number' || typeof report.actual_cum_pct === 'number') {
    const planned = Number(report.planned_cum_pct ?? 0);
    const actual = Number(report.actual_cum_pct ?? 0);
    const dev = Math.round((actual - planned) * 100) / 100;
    const perWbsAgreed =
      Array.isArray(report.wbs_progress) &&
      report.wbs_progress.some((wp) => typeof wp.client_estimate_pct === 'number')
        ? Math.round(
            report.wbs_progress.reduce((sum, wp) => {
              const w = Math.max(0, Number(wp.weight_pct || 0));
              const a = Math.max(0, Math.min(100, Number(wp.actual_pct || 0)));
              const c =
                typeof wp.client_estimate_pct === 'number'
                  ? Math.max(0, Math.min(100, Number(wp.client_estimate_pct)))
                  : a;
              return sum + (Math.min(a, c) / 100) * w;
            }, 0) * 100
          ) / 100
        : null;
    const clientEstCum = report.review_meta?.client_estimated_cum_pct;
    const agreedZonePct =
      perWbsAgreed !== null
        ? perWbsAgreed
        : typeof clientEstCum === 'number'
        ? Math.min(actual, clientEstCum)
        : null;

    const clientEstLine =
      typeof clientEstCum === 'number'
        ? `   |   Versi ${clientName}: ${clientEstCum.toFixed(2)}%   |   Zona Sepakat Bersama: ${(agreedZonePct ?? Math.min(actual, clientEstCum)).toFixed(2)}%`
        : '';
    const extraNotes = [
      report.review_meta?.correction_note
        ? `Catatan Koreksi (${report.review_meta.corrected_by_role || 'Atasan'}): ${report.review_meta.correction_note}`
        : '',
      report.review_meta?.client_review_note
        ? `Catatan ${clientName}: ${report.review_meta.client_review_note}`
        : '',
    ].filter(Boolean);

    const dayInWeek = report.day_number ? ((report.day_number - 1) % 7) + 1 : null;
    const weekEndPoint =
      weekNumber && options.curveChartData?.points
        ? options.curveChartData.points.find((p) => p.week === weekNumber)
        : undefined;
    const weekEndPlanned = weekEndPoint ? Number(weekEndPoint.plannedCumPct) : null;
    const weekEndDev =
      weekEndPlanned !== null ? Math.round((actual - weekEndPlanned) * 100) / 100 : null;
    const weekEndSummary =
      weekEndPlanned !== null && weekNumber
        ? `   |   Target Akhir M${weekNumber}: ${weekEndPlanned.toFixed(2)}% (${weekEndDev! >= 0 ? '+' : ''}${weekEndDev!.toFixed(2)}%)`
        : '';

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    const scurveLines = doc.splitTextToSize(
      `Progres Kurva "S":   Target Harian${weekNumber && dayInWeek ? ` (M${weekNumber} H-${dayInWeek})` : ''}: ${planned.toFixed(2)}%   |   Realisasi Kontraktor: ${actual.toFixed(2)}% (${dev >= 0 ? '+' : ''}${dev.toFixed(2)}%)${weekEndSummary}${clientEstLine}`,
      pageWidth - 34
    );
    const noteLines =
      extraNotes.length > 0 ? doc.splitTextToSize(extraNotes.join(' · '), pageWidth - 34) : [];
    const boxH = Math.max(10, scurveLines.length * 4 + noteLines.length * 3.8 + 4);

    doc.setFillColor(240, 253, 244);
    doc.setDrawColor(167, 243, 208);
    doc.roundedRect(14, y, pageWidth - 28, boxH, 1.5, 1.5, 'FD');
    doc.setTextColor(22, 101, 52);
    doc.text(scurveLines, 17, y + 5.2);
    if (noteLines.length > 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(51, 65, 85);
      doc.text(noteLines, 17, y + 5.2 + scurveLines.length * 4);
    }
    y += boxH + 4;
  }

  // Sematkan Grafik Kurva "S" + Tabel Angka Mingguan (mode Terang untuk kertas PDF)
  if (options?.curveChartData && options.curveChartData.points.length > 0) {
    const renderedCurve = renderScheduleCurveToCanvas({
      ...options.curveChartData,
      showAllPointLabels: false,
      showWeeklyTable: true,
      isDark: false,
    });
    if (renderedCurve) {
      const targetW = pageWidth - 28;
      const targetH = (renderedCurve.height / renderedCurve.width) * targetW;
      if (y + targetH + 6 > pageHeight - 16) {
        doc.addPage();
        y = 18;
      }
      doc.addImage(renderedCurve.dataUrl, 'PNG', 14, y, targetW, targetH);
      y += targetH + 5;
    }
  }

  // ============================================================================
  // POIN #3: CAPAIAN PEKERJAAN FISIK (TERTAUT BOQ)
  // ============================================================================
  y = drawSectionHeading(doc, '2. Capaian Pekerjaan Fisik & Tautan BOQ', y);
  const workBody =
    (report.work_items || []).length > 0
      ? report.work_items.map((w, i) => {
          const boqCodes =
            Array.isArray(w.boq_links) && w.boq_links.length > 0
              ? w.boq_links.map((l) => l.kode_boq).filter(Boolean).join(', ')
              : w.kode_boq || '';
          return [
            String(i + 1),
            w.area_zona || '-',
            `${w.uraian_pekerjaan}${boqCodes ? `\n[BOQ: ${boqCodes}]` : ''}${w.catatan?.trim() ? `\nCatatan: ${w.catatan.trim()}` : ''}${w.metode_alat ? `\nAlat/Metode: ${w.metode_alat}` : ''}`,
            w.target_rencana || '-',
            `${Number(w.realisasi_volume || 0).toLocaleString('id-ID')} ${w.satuan || ''}`.trim(),
            `${Number(w.progress_persen || 0)}%`,
            WORK_STATUS_LABEL[w.status] || w.status,
          ];
        })
      : [['-', '-', 'Belum ada catatan capaian pekerjaan fisik pada tanggal ini.', '-', '-', '-', '-']];

  autoTable(doc, {
    startY: y,
    head: [['No', 'Area / Zona', 'Uraian Pekerjaan', 'Rencana', 'Realisasi', 'Progres', 'Status']],
    body: workBody,
    styles: { fontSize: 7.5, cellPadding: 2, textColor: [30, 41, 59] },
    headStyles: { fillColor: [30, 64, 175], textColor: [255, 255, 255], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 14, right: 14 },
  });
  y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 20;
  y += 5;

  // ============================================================================
  // POIN #4 & #5: REKAP TENAGA KERJA & LOG PERALATAN
  // ============================================================================
  const manpowerTotals = computeManpowerTotals(report);
  y = drawSectionHeading(
    doc,
    `3. Rekap Tenaga Kerja (${manpowerTotals.totalWorkers} Personel · ${manpowerTotals.totalManHours} Jam-Orang)`,
    y
  );
  const manpowerBody =
    (report.manpower_logs || []).length > 0
      ? report.manpower_logs.map((m, i) => {
          const totalMh = ((Number(m.jumlah_orang) || 0) * ((Number(m.jam_normal) || 0) + (Number(m.jam_lembur) || 0))).toFixed(1);
          return [
            String(i + 1),
            m.jabatan_keahlian || '-',
            String(m.jumlah_orang || 0),
            `${m.jam_normal || 0} jam`,
            `${m.jam_lembur || 0} jam`,
            `${totalMh} jam`,
            m.keterangan || '-',
          ];
        })
      : [['-', 'Belum ada pencatatan tenaga kerja.', '-', '-', '-', '-', '-']];

  autoTable(doc, {
    startY: y,
    head: [['No', 'Peran / Keahlian', 'Jumlah', 'Jam Normal', 'Lembur', 'Total Jam-Orang', 'Keterangan']],
    body: manpowerBody,
    styles: { fontSize: 7.5, cellPadding: 2 },
    headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold' },
    margin: { left: 14, right: 14 },
  });
  y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 18;
  y += 5;

  y = drawSectionHeading(doc, '4. Log Peralatan & Alat Kerja', y);
  const equipBody =
    (report.equipment_logs || []).length > 0
      ? report.equipment_logs.map((e, i) => [
          String(i + 1),
          e.nama_alat || '-',
          `${e.jumlah_unit || 0} unit`,
          EQUIPMENT_STATUS_LABEL[e.status] || e.status,
          `${e.jam_operasi || 0} jam`,
          e.keterangan || '-',
        ])
      : [['-', 'Tidak ada log peralatan khusus pada tanggal ini.', '-', '-', '-', '-']];

  autoTable(doc, {
    startY: y,
    head: [['No', 'Nama Peralatan / Alat Berat', 'Unit', 'Status', 'Jam Operasi', 'Keterangan']],
    body: equipBody,
    styles: { fontSize: 7.5, cellPadding: 2 },
    headStyles: { fillColor: [71, 85, 105], textColor: [255, 255, 255], fontStyle: 'bold' },
    margin: { left: 14, right: 14 },
  });
  y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 18;
  y += 5;

  // ============================================================================
  // POIN #6: LOG MATERIAL MASUK & TERPAKAI HARI INI (AUTO-PULL MUTASI BARANG)
  // ============================================================================
  y = drawSectionHeading(
    doc,
    `5. Log Material Masuk & Terpakai Hari Ini (Otomatis dari Gudang · ${materialSummary.items.length} Jenis)`,
    y
  );
  const matBody =
    materialSummary.items.length > 0
      ? materialSummary.items.map((m, i) => [
          String(i + 1),
          m.nama_barang,
          m.satuan,
          m.qty_masuk > 0 ? `+${m.qty_masuk.toLocaleString('id-ID')}` : '-',
          m.qty_keluar > 0 ? `-${m.qty_keluar.toLocaleString('id-ID')}` : '-',
          m.sumber_label,
          m.catatan_ringkas,
        ])
      : [['-', 'Tidak ada mutasi material fisik pada tanggal laporan ini.', '-', '-', '-', '-', '-']];

  autoTable(doc, {
    startY: y,
    head: [['No', 'Nama Material', 'Satuan', 'Masuk', 'Terpakai', 'Sumber Pasokan', 'Peruntukan']],
    body: matBody,
    styles: { fontSize: 7.5, cellPadding: 2 },
    headStyles: { fillColor: [5, 150, 105], textColor: [255, 255, 255], fontStyle: 'bold' },
    margin: { left: 14, right: 14 },
  });
  y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 18;
  y += 5;

  // ============================================================================
  // POIN #7: KENDALA LAPANGAN & TINDAKAN KOREKTIF
  // ============================================================================
  y = drawSectionHeading(doc, '6. Pekerjaan Tertunda, Kendala Lapangan & Mitigasi', y);
  const issueBody =
    (report.issues_logs || []).length > 0
      ? report.issues_logs.map((iss, i) => [
          String(i + 1),
          iss.area_pekerjaan || '-',
          iss.kendala || '-',
          iss.tindakan_korektif || '-',
          iss.pic || '-',
          iss.status === 'SELESAI' ? 'Selesai' : 'Terbuka',
        ])
      : [['-', '-', 'Tidak ada kendala signifikan yang dilaporkan hari ini.', '-', '-', '-']];

  autoTable(doc, {
    startY: y,
    head: [['No', 'Area / Pekerjaan', 'Kendala / Hambatan', 'Tindakan Korektif / Mitigasi', 'PIC', 'Status']],
    body: issueBody,
    styles: { fontSize: 7.5, cellPadding: 2 },
    headStyles: { fillColor: [180, 83, 9], textColor: [255, 255, 255], fontStyle: 'bold' },
    margin: { left: 14, right: 14 },
  });
  y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 18;
  y += 5;

  // ============================================================================
  // POIN #8 & #9: K3 (SMKK/HSE) & LOG CUACA
  // ============================================================================
  y = drawSectionHeading(doc, '7. Pengendalian K3 (SMKK / HSE), Mutu & Log Cuaca Lapangan', y);
  const hse = report.hse_data || {
    status_k3: 'NIHIL_KECELAKAAN' as const,
    toolbox_meeting_done: true,
    apd_wajib_lengkap: true,
    izin_kerja_ptw_aktif: true,
    housekeeping_baik: true,
  };
  autoTable(doc, {
    startY: y,
    head: [['Status K3 Harian', 'Toolbox Meeting', 'APD Wajib', 'Izin Kerja (PTW)', 'Housekeeping']],
    body: [
      [
        HSE_STATUS_LABEL[hse.status_k3] || hse.status_k3,
        hse.toolbox_meeting_done ? 'Terlaksana' : 'Belum',
        hse.apd_wajib_lengkap ? 'Lengkap' : 'Perlu Perhatian',
        hse.izin_kerja_ptw_aktif ? 'Aktif / Valid' : 'Tidak Berlaku / Belum',
        hse.housekeeping_baik ? 'Rapi & Aman' : 'Perlu Pembenahan',
      ],
    ],
    styles: { fontSize: 7.5, cellPadding: 2 },
    headStyles: { fillColor: [22, 101, 52], textColor: [255, 255, 255], fontStyle: 'bold' },
    margin: { left: 14, right: 14 },
  });
  y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 16;

  if (hse.catatan_k3_mutu?.trim()) {
    y += 3;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(51, 65, 85);
    const k3Lines = doc.splitTextToSize(`Catatan K3 & Mutu: ${hse.catatan_k3_mutu.trim()}`, pageWidth - 28);
    doc.text(k3Lines, 14, y);
    y += k3Lines.length * 4 + 2;
  } else {
    y += 3;
  }

  // Gunakan sumber kebenaran project_weather_logs bila tersedia (agar catatan hujan yang sudah dihapus tidak muncul kembali di PDF)
  const effectivePdfWeather = options.weatherLogs
    ? extractDailyWeatherLogsForDate(options.weatherLogs, report.report_date).entries
    : (report.weather_logs || []).filter(
        (w) => !w.id?.startsWith('wx-default-') && !w.id?.startsWith('wx-issue-')
      );

  const weatherBody =
    effectivePdfWeather.length > 0
      ? effectivePdfWeather.map((w) => [
          w.rentang_jam || '-',
          WEATHER_CONDITION_LABEL[w.kondisi] || w.kondisi,
          w.dampak === 'HENTI_KERJA'
            ? `Henti Kerja (${w.durasi_henti_menit || 0} menit)`
            : 'Kerja Normal',
          w.catatan || '-',
        ])
      : [['-', 'Belum ada catatan cuaca/hujan', '-', '-']];

  autoTable(doc, {
    startY: y,
    head: [['Rentang Jam', 'Kondisi Cuaca', 'Dampak ke Pekerjaan', 'Keterangan']],
    body: weatherBody,
    styles: { fontSize: 7.5, cellPadding: 2 },
    headStyles: { fillColor: [3, 105, 161], textColor: [255, 255, 255], fontStyle: 'bold' },
    margin: { left: 14, right: 14 },
  });
  y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 18;
  y += 5;

  // ============================================================================
  // RENCANA KERJA OPERASIONAL ESOK HARI (OTOMATIS H+1) & RINGKASAN PERMOHONAN
  // ============================================================================
  const nextDayIso = addOneDayIso(report.report_date);
  const nextDayLabel = nextDayIso ? formatIndoDate(nextDayIso) : 'Esok Hari';
  y = drawSectionHeading(doc, `8. Rencana Kerja Operasional Esok Hari (${nextDayLabel})`, y);
  const planBody =
    (report.next_day_plan || []).length > 0
      ? report.next_day_plan.map((p, i) => [
          String(i + 1),
          p.area_zona || '-',
          p.rencana_pekerjaan || '-',
          p.target_output || '-',
          p.kebutuhan_sumber_daya || '-',
        ])
      : [['-', '-', 'Belum ada rencana kerja esok hari yang dicatat.', '-', '-']];

  autoTable(doc, {
    startY: y,
    head: [['No', 'Area / Zona', 'Rencana Pekerjaan', 'Target Output', 'Kebutuhan Sumber Daya']],
    body: planBody,
    styles: { fontSize: 7.5, cellPadding: 2 },
    headStyles: { fillColor: [67, 56, 202], textColor: [255, 255, 255], fontStyle: 'bold' },
    margin: { left: 14, right: 14 },
  });
  y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 18;

  if ((report.client_requests || []).length > 0) {
    y = ensureSpace(doc, y + 4, 16);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(30, 64, 175);
    doc.text(
      `Rincian Permohonan Material / Peralatan / Izin Kerja (untuk ${nextDayLabel}):`,
      14,
      y
    );
    y += 4.2;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(51, 65, 85);
    for (const req of report.client_requests) {
      const lineText = `• ${req.jenis_izin_ptw ? `[${req.jenis_izin_ptw}] ` : ''}${req.uraian_permohonan}${
        req.spesifikasi_jumlah ? ` (${req.spesifikasi_jumlah})` : ''
      }`;
      const wrapped = doc.splitTextToSize(lineText, pageWidth - 30);
      y = ensureSpace(doc, y, wrapped.length * 3.8 + 2);
      doc.text(wrapped, 16, y);
      y += wrapped.length * 3.8 + 1;
    }
  }
  y += 4;

  // ============================================================================
  // PERMOHONAN DUKUNGAN KLIEN
  // ============================================================================
  y = drawSectionHeading(doc, `9. Permohonan Dukungan Klien (${clientName})`, y);
  const reqBody =
    (report.client_requests || []).length > 0
      ? report.client_requests.map((req, i) => [
          String(i + 1),
          CLIENT_REQUEST_CATEGORY_LABEL[req.kategori] || req.kategori,
          `${req.jenis_izin_ptw ? `[${req.jenis_izin_ptw}] ` : ''}${req.uraian_permohonan}${
            req.spesifikasi_jumlah ? `\n(${req.spesifikasi_jumlah})` : ''
          }${req.nomor_ptw ? `\nNo. PTW: ${req.nomor_ptw}` : ''}`,
          req.kebutuhan_tanggal
            ? `${formatIndoDate(req.kebutuhan_tanggal)}${
                req.berlaku_sampai ? `\nBerlaku s.d. ${formatIndoDate(req.berlaku_sampai)}` : ''
              }${
                req.tanggal_rencana_kembali
                  ? `\nKembali: ${formatIndoDate(req.tanggal_rencana_kembali)}`
                  : ''
              }`
            : '-',
          req.prioritas === 'MENDESAK' ? 'Mendesak' : 'Normal',
          `${getClientRequestStatusLabel(req)}${
            req.sumber_konfirmasi === 'KLIEN_APLIKASI'
              ? '\n(Konfirmasi Klien)'
              : req.sumber_konfirmasi === 'KOORDINASI_LAPANGAN'
              ? '\n(Koordinasi Lapangan)'
              : ''
          }`,
          req.tanggapan_klien || '-',
        ])
      : [['-', '-', `Tidak ada pengajuan permohonan dukungan kepada ${clientName} pada laporan ini.`, '-', '-', '-', '-']];

  autoTable(doc, {
    startY: y,
    head: [['No', 'Kategori', 'Uraian Permohonan', 'Target Tanggal', 'Prioritas', 'Status Persetujuan', 'Komentar / Tanggapan Klien']],
    body: reqBody,
    styles: { fontSize: 7.3, cellPadding: 2 },
    headStyles: { fillColor: [126, 34, 206], textColor: [255, 255, 255], fontStyle: 'bold' },
    margin: { left: 14, right: 14 },
  });
  y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 18;
  y += 6;

  // Daftar Lampiran PDF & Klip Video Reel Resmi pada tanggal/laporan ini (100% aman POV Klien: tidak bocorkan kanal KOORDINASI)
  const officialMediaAssets = (options.mediaAssets || []).filter(
    (a) => (a.reel_channel || 'RESMI') === 'RESMI' && a.share_with_client !== false
  );
  const docAndVideoAssets = officialMediaAssets.filter(
    (a) =>
      (a.daily_report_id === report.id || a.media_date === report.report_date) &&
      (a.media_type === 'PDF' || a.media_type === 'VIDEO')
  );
  if (docAndVideoAssets.length > 0) {
    y = ensureSpace(doc, y, 24);
    y = drawSectionHeading(doc, '9b. Lampiran Dokumen PDF & Klip Video Reel Harian', y);
    autoTable(doc, {
      startY: y,
      head: [['No', 'Jenis', 'Nama Berkas / Keterangan', 'Area / WBS']],
      body: docAndVideoAssets.map((a, i) => [
        String(i + 1),
        a.media_type === 'VIDEO'
          ? `Video Mikro${a.duration_sec ? ` (${a.duration_sec} dtk)` : ''}`
          : 'Dokumen PDF',
        a.caption || a.file_name || '-',
        [a.wbs_code, a.area_zona].filter(Boolean).join(' · ') || '-',
      ]),
      styles: { fontSize: 7.5, cellPadding: 2 },
      headStyles: { fillColor: [79, 70, 229], textColor: [255, 255, 255], fontStyle: 'bold' },
      margin: { left: 14, right: 14 },
    });
    y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 14;
    y += 5;
  }

  // ============================================================================
  // LEMBAR PENERBITAN, KOREKSI ATASAN & KESEPAKATAN / TINJAUAN KLIEN
  // ============================================================================
  y = ensureSpace(doc, y, 52);
  y = drawSectionHeading(doc, '10. Penerbitan Pelaksana, Koreksi Atasan & Kesepakatan Klien', y);

  const colW = (pageWidth - 28) / 3;
  const clientReviewStamp =
    report.review_meta?.client_review_status === 'BEDA_PANDANG'
      ? `${report.review_meta.client_reviewed_by || clientName} (Catatan/Estimasi)`
      : report.review_meta?.client_review_status === 'SEPAKAT' || report.client_acknowledged_by
      ? `${report.review_meta?.client_reviewed_by || report.client_acknowledged_by} (Sepakat)`
      : '(Belum Ditinjau Klien)';
  const signBoxes = [
    {
      title: 'Diterbitkan Oleh',
      sub: `Pelaksana · ${contractorName}`,
      name: report.created_by_name || '-',
    },
    {
      title: 'Koreksi Atasan (Opsional)',
      sub: report.review_meta?.corrected_by_role || 'Berlaku Langsung Tanpa Antrean',
      name: report.review_meta?.corrected_by_name || '(Sesuai Laporan Pelaksana)',
    },
    {
      title: 'Tinjauan / Kesepakatan Klien',
      sub: `Klien · ${clientName}`,
      name: clientReviewStamp,
    },
  ];

  signBoxes.forEach((b, idx) => {
    const x = 14 + idx * colW;
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.rect(x, y, colW - 2, 24);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(30, 41, 59);
    doc.text(b.title, x + 2, y + 4.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text(b.sub, x + 2, y + 8.5, { maxWidth: colW - 5 });
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(15, 23, 42);
    doc.text(b.name, x + 2, y + 20.5, { maxWidth: colW - 5 });
  });

  if (report.tte_qr_code) {
    try {
      const qrDataUrl = await QRCode.toDataURL(report.tte_qr_code, { width: 120, margin: 1 });
      doc.addImage(qrDataUrl, 'PNG', pageWidth - 36, y + 26, 20, 20);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(71, 85, 105);
      doc.text(`Verifikasi TTE: ${report.tte_qr_code}`, 14, y + 32);
      doc.text(
        `Dicetak: ${formatDateTime(new Date().toISOString())}${options.printedBy ? ` oleh ${options.printedBy}` : ''}`,
        14,
        y + 36.5
      );
    } catch {
      // Abaikan kegagalan render QR bila offline/kanvas terbatas
    }
  }

  // ============================================================================
  // POIN #11: LAMPIRAN FOTO DOKUMENTASI LAPANGAN (GRID 2 KOLOM — TERMASUK FOTO REEL RESMI TERTAUT)
  // ============================================================================
  const directPhotos = report.photo_attachments || [];
  const seenPhotoIds = new Set(directPhotos.map((p) => p.id).filter(Boolean));
  const seenPhotoUrls = new Set(directPhotos.map((p) => p.url).filter(Boolean));
  const linkedReelPhotos: DailyPhotoAttachment[] = officialMediaAssets
    .filter(
      (a) =>
        a.daily_report_id === report.id &&
        a.media_type === 'PHOTO' &&
        !seenPhotoIds.has(a.id) &&
        !seenPhotoUrls.has(a.media_url)
    )
    .map((a) => ({
      id: a.id,
      url: a.media_url,
      caption: a.caption || a.file_name || 'Dokumentasi Reel Resmi',
      area: a.area_zona,
      taken_at: a.created_at,
    }));
  const photos = [...directPhotos, ...linkedReelPhotos];
  if (photos.length > 0) {
    doc.addPage();
    let py = drawSectionHeading(
      doc,
      `11. Lampiran Foto Dokumentasi Lapangan (${photos.length} Foto)`,
      16
    );
    const cellW = (pageWidth - 34) / 2;
    const cellH = 62;

    for (let i = 0; i < photos.length; i++) {
      const col = i % 2;
      if (col === 0 && py + cellH + 14 > pageHeight - 16) {
        doc.addPage();
        py = 18;
      }
      const x = 14 + col * (cellW + 6);
      const photo = photos[i];

      doc.setDrawColor(226, 232, 240);
      doc.rect(x, py, cellW, cellH + 10);

      const dataUrl = await fetchImageAsDataUrl(photo.url);
      if (dataUrl) {
        const format = dataUrl.includes('image/png') ? 'PNG' : 'JPEG';
        try {
          doc.addImage(dataUrl, format, x + 2, py + 2, cellW - 4, cellH - 4, undefined, 'FAST');
        } catch {
          doc.setFontSize(8);
          doc.text('Pratinjau foto tidak tersedia', x + 4, py + 28);
        }
      } else {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(7.5);
        doc.setTextColor(100, 116, 139);
        doc.text('Foto terlampir di penyimpanan cloud', x + 4, py + 28);
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(15, 23, 42);
      const cap = `${i + 1}. ${photo.caption || 'Dokumentasi Lapangan'}${photo.area ? ` (${photo.area})` : ''}`;
      doc.text(cap, x + 2, py + cellH + 4, { maxWidth: cellW - 4 });

      if (col === 1 || i === photos.length - 1) {
        py += cellH + 14;
      }
    }
  }

  // Nomor halaman pada semua lembar
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `${report.report_no}  ·  ${projectName}  ·  Diterbitkan melalui Proyek Cair  ·  Halaman ${p} dari ${totalPages}`,
      pageWidth / 2,
      pageHeight - 8,
      { align: 'center' }
    );
  }

  const safeFile = `${report.report_no.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`;
  doc.save(safeFile);
}
