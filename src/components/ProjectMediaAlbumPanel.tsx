import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpCircle,
  Check,
  ClipboardCheck,
  CornerDownRight,
  Download,
  ExternalLink,
  Eye,
  FilePlus2,
  FileText,
  Film,
  HardDrive,
  Image as ImageIcon,
  Link2,
  MessageSquare,
  Pin,
  Play,
  Send,
  Share2,
  Smile,
  Sparkles,
  Square,
  Trash2,
  Unlink,
  Upload,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import type {
  ClientFeedbackTag,
  DailyPhotoAttachment,
  DailyProgressReport,
  ProjectMediaAsset,
  ProjectMediaComment,
  ProjectMediaReactionKey,
  ProjectMediaType,
  ProjectReelChannel,
  ProjectWeatherLog,
} from '../types';
import { getDirectDailyReportBadge } from '../lib/dailyProgressEngine';
import {
  areEntitiesEquivalent,
  deduplicateEntities,
  resolveCanonicalEntity,
} from '../lib/entityDeduplication';
import {
  CLIENT_FEEDBACK_TAG_META,
  FEELING_ACTIVITY_OPTIONS,
  MEDIA_LIMITS,
  REACTION_META,
  buildWhatsAppShareText,
  compressPhotosBatch,
  compressShortVideoInBrowser,
  computeProjectMediaQuota,
  formatBytesCompact,
  formatRelativeTimeId,
  formatTaggedPeopleSummary,
  generateReelStoryCardPng,
  groupMediaIntoDailyReels,
  groupMediaIntoFeedPosts,
  uploadProjectMediaFile,
  validateMediaFileForUpload,
  type ProjectFeedPost,
} from '../lib/projectMediaEngine';
import { getLocalDateIso } from '../lib/dailyProgressEngine';
import { getReceiptSignedUrl } from '../lib/receiptStorage';
import type { LookAheadMaterialAlert } from '../lib/scheduleEngine';
import { FeedLeftRail, FeedRightRail, useFeedEcosystemData } from './FeedEcosystemRails';

interface ProjectMediaAlbumPanelProps {
  projectId: string;
  workspaceId?: string | null;
  projectName: string;
  contractorName: string;
  isClientViewer: boolean;
  currentUserId: string;
  assets: ProjectMediaAsset[];
  dailyReports: DailyProgressReport[];
  weatherLogs: ProjectWeatherLog[];
  plannedCumPct?: number | null;
  actualCumPct?: number | null;
  lookAheadAlerts?: LookAheadMaterialAlert[];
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
    feeling_activity?: string | null;
    tagged_people?: string[];
  }) => Promise<{ success: boolean; message: string }>;
  onPromoteToOfficial: (assetId: string) => Promise<{ success: boolean; message: string }>;
  onDeleteAsset: (assetId: string) => Promise<{ success: boolean; message: string }>;
  onLinkMediaToReport?: (
    mediaIds: string[],
    dailyReportId: string | null
  ) => Promise<{ success: boolean; message: string }>;
  onReactMedia: (
    mediaId: string,
    params: {
      addLike?: boolean;
      reactionKey?: ProjectMediaReactionKey;
      comment?: string;
      feedbackTag?: ClientFeedbackTag;
      replyToId?: string | null;
      replyToAuthor?: string | null;
      deleteCommentId?: string | null;
    }
  ) => Promise<{ success: boolean; message: string }>;
  onOpenReelByKey: (key: string) => void;
  onOpenPostMedia?: (post: ProjectFeedPost, initialSlideIndex?: number) => void;
  onOpenDailyReportById: (reportId: string) => void;
  onCreateReportFromPost: (date: string, photos: DailyPhotoAttachment[]) => void;
  onOpenScheduleTab?: () => void;
  onOpenProcurement?: () => void;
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
  workspaceId,
  projectName,
  contractorName,
  isClientViewer,
  currentUserId,
  assets,
  dailyReports,
  weatherLogs,
  plannedCumPct,
  actualCumPct,
  lookAheadAlerts = [],
  canUpload,
  onAddAsset,
  onPromoteToOfficial,
  onDeleteAsset,
  onLinkMediaToReport,
  onReactMedia,
  onOpenReelByKey,
  onOpenPostMedia,
  onOpenDailyReportById,
  onCreateReportFromPost,
  onOpenScheduleTab,
  onOpenProcurement,
  onNotify,
}) => {
  const ecosystem = useFeedEcosystemData(!isClientViewer);
  const [channelFilter, setChannelFilter] = useState<'ALL' | ProjectReelChannel>('ALL');
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [qaStep, setQaStep] = useState<1 | 2 | 3>(1);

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
  const [feelingActivity, setFeelingActivity] = useState<string>('');
  const [taggedPeople, setTaggedPeople] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [composerTool, setComposerTool] = useState<'NONE' | 'VIDEO' | 'FEELING' | 'TAG'>('NONE');
  const [publishingStatus, setPublishingStatus] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState('');
  const [videoCompressing, setVideoCompressing] = useState(false);
  const [videoCompressPct, setVideoCompressPct] = useState(0);
  const [videoCompressionNote, setVideoCompressionNote] = useState('');
  const [trimTarget, setTrimTarget] = useState<{
    file: File;
    objectUrl: string;
    totalDurationSec: number;
  } | null>(null);
  const [trimStartSec, setTrimStartSec] = useState(0);
  const [trimLengthSec, setTrimLengthSec] = useState<number>(MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC);
  const trimVideoRef = useRef<HTMLVideoElement | null>(null);

  // Interaksi inline ala Facebook per postingan
  const [expandedComments, setExpandedComments] = useState<Record<string, boolean>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [replyTargets, setReplyTargets] = useState<Record<string, { id: string; authorName: string } | null>>({});
  const [feedbackTagDrafts, setFeedbackTagDrafts] = useState<Record<string, ClientFeedbackTag>>({});
  const [openSharePostId, setOpenSharePostId] = useState<string | null>(null);
  const [linkingPostId, setLinkingPostId] = useState<string | null>(null);
  const [savingLinkPostId, setSavingLinkPostId] = useState<string | null>(null);
  const [reactingPostId, setReactingPostId] = useState<string | null>(null);

  const activeDailyReports = useMemo(
    () =>
      (dailyReports || [])
        .filter((r) => !r.is_batal && r.status_dokumen !== 'BATAL' && r.status_dokumen !== 'DIGANTI')
        .sort((a, b) => b.report_date.localeCompare(a.report_date)),
    [dailyReports]
  );

  const handleLinkPostToReport = async (
    postId: string,
    mediaIds: string[],
    targetReportId: string | null
  ) => {
    if (!onLinkMediaToReport || mediaIds.length === 0) return;
    setSavingLinkPostId(postId);
    const res = await onLinkMediaToReport(mediaIds, targetReportId);
    setSavingLinkPostId(null);
    onNotify(res.success ? 'ok' : 'err', res.message);
    if (res.success) {
      setLinkingPostId(null);
    }
  };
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

  // Signed URL cache (otomatis refresh saat tab bangun dari tidur / >1 jam)
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const retriedMediaRef = useRef<Set<string>>(new Set());

  const loadFreshSignedUrls = async (forceRefresh = false) => {
    const target = assets.filter((a) => a.media_type !== 'TEXT' && Boolean(a.storage_path || a.media_url)).slice(0, 80);
    if (target.length === 0) return;
    const pairs = await Promise.all(
      target.map(
        async (a) => [a.id, await getReceiptSignedUrl(a.storage_path || a.media_url, 3600, forceRefresh)] as const
      )
    );
    setSignedUrls((prev) => {
      const next = { ...prev };
      for (const [id, url] of pairs) {
        if (url) next[id] = url;
      }
      return next;
    });
  };

  useEffect(() => {
    retriedMediaRef.current.clear();
    if (assets.length > 0) {
      loadFreshSignedUrls(false);
    }
  }, [assets]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && assets.length > 0) {
        retriedMediaRef.current.clear();
        loadFreshSignedUrls(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [assets]);

  const handleMediaLoadError = async (media: ProjectMediaAsset) => {
    if (retriedMediaRef.current.has(media.id)) return;
    retriedMediaRef.current.add(media.id);
    const fresh = await getReceiptSignedUrl(media.storage_path || media.media_url, 3600, true);
    if (fresh) {
      setSignedUrls((prev) => ({ ...prev, [media.id]: fresh }));
    }
  };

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

  // Saran rekan untuk fitur "Bersama..." dari riwayat pengunggah, komentar & laporan harian
  const suggestedPeople = useMemo(() => {
    const rawPool: Array<string | undefined> = [
      'Tim Lapangan',
      'Tim Sipil',
      'Tim MEP',
      'Tim K3 / HSE',
    ];
    for (const a of assets) {
      if (a.created_by_name) rawPool.push(a.created_by_name);
      for (const t of a.tagged_people || []) if (t) rawPool.push(t);
      for (const c of a.client_notes || []) if (c.author_name) rawPool.push(c.author_name);
    }
    for (const r of dailyReports) {
      if (r.created_by_name) rawPool.push(r.created_by_name);
      if (r.review_meta?.corrected_by_name) rawPool.push(r.review_meta.corrected_by_name);
      if (r.review_meta?.client_reviewed_by) rawPool.push(r.review_meta.client_reviewed_by);
    }
    return deduplicateEntities(rawPool, 'person')
      .filter((n) => !taggedPeople.some((tp) => areEntitiesEquivalent(tp, n, 'person')))
      .slice(0, 10);
  }, [assets, dailyReports, taggedPeople]);

  // Saran lokasi kerja dari riwayat aset & laporan harian proyek agar tinggal klik toggle
  const suggestedAreas = useMemo(() => {
    return deduplicateEntities(
      [
        ...assets.map((a) => a.area_zona),
        ...dailyReports.map((r) => r.location),
      ],
      'area',
      { limit: 8, excludePlaceholders: false }
    );
  }, [assets, dailyReports]);

  const handleAddTaggedPerson = (rawName: string) => {
    const clean = resolveCanonicalEntity(rawName.trim().slice(0, 40), suggestedPeople, 'person').value;
    if (!clean) return;
    if (!taggedPeople.some((tp) => areEntitiesEquivalent(tp, clean, 'person')) && taggedPeople.length < 10) {
      setTaggedPeople((prev) => [...prev, clean]);
    }
    setTagInput('');
  };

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
    setFeelingActivity('');
    setTaggedPeople([]);
    setTagInput('');
    setComposerTool('NONE');
    setUploadError('');
    setUploadProgressText('');
    setVideoCompressing(false);
    setVideoCompressPct(0);
    setVideoCompressionNote('');
    if (trimTarget?.objectUrl) URL.revokeObjectURL(trimTarget.objectUrl);
    setTrimTarget(null);
    setTrimStartSec(0);
    setTrimLengthSec(MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC);
    setUploadModalOpen(false);
  };

  // Terbitkan Status Teks langsung (Pre-Unggah / tanpa wajib lampirkan berkas)
  const handlePublishTextStatus = async () => {
    const text = caption.trim();
    if (!text && !feelingActivity) {
      onNotify('err', 'Tulis status lapangan atau pilih suasana terlebih dahulu.');
      return;
    }
    setPublishingStatus(true);
    const effectiveShare = reelChannel === 'RESMI' ? true : shareWithClient;
    const autoDailyReportId = reelChannel === 'RESMI' ? matchingReportForUploadDate?.id || null : null;
    const res = await onAddAsset({
      media_date: mediaDate,
      media_type: 'TEXT',
      reel_channel: reelChannel,
      share_with_client: effectiveShare,
      storage_path: null,
      media_url: '',
      file_size_bytes: 0,
      caption: text || feelingActivity,
      area_zona: areaZona.trim() || undefined,
      daily_report_id: autoDailyReportId,
      post_group_id: `post-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      feeling_activity: feelingActivity || null,
      tagged_people: taggedPeople,
    });
    setPublishingStatus(false);
    if (res.success) {
      setCaption('');
      setFeelingActivity('');
      setTaggedPeople([]);
      setTagInput('');
      setComposerTool('NONE');
      onNotify('ok', 'Status lapangan berhasil diterbitkan ke Linimasa Proyek.');
    } else {
      onNotify('err', res.message || 'Gagal menerbitkan status.');
    }
  };

  const handleSelectMultiPhotos = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    e.target.value = '';
    if (fileList.length === 0) return;
    setUploadError('');
    setComposerTool('NONE');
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
      const errMsg = 'Tidak ada berkas foto yang valid (maks. 15 MB per foto mentah).';
      setUploadError(errMsg);
      onNotify('err', errMsg);
      return;
    }
    stagedPhotos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    setStagedPhotos(validStaged);
    setSelectedFile(null);
    setSelectedType('PHOTO');
    setQaStep(2);
    setUploadModalOpen(true);
  };

  const readVideoDurationSec = (blobUrl: string): Promise<number | null> =>
    new Promise((resolve) => {
      const vid = document.createElement('video');
      vid.preload = 'metadata';
      const done = (val: number | null) => {
        vid.onloadedmetadata = null;
        vid.onerror = null;
        resolve(val);
      };
      const timer = window.setTimeout(() => done(null), 3000);
      vid.onloadedmetadata = () => {
        window.clearTimeout(timer);
        const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? Math.round(vid.duration) : null;
        done(dur);
      };
      vid.onerror = () => {
        window.clearTimeout(timer);
        done(null);
      };
      vid.src = blobUrl;
    });

  const handleSelectSingleDocOrVideo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input value agar pemilihan ulang berkas yang sama tetap memicu onChange
    e.target.value = '';
    if (!file) return;
    setUploadError('');
    setVideoCompressionNote('');
    setComposerTool('NONE');

    const initialCheck = validateMediaFileForUpload(file, null, { allowAutoCompress: true });
    if (!initialCheck.valid || !initialCheck.mediaType) {
      const errMsg = initialCheck.error || 'Berkas tidak valid.';
      setUploadError(errMsg);
      onNotify('err', errMsg);
      setUploadModalOpen(true);
      setQaStep(1);
      return;
    }

    if (initialCheck.mediaType === 'VIDEO') {
      const tempUrl = URL.createObjectURL(file);
      const measuredDur = await readVideoDurationSec(tempUrl);
      const durCheck = validateMediaFileForUpload(file, measuredDur, { allowAutoCompress: true });
      if (!durCheck.valid) {
        URL.revokeObjectURL(tempUrl);
        const errMsg = durCheck.error || 'Durasi video melebihi batas maksimal.';
        setUploadError(errMsg);
        onNotify('err', errMsg);
        setUploadModalOpen(true);
        setQaStep(1);
        return;
      }

      if (durCheck.needsTrim && measuredDur && measuredDur > MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC) {
        // Video > 10 detik -> buka fasilitas Trim Video interaktif (tanpa menolak user!)
        if (trimTarget?.objectUrl) URL.revokeObjectURL(trimTarget.objectUrl);
        setTrimTarget({
          file,
          objectUrl: tempUrl,
          totalDurationSec: measuredDur,
        });
        setTrimStartSec(0);
        setTrimLengthSec(MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC);
        setSelectedFile(null);
        setSelectedType('VIDEO');
        setQaStep(1);
        setUploadModalOpen(true);
        return;
      }

      if (durCheck.needsCompression) {
        // Video <= 10 detik tapi > 3 MB -> kompresi otomatis 480p di browser dengan progres bar
        URL.revokeObjectURL(tempUrl);
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setStagedPhotos([]);
        setSelectedFile(null);
        setSelectedType('VIDEO');
        setSelectedDuration(measuredDur);
        setPreviewUrl('');
        setVideoCompressing(true);
        setVideoCompressPct(0);
        setQaStep(2);
        setUploadModalOpen(true);

        try {
          const result = await compressShortVideoInBrowser(file, (pct) => setVideoCompressPct(pct), {
            watermark: {
              projectName,
              contractorName,
              mediaDate,
              areaZona: areaZona.trim() || undefined,
              channel: reelChannel,
            },
          });
          const savedPct = Math.max(
            0,
            Math.round(((result.originalBytes - result.compressedBytes) / Math.max(1, result.originalBytes)) * 100)
          );
          setSelectedFile(result.file);
          setSelectedDuration(result.durationSec ?? measuredDur);
          setPreviewUrl(URL.createObjectURL(result.file));
          setVideoCompressionNote(
            `Terkompresi otomatis 480p: ${formatBytesCompact(result.originalBytes)} → ${formatBytesCompact(result.compressedBytes)} (hemat ${savedPct}%)`
          );
        } catch (err: any) {
          const errMsg = err?.message || 'Gagal mengompresi video secara otomatis.';
          setUploadError(errMsg);
          onNotify('err', errMsg);
          setQaStep(1);
        } finally {
          setVideoCompressing(false);
        }
        return;
      }

      // Video <= 3 MB -> lolos instan tanpa kompresi!
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setStagedPhotos([]);
      setSelectedFile(file);
      setSelectedType('VIDEO');
      setSelectedDuration(measuredDur);
      setPreviewUrl(tempUrl);
      setQaStep(2);
      setUploadModalOpen(true);
      return;
    }

    // PDF
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setStagedPhotos([]);
    setSelectedFile(file);
    setSelectedType(initialCheck.mediaType);
    setSelectedDuration(null);
    setPreviewUrl('');
    setQaStep(2);
    setUploadModalOpen(true);
  };

  const formatSecMmSs = (sec: number) => {
    const safe = Math.max(0, Math.round(sec));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  const handleConfirmTrimVideo = async () => {
    if (!trimTarget) return;
    const targetFile = trimTarget.file;
    const targetObjUrl = trimTarget.objectUrl;
    const startSec = Math.max(0, Math.min(trimTarget.totalDurationSec - 1, trimStartSec));
    const endSec = Math.min(
      trimTarget.totalDurationSec,
      startSec + Math.min(MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC, Math.max(1, trimLengthSec))
    );

    setUploadError('');
    setVideoCompressionNote('');
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setStagedPhotos([]);
    setSelectedFile(null);
    setSelectedType('VIDEO');
    setSelectedDuration(Math.max(1, Math.round(endSec - startSec)));
    setPreviewUrl('');
    setTrimTarget(null);
    URL.revokeObjectURL(targetObjUrl);

    setVideoCompressing(true);
    setVideoCompressPct(0);
    setQaStep(2);

    try {
      const result = await compressShortVideoInBrowser(
        targetFile,
        (pct) => setVideoCompressPct(pct),
        {
          startSec,
          endSec,
          watermark: {
            projectName,
            contractorName,
            mediaDate,
            areaZona: areaZona.trim() || undefined,
            channel: reelChannel,
          },
        }
      );
      const savedPct = Math.max(
        0,
        Math.round(((result.originalBytes - result.compressedBytes) / Math.max(1, result.originalBytes)) * 100)
      );
      setSelectedFile(result.file);
      setSelectedDuration(result.durationSec ?? Math.max(1, Math.round(endSec - startSec)));
      setPreviewUrl(URL.createObjectURL(result.file));
      setVideoCompressionNote(
        `Dipotong ${formatSecMmSs(startSec)}–${formatSecMmSs(endSec)} (${result.durationSec || Math.round(endSec - startSec)} dtk) & dikompresi 480p: ${formatBytesCompact(result.originalBytes)} → ${formatBytesCompact(result.compressedBytes)} (hemat ${savedPct}%)`
      );
    } catch (err: any) {
      const errMsg = err?.message || 'Gagal memotong & mengompresi video.';
      setUploadError(errMsg);
      onNotify('err', errMsg);
      setQaStep(1);
    } finally {
      setVideoCompressing(false);
    }
  };

  const handleStartMicroVideo = async () => {
    setUploadError('');
    setComposerTool('NONE');
    setUploadModalOpen(true);
    setQaStep(1);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      const msg =
        'Peramban ini belum mendukung rekam video langsung. Silakan gunakan "Pilih Video dari Galeri" (maks. 10 dtk, bisa trim).';
      setUploadError(msg);
      onNotify('err', msg);
      return;
    }
    try {
      const videoConstraints: MediaTrackConstraints = {
        facingMode: { ideal: 'environment' },
        width: { ideal: 480 },
        height: { ideal: 360 },
        frameRate: { ideal: 20, max: 24 },
      };
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: true,
        });
      } catch {
        // Fallback otomatis tanpa mikrofon bila perangkat tidak punya mic atau izin audio ditolak
        stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });
      }

      streamRef.current = stream;
      chunksRef.current = [];

      // Negosiasi MIME lintas-browser (Chrome/Android WebM + Safari/iOS MP4 + default browser)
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

      const recorderOptions: MediaRecorderOptions = {
        videoBitsPerSecond: 320000,
        audioBitsPerSecond: 48000,
      };
      if (chosenMime) recorderOptions.mimeType = chosenMime;

      const recorder = new MediaRecorder(stream, recorderOptions);
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const rawType = chosenMime || recorder.mimeType || 'video/webm';
        const baseMime = rawType.split(';')[0].trim().toLowerCase() || 'video/webm';
        const fileExt = baseMime.includes('mp4') ? 'mp4' : 'webm';
        const blob = new Blob(chunksRef.current, { type: baseMime });
        const file = new File([blob], `reel_mikro_${Date.now()}.${fileExt}`, { type: baseMime });
        const dur = Math.max(1, recordSecRef.current);
        stopCameraTracks();
        const check = validateMediaFileForUpload(file, dur);
        if (!check.valid) {
          const errMsg = check.error || 'Ukuran video melebihi batas.';
          setUploadError(errMsg);
          onNotify('err', errMsg);
          return;
        }
        if (previewUrl) URL.revokeObjectURL(previewUrl);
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
      setUploadError(
        'Izin kamera ditolak atau perangkat tidak memiliki kamera. Anda tetap bisa memilih video dari galeri di bawah.'
      );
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
    if (qaStep < 3) return;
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
            feeling_activity: feelingActivity || null,
            tagged_people: taggedPeople,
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
        feeling_activity: feelingActivity || null,
        tagged_people: taggedPeople,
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
    const res = await onReactMedia(post.primaryItem.id, { reactionKey: key });
    setReactingPostId(null);
    if (!res.success) {
      onNotify('err', res.message || 'Gagal memperbarui reaksi.');
    }
  };

  const handleInlineComment = async (e: React.FormEvent, post: ProjectFeedPost) => {
    e.preventDefault();
    const text = (commentDrafts[post.postId] || '').trim();
    if (!text || reactingPostId) return;
    const reply = replyTargets[post.postId] || null;
    setReactingPostId(post.postId);
    const res = await onReactMedia(post.primaryItem.id, {
      comment: text,
      feedbackTag: isClientViewer ? feedbackTagDrafts[post.postId] || 'OK' : undefined,
      replyToId: reply?.id || null,
      replyToAuthor: reply?.authorName || null,
    });
    setReactingPostId(null);
    if (res.success) {
      setCommentDrafts((prev) => ({ ...prev, [post.postId]: '' }));
      setReplyTargets((prev) => ({ ...prev, [post.postId]: null }));
      setExpandedComments((prev) => ({ ...prev, [post.postId]: true }));
      onNotify('ok', res.message);
    } else {
      onNotify('err', res.message || 'Gagal mengirim komentar.');
    }
  };

  const handleDeleteComment = async (postId: string, sourceMediaId: string, commentId: string) => {
    if (reactingPostId) return;
    setReactingPostId(postId);
    const res = await onReactMedia(sourceMediaId, { deleteCommentId: commentId });
    setReactingPostId(null);
    onNotify(res.success ? 'ok' : 'err', res.message);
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
  const activeReportCount = dailyReports.filter((r) => !r.is_batal && r.status_dokumen !== 'BATAL').length;

  return (
    <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[260px_minmax(0,1fr)_280px] 2xl:grid-cols-[280px_minmax(0,1fr)_300px]">
      {/* Kolom Kiri Desktop: Ringkasan Proyek, Radar Material 2 Minggu & Bursa P2P Kontraktor */}
      <aside className="hidden xl:sticky xl:top-4 xl:block">
        <FeedLeftRail
          projectName={projectName}
          contractorName={contractorName}
          workspaceId={workspaceId}
          currentUserId={currentUserId}
          isClientViewer={isClientViewer}
          plannedCumPct={plannedCumPct}
          actualCumPct={actualCumPct}
          reportCount={activeReportCount}
          officialPostCount={resmiCount}
          quota={quota}
          lookAheadAlerts={lookAheadAlerts}
          p2pListings={ecosystem.p2pListings}
          onRefreshEcosystem={ecosystem.refresh}
          onOpenScheduleTab={onOpenScheduleTab}
          onOpenProcurement={onOpenProcurement}
          onNotify={onNotify}
        />
      </aside>

      {/* Kolom Tengah: Feed & Reel Proyek ala Facebook */}
      <div className="mx-auto w-full max-w-2xl space-y-4">
      {/* Kotak Composer ala Facebook (Tulis Status Pre-Unggah · Merasa... · Bersama... · Media) */}
      {canUpload && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="space-y-2.5">
            <textarea
              rows={caption.trim() ? 3 : 2}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Tulis kabar progres, catatan pre-unggah, atau pengumuman lapangan hari ini..."
              className="w-full resize-none rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-400 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800/80 dark:text-white dark:focus:border-blue-500 dark:focus:bg-slate-800"
            />

            {/* Chip aktif Merasa... & Bersama... */}
            {(feelingActivity || taggedPeople.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {feelingActivity && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-800 ring-1 ring-amber-200 dark:bg-amber-950/50 dark:text-amber-200 dark:ring-amber-800">
                    <span>{feelingActivity}</span>
                    <button
                      type="button"
                      onClick={() => setFeelingActivity('')}
                      className="rounded-full p-0.5 hover:bg-amber-200/60 dark:hover:bg-amber-800/60"
                      aria-label="Hapus suasana"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                )}
                {taggedPeople.map((person) => (
                  <span
                    key={person}
                    className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 font-semibold text-blue-800 ring-1 ring-blue-200 dark:bg-blue-950/50 dark:text-blue-200 dark:ring-blue-800"
                  >
                    <span>Bersama {person}</span>
                    <button
                      type="button"
                      onClick={() => setTaggedPeople((prev) => prev.filter((p) => p !== person))}
                      className="rounded-full p-0.5 hover:bg-blue-200/60 dark:hover:bg-blue-800/60"
                      aria-label={`Hapus ${person}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* Pemilih Inline: Video (Pilih Galeri atau Rekam Langsung) */}
            {composerTool === 'VIDEO' && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-2.5 dark:border-indigo-900/50 dark:bg-indigo-950/25">
                <div className="mb-2 flex items-center justify-between text-[11px] font-bold text-slate-700 dark:text-slate-200">
                  <span>Bagikan Video Pendek (Maks. 10 Detik · Ada Alat Potong / Trim)</span>
                  <button
                    type="button"
                    onClick={() => setComposerTool('NONE')}
                    className="text-slate-400 hover:text-slate-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={handleStartMicroVideo}
                    className="flex items-center gap-2.5 rounded-xl border border-indigo-200 bg-white px-3 py-2 text-left text-xs font-bold text-indigo-700 hover:bg-indigo-50 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-300 dark:hover:bg-indigo-950/60"
                  >
                    <Video className="h-4 w-4 shrink-0 text-indigo-500" />
                    <div>
                      <div>Rekam Video Langsung</div>
                      <div className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                        Hemat kuota 360p (maks. 10 dtk)
                      </div>
                    </div>
                  </button>
                  <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-left text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800">
                    <Upload className="h-4 w-4 shrink-0 text-emerald-500" />
                    <div>
                      <div>Pilih Video dari Galeri</div>
                      <div className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                        Bisa potong (trim) bila &gt; 10 dtk · otomatis 480p
                      </div>
                    </div>
                    <input
                      type="file"
                      accept="video/mp4,video/webm,video/quicktime,video/*"
                      onChange={handleSelectSingleDocOrVideo}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            )}

            {/* Pemilih Inline: Merasa... / Sedang... */}
            {composerTool === 'FEELING' && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-2.5 dark:border-amber-900/50 dark:bg-amber-950/20">
                <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold text-slate-700 dark:text-slate-200">
                  <span>Pilih Suasana / Aktivitas Lapangan</span>
                  <button
                    type="button"
                    onClick={() => setComposerTool('NONE')}
                    className="text-slate-400 hover:text-slate-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {FEELING_ACTIVITY_OPTIONS.map((opt) => {
                    const active = feelingActivity === opt.displayText;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setFeelingActivity(active ? '' : opt.displayText);
                          setComposerTool('NONE');
                        }}
                        className={`rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors ${
                          active
                            ? 'border-amber-500 bg-amber-500 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-amber-100/60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {opt.emoji} {opt.prefix === 'sedang' ? `Sedang ${opt.label}` : opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Pemilih Inline: Bersama... */}
            {composerTool === 'TAG' && (
              <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-2.5 dark:border-blue-900/50 dark:bg-blue-950/20">
                <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold text-slate-700 dark:text-slate-200">
                  <span>Tandai Rekan / Pihak Terkait (Bersama...)</span>
                  <button
                    type="button"
                    onClick={() => setComposerTool('NONE')}
                    className="text-slate-400 hover:text-slate-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddTaggedPerson(tagInput);
                      }
                    }}
                    placeholder="Ketik nama rekan / mandor / klien lalu tekan Enter..."
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => handleAddTaggedPerson(tagInput)}
                    disabled={!tagInput.trim()}
                    className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-40"
                  >
                    Tambah
                  </button>
                </div>
                {suggestedPeople.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {suggestedPeople.map((name) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => handleAddTaggedPerson(name)}
                        className="rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:border-blue-400 hover:bg-blue-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        + {name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Bar Terbitkan Status Teks Langsung (muncul otomatis saat ada teks/suasana pre-unggah) */}
            {(caption.trim().length > 0 || feelingActivity) && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setReelChannel('RESMI');
                      setShareWithClient(true);
                    }}
                    className={`rounded-lg px-2 py-1 text-[10px] font-bold ${
                      reelChannel === 'RESMI'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-white text-slate-600 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    Kanal Resmi
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReelChannel('KOORDINASI');
                      setShareWithClient(false);
                    }}
                    className={`rounded-lg px-2 py-1 text-[10px] font-bold ${
                      reelChannel === 'KOORDINASI'
                        ? 'bg-sky-600 text-white'
                        : 'bg-white text-slate-600 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    Koordinasi
                  </button>
                </div>
                <button
                  type="button"
                  disabled={publishingStatus}
                  onClick={handlePublishTextStatus}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>{publishingStatus ? 'Menerbitkan...' : 'Terbitkan Status'}</span>
                </button>
              </div>
            )}
          </div>

          <div className="mt-3 grid grid-cols-5 gap-1 border-t border-slate-100 pt-2.5 dark:border-slate-800">
            <label className="flex cursor-pointer items-center justify-center gap-1 rounded-xl py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800">
              <ImageIcon className="h-4 w-4 text-emerald-500" />
              <span className="hidden sm:inline">Foto</span>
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
              onClick={() => setComposerTool((c) => (c === 'VIDEO' ? 'NONE' : 'VIDEO'))}
              className={`flex items-center justify-center gap-1 rounded-xl py-1.5 text-[11px] font-bold transition-colors ${
                composerTool === 'VIDEO'
                  ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300'
                  : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <Video className="h-4 w-4 text-indigo-500" />
              <span className="hidden sm:inline">Video</span>
            </button>
            <label className="flex cursor-pointer items-center justify-center gap-1 rounded-xl py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800">
              <FileText className="h-4 w-4 text-rose-500" />
              <span className="hidden sm:inline">PDF</span>
              <input
                type="file"
                accept="application/pdf"
                onChange={handleSelectSingleDocOrVideo}
                className="hidden"
              />
            </label>
            <button
              type="button"
              onClick={() => setComposerTool((c) => (c === 'FEELING' ? 'NONE' : 'FEELING'))}
              className={`flex items-center justify-center gap-1 rounded-xl py-1.5 text-[11px] font-bold transition-colors ${
                composerTool === 'FEELING' || feelingActivity
                  ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                  : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <Smile className="h-4 w-4 text-amber-500" />
              <span className="hidden sm:inline">Merasa</span>
            </button>
            <button
              type="button"
              onClick={() => setComposerTool((c) => (c === 'TAG' ? 'NONE' : 'TAG'))}
              className={`flex items-center justify-center gap-1 rounded-xl py-1.5 text-[11px] font-bold transition-colors ${
                composerTool === 'TAG' || taggedPeople.length > 0
                  ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
                  : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <UserPlus className="h-4 w-4 text-blue-500" />
              <span className="hidden sm:inline">Bersama</span>
            </button>
          </div>
        </div>
      )}

      {/* Bar Filter Kanal & Indikator Kuota */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'ALL', label: `Semua (${allVisiblePosts.length})` },
              { id: 'RESMI', label: `Klip Resmi (${resmiCount})` },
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
            const allComments: Array<ProjectMediaComment & { sourceMediaId: string }> = post.items
              .flatMap((it) =>
                (it.client_notes || []).map((note) => ({ ...note, sourceMediaId: it.id }))
              )
              .sort((a, b) => {
                const aSpec = a.is_client_special || /viewer|pengamat|klien/i.test(a.role) ? 0 : 1;
                const bSpec = b.is_client_special || /viewer|pengamat|klien/i.test(b.role) ? 0 : 1;
                if (aSpec !== bSpec) return aSpec - bSpec;
                return String(b.created_at || '').localeCompare(String(a.created_at || ''));
              });
            const isCommentsOpen = expandedComments[post.postId] ?? (post.clientSpecialCount > 0);
            const visualItems = [...post.photos, ...post.videos];
            const taggedSummary = formatTaggedPeopleSummary(post.taggedPeople);
            const relTime = formatRelativeTimeId(post.createdAt);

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
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
                        <span className="font-bold text-slate-900 dark:text-white">
                          {post.authorName}
                        </span>
                        {post.feelingActivity && (
                          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                            {post.feelingActivity}
                          </span>
                        )}
                        {taggedSummary && (
                          <span className="text-[11px] text-slate-600 dark:text-slate-300">
                            bersama <strong className="font-semibold text-slate-900 dark:text-white">{taggedSummary}</strong>
                          </span>
                        )}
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
                        {relTime ? `${relTime} · ` : ''}
                        {post.date}
                        {post.areaZona ? ` · ${post.areaZona}` : ''} ·{' '}
                        {post.isTextOnly ? 'Status Teks' : `${post.items.length} media`}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {canUpload && post.channel === 'KOORDINASI' && (
                      <button
                        type="button"
                        disabled={promotingId === post.primaryItem.id}
                        onClick={async () => {
                          // AUD-16: Promosikan seluruh item dalam kolase (post_group_id) secara serentak
                          setPromotingId(post.primaryItem.id);
                          let lastRes = { success: true, message: 'Postingan dipromosikan ke Reel Resmi.' };
                          for (const item of post.items) {
                            const res = await onPromoteToOfficial(item.id);
                            lastRes = res;
                            if (!res.success) break;
                          }
                          setPromotingId(null);
                          onNotify(
                            lastRes.success ? 'ok' : 'err',
                            lastRes.success && post.items.length > 1
                              ? `${post.items.length} media dalam postingan berhasil dipromosikan ke Reel Resmi.`
                              : lastRes.message
                          );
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
                <div
                  className={`px-4 whitespace-pre-line ${
                    post.isTextOnly
                      ? 'py-3.5 text-sm font-medium leading-relaxed text-slate-900 dark:text-slate-100'
                      : 'py-2.5 text-xs leading-relaxed text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {post.caption}
                </div>

                {/* Banner Koneksi 2-Arah ke Laporan Progres Harian (Bukti Visual Resmi) */}
                {post.channel === 'RESMI' && (
                  <div className="mx-4 mb-2.5 space-y-2">
                    {post.linkedReportId && post.reportNo ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenDailyReportById(post.linkedReportId!)}
                          className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-left text-[11px] transition-colors hover:bg-emerald-50 dark:border-emerald-900/60 dark:bg-emerald-950/25"
                        >
                          <span className="inline-flex items-center gap-1.5 font-bold text-emerald-800 dark:text-emerald-300">
                            <ClipboardCheck className="h-3.5 w-3.5 shrink-0" />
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
                        {canUpload && onLinkMediaToReport && (
                          <button
                            type="button"
                            onClick={() =>
                              setLinkingPostId((curr) => (curr === post.postId ? null : post.postId))
                            }
                            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-[11px] font-bold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                            title="Ubah atau lepas tautan Laporan Harian"
                          >
                            <Link2 className="h-3.5 w-3.5" />
                            <span>Ubah</span>
                          </button>
                        )}
                      </div>
                    ) : canUpload ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-blue-300 bg-blue-50/50 px-3 py-2 text-[11px] dark:border-blue-800 dark:bg-blue-950/25">
                        <span className="inline-flex items-center gap-1.5 font-bold text-blue-800 dark:text-blue-200">
                          <FilePlus2 className="h-3.5 w-3.5 shrink-0" />
                          <span>Belum tertaut ke Laporan Harian ({post.date})</span>
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {onLinkMediaToReport && activeDailyReports.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setLinkingPostId((curr) => (curr === post.postId ? null : post.postId))
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-white px-2.5 py-1 text-[11px] font-bold text-indigo-700 hover:bg-indigo-50 dark:border-indigo-700 dark:bg-slate-900 dark:text-indigo-300 dark:hover:bg-indigo-950/60"
                            >
                              <Link2 className="h-3 w-3" />
                              <span>Tautkan ke Laporan</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              onCreateReportFromPost(
                                post.date,
                                post.photos.map((p) => ({
                                  id: p.id,
                                  // Selalu simpan media_url kanonik (bukan signedUrls sementara 1 jam!) agar tidak kedaluwarsa di DB
                                  url: p.media_url,
                                  caption: p.caption || p.file_name || 'Bukti Visual Progres',
                                  area: p.area_zona,
                                  taken_at: p.created_at,
                                }))
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-blue-700"
                          >
                            <span>+ Buat Baru</span>
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {/* Pemilih Laporan Harian yang Sudah Ada (seperti Album Nota) */}
                    {linkingPostId === post.postId && canUpload && onLinkMediaToReport && (
                      <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 text-xs dark:border-indigo-800/80 dark:bg-indigo-950/35">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="font-bold text-indigo-950 dark:text-indigo-100">
                            Pilih Laporan Harian untuk ditautkan ({post.items.length} media):
                          </span>
                          <button
                            type="button"
                            onClick={() => setLinkingPostId(null)}
                            className="rounded-md p-1 text-slate-500 hover:bg-white/70 dark:text-slate-400 dark:hover:bg-slate-800"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        {activeDailyReports.length === 0 ? (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Belum ada Laporan Harian aktif. Klik "+ Buat Baru" untuk membuat laporan baru.
                          </p>
                        ) : (
                          <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                            {activeDailyReports.map((rep) => {
                              const isCurrent = post.linkedReportId === rep.id;
                              return (
                                <button
                                  key={rep.id}
                                  type="button"
                                  disabled={savingLinkPostId === post.postId}
                                  onClick={() =>
                                    handleLinkPostToReport(
                                      post.postId,
                                      post.items.map((a) => a.id),
                                      rep.id
                                    )
                                  }
                                  className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-[11px] transition-colors disabled:opacity-50 ${
                                    isCurrent
                                      ? 'border-emerald-400 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200'
                                      : 'border-slate-200 bg-white text-slate-800 hover:border-indigo-400 hover:bg-indigo-50/40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-indigo-600'
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-1.5 font-bold">
                                      <span className="font-mono">{rep.report_no}</span>
                                      <span className="text-slate-400">·</span>
                                      <span>{rep.report_date}</span>
                                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                        {getDirectDailyReportBadge(rep).label}
                                      </span>
                                    </div>
                                    {rep.executive_summary && (
                                      <p className="mt-0.5 truncate text-[10px] text-slate-500 dark:text-slate-400">
                                        {rep.executive_summary}
                                      </p>
                                    )}
                                  </div>
                                  <span className="shrink-0 font-bold text-indigo-600 dark:text-indigo-400">
                                    {isCurrent ? 'Tertaut ✓' : 'Pilih →'}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                        {post.linkedReportId && (
                          <div className="mt-2 flex justify-end border-t border-indigo-200/70 pt-2 dark:border-indigo-800/60">
                            <button
                              type="button"
                              disabled={savingLinkPostId === post.postId}
                              onClick={() =>
                                handleLinkPostToReport(
                                  post.postId,
                                  post.items.map((a) => a.id),
                                  null
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:bg-rose-950/50 dark:text-rose-300"
                            >
                              <Unlink className="h-3 w-3" />
                              <span>Lepas Tautan Laporan</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Media Foto & Video ala Facebook (1 Media = object-contain utuh anti-crop watermark; Kolase = grid rapi + pita watermark) */}
                {visualItems.length > 0 && (
                  <div
                    className={`relative grid gap-0.5 bg-slate-950 ${
                      visualItems.length === 1 ? 'grid-cols-1' : 'grid-cols-2'
                    }`}
                  >
                    {visualItems.slice(0, 4).map((media, idx) => {
                      const url = signedUrls[media.id] || '';
                      const isSingle = visualItems.length === 1;
                      const isSpanTwo = visualItems.length === 3 && idx === 0;
                      const extraCount = idx === 3 && visualItems.length > 4 ? visualItems.length - 4 : 0;
                      return (
                        <div
                          key={media.id}
                          onClick={() =>
                            onOpenPostMedia ? onOpenPostMedia(post, idx) : onOpenReelByKey(reelKey)
                          }
                          className={`relative cursor-pointer overflow-hidden bg-slate-950 ${
                            isSingle
                              ? 'flex max-h-[520px] items-center justify-center'
                              : isSpanTwo
                              ? 'row-span-2 h-64 sm:h-72'
                              : visualItems.length === 3
                              ? 'h-32 sm:h-36'
                              : 'h-44 sm:h-52'
                          }`}
                        >
                          {!url ? (
                            <div className="flex h-48 w-full animate-pulse items-center justify-center bg-slate-800 text-[11px] text-slate-400">
                              Memuat media...
                            </div>
                          ) : media.media_type === 'PHOTO' ? (
                            <img
                              src={url}
                              alt={media.caption}
                              loading="lazy"
                              onError={() => handleMediaLoadError(media)}
                              className={
                                isSingle
                                  ? 'max-h-[520px] w-full object-contain'
                                  : 'h-full w-full object-cover object-bottom transition-transform duration-200 hover:scale-[1.02]'
                              }
                            />
                          ) : (
                            <>
                              <video
                                src={url}
                                muted
                                playsInline
                                preload="metadata"
                                onError={() => handleMediaLoadError(media)}
                                className={
                                  isSingle
                                    ? 'max-h-[520px] w-full object-contain'
                                    : 'h-full w-full object-cover'
                                }
                              />
                              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/30">
                                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/90 text-slate-900 shadow-lg">
                                  <Play className="h-5 w-5 fill-current pl-0.5" />
                                </span>
                              </div>
                              {/* Live Watermark Overlay untuk semua video (termasuk instan <= 3MB & video lama) */}
                              {isSingle && (
                                <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-slate-950/85 via-slate-950/45 to-transparent px-3.5 pb-2.5 pt-7">
                                  <div className="min-w-0">
                                    <div className="truncate text-[11px] font-bold text-white drop-shadow">
                                      {[projectName, contractorName].filter(Boolean).join(' · ')}
                                    </div>
                                    <div className="truncate text-[10px] text-slate-200/90 drop-shadow">
                                      {[
                                        media.media_date,
                                        media.area_zona,
                                        media.duration_sec ? `${media.duration_sec} dtk` : null,
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </div>
                                  </div>
                                  <img
                                    src="/watermark_proyek_cair.png"
                                    alt="Proyek Cair"
                                    className="h-6 w-auto shrink-0 object-contain opacity-95 drop-shadow"
                                  />
                                </div>
                              )}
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

                    {/* Pita Watermark Ringkas di Dasar Bingkai Kolase (2+ Media) */}
                    {visualItems.length > 1 && (
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-slate-950/85 via-slate-950/40 to-transparent px-3 pb-2 pt-6">
                        <div className="min-w-0">
                          <div className="truncate text-[11px] font-bold text-white drop-shadow">
                            {[projectName, contractorName].filter(Boolean).join(' · ')}
                          </div>
                          <div className="truncate text-[10px] text-slate-200/90 drop-shadow">
                            {[post.date, post.areaZona, `${visualItems.length} media`].filter(Boolean).join(' · ')}
                          </div>
                        </div>
                        <img
                          src="/watermark_proyek_cair.png"
                          alt="Proyek Cair"
                          className="h-5 w-auto shrink-0 object-contain opacity-95 drop-shadow"
                        />
                      </div>
                    )}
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

                {/* Kolom Komentar Inline + Special Comment Klien Dipin + Balas & Hapus */}
                {isCommentsOpen && (
                  <div className="space-y-2 border-t border-slate-100 bg-slate-50/70 px-4 py-3 dark:border-slate-800 dark:bg-slate-950/40">
                    {allComments.length > 0 && (
                      <div className="space-y-1.5">
                        {allComments.map((c) => {
                          const isSpecial = c.is_client_special || /viewer|pengamat|klien/i.test(c.role);
                          const tagMeta = c.feedback_tag ? CLIENT_FEEDBACK_TAG_META[c.feedback_tag] : null;
                          const canDelete =
                            Boolean(currentUserId) &&
                            (c.author_id === currentUserId || post.primaryItem.created_by === currentUserId);
                          const cTime = formatRelativeTimeId(c.created_at);
                          return (
                            <div
                              key={`${c.sourceMediaId}-${c.id}`}
                              className={`rounded-xl px-3 py-2 text-xs ${
                                isSpecial
                                  ? 'border border-purple-300 bg-purple-50/80 dark:border-purple-700 dark:bg-purple-950/40'
                                  : 'border border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-900'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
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
                                  {c.role && !isSpecial && (
                                    <span className="rounded bg-slate-100 px-1.5 py-0.2 text-[9px] font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                                      {c.role}
                                    </span>
                                  )}
                                  {tagMeta && (
                                    <span className="rounded bg-slate-900/10 px-1.5 py-0.2 text-[10px] font-bold text-slate-800 dark:bg-white/10 dark:text-slate-200">
                                      {tagMeta.label}
                                    </span>
                                  )}
                                  {cTime && (
                                    <span className="text-[10px] text-slate-400">{cTime}</span>
                                  )}
                                </div>

                                <div className="flex shrink-0 items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setReplyTargets((prev) => ({
                                        ...prev,
                                        [post.postId]: { id: c.id, authorName: c.author_name },
                                      }))
                                    }
                                    className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/50"
                                  >
                                    Balas
                                  </button>
                                  {canDelete && (
                                    <button
                                      type="button"
                                      disabled={reactingPostId === post.postId}
                                      onClick={() => handleDeleteComment(post.postId, c.sourceMediaId, c.id)}
                                      className="rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                                      title="Hapus komentar"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>
                              </div>

                              {c.reply_to_author && (
                                <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-blue-600 dark:text-blue-400">
                                  <CornerDownRight className="h-2.5 w-2.5" />
                                  <span>Membalas {c.reply_to_author}</span>
                                </div>
                              )}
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

                    {replyTargets[post.postId] && (
                      <div className="flex items-center justify-between rounded-lg bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 dark:bg-blue-950/40 dark:text-blue-300">
                        <span className="inline-flex items-center gap-1">
                          <CornerDownRight className="h-3 w-3" />
                          Membalas {replyTargets[post.postId]?.authorName}
                        </span>
                        <button
                          type="button"
                          onClick={() => setReplyTargets((prev) => ({ ...prev, [post.postId]: null }))}
                          className="rounded p-0.5 hover:bg-blue-100 dark:hover:bg-blue-900"
                        >
                          <X className="h-3 w-3" />
                        </button>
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
                          replyTargets[post.postId]
                            ? `Tulis balasan untuk ${replyTargets[post.postId]?.authorName}...`
                            : isClientViewer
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

      {/* MODAL KARTU Q/A BESAR MULTI-UNGGAH (3 KARTU INTERAKTIF — OTOMATIS TERTAUT KE LAPORAN HARIAN) */}
      {uploadModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 sm:p-5 backdrop-blur-xs">
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 bg-indigo-50/70 px-6 py-4 dark:border-slate-800 dark:bg-indigo-950/30">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                  Terbitkan Dokumentasi Linimasa &amp; Klip Proyek
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Kartu {qaStep} dari 3 —{' '}
                  {qaStep === 1
                    ? 'Pilih Foto / Rekam Video / Dokumen PDF'
                    : qaStep === 2
                    ? 'Pilih Kanal, Lokasi & Suasana'
                    : 'Konfirmasi Akhir Ya / Tidak'}
                </p>
              </div>
              <button
                type="button"
                onClick={resetUploadModal}
                className="rounded-2xl p-2 text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 px-6 pt-4">
              {([1, 2, 3] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    if (s <= qaStep) setQaStep(s);
                  }}
                  className={`h-2.5 rounded-full transition-colors cursor-pointer ${
                    s <= qaStep ? 'bg-indigo-600 dark:bg-indigo-400' : 'bg-slate-200 dark:bg-slate-800'
                  }`}
                />
              ))}
            </div>

            <form onSubmit={handleUploadSubmit} className="flex min-h-0 flex-1 flex-col">
              <div className="flex-1 space-y-5 overflow-y-auto p-6">
                {uploadError && (
                  <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
                    <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
                    <span>{uploadError}</span>
                  </div>
                )}

                {qaStep === 1 && (
                  <div className="space-y-4">
                    <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                      Dokumentasi apa yang ingin Anda bagikan di Linimasa proyek?
                    </h4>

                    {isRecording ? (
                      <div className="space-y-3 rounded-2xl border border-rose-300 bg-slate-950 p-4 text-center">
                        <video
                          ref={videoPreviewRef}
                          muted
                          playsInline
                          className="mx-auto max-h-64 w-full rounded-xl object-cover"
                        />
                        <div className="flex items-center justify-between px-1 text-sm font-bold text-white">
                          <span className="inline-flex items-center gap-1.5 text-rose-400">
                            <span className="h-3 w-3 animate-pulse rounded-full bg-rose-500" />
                            Merekam 360p: {recordSec} / {MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC} dtk
                          </span>
                          <button
                            type="button"
                            onClick={handleStopMicroVideo}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white hover:bg-rose-700"
                          >
                            <Square className="h-4 w-4 fill-current" />
                            <span>Selesai Rekam</span>
                          </button>
                        </div>
                      </div>
                    ) : trimTarget ? (
                      <div className="space-y-3 rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4 dark:border-indigo-800/80 dark:bg-indigo-950/30">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-base font-extrabold text-indigo-950 dark:text-indigo-100">
                              Potong Klip Video (Maks. {MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC} Detik)
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-400">
                              Video Anda berdurasi <strong>{trimTarget.totalDurationSec} detik</strong>. Pilih bagian terbaik hingga {MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC} detik untuk dibagikan.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              URL.revokeObjectURL(trimTarget.objectUrl);
                              setTrimTarget(null);
                            }}
                            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                          >
                            Ganti Video
                          </button>
                        </div>

                        <video
                          ref={trimVideoRef}
                          src={trimTarget.objectUrl}
                          controls
                          playsInline
                          onTimeUpdate={() => {
                            const vid = trimVideoRef.current;
                            if (!vid) return;
                            const endBound = Math.min(
                              trimTarget.totalDurationSec,
                              trimStartSec + trimLengthSec
                            );
                            if (vid.currentTime >= endBound) {
                              vid.currentTime = trimStartSec;
                            }
                          }}
                          className="max-h-56 w-full rounded-xl bg-black"
                        />

                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-bold text-slate-600 dark:text-slate-400">Pintas Cepat:</span>
                          {[
                            {
                              label: `Awal (0:00–${formatSecMmSs(trimLengthSec)})`,
                              start: 0,
                            },
                            {
                              label: 'Tengah',
                              start: Math.max(
                                0,
                                Math.floor((trimTarget.totalDurationSec - trimLengthSec) / 2)
                              ),
                            },
                            {
                              label: 'Akhir',
                              start: Math.max(0, trimTarget.totalDurationSec - trimLengthSec),
                            },
                          ].map((preset) => (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() => {
                                setTrimStartSec(preset.start);
                                if (trimVideoRef.current) {
                                  trimVideoRef.current.currentTime = preset.start;
                                }
                              }}
                              className="rounded-xl border border-indigo-200 bg-white px-3 py-1.5 font-bold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-300"
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                            <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-200">
                              <span>Mulai dari Detik</span>
                              <span className="font-mono text-indigo-600 dark:text-indigo-400">
                                {formatSecMmSs(trimStartSec)} ({trimStartSec} dtk)
                              </span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={Math.max(0, trimTarget.totalDurationSec - trimLengthSec)}
                              step={1}
                              value={Math.min(
                                trimStartSec,
                                Math.max(0, trimTarget.totalDurationSec - trimLengthSec)
                              )}
                              onChange={(e) => {
                                const nextStart = Number(e.target.value);
                                setTrimStartSec(nextStart);
                                if (trimVideoRef.current) {
                                  trimVideoRef.current.currentTime = nextStart;
                                }
                              }}
                              className="mt-2 h-2 w-full cursor-pointer accent-indigo-600"
                            />
                          </div>

                          <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                            <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-200">
                              <span>Durasi Potongan</span>
                              <span className="font-mono text-emerald-600 dark:text-emerald-400">
                                {trimLengthSec} dtk (maks. {MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC} dtk)
                              </span>
                            </div>
                            <input
                              type="range"
                              min={3}
                              max={MEDIA_LIMITS.MAX_VIDEO_DURATION_SEC}
                              step={1}
                              value={trimLengthSec}
                              onChange={(e) => {
                                const nextLen = Number(e.target.value);
                                setTrimLengthSec(nextLen);
                                const maxStart = Math.max(0, trimTarget.totalDurationSec - nextLen);
                                if (trimStartSec > maxStart) setTrimStartSec(maxStart);
                              }}
                              className="mt-2 h-2 w-full cursor-pointer accent-emerald-600"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <span className="font-mono text-xs font-bold text-slate-700 dark:text-slate-300">
                            Rentang terpilih: {formatSecMmSs(trimStartSec)} –{' '}
                            {formatSecMmSs(
                              Math.min(trimTarget.totalDurationSec, trimStartSec + trimLengthSec)
                            )}{' '}
                            ({trimLengthSec} detik)
                          </span>
                          <button
                            type="button"
                            onClick={handleConfirmTrimVideo}
                            className="inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-sm hover:bg-indigo-700"
                          >
                            <Sparkles className="h-4 w-4" />
                            <span>Potong &amp; Kompresi ({trimLengthSec} dtk)</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-3">
                        <label className="flex cursor-pointer items-center gap-4 rounded-2xl border-2 border-blue-200 bg-blue-50/40 p-4 hover:border-blue-400 hover:bg-blue-50 dark:border-blue-900/60 dark:bg-blue-950/20">
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-300">
                            <ImageIcon className="h-6 w-6" />
                          </div>
                          <div className="flex-1">
                            <div className="text-base font-extrabold text-slate-900 dark:text-white">
                              Unggah Banyak Foto Sekaligus (Maks. 10 Foto + Cap Proyek)
                            </div>
                            <p className="text-sm text-slate-600 dark:text-slate-300">
                              Otomatis dikompresi ringan &amp; ditempel cap identitas proyek di pojok bawah.
                            </p>
                          </div>
                          <Upload className="h-5 w-5 text-blue-500" />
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
                          className="flex items-center gap-4 rounded-2xl border-2 border-indigo-200 bg-indigo-50/40 p-4 text-left hover:border-indigo-400 hover:bg-indigo-50 dark:border-indigo-900/60 dark:bg-indigo-950/20 cursor-pointer"
                        >
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-indigo-100 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-300">
                            <Video className="h-6 w-6" />
                          </div>
                          <div className="flex-1">
                            <div className="text-base font-extrabold text-slate-900 dark:text-white">
                              Rekam Klip Video Langsung (360p · Maks. 10 Detik)
                            </div>
                            <p className="text-sm text-slate-600 dark:text-slate-300">
                              Ukuran sangat hemat (~500 KB) siap tayang di Linimasa &amp; Klip Harian.
                            </p>
                          </div>
                          <ArrowRight className="h-5 w-5 text-indigo-500" />
                        </button>

                        <label className="flex cursor-pointer items-center gap-4 rounded-2xl border-2 border-emerald-200 bg-emerald-50/40 p-4 hover:border-emerald-400 hover:bg-emerald-50 dark:border-emerald-900/60 dark:bg-emerald-950/20">
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300">
                            <Film className="h-6 w-6" />
                          </div>
                          <div className="flex-1">
                            <div className="text-base font-extrabold text-slate-900 dark:text-white">
                              Pilih Video Pendek dari Galeri (Maks. 10 Detik)
                            </div>
                            <p className="text-sm text-slate-600 dark:text-slate-300">
                              Bila &gt; 10 detik bisa langsung dipotong bagian terbaiknya · otomatis dikompresi 480p.
                            </p>
                          </div>
                          <Upload className="h-5 w-5 text-emerald-500" />
                          <input
                            type="file"
                            accept="video/mp4,video/webm,video/quicktime,video/*"
                            onChange={handleSelectSingleDocOrVideo}
                            className="hidden"
                          />
                        </label>

                        <label className="flex cursor-pointer items-center gap-4 rounded-2xl border-2 border-slate-200 p-4 hover:border-slate-400 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50">
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-rose-100 text-rose-700 dark:bg-rose-900/60 dark:text-rose-300">
                            <FileText className="h-6 w-6" />
                          </div>
                          <div className="flex-1">
                            <div className="text-base font-extrabold text-slate-900 dark:text-white">
                              Unggah Lampiran Dokumen PDF (Maks. 3 MB)
                            </div>
                            <p className="text-sm text-slate-600 dark:text-slate-300">
                              Berita Acara, Izin Kerja, Hasil Uji Mutu, atau Dokumen Teknis.
                            </p>
                          </div>
                          <Upload className="h-5 w-5 text-slate-400" />
                          <input
                            type="file"
                            accept="application/pdf"
                            onChange={handleSelectSingleDocOrVideo}
                            className="hidden"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                )}

                {qaStep === 2 && (
                  <div className="space-y-5">
                    <div>
                      <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                        Bagaimana kanal, lokasi area, dan keterangan dokumentasi ini?
                      </h4>
                      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                        Pilih kanal tujuan dan klik saran area/suasana di bawah agar tidak perlu ketik panjang.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => {
                          setReelChannel('RESMI');
                          setShareWithClient(true);
                        }}
                        className={`rounded-2xl border-2 p-4 text-left transition-all cursor-pointer ${
                          reelChannel === 'RESMI'
                            ? 'border-emerald-600 bg-emerald-50/80 dark:border-emerald-400 dark:bg-emerald-950/40'
                            : 'border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <div className="text-base font-extrabold text-slate-900 dark:text-white">
                          Klip Progres Resmi
                        </div>
                        <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                          Otomatis terhubung sebagai bukti visual Laporan Harian.
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setReelChannel('KOORDINASI');
                          setShareWithClient(false);
                        }}
                        className={`rounded-2xl border-2 p-4 text-left transition-all cursor-pointer ${
                          reelChannel === 'KOORDINASI'
                            ? 'border-sky-600 bg-sky-50/80 dark:border-sky-400 dark:bg-sky-950/40'
                            : 'border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <div className="text-base font-extrabold text-slate-900 dark:text-white">
                          Koordinasi Harian
                        </div>
                        <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                          Pembaruan cepat internal tim; bisa diresmikan kapan saja.
                        </div>
                      </button>
                    </div>

                    {reelChannel === 'RESMI' && (
                      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                        {matchingReportForUploadDate ? (
                          <span>
                            ✓ Otomatis ditautkan ke <strong>Laporan Harian {matchingReportForUploadDate.report_no}</strong> ({getDirectDailyReportBadge(matchingReportForUploadDate).label}).
                          </span>
                        ) : (
                          <span>
                            Belum ada Laporan Harian tanggal {mediaDate} — setelah diterbitkan, Anda bisa klik 1 tombol untuk membuat Laporan Harian dari dokumentasi ini.
                          </span>
                        )}
                      </div>
                    )}

                    {reelChannel === 'KOORDINASI' && (
                      <button
                        type="button"
                        onClick={() => setShareWithClient((v) => !v)}
                        className={`w-full rounded-2xl border-2 px-4 py-3 text-left text-sm font-bold transition-all cursor-pointer ${
                          shareWithClient
                            ? 'border-sky-600 bg-sky-50 text-sky-900 dark:bg-sky-950/40 dark:text-sky-100'
                            : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {shareWithClient ? '✓ ' : '○ '}Tampilkan juga koordinasi ini ke Klien (untuk klarifikasi cepat)
                      </button>
                    )}

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">
                          Tanggal Dokumentasi
                        </label>
                        <input
                          type="date"
                          value={mediaDate}
                          onChange={(e) => setMediaDate(e.target.value)}
                          className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">
                          Area / Lokasi Kerja (Tercetak di Cap Proyek)
                        </label>
                        <input
                          type="text"
                          value={areaZona}
                          onChange={(e) => setAreaZona(e.target.value)}
                          placeholder="Mis. Pondasi Kantor UDU"
                          className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                        {suggestedAreas.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {suggestedAreas.map((ar) => {
                              const active = areaZona === ar;
                              return (
                                <button
                                  key={ar}
                                  type="button"
                                  onClick={() => setAreaZona(active ? '' : ar)}
                                  className={`rounded-lg border px-2.5 py-1 text-xs font-bold cursor-pointer ${
                                    active
                                      ? 'border-indigo-600 bg-indigo-600 text-white'
                                      : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                  }`}
                                >
                                  {ar}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>

                    <div>
                      <label className="text-sm font-bold text-slate-700 dark:text-slate-200">
                        Keterangan Singkat Dokumentasi
                      </label>
                      <textarea
                        rows={2}
                        value={caption}
                        onChange={(e) => setCaption(e.target.value)}
                        placeholder="Ceritakan progres lapangan hari ini..."
                        className="mt-1.5 w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-bold text-slate-700 dark:text-slate-200">
                        Suasana / Kegiatan (Klik untuk Toggle — Opsional):
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {FEELING_ACTIVITY_OPTIONS.slice(0, 8).map((opt) => {
                          const active = feelingActivity === opt.displayText;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setFeelingActivity(active ? '' : opt.displayText)}
                              className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition-all cursor-pointer ${
                                active
                                  ? 'border-amber-500 bg-amber-500 text-white'
                                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-amber-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {opt.emoji} {opt.prefix === 'sedang' ? `Sedang ${opt.label}` : `Merasa ${opt.label}`}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-bold text-slate-700 dark:text-slate-200">
                        Bersama Tim / Rekan (Klik untuk Toggle — Opsional):
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {[...taggedPeople, ...suggestedPeople].slice(0, 10).map((person) => {
                          const active = taggedPeople.includes(person);
                          return (
                            <button
                              key={person}
                              type="button"
                              onClick={() =>
                                setTaggedPeople((prev) =>
                                  prev.includes(person) ? prev.filter((p) => p !== person) : [...prev, person]
                                )
                              }
                              className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition-all cursor-pointer ${
                                active
                                  ? 'border-blue-600 bg-blue-600 text-white'
                                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-blue-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {active ? '✓ ' : '+ '}
                              {person}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {qaStep === 3 && (
                  <div className="space-y-4">
                    <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                      Apakah dokumentasi lapangan ini siap diterbitkan?
                    </h4>

                    {stagedPhotos.length > 0 && (
                      <div className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-800/40">
                        <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-200">
                          <span className="inline-flex items-center gap-1.5">
                            <Sparkles className="h-4 w-4 text-blue-500" />
                            {stagedPhotos.length} Foto Siap Terbit (Otomatis Diberi Cap Proyek)
                          </span>
                          <span className="text-slate-500">
                            {formatBytesCompact(stagedPhotos.reduce((s, p) => s + p.rawBytes, 0))}
                          </span>
                        </div>
                        <div className="grid max-h-40 grid-cols-3 gap-2 overflow-y-auto">
                          {stagedPhotos.map((ph, idx) => (
                            <div
                              key={ph.id}
                              className="relative h-24 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700"
                            >
                              <img src={ph.previewUrl} alt={ph.file.name} className="h-full w-full object-cover" />
                              {stagedPhotos.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => setStagedPhotos((prev) => prev.filter((_, i) => i !== idx))}
                                  className="absolute right-1 top-1 rounded bg-rose-600/90 p-0.5 text-white"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {videoCompressing && selectedType === 'VIDEO' && (
                      <div className="space-y-2 rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 dark:border-indigo-800 dark:bg-indigo-950/40">
                        <div className="flex items-center justify-between text-sm font-bold text-indigo-800 dark:text-indigo-200">
                          <span>Mengompresi video ke 480p agar hemat kuota...</span>
                          <span className="font-mono">{videoCompressPct}%</span>
                        </div>
                      </div>
                    )}

                    {previewUrl && selectedType === 'VIDEO' && !videoCompressing && (
                      <div className="space-y-2">
                        <video src={previewUrl} controls playsInline className="max-h-48 w-full rounded-2xl bg-black" />
                        {videoCompressionNote && (
                          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs font-bold text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                            ✓ {videoCompressionNote}
                          </div>
                        )}
                      </div>
                    )}

                    {selectedFile && selectedType === 'PDF' && (
                      <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/60">
                        <FileText className="h-7 w-7 text-rose-500" />
                        <div className="min-w-0 flex-1 text-sm">
                          <div className="truncate font-bold text-slate-900 dark:text-white">{selectedFile.name}</div>
                          <div className="text-xs text-slate-500">{formatBytesCompact(selectedFile.size)}</div>
                        </div>
                      </div>
                    )}

                    <div className="rounded-2xl border-2 border-indigo-200 bg-indigo-50/50 p-4 space-y-1.5 text-sm dark:border-indigo-800 dark:bg-indigo-950/20">
                      <div className="font-extrabold text-slate-900 dark:text-white">
                        Kanal: {reelChannel === 'RESMI' ? 'Klip Progres Resmi (Tautan Laporan Harian)' : 'Koordinasi Harian'}
                      </div>
                      <div className="text-slate-700 dark:text-slate-300">
                        Tanggal: {mediaDate} · Area: {areaZona.trim() || 'Umum Proyek'}
                      </div>
                      {caption.trim() && (
                        <div className="text-slate-700 dark:text-slate-300">Keterangan: &ldquo;{caption.trim()}&rdquo;</div>
                      )}
                    </div>

                    {uploadProgressText && (
                      <div className="rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-bold text-blue-700 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300">
                        {uploadProgressText}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-900">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => (qaStep === 1 ? resetUploadModal() : setQaStep((s) => (s - 1) as 1 | 2 | 3))}
                  className="inline-flex items-center gap-2 rounded-2xl border border-slate-300 px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {qaStep > 1 && <ArrowLeft className="h-4 w-4" />}
                  <span>{qaStep === 1 ? 'Tidak, Tutup' : 'Kembali'}</span>
                </button>
                {qaStep === 2 && (
                  <button
                    type="button"
                    disabled={videoCompressing}
                    onClick={() => setQaStep(3)}
                    className="inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3 text-sm font-extrabold text-white shadow-md hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                  >
                    <span>Lanjut Konfirmasi</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                )}
                {qaStep === 3 && (
                  <button
                    type="submit"
                    disabled={uploading || videoCompressing || (selectedType === 'VIDEO' && !selectedFile)}
                    className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-6 py-3 text-sm font-extrabold text-white shadow-md hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Upload className="h-4 w-4" />
                    <span>
                      {videoCompressing
                        ? `Mengompresi (${videoCompressPct}%)...`
                        : uploading
                        ? 'Menerbitkan...'
                        : stagedPhotos.length > 1
                        ? `Ya, Terbitkan ${stagedPhotos.length} Foto`
                        : 'Ya, Terbitkan Dokumentasi'}
                    </span>
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Dokumentasi (Ukuran Besar) */}
      {deleteTargetPost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs">
          <div className="w-full max-w-xl rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
              Apakah Anda yakin ingin menghapus dokumentasi ini dari Linimasa?
            </h4>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              Sebanyak <strong>{deleteTargetPost.items.length} berkas media</strong> pada kiriman ini akan dihapus permanen untuk menghemat kapasitas penyimpanan proyek.
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTargetPost(null)}
                className="rounded-2xl border border-slate-300 px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Tidak, Simpan Saja
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDeletePost}
                className="rounded-2xl bg-rose-600 px-6 py-3 text-sm font-extrabold text-white shadow-md hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                {deleting ? 'Menghapus...' : 'Ya, Hapus Dokumentasi'}
              </button>
            </div>
          </div>
        </div>
      )}
      </div>

      {/* Kolom Kanan Desktop: Ruang Mitra B2B Terkurasi & Proteksi POV Klien */}
      <aside className="hidden xl:sticky xl:top-4 xl:block">
        <FeedRightRail
          projectName={projectName}
          contractorName={contractorName}
          workspaceId={workspaceId}
          currentUserId={currentUserId}
          isClientViewer={isClientViewer}
          placements={ecosystem.placements}
          onRefreshEcosystem={ecosystem.refresh}
          onNotify={onNotify}
        />
      </aside>
    </div>
  );
};
