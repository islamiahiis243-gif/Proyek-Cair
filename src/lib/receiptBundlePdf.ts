import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ProjectReceiptAlbumItem } from '../types';
import { formatDateTime, formatRupiah } from './pdfGenerator';
import { getLocalDateIso } from './dailyProgressEngine';

export interface ReceiptBundlePdfOptions {
  projectName?: string;
  contractorName?: string;
  clientName?: string;
  hideCashDetails?: boolean;
  printedBy?: string;
}

async function fetchImageAsDataUrl(url: string): Promise<string | null> {
  try {
    if (!url) return null;
    if (url.startsWith('data:image/')) return url;
    if (url.toLowerCase().includes('.pdf') || url.startsWith('data:application/pdf')) return null;

    const resp = await fetch(url, { mode: 'cors' });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    if (!blob.type.startsWith('image/')) return null;

    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/**
 * Menghasilkan 1 berkas PDF Bundel Lampiran Nota LPJ dari daftar nota terpilih.
 * - 100% dinamis mengikuti proyek, kontraktor, dan klien aktif (multi-tenant).
 * - Menghormati POV Klien (hideCashDetails menyembunyikan nominal rupiah & nama toko internal).
 */
export async function generateReceiptBundlePDF(
  items: ProjectReceiptAlbumItem[],
  options: ReceiptBundlePdfOptions = {}
): Promise<void> {
  if (!items || items.length === 0) return;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const hideCash = Boolean(options.hideCashDetails);

  const projectName = (options.projectName || 'Proyek Aktif').trim();
  const contractorName = (options.contractorName || 'Kontraktor').trim();
  const clientName = (options.clientName || 'Klien').trim();

  // Header Halaman 1
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.text('BUNDEL LAMPIRAN BUKTI NOTA PROYEK', 14, 12);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text(`Proyek: ${projectName}  |  Kontraktor: ${contractorName}  |  Klien: ${clientName}`, 14, 18.5);
  doc.text(
    `Dicetak: ${formatDateTime(new Date().toISOString())}${options.printedBy ? ` oleh ${options.printedBy}` : ''}  ·  Total ${items.length} Nota Terpilih`,
    14,
    23.5
  );

  // Tabel Rekapitulasi Nota
  const head = hideCash
    ? [['No', 'Tanggal', 'Nomor Nota', 'Pihak / Pemasok', 'Rincian Material', 'Lampiran']]
    : [['No', 'Tanggal', 'Nomor Nota', 'Toko / Pihak', 'Rincian', 'Nominal (Rp)', 'Lampiran']];

  const totalAmount = items.reduce((s, it) => s + (Number(it.totalPhysicalAmount) || 0), 0);

  const body = items.map((it, idx) => {
    const tgl = it.receiptDate ? formatDateTime(it.receiptDate).split(',')[0] : '-';
    const rincian = (it.sampleItemNames || []).slice(0, 3).join(', ') || '-';
    const lamp = `${it.attachmentUrls?.length || 0} berkas`;
    if (hideCash) {
      return [String(idx + 1), tgl, it.receiptNo, 'Pemasok Rekanan Proyek', rincian, lamp];
    }
    return [
      String(idx + 1),
      tgl,
      it.receiptNo,
      it.storeName || '-',
      rincian,
      formatRupiah(Number(it.totalPhysicalAmount) || 0),
      lamp,
    ];
  });

  autoTable(doc, {
    startY: 34,
    head,
    body,
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 2.5 },
    headStyles: { fillColor: [30, 58, 138], textColor: 255, fontStyle: 'bold' },
    columnStyles: hideCash ? {} : { 5: { halign: 'right', fontStyle: 'bold' } },
  });

  if (!hideCash) {
    const finalY = (doc as any).lastAutoTable?.finalY || 60;
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'bold');
    doc.text(`Total Nilai Bundel (${items.length} Nota): ${formatRupiah(totalAmount)}`, 14, finalY + 8);
  }

  // Lampiran Foto per Nota (1 halaman per foto gambar agar tajam untuk audit/LPJ)
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const urls = it.attachmentUrls || [];
    for (let p = 0; p < urls.length; p++) {
      const dataUrl = await fetchImageAsDataUrl(urls[p]);
      if (!dataUrl) continue;

      doc.addPage();
      doc.setFillColor(241, 245, 249);
      doc.rect(0, 0, pageWidth, 20, 'F');
      doc.setTextColor(15, 23, 42);
      doc.setFontSize(10);
      doc.setFont('helvetica', 'bold');
      doc.text(
        `Lampiran #${i + 1}.${p + 1} — Nota ${it.receiptNo}${hideCash ? '' : ` (${it.storeName})`}`,
        14,
        9
      );
      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      doc.text(
        `${it.receiptDate ? formatDateTime(it.receiptDate).split(',')[0] : '-'}${
          hideCash ? '' : `  ·  ${formatRupiah(Number(it.totalPhysicalAmount) || 0)}`
        }  ·  ${(it.sampleItemNames || []).slice(0, 3).join(', ')}`,
        14,
        15
      );

      try {
        const format = dataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG';
        const maxW = pageWidth - 28;
        const maxH = pageHeight - 36;
        doc.addImage(dataUrl, format, 14, 24, maxW, maxH, undefined, 'FAST');
      } catch {
        // Lewati jika format gambar tidak didukung jsPDF
      }
    }
  }

  const safeSlug = projectName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30) || 'proyek';
  doc.save(`bundel-nota-${safeSlug}-${getLocalDateIso()}.pdf`);
}
