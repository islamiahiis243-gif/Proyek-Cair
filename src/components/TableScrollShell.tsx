import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeftRight } from 'lucide-react';

export type TablePageSizeOption = 25 | 50 | 100 | 'ALL';

const PAGE_SIZE_OPTIONS: Array<{ value: TablePageSizeOption; label: string }> = [
  { value: 25, label: '25' },
  { value: 50, label: '50' },
  { value: 100, label: '100' },
  { value: 'ALL', label: 'Semua' },
];

export interface UseTablePaginationResult<T> {
  page: number;
  setPage: React.Dispatch<React.SetStateAction<number>>;
  pageSize: TablePageSizeOption;
  setPageSize: (size: TablePageSizeOption) => void;
  totalRows: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  pagedRows: T[];
}

/**
 * Hook paginasi ringan untuk tabel transaksi besar (Mutasi Barang & Mutasi Dana).
 * - Kalkulasi saldo/stok tetap membaca 100% data di parent; hanya render DOM yang dipaginasi.
 * - Otomatis melompat ke halaman target bila ada deep-link `highlightId`.
 */
export function useTablePagination<T>(
  rows: T[],
  resetKey: string,
  defaultPageSize: TablePageSizeOption = 25,
  highlightId?: string | null,
  getId?: (row: T) => string
): UseTablePaginationResult<T> {
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSizeState] = useState<TablePageSizeOption>(defaultPageSize);
  const prevResetKeyRef = useRef<string>(resetKey);

  useEffect(() => {
    if (prevResetKeyRef.current !== resetKey) {
      prevResetKeyRef.current = resetKey;
      setPage(1);
    }
  }, [resetKey]);

  const totalRows = rows.length;
  const effectiveSize = pageSize === 'ALL' ? Math.max(1, totalRows) : pageSize;
  const totalPages = Math.max(1, Math.ceil(totalRows / effectiveSize));

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  useEffect(() => {
    if (!highlightId || !getId || pageSize === 'ALL') return;
    const idx = rows.findIndex((r) => getId(r) === highlightId);
    if (idx >= 0) {
      const targetPage = Math.floor(idx / effectiveSize) + 1;
      if (targetPage !== page) {
        setPage(targetPage);
      }
    }
  }, [highlightId, getId, rows, effectiveSize, pageSize, page]);

  const startIndex = pageSize === 'ALL' ? 0 : (page - 1) * effectiveSize;
  const endIndex = pageSize === 'ALL' ? totalRows : Math.min(totalRows, startIndex + effectiveSize);

  const pagedRows = useMemo(
    () => (pageSize === 'ALL' ? rows : rows.slice(startIndex, endIndex)),
    [rows, pageSize, startIndex, endIndex]
  );

  const setPageSize = (nextSize: TablePageSizeOption) => {
    setPageSizeState(nextSize);
    setPage(1);
  };

  return {
    page,
    setPage,
    pageSize,
    setPageSize,
    totalRows,
    totalPages,
    startIndex,
    endIndex,
    pagedRows,
  };
}

interface TableScrollShellProps<T> {
  pagination: UseTablePaginationResult<T>;
  itemLabel?: string;
  children: React.ReactNode;
}

/**
 * Pembungkus tabel dengan:
 * 1. Bilah paginasi cerdas (25 / 50 / 100 / Semua) di atas & bawah tabel.
 * 2. Slider horizontal bertema aplikasi tepat di ATAS tabel (tersinkron 2 arah dengan tabel).
 */
export function TableScrollShell<T>({
  pagination,
  itemLabel = 'baris',
  children,
}: TableScrollShellProps<T>) {
  const topScrollRef = useRef<HTMLDivElement | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const syncingRef = useRef<'top' | 'body' | null>(null);
  const [contentWidth, setContentWidth] = useState<number>(0);
  const [hasOverflow, setHasOverflow] = useState<boolean>(false);

  const {
    page,
    setPage,
    pageSize,
    setPageSize,
    totalRows,
    totalPages,
    startIndex,
    endIndex,
  } = pagination;

  useEffect(() => {
    const bodyEl = bodyScrollRef.current;
    if (!bodyEl) return;

    const measure = () => {
      const sw = bodyEl.scrollWidth;
      const cw = bodyEl.clientWidth;
      setContentWidth(sw);
      setHasOverflow(sw > cw + 2);
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(bodyEl);
    if (bodyEl.firstElementChild) {
      ro.observe(bodyEl.firstElementChild);
    }
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [page, pageSize, totalRows]);

  const handleTopScroll = () => {
    if (syncingRef.current === 'body') {
      syncingRef.current = null;
      return;
    }
    if (!topScrollRef.current || !bodyScrollRef.current) return;
    syncingRef.current = 'top';
    bodyScrollRef.current.scrollLeft = topScrollRef.current.scrollLeft;
    requestAnimationFrame(() => {
      if (syncingRef.current === 'top') syncingRef.current = null;
    });
  };

  const handleBodyScroll = () => {
    if (syncingRef.current === 'top') {
      syncingRef.current = null;
      return;
    }
    if (!topScrollRef.current || !bodyScrollRef.current) return;
    syncingRef.current = 'body';
    topScrollRef.current.scrollLeft = bodyScrollRef.current.scrollLeft;
    requestAnimationFrame(() => {
      if (syncingRef.current === 'body') syncingRef.current = null;
    });
  };

  const renderPaginationControls = (compactBottom = false) => (
    <div
      className={`flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 text-xs bg-slate-50/90 dark:bg-slate-900/95 ${
        compactBottom
          ? 'border-t border-slate-200 dark:border-slate-800'
          : 'border-b border-slate-200 dark:border-slate-800'
      }`}
    >
      <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300 font-medium">
        <span>
          {totalRows === 0
            ? `0 ${itemLabel}`
            : `Menampilkan ${startIndex + 1}–${endIndex} dari ${totalRows} ${itemLabel}`}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {!compactBottom && (
          <div className="inline-flex items-center gap-1 rounded-xl bg-slate-200/70 dark:bg-slate-800 p-0.5">
            <span className="px-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Tampil:
            </span>
            {PAGE_SIZE_OPTIONS.map((opt) => (
              <button
                key={String(opt.value)}
                type="button"
                onClick={() => setPageSize(opt.value)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                  pageSize === opt.value
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/80 dark:hover:bg-slate-700'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}

        {totalPages > 1 && (
          <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-1 py-0.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Halaman sebelumnya"
              className="p-1 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-2 font-mono text-[11px] font-bold text-slate-700 dark:text-slate-200">
              Hal {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              aria-label="Halaman berikutnya"
              className="p-1 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div>
      {renderPaginationControls(false)}

      {/* Slider Horizontal Atas (Sinkron 2 Arah dengan Tabel, Hanya Muncul Jika Lebar Tabel Melebihi Layar) */}
      {hasOverflow && (
        <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-100/80 dark:bg-slate-950/70 border-b border-slate-200/80 dark:border-slate-800">
          <ChevronsLeftRight className="w-3.5 h-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
          <div
            ref={topScrollRef}
            onScroll={handleTopScroll}
            className="flex-1 overflow-x-auto themed-scrollbar"
            aria-label="Geser tabel ke kiri atau kanan"
          >
            <div style={{ width: `${contentWidth}px`, height: '1px' }} />
          </div>
        </div>
      )}

      <div
        ref={bodyScrollRef}
        onScroll={handleBodyScroll}
        className="overflow-x-auto themed-scrollbar"
      >
        {children}
      </div>

      {totalRows > 10 && renderPaginationControls(true)}
    </div>
  );
}
