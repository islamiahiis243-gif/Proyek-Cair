// ============================================================================
// Engine Album Media, Lampiran PDF & Reel Harian Proyek
// Hemat Kuota Supabase Gratis (Kompresi Foto WebP/JPEG, Video Mikro <= 1,5 MB,
// PDF <= 3 MB), Auto-Reel Slideshow, & Indikator Kuota Siap Monetisasi.
// ============================================================================

import type {
  DailyProgressReport,
  ProjectMediaAsset,
  ProjectMediaType,
  ProjectWeatherLog,
} from '../types';
import { getSupabaseClient } from './supabase';
import { compressReceiptImage, fileToBase64 } from './receiptStorage';

export const MEDIA_LIMITS = {
  MAX_PDF_BYTES: 3 * 1024 * 1024, // 3 MB
  MAX_VIDEO_BYTES: Math.round(1.5 * 1024 * 1024), // 1.5 MB
  MAX_VIDEO_DURATION_SEC: 15, // 15 detik
  MAX_PHOTO_RAW_BYTES: 15 * 1024 * 1024, // 15 MB sebelum dikompresi di browser
  PHOTO_MAX_DIM: 1280,
  PHOTO_QUALITY: 0.72,
  FREE_TIER_PROJECT_QUOTA_BYTES: 100 * 1024 * 1024, // 100 MB per proyek (paket standar)
} as const;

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
  date: string; // YYYY-MM-DD
  items: ProjectMediaAsset[];
  coverItem: ProjectMediaAsset;
  photoCount: number;
  videoCount: number;
  pdfCount: number;
  totalLikes: number;
  totalComments: number;
  reportNo?: string;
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
      error: `Ukuran PDF (${formatBytesCompact(file.size)}) melebihi batas paket standar (maks. 3 MB). Kompres PDF terlebih dahulu.`,
    };
  }

  if (mediaType === 'VIDEO') {
    if (file.size > MEDIA_LIMITS.MAX_VIDEO_BYTES) {
      return {
        valid: false,
        mediaType,
        error: `Ukuran video (${formatBytesCompact(file.size)}) melebihi batas hemat kuota (maks. 1,5 MB). Gunakan tombol Rekam Video Mikro (360p, 15 dtk) agar ukuran sangat ringan.`,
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
 * Mengelompokkan seluruh media proyek per tanggal menjadi daftar "Reel Harian Proyek",
 * diperkaya dengan konteks Laporan Progres Harian (Kurva "S") & Catatan Hujan tanggal tersebut.
 */
export function groupMediaIntoDailyReels(
  assets: ProjectMediaAsset[],
  dailyReports: DailyProgressReport[],
  weatherLogs: ProjectWeatherLog[]
): DailyReelGroup[] {
  const byDate = new Map<string, ProjectMediaAsset[]>();

  for (const a of assets) {
    const key = (a.media_date || '').slice(0, 10);
    if (!key) continue;
    const list = byDate.get(key) || [];
    list.push(a);
    byDate.set(key, list);
  }

  const groups: DailyReelGroup[] = [];
  for (const [date, list] of byDate.entries()) {
    // Urutkan: Video & Foto dulu untuk pengalaman Reel terbaik, PDF di akhir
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

    groups.push({
      date,
      items: sorted,
      coverItem: sorted[0],
      photoCount: sorted.filter((x) => x.media_type === 'PHOTO').length,
      videoCount: sorted.filter((x) => x.media_type === 'VIDEO').length,
      pdfCount: sorted.filter((x) => x.media_type === 'PDF').length,
      totalLikes: sorted.reduce((s, x) => s + Number(x.likes_count || 0), 0),
      totalComments: sorted.reduce((s, x) => s + (x.client_notes?.length || 0), 0),
      reportNo: report?.report_no,
      overallStatus: report?.overall_status,
      plannedCumPct: report?.planned_cum_pct ?? null,
      actualCumPct: report?.actual_cum_pct ?? null,
      rainDelayMinutes,
    });
  }

  return groups.sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Mengunggah Foto (otomatis terkompresi ~80-150 KB), PDF (<= 3 MB), atau Video Mikro (<= 1,5 MB)
 * ke bucket privat Supabase Storage `receipts` pada jalur `${projectId}/media_...`.
 */
export async function uploadProjectMediaFile(
  file: File,
  projectId: string,
  mediaType: ProjectMediaType
): Promise<{
  mediaUrl: string;
  storagePath: string | null;
  fileSizeBytes: number;
  mimeType: string;
}> {
  const cleanProjectId = (projectId || '').trim();
  if (!cleanProjectId) {
    throw new Error('Proyek aktif belum dipilih.');
  }

  let uploadBlob: Blob = file;
  let mimeType = file.type || (mediaType === 'PDF' ? 'application/pdf' : mediaType === 'VIDEO' ? 'video/webm' : 'image/jpeg');
  let ext = mediaType === 'PDF' ? 'pdf' : mediaType === 'VIDEO' ? (mimeType.includes('mp4') ? 'mp4' : 'webm') : 'jpg';

  if (mediaType === 'PHOTO') {
    uploadBlob = await compressReceiptImage(
      file,
      MEDIA_LIMITS.PHOTO_MAX_DIM,
      MEDIA_LIMITS.PHOTO_QUALITY
    );
    mimeType = 'image/jpeg';
    ext = 'jpg';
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

  // Fallback lokal hanya untuk foto jika storage cloud sedang tidak dapat dijangkau
  if (mediaType === 'PHOTO') {
    const dataUrl = await fileToBase64(uploadBlob);
    return { mediaUrl: dataUrl, storagePath: null, fileSizeBytes, mimeType };
  }
  throw new Error('Gagal mengunggah berkas ke penyimpanan cloud. Periksa koneksi internet Anda.');
}
