import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CloudRain,
  ExternalLink,
  FileText,
  MessageSquare,
  Pause,
  Play,
  Send,
  ThumbsUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { DailyReelGroup } from '../lib/projectMediaEngine';
import { getReceiptSignedUrl } from '../lib/receiptStorage';

interface DailyReelPlayerModalProps {
  reels: DailyReelGroup[];
  initialReelIndex: number;
  projectName: string;
  onClose: () => void;
  onReact: (
    mediaId: string,
    params: { addLike?: boolean; comment?: string }
  ) => Promise<{ success: boolean; message: string }>;
}

const PHOTO_SLIDE_MS = 5000;

export const DailyReelPlayerModal: React.FC<DailyReelPlayerModalProps> = ({
  reels,
  initialReelIndex,
  projectName,
  onClose,
  onReact,
}) => {
  const [reelIdx, setReelIdx] = useState(() =>
    Math.max(0, Math.min(reels.length - 1, initialReelIndex))
  );
  const [itemIdx, setItemIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(true);
  const [progress, setProgress] = useState(0);
  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [showComments, setShowComments] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [reacting, setReacting] = useState(false);

  const safeReelIdx = Math.max(0, Math.min(reels.length - 1, reelIdx));
  const currentReel = reels[safeReelIdx] || null;
  const currentItem = currentReel?.items[itemIdx] || null;
  const goNextRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (reelIdx !== safeReelIdx) setReelIdx(safeReelIdx);
  }, [reelIdx, safeReelIdx]);

  useEffect(() => {
    setItemIdx(0);
    setProgress(0);
  }, [reelIdx]);

  useEffect(() => {
    let active = true;
    setProgress(0);
    if (!currentItem) {
      setResolvedUrl('');
      return;
    }
    getReceiptSignedUrl(currentItem.media_url).then((url) => {
      if (active) setResolvedUrl(url || currentItem.media_url);
    });
    return () => {
      active = false;
    };
  }, [currentItem?.id, currentItem?.media_url]);

  const goNext = () => {
    if (!currentReel) return;
    if (itemIdx < currentReel.items.length - 1) {
      setItemIdx((i) => i + 1);
    } else if (reelIdx < reels.length - 1) {
      setReelIdx((r) => r + 1);
    } else {
      onClose();
    }
  };

  const goPrev = () => {
    if (itemIdx > 0) {
      setItemIdx((i) => i - 1);
    } else if (reelIdx > 0) {
      setReelIdx((r) => r - 1);
    }
  };

  goNextRef.current = goNext;

  // Auto-advance untuk Foto & PDF (Video menggunakan event onEnded / onTimeUpdate)
  useEffect(() => {
    if (!currentItem || paused || showComments || currentItem.media_type === 'VIDEO') return;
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
  }, [currentItem?.id, paused, showComments]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' && !showComments) goNext();
      else if (e.key === 'ArrowLeft' && !showComments) goPrev();
      else if (e.key === ' ' && !showComments) {
        e.preventDefault();
        setPaused((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [reelIdx, itemIdx, showComments]);

  if (!currentReel || !currentItem) return null;

  const handleLike = async () => {
    if (reacting) return;
    setReacting(true);
    await onReact(currentItem.id, { addLike: true });
    setReacting(false);
  };

  const handleSendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim() || reacting) return;
    setReacting(true);
    const res = await onReact(currentItem.id, { comment: commentText.trim() });
    setReacting(false);
    if (res.success) setCommentText('');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/95 p-0 sm:p-4">
      <div className="relative flex h-full w-full max-w-md flex-col overflow-hidden bg-slate-900 text-white shadow-2xl sm:h-[88vh] sm:max-h-[780px] sm:rounded-3xl sm:border sm:border-slate-700/80">
        {/* Progress Bars per Slide */}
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
        <div className="absolute inset-x-0 top-5 z-20 flex items-start justify-between gap-2 bg-gradient-to-b from-black/75 via-black/35 to-transparent px-4 pb-6 pt-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-bold">
              <span className="truncate">{projectName}</span>
              <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px]">
                {currentReel.date}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-white/85">
              {typeof currentReel.actualCumPct === 'number' && (
                <span className="rounded-md bg-emerald-500/80 px-1.5 py-0.5 font-bold text-white">
                  Kurva S: {currentReel.actualCumPct.toFixed(1)}%
                  {typeof currentReel.plannedCumPct === 'number'
                    ? ` / ${currentReel.plannedCumPct.toFixed(1)}%`
                    : ''}
                </span>
              )}
              {currentReel.rainDelayMinutes > 0 && (
                <span className="inline-flex items-center gap-0.5 rounded-md bg-sky-500/80 px-1.5 py-0.5 font-bold">
                  <CloudRain className="h-3 w-3" />
                  Hujan {currentReel.rainDelayMinutes} mnt
                </span>
              )}
              {currentItem.wbs_code && (
                <span className="rounded-md bg-blue-600/80 px-1.5 py-0.5 font-mono font-bold">
                  {currentItem.wbs_code}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1">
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
          {currentItem.media_type === 'PHOTO' && (
            <img
              src={resolvedUrl || currentItem.media_url}
              alt={currentItem.caption || 'Foto progres proyek'}
              className="max-h-full max-w-full object-contain"
            />
          )}

          {currentItem.media_type === 'VIDEO' && (
            <video
              key={currentItem.id}
              src={resolvedUrl || currentItem.media_url}
              autoPlay
              playsInline
              muted={muted}
              controls={paused}
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                if (v.duration > 0) setProgress((v.currentTime / v.duration) * 100);
              }}
              onEnded={goNext}
              className="max-h-full max-w-full object-contain"
            />
          )}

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
            className="absolute inset-y-20 left-0 z-10 w-1/4 cursor-pointer opacity-0 hover:opacity-100 flex items-center justify-start pl-2"
          >
            <span className="rounded-full bg-black/45 p-1.5">
              <ChevronLeft className="h-5 w-5" />
            </span>
          </button>
          <button
            type="button"
            onClick={goNext}
            aria-label="Berikutnya"
            className="absolute inset-y-20 right-0 z-10 w-1/4 cursor-pointer opacity-0 hover:opacity-100 flex items-center justify-end pr-2"
          >
            <span className="rounded-full bg-black/45 p-1.5">
              <ChevronRight className="h-5 w-5" />
            </span>
          </button>

          {/* Watermark Halus */}
          <div className="pointer-events-none absolute right-3 top-20 z-10 rounded-md bg-black/35 px-2 py-0.5 text-[9px] font-semibold tracking-wide text-white/75">
            Didokumentasikan via Proyek Cair
          </div>
        </div>

        {/* Footer Caption & Interaksi 2-Arah (Kontraktor & Klien) */}
        <div className="z-20 border-t border-slate-800 bg-slate-900/95 px-4 py-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-white">
                {currentItem.caption || 'Dokumentasi progres lapangan'}
              </p>
              <p className="mt-0.5 text-[10px] text-slate-400">
                {currentItem.area_zona ? `${currentItem.area_zona} · ` : ''}
                Diunggah oleh {currentItem.created_by_name || 'Tim Lapangan'} · {itemIdx + 1}/
                {currentReel.items.length}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={reacting}
                onClick={handleLike}
                className="inline-flex items-center gap-1 rounded-xl bg-white/10 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-600/80"
                title="Beri apresiasi"
              >
                <ThumbsUp className="h-3.5 w-3.5" />
                <span>{currentItem.likes_count || 0}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowComments((v) => !v)}
                className="inline-flex items-center gap-1 rounded-xl bg-white/10 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-blue-600/80"
                title="Catatan & Tanggapan"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span>{currentItem.client_notes?.length || 0}</span>
              </button>
            </div>
          </div>

          {/* Panel Komentar / Catatan Klien */}
          {showComments && (
            <div className="mt-3 space-y-2 border-t border-slate-800 pt-2.5">
              <div className="max-h-32 space-y-1.5 overflow-y-auto">
                {(currentItem.client_notes || []).length === 0 ? (
                  <p className="text-[11px] text-slate-400">
                    Belum ada catatan. Kirim apresiasi atau masukan untuk tim lapangan.
                  </p>
                ) : (
                  currentItem.client_notes.map((c) => (
                    <div key={c.id} className="rounded-lg bg-slate-800/80 px-2.5 py-1.5 text-[11px]">
                      <span className="font-bold text-blue-300">{c.author_name}</span>{' '}
                      <span className="text-[10px] text-slate-400">({c.role})</span>
                      <p className="mt-0.5 text-slate-200">{c.text}</p>
                    </div>
                  ))
                )}
              </div>
              <form onSubmit={handleSendComment} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Tulis catatan / apresiasi..."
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
            <div className="mt-2.5 flex items-center justify-between border-t border-slate-800 pt-2 text-[10px] text-slate-400">
              <button
                type="button"
                disabled={reelIdx === 0}
                onClick={() => setReelIdx((r) => Math.max(0, r - 1))}
                className="hover:text-white disabled:opacity-30"
              >
                ← Hari Lebih Baru
              </button>
              <span>
                Reel {reelIdx + 1} dari {reels.length} hari
              </span>
              <button
                type="button"
                disabled={reelIdx >= reels.length - 1}
                onClick={() => setReelIdx((r) => Math.min(reels.length - 1, r + 1))}
                className="hover:text-white disabled:opacity-30"
              >
                Hari Sebelumnya →
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
