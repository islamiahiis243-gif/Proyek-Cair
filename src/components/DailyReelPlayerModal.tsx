import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CloudRain,
  CornerDownRight,
  Download,
  ExternalLink,
  Eye,
  FileText,
  MessageSquare,
  Pause,
  Pin,
  Play,
  Send,
  Share2,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { ClientFeedbackTag, ProjectMediaReactionKey } from '../types';
import {
  CLIENT_FEEDBACK_TAG_META,
  REACTION_META,
  buildWhatsAppShareText,
  formatRelativeTimeId,
  formatTaggedPeopleSummary,
  generateReelStoryCardPng,
  type DailyReelGroup,
} from '../lib/projectMediaEngine';
import { getReceiptSignedUrl } from '../lib/receiptStorage';

interface DailyReelPlayerModalProps {
  reels: DailyReelGroup[];
  initialReelIndex: number;
  initialSlideIndex?: number;
  projectName: string;
  isClientViewer: boolean;
  currentUserId: string;
  onClose: () => void;
  onReact: (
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
  onMarkViewedByClient: (mediaIds: string[]) => Promise<void>;
}

const PHOTO_SLIDE_MS = 5000;

export const DailyReelPlayerModal: React.FC<DailyReelPlayerModalProps> = ({
  reels,
  initialReelIndex,
  initialSlideIndex = 0,
  projectName,
  isClientViewer,
  currentUserId,
  onClose,
  onReact,
  onMarkViewedByClient,
}) => {
  const [reelIdx, setReelIdx] = useState(() =>
    Math.max(0, Math.min(reels.length - 1, initialReelIndex))
  );
  const [itemIdx, setItemIdx] = useState(() => Math.max(0, initialSlideIndex || 0));
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(true);
  const [progress, setProgress] = useState(0);
  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [showComments, setShowComments] = useState(false);
  const [showShareMenu, setShowShareMenu] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [replyTarget, setReplyTarget] = useState<{ id: string; authorName: string } | null>(null);
  const [feedbackTag, setFeedbackTag] = useState<ClientFeedbackTag>('OK');
  const [reacting, setReacting] = useState(false);
  const [actionError, setActionError] = useState('');
  const [shareFeedback, setShareFeedback] = useState('');
  const [generatingCard, setGeneratingCard] = useState(false);

  const safeReelIdx = Math.max(0, Math.min(reels.length - 1, reelIdx));
  const currentReel = reels[safeReelIdx] || null;
  const safeItemIdx = currentReel ? Math.max(0, Math.min(currentReel.items.length - 1, itemIdx)) : 0;
  const currentItem = currentReel?.items[safeItemIdx] || null;
  const goNextRef = useRef<() => void>(() => {});
  const viewedSentRef = useRef<Set<string>>(new Set());
  const prevReelIdxRef = useRef<number>(safeReelIdx);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (reelIdx !== safeReelIdx) setReelIdx(safeReelIdx);
  }, [reelIdx, safeReelIdx]);

  // AUD-34: Hanya reset itemIdx saat benar-benar berpindah reel (pertahankan initialSlideIndex saat mount)
  useEffect(() => {
    if (prevReelIdxRef.current !== safeReelIdx) {
      prevReelIdxRef.current = safeReelIdx;
      setItemIdx(0);
    }
    setProgress(0);
    setShowShareMenu(false);
  }, [safeReelIdx]);

  // AUD-34: Sinkronkan pemutaran elemen <video> dengan status jeda / laci komentar / menu bagikan
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (paused || showComments || showShareMenu) {
      v.pause();
    } else {
      void v.play().catch(() => {});
    }
  }, [paused, showComments, showShareMenu, currentItem?.id, resolvedUrl]);

  // Jejak "Sudah Dilihat Klien" otomatis saat Klien membuka Reel
  useEffect(() => {
    if (!isClientViewer || !currentReel) return;
    const unviewedIds = currentReel.items
      .filter((it) => !it.client_viewed_at && !viewedSentRef.current.has(it.id))
      .map((it) => it.id);
    if (unviewedIds.length === 0) return;
    unviewedIds.forEach((id) => viewedSentRef.current.add(id));
    onMarkViewedByClient(unviewedIds);
  }, [isClientViewer, currentReel?.key]);

  const retriedIdRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    setProgress(0);
    setResolvedUrl('');
    retriedIdRef.current = null;
    if (!currentItem) return;
    getReceiptSignedUrl(currentItem.storage_path || currentItem.media_url).then((url) => {
      if (active) setResolvedUrl(url || currentItem.media_url);
    });
    return () => {
      active = false;
    };
  }, [currentItem?.id, currentItem?.storage_path, currentItem?.media_url]);

  const handleReelMediaError = async () => {
    if (!currentItem || retriedIdRef.current === currentItem.id) return;
    retriedIdRef.current = currentItem.id;
    const fresh = await getReceiptSignedUrl(currentItem.storage_path || currentItem.media_url, 3600, true);
    if (fresh) setResolvedUrl(fresh);
  };

  const goNext = () => {
    if (!currentReel) return;
    if (itemIdx < currentReel.items.length - 1) {
      setItemIdx((i) => i + 1);
    } else if (safeReelIdx < reels.length - 1) {
      setReelIdx((r) => r + 1);
    } else {
      onClose();
    }
  };

  const goPrev = () => {
    if (itemIdx > 0) {
      setItemIdx((i) => i - 1);
    } else if (safeReelIdx > 0) {
      setReelIdx((r) => r - 1);
    }
  };

  goNextRef.current = goNext;

  // Auto-advance untuk Foto & PDF
  useEffect(() => {
    if (!currentItem || paused || showComments || showShareMenu || currentItem.media_type === 'VIDEO') return;
    const stepMs = 80;
    const timer = window.setInterval(() => {
      setProgress((prev) => {
        const next = prev + (stepMs / PHOTO_SLIDE_MS) * 100;
        if (next >= 100) {
          window.clearInterval(timer);
          goNextRef.current();
          return 100;
        }
        return next;
      });
    }, stepMs);
    return () => window.clearInterval(timer);
  }, [currentItem?.id, paused, showComments, showShareMenu]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' && !showComments) goNextRef.current();
      else if (e.key === 'ArrowLeft' && !showComments) goPrev();
      else if (e.key === ' ' && !showComments) {
        e.preventDefault();
        setPaused((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [safeReelIdx, itemIdx, showComments]);

  // Urutkan komentar: Special Comment Klien dipin paling atas!
  const sortedComments = useMemo(() => {
    const list = currentItem?.client_notes || [];
    return list.slice().sort((a, b) => {
      const aSpecial = a.is_client_special || /viewer|pengamat|klien/i.test(a.role) ? 0 : 1;
      const bSpecial = b.is_client_special || /viewer|pengamat|klien/i.test(b.role) ? 0 : 1;
      if (aSpecial !== bSpecial) return aSpecial - bSpecial;
      return String(b.created_at || '').localeCompare(String(a.created_at || ''));
    });
  }, [currentItem?.client_notes]);

  if (!currentReel || !currentItem) return null;

  const handleToggleReaction = async (key: ProjectMediaReactionKey) => {
    if (reacting) return;
    setActionError('');
    setReacting(true);
    const res = await onReact(currentItem.id, { reactionKey: key });
    setReacting(false);
    if (!res.success) setActionError(res.message || 'Gagal memperbarui reaksi.');
  };

  const handleSendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim() || reacting) return;
    setActionError('');
    setReacting(true);
    const res = await onReact(currentItem.id, {
      comment: commentText.trim(),
      feedbackTag: isClientViewer ? feedbackTag : undefined,
      replyToId: replyTarget?.id || null,
      replyToAuthor: replyTarget?.authorName || null,
    });
    setReacting(false);
    if (res.success) {
      setCommentText('');
      setReplyTarget(null);
    } else {
      setActionError(res.message || 'Gagal mengirim komentar.');
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    if (reacting) return;
    setActionError('');
    setReacting(true);
    const res = await onReact(currentItem.id, { deleteCommentId: commentId });
    setReacting(false);
    if (!res.success) setActionError(res.message || 'Gagal menghapus komentar.');
  };

  const handleShareWhatsApp = () => {
    const text = buildWhatsAppShareText(currentReel, currentItem, projectName, window.location.origin);
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
    setShowShareMenu(false);
  };

  const handleCopyShareLink = async () => {
    const text = buildWhatsAppShareText(currentReel, currentItem, projectName, window.location.origin);
    try {
      await navigator.clipboard.writeText(text);
      setShareFeedback('Ringkasan disalin!');
      window.setTimeout(() => setShareFeedback(''), 2000);
    } catch {
      setShareFeedback('Gagal menyalin');
    }
  };

  const handleDownloadStoryCard = async () => {
    if (generatingCard) return;
    setGeneratingCard(true);
    try {
      const blob = await generateReelStoryCardPng({
        imageUrl: resolvedUrl || currentItem.media_url,
        projectName,
        date: currentReel.date,
        caption: currentItem.caption,
        channel: currentReel.channel,
        plannedCumPct: currentReel.plannedCumPct,
        actualCumPct: currentReel.actualCumPct,
      });
      if (blob) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `ProyekCair_Reel_${currentReel.date}.png`;
        a.click();
        URL.revokeObjectURL(url);
        setShareFeedback('Kartu Story diunduh!');
        window.setTimeout(() => setShareFeedback(''), 2200);
      }
    } finally {
      setGeneratingCard(false);
      setShowShareMenu(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/95 p-0 sm:p-4">
      <div className="relative flex h-full w-full max-w-md flex-col overflow-hidden bg-slate-900 text-white shadow-2xl sm:h-[90vh] sm:max-h-[820px] sm:rounded-3xl sm:border sm:border-slate-700/80">
        {/* Progress Bars */}
        <div className="absolute inset-x-3 top-3 z-20 flex gap-1">
          {currentReel.items.map((it, idx) => (
            <div key={it.id} className="h-1 flex-1 overflow-hidden rounded-full bg-white/25">
              <div
                className="h-full bg-white transition-all duration-100"
                style={{
                  width:
                    idx < itemIdx ? '100%' : idx === itemIdx ? `${Math.min(100, progress)}%` : '0%',
                }}
              />
            </div>
          ))}
        </div>

        {/* Header Overlay */}
        <div className="absolute inset-x-0 top-5 z-20 flex items-start justify-between gap-2 bg-gradient-to-b from-black/80 via-black/40 to-transparent px-4 pb-6 pt-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
              <span
                className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold ${
                  currentReel.channel === 'RESMI'
                    ? 'bg-emerald-500/90 text-white'
                    : 'bg-sky-500/90 text-white'
                }`}
              >
                {currentReel.channel === 'RESMI' ? 'REEL RESMI' : 'KOORDINASI'}
              </span>
              <span className="truncate">{projectName}</span>
              <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px]">
                {currentReel.date}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-white/90">
              {currentReel.channel === 'RESMI' && currentReel.reportStatus && (
                <span className="rounded-md bg-indigo-500/85 px-1.5 py-0.5 font-bold">
                  Laporan: {currentReel.reportStatus}
                </span>
              )}
              {typeof currentReel.actualCumPct === 'number' && (
                <span className="rounded-md bg-emerald-600/85 px-1.5 py-0.5 font-bold">
                  Kurva S: {currentReel.actualCumPct.toFixed(1)}%
                  {typeof currentReel.plannedCumPct === 'number'
                    ? ` / ${currentReel.plannedCumPct.toFixed(1)}%`
                    : ''}
                </span>
              )}
              {currentReel.rainDelayMinutes > 0 && (
                <span className="inline-flex items-center gap-0.5 rounded-md bg-sky-600/85 px-1.5 py-0.5 font-bold">
                  <CloudRain className="h-3 w-3" />
                  Hujan {currentReel.rainDelayMinutes} mnt
                </span>
              )}
              {currentReel.viewedByClient && (
                <span className="inline-flex items-center gap-0.5 rounded-md bg-purple-600/85 px-1.5 py-0.5 font-bold">
                  <Eye className="h-3 w-3" />
                  Dilihat Klien
                </span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {currentItem.media_type === 'VIDEO' && (
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                className="rounded-full bg-black/50 p-1.5 text-white hover:bg-black/70"
                title={muted ? 'Nyalakan suara' : 'Bisukan'}
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              className="rounded-full bg-black/50 p-1.5 text-white hover:bg-black/70"
              title={paused ? 'Lanjutkan' : 'Jeda'}
            >
              {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-full bg-black/50 p-1.5 text-white hover:bg-black/70"
              title="Tutup Reel"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Media Canvas */}
        <div className="relative flex flex-1 items-center justify-center bg-black">
          {currentItem.media_type === 'PHOTO' &&
            (resolvedUrl ? (
              <img
                src={resolvedUrl}
                alt={currentItem.caption || 'Foto progres proyek'}
                onError={handleReelMediaError}
                className="max-h-full max-w-full object-contain"
              />
            ) : (
              <div className="text-xs text-slate-400">Memuat foto...</div>
            ))}

          {currentItem.media_type === 'VIDEO' &&
            (resolvedUrl ? (
              <div className="relative flex h-full w-full items-center justify-center">
                <video
                  ref={videoRef}
                  key={currentItem.id}
                  src={resolvedUrl}
                  autoPlay
                  playsInline
                  muted={muted}
                  controls={paused}
                  onError={handleReelMediaError}
                  onTimeUpdate={(e) => {
                    const v = e.currentTarget;
                    if (v.duration > 0) setProgress((v.duration > 0 ? v.currentTime / v.duration : 0) * 100);
                  }}
                  onEnded={() => goNextRef.current()}
                  className="max-h-full max-w-full object-contain"
                />
                <img
                  src="/watermark_proyek_cair.png"
                  alt="Proyek Cair"
                  className="pointer-events-none absolute right-3 top-20 h-6 w-auto object-contain opacity-85 drop-shadow"
                />
              </div>
            ) : (
              <div className="text-xs text-slate-400">Memuat video...</div>
            ))}

          {currentItem.media_type === 'PDF' && (
            <div className="mx-6 flex flex-col items-center rounded-2xl border border-slate-700 bg-slate-800/90 p-6 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/20 text-rose-400">
                <FileText className="h-8 w-8" />
              </div>
              <div className="mt-3 text-sm font-bold text-white">
                {currentItem.file_name || 'Lampiran Dokumen PDF'}
              </div>
              <p className="mt-1 text-xs text-slate-300">
                {currentItem.caption || 'Dokumen pendukung laporan harian proyek.'}
              </p>
              <a
                href={resolvedUrl || currentItem.media_url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Buka / Unduh PDF</span>
              </a>
            </div>
          )}

          {/* Tap Zones Kiri / Kanan */}
          <button
            type="button"
            onClick={goPrev}
            aria-label="Sebelumnya"
            className="absolute inset-y-20 left-0 z-10 flex w-1/4 cursor-pointer items-center justify-start pl-2 opacity-0 hover:opacity-100"
          >
            <span className="rounded-full bg-black/45 p-1.5">
              <ChevronLeft className="h-5 w-5" />
            </span>
          </button>
          <button
            type="button"
            onClick={() => goNextRef.current()}
            aria-label="Berikutnya"
            className="absolute inset-y-20 right-0 z-10 flex w-1/4 cursor-pointer items-center justify-end pr-2 opacity-0 hover:opacity-100"
          >
            <span className="rounded-full bg-black/45 p-1.5">
              <ChevronRight className="h-5 w-5" />
            </span>
          </button>

          {/* Popover Menu Bagikan */}
          {showShareMenu && (
            <div className="absolute bottom-3 right-3 z-30 w-56 rounded-2xl border border-slate-700 bg-slate-900/95 p-2 shadow-2xl">
              <button
                type="button"
                onClick={handleShareWhatsApp}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-emerald-300 hover:bg-slate-800"
              >
                <Share2 className="h-3.5 w-3.5" />
                <span>Bagikan ke WhatsApp</span>
              </button>
              {currentItem.media_type === 'PHOTO' && (
                <button
                  type="button"
                  disabled={generatingCard}
                  onClick={handleDownloadStoryCard}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-sky-300 hover:bg-slate-800 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{generatingCard ? 'Membuat Kartu...' : 'Unduh Kartu Story (9:16)'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleCopyShareLink}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-200 hover:bg-slate-800"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Salin Ringkasan & Tautan</span>
              </button>
            </div>
          )}
        </div>

        {/* Footer: Caption, 4 Reaksi Cepat, Special Comment Klien, & Share */}
        <div className="z-20 space-y-2.5 border-t border-slate-800 bg-slate-900/95 px-4 py-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-white">
                {currentItem.caption || 'Dokumentasi progres lapangan'}
              </p>
              <p className="mt-0.5 text-[10px] text-slate-400">
                {[
                  currentItem.created_by_name || 'Tim Lapangan',
                  currentItem.feeling_activity || null,
                  Array.isArray(currentItem.tagged_people) && currentItem.tagged_people.length > 0
                    ? `bersama ${formatTaggedPeopleSummary(currentItem.tagged_people)}`
                    : null,
                  currentItem.area_zona || null,
                ]
                  .filter(Boolean)
                  .join(' · ')}{' '}
                · {safeItemIdx + 1}/{currentReel.items.length}
              </p>
            </div>
            {shareFeedback && (
              <span className="shrink-0 rounded-lg bg-emerald-600/90 px-2 py-0.5 text-[10px] font-bold text-white">
                {shareFeedback}
              </span>
            )}
          </div>

          {/* 4 Reaksi Cepat Khas Proyek + Komentar + Share */}
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1">
              {REACTION_META.map((r) => {
                const users = currentItem.reactions?.[r.key] || [];
                const active = Boolean(currentUserId && users.includes(currentUserId));
                const count =
                  r.key === 'mantap' && users.length === 0 && currentItem.likes_count > 0
                    ? currentItem.likes_count
                    : users.length;
                return (
                  <button
                    key={r.key}
                    type="button"
                    disabled={reacting}
                    onClick={() => handleToggleReaction(r.key)}
                    title={r.label}
                    className={`inline-flex items-center gap-1 rounded-xl border px-2 py-1 text-[11px] font-bold transition-colors ${
                      active
                        ? 'border-emerald-400 bg-emerald-500/25 text-emerald-200'
                        : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700'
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
                onClick={() => {
                  setShowComments((v) => !v);
                  setShowShareMenu(false);
                }}
                className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold ${
                  showComments
                    ? 'bg-purple-600 text-white'
                    : 'bg-white/10 text-white hover:bg-purple-600/80'
                }`}
                title="Komentar & Tanggapan Resmi Klien"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span>{sortedComments.length}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowShareMenu((v) => !v);
                  setShowComments(false);
                }}
                className="inline-flex items-center gap-1 rounded-xl bg-white/10 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-600/80"
                title="Bagikan Reel"
              >
                <Share2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {actionError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/60 px-2.5 py-1.5 text-[11px] font-semibold text-rose-200">
              {actionError}
            </div>
          )}

          {/* Panel Komentar & Special Comment Klien */}
          {showComments && (
            <div className="space-y-2 border-t border-slate-800 pt-2.5">
              <div className="max-h-36 space-y-1.5 overflow-y-auto">
                {sortedComments.length === 0 ? (
                  <p className="text-[11px] text-slate-400">
                    {isClientViewer
                      ? 'Belum ada tanggapan. Kirim Tanggapan Resmi Klien agar langsung dipin untuk tim kontraktor.'
                      : 'Belum ada komentar pada media ini.'}
                  </p>
                ) : (
                  sortedComments.map((c) => {
                    const isSpecial = c.is_client_special || /viewer|pengamat|klien/i.test(c.role);
                    const tagMeta = c.feedback_tag ? CLIENT_FEEDBACK_TAG_META[c.feedback_tag] : null;
                    const canDelete =
                      Boolean(currentUserId) &&
                      (c.author_id === currentUserId || currentItem.created_by === currentUserId);
                    const cTime = formatRelativeTimeId(c.created_at);
                    return (
                      <div
                        key={c.id}
                        className={`rounded-xl px-2.5 py-2 text-[11px] ${
                          isSpecial
                            ? 'border border-purple-400/50 bg-purple-950/50'
                            : 'bg-slate-800/80'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {isSpecial && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-purple-500/30 px-1.5 py-0.2 text-[9px] font-extrabold text-purple-200">
                                <Pin className="h-2.5 w-2.5" />
                                TANGGAPAN KLIEN
                              </span>
                            )}
                            <span className="font-bold text-blue-300">{c.author_name}</span>
                            {tagMeta && (
                              <span className={`rounded border px-1.5 py-0.2 text-[9px] font-bold ${tagMeta.badgeClass}`}>
                                {tagMeta.label}
                              </span>
                            )}
                            {cTime && <span className="text-[9px] text-slate-400">{cTime}</span>}
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setReplyTarget({ id: c.id, authorName: c.author_name })}
                              className="rounded px-1 py-0.5 text-[9px] font-semibold text-sky-300 hover:bg-slate-700"
                            >
                              Balas
                            </button>
                            {canDelete && (
                              <button
                                type="button"
                                disabled={reacting}
                                onClick={() => handleDeleteComment(c.id)}
                                className="rounded p-0.5 text-slate-400 hover:bg-rose-900/50 hover:text-rose-300"
                                title="Hapus komentar"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>
                        {c.reply_to_author && (
                          <div className="mt-0.5 inline-flex items-center gap-1 text-[10px] text-sky-300">
                            <CornerDownRight className="h-2.5 w-2.5" />
                            <span>Membalas {c.reply_to_author}</span>
                          </div>
                        )}
                        <p className="mt-1 text-slate-100">{c.text}</p>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Pilihan Tag Feedback Khusus Klien */}
              {isClientViewer && (
                <div className="flex flex-wrap items-center gap-1">
                  {(['OK', 'PERBAIKAN', 'KLARIFIKASI'] as ClientFeedbackTag[]).map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setFeedbackTag(tag)}
                      className={`rounded-lg border px-2 py-0.5 text-[10px] font-bold ${
                        feedbackTag === tag
                          ? CLIENT_FEEDBACK_TAG_META[tag].badgeClass
                          : 'border-slate-700 bg-slate-800 text-slate-400'
                      }`}
                    >
                      {CLIENT_FEEDBACK_TAG_META[tag].label}
                    </button>
                  ))}
                </div>
              )}

              {replyTarget && (
                <div className="flex items-center justify-between rounded-lg bg-slate-800 px-2.5 py-1 text-[10px] font-semibold text-sky-300">
                  <span className="inline-flex items-center gap-1">
                    <CornerDownRight className="h-3 w-3" />
                    Membalas {replyTarget.authorName}
                  </span>
                  <button type="button" onClick={() => setReplyTarget(null)}>
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}

              <form onSubmit={handleSendComment} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder={
                    replyTarget
                      ? `Balas ${replyTarget.authorName}...`
                      : isClientViewer
                      ? 'Tulis Tanggapan Resmi Klien (otomatis dipin)...'
                      : 'Tulis komentar atau koordinasi...'
                  }
                  className="flex-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-white placeholder:text-slate-400"
                />
                <button
                  type="submit"
                  disabled={reacting || !commentText.trim()}
                  className="rounded-xl bg-blue-600 p-2 text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </form>
            </div>
          )}

          {/* Switcher Hari Reel */}
          {reels.length > 1 && (
            <div className="flex items-center justify-between border-t border-slate-800 pt-2 text-[10px] text-slate-400">
              <button
                type="button"
                disabled={safeReelIdx === 0}
                onClick={() => setReelIdx((r) => Math.max(0, r - 1))}
                className="hover:text-white disabled:opacity-30"
              >
                ← Reel Lebih Baru
              </button>
              <span>
                Reel {safeReelIdx + 1} dari {reels.length}
              </span>
              <button
                type="button"
                disabled={safeReelIdx >= reels.length - 1}
                onClick={() => setReelIdx((r) => Math.min(reels.length - 1, r + 1))}
                className="hover:text-white disabled:opacity-30"
              >
                Reel Sebelumnya →
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
