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
} from '../types';
import { getDirectDailyReportBadge } from './dailyProgressEngine';
import { getSupabaseClient } from './supabase';

export const MEDIA_LIMITS = {
  MAX_PDF_BYTES: 3 * 1024 * 1024, // 3 MB
  MAX_VIDEO_BYTES: 3 * 1024 * 1024, // 3 MB (lolos instan & batas akhir cloud)
  MAX_VIDEO_RAW_BYTES: 60 * 1024 * 1024, // 60 MB (video mentah galeri -> trim maks 10 dtk + kompresi 480p)
  MAX_VIDEO_DURATION_SEC: 10, // 10 detik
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

export interface FeelingActivityOption {
  id: string;
  emoji: string;
  prefix: 'merasa' | 'sedang';
  label: string;
  displayText: string;
}

export const FEELING_ACTIVITY_OPTIONS: FeelingActivityOption[] = [
  { id: 'semangat', emoji: '🔥', prefix: 'merasa', label: 'Semangat', displayText: 'merasa Semangat 🔥' },
  { id: 'lega', emoji: '✅', prefix: 'merasa', label: 'Lega (Target Tercapai)', displayText: 'merasa Lega (Target Tercapai) ✅' },
  { id: 'fokus', emoji: '🎯', prefix: 'merasa', label: 'Fokus', displayText: 'merasa Fokus 🎯' },
  { id: 'bangga', emoji: '🏆', prefix: 'merasa', label: 'Bangga', displayText: 'merasa Bangga 🏆' },
  { id: 'waspada_cuaca', emoji: '🌧️', prefix: 'merasa', label: 'Waspada Cuaca', displayText: 'merasa Waspada Cuaca 🌧️' },
  { id: 'butuh_dukungan', emoji: '🤝', prefix: 'merasa', label: 'Butuh Dukungan', displayText: 'merasa Butuh Dukungan 🤝' },
  { id: 'pengecoran', emoji: '🏗️', prefix: 'sedang', label: 'Pengecoran / Struktur', displayText: 'sedang Pengecoran / Struktur 🏗️' },
  { id: 'inspeksi', emoji: '🔍', prefix: 'sedang', label: 'Inspeksi Lapangan', displayText: 'sedang Inspeksi Lapangan 🔍' },
  { id: 'koordinasi', emoji: '💬', prefix: 'sedang', label: 'Koordinasi Tim', displayText: 'sedang Koordinasi Tim 💬' },
  { id: 'lembur', emoji: '🌙', prefix: 'sedang', label: 'Lembur', displayText: 'sedang Lembur 🌙' },
  { id: 'serah_terima', emoji: '📋', prefix: 'sedang', label: 'Serah Terima', displayText: 'sedang Serah Terima 📋' },
];

export function formatTaggedPeopleSummary(people?: string[] | null): string {
  const clean = (people || []).map((p) => p.trim()).filter(Boolean);
  if (clean.length === 0) return '';
  if (clean.length === 1) return clean[0];
  if (clean.length === 2) return `${clean[0]} dan ${clean[1]}`;
  return `${clean[0]} dan ${clean.length - 1} lainnya`;
}

export function formatRelativeTimeId(iso?: string | null): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Baru saja';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} jam lalu`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay === 1) return 'Kemarin';
  if (diffDay < 7) return `${diffDay} hari lalu`;
  try {
    return new Date(ts).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
  } catch {
    return iso.slice(0, 10);
  }
}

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
  reportStatus?: string;
  overallStatus?: string;
  plannedCumPct?: number | null;
  actualCumPct?: number | null;
  rainDelayMinutes: number;
}

export interface ProjectFeedPost {
  postId: string;
  primaryItem: ProjectMediaAsset;
  items: ProjectMediaAsset[];
  photos: ProjectMediaAsset[];
  videos: ProjectMediaAsset[];
  pdfs: ProjectMediaAsset[];
  isTextOnly: boolean;
  date: string;
  channel: ProjectReelChannel;
  shareWithClient: boolean;
  caption: string;
  areaZona?: string;
  feelingActivity?: string | null;
  taggedPeople: string[];
  authorName: string;
  createdAt?: string;
  linkedReportId?: string | null;
  reportNo?: string;
  reportStatus?: string;
  plannedCumPct?: number | null;
  actualCumPct?: number | null;
  rainDelayMinutes: number;
  viewedByClient: boolean;
  viewedByClientName?: string | null;
  clientSpecialCount: number;
  totalComments: number;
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
  durationSec?: number | null,
  options?: { allowAutoCompress?: boolean }
): {
  valid: boolean;
  mediaType?: ProjectMediaType;
  needsCompression?: boolean;
  needsTrim?: boolean;
  error?: string;
} {
  const mediaType = detectMediaTypeFromFile(file);
  if (!mediaType) {
    return {
      valid: false,
      error: 'Format berkas tidak didukung. Gunakan Foto (JPG/PNG/WebP), PDF, atau Video singkat (MP4/WebM/MOV).',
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
    const exceedsDuration =
      typeof durationSec === 'number' && durationSec > MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC + 0.5;

    if (options?.allowAutoCompress) {
      if (file.size > MEDIA_LIMITS.MAX_VIDEO_RAW_BYTES) {
        return {
          valid: false,
          mediaType,
          error: `Ukuran video mentah (${formatBytesCompact(file.size)}) terlalu besar (maks. 60 MB). Gunakan video lebih ringkas atau "Rekam Video Langsung".`,
        };
      }
      return {
        valid: true,
        mediaType,
        needsTrim: exceedsDuration,
        needsCompression: exceedsDuration || file.size > MEDIA_LIMITS.MAX_VIDEO_BYTES,
      };
    }

    if (exceedsDuration) {
      return {
        valid: false,
        mediaType,
        error: `Durasi video (${Math.round(durationSec!)} dtk) melebihi batas maksimal ${MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC} detik.`,
      };
    }
    if (file.size > MEDIA_LIMITS.MAX_VIDEO_BYTES) {
      return {
        valid: false,
        mediaType,
        error: `Ukuran video (${formatBytesCompact(file.size)}) melebihi batas hemat kuota (maks. 3 MB). Gunakan kompresi otomatis atau "Rekam Video Langsung".`,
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

  return { valid: true, mediaType, needsCompression: false, needsTrim: false };
}

/**
 * Memotong (trim maks. 10 detik) dan/atau mengompresi video pendek langsung di browser ke 480p
 * hemat kuota menggunakan <video> + <canvas> + MediaRecorder tanpa biaya server.
 */
export async function compressShortVideoInBrowser(
  file: File,
  onProgress?: (pct: number) => void,
  trimOptions?: { startSec?: number; endSec?: number; watermark?: PhotoWatermarkOptions }
): Promise<{ file: File; durationSec: number | null; originalBytes: number; compressedBytes: number }> {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
    throw new Error(
      'Peramban ini belum mendukung potong/kompresi video otomatis. Silakan unggah video ≤ 10 dtk (≤ 3 MB) atau gunakan "Rekam Video Langsung".'
    );
  }

  const srcUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.src = srcUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('Gagal membaca metadata video.')), 8000);
      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Format video tidak dapat diputar oleh peramban ini untuk dipotong/dikompresi.'));
      };
    });

    const totalDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
    const rawStart = Math.max(0, Number(trimOptions?.startSec || 0));
    const safeStart = totalDur ? Math.min(Math.max(0, totalDur - 0.5), rawStart) : rawStart;
    const maxEnd = safeStart + MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC;
    const requestedEnd =
      typeof trimOptions?.endSec === 'number' && trimOptions.endSec > safeStart
        ? Math.min(trimOptions.endSec, maxEnd)
        : totalDur
        ? Math.min(totalDur, maxEnd)
        : maxEnd;
    const safeEnd = totalDur ? Math.min(totalDur, requestedEnd) : requestedEnd;
    const clipDuration = Math.max(1, safeEnd - safeStart);

    if (clipDuration > MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC + 0.5) {
      throw new Error(
        `Durasi potongan (${Math.round(clipDuration)} dtk) melebihi batas maksimal ${MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC} detik.`
      );
    }

    // Lompat ke titik awal potongan (seek) sebelum mulai merekam
    if (safeStart > 0.05) {
      await new Promise<void>((resolve) => {
        const t = window.setTimeout(resolve, 2500);
        video.onseeked = () => {
          window.clearTimeout(t);
          video.onseeked = null;
          resolve();
        };
        video.currentTime = safeStart;
      });
    }

    const srcW = video.videoWidth || 640;
    const srcH = video.videoHeight || 480;
    const maxLongSide = 640;
    const scale = Math.min(1, maxLongSide / Math.max(srcW, srcH));
    // Pastikan dimensi genap agar kompatibel dengan encoder video
    const targetW = Math.max(240, Math.round((srcW * scale) / 2) * 2);
    const targetH = Math.max(240, Math.round((srcH * scale) / 2) * 2);

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof canvas.captureStream !== 'function') {
      throw new Error(
        'Peramban ini belum mendukung potong/kompresi video otomatis. Silakan unggah video ≤ 10 dtk (≤ 3 MB) atau gunakan "Rekam Video Langsung".'
      );
    }

    const canvasStream = canvas.captureStream(24);
    const combinedTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
    const watermarkLogo = trimOptions?.watermark ? await loadProyekCairWatermarkLogo() : null;

    // Coba pertahankan audio asli jika didukung browser (non-blocking)
    try {
      const vidAny = video as any;
      const vidStream: MediaStream | null =
        typeof vidAny.captureStream === 'function'
          ? vidAny.captureStream()
          : typeof vidAny.mozCaptureStream === 'function'
          ? vidAny.mozCaptureStream()
          : null;
      if (vidStream) {
        vidStream.getAudioTracks().forEach((tr) => combinedTracks.push(tr));
      }
    } catch {
      // Lanjut tanpa audio jika browser membatasi captureStream pada elemen video
    }

    const outStream = new MediaStream(combinedTracks);
    const mimeCandidates = [
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp8',
      'video/webm',
      'video/mp4',
    ];
    const chosenMime =
      typeof MediaRecorder.isTypeSupported === 'function'
        ? mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || ''
        : '';

    const recorderOpts: MediaRecorderOptions = {
      videoBitsPerSecond: 650000,
      audioBitsPerSecond: 48000,
    };
    if (chosenMime) recorderOpts.mimeType = chosenMime;

    const recorder = new MediaRecorder(outStream, recorderOpts);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };

    const compressedFile = await new Promise<File>((resolve, reject) => {
      let rafId = 0;
      let stopped = false;

      const finish = () => {
        if (stopped) return;
        stopped = true;
        if (rafId) cancelAnimationFrame(rafId);
        video.pause();
        if (recorder.state === 'recording') {
          recorder.stop();
        }
      };

      const maxWaitMs = Math.round((clipDuration + 5) * 1000);
      const safetyTimer = window.setTimeout(finish, maxWaitMs);

      recorder.onstop = () => {
        window.clearTimeout(safetyTimer);
        outStream.getTracks().forEach((t) => t.stop());
        const rawType = chosenMime || recorder.mimeType || 'video/webm';
        const baseMime = rawType.split(';')[0].trim().toLowerCase() || 'video/webm';
        const ext = baseMime.includes('mp4') ? 'mp4' : 'webm';
        const blob = new Blob(chunks, { type: baseMime });
        if (blob.size === 0) {
          reject(new Error('Hasil pemotongan/kompresi video kosong. Coba gunakan "Rekam Video Langsung".'));
          return;
        }
        const outFile = new File([blob], `video_ringkas_${Date.now()}.${ext}`, { type: baseMime });
        onProgress?.(100);
        resolve(outFile);
      };

      recorder.onerror = () => {
        window.clearTimeout(safetyTimer);
        outStream.getTracks().forEach((t) => t.stop());
        reject(new Error('Gagal memotong/mengompresi video di peramban.'));
      };

      video.onended = finish;

      const renderFrame = () => {
        if (stopped || video.paused || video.ended) return;
        if (video.currentTime >= safeEnd - 0.05) {
          finish();
          return;
        }
        ctx.drawImage(video, 0, 0, targetW, targetH);
        if (trimOptions?.watermark) {
          drawPhotoWatermark(ctx, targetW, targetH, trimOptions.watermark, watermarkLogo);
        }
        const elapsed = Math.max(0, video.currentTime - safeStart);
        onProgress?.(Math.min(99, Math.round((elapsed / clipDuration) * 100)));
        rafId = requestAnimationFrame(renderFrame);
      };

      recorder.start(350);
      video
        .play()
        .then(() => {
          onProgress?.(5);
          rafId = requestAnimationFrame(renderFrame);
        })
        .catch(() => {
          window.clearTimeout(safetyTimer);
          finish();
          reject(new Error('Peramban memblokir pemutaran otomatis untuk pemotongan video.'));
        });
    });

    if (compressedFile.size > MEDIA_LIMITS.MAX_VIDEO_BYTES) {
      throw new Error(
        `Setelah dipotong & dikompresi, ukuran video masih ${formatBytesCompact(compressedFile.size)} (maks. 3 MB). Coba pilih durasi potongan sedikit lebih singkat.`
      );
    }

    return {
      file: compressedFile,
      durationSec: Math.max(1, Math.round(clipDuration)),
      originalBytes: file.size,
      compressedBytes: compressedFile.size,
    };
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(srcUrl);
  }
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
    if (a.media_type === 'TEXT') return false;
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
      reportStatus: report ? getDirectDailyReportBadge(report).label : undefined,
      overallStatus: report?.overall_status,
      plannedCumPct: report?.planned_cum_pct ?? null,
      actualCumPct: report?.actual_cum_pct ?? null,
      rainDelayMinutes,
    });
  }

  return groups.sort((a, b) => {
    const latestA = a.items.reduce(
      (max, it) => (String(it.created_at || '') > max ? String(it.created_at || '') : max),
      ''
    );
    const latestB = b.items.reduce(
      (max, it) => (String(it.created_at || '') > max ? String(it.created_at || '') : max),
      ''
    );
    if (latestA && latestB && latestA !== latestB) {
      return latestB.localeCompare(latestA);
    }
    const dateDiff = b.date.localeCompare(a.date);
    if (dateDiff !== 0) return dateDiff;
    // Pada waktu/tanggal yang sama, Reel RESMI tampil lebih dulu daripada KOORDINASI
    return a.channel === 'RESMI' ? -1 : 1;
  });
}

/**
 * Mengelompokkan media menjadi Postingan Feed ala Facebook (1 batch unggahan = 1 postingan kolase).
 * Untuk kanal RESMI, otomatis terhubung ke Laporan Progres Harian pada tanggal tersebut sebagai bukti visual.
 */
export function groupMediaIntoFeedPosts(
  assets: ProjectMediaAsset[],
  dailyReports: DailyProgressReport[],
  weatherLogs: ProjectWeatherLog[],
  options?: {
    channelFilter?: 'ALL' | ProjectReelChannel;
    typeFilter?: 'ALL' | ProjectMediaType;
    isClientViewer?: boolean;
  }
): ProjectFeedPost[] {
  const channelFilter = options?.channelFilter || 'ALL';
  const typeFilter = options?.typeFilter || 'ALL';
  const isClientViewer = Boolean(options?.isClientViewer);

  const visibleAssets = assets.filter((a) => {
    const ch: ProjectReelChannel = a.reel_channel || 'RESMI';
    if (isClientViewer && ch === 'KOORDINASI' && !a.share_with_client) return false;
    if (channelFilter !== 'ALL' && ch !== channelFilter) return false;
    if (typeFilter !== 'ALL' && a.media_type !== typeFilter) return false;
    return true;
  });

  const byPost = new Map<string, ProjectMediaAsset[]>();
  for (const a of visibleAssets) {
    const key = a.post_group_id ? `grp::${a.post_group_id}` : `single::${a.id}`;
    const list = byPost.get(key) || [];
    list.push(a);
    byPost.set(key, list);
  }

  const posts: ProjectFeedPost[] = [];
  for (const [postId, list] of byPost.entries()) {
    const sorted = list.slice().sort((a, b) => {
      const rank = (t: ProjectMediaType) => (t === 'PHOTO' ? 0 : t === 'VIDEO' ? 1 : 2);
      const diff = rank(a.media_type) - rank(b.media_type);
      if (diff !== 0) return diff;
      return String(a.created_at || '').localeCompare(String(b.created_at || ''));
    });

    const primary = sorted[0];
    const date = (primary.media_date || '').slice(0, 10);
    const channel: ProjectReelChannel = primary.reel_channel || 'RESMI';

    const report =
      dailyReports.find((r) => primary.daily_report_id && r.id === primary.daily_report_id) ||
      (channel === 'RESMI'
        ? dailyReports.find(
            (r) => !r.is_batal && r.status_dokumen !== 'BATAL' && r.report_date === date
          )
        : undefined);

    const rainDelayMinutes = weatherLogs
      .filter((w) => w.log_date === date && w.dampak === 'HENTI_KERJA')
      .reduce((s, w) => s + Number(w.durasi_henti_menit || 0), 0);

    const allComments = sorted.flatMap((x) => x.client_notes || []);
    const clientSpecialCount = allComments.filter(
      (c) => c.is_client_special || /viewer|pengamat|klien/i.test(c.role)
    ).length;
    const viewedItem = sorted.find((x) => Boolean(x.client_viewed_at));

    const photos = sorted.filter((x) => x.media_type === 'PHOTO');
    const videos = sorted.filter((x) => x.media_type === 'VIDEO');
    const pdfs = sorted.filter((x) => x.media_type === 'PDF');
    const isTextOnly = photos.length === 0 && videos.length === 0 && pdfs.length === 0;
    const taggedPeople = Array.isArray(primary.tagged_people)
      ? primary.tagged_people.map((p) => String(p).trim()).filter(Boolean)
      : [];

    posts.push({
      postId,
      primaryItem: primary,
      items: sorted,
      photos,
      videos,
      pdfs,
      isTextOnly,
      date,
      channel,
      shareWithClient: sorted.some((x) => x.share_with_client),
      caption: primary.caption || 'Dokumentasi progres lapangan',
      areaZona: primary.area_zona,
      feelingActivity: primary.feeling_activity || null,
      taggedPeople,
      authorName: primary.created_by_name || 'Tim Lapangan',
      createdAt: primary.created_at,
      linkedReportId: report?.id || primary.daily_report_id || null,
      reportNo: report?.report_no,
      reportStatus: report ? getDirectDailyReportBadge(report).label : undefined,
      plannedCumPct: report?.planned_cum_pct ?? null,
      actualCumPct: report?.actual_cum_pct ?? null,
      rainDelayMinutes,
      viewedByClient: Boolean(viewedItem),
      viewedByClientName: viewedItem?.client_viewed_by || null,
      clientSpecialCount,
      totalComments: allComments.length,
    });
  }

  return posts.sort((a, b) => {
    const latestA = a.items.reduce(
      (max, it) => (String(it.created_at || '') > max ? String(it.created_at || '') : max),
      String(a.createdAt || '')
    );
    const latestB = b.items.reduce(
      (max, it) => (String(it.created_at || '') > max ? String(it.created_at || '') : max),
      String(b.createdAt || '')
    );
    if (latestA && latestB && latestA !== latestB) {
      return latestB.localeCompare(latestA);
    }
    return b.date.localeCompare(a.date);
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
  if (item.feeling_activity) lines.push(`Suasana: ${item.feeling_activity}`);
  if (Array.isArray(item.tagged_people) && item.tagged_people.length > 0) {
    lines.push(`Bersama: ${formatTaggedPeopleSummary(item.tagged_people)}`);
  }
  if (item.caption) lines.push(`Catatan: ${item.caption}`);
  if (item.wbs_code || item.area_zona) {
    lines.push(`Lokasi/WBS: ${[item.wbs_code, item.area_zona].filter(Boolean).join(' · ')}`);
  }
  lines.push(`— Didokumentasikan via *Proyek Cair* (${appUrl})`);
  return lines.join('\n');
}

let cachedWatermarkLogoPromise: Promise<HTMLImageElement | null> | null = null;

function loadProyekCairWatermarkLogo(): Promise<HTMLImageElement | null> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  if (!cachedWatermarkLogoPromise) {
    cachedWatermarkLogoPromise = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => {
        // Fallback ke words_light.png jika versi ringan gagal dimuat
        const fallback = new Image();
        fallback.crossOrigin = 'anonymous';
        fallback.onload = () => resolve(fallback);
        fallback.onerror = () => {
          // Jangan cache null permanen agar unggahan berikutnya mencoba muat ulang saat online
          cachedWatermarkLogoPromise = null;
          resolve(null);
        };
        fallback.src = '/words_light.png';
      };
      img.src = '/watermark_proyek_cair.png';
    });
  }
  return cachedWatermarkLogoPromise;
}

function truncateCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (!text) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo > 0 ? `${text.slice(0, lo)}…` : '';
}

/**
 * Menggambar watermark proyek + logo resmi "Proyek Cair" (/watermark_proyek_cair.png)
 * secara elegan, proporsional (anti-tabrak teks vs logo di foto potret/lanskap/video),
 * dan akurat pada tanggal/jam.
 */
function drawPhotoWatermark(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts?: PhotoWatermarkOptions,
  logoImg?: HTMLImageElement | null
) {
  const minSide = Math.min(width, height);
  const barH = Math.max(44, Math.min(96, Math.round(height * 0.1)));
  const yTop = height - barH;

  // Gradasi bawah lembut (90%+ objek media tetap bersih total)
  ctx.save();
  const grad = ctx.createLinearGradient(0, yTop - barH * 0.45, 0, height);
  grad.addColorStop(0, 'rgba(15, 23, 42, 0)');
  grad.addColorStop(0.45, 'rgba(15, 23, 42, 0.58)');
  grad.addColorStop(1, 'rgba(15, 23, 42, 0.88)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, yTop - barH * 0.45, width, barH * 1.45);

  const padX = Math.max(12, Math.round(width * 0.024));
  const titleSize = Math.max(11, Math.min(18, Math.round(minSide * 0.021)));
  const subSize = Math.max(9, Math.min(13, Math.round(minSide * 0.0155)));

  // Hitung dimensi logo kanan secara aman (dibatasi lebar DAN tinggi barH agar tidak keluar gradasi)
  let reservedLogoW = Math.max(88, Math.min(180, Math.round(width * 0.24)));
  let drawLogoW = 0;
  let drawLogoH = 0;
  if (logoImg && logoImg.width > 0 && logoImg.height > 0) {
    const aspect = logoImg.width / logoImg.height;
    const maxLogoH = Math.max(22, Math.round(barH * 0.7));
    const maxLogoW = Math.max(76, Math.min(195, Math.round(width * 0.24)));
    drawLogoW = Math.min(maxLogoW, Math.round(maxLogoH * aspect));
    drawLogoH = Math.round(drawLogoW / aspect);
    reservedLogoW = drawLogoW;
  }

  // Lebar maksimum teks kiri sehingga DIJAMIN tidak pernah menabrak logo kanan
  const maxTextW = Math.max(80, width - padX * 3 - reservedLogoW);

  // KIRI: Info Proyek, Kontraktor, Tanggal (hanya tampilkan jam jika tanggal = hari ini!), & Area
  const now = new Date();
  const todayLocalIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const dateLabel = (opts?.mediaDate || '').trim();
  const dateTimeDisplay =
    !dateLabel || dateLabel === todayLocalIso
      ? `${dateLabel || todayLocalIso} ${hh}:${mm}`
      : dateLabel;

  const line1Raw = [opts?.projectName || 'Proyek Konstruksi', opts?.contractorName]
    .filter(Boolean)
    .join(' · ');
  const line2Raw = [
    dateTimeDisplay,
    opts?.areaZona,
    opts?.channel === 'KOORDINASI' ? 'Koordinasi' : 'Progres Resmi',
  ]
    .filter(Boolean)
    .join(' · ');

  ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
  ctx.shadowBlur = 4;
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'left';

  ctx.fillStyle = 'rgba(255, 255, 255, 0.97)';
  ctx.font = `700 ${titleSize}px system-ui, -apple-system, Segoe UI, sans-serif`;
  const line1 = truncateCanvasText(ctx, line1Raw, maxTextW);
  ctx.fillText(line1, padX, height - Math.round(barH * 0.45), maxTextW);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.92)';
  ctx.font = `500 ${subSize}px system-ui, -apple-system, Segoe UI, sans-serif`;
  const line2 = truncateCanvasText(ctx, line2Raw, maxTextW);
  ctx.fillText(line2, padX, height - Math.round(barH * 0.14), maxTextW);

  // KANAN: Logo Resmi Proyek Cair (terpusat vertikal di dalam barH)
  ctx.shadowBlur = 0;
  if (logoImg && drawLogoW > 0 && drawLogoH > 0) {
    const logoX = width - padX - drawLogoW;
    const logoY = yTop + Math.round((barH - drawLogoH) / 2);
    ctx.globalAlpha = 0.95;
    ctx.drawImage(logoImg, logoX, logoY, drawLogoW, drawLogoH);
  } else {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${titleSize}px system-ui, -apple-system, Segoe UI, sans-serif`;
    ctx.fillText('Proyek Cair', width - padX, height - Math.round(barH * 0.44));
    ctx.fillStyle = 'rgba(186, 230, 253, 0.92)';
    ctx.font = `500 ${Math.max(8, subSize - 1)}px system-ui, -apple-system, Segoe UI, sans-serif`;
    ctx.fillText('proyek-cair.vercel.app', width - padX, height - Math.round(barH * 0.14));
  }
  ctx.restore();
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
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() =>
        createImageBitmap(file)
      );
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
    const logoImg = await loadProyekCairWatermarkLogo();
    drawPhotoWatermark(ctx, w, h, watermark, logoImg);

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
  const rawMime = (
    options?.mimeType ||
    fileOrBlob.type ||
    (mediaType === 'PDF' ? 'application/pdf' : mediaType === 'VIDEO' ? 'video/webm' : 'image/webp')
  )
    .split(';')[0]
    .trim()
    .toLowerCase();
  // Normalisasi MIME video (Safari/iPhone quicktime/m4v -> video/mp4) agar cocok dengan allowed_mime_types bucket
  let mimeType =
    mediaType === 'VIDEO' && (rawMime === 'video/quicktime' || rawMime === 'video/x-m4v' || !rawMime.startsWith('video/'))
      ? 'video/mp4'
      : rawMime;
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
  let lastStorageErr = '';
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
    } else if (error?.message) {
      lastStorageErr = error.message;
    }
  }

  throw new Error(
    lastStorageErr
      ? `Gagal mengunggah berkas ke cloud: ${lastStorageErr}`
      : 'Gagal mengunggah berkas ke penyimpanan cloud. Periksa koneksi internet Anda lalu coba lagi.'
  );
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

  // Branding marketing Proyek Cair (Logo asli words_light / watermark_proyek_cair.png)
  const logoImg = await loadProyekCairWatermarkLogo();
  if (logoImg && logoImg.width > 0) {
    const lw = 210;
    const lh = Math.round((logoImg.height / logoImg.width) * lw);
    ctx.drawImage(logoImg, 40, H - lh - 30, lw, lh);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 20px system-ui, sans-serif';
    ctx.fillText('proyek-cair.vercel.app', 270, H - 56);
  } else {
    ctx.fillStyle = '#34d399';
    ctx.font = '800 26px system-ui, sans-serif';
    ctx.fillText('● Proyek Cair', 40, H - 64);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 20px system-ui, sans-serif';
    ctx.fillText('proyek-cair.vercel.app', 240, H - 64);
  }

  return new Promise((res) => canvas.toBlob((b) => res(b), 'image/png'));
}
