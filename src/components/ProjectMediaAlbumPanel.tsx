import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Camera,
  ExternalLink,
  FileText,
  Film,
  HardDrive,
  Image as ImageIcon,
  MessageSquare,
  Play,
  Plus,
  Square,
  ThumbsUp,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import type {
  DailyProgressReport,
  ProjectMediaAsset,
  ProjectMediaType,
  ProjectSchedule,
  ProjectWeatherLog,
} from '../types';
import {
  MEDIA_LIMITS,
  computeProjectMediaQuota,
  formatBytesCompact,
  groupMediaIntoDailyReels,
  uploadProjectMediaFile,
  validateMediaFileForUpload,
} from '../lib/projectMediaEngine';
import { getLocalDateIso } from '../lib/dailyProgressEngine';
import { getReceiptSignedUrl } from '../lib/receiptStorage';

interface ProjectMediaAlbumPanelProps {
  projectId: string;
  assets: ProjectMediaAsset[];
  dailyReports: DailyProgressReport[];
  weatherLogs: ProjectWeatherLog[];
  schedule: ProjectSchedule | null;
  canUpload: boolean;
  onAddAsset: (params: {
    media_date: string;
    media_type: ProjectMediaType;
    storage_path?: string | null;
    media_url: string;
    file_name?: string;
    mime_type?: string;
    file_size_bytes: number;
    duration_sec?: number | null;
    caption: string;
    area_zona?: string;
    wbs_code?: string;
  }) => Promise<{ success: boolean; message: string }>;
  onDeleteAsset: (assetId: string) => Promise<{ success: boolean; message: string }>;
  onOpenReelForDate: (date: string) => void;
  onNotify: (type: 'ok' | 'err', message: string) => void;
}

export const ProjectMediaAlbumPanel: React.FC<ProjectMediaAlbumPanelProps> = ({
  projectId,
  assets,
  dailyReports,
  weatherLogs,
  schedule,
  canUpload,
  onAddAsset,
  onDeleteAsset,
  onOpenReelForDate,
  onNotify,
}) => {
  const [typeFilter, setTypeFilter] = useState<'ALL' | ProjectMediaType>('ALL');
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [qaStep, setQaStep] = useState<1 | 2>(1);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedType, setSelectedType] = useState<ProjectMediaType | null>(null);
  const [selectedDuration, setSelectedDuration] = useState<number | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [mediaDate, setMediaDate] = useState(() => getLocalDateIso());
  const [caption, setCaption] = useState('');
  const [areaZona, setAreaZona] = useState('');
  const [wbsCode, setWbsCode] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ProjectMediaAsset | null>(null);
  const [deleting, setDeleting] = useState(false);

  // State perekam Video Mikro 360p (maks 15 detik, hemat kuota Supabase gratis)
  const [isRecording, setIsRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const recordSecRef = useRef(0);
  const videoPreviewRef = useRef<HTMLVideoElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  // Hubungkan stream kamera ke elemen <video> SETELAH isRecording=true me-render viewfinder
  useEffect(() => {
    if (isRecording && videoPreviewRef.current && streamRef.current) {
      videoPreviewRef.current.srcObject = streamRef.current;
      videoPreviewRef.current.play().catch(() => {});
    }
  }, [isRecording]);

  // Signed URL cache untuk thumbnail kartu
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    const loadUrls = async () => {
      const next: Record<string, string> = {};
      for (const a of assets.slice(0, 60)) {
        next[a.id] = await getReceiptSignedUrl(a.media_url);
      }
      if (active) setSignedUrls(next);
    };
    if (assets.length > 0) loadUrls();
    return () => {
      active = false;
    };
  }, [assets]);

  const stopCameraTracks = () => {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setIsRecording(false);
  };

  useEffect(() => {
    return () => {
      stopCameraTracks();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const quota = useMemo(() => computeProjectMediaQuota(assets), [assets]);
  const reels = useMemo(
    () => groupMediaIntoDailyReels(assets, dailyReports, weatherLogs),
    [assets, dailyReports, weatherLogs]
  );

  const filteredAssets = useMemo(
    () => (typeFilter === 'ALL' ? assets : assets.filter((a) => a.media_type === typeFilter)),
    [assets, typeFilter]
  );

  const resetUploadModal = () => {
    stopCameraTracks();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setQaStep(1);
    setSelectedFile(null);
    setSelectedType(null);
    setSelectedDuration(null);
    setPreviewUrl('');
    setMediaDate(getLocalDateIso());
    setCaption('');
    setAreaZona('');
    setWbsCode('');
    setUploadError('');
    setUploadModalOpen(false);
  };

  const handleSelectFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError('');
    const check = validateMediaFileForUpload(file);
    if (!check.valid || !check.mediaType) {
      setUploadError(check.error || 'Berkas tidak valid.');
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(file);
    setSelectedType(check.mediaType);
    setSelectedDuration(null);
    setPreviewUrl(check.mediaType === 'PDF' ? '' : URL.createObjectURL(file));
    setQaStep(2);
  };

  const handleStartMicroVideo = async () => {
    setUploadError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setUploadError('Peramban ini belum mendukung rekam video langsung. Silakan pilih file video (maks. 1,5 MB).');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 480 },
          height: { ideal: 360 },
          frameRate: { ideal: 20, max: 24 },
        },
        audio: true,
      });
      streamRef.current = stream;
      chunksRef.current = [];
      const preferredMime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
        ? 'video/webm;codecs=vp8,opus'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, {
        mimeType: preferredMime,
        videoBitsPerSecond: 380000, // ~47 KB/dtk -> 15 dtk ≈ 700 KB!
        audioBitsPerSecond: 48000,
      });
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: 'video/webm' });
        const file = new File([blob], `reel_mikro_${Date.now()}.webm`, { type: 'video/webm' });
        const dur = Math.max(1, recordSecRef.current);
        stopCameraTracks();
        const check = validateMediaFileForUpload(file, dur);
        if (!check.valid) {
          setUploadError(check.error || 'Ukuran video melebihi batas.');
          return;
        }
        setSelectedFile(file);
        setSelectedType('VIDEO');
        setSelectedDuration(dur);
        setPreviewUrl(URL.createObjectURL(file));
        setQaStep(2);
      };

      recordSecRef.current = 0;
      setRecordSec(0);
      setIsRecording(true);
      recorder.start(500);

      recordTimerRef.current = window.setInterval(() => {
        recordSecRef.current += 1;
        setRecordSec(recordSecRef.current);
        if (recordSecRef.current >= MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC) {
          if (mediaRecorderRef.current?.state === 'recording') {
            mediaRecorderRef.current.stop();
          }
        }
      }, 1000);
    } catch {
      stopCameraTracks();
      setUploadError('Izin kamera/mikrofon ditolak atau perangkat tidak memiliki kamera.');
    }
  };

  const handleStopMicroVideo = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    } else {
      stopCameraTracks();
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (qaStep < 2 || !selectedFile || !selectedType) return;
    if (quota.isOverLimit) {
      setUploadError('Kuota penyimpanan paket standar proyek penuh (100 MB). Hapus media lama atau upgrade paket.');
      return;
    }
    setUploading(true);
    setUploadError('');
    try {
      const uploaded = await uploadProjectMediaFile(selectedFile, projectId, selectedType);
      const res = await onAddAsset({
        media_date: mediaDate,
        media_type: selectedType,
        storage_path: uploaded.storagePath,
        media_url: uploaded.mediaUrl,
        file_name: selectedFile.name,
        mime_type: uploaded.mimeType,
        file_size_bytes: uploaded.fileSizeBytes,
        duration_sec: selectedDuration,
        caption: caption.trim() || selectedFile.name,
        area_zona: areaZona.trim() || undefined,
        wbs_code: wbsCode || undefined,
      });
      if (!res.success) {
        setUploadError(res.message);
      } else {
        onNotify('ok', res.message);
        resetUploadModal();
      }
    } catch (err: any) {
      setUploadError(err?.message || 'Gagal mengunggah media.');
    } finally {
      setUploading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    const res = await onDeleteAsset(deleteTarget.id);
    setDeleting(false);
    setDeleteTarget(null);
    onNotify(res.success ? 'ok' : 'err', res.message);
  };

  return (
    <div className="space-y-4">
      {/* Header & Indikator Kuota Penyimpanan Proyek */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
              <Film className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <span>Album Media, Lampiran PDF & Reel Harian</span>
            </h3>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {quota.photoCount} Foto · {quota.videoCount} Video Mikro · {quota.pdfCount} PDF
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1 font-semibold">
              <HardDrive className="h-3.5 w-3.5" />
              Kuota Proyek: {quota.usedLabel} / {quota.quotaLabel} ({quota.usedPct}%)
            </span>
            <div className="h-1.5 w-28 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className={`h-full rounded-full ${
                  quota.isOverLimit
                    ? 'bg-rose-500'
                    : quota.isNearLimit
                    ? 'bg-amber-500'
                    : 'bg-emerald-500'
                }`}
                style={{ width: `${Math.min(100, quota.usedPct)}%` }}
              />
            </div>
            <span className="text-[10px]">
              Foto otomatis dikompresi ~100 KB · Video mikro 360p maks 15 dtk
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {reels.length > 0 && (
            <button
              type="button"
              onClick={() => onOpenReelForDate(reels[0].date)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:opacity-95"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Tonton Reel Terbaru</span>
            </button>
          )}
          {canUpload && (
            <button
              type="button"
              onClick={() => setUploadModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-blue-700"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Unggah Foto / PDF / Video</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter Tipe */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: 'ALL', label: `Semua (${assets.length})` },
            { id: 'PHOTO', label: `Foto (${quota.photoCount})` },
            { id: 'VIDEO', label: `Video Mikro (${quota.videoCount})` },
            { id: 'PDF', label: `PDF (${quota.pdfCount})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setTypeFilter(tab.id)}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
              typeFilter === tab.id
                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Grid Media */}
      {filteredAssets.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center dark:border-slate-700 dark:bg-slate-900">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
            <Camera className="h-6 w-6" />
          </div>
          <h4 className="mt-3 text-sm font-bold text-slate-900 dark:text-white">
            Belum Ada Media di Album Proyek
          </h4>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
            Unggah foto progres lapangan, dokumen PDF pendukung, atau rekam video mikro 15 detik. Semua media otomatis terangkai menjadi Reel Harian Proyek & siap ditautkan ke Laporan Harian.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filteredAssets.map((a) => {
            const url = signedUrls[a.id] || a.media_url;
            return (
              <div
                key={a.id}
                className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900"
              >
                <div
                  onClick={() => onOpenReelForDate(a.media_date)}
                  className="relative flex h-44 cursor-pointer items-center justify-center overflow-hidden bg-slate-100 dark:bg-slate-800"
                >
                  {a.media_type === 'PHOTO' && (
                    <img
                      src={url}
                      alt={a.caption}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-200 hover:scale-105"
                    />
                  )}
                  {a.media_type === 'VIDEO' && (
                    <>
                      <video
                        src={url}
                        muted
                        playsInline
                        preload="metadata"
                        className="h-full w-full object-cover"
                      />
                      <div className="absolute inset-0 flex items-center justify-center bg-black/35">
                        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/90 text-slate-900 shadow-lg">
                          <Play className="h-5 w-5 fill-current pl-0.5" />
                        </span>
                      </div>
                    </>
                  )}
                  {a.media_type === 'PDF' && (
                    <div className="flex flex-col items-center p-4 text-center">
                      <FileText className="h-10 w-10 text-rose-500" />
                      <span className="mt-2 line-clamp-2 text-xs font-bold text-slate-800 dark:text-slate-200">
                        {a.file_name || 'Lampiran PDF'}
                      </span>
                    </div>
                  )}

                  <span className="absolute left-2.5 top-2.5 rounded-lg bg-slate-900/75 px-2 py-0.5 text-[10px] font-bold text-white">
                    {a.media_date}
                  </span>
                  <span className="absolute right-2.5 top-2.5 rounded-lg bg-slate-900/75 px-2 py-0.5 text-[10px] font-semibold text-white">
                    {a.media_type === 'VIDEO'
                      ? `Video${a.duration_sec ? ` ${a.duration_sec}d` : ''}`
                      : a.media_type === 'PDF'
                      ? 'PDF'
                      : 'Foto'}{' '}
                    · {formatBytesCompact(a.file_size_bytes)}
                  </span>
                </div>

                <div className="flex flex-1 flex-col justify-between p-3">
                  <div>
                    <div className="flex items-center gap-1.5">
                      {a.wbs_code && (
                        <span className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                          {a.wbs_code}
                        </span>
                      )}
                      {a.area_zona && (
                        <span className="truncate text-[10px] font-medium text-slate-500">
                          {a.area_zona}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs font-semibold text-slate-900 dark:text-white">
                      {a.caption || 'Dokumentasi lapangan'}
                    </p>
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] text-slate-500 dark:border-slate-800">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex items-center gap-1">
                        <ThumbsUp className="h-3 w-3" /> {a.likes_count || 0}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MessageSquare className="h-3 w-3" /> {a.client_notes?.length || 0}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {a.media_type === 'PDF' && (
                        <a
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-lg p-1 text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
                          title="Buka PDF"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                      {canUpload && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(a)}
                          className="rounded-lg p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          title="Hapus media"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* MODAL QA CARDS UNGGAH MEDIA / REKAM VIDEO MIKRO */}
      {uploadModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 sm:p-4">
          <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Tambah ke Album Media & Reel Harian
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Kartu {qaStep} dari 2 — {qaStep === 1 ? 'Pilih atau Rekam Media' : 'Lengkapi Keterangan & Simpan'}
                </p>
              </div>
              <button
                type="button"
                onClick={resetUploadModal}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5 px-5 pt-3">
              {[1, 2].map((s) => (
                <div
                  key={s}
                  className={`h-1.5 rounded-full ${
                    s <= qaStep ? 'bg-blue-600 dark:bg-blue-400' : 'bg-slate-200 dark:bg-slate-800'
                  }`}
                />
              ))}
            </div>

            <form onSubmit={handleUploadSubmit} className="flex min-h-0 flex-1 flex-col">
              <div className="flex-1 space-y-4 overflow-y-auto p-5">
                {uploadError && (
                  <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                    <span>{uploadError}</span>
                  </div>
                )}

                {qaStep === 1 && (
                  <div className="space-y-3">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                      Media apa yang ingin Anda tambahkan hari ini?
                    </h4>

                    {isRecording ? (
                      <div className="space-y-3 rounded-2xl border border-rose-300 bg-slate-950 p-3 text-center">
                        <video
                          ref={videoPreviewRef}
                          muted
                          playsInline
                          className="mx-auto max-h-56 w-full rounded-xl object-cover"
                        />
                        <div className="flex items-center justify-between px-1 text-xs font-bold text-white">
                          <span className="inline-flex items-center gap-1.5 text-rose-400">
                            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-rose-500" />
                            Merekam 360p: {recordSec} / {MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC} dtk
                          </span>
                          <button
                            type="button"
                            onClick={handleStopMicroVideo}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-rose-700"
                          >
                            <Square className="h-3.5 w-3.5 fill-current" />
                            <span>Selesai Rekam</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-2.5">
                        <label className="flex cursor-pointer items-center gap-3 rounded-2xl border border-slate-200 p-3.5 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-300">
                            <ImageIcon className="h-5 w-5" />
                          </div>
                          <div className="flex-1">
                            <div className="text-xs font-bold text-slate-900 dark:text-white">
                              Unggah Foto Lapangan (Auto-Kompres ~100 KB)
                            </div>
                            <p className="text-[11px] text-slate-500">
                              JPG, PNG, atau WebP — otomatis diperkecil agar hemat kuota & cepat.
                            </p>
                          </div>
                          <Upload className="h-4 w-4 text-slate-400" />
                          <input
                            type="file"
                            accept="image/*"
                            onChange={handleSelectFile}
                            className="hidden"
                          />
                        </label>

                        <button
                          type="button"
                          onClick={handleStartMicroVideo}
                          className="flex items-center gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/40 p-3.5 text-left hover:bg-indigo-50 dark:border-indigo-900/60 dark:bg-indigo-950/20 dark:hover:bg-indigo-950/40"
                        >
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-300">
                            <Video className="h-5 w-5" />
                          </div>
                          <div className="flex-1">
                            <div className="text-xs font-bold text-slate-900 dark:text-white">
                              Rekam Video Mikro Langsung (360p · Maks 15 Detik)
                            </div>
                            <p className="text-[11px] text-slate-500">
                              Otomatis direkam dengan bitrate hemat (~700 KB) siap tayang di Reel Harian.
                            </p>
                          </div>
                          <ArrowRight className="h-4 w-4 text-indigo-500" />
                        </button>

                        <label className="flex cursor-pointer items-center gap-3 rounded-2xl border border-slate-200 p-3.5 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-700 dark:bg-rose-900/60 dark:text-rose-300">
                            <FileText className="h-5 w-5" />
                          </div>
                          <div className="flex-1">
                            <div className="text-xs font-bold text-slate-900 dark:text-white">
                              Unggah Lampiran PDF / Video dari Galeri
                            </div>
                            <p className="text-[11px] text-slate-500">
                              PDF maks. 3 MB (Berita Acara, PTW, Uji Mutu) atau Video MP4/WebM maks. 1,5 MB.
                            </p>
                          </div>
                          <Upload className="h-4 w-4 text-slate-400" />
                          <input
                            type="file"
                            accept="application/pdf,video/mp4,video/webm"
                            onChange={handleSelectFile}
                            className="hidden"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                )}

                {qaStep === 2 && selectedFile && selectedType && (
                  <div className="space-y-3">
                    {previewUrl && selectedType === 'PHOTO' && (
                      <img
                        src={previewUrl}
                        alt="Pratinjau"
                        className="max-h-44 w-full rounded-xl object-cover"
                      />
                    )}
                    {previewUrl && selectedType === 'VIDEO' && (
                      <video
                        src={previewUrl}
                        controls
                        playsInline
                        className="max-h-44 w-full rounded-xl bg-black"
                      />
                    )}
                    {selectedType === 'PDF' && (
                      <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/60">
                        <FileText className="h-6 w-6 text-rose-500" />
                        <div className="min-w-0 flex-1 text-xs">
                          <div className="truncate font-bold text-slate-900 dark:text-white">
                            {selectedFile.name}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {formatBytesCompact(selectedFile.size)}
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Tanggal Dokumentasi
                        </label>
                        <input
                          type="date"
                          value={mediaDate}
                          onChange={(e) => setMediaDate(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Area / Zona (Opsional)
                        </label>
                        <input
                          type="text"
                          value={areaZona}
                          onChange={(e) => setAreaZona(e.target.value)}
                          placeholder="Mis. Pondasi Kontainer Kiri"
                          className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                      </div>
                    </div>

                    {schedule && schedule.items.length > 0 && (
                      <div>
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Tautkan Sub-Divisi Kurva "S" (Opsional)
                        </label>
                        <select
                          value={wbsCode}
                          onChange={(e) => setWbsCode(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        >
                          <option value="">-- Tidak ditautkan --</option>
                          {schedule.items.map((it) => (
                            <option key={it.id} value={it.wbs_code}>
                              {it.wbs_code} — {it.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div>
                      <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Keterangan / Caption Reel
                      </label>
                      <textarea
                        rows={2}
                        value={caption}
                        onChange={(e) => setCaption(e.target.value)}
                        placeholder="Jelaskan singkat progres atau isi dokumen..."
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/70 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => (qaStep === 1 ? resetUploadModal() : setQaStep(1))}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  {qaStep === 2 && <ArrowLeft className="h-3.5 w-3.5" />}
                  <span>{qaStep === 1 ? 'Tutup' : 'Ganti Berkas'}</span>
                </button>
                {qaStep === 2 && (
                  <button
                    type="submit"
                    disabled={uploading}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>{uploading ? 'Mengunggah...' : 'Simpan ke Album & Reel'}</span>
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Non-Blocking */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">
              Hapus Media dari Album?
            </h4>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              "{deleteTarget.caption || deleteTarget.file_name}" akan dihapus dari Album Proyek & Reel Harian untuk menghemat kuota penyimpanan.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl border border-slate-300 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-300"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="rounded-xl bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {deleting ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
