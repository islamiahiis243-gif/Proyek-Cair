import React, { useEffect, useState } from 'react';
import { ImageOff, Loader2, RefreshCw } from 'lucide-react';
import { getReceiptSignedUrl, isSignedUrlStillValid } from '../lib/receiptStorage';

const needsAsyncResolution = (rawUrl: string): boolean => {
  if (!rawUrl) return false;
  if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) return false;
  if (rawUrl.includes('/object/sign/receipts/') && isSignedUrlStillValid(rawUrl)) return false;
  if ((rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) && !rawUrl.includes('/receipts/')) {
    return false;
  }
  return true;
};

/**
 * Hook ringan untuk memastikan URL berkas di bucket privat `receipts` selalu memakai
 * Signed URL yang masih berlaku (otomatis memperbarui token jika sudah kedaluwarsa).
 */
export function useResolvedReceiptUrl(rawUrl?: string | null): {
  resolvedUrl: string;
  loading: boolean;
  refreshUrl: () => Promise<string>;
} {
  const clean = (rawUrl || '').trim();
  const [resolvedUrl, setResolvedUrl] = useState<string>(() =>
    !clean || needsAsyncResolution(clean) ? '' : clean
  );
  const [loading, setLoading] = useState<boolean>(() => Boolean(clean && needsAsyncResolution(clean)));

  useEffect(() => {
    let active = true;
    if (!clean) {
      setResolvedUrl('');
      setLoading(false);
      return;
    }
    if (!needsAsyncResolution(clean)) {
      setResolvedUrl(clean);
      setLoading(false);
      return;
    }
    setLoading(true);
    getReceiptSignedUrl(clean, 3600, false)
      .then((fresh) => {
        if (active) {
          setResolvedUrl(fresh || clean);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setResolvedUrl(clean);
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [clean]);

  const refreshUrl = async (): Promise<string> => {
    if (!clean) return '';
    setLoading(true);
    try {
      const fresh = await getReceiptSignedUrl(clean, 3600, true);
      const next = fresh || clean;
      setResolvedUrl(next);
      return next;
    } finally {
      setLoading(false);
    }
  };

  return { resolvedUrl, loading, refreshUrl };
}

interface SignedStorageImageProps
  extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src: string;
  fallbackClassName?: string;
}

/**
 * Komponen gambar tahan-kedaluwarsa untuk seluruh berkas bukti nota & media di Supabase Storage.
 * - Tidak pernah merender Signed URL yang sudah kedaluwarsa secara langsung.
 * - Jika `<img>` gagal dimuat, otomatis mencoba ulang sekali dengan `forceRefresh = true`.
 * - Jika tetap gagal (mis. offline), menampilkan fallback yang rapi dengan tombol muat ulang.
 */
export const SignedStorageImage: React.FC<SignedStorageImageProps> = ({
  src,
  alt,
  className,
  fallbackClassName,
  style,
  onClick,
  ...rest
}) => {
  const { resolvedUrl, loading, refreshUrl } = useResolvedReceiptUrl(src);
  const [retried, setRetried] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setRetried(false);
    setFailed(false);
  }, [src]);

  if (!src) return null;

  if (loading && !resolvedUrl) {
    return (
      <div
        className={
          fallbackClassName ||
          'w-full h-full flex flex-col items-center justify-center gap-1.5 text-slate-400 bg-slate-100/60 dark:bg-slate-900/60'
        }
      >
        <Loader2 className="w-5 h-5 animate-spin" />
        <span className="text-[10px] font-semibold">Memuat berkas...</span>
      </div>
    );
  }

  if (failed || !resolvedUrl) {
    return (
      <div
        className={
          fallbackClassName ||
          'w-full h-full flex flex-col items-center justify-center gap-1.5 p-2 text-center text-slate-500 dark:text-slate-400 bg-slate-100/70 dark:bg-slate-900/70'
        }
      >
        <ImageOff className="w-6 h-6 opacity-70" />
        <span className="text-[10px] font-semibold">Gambar gagal dimuat</span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setFailed(false);
            setRetried(false);
            void refreshUrl();
          }}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-[10px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
        >
          <RefreshCw className="w-2.5 h-2.5" />
          <span>Muat Ulang</span>
        </button>
      </div>
    );
  }

  return (
    <img
      {...rest}
      src={resolvedUrl}
      alt={alt}
      className={className}
      style={style}
      onClick={onClick}
      onError={() => {
        if (!retried) {
          setRetried(true);
          void refreshUrl().then((fresh) => {
            if (!fresh) setFailed(true);
          });
        } else {
          setFailed(true);
        }
      }}
    />
  );
};

interface SignedStorageLinkProps
  extends Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  href: string;
}

/**
 * Tautan aman untuk membuka berkas nota/PDF di tab baru dengan Signed URL terbaru.
 */
export const SignedStorageLink: React.FC<SignedStorageLinkProps> = ({
  href,
  children,
  onClick,
  ...rest
}) => {
  const { resolvedUrl, refreshUrl } = useResolvedReceiptUrl(href);

  return (
    <a
      {...rest}
      href={resolvedUrl || href}
      onClick={(e) => {
        onClick?.(e);
        const targetUrl = resolvedUrl || href;
        if (!targetUrl || needsAsyncResolution(targetUrl)) {
          e.preventDefault();
          void refreshUrl().then((fresh) => {
            if (fresh) window.open(fresh, '_blank', 'noopener,noreferrer');
          });
        }
      }}
    >
      {children}
    </a>
  );
};
