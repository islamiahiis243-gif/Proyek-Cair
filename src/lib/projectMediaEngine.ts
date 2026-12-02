// ============================================================================
// Engine Album Media, Lampiran PDF & Reel Harian Proyek (2 Kanal + Sosial)
// - Kompresi Multi-Foto WebP efisien (concurrency = 2, anti-hang HP)
// - Watermark Proyek + Marketing App ("Proyek Cair") rapi & tidak mengganggu
// - Pemisahan Kanal: Reel Koordinasi Harian vs Reel Progres Resmi (Status Laporan)
// - 4 Reaksi Cepat, Special Comment Klien, Jejak Baca Klien, & Story Card PNG
// ============================================================================

import type {
  ClientFeedbackTag,
  DailyProgressReport,
  ProjectMediaAsset,
  ProjectMediaReactionKey,
  ProjectMediaType,
  ProjectReelChannel,
  ProjectWeatherLog,
  StatusDokumenWorkflow,
} from '../types';
import { getSupabaseClient } from './supabase';

export const MEDIA_LIMITS = {
  MAX_PDF_BYTES: 3 * 1024 * 1024, // 3 MB
  MAX_VIDEO_BYTES: Math.round(1.5 * 1024 * 1024), // 1.5 MB
  MAX_VIDEO_DURATION_SEC: 15, // 15 detik
  MAX_PHOTO_RAW_BYTES: 15 * 1024 * 1024, // 15 MB sebelum dikompresi
  MAX_BATCH_PHOTOS: 10, // Maks 10 foto sekaligus per unggahan
  PHOTO_MAX_DIM: 1280,
  PHOTO_QUALITY: 0.72,
  FREE_TIER_PROJECT_QUOTA_BYTES: 100 * 1024 * 1024, // 100 MB per proyek
} as const;

export const REACTION_META: Array<{ key: ProjectMediaReactionKey; emoji: string; label: string }> = [
  { key: 'mantap', emoji: '👍', label: 'Mantap' },
  { key: 'cepat', emoji: '🔥', label: 'Cepat' },
  { key: 'k3_aman', emoji: '🦺', label: 'K3 Aman' },
  { key: 'perlu_cek', emoji: '📌', label: 'Perlu Cek' },
];

export const CLIENT_FEEDBACK_TAG_META: Record<
  ClientFeedbackTag,
  { label: string; badgeClass: string }
> = {
  OK: {
    label: 'Disetujui / OK',
    badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  },
  PERBAIKAN: {
    label: 'Perlu Perbaikan',
    badgeClass: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
  },
  KLARIFIKASI: {
    label: 'Minta Klarifikasi',
    badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  },
};

export interface PhotoWatermarkOptions {
  projectName?: string;
  contractorName?: string;
  mediaDate?: string;
  areaZona?: string;
  wbsCode?: string;
  channel?: ProjectReelChannel;
}

export interface MediaQuotaSummary {
  usedBytes: number;
  quotaBytes: number;
  usedPct: number;
  usedLabel: string;
  quotaLabel: string;
  photoCount: number;
  videoCount: number;
  pdfCount: number;
  isNearLimit: boolean;
  isOverLimit: boolean;
}

export interface DailyReelGroup {
  key: string; // `${date}::${channel}`
  date: string; // YYYY-MM-DD
  channel: ProjectReelChannel;
  items: ProjectMediaAsset[];
  coverItem: ProjectMediaAsset;
  photoCount: number;
  videoCount: number;
  pdfCount: number;
  totalLikes: number;
  totalComments: number;
  clientSpecialCount: number;
  viewedByClient: boolean;
  viewedByClientName?: string | null;
  reportNo?: string;
  reportStatus?: StatusDokumenWorkflow;
  overallStatus?: string;
  plannedCumPct?: number | null;
  actualCumPct?: number | null;
  rainDelayMinutes: number;
}

export function formatBytesCompact(bytes: number): string {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe < 1024) return `${safe} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(0)} KB`;
  return `${(safe / (1024 * 1024)).toFixed(2)} MB`;
}

export function detectMediaTypeFromFile(file: { type?: string; name?: string }): ProjectMediaType | null {
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'PDF';
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/.test(name)) return 'VIDEO';
  if (mime.startsWith('image/') || /\.(jpg|jpeg|png|webp|heic)$/.test(name)) return 'PHOTO';
  return null;
}

export function validateMediaFileForUpload(
  file: { size: number; type?: string; name?: string },
  durationSec?: number | null
): { valid: boolean; mediaType?: ProjectMediaType; error?: string } {
  const mediaType = detectMediaTypeFromFile(file);
  if (!mediaType) {
    return {
      valid: false,
      error: 'Format berkas tidak didukung. Gunakan Foto (JPG/PNG/WebP), PDF, atau Video singkat (MP4/WebM).',
    };
  }

  if (mediaType === 'PDF' && file.size > MEDIA_LIMITS.MAX_PDF_BYTES) {
    return {
      valid: false,
      mediaType,
      error: `Ukuran PDF (${formatBytesCompact(file.size)}) melebihi batas paket standar (maks. 3 MB).`,
    };
  }

  if (mediaType === 'VIDEO') {
    if (file.size > MEDIA_LIMITS.MAX_VIDEO_BYTES) {
      return {
        valid: false,
        mediaType,
        error: `Ukuran video (${formatBytesCompact(file.size)}) melebihi batas hemat kuota (maks. 1,5 MB). Gunakan tombol Rekam Video Mikro (360p, 15 dtk).`,
      };
    }
    if (typeof durationSec === 'number' && durationSec > MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC + 1) {
      return {
        valid: false,
        mediaType,
        error: `Durasi video (${Math.round(durationSec)} dtk) melebihi batas maksimal ${MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC} detik.`,
      };
    }
  }

  if (mediaType === 'PHOTO' && file.size > MEDIA_LIMITS.MAX_PHOTO_RAW_BYTES) {
    return {
      valid: false,
      mediaType,
      error: `Ukuran foto mentah terlalu besar (${formatBytesCompact(file.size)}, maks. 15 MB).`,
    };
  }

  return { valid: true, mediaType };
}

export function computeProjectMediaQuota(
  assets: ProjectMediaAsset[],
  quotaBytes: number = MEDIA_LIMITS.FREE_TIER_PROJECT_QUOTA_BYTES
): MediaQuotaSummary {
  let usedBytes = 0;
  let photoCount = 0;
  let videoCount = 0;
  let pdfCount = 0;

  for (const a of assets) {
    usedBytes += Math.max(0, Number(a.file_size_bytes) || 0);
    if (a.media_type === 'PHOTO') photoCount++;
    else if (a.media_type === 'VIDEO') videoCount++;
    else if (a.media_type === 'PDF') pdfCount++;
  }

  const usedPct = quotaBytes > 0 ? Math.min(100, Math.round((usedBytes / quotaBytes) * 1000) / 10) : 0;
  return {
    usedBytes,
    quotaBytes,
    usedPct,
    usedLabel: formatBytesCompact(usedBytes),
    quotaLabel: formatBytesCompact(quotaBytes),
    photoCount,
    videoCount,
    pdfCount,
    isNearLimit: usedPct >= 80 && usedPct < 100,
    isOverLimit: usedBytes >= quotaBytes,
  };
}

/**
 * Mengelompokkan media proyek per tanggal & kanal (`RESMI` vs `KOORDINASI`) menjadi daftar Reel Harian.
 * Mematuhi batas privasi POV Klien: media KOORDINASI internal (share_with_client=false) disembunyikan dari Klien.
 */
export function groupMediaIntoDailyReels(
  assets: ProjectMediaAsset[],
  dailyReports: DailyProgressReport[],
  weatherLogs: ProjectWeatherLog[],
  options?: { channelFilter?: 'ALL' | ProjectReelChannel; isClientViewer?: boolean }
): DailyReelGroup[] {
  const channelFilter = options?.channelFilter || 'ALL';
  const isClientViewer = Boolean(options?.isClientViewer);

  const visibleAssets = assets.filter((a) => {
    const ch: ProjectReelChannel = a.reel_channel || 'RESMI';
    if (isClientViewer && ch === 'KOORDINASI' && !a.share_with_client) return false;
    if (channelFilter !== 'ALL' && ch !== channelFilter) return false;
    return true;
  });

  const byKey = new Map<string, { date: string; channel: ProjectReelChannel; list: ProjectMediaAsset[] }>();

  for (const a of visibleAssets) {
    const date = (a.media_date || '').slice(0, 10);
    if (!date) continue;
    const channel: ProjectReelChannel = a.reel_channel || 'RESMI';
    const key = `${date}::${channel}`;
    const bucket = byKey.get(key) || { date, channel, list: [] };
    bucket.list.push(a);
    byKey.set(key, bucket);
  }

  const groups: DailyReelGroup[] = [];
  for (const [key, { date, channel, list }] of byKey.entries()) {
    const sorted = list.slice().sort((a, b) => {
      const rank = (t: ProjectMediaType) => (t === 'VIDEO' ? 0 : t === 'PHOTO' ? 1 : 2);
      const diff = rank(a.media_type) - rank(b.media_type);
      if (diff !== 0) return diff;
      return String(a.created_at || '').localeCompare(String(b.created_at || ''));
    });

    const report = dailyReports.find(
      (r) => !r.is_batal && r.status_dokumen !== 'BATAL' && r.report_date === date
    );
    const rainDelayMinutes = weatherLogs
      .filter((w) => w.log_date === date && w.dampak === 'HENTI_KERJA')
      .reduce((s, w) => s + Number(w.durasi_henti_menit || 0), 0);

    const clientSpecialCount = sorted.reduce(
      (s, x) => s + (x.client_notes || []).filter((c) => c.is_client_special || /viewer|pengamat|klien/i.test(c.role)).length,
      0
    );
    const viewedItem = sorted.find((x) => Boolean(x.client_viewed_at));

    groups.push({
      key,
      date,
      channel,
      items: sorted,
      coverItem: sorted[0],
      photoCount: sorted.filter((x) => x.media_type === 'PHOTO').length,
      videoCount: sorted.filter((x) => x.media_type === 'VIDEO').length,
      pdfCount: sorted.filter((x) => x.media_type === 'PDF').length,
      totalLikes: sorted.reduce((s, x) => s + Number(x.likes_count || 0), 0),
      totalComments: sorted.reduce((s, x) => s + (x.client_notes?.length || 0), 0),
      clientSpecialCount,
      viewedByClient: Boolean(viewedItem),
      viewedByClientName: viewedItem?.client_viewed_by || null,
      reportNo: report?.report_no,
      reportStatus: report?.status_dokumen,
      overallStatus: report?.overall_status,
      plannedCumPct: report?.planned_cum_pct ?? null,
      actualCumPct: report?.actual_cum_pct ?? null,
      rainDelayMinutes,
    });
  }

  return groups.sort((a, b) => {
    const dateDiff = b.date.localeCompare(a.date);
    if (dateDiff !== 0) return dateDiff;
    // Pada tanggal yang sama, Reel RESMI tampil lebih dulu daripada KOORDINASI
    return a.channel === 'RESMI' ? -1 : 1;
  });
}

/**
 * Menyusun teks ringkasan rapi untuk tombol Bagikan ke WhatsApp.
 */
export function buildWhatsAppShareText(
  reel: DailyReelGroup,
  item: ProjectMediaAsset,
  projectName: string,
  appUrl = 'https://proyek-cair.vercel.app'
): string {
  const kanal = reel.channel === 'RESMI' ? 'Reel Progres Resmi' : 'Reel Koordinasi Harian';
  const lines = [
    `*${kanal} — ${projectName}*`,
    `Tanggal: ${reel.date}${reel.reportNo ? ` · ${reel.reportNo}` : ''}${reel.reportStatus ? ` (${reel.reportStatus})` : ''}`,
  ];
  if (typeof reel.actualCumPct === 'number') {
    lines.push(
      `Kurva "S": Realisasi *${reel.actualCumPct.toFixed(1)}%*${
        typeof reel.plannedCumPct === 'number' ? ` (Rencana ${reel.plannedCumPct.toFixed(1)}%)` : ''
      }`
    );
  }
  if (item.caption) lines.push(`Catatan: ${item.caption}`);
  if (item.wbs_code || item.area_zona) {
    lines.push(`Lokasi/WBS: ${[item.wbs_code, item.area_zona].filter(Boolean).join(' · ')}`);
  }
  lines.push(`— Didokumentasikan via *Proyek Cair* (${appUrl})`);
  return lines.join('\n');
}

/**
 * Menggambar watermark proyek + lencana marketing "Proyek Cair" secara elegan,
 * ringan, dan tidak menutupi objek utama di bagian bawah foto.
 */
function drawPhotoWatermark(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts?: PhotoWatermarkOptions
) {
  const barH = Math.max(46, Math.round(height * 0.088));
  const yTop = height - barH;

  // Gradasi bawah lembut (tidak kaku/menutupi objek)
  const grad = ctx.createLinearGradient(0, yTop - barH * 0.45, 0, height);
  grad.addColorStop(0, 'rgba(15, 23, 42, 0)');
  grad.addColorStop(0.42, 'rgba(15, 23, 42, 0.58)');
  grad.addColorStop(1, 'rgba(15, 23, 42, 0.84)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, yTop - barH * 0.45, width, barH * 1.45);

  const padX = Math.max(14, Math.round(width * 0.022));
  const titleSize = Math.max(12, Math.min(20, Math.round(width * 0.017)));
  const subSize = Math.max(10, Math.min(15, Math.round(width * 0.0125)));

  // KIRI: Info Proyek, Kontraktor, Tanggal, Jam & Area/WBS
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const dateLabel = opts?.mediaDate || '';
  const line1 = [opts?.projectName || 'Proyek Konstruksi', opts?.contractorName].filter(Boolean).join(' · ');
  const line2Parts = [
    dateLabel ? `${dateLabel} ${hh}:${mm}` : `${hh}:${mm}`,
    opts?.wbsCode,
    opts?.areaZona,
    opts?.channel === 'KOORDINASI' ? 'Koordinasi' : 'Progres Resmi',
  ].filter(Boolean);

  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.font = `700 ${titleSize}px system-ui, -apple-system, Segoe UI, sans-serif`;
  ctx.fillText(line1.slice(0, 62), padX, height - Math.round(barH * 0.44));

  ctx.fillStyle = 'rgba(226, 232, 240, 0.88)';
  ctx.font = `500 ${subSize}px system-ui, -apple-system, Segoe UI, sans-serif`;
  ctx.fillText(line2Parts.join(' · ').slice(0, 74), padX, height - Math.round(barH * 0.14));

  // KANAN: Lencana Marketing "Proyek Cair" (bersih, mudah terbaca, berkelas)
  const brandText = 'Proyek Cair';
  const urlText = 'proyek-cair.vercel.app';
  ctx.font = `800 ${titleSize}px system-ui, -apple-system, Segoe UI, sans-serif`;
  const brandW = ctx.measureText(brandText).width;
  ctx.font = `500 ${Math.max(9, subSize - 1)}px system-ui, -apple-system, Segoe UI, sans-serif`;
  const urlW = ctx.measureText(urlText).width;
  const pillW = Math.max(brandW, urlW) + 26;
  const pillH = Math.round(barH * 0.72);
  const pillX = width - padX - pillW;
  const pillY = height - Math.round(barH * 0.82);

  // Pill background semi-transparan
  ctx.fillStyle = 'rgba(15, 23, 42, 0.65)';
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, pillH, 10);
  ctx.fill();
  ctx.stroke();

  // Titik aksen biru-hijau
  ctx.fillStyle = '#34d399';
  ctx.beginPath();
  ctx.arc(pillX + 11, pillY + pillH * 0.38, Math.max(3, Math.round(titleSize * 0.22)), 0, Math.PI * 2);
  ctx.fill();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${titleSize}px system-ui, -apple-system, Segoe UI, sans-serif`;
  ctx.fillText(brandText, pillX + 20, pillY + pillH * 0.55);

  ctx.fillStyle = 'rgba(186, 230, 253, 0.9)';
  ctx.font = `500 ${Math.max(9, subSize - 1)}px system-ui, -apple-system, Segoe UI, sans-serif`;
  ctx.fillText(urlText, pillX + 10, pillY + pillH * 0.9);
}

/**
 * Kompresi Foto ke WebP (fallback JPEG) + Watermark Proyek & Proyek Cair secara efisien di browser.
 */
export async function compressAndWatermarkPhoto(
  file: File,
  watermark?: PhotoWatermarkOptions
): Promise<{ blob: Blob; mimeType: string; ext: string }> {
  const maxDim = MEDIA_LIMITS.PHOTO_MAX_DIM;
  const quality = MEDIA_LIMITS.PHOTO_QUALITY;

  const loadBitmap = async (): Promise<{
    source: CanvasImageSource;
    width: number;
    height: number;
    cleanup: () => void;
  }> => {
    if (typeof createImageBitmap === 'function') {
      const bmp = await createImageBitmap(file);
      return { source: bmp, width: bmp.width, height: bmp.height, cleanup: () => bmp.close() };
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () =>
        resolve({
          source: img,
          width: img.naturalWidth || img.width,
          height: img.naturalHeight || img.height,
          cleanup: () => URL.revokeObjectURL(url),
        });
      img.onerror = (err) => {
        URL.revokeObjectURL(url);
        reject(err);
      };
      img.src = url;
    });
  };

  const loaded = await loadBitmap();
  try {
    let w = loaded.width;
    let h = loaded.height;
    if (w > maxDim || h > maxDim) {
      if (w >= h) {
        h = Math.round((h * maxDim) / w);
        w = maxDim;
      } else {
        w = Math.round((w * maxDim) / h);
        h = maxDim;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { blob: file, mimeType: file.type || 'image/jpeg', ext: 'jpg' };
    }

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(loaded.source, 0, 0, w, h);
    drawPhotoWatermark(ctx, w, h, watermark);

    // Utamakan WebP (30-40% lebih hemat kuota daripada JPEG), fallback ke JPEG bila Safari lama
    const toBlobAsync = (mime: string) =>
      new Promise<Blob | null>((res) => canvas.toBlob((b) => res(b), mime, quality));

    const webpBlob = await toBlobAsync('image/webp');
    if (webpBlob && webpBlob.type === 'image/webp' && webpBlob.size > 0) {
      return { blob: webpBlob, mimeType: 'image/webp', ext: 'webp' };
    }
    const jpgBlob = await toBlobAsync('image/jpeg');
    if (jpgBlob && jpgBlob.size > 0) {
      return { blob: jpgBlob, mimeType: 'image/jpeg', ext: 'jpg' };
    }
    return { blob: file, mimeType: file.type || 'image/jpeg', ext: 'jpg' };
  } finally {
    loaded.cleanup();
  }
}

/**
 * Mengompresi beberapa foto sekaligus secara bergiliran (concurrency = 2) agar HP tidak hang.
 */
export async function compressPhotosBatch(
  files: File[],
  watermark?: PhotoWatermarkOptions,
  onProgress?: (done: number, total: number) => void
): Promise<
  Array<{
    originalFile: File;
    blob: Blob;
    mimeType: string;
    ext: string;
    rawBytes: number;
    compressedBytes: number;
  }>
> {
  const results = new Array<{
    originalFile: File;
    blob: Blob;
    mimeType: string;
    ext: string;
    rawBytes: number;
    compressedBytes: number;
  }>(files.length);

  let nextIdx = 0;
  let doneCount = 0;
  const concurrency = Math.min(2, files.length);

  const worker = async () => {
    while (nextIdx < files.length) {
      const idx = nextIdx++;
      const f = files[idx];
      const compressed = await compressAndWatermarkPhoto(f, watermark);
      results[idx] = {
        originalFile: f,
        blob: compressed.blob,
        mimeType: compressed.mimeType,
        ext: compressed.ext,
        rawBytes: f.size,
        compressedBytes: compressed.blob.size,
      };
      doneCount++;
      onProgress?.(doneCount, files.length);
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return results;
}

/**
 * Mengunggah Foto (WebP/JPEG terkompresi + Watermark), PDF (<= 3 MB), atau Video Mikro (<= 1,5 MB)
 * ke bucket privat Supabase Storage `receipts` pada jalur `${projectId}/media_...`.
 */
export async function uploadProjectMediaFile(
  fileOrBlob: File | Blob,
  projectId: string,
  mediaType: ProjectMediaType,
  options?: {
    mimeType?: string;
    ext?: string;
    watermark?: PhotoWatermarkOptions;
    skipCompression?: boolean;
  }
): Promise<{
  mediaUrl: string;
  storagePath: string;
  fileSizeBytes: number;
  mimeType: string;
}> {
  const cleanProjectId = (projectId || '').trim();
  if (!cleanProjectId) {
    throw new Error('Proyek aktif belum dipilih.');
  }

  let uploadBlob: Blob = fileOrBlob;
  let mimeType =
    options?.mimeType ||
    fileOrBlob.type ||
    (mediaType === 'PDF' ? 'application/pdf' : mediaType === 'VIDEO' ? 'video/webm' : 'image/webp');
  let ext =
    options?.ext ||
    (mediaType === 'PDF'
      ? 'pdf'
      : mediaType === 'VIDEO'
      ? mimeType.includes('mp4')
        ? 'mp4'
        : 'webm'
      : mimeType.includes('webp')
      ? 'webp'
      : 'jpg');

  if (mediaType === 'PHOTO' && !options?.skipCompression && fileOrBlob instanceof File) {
    const compressed = await compressAndWatermarkPhoto(fileOrBlob, options?.watermark);
    uploadBlob = compressed.blob;
    mimeType = compressed.mimeType;
    ext = compressed.ext;
  }

  const fileSizeBytes = uploadBlob.size;
  const timestamp = Date.now();
  const rand = Math.random().toString(36).substring(2, 6);
  const storagePath = `${cleanProjectId}/media_${mediaType.toLowerCase()}_${timestamp}_${rand}.${ext}`;

  const client = getSupabaseClient();
  if (client) {
    const { data, error } = await client.storage
      .from('receipts')
      .upload(storagePath, uploadBlob, {
        contentType: mimeType,
        upsert: true,
      });

    if (!error && data) {
      const { data: signed } = await client.storage
        .from('receipts')
        .createSignedUrl(storagePath, 3600);
      if (signed?.signedUrl) {
        return { mediaUrl: signed.signedUrl, storagePath, fileSizeBytes, mimeType };
      }
      const { data: pub } = client.storage.from('receipts').getPublicUrl(storagePath);
      if (pub?.publicUrl) {
        return { mediaUrl: pub.publicUrl, storagePath, fileSizeBytes, mimeType };
      }
    }
  }

  throw new Error('Gagal mengunggah berkas ke penyimpanan cloud. Periksa koneksi internet Anda lalu coba lagi.');
}

/**
 * Menghasilkan Kartu Story Vertikal (9:16 PNG) siap dibagikan ke Status WA / IG Story
 * dengan overlay Kurva "S" & branding Proyek Cair.
 */
export async function generateReelStoryCardPng(params: {
  imageUrl: string;
  projectName: string;
  date: string;
  caption: string;
  channel: ProjectReelChannel;
  plannedCumPct?: number | null;
  actualCumPct?: number | null;
}): Promise<Blob | null> {
  const W = 720;
  const H = 1280;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Latar gelap elegan
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0f172a');
  bg.addColorStop(1, '#020617');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  try {
    const resp = await fetch(params.imageUrl);
    const blob = await resp.blob();
    const bmp = await createImageBitmap(blob);
    const scale = Math.max(W / bmp.width, (H * 0.76) / bmp.height);
    const dw = bmp.width * scale;
    const dh = bmp.height * scale;
    ctx.drawImage(bmp, (W - dw) / 2, (H * 0.78 - dh) / 2, dw, dh);
    bmp.close();
  } catch {
    // Tetap cetak kartu ringkasan walau gambar CORS gagal dimuat
  }

  // Overlay atas
  const topGrad = ctx.createLinearGradient(0, 0, 0, 220);
  topGrad.addColorStop(0, 'rgba(2, 6, 23, 0.85)');
  topGrad.addColorStop(1, 'rgba(2, 6, 23, 0)');
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, W, 220);

  ctx.fillStyle = '#38bdf8';
  ctx.font = '800 22px system-ui, sans-serif';
  ctx.fillText(
    params.channel === 'RESMI' ? 'REEL PROGRES RESMI' : 'REEL KOORDINASI HARIAN',
    40,
    72
  );
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 32px system-ui, sans-serif';
  ctx.fillText(params.projectName.slice(0, 34), 40, 118);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 22px system-ui, sans-serif';
  ctx.fillText(params.date, 40, 154);

  // Panel bawah
  const botGrad = ctx.createLinearGradient(0, H - 360, 0, H);
  botGrad.addColorStop(0, 'rgba(2, 6, 23, 0)');
  botGrad.addColorStop(0.35, 'rgba(2, 6, 23, 0.92)');
  botGrad.addColorStop(1, 'rgba(2, 6, 23, 0.98)');
  ctx.fillStyle = botGrad;
  ctx.fillRect(0, H - 360, W, 360);

  if (typeof params.actualCumPct === 'number') {
    ctx.fillStyle = 'rgba(16, 185, 129, 0.2)';
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.6)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(40, H - 250, W - 80, 62, 16);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#6ee7b7';
    ctx.font = '800 24px system-ui, sans-serif';
    ctx.fillText(
      `Kurva "S": Realisasi ${params.actualCumPct.toFixed(1)}%${
        typeof params.plannedCumPct === 'number' ? `  ·  Rencana ${params.plannedCumPct.toFixed(1)}%` : ''
      }`,
      64,
      H - 210
    );
  }

  ctx.fillStyle = '#f8fafc';
  ctx.font = '600 24px system-ui, sans-serif';
  ctx.fillText((params.caption || 'Dokumentasi progres lapangan').slice(0, 52), 40, H - 140);

  // Branding marketing Proyek Cair
  ctx.fillStyle = '#34d399';
  ctx.font = '800 26px system-ui, sans-serif';
  ctx.fillText('● Proyek Cair', 40, H - 64);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 20px system-ui, sans-serif';
  ctx.fillText('proyek-cair.vercel.app', 240, H - 64);

  return new Promise((res) => canvas.toBlob((b) => res(b), 'image/png'));
}
