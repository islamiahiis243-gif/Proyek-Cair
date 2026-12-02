import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpCircle,
  Camera,
  Check,
  ClipboardCheck,
  Download,
  ExternalLink,
  Eye,
  FilePlus2,
  FileText,
  Film,
  HardDrive,
  Image as ImageIcon,
  MessageSquare,
  Pin,
  Play,
  Send,
  Share2,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import type {
  ClientFeedbackTag,
  DailyPhotoAttachment,
  DailyProgressReport,
  ProjectMediaAsset,
  ProjectMediaReactionKey,
  ProjectMediaType,
  ProjectReelChannel,
  ProjectWeatherLog,
} from '../types';
import {
  CLIENT_FEEDBACK_TAG_META,
  MEDIA_LIMITS,
  REACTION_META,
  buildWhatsAppShareText,
  compressPhotosBatch,
  computeProjectMediaQuota,
  formatBytesCompact,
  generateReelStoryCardPng,
  groupMediaIntoDailyReels,
  groupMediaIntoFeedPosts,
  uploadProjectMediaFile,
  validateMediaFileForUpload,
  type ProjectFeedPost,
} from '../lib/projectMediaEngine';
import { getLocalDateIso } from '../lib/dailyProgressEngine';
import { getReceiptSignedUrl } from '../lib/receiptStorage';

interface ProjectMediaAlbumPanelProps {
  projectId: string;
  projectName: string;
  contractorName: string;
  isClientViewer: boolean;
  currentUserId: string;
  assets: ProjectMediaAsset[];
  dailyReports: DailyProgressReport[];
  weatherLogs: ProjectWeatherLog[];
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
    daily_report_id?: string | null;
    post_group_id?: string | null;
  }) => Promise<{ success: boolean; message: string }>;
  onPromoteToOfficial: (assetId: string) => Promise<{ success: boolean; message: string }>;
  onDeleteAsset: (assetId: string) => Promise<{ success: boolean; message: string }>;
  onReactMedia: (
    mediaId: string,
    params: {
      addLike?: boolean;
      reactionKey?: ProjectMediaReactionKey;
      comment?: string;
      feedbackTag?: ClientFeedbackTag;
    }
  ) => Promise<{ success: boolean; message: string }>;
  onOpenReelByKey: (key: string) => void;
  onOpenDailyReportById: (reportId: string) => void;
  onCreateReportFromPost: (date: string, photos: DailyPhotoAttachment[]) => void;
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
  currentUserId,
  assets,
  dailyReports,
  weatherLogs,
  canUpload,
  onAddAsset,
  onPromoteToOfficial,
  onDeleteAsset,
  onReactMedia,
  onOpenReelByKey,
  onOpenDailyReportById,
  onCreateReportFromPost,
  onNotify,
}) => {
  const [channelFilter, setChannelFilter] = useState<'ALL' | ProjectReelChannel>('ALL');
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [qaStep, setQaStep] = useState<1 | 2>(1);

  const [stagedPhotos, setStagedPhotos] = useState<StagedBatchPhoto[]>([]);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedType, setSelectedType] = useState<ProjectMediaType | null>(null);
  const [selectedDuration, setSelectedDuration] = useState<number | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');

  const [reelChannel, setReelChannel] = useState<ProjectReelChannel>('RESMI');
  const [shareWithClient, setShareWithClient] = useState<boolean>(true);
  const [mediaDate, setMediaDate] = useState(() => getLocalDateIso());
  const [caption, setCaption] = useState('');
  const [areaZona, setAreaZona] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState('');

  // Interaksi inline ala Facebook per postingan
  const [expandedComments, setExpandedComments] = useState<Record<string, boolean>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [feedbackTagDrafts, setFeedbackTagDrafts] = useState<Record<string, ClientFeedbackTag>>({});
  const [openSharePostId, setOpenSharePostId] = useState<string | null>(null);
  const [reactingPostId, setReactingPostId] = useState<string | null>(null);
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [deleteTargetPost, setDeleteTargetPost] = useState<ProjectFeedPost | null>(null);
  const [deleting, setDeleting] = useState(false);

  // State perekam Video Mikro 360p (maks 15 detik)
  const [isRecording, setIsRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const recordSecRef = useRef(0);
  const videoPreviewRef = useRef<HTMLVideoElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);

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
      for (const a of assets.slice(0, 80)) {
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

  const quota = useMemo(() => computeProjectMediaQuota(assets), [assets]);

  const allVisiblePosts = useMemo(
    () =>
      groupMediaIntoFeedPosts(assets, dailyReports, weatherLogs, {
        channelFilter: 'ALL',
        isClientViewer,
      }),
    [assets, dailyReports, weatherLogs, isClientViewer]
  );

  const feedPosts = useMemo(
    () =>
      channelFilter === 'ALL'
        ? allVisiblePosts
        : allVisiblePosts.filter((p) => p.channel === channelFilter),
    [allVisiblePosts, channelFilter]
  );

  const dailyReels = useMemo(
    () => groupMediaIntoDailyReels(assets, dailyReports, weatherLogs, { isClientViewer }),
    [assets, dailyReports, weatherLogs, isClientViewer]
  );

  // Deteksi otomatis Laporan Harian pada tanggal terpilih di modal unggah
  const matchingReportForUploadDate = useMemo(
    () =>
      dailyReports.find(
        (r) => !r.is_batal && r.status_dokumen !== 'BATAL' && r.report_date === mediaDate
      ) || null,
    [dailyReports, mediaDate]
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
    setUploadError('');
    setUploadProgressText('');
    setUploadModalOpen(false);
  };

  const handleSelectMultiPhotos = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    if (fileList.length === 0) return;
    setUploadError('');
    const limited = fileList.slice(0, MEDIA_LIMITS.MAX_BATCH_PHOTOS);
    if (fileList.length > MEDIA_LIMITS.MAX_BATCH_PHOTOS) {
      setUploadError(`Maksimal ${MEDIA_LIMITS.MAX_BATCH_PHOTOS} foto per postingan; 10 foto pertama dipilih.`);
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
    setUploadModalOpen(true);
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
    setUploadModalOpen(true);
  };

  const handleStartMicroVideo = async () => {
    setUploadError('');
    setUploadModalOpen(true);
    setQaStep(1);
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
      setUploadError('Kuota penyimpanan paket standar proyek penuh (100 MB). Hapus postingan lama terlebih dahulu.');
      return;
    }

    setUploading(true);
    setUploadError('');
    const effectiveShare = reelChannel === 'RESMI' ? true : shareWithClient;
    const autoDailyReportId = reelChannel === 'RESMI' ? matchingReportForUploadDate?.id || null : null;
    const postGroupId = `post-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    try {
      if (selectedType === 'PHOTO' && stagedPhotos.length > 0) {
        setUploadProgressText(`Mengompresi & memasang logo watermark ${stagedPhotos.length} foto...`);
        const compressedList = await compressPhotosBatch(
          stagedPhotos.map((p) => p.file),
          {
            projectName,
            contractorName,
            mediaDate,
            areaZona: areaZona.trim() || undefined,
            channel: reelChannel,
          },
          (done, total) =>
            setUploadProgressText(`Mengompresi & memasang logo watermark foto ${done}/${total}...`)
        );

        const totalRaw = compressedList.reduce((s, c) => s + c.rawBytes, 0);
        const totalComp = compressedList.reduce((s, c) => s + c.compressedBytes, 0);
        const savedPct = totalRaw > 0 ? Math.max(0, Math.round((1 - totalComp / totalRaw) * 100)) : 0;

        for (let i = 0; i < compressedList.length; i++) {
          setUploadProgressText(`Menerbitkan foto ${i + 1}/${compressedList.length} ke Feed...`);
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
            daily_report_id: autoDailyReportId,
            post_group_id: postGroupId,
          });
          if (!res.success) throw new Error(res.message);
        }

        onNotify(
          'ok',
          `Postingan ${compressedList.length} foto diterbitkan (${formatBytesCompact(totalRaw)} → ${formatBytesCompact(totalComp)}, hemat ${savedPct}%) dengan logo Proyek Cair.`
        );
        resetUploadModal();
        return;
      }

      if (!selectedFile || !selectedType) return;
      setUploadProgressText('Menerbitkan berkas ke Feed Proyek...');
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
        daily_report_id: autoDailyReportId,
        post_group_id: postGroupId,
      });
      if (!res.success) setUploadError(res.message);
      else {
        onNotify('ok', res.message);
        resetUploadModal();
      }
    } catch (err: any) {
      setUploadError(err?.message || 'Gagal menerbitkan postingan.');
    } finally {
      setUploading(false);
      setUploadProgressText('');
    }
  };

  const handleConfirmDeletePost = async () => {
    if (!deleteTargetPost) return;
    setDeleting(true);
    for (const item of deleteTargetPost.items) {
      await onDeleteAsset(item.id);
    }
    setDeleting(false);
    setDeleteTargetPost(null);
    onNotify('ok', 'Postingan berhasil dihapus dari Feed.');
  };

  const handleInlineReaction = async (post: ProjectFeedPost, key: ProjectMediaReactionKey) => {
    if (reactingPostId) return;
    setReactingPostId(post.postId);
    await onReactMedia(post.primaryItem.id, { reactionKey: key });
    setReactingPostId(null);
  };

  const handleInlineComment = async (e: React.FormEvent, post: ProjectFeedPost) => {
    e.preventDefault();
    const text = (commentDrafts[post.postId] || '').trim();
    if (!text || reactingPostId) return;
    setReactingPostId(post.postId);
    const res = await onReactMedia(post.primaryItem.id, {
      comment: text,
      feedbackTag: isClientViewer ? feedbackTagDrafts[post.postId] || 'OK' : undefined,
    });
    setReactingPostId(null);
    if (res.success) {
      setCommentDrafts((prev) => ({ ...prev, [post.postId]: '' }));
      setExpandedComments((prev) => ({ ...prev, [post.postId]: true }));
      onNotify('ok', res.message);
    }
  };

  const handleSharePostWA = (post: ProjectFeedPost) => {
    const pseudoReel = {
      key: `${post.date}::${post.channel}`,
      date: post.date,
      channel: post.channel,
      items: post.items,
      coverItem: post.primaryItem,
      photoCount: post.photos.length,
      videoCount: post.videos.length,
      pdfCount: post.pdfs.length,
      totalLikes: post.primaryItem.likes_count || 0,
      totalComments: post.totalComments,
      clientSpecialCount: post.clientSpecialCount,
      viewedByClient: post.viewedByClient,
      reportNo: post.reportNo,
      reportStatus: post.reportStatus,
      plannedCumPct: post.plannedCumPct,
      actualCumPct: post.actualCumPct,
      rainDelayMinutes: post.rainDelayMinutes,
    };
    const text = buildWhatsAppShareText(pseudoReel, post.primaryItem, projectName, window.location.origin);
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
    setOpenSharePostId(null);
  };

  const handleDownloadPostStory = async (post: ProjectFeedPost) => {
    const firstPhoto = post.photos[0];
    if (!firstPhoto) return;
    const blob = await generateReelStoryCardPng({
      imageUrl: signedUrls[firstPhoto.id] || firstPhoto.media_url,
      projectName,
      date: post.date,
      caption: post.caption,
      channel: post.channel,
      plannedCumPct: post.plannedCumPct,
      actualCumPct: post.actualCumPct,
    });
    if (blob) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ProyekCair_Story_${post.date}.png`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify('ok', 'Kartu Story (9:16) dengan logo Proyek Cair berhasil diunduh.');
    }
    setOpenSharePostId(null);
  };

  const handleCopyPostText = async (post: ProjectFeedPost) => {
    const pseudoReel = {
      key: `${post.date}::${post.channel}`,
      date: post.date,
      channel: post.channel,
      items: post.items,
      coverItem: post.primaryItem,
      photoCount: post.photos.length,
      videoCount: post.videos.length,
      pdfCount: post.pdfs.length,
      totalLikes: post.primaryItem.likes_count || 0,
      totalComments: post.totalComments,
      clientSpecialCount: post.clientSpecialCount,
      viewedByClient: post.viewedByClient,
      reportNo: post.reportNo,
      reportStatus: post.reportStatus,
      plannedCumPct: post.plannedCumPct,
      actualCumPct: post.actualCumPct,
      rainDelayMinutes: post.rainDelayMinutes,
    };
    const text = buildWhatsAppShareText(pseudoReel, post.primaryItem, projectName, window.location.origin);
    try {
      await navigator.clipboard.writeText(text);
      onNotify('ok', 'Ringkasan postingan disalin ke clipboard.');
    } catch {}
    setOpenSharePostId(null);
  };

  const resmiCount = allVisiblePosts.filter((p) => p.channel === 'RESMI').length;
  const koordCount = allVisiblePosts.filter((p) => p.channel === 'KOORDINASI').length;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {/* Kotak Composer ala Facebook (Khusus Kontraktor) */}
      {canUpload && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setUploadModalOpen(true)}
            className="flex w-full items-center gap-3 rounded-xl bg-slate-100 px-4 py-2.5 text-left text-xs text-slate-500 transition-colors hover:bg-slate-200/80 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-slate-700/80"
          >
            <Camera className="h-4 w-4 text-blue-500" />
            <span>Bagikan foto progres resmi, koordinasi lapangan, atau lampiran PDF hari ini...</span>
          </button>

          <div className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-100 pt-2.5 dark:border-slate-800">
            <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-xl py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800">
              <ImageIcon className="h-4 w-4 text-emerald-500" />
              <span>Banyak Foto</span>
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
              className="flex items-center justify-center gap-1.5 rounded-xl py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Video className="h-4 w-4 text-indigo-500" />
              <span>Video 15 dtk</span>
            </button>
            <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-xl py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800">
              <FileText className="h-4 w-4 text-rose-500" />
              <span>Lampiran PDF</span>
              <input
                type="file"
                accept="application/pdf,video/mp4,video/webm"
                onChange={handleSelectSingleDocOrVideo}
                className="hidden"
              />
            </label>
          </div>
        </div>
      )}

      {/* Bar Filter Kanal & Indikator Kuota */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'ALL', label: `Semua (${allVisiblePosts.length})` },
              { id: 'RESMI', label: `Reel Resmi (${resmiCount})` },
              ...(isClientViewer && koordCount === 0
                ? []
                : [{ id: 'KOORDINASI' as const, label: `Koordinasi (${koordCount})` }]),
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
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {ch.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1 font-semibold">
            <HardDrive className="h-3.5 w-3.5" />
            {quota.usedLabel} / {quota.quotaLabel}
          </span>
          {dailyReels.length > 0 && (
            <button
              type="button"
              onClick={() => onOpenReelByKey(dailyReels[0].key)}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-2 py-1 text-[11px] font-bold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:text-indigo-300"
            >
              <Play className="h-3 w-3 fill-current" />
              <span>Layar Penuh</span>
            </button>
          )}
        </div>
      </div>

      {/* Daftar Feed Post ala Facebook */}
      {feedPosts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center dark:border-slate-700 dark:bg-slate-900">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
            <Film className="h-6 w-6" />
          </div>
          <h4 className="mt-3 text-sm font-bold text-slate-900 dark:text-white">
            Belum Ada Postingan di Feed Proyek
          </h4>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
            Unggah hingga 10 foto sekaligus—otomatis dikompresi WebP, diberi logo watermark Proyek Cair, dan dapat langsung dihubungkan ke Laporan Progres Harian.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {feedPosts.map((post) => {
            const reelKey = `${post.date}::${post.channel}`;
            const allComments = post.items
              .flatMap((it) => it.client_notes || [])
              .sort((a, b) => {
                const aSpec = a.is_client_special || /viewer|pengamat|klien/i.test(a.role) ? 0 : 1;
                const bSpec = b.is_client_special || /viewer|pengamat|klien/i.test(b.role) ? 0 : 1;
                if (aSpec !== bSpec) return aSpec - bSpec;
                return String(b.created_at || '').localeCompare(String(a.created_at || ''));
              });
            const isCommentsOpen = Boolean(expandedComments[post.postId]) || post.clientSpecialCount > 0;
            const visualItems = [...post.photos, ...post.videos];

            return (
              <article
                key={post.postId}
                className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900"
              >
                {/* Header Post ala Facebook */}
                <div className="flex items-start justify-between gap-2 px-4 pt-4">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-indigo-600 text-xs font-extrabold text-white">
                      {post.authorName.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          {post.authorName}
                        </span>
                        <span
                          className={`rounded-md px-1.5 py-0.2 text-[9px] font-extrabold text-white ${
                            post.channel === 'RESMI' ? 'bg-emerald-600' : 'bg-sky-600'
                          }`}
                        >
                          {post.channel === 'RESMI' ? 'REEL PROGRES RESMI' : 'KOORDINASI HARIAN'}
                        </span>
                        {post.viewedByClient && (
                          <span className="inline-flex items-center gap-0.5 rounded-md bg-purple-50 px-1.5 py-0.2 text-[10px] font-bold text-purple-700 dark:bg-purple-950/50 dark:text-purple-300">
                            <Eye className="h-2.5 w-2.5" /> Dilihat Klien
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {post.date}
                        {post.areaZona ? ` · ${post.areaZona}` : ''} · {post.items.length} media
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {canUpload && post.channel === 'KOORDINASI' && (
                      <button
                        type="button"
                        disabled={promotingId === post.primaryItem.id}
                        onClick={async () => {
                          setPromotingId(post.primaryItem.id);
                          const res = await onPromoteToOfficial(post.primaryItem.id);
                          setPromotingId(null);
                          onNotify(res.success ? 'ok' : 'err', res.message);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2 py-1 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-300"
                        title="Promosikan postingan ini ke Reel Progres Resmi"
                      >
                        <ArrowUpCircle className="h-3.5 w-3.5" />
                        <span>{promotingId === post.primaryItem.id ? '...' : 'Ke Resmi'}</span>
                      </button>
                    )}
                    {canUpload && (
                      <button
                        type="button"
                        onClick={() => setDeleteTargetPost(post)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                        title="Hapus postingan"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Caption Post */}
                <div className="px-4 py-2.5 text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                  {post.caption}
                </div>

                {/* Banner Koneksi 2-Arah ke Laporan Progres Harian (Bukti Visual Resmi) */}
                {post.channel === 'RESMI' && (
                  <div className="mx-4 mb-2.5">
                    {post.linkedReportId && post.reportNo ? (
                      <button
                        type="button"
                        onClick={() => onOpenDailyReportById(post.linkedReportId!)}
                        className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-left text-[11px] transition-colors hover:bg-emerald-50 dark:border-emerald-900/60 dark:bg-emerald-950/25"
                      >
                        <span className="inline-flex items-center gap-1.5 font-bold text-emerald-800 dark:text-emerald-300">
                          <ClipboardCheck className="h-3.5 w-3.5" />
                          <span>
                            Bukti Visual Laporan {post.reportNo}
                            {post.reportStatus ? ` · ${post.reportStatus}` : ''}
                          </span>
                        </span>
                        <span className="font-mono text-[10px] font-bold text-blue-700 dark:text-blue-300">
                          {typeof post.actualCumPct === 'number'
                            ? `Kurva S: ${post.actualCumPct.toFixed(1)}%`
                            : 'Lihat Laporan →'}
                        </span>
                      </button>
                    ) : canUpload ? (
                      <button
                        type="button"
                        onClick={() =>
                          onCreateReportFromPost(
                            post.date,
                            post.photos.map((p) => ({
                              id: p.id,
                              url: signedUrls[p.id] || p.media_url,
                              caption: p.caption || p.file_name || 'Bukti Visual Progres',
                              area: p.area_zona,
                              taken_at: p.created_at,
                            }))
                          )
                        }
                        className="flex w-full items-center justify-between gap-2 rounded-xl border border-dashed border-blue-300 bg-blue-50/50 px-3 py-2 text-left text-[11px] font-bold text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:bg-blue-950/25 dark:text-blue-300"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <FilePlus2 className="h-3.5 w-3.5" />
                          <span>Belum ada Laporan Harian tanggal {post.date} — Buat dari Postingan Ini</span>
                        </span>
                        <span>+ Buat</span>
                      </button>
                    ) : null}
                  </div>
                )}

                {/* Kolase Foto & Video ala Facebook */}
                {visualItems.length > 0 && (
                  <div
                    onClick={() => onOpenReelByKey(reelKey)}
                    className={`grid cursor-pointer gap-0.5 bg-slate-950 ${
                      visualItems.length === 1
                        ? 'grid-cols-1'
                        : visualItems.length === 2
                        ? 'grid-cols-2'
                        : visualItems.length === 3
                        ? 'grid-cols-2'
                        : 'grid-cols-2'
                    }`}
                  >
                    {visualItems.slice(0, 4).map((media, idx) => {
                      const url = signedUrls[media.id] || media.media_url;
                      const isSpanTwo = visualItems.length === 3 && idx === 0;
                      const extraCount = idx === 3 && visualItems.length > 4 ? visualItems.length - 4 : 0;
                      return (
                        <div
                          key={media.id}
                          className={`relative overflow-hidden bg-slate-900 ${
                            visualItems.length === 1
                              ? 'max-h-[420px]'
                              : isSpanTwo
                              ? 'row-span-2 h-64 sm:h-72'
                              : visualItems.length === 3
                              ? 'h-32 sm:h-36'
                              : 'h-44 sm:h-52'
                          }`}
                        >
                          {media.media_type === 'PHOTO' ? (
                            <img
                              src={url}
                              alt={media.caption}
                              loading="lazy"
                              className="h-full w-full object-cover transition-transform duration-200 hover:scale-[1.02]"
                            />
                          ) : (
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
                          {extraCount > 0 && (
                            <div className="absolute inset-0 flex items-center justify-center bg-slate-950/65 text-xl font-extrabold text-white">
                              +{extraCount}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Lampiran PDF di Bawah Kolase */}
                {post.pdfs.length > 0 && (
                  <div className="space-y-1.5 px-4 pt-2.5">
                    {post.pdfs.map((pdf) => (
                      <a
                        key={pdf.id}
                        href={signedUrls[pdf.id] || pdf.media_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-800/60 dark:hover:bg-slate-800"
                      >
                        <span className="flex min-w-0 items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
                          <FileText className="h-4 w-4 shrink-0 text-rose-500" />
                          <span className="truncate">{pdf.file_name || pdf.caption || 'Lampiran PDF'}</span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-bold text-blue-600 dark:text-blue-400">
                          <span>{formatBytesCompact(pdf.file_size_bytes)}</span>
                          <ExternalLink className="h-3 w-3" />
                        </span>
                      </a>
                    ))}
                  </div>
                )}

                {/* Bar Aksi ala Facebook (4 Reaksi Toggle · Komentar · Bagikan) */}
                <div className="relative flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-2.5 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-1">
                    {REACTION_META.map((r) => {
                      const users = post.primaryItem.reactions?.[r.key] || [];
                      const active = Boolean(currentUserId && users.includes(currentUserId));
                      const count =
                        r.key === 'mantap' && users.length === 0 && post.primaryItem.likes_count > 0
                          ? post.primaryItem.likes_count
                          : users.length;
                      return (
                        <button
                          key={r.key}
                          type="button"
                          disabled={reactingPostId === post.postId}
                          onClick={() => handleInlineReaction(post, r.key)}
                          title={r.label}
                          className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-xs font-bold transition-colors ${
                            active
                              ? 'border-emerald-400 bg-emerald-50 text-emerald-700 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                          }`}
                        >
                          <span>{r.emoji}</span>
                          {count > 0 && <span>{count}</span>}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedComments((prev) => ({
                          ...prev,
                          [post.postId]: !isCommentsOpen,
                        }))
                      }
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      <span>Komentar ({allComments.length})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setOpenSharePostId((curr) => (curr === post.postId ? null : post.postId))
                      }
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      <span>Bagikan</span>
                    </button>
                  </div>

                  {/* Popover Bagikan */}
                  {openSharePostId === post.postId && (
                    <div className="absolute bottom-12 right-4 z-20 w-56 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                      <button
                        type="button"
                        onClick={() => handleSharePostWA(post)}
                        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        <span>Bagikan ke WhatsApp</span>
                      </button>
                      {post.photos.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleDownloadPostStory(post)}
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-950/40"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>Unduh Kartu Story (9:16)</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCopyPostText(post)}
                        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>Salin Ringkasan</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Kolom Komentar Inline + Special Comment Klien Dipin */}
                {isCommentsOpen && (
                  <div className="space-y-2 border-t border-slate-100 bg-slate-50/70 px-4 py-3 dark:border-slate-800 dark:bg-slate-950/40">
                    {allComments.length > 0 && (
                      <div className="space-y-1.5">
                        {allComments.map((c) => {
                          const isSpecial = c.is_client_special || /viewer|pengamat|klien/i.test(c.role);
                          const tagMeta = c.feedback_tag ? CLIENT_FEEDBACK_TAG_META[c.feedback_tag] : null;
                          return (
                            <div
                              key={c.id}
                              className={`rounded-xl px-3 py-2 text-xs ${
                                isSpecial
                                  ? 'border border-purple-300 bg-purple-50/80 dark:border-purple-700 dark:bg-purple-950/40'
                                  : 'bg-white border border-slate-200/80 dark:border-slate-800 dark:bg-slate-900'
                              }`}
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                {isSpecial && (
                                  <span className="inline-flex items-center gap-0.5 rounded bg-purple-600 px-1.5 py-0.2 text-[9px] font-extrabold text-white">
                                    <Pin className="h-2.5 w-2.5" />
                                    TANGGAPAN KLIEN
                                  </span>
                                )}
                                <span className="font-bold text-slate-900 dark:text-white">
                                  {c.author_name}
                                </span>
                                {tagMeta && (
                                  <span className="rounded bg-slate-900/10 px-1.5 py-0.2 text-[10px] font-bold text-slate-800 dark:bg-white/10 dark:text-slate-200">
                                    {tagMeta.label}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-slate-700 dark:text-slate-200">{c.text}</p>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {isClientViewer && (
                      <div className="flex flex-wrap items-center gap-1">
                        {(['OK', 'PERBAIKAN', 'KLARIFIKASI'] as ClientFeedbackTag[]).map((tag) => {
                          const selected = (feedbackTagDrafts[post.postId] || 'OK') === tag;
                          return (
                            <button
                              key={tag}
                              type="button"
                              onClick={() =>
                                setFeedbackTagDrafts((prev) => ({ ...prev, [post.postId]: tag }))
                              }
                              className={`rounded-lg border px-2 py-0.5 text-[10px] font-bold ${
                                selected
                                  ? 'border-purple-500 bg-purple-600 text-white'
                                  : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {CLIENT_FEEDBACK_TAG_META[tag].label}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <form onSubmit={(e) => handleInlineComment(e, post)} className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={commentDrafts[post.postId] || ''}
                        onChange={(e) =>
                          setCommentDrafts((prev) => ({ ...prev, [post.postId]: e.target.value }))
                        }
                        placeholder={
                          isClientViewer
                            ? 'Tulis Tanggapan Resmi Klien (otomatis dipin di atas)...'
                            : 'Tulis komentar...'
                        }
                        className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                      <button
                        type="submit"
                        disabled={reactingPostId === post.postId || !(commentDrafts[post.postId] || '').trim()}
                        className="rounded-xl bg-blue-600 p-2 text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5" />
                      </button>
                    </form>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* MODAL QA CARDS MULTI-UPLOAD (TANPA BOQ/WBS — OTOMATIS TERTAUT KE LAPORAN HARIAN) */}
      {uploadModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 sm:p-4">
          <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Buat Postingan Feed & Reel Proyek
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Kartu {qaStep} dari 2 —{' '}
                  {qaStep === 1 ? 'Pilih Banyak Foto / Rekam Video / PDF' : 'Pilih Kanal & Terbitkan'}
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
                      Media apa yang ingin Anda bagikan di Feed proyek?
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
                        <label className="flex cursor-pointer items-center gap-3 rounded-2xl border border-blue-200 bg-blue-50/40 p-3.5 hover:bg-blue-50 dark:border-blue-900/60 dark:bg-blue-950/20">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-300">
                            <ImageIcon className="h-5 w-5" />
                          </div>
                          <div className="flex-1">
                            <div className="text-xs font-bold text-slate-900 dark:text-white">
                              Unggah Banyak Foto Sekaligus (Maks 10 Foto · WebP + Logo Watermark)
                            </div>
                            <p className="text-[11px] text-slate-500">
                              Otomatis dikompresi ringan & ditempel logo Proyek Cair + info proyek di pojok bawah.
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
                          className="flex items-center gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/40 p-3.5 text-left hover:bg-indigo-50 dark:border-indigo-900/60 dark:bg-indigo-950/20"
                        >
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-300">
                            <Video className="h-5 w-5" />
                          </div>
                          <div className="flex-1">
                            <div className="text-xs font-bold text-slate-900 dark:text-white">
                              Rekam Video Mikro Langsung (360p · Maks 15 Detik)
                            </div>
                            <p className="text-[11px] text-slate-500">
                              Ukuran sangat hemat (~700 KB) siap tayang di Feed & Reel.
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
                    {/* Pilihan Kanal */}
                    <div>
                      <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        Jenis Postingan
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
                            Otomatis terhubung sebagai bukti visual Laporan Harian.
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
                            Koordinasi Harian
                          </div>
                          <div className="mt-0.5 text-[10px] text-slate-500">
                            Update cepat internal tim; bisa dipromosikan ke Resmi.
                          </div>
                        </button>
                      </div>

                      {reelChannel === 'RESMI' && (
                        <div className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-[11px] text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                          {matchingReportForUploadDate ? (
                            <span>
                              ✓ Otomatis ditautkan ke <strong>Laporan Harian {matchingReportForUploadDate.report_no}</strong> ({matchingReportForUploadDate.status_dokumen}).
                            </span>
                          ) : (
                            <span>
                              Belum ada Laporan Harian tanggal {mediaDate} — setelah diterbitkan, Anda bisa klik 1 tombol untuk membuat Laporan Harian dari postingan ini.
                            </span>
                          )}
                        </div>
                      )}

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

                    {/* Pratinjau Batch Foto */}
                    {stagedPhotos.length > 0 && (
                      <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-800/40">
                        <div className="flex items-center justify-between text-[11px] font-bold text-slate-700 dark:text-slate-200">
                          <span className="inline-flex items-center gap-1">
                            <Sparkles className="h-3.5 w-3.5 text-blue-500" />
                            {stagedPhotos.length} Foto (1 Postingan Kolase · WebP + Logo Proyek Cair)
                          </span>
                          <span className="text-slate-500">
                            {formatBytesCompact(stagedPhotos.reduce((s, p) => s + p.rawBytes, 0))}
                          </span>
                        </div>
                        <div className="grid max-h-36 grid-cols-3 gap-2 overflow-y-auto">
                          {stagedPhotos.map((ph, idx) => (
                            <div
                              key={ph.id}
                              className="relative h-20 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700"
                            >
                              <img src={ph.previewUrl} alt={ph.file.name} className="h-full w-full object-cover" />
                              {stagedPhotos.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => setStagedPhotos((prev) => prev.filter((_, i) => i !== idx))}
                                  className="absolute right-1 top-1 rounded bg-rose-600/90 p-0.5 text-white"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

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
                          Area / Lokasi (Tercetak di Watermark)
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

                    <div>
                      <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Cerita / Keterangan Postingan
                      </label>
                      <textarea
                        rows={2}
                        value={caption}
                        onChange={(e) => setCaption(e.target.value)}
                        placeholder="Ceritakan progres lapangan hari ini..."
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
                        ? 'Menerbitkan...'
                        : stagedPhotos.length > 1
                        ? `Terbitkan ${stagedPhotos.length} Foto`
                        : 'Terbitkan Postingan'}
                    </span>
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Postingan */}
      {deleteTargetPost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">
              Hapus Postingan dari Feed?
            </h4>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Postingan ini ({deleteTargetPost.items.length} media) akan dihapus permanen dari Feed proyek untuk menghemat kuota penyimpanan.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTargetPost(null)}
                className="rounded-xl border border-slate-300 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-300"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDeletePost}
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
