import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpCircle,
  Camera,
  ExternalLink,
  Eye,
  FileText,
  Film,
  HardDrive,
  Image as ImageIcon,
  MessageSquare,
  Play,
  Plus,
  Sparkles,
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
  ProjectReelChannel,
  ProjectSchedule,
  ProjectWeatherLog,
} from '../types';
import {
  MEDIA_LIMITS,
  compressPhotosBatch,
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
  projectName: string;
  contractorName: string;
  isClientViewer: boolean;
  assets: ProjectMediaAsset[];
  dailyReports: DailyProgressReport[];
  weatherLogs: ProjectWeatherLog[];
  schedule: ProjectSchedule | null;
  canUpload: boolean;
  onAddAsset: (params: {
    media_date: string;
    media_type: ProjectMediaType;
    reel_channel?: ProjectReelChannel;
    share_with_client?: boolean;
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
  onPromoteToOfficial: (assetId: string) => Promise<{ success: boolean; message: string }>;
  onDeleteAsset: (assetId: string) => Promise<{ success: boolean; message: string }>;
  onOpenReelByKey: (key: string) => void;
  onNotify: (type: 'ok' | 'err', message: string) => void;
}

interface StagedBatchPhoto {
  id: string;
  file: File;
  previewUrl: string;
  caption: string;
  rawBytes: number;
}

export const ProjectMediaAlbumPanel: React.FC<ProjectMediaAlbumPanelProps> = ({
  projectId,
  projectName,
  contractorName,
  isClientViewer,
  assets,
  dailyReports,
  weatherLogs,
  schedule,
  canUpload,
  onAddAsset,
  onPromoteToOfficial,
  onDeleteAsset,
  onOpenReelByKey,
  onNotify,
}) => {
  const [channelFilter, setChannelFilter] = useState<'ALL' | ProjectReelChannel>('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | ProjectMediaType>('ALL');
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [qaStep, setQaStep] = useState<1 | 2>(1);

  // Batch multi-photo state ATAU single video/PDF state
  const [stagedPhotos, setStagedPhotos] = useState<StagedBatchPhoto[]>([]);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedType, setSelectedType] = useState<ProjectMediaType | null>(null);
  const [selectedDuration, setSelectedDuration] = useState<number | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');

  // Metadata bersama
  const [reelChannel, setReelChannel] = useState<ProjectReelChannel>('RESMI');
  const [shareWithClient, setShareWithClient] = useState<boolean>(true);
  const [mediaDate, setMediaDate] = useState(() => getLocalDateIso());
  const [caption, setCaption] = useState('');
  const [areaZona, setAreaZona] = useState('');
  const [wbsCode, setWbsCode] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ProjectMediaAsset | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [promotingId, setPromotingId] = useState<string | null>(null);

  // State perekam Video Mikro 360p (maks 15 detik)
  const [isRecording, setIsRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const recordSecRef = useRef(0);
  const videoPreviewRef = useRef<HTMLVideoElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  // Hubungkan stream kamera SETELAH elemen viewfinder <video> ter-mount
  useEffect(() => {
    if (isRecording && videoPreviewRef.current && streamRef.current) {
      videoPreviewRef.current.srcObject = streamRef.current;
      videoPreviewRef.current.play().catch(() => {});
    }
  }, [isRecording]);

  // Signed URL cache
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
      stagedPhotos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    };
  }, []);

  const visibleAssets = useMemo(
    () =>
      assets.filter((a) => {
        if (isClientViewer && a.reel_channel === 'KOORDINASI' && !a.share_with_client) return false;
        return true;
      }),
    [assets, isClientViewer]
  );

  const quota = useMemo(() => computeProjectMediaQuota(assets), [assets]);
  const reels = useMemo(
    () => groupMediaIntoDailyReels(visibleAssets, dailyReports, weatherLogs, { isClientViewer }),
    [visibleAssets, dailyReports, weatherLogs, isClientViewer]
  );

  const filteredAssets = useMemo(
    () =>
      visibleAssets.filter((a) => {
        if (channelFilter !== 'ALL' && (a.reel_channel || 'RESMI') !== channelFilter) return false;
        if (typeFilter !== 'ALL' && a.media_type !== typeFilter) return false;
        return true;
      }),
    [visibleAssets, channelFilter, typeFilter]
  );

  const resetUploadModal = () => {
    stopCameraTracks();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    stagedPhotos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    setQaStep(1);
    setStagedPhotos([]);
    setSelectedFile(null);
    setSelectedType(null);
    setSelectedDuration(null);
    setPreviewUrl('');
    setReelChannel('RESMI');
    setShareWithClient(true);
    setMediaDate(getLocalDateIso());
    setCaption('');
    setAreaZona('');
    setWbsCode('');
    setUploadError('');
    setUploadProgressText('');
    setUploadModalOpen(false);
  };

  // Pilih 1–10 foto sekaligus!
  const handleSelectMultiPhotos = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    if (fileList.length === 0) return;
    setUploadError('');

    const limited = fileList.slice(0, MEDIA_LIMITS.MAX_BATCH_PHOTOS);
    if (fileList.length > MEDIA_LIMITS.MAX_BATCH_PHOTOS) {
      setUploadError(`Maksimal ${MEDIA_LIMITS.MAX_BATCH_PHOTOS} foto per unggahan; 10 foto pertama dipilih.`);
    }

    const validStaged: StagedBatchPhoto[] = [];
    for (const f of limited) {
      const check = validateMediaFileForUpload(f);
      if (check.valid && check.mediaType === 'PHOTO') {
        validStaged.push({
          id: `ph-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          file: f,
          previewUrl: URL.createObjectURL(f),
          caption: '',
          rawBytes: f.size,
        });
      }
    }
    if (validStaged.length === 0) {
      setUploadError('Tidak ada berkas foto yang valid (maks. 15 MB per foto mentah).');
      return;
    }
    stagedPhotos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    setStagedPhotos(validStaged);
    setSelectedFile(null);
    setSelectedType('PHOTO');
    setQaStep(2);
  };

  const handleSelectSingleDocOrVideo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError('');
    const check = validateMediaFileForUpload(file);
    if (!check.valid || !check.mediaType) {
      setUploadError(check.error || 'Berkas tidak valid.');
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setStagedPhotos([]);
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
        videoBitsPerSecond: 380000,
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
        setStagedPhotos([]);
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
    if (qaStep < 2) return;
    if (quota.isOverLimit) {
      setUploadError('Kuota penyimpanan paket standar proyek penuh (100 MB). Hapus media lama terlebih dahulu.');
      return;
    }

    setUploading(true);
    setUploadError('');
    const effectiveShare = reelChannel === 'RESMI' ? true : shareWithClient;

    try {
      // Jalur 1: Multi-Photo Batch (WebP + Watermark Proyek & Proyek Cair)
      if (selectedType === 'PHOTO' && stagedPhotos.length > 0) {
        setUploadProgressText(`Mengompresi & memberi watermark ${stagedPhotos.length} foto (WebP)...`);
        const compressedList = await compressPhotosBatch(
          stagedPhotos.map((p) => p.file),
          {
            projectName,
            contractorName,
            mediaDate,
            areaZona: areaZona.trim() || undefined,
            wbsCode: wbsCode || undefined,
            channel: reelChannel,
          },
          (done, total) =>
            setUploadProgressText(`Mengompresi & memberi watermark foto ${done}/${total}...`)
        );

        const totalRaw = compressedList.reduce((s, c) => s + c.rawBytes, 0);
        const totalComp = compressedList.reduce((s, c) => s + c.compressedBytes, 0);
        const savedPct = totalRaw > 0 ? Math.max(0, Math.round((1 - totalComp / totalRaw) * 100)) : 0;

        for (let i = 0; i < compressedList.length; i++) {
          setUploadProgressText(`Mengunggah foto ${i + 1}/${compressedList.length} ke cloud...`);
          const item = compressedList[i];
          const staged = stagedPhotos[i];
          const uploaded = await uploadProjectMediaFile(item.blob, projectId, 'PHOTO', {
            mimeType: item.mimeType,
            ext: item.ext,
            skipCompression: true,
          });
          const res = await onAddAsset({
            media_date: mediaDate,
            media_type: 'PHOTO',
            reel_channel: reelChannel,
            share_with_client: effectiveShare,
            storage_path: uploaded.storagePath,
            media_url: uploaded.mediaUrl,
            file_name: staged.file.name,
            mime_type: uploaded.mimeType,
            file_size_bytes: uploaded.fileSizeBytes,
            caption: staged.caption.trim() || caption.trim() || staged.file.name,
            area_zona: areaZona.trim() || undefined,
            wbs_code: wbsCode || undefined,
          });
          if (!res.success) throw new Error(res.message);
        }

        onNotify(
          'ok',
          `${compressedList.length} foto berhasil diunggah (${formatBytesCompact(totalRaw)} → ${formatBytesCompact(totalComp)}, hemat ${savedPct}% kuota) dengan watermark Proyek Cair.`
        );
        resetUploadModal();
        return;
      }

      // Jalur 2: Video Mikro atau PDF tunggal
      if (!selectedFile || !selectedType) return;
      setUploadProgressText('Mengunggah berkas ke penyimpanan cloud...');
      const uploaded = await uploadProjectMediaFile(selectedFile, projectId, selectedType);
      const res = await onAddAsset({
        media_date: mediaDate,
        media_type: selectedType,
        reel_channel: reelChannel,
        share_with_client: effectiveShare,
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
      setUploadProgressText('');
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

  const handlePromote = async (assetId: string) => {
    setPromotingId(assetId);
    const res = await onPromoteToOfficial(assetId);
    setPromotingId(null);
    onNotify(res.success ? 'ok' : 'err', res.message);
  };

  const resmiCount = visibleAssets.filter((a) => (a.reel_channel || 'RESMI') === 'RESMI').length;
  const koordCount = visibleAssets.filter((a) => a.reel_channel === 'KOORDINASI').length;

  return (
    <div className="space-y-4">
      {/* Header & Indikator Kuota */}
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
              Multi-foto WebP + Watermark otomatis · Video mikro 360p maks 15 dtk
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {reels.length > 0 && (
            <button
              type="button"
              onClick={() => onOpenReelByKey(reels[0].key)}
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
              <span>Unggah Banyak Foto / PDF / Video</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter Kanal Reel (Resmi vs Koordinasi) & Filter Tipe */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'ALL', label: `Semua Kanal (${visibleAssets.length})` },
              { id: 'RESMI', label: `Reel Progres Resmi (${resmiCount})` },
              ...(isClientViewer && koordCount === 0
                ? []
                : [{ id: 'KOORDINASI' as const, label: `Koordinasi Harian (${koordCount})` }]),
            ] as const
          ).map((ch) => (
            <button
              key={ch.id}
              type="button"
              onClick={() => setChannelFilter(ch.id)}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold transition-colors ${
                channelFilter === ch.id
                  ? ch.id === 'RESMI'
                    ? 'bg-emerald-600 text-white'
                    : ch.id === 'KOORDINASI'
                    ? 'bg-sky-600 text-white'
                    : 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              {ch.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'ALL', label: 'Semua' },
              { id: 'PHOTO', label: 'Foto' },
              { id: 'VIDEO', label: 'Video' },
              { id: 'PDF', label: 'PDF' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setTypeFilter(tab.id)}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                typeFilter === tab.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Grid Media */}
      {filteredAssets.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center dark:border-slate-700 dark:bg-slate-900">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
            <Camera className="h-6 w-6" />
          </div>
          <h4 className="mt-3 text-sm font-bold text-slate-900 dark:text-white">
            Belum Ada Media pada Filter Ini
          </h4>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
            Unggah hingga 10 foto sekaligus (otomatis dikompresi WebP + watermark Proyek Cair), dokumen PDF pendukung, atau rekam video mikro 15 detik.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filteredAssets.map((a) => {
            const url = signedUrls[a.id] || a.media_url;
            const channel: ProjectReelChannel = a.reel_channel || 'RESMI';
            const reelKey = `${a.media_date}::${channel}`;
            const clientSpecialCount = (a.client_notes || []).filter(
              (c) => c.is_client_special || /viewer|pengamat|klien/i.test(c.role)
            ).length;

            return (
              <div
                key={a.id}
                className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900"
              >
                <div
                  onClick={() => onOpenReelByKey(reelKey)}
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

                  <div className="absolute left-2.5 top-2.5 flex items-center gap-1">
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[9px] font-extrabold text-white ${
                        channel === 'RESMI' ? 'bg-emerald-600/90' : 'bg-sky-600/90'
                      }`}
                    >
                      {channel === 'RESMI' ? 'RESMI' : 'KOORDINASI'}
                    </span>
                    <span className="rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {a.media_date}
                    </span>
                  </div>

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
                    <div className="flex flex-wrap items-center gap-1.5">
                      {a.wbs_code && (
                        <span className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                          {a.wbs_code}
                        </span>
                      )}
                      {a.client_viewed_at && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-purple-50 px-1.5 py-0.5 text-[10px] font-bold text-purple-700 dark:bg-purple-950/50 dark:text-purple-300">
                          <Eye className="h-2.5 w-2.5" /> Dilihat Klien
                        </span>
                      )}
                      {clientSpecialCount > 0 && (
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                          {clientSpecialCount} Feedback Klien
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
                    <div className="flex items-center gap-1">
                      {canUpload && channel === 'KOORDINASI' && (
                        <button
                          type="button"
                          disabled={promotingId === a.id}
                          onClick={() => handlePromote(a.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2 py-1 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-300"
                          title="Promosikan ke Reel Progres Resmi (tanpa unggah ulang)"
                        >
                          <ArrowUpCircle className="h-3 w-3" />
                          <span>{promotingId === a.id ? '...' : 'Ke Resmi'}</span>
                        </button>
                      )}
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

      {/* MODAL QA CARDS MULTI-UPLOAD FOTO / VIDEO MIKRO / PDF */}
      {uploadModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 sm:p-4">
          <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Tambah ke Album Media & Reel Harian
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Kartu {qaStep} dari 2 —{' '}
                  {qaStep === 1 ? 'Pilih Banyak Foto / Rekam Video / PDF' : 'Pilih Kanal Reel & Simpan'}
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
                      Media apa yang ingin Anda unggah hari ini?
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
                        <label className="flex cursor-pointer items-center gap-3 rounded-2xl border border-blue-200 bg-blue-50/40 p-3.5 hover:bg-blue-50 dark:border-blue-900/60 dark:bg-blue-950/20 dark:hover:bg-blue-950/40">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-300">
                            <ImageIcon className="h-5 w-5" />
                          </div>
                          <div className="flex-1">
                            <div className="text-xs font-bold text-slate-900 dark:text-white">
                              Unggah Banyak Foto Sekaligus (Maks 10 Foto · WebP + Watermark)
                            </div>
                            <p className="text-[11px] text-slate-500">
                              Kompresi WebP otomatis (~60–110 KB/foto) + watermark nama proyek, tanggal & lencana Proyek Cair.
                            </p>
                          </div>
                          <Upload className="h-4 w-4 text-blue-500" />
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            onChange={handleSelectMultiPhotos}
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
                              Direkam ringan (~700 KB) siap tayang di Reel Koordinasi maupun Reel Resmi.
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
                            onChange={handleSelectSingleDocOrVideo}
                            className="hidden"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                )}

                {qaStep === 2 && (
                  <div className="space-y-3.5">
                    {/* Pilihan Kanal Reel */}
                    <div>
                      <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        Masuk ke Kanal Reel Mana?
                      </label>
                      <div className="mt-1.5 grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setReelChannel('RESMI');
                            setShareWithClient(true);
                          }}
                          className={`rounded-xl border p-2.5 text-left text-xs transition-all ${
                            reelChannel === 'RESMI'
                              ? 'border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-500 dark:bg-emerald-950/40'
                              : 'border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          <div className="font-bold text-slate-900 dark:text-white">
                            Reel Progres Resmi
                          </div>
                          <div className="mt-0.5 text-[10px] text-slate-500">
                            Terikat Laporan Harian & tampil ke Klien.
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReelChannel('KOORDINASI');
                            setShareWithClient(false);
                          }}
                          className={`rounded-xl border p-2.5 text-left text-xs transition-all ${
                            reelChannel === 'KOORDINASI'
                              ? 'border-sky-500 bg-sky-50/70 ring-1 ring-sky-500 dark:bg-sky-950/40'
                              : 'border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          <div className="font-bold text-slate-900 dark:text-white">
                            Reel Koordinasi Harian
                          </div>
                          <div className="mt-0.5 text-[10px] text-slate-500">
                            Obrolan cepat tim; bisa dipromosikan ke Resmi.
                          </div>
                        </button>
                      </div>
                      {reelChannel === 'KOORDINASI' && (
                        <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={shareWithClient}
                            onChange={(e) => setShareWithClient(e.target.checked)}
                            className="rounded text-sky-600"
                          />
                          <span>Tampilkan juga koordinasi ini ke Klien (untuk klarifikasi cepat)</span>
                        </label>
                      )}
                    </div>

                    {/* Pratinjau Multi-Foto Batch */}
                    {stagedPhotos.length > 0 && (
                      <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-800/40">
                        <div className="flex items-center justify-between text-[11px] font-bold text-slate-700 dark:text-slate-200">
                          <span className="inline-flex items-center gap-1">
                            <Sparkles className="h-3.5 w-3.5 text-blue-500" />
                            {stagedPhotos.length} Foto Dipilih (Auto WebP + Watermark Proyek Cair)
                          </span>
                          <span className="text-slate-500">
                            Mentah: {formatBytesCompact(stagedPhotos.reduce((s, p) => s + p.rawBytes, 0))}
                          </span>
                        </div>
                        <div className="grid max-h-40 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
                          {stagedPhotos.map((ph, idx) => (
                            <div
                              key={ph.id}
                              className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900"
                            >
                              <div className="relative h-20">
                                <img
                                  src={ph.previewUrl}
                                  alt={ph.file.name}
                                  className="h-full w-full object-cover"
                                />
                                {stagedPhotos.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setStagedPhotos((prev) => prev.filter((_, i) => i !== idx))
                                    }
                                    className="absolute right-1 top-1 rounded bg-rose-600/90 p-0.5 text-white"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                              <input
                                type="text"
                                value={ph.caption}
                                onChange={(e) =>
                                  setStagedPhotos((prev) =>
                                    prev.map((x, i) =>
                                      i === idx ? { ...x, caption: e.target.value } : x
                                    )
                                  )
                                }
                                placeholder={`Caption foto ${idx + 1}...`}
                                className="w-full border-t border-slate-100 bg-transparent px-1.5 py-1 text-[10px] dark:border-slate-800 dark:text-white"
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Pratinjau Single Video / PDF */}
                    {previewUrl && selectedType === 'VIDEO' && (
                      <video src={previewUrl} controls playsInline className="max-h-40 w-full rounded-xl bg-black" />
                    )}
                    {selectedFile && selectedType === 'PDF' && (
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
                          Area / Zona (Tercetak di Watermark)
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
                        {stagedPhotos.length > 1
                          ? 'Keterangan Bersama (dipakai jika caption per foto dikosongkan)'
                          : 'Keterangan / Caption Reel'}
                      </label>
                      <textarea
                        rows={2}
                        value={caption}
                        onChange={(e) => setCaption(e.target.value)}
                        placeholder="Jelaskan singkat progres atau isi dokumen..."
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                    </div>

                    {uploadProgressText && (
                      <div className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300">
                        {uploadProgressText}
                      </div>
                    )}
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
                    <span>
                      {uploading
                        ? 'Memproses...'
                        : stagedPhotos.length > 1
                        ? `Unggah ${stagedPhotos.length} Foto`
                        : 'Simpan ke Album & Reel'}
                    </span>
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
