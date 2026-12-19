import type { ScheduleCurvePoint } from './scheduleEngine';
import { getLocalDateIso } from './dailyProgressEngine';

export interface ExportScheduleCurveParams {
  format: 'png' | 'pdf';
  title: string;
  subtitle: string;
  points: ScheduleCurvePoint[];
  currentWeek: number;
  autoLivePoints?: Array<{ week: number; autoLiveCumPct: number | null }>;
  isClientViewer: boolean;
  showAllPointLabels: boolean;
  showWeeklyTable: boolean;
  isDark: boolean;
}

export interface RenderedScheduleCurve {
  dataUrl: string;
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
}

/**
 * Merender Grafik Kurva S beserta Tabel Angka Mingguan ke Canvas HD (2x).
 * Tidak memakai html2canvas sehingga bebas dari bug CSS oklch/oklab Tailwind v4.
 */
export function renderScheduleCurveToCanvas(
  params: Omit<ExportScheduleCurveParams, 'format'>
): RenderedScheduleCurve | null {
  const {
    title,
    subtitle,
    points,
    currentWeek,
    autoLivePoints = [],
    isClientViewer,
    showAllPointLabels,
    showWeeklyTable,
    isDark,
  } = params;

  if (!points || points.length === 0) return null;

  const showAutoLive = !isClientViewer && autoLivePoints.length > 0;
  const tableRowsCount = showAutoLive ? 4 : 3;
  const w = 1280;
  const tableBlockH = showWeeklyTable ? 48 + (tableRowsCount + 1) * 32 : 0;
  const h = 420 + tableBlockH;
  const scale = 2;

  const canvas = document.createElement('canvas');
  canvas.width = w * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context tidak tersedia.');
  ctx.scale(scale, scale);

  const c = isDark
    ? {
        bg: '#0f172a',
        border: '#1e293b',
        title: '#f8fafc',
        sub: '#94a3b8',
        grid: '#1e293b',
        axis: '#94a3b8',
        plan: '#3b82f6',
        planText: '#93c5fd',
        actual: '#10b981',
        actualText: '#6ee7b7',
        gudang: '#a855f7',
        gudangText: '#d8b4fe',
        tableBg: '#020617',
        tableLine: '#1e293b',
        currentColBg: 'rgba(245, 158, 11, 0.14)',
        currentText: '#fbbf24',
        negText: '#fb7185',
        muted: '#475569',
      }
    : {
        bg: '#ffffff',
        border: '#e2e8f0',
        title: '#0f172a',
        sub: '#64748b',
        grid: '#e2e8f0',
        axis: '#64748b',
        plan: '#2563eb',
        planText: '#1d4ed8',
        actual: '#059669',
        actualText: '#047857',
        gudang: '#9333ea',
        gudangText: '#7e22ce',
        tableBg: '#f8fafc',
        tableLine: '#e2e8f0',
        currentColBg: 'rgba(245, 158, 11, 0.16)',
        currentText: '#d97706',
        negText: '#e11d48',
        muted: '#94a3b8',
      };

  // 1. Latar kartu
  ctx.fillStyle = c.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = c.border;
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, w - 2, h - 2);

  // 2. Legenda kanan atas (digambar lebih dulu agar batas kiri legenda diketahui untuk judul)
  let legX = w - 28;
  ctx.font = '600 13px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'right';

  if (showAutoLive) {
    const latestG = [...autoLivePoints].reverse().find((a) => a.autoLiveCumPct !== null)?.autoLiveCumPct;
    const gLabel = `Info Gudang${latestG != null ? ` (${latestG.toFixed(1)}%)` : ''}`;
    ctx.fillStyle = c.gudangText;
    ctx.fillText(gLabel, legX, 38);
    const tw = ctx.measureText(gLabel).width;
    ctx.strokeStyle = c.gudang;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(legX - tw - 24, 34);
    ctx.lineTo(legX - tw - 8, 34);
    ctx.stroke();
    ctx.setLineDash([]);
    legX -= tw + 42;
  }

  const actLabel = 'Realisasi Resmi';
  ctx.fillStyle = c.actualText;
  ctx.fillText(actLabel, legX, 38);
  const actW = ctx.measureText(actLabel).width;
  ctx.fillStyle = c.actual;
  ctx.beginPath();
  ctx.arc(legX - actW - 12, 34, 5, 0, Math.PI * 2);
  ctx.fill();
  legX -= actW + 34;

  const planLabel = 'Rencana (Kurva S)';
  ctx.fillStyle = c.planText;
  ctx.fillText(planLabel, legX, 38);
  const planW = ctx.measureText(planLabel).width;
  ctx.fillStyle = c.plan;
  ctx.beginPath();
  ctx.arc(legX - planW - 12, 34, 5, 0, Math.PI * 2);
  ctx.fill();

  const legendLeftEdge = legX - planW - 22;

  // 3. Judul & Subjudul (dipotong rapi dengan elipsis jika mendekati legenda)
  ctx.fillStyle = c.title;
  ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  const maxTitleW = Math.max(180, legendLeftEdge - 28 - 20);
  let displayTitle = title;
  if (ctx.measureText(displayTitle).width > maxTitleW) {
    while (displayTitle.length > 3 && ctx.measureText(`${displayTitle}...`).width > maxTitleW) {
      displayTitle = displayTitle.slice(0, -1);
    }
    displayTitle = `${displayTitle.trimEnd()}...`;
  }
  ctx.fillText(displayTitle, 28, 38);

  ctx.fillStyle = c.sub;
  ctx.font = '500 13px system-ui, -apple-system, sans-serif';
  const maxSubW = w - 56;
  let displaySub = subtitle;
  if (ctx.measureText(displaySub).width > maxSubW) {
    while (displaySub.length > 3 && ctx.measureText(`${displaySub}...`).width > maxSubW) {
      displaySub = displaySub.slice(0, -1);
    }
    displaySub = `${displaySub.trimEnd()}...`;
  }
  ctx.fillText(displaySub, 28, 60);

  // 4. Area Grafik
  const padL = 68;
  const padR = 36;
  const padT = 92;
  const chartH = 275;
  const chartW = w - padL - padR;

  const xFor = (idx: number) =>
    points.length <= 1 ? padL : padL + (idx / (points.length - 1)) * chartW;
  const yFor = (pct: number) => padT + chartH - (Math.max(0, Math.min(100, pct)) / 100) * chartH;

  // Grid horizontal
  ctx.font = '600 12px ui-monospace, SFMono-Regular, monospace';
  [0, 25, 50, 75, 100].forEach((v) => {
    const yy = yFor(v);
    ctx.strokeStyle = c.grid;
    ctx.lineWidth = 1;
    ctx.setLineDash(v === 0 ? [] : [4, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, yy);
    ctx.lineTo(w - padR, yy);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = c.axis;
    ctx.textAlign = 'right';
    ctx.fillText(`${v}%`, padL - 10, yy + 4);
  });

  // Garis minggu aktif
  if (currentWeek > 0 && currentWeek <= points.length) {
    const cx = xFor(currentWeek - 1);
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.75)';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(cx, padT);
    ctx.lineTo(cx, padT + chartH);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Arsiran deviasi
  const actualPts = points
    .map((p, idx) => ({ ...p, idx }))
    .filter((p) => p.actualCumPct !== null);
  for (let i = 0; i < actualPts.length - 1; i++) {
    const p1 = actualPts[i];
    const p2 = actualPts[i + 1];
    const devAvg = ((p1.actualCumPct ?? 0) - p1.plannedCumPct + ((p2.actualCumPct ?? 0) - p2.plannedCumPct)) / 2;
    ctx.fillStyle = devAvg >= 0 ? 'rgba(16, 185, 129, 0.14)' : 'rgba(244, 63, 94, 0.14)';
    ctx.beginPath();
    ctx.moveTo(xFor(p1.idx), yFor(p1.plannedCumPct));
    ctx.lineTo(xFor(p2.idx), yFor(p2.plannedCumPct));
    ctx.lineTo(xFor(p2.idx), yFor(p2.actualCumPct ?? 0));
    ctx.lineTo(xFor(p1.idx), yFor(p1.actualCumPct ?? 0));
    ctx.closePath();
    ctx.fill();
  }

  // Garis Auto-Live Gudang
  if (showAutoLive) {
    const livePts = points
      .map((p, idx) => ({
        idx,
        val: autoLivePoints.find((a) => a.week === p.week)?.autoLiveCumPct ?? null,
      }))
      .filter((p) => p.val !== null);
    if (livePts.length > 0) {
      ctx.strokeStyle = c.gudang;
      ctx.lineWidth = 2.2;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      livePts.forEach((p, i) => {
        const x = xFor(p.idx);
        const y = yFor(p.val ?? 0);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // Garis Rencana
  ctx.strokeStyle = c.plan;
  ctx.lineWidth = 3;
  ctx.beginPath();
  points.forEach((p, i) => {
    const x = xFor(i);
    const y = yFor(p.plannedCumPct);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // Garis Realisasi
  if (actualPts.length > 0) {
    ctx.strokeStyle = c.actual;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    actualPts.forEach((p, i) => {
      const x = xFor(p.idx);
      const y = yFor(p.actualCumPct ?? 0);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  // Titik & Label Angka
  points.forEach((p, i) => {
    const cx = xFor(i);
    const yPlan = yFor(p.plannedCumPct);
    const yAct = p.actualCumPct !== null ? yFor(p.actualCumPct) : null;
    const isFocus = showAllPointLabels || p.week === currentWeek || i === points.length - 1;
    const planAbove = p.actualCumPct === null || p.plannedCumPct >= p.actualCumPct;

    ctx.fillStyle = c.plan;
    ctx.beginPath();
    ctx.arc(cx, yPlan, 4.5, 0, Math.PI * 2);
    ctx.fill();

    const planLabelY = Math.max(padT - 6, planAbove ? yPlan - 10 : yPlan + 18);
    if (isFocus) {
      ctx.fillStyle = c.planText;
      ctx.font = 'bold 11.5px ui-monospace, SFMono-Regular, monospace';
      ctx.textAlign = i === points.length - 1 ? 'right' : i === 0 ? 'left' : 'center';
      ctx.fillText(`${p.plannedCumPct.toFixed(1)}%`, cx, planLabelY);
    }

    if (p.actualCumPct !== null && yAct !== null) {
      ctx.fillStyle = c.actual;
      ctx.beginPath();
      ctx.arc(cx, yAct, 5, 0, Math.PI * 2);
      ctx.fill();

      const actLabelY = Math.min(padT + chartH - 4, Math.max(padT - 6, planAbove ? yAct + 18 : yAct - 10));
      if (isFocus && Math.abs(actLabelY - planLabelY) >= 12) {
        ctx.fillStyle = c.actualText;
        ctx.font = 'bold 11.5px ui-monospace, SFMono-Regular, monospace';
        ctx.textAlign = i === points.length - 1 ? 'right' : i === 0 ? 'left' : 'center';
        ctx.fillText(`${p.actualCumPct.toFixed(1)}%`, cx, actLabelY);
      }
    }

    ctx.fillStyle = p.week === currentWeek ? c.currentText : c.axis;
    ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(p.label, cx, padT + chartH + 24);
  });

  // 5. Tabel Angka Mingguan di Bawah Grafik
  if (showWeeklyTable) {
    const tX = 28;
    const tY = 415;
    const tW = w - 56;
    const labelColW = 140;
    const colW = (tW - labelColW) / points.length;
    const rowH = 32;
    const totalRows = tableRowsCount + 1;

    ctx.fillStyle = c.tableBg;
    ctx.fillRect(tX, tY, tW, rowH * totalRows);
    ctx.strokeStyle = c.tableLine;
    ctx.lineWidth = 1;
    ctx.strokeRect(tX, tY, tW, rowH * totalRows);

    // Highlight kolom minggu aktif
    if (currentWeek > 0 && currentWeek <= points.length) {
      ctx.fillStyle = c.currentColBg;
      ctx.fillRect(tX + labelColW + (currentWeek - 1) * colW, tY, colW, rowH);
    }

    // Header
    ctx.fillStyle = c.axis;
    ctx.font = 'bold 11px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('INDIKATOR (%)', tX + 12, tY + 20);
    ctx.textAlign = 'center';
    points.forEach((p, idx) => {
      ctx.fillStyle = p.week === currentWeek ? c.currentText : c.axis;
      ctx.fillText(p.label, tX + labelColW + idx * colW + colW / 2, tY + 20);
    });

    const drawRow = (
      rowIdx: number,
      rowLabel: string,
      labelColor: string,
      values: Array<{ text: string; color: string }>
    ) => {
      const ry = tY + rowIdx * rowH;
      ctx.strokeStyle = c.tableLine;
      ctx.beginPath();
      ctx.moveTo(tX, ry);
      ctx.lineTo(tX + tW, ry);
      ctx.stroke();

      ctx.fillStyle = labelColor;
      ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(rowLabel, tX + 12, ry + 20);

      ctx.font = '600 12px ui-monospace, SFMono-Regular, monospace';
      ctx.textAlign = 'center';
      values.forEach((v, idx) => {
        ctx.fillStyle = v.color;
        ctx.fillText(v.text, tX + labelColW + idx * colW + colW / 2, ry + 20);
      });
    };

    drawRow(
      1,
      'Rencana',
      c.planText,
      points.map((p) => ({ text: p.plannedCumPct.toFixed(1), color: c.planText }))
    );

    drawRow(
      2,
      'Realisasi',
      c.actualText,
      points.map((p) => ({
        text: p.actualCumPct !== null ? p.actualCumPct.toFixed(1) : '—',
        color: p.actualCumPct !== null ? c.actualText : c.muted,
      }))
    );

    drawRow(
      3,
      'Deviasi',
      c.axis,
      points.map((p) => {
        if (p.actualCumPct === null) return { text: '—', color: c.muted };
        const dev = p.actualCumPct - p.plannedCumPct;
        return {
          text: `${dev >= 0 ? '+' : ''}${dev.toFixed(1)}`,
          color: dev >= 0 ? c.actualText : c.negText,
        };
      })
    );

    if (showAutoLive) {
      drawRow(
        4,
        'Info Gudang',
        c.gudangText,
        points.map((p) => {
          const g = autoLivePoints.find((a) => a.week === p.week)?.autoLiveCumPct ?? null;
          return {
            text: g !== null ? g.toFixed(1) : '—',
            color: g !== null ? c.gudangText : c.muted,
          };
        })
      );
    }
  }

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: w,
    height: h,
    canvas,
  };
}

export async function exportScheduleCurve(params: ExportScheduleCurveParams): Promise<void> {
  const rendered = renderScheduleCurveToCanvas(params);
  if (!rendered) return;
  const { canvas, dataUrl, width: w, height: h } = rendered;

  const dateTag = getLocalDateIso();
  const safeBase = `Kurva_S_${dateTag}`;

  if (params.format === 'png') {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Gagal membuat berkas PNG.');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeBase}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return;
  }

  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 10;
  const maxW = pageW - margin * 2;
  const maxH = pageH - margin * 2;
  const ratio = Math.min(maxW / w, maxH / h);
  const imgW = w * ratio;
  const imgH = h * ratio;
  const xPos = (pageW - imgW) / 2;
  const yPos = (pageH - imgH) / 2;
  doc.addImage(dataUrl, 'PNG', xPos, yPos, imgW, imgH);
  doc.save(`${safeBase}.pdf`);
}
