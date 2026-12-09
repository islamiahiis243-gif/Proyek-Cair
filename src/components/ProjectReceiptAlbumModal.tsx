import { CurrencyInput } from './CurrencyInput';
import { getLocalDateIso } from '../lib/dailyProgressEngine';
import {
  areEntitiesEquivalent,
  deduplicateEntities,
  resolveCanonicalEntity,
} from '../lib/entityDeduplication';
import { EntityDuplicateGuardHint } from './EntityDuplicateGuardHint';
import React, { useState, useMemo, useCallback } from 'react';
import {
  X,
  Images,
  Search,
  Building2,
  Calendar,
  Receipt,
  FileText,
  ExternalLink,
  PackageCheck,
  Eye,
  CheckCircle2,
  Paperclip,
  ZoomIn,
  ZoomOut,
  RotateCw,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  FileEdit,
  Ban,
  ArrowRight,
  Camera,
  Upload,
  Sparkles,
  Download,
  Loader2,
  ArrowLeft,
  Check,
  PenLine,
  ChevronDown,
  ChevronUp,
  Unlink2,
  GitMerge,
  Plus,
} from 'lucide-react';
import { useSmartGesture } from '../hooks/useSmartGesture';
import { ProjectReceiptAlbumItem, MutasiBarang, MutasiKas, UserProfile, ReceiptScope } from '../types';
import { formatDateTime, formatRoleLabel } from '../lib/formatters';
import {
  supersedeProjectReceipt,
  voidProjectReceipt,
  uploadReceiptFile,
  mergeProjectReceipts,
  unlinkReceiptFromTransaction,
  createProjectReceipt,
  computeFileSha256,
  findDuplicateReceiptMatch,
} from '../lib/receiptStorage';
import { SignedStorageImage, SignedStorageLink } from './SignedStorageImage';
import { evaluateBatchReceiptBundle } from '../lib/massActionEngine';
import { generateReceiptBundlePDF } from '../lib/receiptBundlePdf';
import { useApp } from '../context/AppContext';

interface ProjectReceiptAlbumModalProps {
  isOpen: boolean;
  onClose: () => void;
  albumItems: ProjectReceiptAlbumItem[];
  currentUser: UserProfile;
  projectId?: string;
  mode?: 'modal' | 'page';
  onOpenReceiptViewer?: (mutation: MutasiBarang, related: MutasiBarang[]) => void;
  onOpenCashReceiptViewer?: (
    cash: MutasiKas,
    relatedCash: MutasiKas[],
    relatedStock: MutasiBarang[],
    scope?: ReceiptScope
  ) => void;
  onSelectForLinking?: (receipt: ProjectReceiptAlbumItem) => void;
  onDataChanged?: () => Promise<void> | void;
  hideCashDetails?: boolean;
}

export const ProjectReceiptAlbumModal: React.FC<ProjectReceiptAlbumModalProps> = ({
  isOpen,
  onClose,
  albumItems,
  currentUser,
  projectId = '',
  mode = 'modal',
  onOpenReceiptViewer,
  onOpenCashReceiptViewer,
  onSelectForLinking,
  onDataChanged,
  hideCashDetails = false,
}) => {
  const { tenantBranding, activeRole, rolePermissions } = useApp();
  const canManageReceiptFiles = rolePermissions.canIssue && !hideCashDetails;
  const canVoidReceipt = (rolePermissions.canApprove || rolePermissions.canIssue) && !hideCashDetails;
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'ALL' | 'ACTIVE' | 'HAS_FILE' | 'HISTORY'>('ACTIVE');
  const [scopeFilter, setScopeFilter] = useState<'ALL' | ReceiptScope>('ALL');
  const [selectedAlbumIds, setSelectedAlbumIds] = useState<string[]>([]);
  const [isExportingBundle, setIsExportingBundle] = useState<boolean>(false);
  const [expandedLinkItemIds, setExpandedLinkItemIds] = useState<Record<string, boolean>>({});
  const [expandedLinkFilterByCard, setExpandedLinkFilterByCard] = useState<
    Record<string, 'ALL' | 'ACTIVE' | 'ARCHIVED'>
  >({});
  const [unlinkingTxId, setUnlinkingTxId] = useState<string | null>(null);
  const [isMergeModalOpen, setIsMergeModalOpen] = useState<boolean>(false);
  const [mergeTargetId, setMergeTargetId] = useState<string>('');
  const [mergeReason, setMergeReason] = useState<string>(
    'Digabung ke 1 Nota Induk untuk mencegah duplikasi berkas'
  );
  const [isSubmittingMerge, setIsSubmittingMerge] = useState<boolean>(false);

  // State Kartu Q/A Tambah Nota / Kuitansi Baru ke Album (3 Kartu Interaktif)
  const [isAddModalOpen, setIsAddModalOpen] = useState<boolean>(false);
  const [addStep, setAddStep] = useState<1 | 2 | 3>(1);
  const [addScope, setAddScope] = useState<ReceiptScope>('BELANJA_BARANG');
  const [addReceiptNo, setAddReceiptNo] = useState<string>('');
  const [addStoreName, setAddStoreName] = useState<string>('');
  const [addStoreContact, setAddStoreContact] = useState<string>('');
  const [addReceiptDate, setAddReceiptDate] = useState<string>(() => getLocalDateIso());
  const [addPhysicalTotal, setAddPhysicalTotal] = useState<string>('');
  const [addNotes, setAddNotes] = useState<string>('');
  const [addFiles, setAddFiles] = useState<File[]>([]);
  const [addFilePreviews, setAddFilePreviews] = useState<string[]>([]);
  const [addFileHashes, setAddFileHashes] = useState<string[]>([]);
  const [addDismissedDupId, setAddDismissedDupId] = useState<string | null>(null);
  const [isSubmittingAdd, setIsSubmittingAdd] = useState<boolean>(false);

  // State Pratinjau Membesar (HD Zoomable Inspect ala Mobile)
  const [inspectingItem, setInspectingItem] = useState<ProjectReceiptAlbumItem | null>(null);
  const [inspectingPageIndex, setInspectingPageIndex] = useState<number>(0);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [rotation, setRotation] = useState<number>(0);

  // State Carousel Thumbnail per Kartu
  const [cardPageIndices, setCardPageIndices] = useState<Record<string, number>>({});

  // State Dialog Aksi GANTI NOTA (Supersede) — 3 Kartu Q/A Besar
  const [replacingReceipt, setReplacingReceipt] = useState<ProjectReceiptAlbumItem | null>(null);
  const [replaceStep, setReplaceStep] = useState<1 | 2 | 3>(1);
  const [replacePresets, setReplacePresets] = useState<string[]>(['Foto nota sebelumnya kurang jelas']);
  const [replaceShowCustom, setReplaceShowCustom] = useState<boolean>(false);
  const [replaceReason, setReplaceReason] = useState<string>('');
  const [replaceReceiptNo, setReplaceReceiptNo] = useState<string>('');
  const [replaceStoreName, setReplaceStoreName] = useState<string>('');
  const [replaceStoreContact, setReplaceStoreContact] = useState<string>('');
  const [replaceReceiptDate, setReplaceReceiptDate] = useState<string>('');
  const [replacePhysicalTotal, setReplacePhysicalTotal] = useState<string>('');
  const [replaceFiles, setReplaceFiles] = useState<File[]>([]);
  const [replaceFilePreviews, setReplaceFilePreviews] = useState<string[]>([]);
  const [isSubmittingReplace, setIsSubmittingReplace] = useState<boolean>(false);

  // State Dialog Aksi BATAL NOTA (Void) — 2 Kartu Q/A Besar
  const [voidingReceipt, setVoidingReceipt] = useState<ProjectReceiptAlbumItem | null>(null);
  const [voidStep, setVoidStep] = useState<1 | 2>(1);
  const [voidPresets, setVoidPresets] = useState<string[]>(['Transaksi pembelian batal atau retur penuh']);
  const [voidShowCustom, setVoidShowCustom] = useState<boolean>(false);
  const [voidReason, setVoidReason] = useState<string>('');
  const [isSubmittingVoid, setIsSubmittingVoid] = useState<boolean>(false);

  // State Feedback Notifikasi
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  const visibleAlbumItems = useMemo(() => {
    if (!hideCashDetails) return albumItems;
    return albumItems
      .filter((item) => item.receiptScope !== 'KAS_OPERASIONAL')
      .map((item) => ({
        ...item,
        storeName: 'Pemasok Rekanan Proyek',
        storeContact: undefined
      }));
  }, [albumItems, hideCashDetails]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return visibleAlbumItems.filter((item) => {
      const itemScope: ReceiptScope = item.receiptScope || 'BELANJA_BARANG';
      if (!hideCashDetails && scopeFilter !== 'ALL' && itemScope !== scopeFilter) return false;

      const matchSearch =
        !q ||
        item.storeName.toLowerCase().includes(q) ||
        item.receiptNo.toLowerCase().includes(q) ||
        (item.receiptDate && item.receiptDate.toLowerCase().includes(q)) ||
        item.sampleItemNames.some((n) => n.toLowerCase().includes(q));

      const hasFile = item.attachmentUrls && item.attachmentUrls.length > 0;
      const isArchived = Boolean(item.is_batal || item.is_ganti || item.status_verifikasi === 'BATAL' || item.status_verifikasi === 'DIGANTI');

      if (activeTab === 'ACTIVE' && isArchived) return false;
      if (activeTab === 'HAS_FILE' && (!hasFile || isArchived)) return false;
      if (activeTab === 'HISTORY' && !isArchived) return false;

      return matchSearch;
    });
  }, [visibleAlbumItems, searchQuery, activeTab, scopeFilter, hideCashDetails]);

  // Navigasi lembar foto thumbnail di kartu
  const handleCardPageChange = (itemId: string, direction: 'prev' | 'next', totalPages: number, e: React.MouseEvent) => {
    e.stopPropagation();
    setCardPageIndices((prev) => {
      const current = prev[itemId] || 0;
      const next = direction === 'next' ? (current + 1) % totalPages : (current - 1 + totalPages) % totalPages;
      return { ...prev, [itemId]: next };
    });
  };

  // Buka inspeksi foto membesar
  const handleOpenInspect = (item: ProjectReceiptAlbumItem, initialPage = 0) => {
    setInspectingItem(item);
    setInspectingPageIndex(initialPage);
    setZoomLevel(1);
    setRotation(0);
  };

  // Smart-Gesture: Usap lembar nota pada inspeksi foto
  const handleInspectPrev = useCallback(() => {
    if (!inspectingItem || inspectingItem.attachmentUrls.length <= 1) return;
    setInspectingPageIndex((prev) =>
      prev > 0 ? prev - 1 : inspectingItem.attachmentUrls.length - 1
    );
    setZoomLevel(1);
    setRotation(0);
  }, [inspectingItem]);

  const handleInspectNext = useCallback(() => {
    if (!inspectingItem || inspectingItem.attachmentUrls.length <= 1) return;
    setInspectingPageIndex((prev) =>
      prev < inspectingItem.attachmentUrls.length - 1 ? prev + 1 : 0
    );
    setZoomLevel(1);
    setRotation(0);
  }, [inspectingItem]);

  const { gestureProps: inspectGestureProps } = useSmartGesture({
    threshold: 40,
    enableMouseDrag: false,
    onSwipeLeft: handleInspectNext,
    onSwipeRight: handleInspectPrev
  });

  const suggestedAlbumStores = useMemo(() => {
    return deduplicateEntities(
      albumItems
        .map((item) => item.storeName)
        .filter((v) => v && v !== 'Pemasok Rekanan Proyek'),
      'store',
      { limit: 8 }
    );
  }, [albumItems]);

  const composedReplaceReason = useMemo(() => {
    const parts = [...replacePresets];
    if (replaceShowCustom && replaceReason.trim()) parts.push(replaceReason.trim());
    return parts.join('; ').trim();
  }, [replacePresets, replaceShowCustom, replaceReason]);

  const composedVoidReason = useMemo(() => {
    const parts = [...voidPresets];
    if (voidShowCustom && voidReason.trim()) parts.push(voidReason.trim());
    return parts.join('; ').trim();
  }, [voidPresets, voidShowCustom, voidReason]);

  // Buka Kartu Q/A Ganti Nota
  const handleOpenReplaceModal = (item: ProjectReceiptAlbumItem, e: React.MouseEvent) => {
    e.stopPropagation();
    setReplacingReceipt(item);
    setReplaceStep(1);
    setReplacePresets(['Foto nota sebelumnya kurang jelas']);
    setReplaceShowCustom(false);
    setReplaceReason('');
    setReplaceReceiptNo(item.receiptNo !== 'Tanpa No. Seri' ? item.receiptNo : '');
    setReplaceStoreName(item.storeName);
    setReplaceStoreContact(item.storeContact || '');
    setReplaceReceiptDate(item.receiptDate ? item.receiptDate.slice(0, 10) : getLocalDateIso());
    setReplacePhysicalTotal(item.totalPhysicalAmount > 0 ? item.totalPhysicalAmount.toString() : '');
    setReplaceFiles([]);
    setReplaceFilePreviews([]);
    setFeedbackError(null);
  };

  // Buka Kartu Q/A Batal Nota
  const handleOpenVoidModal = (item: ProjectReceiptAlbumItem, e: React.MouseEvent) => {
    e.stopPropagation();
    setVoidingReceipt(item);
    setVoidStep(1);
    setVoidPresets(['Transaksi pembelian batal atau retur penuh']);
    setVoidShowCustom(false);
    setVoidReason('');
    setFeedbackError(null);
  };

  // Handle pilih berkas pengganti
  const handleSelectReplaceFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    const files = Array.from(e.target.files);
    setReplaceFiles((prev) => [...prev, ...files].slice(0, 5));

    files.forEach((file) => {
      if (file.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onloadend = () => {
          setReplaceFilePreviews((prev) => [...prev, reader.result as string].slice(0, 5));
        };
        reader.readAsDataURL(file);
      } else if (file.type === 'application/pdf') {
        setReplaceFilePreviews((prev) => [...prev, 'PDF_PREVIEW'].slice(0, 5));
      }
    });
  };

  // Eksekusi GANTI NOTA (Supersede)
  const handleSubmitReplace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replacingReceipt) return;

    if (!composedReplaceReason) {
      setFeedbackError('Pilih minimal satu alasan penggantian nota untuk jejak audit sah.');
      return;
    }
    if (!replaceStoreName.trim()) {
      setFeedbackError('Nama toko suplier wajib diisi.');
      return;
    }

    try {
      setIsSubmittingReplace(true);
      setFeedbackError(null);

      // Upload berkas baru jika ada yang dipilih + hitung SHA-256 untuk cegah duplikasi
      let uploadedUrls: string[] = [];
      let replaceFileHashes: string[] = [];
      if (replaceFiles.length > 0) {
        const computedHashes = await Promise.all(replaceFiles.map((f) => computeFileSha256(f)));
        replaceFileHashes = computedHashes.filter(Boolean);
        for (const file of replaceFiles) {
          const url = await uploadReceiptFile(file, projectId, replaceReceiptNo || 'nota');
          uploadedUrls.push(url);
        }
      } else {
        // Pertahankan berkas & hash lama jika hanya mengoreksi data teks
        uploadedUrls = replacingReceipt.attachmentUrls || [];
        replaceFileHashes = replacingReceipt.fileHashes || [];
      }

      const oldId = replacingReceipt.receiptId || replacingReceipt.id;
      const targetMutationIds = (replacingReceipt.rawMutations || []).map((m) => m.id);
      const targetCashIds = (replacingReceipt.rawCashMutations || []).map((c) => c.id);
      const result = await supersedeProjectReceipt(
        oldId,
        {
          project_id: projectId,
          reference_no: replaceReceiptNo.trim() || 'Tanpa No. Seri',
          nama_toko: replaceStoreName.trim(),
          toko_kontak: replaceStoreContact.trim() || undefined,
          tanggal_nota: replaceReceiptDate || getLocalDateIso(),
          total_nota_fisik: Number(replacePhysicalTotal) || replacingReceipt.totalPhysicalAmount,
          lampiran_nota_urls: uploadedUrls,
          file_hashes: replaceFileHashes,
          receipt_scope: replacingReceipt.receiptScope || 'BELANJA_BARANG',
          status_verifikasi: 'TERCATAT'
        },
        composedReplaceReason,
        currentUser,
        targetMutationIds,
        targetCashIds
      );

      if (result) {
        setFeedbackNotice(`Nota berhasil diganti dengan No. ${result.reference_no}. Seluruh item mutasi telah otomatis dialihkan ke nota baru.`);
        setReplacingReceipt(null);
        if (onDataChanged) await onDataChanged();
      } else {
        setFeedbackError('Gagal memproses penggantian nota di database.');
      }
    } catch (err: any) {
      console.error('Error saat mengganti nota:', err);
      setFeedbackError(err.message || 'Terjadi kesalahan sistem.');
    } finally {
      setIsSubmittingReplace(false);
    }
  };

  // Eksekusi BATAL NOTA (Void)
  const handleSubmitVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidingReceipt) return;

    if (!composedVoidReason) {
      setFeedbackError('Pilih minimal satu alasan pembatalan nota untuk kepatuhan audit.');
      return;
    }

    try {
      setIsSubmittingVoid(true);
      setFeedbackError(null);

      const targetId = voidingReceipt.receiptId || voidingReceipt.id;
      const targetMutationIds = (voidingReceipt.rawMutations || []).map((m) => m.id);
      const targetCashIds = (voidingReceipt.rawCashMutations || []).map((c) => c.id);
      const success = await voidProjectReceipt(
        targetId,
        composedVoidReason,
        currentUser,
        targetMutationIds,
        targetCashIds
      );

      if (success) {
        setFeedbackNotice(`Nota No. ${voidingReceipt.receiptNo} berhasil dibatalkan. Tautan mutasi barang terkait telah dikembalikan ke status NOTA MENYUSUL.`);
        setVoidingReceipt(null);
        if (onDataChanged) await onDataChanged();
      } else {
        setFeedbackError('Gagal membatalkan nota di database.');
      }
    } catch (err: any) {
      console.error('Error saat membatalkan nota:', err);
      setFeedbackError(err.message || 'Terjadi kesalahan sistem.');
    } finally {
      setIsSubmittingVoid(false);
    }
  };

  if (!isOpen) return null;

  const isPageMode = mode === 'page';
  const mergeableCandidates = visibleAlbumItems.filter(
    (it) =>
      selectedAlbumIds.includes(it.id) &&
      Boolean(it.receiptId) &&
      !it.is_batal &&
      !it.is_ganti &&
      it.status_verifikasi !== 'BATAL' &&
      it.status_verifikasi !== 'DIGANTI'
  );

  const handleUnlinkSingleTx = async (kind: 'STOCK' | 'CASH', txId: string, receiptNo: string) => {
    setUnlinkingTxId(txId);
    setFeedbackError(null);
    try {
      const ok = await unlinkReceiptFromTransaction(kind, txId);
      if (ok) {
        setFeedbackNotice(`Tautan transaksi berhasil dilepas dari nota ${receiptNo}.`);
        if (onDataChanged) await onDataChanged();
      } else {
        setFeedbackError('Gagal melepas tautan transaksi.');
      }
    } finally {
      setUnlinkingTxId(null);
    }
  };

  const handleOpenAddModal = () => {
    setIsAddModalOpen(true);
    setAddStep(1);
    setAddScope('BELANJA_BARANG');
    setAddReceiptNo('');
    setAddStoreName('');
    setAddStoreContact('');
    setAddReceiptDate(getLocalDateIso());
    setAddPhysicalTotal('');
    setAddNotes('');
    setAddFiles([]);
    setAddFilePreviews((prev) => {
      prev.forEach((u) => {
        if (u.startsWith('blob:')) URL.revokeObjectURL(u);
      });
      return [];
    });
    setAddFileHashes([]);
    setAddDismissedDupId(null);
    setFeedbackError(null);
  };

  const handleSelectAddFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    const files = Array.from(e.target.files);
    const combined = [...addFiles, ...files].slice(0, 5);
    setAddFiles(combined);

    const previews = combined.map((file) =>
      file.type.startsWith('image/') ? URL.createObjectURL(file) : ''
    );
    setAddFilePreviews((prev) => {
      prev.forEach((u) => {
        if (u.startsWith('blob:')) URL.revokeObjectURL(u);
      });
      return previews;
    });

    const hashes = await Promise.all(combined.map((f) => computeFileSha256(f)));
    setAddFileHashes(hashes.filter(Boolean));
  };

  const addDuplicateMatch = useMemo(() => {
    if (!isAddModalOpen) return null;
    const m = findDuplicateReceiptMatch(visibleAlbumItems, {
      fileHashes: addFileHashes,
      referenceNo: addReceiptNo,
      storeName: addStoreName,
    });
    if (!m || m.item.id === addDismissedDupId) return null;
    return m;
  }, [isAddModalOpen, visibleAlbumItems, addFileHashes, addReceiptNo, addStoreName, addDismissedDupId]);

  const handleConfirmAdd = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isSubmittingAdd || !projectId) return;
    setIsSubmittingAdd(true);
    setFeedbackError(null);
    try {
      const uploadedUrls: string[] = [];
      for (const file of addFiles) {
        const url = await uploadReceiptFile(file, projectId, addReceiptNo.trim() || 'nota');
        if (url) uploadedUrls.push(url);
      }

      const canonicalStore = addStoreName.trim()
        ? resolveCanonicalEntity(addStoreName, suggestedAlbumStores, 'store').value
        : '';

      const created = await createProjectReceipt(
        {
          project_id: projectId,
          reference_no: addReceiptNo.trim(),
          nama_toko: canonicalStore,
          toko_kontak: addStoreContact.trim() || undefined,
          tanggal_nota: addReceiptDate || getLocalDateIso(),
          total_nota_fisik: parseFloat(addPhysicalTotal.replace(/\D/g, '')) || 0,
          lampiran_nota_urls: uploadedUrls,
          file_hashes: addFileHashes,
          notes: addNotes.trim() || undefined,
          receipt_scope: addScope,
          status_verifikasi: 'TERCATAT',
          created_by: currentUser?.id,
          created_by_name: currentUser?.name || formatRoleLabel(activeRole),
        },
        currentUser?.name || formatRoleLabel(activeRole)
      );

      if (created) {
        setFeedbackNotice(
          `Nota/kuitansi "${created.reference_no}" (${created.nama_toko}) berhasil ditambahkan ke Album.`
        );
        setIsAddModalOpen(false);
        setActiveTab('ACTIVE');
        if (onDataChanged) await onDataChanged();
      } else {
        setFeedbackError('Gagal menyimpan nota baru ke database.');
      }
    } catch (err: any) {
      setFeedbackError(err?.message || 'Gagal mengunggah atau menyimpan nota baru.');
    } finally {
      setIsSubmittingAdd(false);
    }
  };

  const handleConfirmMerge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mergeTargetId || mergeableCandidates.length < 2) return;
    setIsSubmittingMerge(true);
    setFeedbackError(null);
    try {
      const sourceIds = mergeableCandidates
        .map((c) => c.receiptId!)
        .filter((id) => id && id !== mergeTargetId);
      const ok = await mergeProjectReceipts(
        mergeTargetId,
        sourceIds,
        mergeReason.trim() || 'Digabung ke 1 Nota Induk',
        currentUser
      );
      if (ok) {
        const target = mergeableCandidates.find((c) => c.receiptId === mergeTargetId);
        setFeedbackNotice(
          `${mergeableCandidates.length} nota berhasil digabungkan ke Nota Induk "${target?.receiptNo || ''}". Seluruh transaksi tetap aman & tertaut.`
        );
        setIsMergeModalOpen(false);
        setSelectedAlbumIds([]);
        if (onDataChanged) await onDataChanged();
      } else {
        setFeedbackError('Gagal menggabungkan nota. Pastikan koneksi database aktif.');
      }
    } finally {
      setIsSubmittingMerge(false);
    }
  };

  return (
    <div
      className={
        isPageMode
          ? 'w-full space-y-4'
          : 'fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 bg-slate-950/80 animate-in fade-in duration-200'
      }
    >
      <div
        className={
          isPageMode
            ? 'w-full bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden'
            : 'relative w-full max-w-6xl max-h-[94vh] bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden'
        }
      >
        {/* Header Modal */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-800/60">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-100 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 flex items-center justify-center shrink-0 shadow-inner">
              <Images className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                  Album Nota &amp; Kuitansi Resmi Proyek
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800">
                  {visibleAlbumItems.filter((i) => !i.is_batal && !i.is_ganti).length} Aktif · {visibleAlbumItems.length} Total
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                1 berkas induk untuk banyak baris Mutasi Barang &amp; Mutasi Dana — klik rincian terhubung untuk cek baris aktif, batal, maupun ganti.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {canManageReceiptFiles && Boolean(projectId) && (
              <button
                type="button"
                onClick={handleOpenAddModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-xs transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Tambah</span>
              </button>
            )}
            {!isPageMode && (
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>

        {/* Notifikasi Umpan Balik */}
        {feedbackNotice && (
          <div className="px-5 py-2.5 bg-emerald-50 dark:bg-emerald-950/60 border-b border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-800 dark:text-emerald-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>{feedbackNotice}</span>
            </div>
            <button type="button" onClick={() => setFeedbackNotice(null)} className="text-emerald-600 hover:text-emerald-800 cursor-pointer">✕</button>
          </div>
        )}

        {/* Toolbar Pencarian, Filter Cakupan & Tab */}
        <div className="p-3.5 sm:p-4 border-b border-slate-200/80 dark:border-slate-800 space-y-2.5 bg-white dark:bg-slate-900">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari nama toko, nomor faktur/kuitansi, atau uraian transaksi..."
                className="w-full pl-9 pr-4 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 shrink-0">
              {[
                { id: 'ALL', label: `Semua (${visibleAlbumItems.length})` },
                { id: 'ACTIVE', label: `Aktif (${visibleAlbumItems.filter((i) => !i.is_batal && !i.is_ganti).length})` },
                { id: 'HAS_FILE', label: `Ada Berkas (${visibleAlbumItems.filter((i) => i.attachmentUrls.length > 0 && !i.is_batal && !i.is_ganti).length})` },
                { id: 'HISTORY', label: `Riwayat Batal/Ganti (${visibleAlbumItems.filter((i) => i.is_batal || i.is_ganti).length})` }
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id as any)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                    activeTab === tab.id
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {!hideCashDetails && (
            <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
              <span className="text-slate-500 dark:text-slate-400 font-semibold mr-1">Sumber Berkas:</span>
              {(
                [
                  { id: 'ALL', label: 'Semua Sumber' },
                  { id: 'BELANJA_BARANG', label: 'Nota Belanja' },
                  { id: 'KAS_OPERASIONAL', label: 'Kuitansi Kas' },
                  { id: 'TERPADU', label: 'Terpadu (Barang & Kas)' },
                ] as const
              ).map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => setScopeFilter(sc.id)}
                  className={`px-2.5 py-1 rounded-full font-bold border transition-colors cursor-pointer ${
                    scopeFilter === sc.id
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {sc.label}
                </button>
              ))}
            </div>
          )}

          {/* Bilah Bundel PDF Nota Terpilih (Prioritas 3B — Patuh POV) */}
          {(() => {
            const activeFiltered = filteredItems.filter(
              (it) =>
                !it.is_batal &&
                !it.is_ganti &&
                it.status_verifikasi !== 'BATAL' &&
                it.status_verifikasi !== 'DIGANTI'
            );
            const selectedIdSet = new Set(selectedAlbumIds);
            const bundleEval = evaluateBatchReceiptBundle(
              visibleAlbumItems.filter((it) => selectedIdSet.has(it.id)),
              hideCashDetails
            );
            const allActiveChecked =
              activeFiltered.length > 0 && activeFiltered.every((it) => selectedIdSet.has(it.id));

            return (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer text-[11px] font-bold text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={allActiveChecked}
                    disabled={activeFiltered.length === 0}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedAlbumIds(activeFiltered.map((it) => it.id));
                      } else {
                        setSelectedAlbumIds([]);
                      }
                    }}
                    className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                  />
                  <span>Pilih Semua Nota Aktif ({activeFiltered.length})</span>
                </label>

                {bundleEval.selectedCount > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                      {bundleEval.eligibleItems.length} nota · {bundleEval.totalAttachmentCount} lampiran
                    </span>
                    <button
                      type="button"
                      disabled={!bundleEval.canExportPdf || isExportingBundle}
                      onClick={async () => {
                        setIsExportingBundle(true);
                        setFeedbackError(null);
                        try {
                          await generateReceiptBundlePDF(bundleEval.eligibleItems, {
                            projectName: tenantBranding?.projectName,
                            contractorName: tenantBranding?.contractorName,
                            clientName: tenantBranding?.clientName,
                            hideCashDetails,
                            printedBy: currentUser?.name,
                          });
                          setFeedbackNotice(
                            `Bundel PDF (${bundleEval.eligibleItems.length} nota terpilih) berhasil diunduh.`
                          );
                          setSelectedAlbumIds([]);
                        } catch (err: any) {
                          setFeedbackError(err?.message || 'Gagal membuat bundel PDF nota.');
                        } finally {
                          setIsExportingBundle(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-[11px] font-extrabold shadow-xs cursor-pointer transition-colors"
                    >
                      {isExportingBundle ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isExportingBundle
                          ? 'Menyusun PDF...'
                          : `Unduh Bundel PDF (${bundleEval.eligibleItems.length} Nota)`}
                      </span>
                    </button>
                    {canManageReceiptFiles && mergeableCandidates.length >= 2 && (
                      <button
                        type="button"
                        onClick={() => {
                          setMergeTargetId(mergeableCandidates[0]?.receiptId || '');
                          setMergeReason('Digabung ke 1 Nota Induk untuk mencegah duplikasi berkas');
                          setIsMergeModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-extrabold shadow-xs cursor-pointer transition-colors"
                      >
                        <GitMerge className="w-3.5 h-3.5" />
                        <span>Gabungkan {mergeableCandidates.length} Nota Jadi 1 Induk</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedAlbumIds([])}
                      className="px-2 py-1.5 rounded-lg text-[11px] font-bold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                    >
                      Batal
                    </button>
                  </div>
                )}
              </div>
            );
          })()}
        </div>

        {/* Isi Galeri Album Nota (Responsive Grid & Mobile Touch Friendly) */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          {filteredItems.length === 0 ? (
            <div className="py-20 text-center space-y-3">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center">
                <Images className="w-7 h-7" />
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                Belum ada nota yang sesuai dengan kriteria penyaringan ini.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredItems.map((item) => {
                const urls = item.attachmentUrls || [];
                const pageCount = urls.length;
                const activeCardPage = cardPageIndices[item.id] || 0;
                const currentUrl = pageCount > 0 ? (urls[activeCardPage] || urls[0]) : '';
                const isPdf = currentUrl.toLowerCase().includes('.pdf') || currentUrl.startsWith('data:application/pdf');
                const isVoid = Boolean(item.is_batal || item.status_verifikasi === 'BATAL');
                const isReplaced = Boolean(item.is_ganti || item.status_verifikasi === 'DIGANTI');
                const isCardSelected = selectedAlbumIds.includes(item.id);

                return (
                  <div
                    key={item.id}
                    className={`group rounded-2xl border transition-all duration-200 p-4 flex flex-col justify-between space-y-3.5 relative overflow-hidden ${
                      isCardSelected
                        ? 'bg-indigo-50/40 dark:bg-indigo-950/30 border-indigo-500 ring-2 ring-indigo-500/30'
                        : isVoid
                        ? 'bg-rose-50/20 dark:bg-rose-950/15 border-rose-200 dark:border-rose-900/60 opacity-80'
                        : isReplaced
                        ? 'bg-amber-50/20 dark:bg-amber-950/15 border-amber-200 dark:border-amber-900/60 opacity-80'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-indigo-500/80 hover:shadow-xl'
                    }`}
                  >
                    {/* Checkbox Pilih Nota untuk Bundel PDF (hanya nota aktif) */}
                    {!isVoid && !isReplaced && (
                      <label
                        className="absolute top-3 right-3 z-10 inline-flex items-center justify-center p-1 rounded-lg bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 shadow-xs cursor-pointer"
                        title="Pilih nota ini untuk digabung ke Bundel PDF"
                      >
                        <input
                          type="checkbox"
                          aria-label={`Pilih nota ${item.receiptNo}`}
                          checked={isCardSelected}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedAlbumIds((prev) =>
                                prev.includes(item.id) ? prev : [...prev, item.id]
                              );
                            } else {
                              setSelectedAlbumIds((prev) => prev.filter((id) => id !== item.id));
                            }
                          }}
                          className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                        />
                      </label>
                    )}
                    {/* Badge Status Audit */}
                    {isVoid && (
                      <div className="absolute top-0 right-0 bg-rose-600 text-white text-[9px] font-black uppercase px-3 py-1 rounded-bl-xl shadow-xs flex items-center gap-1 z-10">
                        <Ban className="w-3 h-3" />
                        <span>BATAL</span>
                      </div>
                    )}
                    {isReplaced && (
                      <div className="absolute top-0 right-0 bg-amber-600 text-white text-[9px] font-black uppercase px-3 py-1 rounded-bl-xl shadow-xs flex items-center gap-1 z-10">
                        <FileEdit className="w-3 h-3" />
                        <span>DIGANTI</span>
                      </div>
                    )}

                    <div className="space-y-3">
                      {/* Header Toko & Nomor Faktur */}
                      <div className="flex items-start justify-between gap-2 pr-12">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-indigo-600 dark:text-indigo-400">
                            <Building2 className="w-3.5 h-3.5 shrink-0" />
                            <span className="text-xs font-black truncate">{item.storeName}</span>
                          </div>
                          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white mt-0.5 truncate" title={item.receiptNo}>
                            {item.receiptNo}
                          </h3>
                          {!hideCashDetails && (
                            <div className="flex items-center gap-1.5 flex-wrap mt-1">
                              {item.receiptScope === 'TERPADU' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-200 dark:border-emerald-800">
                                  ✓ Terbayar Kas
                                </span>
                              ) : item.receiptScope === 'KAS_OPERASIONAL' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-200 dark:bg-blue-950/50 dark:text-blue-200 dark:border-blue-800">
                                  Kuitansi Kas
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
                                  Nota Belanja
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Frame Thumbnail Berkas dengan Gesture Carousel Lembar */}
                      <div
                        onClick={() => pageCount > 0 && handleOpenInspect(item, activeCardPage)}
                        className={`h-40 rounded-xl border overflow-hidden relative flex items-center justify-center transition-all select-none ${
                          pageCount > 0
                            ? 'cursor-pointer border-slate-200 dark:border-slate-700 bg-slate-950/5 dark:bg-black/40 group-hover:ring-2 group-hover:ring-indigo-500/40'
                            : 'border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/40'
                        }`}
                      >
                        {pageCount > 0 ? (
                          isPdf ? (
                            <div className="flex flex-col items-center justify-center gap-1.5 p-3 text-rose-600 dark:text-rose-400 w-full h-full">
                              <FileText className="w-10 h-10" />
                              <span className="text-[10px] font-black px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-950 text-rose-900 dark:text-rose-100 border border-rose-200 dark:border-rose-800">
                                Berkas PDF
                              </span>
                              <span className="text-[9px] text-slate-400">Klik untuk melihat</span>
                            </div>
                          ) : (
                            <SignedStorageImage
                              src={currentUrl}
                              alt={item.receiptNo}
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                            />
                          )
                        ) : (
                          <div className="flex flex-col items-center justify-center gap-1.5 p-3 text-slate-400">
                            <Receipt className="w-10 h-10 stroke-[1.5]" />
                            <span className="text-[10px] font-semibold">Belum Ada Foto Nota</span>
                          </div>
                        )}

                        {/* Navigasi Swipe / Tombol Carousel Halaman */}
                        {pageCount > 1 && (
                          <div className="absolute inset-x-1.5 inset-y-0 flex items-center justify-between pointer-events-none">
                            <button
                              type="button"
                              onClick={(e) => handleCardPageChange(item.id, 'prev', pageCount, e)}
                              className="w-6 h-6 rounded-full bg-slate-900/75 hover:bg-slate-900 text-white flex items-center justify-center pointer-events-auto backdrop-blur-xs transition-transform active:scale-95 cursor-pointer shadow-md"
                              title="Lembar Sebelumnya"
                            >
                              <ChevronLeft className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => handleCardPageChange(item.id, 'next', pageCount, e)}
                              className="w-6 h-6 rounded-full bg-slate-900/75 hover:bg-slate-900 text-white flex items-center justify-center pointer-events-auto backdrop-blur-xs transition-transform active:scale-95 cursor-pointer shadow-md"
                              title="Lembar Selanjutnya"
                            >
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}

                        {/* Indikator Halaman (Mobile Style Dots & Pill) */}
                        {pageCount > 0 && (
                          <span className="absolute bottom-2 right-2 text-[9px] font-black px-2 py-0.5 rounded-lg bg-slate-950/80 text-white backdrop-blur-xs flex items-center gap-1 shadow-md">
                            <Paperclip className="w-2.5 h-2.5" />
                            <span>{activeCardPage + 1} / {pageCount} Lembar</span>
                          </span>
                        )}

                        {/* Overlay Hover: Klik Memperbesar */}
                        {pageCount > 0 && (
                          <div className="absolute inset-0 bg-indigo-950/0 group-hover:bg-indigo-950/25 transition-colors flex items-center justify-center pointer-events-none">
                            <span className="opacity-0 group-hover:opacity-100 transition-opacity px-2.5 py-1 rounded-lg bg-slate-900/85 text-white text-[10px] font-bold backdrop-blur-xs flex items-center gap-1 shadow-md">
                              <Eye className="w-3 h-3" />
                              <span>Klik Memperbesar</span>
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Rincian Nominal & Tanggal */}
                      <div className="space-y-1.5 pt-1 text-xs">
                        <div className="flex items-center justify-between text-slate-600 dark:text-slate-300 font-mono">
                          <span className="text-[11px] text-slate-500 flex items-center gap-1">
                            <Calendar className="w-3.5 h-3.5" />
                            <span>{item.receiptDate ? formatDateTime(item.receiptDate).split(',')[0] : '-'}</span>
                          </span>
                          {!hideCashDetails && (
                            <span className="font-extrabold text-slate-900 dark:text-white">
                              Rp {item.totalPhysicalAmount.toLocaleString('id-ID')}
                            </span>
                          )}
                        </div>

                        {(() => {
                          const allStock = [...(item.rawMutations || []), ...(item.archivedMutations || [])];
                          const allCash = hideCashDetails
                            ? []
                            : [...(item.rawCashMutations || []), ...(item.archivedCashMutations || [])];
                          const isArchStock = (m: MutasiBarang) =>
                            Boolean(m.is_batal || m.is_ganti || m.status_dokumen === 'BATAL' || m.status_dokumen === 'DIGANTI');
                          const isArchCash = (c: MutasiKas) =>
                            Boolean(c.is_batal || c.is_ganti || c.status_dokumen === 'BATAL' || c.status_dokumen === 'DIGANTI');
                          const activeStock = allStock.filter((m) => !isArchStock(m));
                          const archivedStock = allStock.filter(isArchStock);
                          const activeCash = allCash.filter((c) => !isArchCash(c));
                          const archivedCash = allCash.filter(isArchCash);
                          const activeCount = activeStock.length + activeCash.length;
                          const archivedCount = archivedStock.length + archivedCash.length;
                          const totalLinks = activeCount + archivedCount;
                          const isExpanded = Boolean(expandedLinkItemIds[item.id]);
                          const linkFilter = expandedLinkFilterByCard[item.id] || 'ALL';

                          if (totalLinks === 0 && item.sampleItemNames.length === 0) return null;

                          return (
                            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 overflow-hidden">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedLinkItemIds((prev) => ({
                                    ...prev,
                                    [item.id]: !prev[item.id],
                                  }));
                                }}
                                className="w-full p-2 text-left flex items-center justify-between gap-2 hover:bg-slate-100/80 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                              >
                                <div className="min-w-0 flex-1 text-[10px] text-slate-700 dark:text-slate-200">
                                  <div className="flex flex-wrap items-center gap-1.5 font-bold">
                                    <span>Terhubung ({totalLinks}):</span>
                                    <span className="text-emerald-700 dark:text-emerald-300">{activeCount} Aktif</span>
                                    {archivedCount > 0 && (
                                      <span className="text-amber-700 dark:text-amber-300">· {archivedCount} Batal/Ganti</span>
                                    )}
                                  </div>
                                  {item.sampleItemNames.length > 0 && (
                                    <div className="text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                      {item.sampleItemNames.join(', ')}
                                    </div>
                                  )}
                                </div>
                                <span className="shrink-0 inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[10px] font-bold text-indigo-600 dark:text-indigo-300">
                                  <span>{isExpanded ? 'Tutup' : 'Rincian'}</span>
                                  {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                                </span>
                              </button>

                              {isExpanded && (
                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  className="px-2.5 pb-2.5 pt-1.5 border-t border-slate-200/70 dark:border-slate-700/70 space-y-2 bg-white/70 dark:bg-slate-900/60"
                                >
                                  <div className="flex flex-wrap items-center gap-1 text-[10px]">
                                    {(
                                      [
                                        { id: 'ALL', label: `Semua (${totalLinks})` },
                                        { id: 'ACTIVE', label: `Aktif (${activeCount})` },
                                        { id: 'ARCHIVED', label: `Batal/Ganti (${archivedCount})` },
                                      ] as const
                                    ).map((pill) => (
                                      <button
                                        key={pill.id}
                                        type="button"
                                        onClick={() =>
                                          setExpandedLinkFilterByCard((prev) => ({
                                            ...prev,
                                            [item.id]: pill.id,
                                          }))
                                        }
                                        className={`px-2 py-0.5 rounded-full font-bold cursor-pointer transition-colors ${
                                          linkFilter === pill.id
                                            ? 'bg-indigo-600 text-white'
                                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                                        }`}
                                      >
                                        {pill.label}
                                      </button>
                                    ))}
                                  </div>

                                  <div className="max-h-48 overflow-y-auto space-y-1.5 pr-0.5">
                                    {allStock
                                      .filter((m) =>
                                        linkFilter === 'ACTIVE'
                                          ? !isArchStock(m)
                                          : linkFilter === 'ARCHIVED'
                                          ? isArchStock(m)
                                          : true
                                      )
                                      .map((m) => {
                                        const isBatal = Boolean(m.is_batal || m.status_dokumen === 'BATAL');
                                        const isGanti = Boolean(m.is_ganti || m.status_dokumen === 'DIGANTI');
                                        return (
                                          <div
                                            key={m.id}
                                            className={`rounded-lg border px-2 py-1.5 text-[10px] flex items-start justify-between gap-2 ${
                                              isBatal || isGanti
                                                ? 'border-amber-200/80 bg-amber-50/40 dark:border-amber-900/50 dark:bg-amber-950/20 opacity-80'
                                                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
                                            }`}
                                          >
                                            <div className="min-w-0 flex-1">
                                              <div className="flex flex-wrap items-center gap-1">
                                                <span className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 font-bold text-slate-700 dark:text-slate-200">
                                                  Barang {m.jenis}
                                                </span>
                                                <span
                                                  className={`px-1.5 py-0.2 rounded font-bold ${
                                                    isBatal
                                                      ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-200'
                                                      : isGanti
                                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-200'
                                                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200'
                                                  }`}
                                                >
                                                  {isBatal ? 'Batal' : isGanti ? 'Diganti' : 'Aktif'}
                                                </span>
                                              </div>
                                              <div className="font-bold text-slate-800 dark:text-slate-100 truncate mt-0.5">
                                                {m.nama_barang} ({Number(m.jumlah || 0).toLocaleString('id-ID')} {m.satuan})
                                              </div>
                                              <div className="text-slate-500 dark:text-slate-400">
                                                {m.tanggal ? formatDateTime(m.tanggal).split(',')[0] : '-'}
                                              </div>
                                            </div>
                                            {canManageReceiptFiles && !isBatal && !isGanti && m.receipt_id && (
                                              <button
                                                type="button"
                                                disabled={unlinkingTxId === m.id}
                                                onClick={() => handleUnlinkSingleTx('STOCK', m.id, item.receiptNo)}
                                                title="Lepas tautan baris ini dari nota induk"
                                                className="shrink-0 inline-flex items-center gap-1 px-1.5 py-1 rounded bg-slate-100 hover:bg-rose-100 dark:bg-slate-800 dark:hover:bg-rose-950/60 text-slate-600 hover:text-rose-700 dark:text-slate-300 dark:hover:text-rose-300 font-semibold cursor-pointer"
                                              >
                                                <Unlink2 className="w-3 h-3" />
                                                <span>Lepas</span>
                                              </button>
                                            )}
                                          </div>
                                        );
                                      })}

                                    {allCash
                                      .filter((c) =>
                                        linkFilter === 'ACTIVE'
                                          ? !isArchCash(c)
                                          : linkFilter === 'ARCHIVED'
                                          ? isArchCash(c)
                                          : true
                                      )
                                      .map((c) => {
                                        const isBatal = Boolean(c.is_batal || c.status_dokumen === 'BATAL');
                                        const isGanti = Boolean(c.is_ganti || c.status_dokumen === 'DIGANTI');
                                        return (
                                          <div
                                            key={c.id}
                                            className={`rounded-lg border px-2 py-1.5 text-[10px] flex items-start justify-between gap-2 ${
                                              isBatal || isGanti
                                                ? 'border-amber-200/80 bg-amber-50/40 dark:border-amber-900/50 dark:bg-amber-950/20 opacity-80'
                                                : 'border-blue-200/80 dark:border-blue-900/60 bg-blue-50/30 dark:bg-blue-950/20'
                                            }`}
                                          >
                                            <div className="min-w-0 flex-1">
                                              <div className="flex flex-wrap items-center gap-1">
                                                <span className="px-1.5 py-0.2 rounded bg-blue-100 dark:bg-blue-950/80 font-bold text-blue-800 dark:text-blue-200">
                                                  Kas {c.jenis}
                                                </span>
                                                <span
                                                  className={`px-1.5 py-0.2 rounded font-bold ${
                                                    isBatal
                                                      ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-200'
                                                      : isGanti
                                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-200'
                                                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200'
                                                  }`}
                                                >
                                                  {isBatal ? 'Batal' : isGanti ? 'Diganti' : 'Aktif'}
                                                </span>
                                              </div>
                                              <div className="font-bold text-slate-800 dark:text-slate-100 truncate mt-0.5">
                                                {c.untuk_apa}
                                              </div>
                                              <div className="text-slate-500 dark:text-slate-400 font-mono">
                                                Rp {Number(c.jumlah_rp || 0).toLocaleString('id-ID')} · {c.tanggal ? formatDateTime(c.tanggal).split(',')[0] : '-'}
                                              </div>
                                            </div>
                                            {canManageReceiptFiles && !isBatal && !isGanti && c.receipt_id && (
                                              <button
                                                type="button"
                                                disabled={unlinkingTxId === c.id}
                                                onClick={() => handleUnlinkSingleTx('CASH', c.id, item.receiptNo)}
                                                title="Lepas tautan transaksi kas ini dari kuitansi induk"
                                                className="shrink-0 inline-flex items-center gap-1 px-1.5 py-1 rounded bg-slate-100 hover:bg-rose-100 dark:bg-slate-800 dark:hover:bg-rose-950/60 text-slate-600 hover:text-rose-700 dark:text-slate-300 dark:hover:text-rose-300 font-semibold cursor-pointer"
                                              >
                                                <Unlink2 className="w-3 h-3" />
                                                <span>Lepas</span>
                                              </button>
                                            )}
                                          </div>
                                        );
                                      })}

                                    {allStock.filter((m) =>
                                      linkFilter === 'ACTIVE'
                                        ? !isArchStock(m)
                                        : linkFilter === 'ARCHIVED'
                                        ? isArchStock(m)
                                        : true
                                    ).length === 0 &&
                                      allCash.filter((c) =>
                                        linkFilter === 'ACTIVE'
                                          ? !isArchCash(c)
                                          : linkFilter === 'ARCHIVED'
                                          ? isArchCash(c)
                                          : true
                                      ).length === 0 && (
                                        <div className="py-2 text-center text-[10px] text-slate-400">
                                          Tidak ada baris pada filter ini.
                                        </div>
                                      )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {item.alasan_batal_ganti && (
                          <div className="p-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-[10px] text-amber-800 dark:text-amber-200">
                            <b>Jejak Audit:</b> {item.alasan_batal_ganti}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Tombol Aksi Lengkap (Tautkan / Ganti / Batal) */}
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                      <div className="flex items-center gap-2">
                        {onSelectForLinking && !isVoid && !isReplaced && (
                          <button
                            type="button"
                            onClick={() => onSelectForLinking(item)}
                            className="flex-1 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-colors cursor-pointer flex items-center justify-center gap-1.5 shadow-xs"
                          >
                            <PackageCheck className="w-3.5 h-3.5" />
                            <span>Pilih Nota Ini</span>
                          </button>
                        )}

                        {pageCount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!hideCashDetails && onOpenCashReceiptViewer && (item.rawCashMutations?.length || 0) > 0) {
                                onOpenCashReceiptViewer(
                                  item.rawCashMutations![0],
                                  item.rawCashMutations!,
                                  item.rawMutations || [],
                                  item.receiptScope
                                );
                              } else if (onOpenReceiptViewer && item.rawMutations.length > 0) {
                                onOpenReceiptViewer(item.rawMutations[0], item.rawMutations);
                              } else {
                                handleOpenInspect(item, activeCardPage);
                              }
                            }}
                            className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1"
                            title="Inspeksi Foto Besar"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Periksa</span>
                          </button>
                        )}
                      </div>

                      {/* Tombol Koreksi CRU: Ganti & Batal (Hanya untuk nota aktif & peran berwenang) */}
                      {(canManageReceiptFiles || canVoidReceipt) && !isVoid && !isReplaced && (
                        <div className="flex items-center gap-2 pt-1 border-t border-slate-100 dark:border-slate-800/60 text-[11px]">
                          {canManageReceiptFiles && (
                            <button
                              type="button"
                              onClick={(e) => handleOpenReplaceModal(item, e)}
                              className="flex-1 py-1 px-2 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-300 font-bold transition-colors cursor-pointer flex items-center justify-center gap-1 border border-amber-200 dark:border-amber-800"
                              title="Ganti berkas foto buram atau koreksi no faktur nota ini"
                            >
                              <FileEdit className="w-3 h-3" />
                              <span>Ganti Nota</span>
                            </button>
                          )}

                          {canVoidReceipt && (
                            <button
                              type="button"
                              onClick={(e) => handleOpenVoidModal(item, e)}
                              className="py-1 px-2.5 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 text-rose-800 dark:text-rose-300 font-bold transition-colors cursor-pointer flex items-center justify-center gap-1 border border-rose-200 dark:border-rose-800"
                              title="Batalkan nota sah jika transaksi batal"
                            >
                              <Ban className="w-3 h-3" />
                              <span>Batal</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Modal */}
        {!isPageMode && (
          <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-800/60 flex items-center justify-between text-xs">
            <div className="text-slate-500 dark:text-slate-400 text-[11px]">
              💡 1 berkas induk di Album dapat dirujuk banyak baris Mutasi Barang &amp; Mutasi Dana tanpa duplikasi.
            </div>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 font-bold transition-colors cursor-pointer"
            >
              Tutup Album
            </button>
          </div>
        )}
      </div>

      {/* =========================================================================
          MODAL INSPEKSI RESOLUSI BESAR (Zoom, Pan, Swipe Antar Lembar)
      ========================================================================= */}
      {inspectingItem && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-3 sm:p-5 bg-slate-950/85 animate-in fade-in duration-200">
          <div className="relative w-full max-w-5xl max-h-[92vh] bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-800/60">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 flex items-center justify-center font-bold">
                  <Eye className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      {inspectingItem.storeName}
                    </h3>
                    <span className="font-mono text-xs px-2 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 font-extrabold">
                      No. {inspectingItem.receiptNo}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {!hideCashDetails ? `Total Nota: Rp ${inspectingItem.totalPhysicalAmount.toLocaleString('id-ID')} · ` : ''}
                    Lembar {inspectingPageIndex + 1} dari {inspectingItem.attachmentUrls.length}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setInspectingItem(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body Inspeksi */}
            <div className="flex-1 overflow-hidden flex flex-col bg-slate-950">
              {/* Toolbar Zoom */}
              <div className="px-4 py-2 bg-slate-900/90 border-b border-slate-800 flex items-center justify-between text-xs text-white">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setZoomLevel((z) => Math.min(3, +(z + 0.25).toFixed(2)))}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                    <span>Perbesar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoomLevel((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                    <span>Perkecil</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRotation((r) => (r + 90) % 360)}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>Putar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setZoomLevel(1);
                      setRotation(0);
                    }}
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer"
                    title="Atur Ulang Ukuran"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-mono text-xs text-slate-400 ml-1">{Math.round(zoomLevel * 100)}%</span>
                </div>

                {inspectingItem.attachmentUrls[inspectingPageIndex] && (
                  <SignedStorageLink
                    href={inspectingItem.attachmentUrls[inspectingPageIndex]}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-indigo-400 hover:underline flex items-center gap-1"
                  >
                    <span>Buka Resolusi Asli</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </SignedStorageLink>
                )}
              </div>

              {/* Viewport Gambar dengan Smart-Gesture Touch Swipe */}
              <div
                {...inspectGestureProps}
                className="flex-1 overflow-auto flex items-center justify-center p-4 touch-pan-y relative select-none"
              >
                {(() => {
                  const url = inspectingItem.attachmentUrls[inspectingPageIndex];
                  const isPdf = url?.toLowerCase().includes('.pdf') || url?.startsWith('data:application/pdf');

                  if (!url) {
                    return <div className="text-slate-400 text-xs">Belum ada foto nota.</div>;
                  }

                  if (isPdf) {
                    return (
                      <div className="w-full h-full flex flex-col items-center justify-center gap-3 bg-white dark:bg-slate-900 rounded-xl p-6">
                        <FileText className="w-16 h-16 text-rose-500" />
                        <span className="text-sm font-bold text-slate-800 dark:text-white">Dokumen Nota Resmi (PDF)</span>
                        <SignedStorageLink
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-colors inline-flex items-center gap-1.5"
                        >
                          <ExternalLink className="w-4 h-4" />
                          <span>Buka Berkas PDF Lengkap</span>
                        </SignedStorageLink>
                      </div>
                    );
                  }

                  return (
                    <div className="transition-transform duration-150 ease-out origin-center flex items-center justify-center">
                      <SignedStorageImage
                        src={url}
                        alt="Nota Fisik"
                        style={{
                          transform: `scale(${zoomLevel}) rotate(${rotation}deg)`,
                          maxHeight: '68vh',
                          maxWidth: '100%',
                          objectFit: 'contain'
                        }}
                        className="rounded shadow-2xl select-none"
                      />
                    </div>
                  );
                })()}
              </div>

              {/* Pagination Lembar Jika Multi Halaman */}
              {inspectingItem.attachmentUrls.length > 1 && (
                <div className="p-3 bg-slate-900/90 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 px-4">
                  <span className="text-[10px] text-slate-400 inline-flex items-center gap-1">
                    <Sparkles className="w-3 h-3 text-cyan-400" />
                    <span>Smart-Gesture: Usap layar ‹ › untuk membalik lembar nota</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    {inspectingItem.attachmentUrls.map((_, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setInspectingPageIndex(idx);
                          setZoomLevel(1);
                          setRotation(0);
                        }}
                        className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                          inspectingPageIndex === idx
                            ? 'bg-indigo-600 text-white shadow-xs'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        Lembar #{idx + 1}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          KARTU Q/A GANTI NOTA (3 KARTU BESAR: ALASAN TOGGLE -> DATA BARU -> YA/TIDAK)
      ========================================================================= */}
      {replacingReceipt && (
        <div className="fixed inset-0 z-70 flex items-center justify-center p-3 sm:p-5 bg-slate-950/85 backdrop-blur-xs">
          <div className="relative w-full max-w-3xl max-h-[92vh] bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-amber-50/80 dark:bg-amber-950/40">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-amber-500 text-white flex items-center justify-center shadow-sm">
                  <FileEdit className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                      Ganti Berkas / Identitas Nota Resmi
                    </h3>
                    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-900 dark:bg-amber-900/60 dark:text-amber-200">
                      {formatRoleLabel(activeRole)}
                    </span>
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Kartu {replaceStep} dari 3 — Seluruh {replacingReceipt.linkedMutationsCount} mutasi terkait otomatis dialihkan ke nota baru
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReplacingReceipt(null)}
                className="p-2 rounded-2xl text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 px-6 pt-4">
              {([1, 2, 3] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setReplaceStep(s)}
                  className={`h-2.5 rounded-full transition-colors cursor-pointer ${
                    s <= replaceStep ? 'bg-amber-500' : 'bg-slate-200 dark:bg-slate-800'
                  }`}
                />
              ))}
            </div>

            <form onSubmit={handleSubmitReplace} className="flex flex-1 min-h-0 flex-col">
              <div className="flex-1 overflow-y-auto p-6 space-y-5">
                {feedbackError && (
                  <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-sm font-semibold text-rose-800 dark:text-rose-200 flex items-center gap-2">
                    <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
                    <span>{feedbackError}</span>
                  </div>
                )}

                {replaceStep === 1 && (
                  <div className="space-y-4">
                    <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                      Mengapa Nota No. {replacingReceipt.receiptNo} perlu diganti?
                    </h4>
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                      Klik satu atau lebih alasan di bawah untuk jejak audit penggantian sah.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {[
                        'Foto nota sebelumnya kurang jelas',
                        'Perbaikan nomor seri faktur dari toko',
                        'Koreksi nama toko atau tanggal nota',
                        'Penyesuaian total fisik nota dari suplier',
                      ].map((preset) => {
                        const active = replacePresets.includes(preset);
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() =>
                              setReplacePresets((prev) =>
                                prev.includes(preset) ? prev.filter((x) => x !== preset) : [...prev, preset]
                              )
                            }
                            className={`rounded-2xl border-2 p-4 text-left text-sm font-bold transition-all cursor-pointer ${
                              active
                                ? 'border-amber-500 bg-amber-50 text-amber-950 dark:bg-amber-950/50 dark:text-amber-100'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-amber-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                            }`}
                          >
                            {active ? '✓ ' : '+ '}
                            {preset}
                          </button>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={() => setReplaceShowCustom((v) => !v)}
                      className={`inline-flex items-center gap-2 rounded-xl border-2 px-4 py-2.5 text-sm font-bold cursor-pointer ${
                        replaceShowCustom
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-900 dark:bg-indigo-950/40 dark:text-indigo-100'
                          : 'border-dashed border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <PenLine className="w-4 h-4" />
                      <span>{replaceShowCustom ? 'Sembunyikan Alasan Manual' : 'Tulis Alasan Tambahan'}</span>
                    </button>

                    {replaceShowCustom && (
                      <input
                        type="text"
                        value={replaceReason}
                        onChange={(e) => setReplaceReason(e.target.value)}
                        placeholder="Tulis keterangan tambahan..."
                        className="w-full px-4 py-3 text-base rounded-2xl border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                      />
                    )}
                  </div>
                )}

                {replaceStep === 2 && (
                  <div className="space-y-5">
                    <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                      Bagaimana identitas dan berkas nota penggantinya?
                    </h4>

                    {suggestedAlbumStores.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-xs font-bold text-slate-600 dark:text-slate-300">
                          Pilih Cepat Toko Terdaftar (Toggle):
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {suggestedAlbumStores.map((st) => {
                            const active = areEntitiesEquivalent(replaceStoreName, st, 'store');
                            return (
                              <button
                                key={st}
                                type="button"
                                onClick={() => setReplaceStoreName(active ? '' : st)}
                                className={`rounded-xl border px-3 py-1.5 text-xs font-bold cursor-pointer ${
                                  active
                                    ? 'border-amber-600 bg-amber-600 text-white'
                                    : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                                }`}
                              >
                                {st}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-1">
                          Nama Toko / Suplier *
                        </label>
                        <input
                          type="text"
                          required
                          value={replaceStoreName}
                          onChange={(e) => setReplaceStoreName(e.target.value)}
                          onBlur={() => {
                            if (replaceStoreName.trim()) {
                              setReplaceStoreName(
                                resolveCanonicalEntity(replaceStoreName, suggestedAlbumStores, 'store').value
                              );
                            }
                          }}
                          className="w-full px-4 py-3 text-base font-semibold rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                        />
                        <EntityDuplicateGuardHint
                          value={replaceStoreName}
                          existingPool={suggestedAlbumStores}
                          kind="store"
                          entityNoun="nama toko"
                          onSelectCanonical={(canonical) => setReplaceStoreName(canonical)}
                        />
                      </div>

                      <div>
                        <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-1">
                          Nomor Nota / Faktur *
                        </label>
                        <input
                          type="text"
                          required
                          value={replaceReceiptNo}
                          onChange={(e) => setReplaceReceiptNo(e.target.value)}
                          className="w-full px-4 py-3 text-base font-mono font-extrabold rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                        />
                      </div>

                      <div>
                        <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-1">
                          Tanggal Nota
                        </label>
                        <input
                          type="date"
                          value={replaceReceiptDate}
                          onChange={(e) => setReplaceReceiptDate(e.target.value)}
                          className="w-full px-4 py-3 text-base font-semibold rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                        />
                      </div>

                      <div>
                        <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-1">
                          Total Fisik Bon (Rp)
                        </label>
                        <CurrencyInput
                          value={replacePhysicalTotal ? Number(replacePhysicalTotal) : null}
                          onChange={(val) => setReplacePhysicalTotal(val ? String(val) : '')}
                          placeholder="Contoh: 280.000"
                          inputClassName="px-4 py-3 text-base font-bold"
                        />
                      </div>
                    </div>

                    <div className="space-y-2 pt-1">
                      <label className="block text-sm font-bold text-slate-800 dark:text-slate-200">
                        Foto Bon / Pindai PDF Pengganti (Opsional bila hanya revisi teks — maks. 5 lembar):
                      </label>
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="inline-flex items-center gap-2 px-4 py-3 rounded-2xl border-2 border-dashed border-amber-400 bg-amber-50/50 dark:bg-amber-950/20 text-amber-800 dark:text-amber-300 text-sm font-bold cursor-pointer hover:bg-amber-100">
                          <Camera className="w-5 h-5" />
                          <span>Pilih Foto / PDF Baru</span>
                          <input
                            type="file"
                            accept="image/*,application/pdf"
                            multiple
                            onChange={handleSelectReplaceFiles}
                            className="hidden"
                          />
                        </label>
                        <span className="text-sm text-slate-600 dark:text-slate-300">
                          {replaceFiles.length > 0
                            ? `${replaceFiles.length} berkas baru siap diunggah`
                            : 'Otomatis mempertahankan foto lama bila tidak diganti'}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {replaceStep === 3 && (
                  <div className="space-y-4">
                    <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                      Apakah Anda yakin menerapkan penggantian nota resmi ini?
                    </h4>
                    <div className="rounded-2xl border-2 border-amber-200 bg-amber-50/60 p-5 space-y-2 dark:border-amber-800 dark:bg-amber-950/30">
                      <div className="text-lg font-extrabold text-slate-900 dark:text-white">
                        {replaceStoreName} · No. {replaceReceiptNo || 'Tanpa No. Seri'}
                      </div>
                      <div className="text-sm font-bold text-amber-900 dark:text-amber-200">
                        Tanggal: {replaceReceiptDate} · Total Fisik: Rp{' '}
                        {(Number(replacePhysicalTotal) || replacingReceipt.totalPhysicalAmount).toLocaleString('id-ID')}
                      </div>
                      <div className="text-sm text-slate-700 dark:text-slate-300">
                        Alasan Audit: {composedReplaceReason}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() =>
                    replaceStep === 1 ? setReplacingReceipt(null) : setReplaceStep((s) => (s - 1) as 1 | 2 | 3)
                  }
                  disabled={isSubmittingReplace}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-bold rounded-2xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>{replaceStep === 1 ? 'Tidak, Tutup' : 'Kembali'}</span>
                </button>

                {replaceStep < 3 ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (replaceStep === 1 && !composedReplaceReason) {
                        setFeedbackError('Pilih minimal satu alasan penggantian.');
                        return;
                      }
                      if (replaceStep === 2 && !replaceStoreName.trim()) {
                        setFeedbackError('Nama toko wajib diisi.');
                        return;
                      }
                      setFeedbackError(null);
                      setReplaceStep((s) => (s + 1) as 1 | 2 | 3);
                    }}
                    className="inline-flex items-center gap-2 px-6 py-3 text-sm font-extrabold rounded-2xl bg-amber-600 hover:bg-amber-700 text-white shadow-md cursor-pointer"
                  >
                    <span>Lanjut</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={isSubmittingReplace}
                    className="inline-flex items-center gap-2 px-6 py-3 text-sm font-extrabold rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-md cursor-pointer disabled:opacity-50"
                  >
                    <Check className="w-4 h-4" />
                    <span>{isSubmittingReplace ? 'Menyimpan...' : 'Ya, Terapkan Penggantian Nota'}</span>
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =========================================================================
          KARTU Q/A BATAL NOTA (2 KARTU BESAR: ALASAN TOGGLE -> YA/TIDAK)
      ========================================================================= */}
      {voidingReceipt && (
        <div className="fixed inset-0 z-70 flex items-center justify-center p-3 sm:p-5 bg-slate-950/85 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[92vh] bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-rose-50/80 dark:bg-rose-950/40">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-rose-600 text-white flex items-center justify-center shadow-sm">
                  <Ban className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                      Batalkan Nota Resmi Toko
                    </h3>
                    <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-bold text-rose-900 dark:bg-rose-900/60 dark:text-rose-200">
                      {formatRoleLabel(activeRole)}
                    </span>
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Kartu {voidStep} dari 2 — No. {voidingReceipt.receiptNo} ({voidingReceipt.storeName})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setVoidingReceipt(null)}
                className="p-2 rounded-2xl text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 px-6 pt-4">
              {([1, 2] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setVoidStep(s)}
                  className={`h-2.5 rounded-full transition-colors cursor-pointer ${
                    s <= voidStep ? 'bg-rose-600' : 'bg-slate-200 dark:bg-slate-800'
                  }`}
                />
              ))}
            </div>

            <form onSubmit={handleSubmitVoid} className="flex flex-1 min-h-0 flex-col">
              <div className="flex-1 overflow-y-auto p-6 space-y-5">
                {feedbackError && (
                  <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-sm font-semibold flex items-center gap-2">
                    <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
                    <span>{feedbackError}</span>
                  </div>
                )}

                {voidStep === 1 ? (
                  <div className="space-y-4">
                    <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                      Mengapa Nota No. {voidingReceipt.receiptNo} perlu dibatalkan?
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {[
                        'Transaksi pembelian batal atau retur penuh',
                        'Nota terunggah dua kali (ganda)',
                        'Salah proyek atau salah unggah berkas',
                        'Koreksi hasil pemeriksaan atasan',
                      ].map((preset) => {
                        const active = voidPresets.includes(preset);
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() =>
                              setVoidPresets((prev) =>
                                prev.includes(preset) ? prev.filter((x) => x !== preset) : [...prev, preset]
                              )
                            }
                            className={`rounded-2xl border-2 p-4 text-left text-sm font-bold transition-all cursor-pointer ${
                              active
                                ? 'border-rose-600 bg-rose-50 text-rose-950 dark:bg-rose-950/50 dark:text-rose-100'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-rose-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                            }`}
                          >
                            {active ? '✓ ' : '+ '}
                            {preset}
                          </button>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={() => setVoidShowCustom((v) => !v)}
                      className={`inline-flex items-center gap-2 rounded-xl border-2 px-4 py-2.5 text-sm font-bold cursor-pointer ${
                        voidShowCustom
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-900 dark:bg-indigo-950/40 dark:text-indigo-100'
                          : 'border-dashed border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <PenLine className="w-4 h-4" />
                      <span>{voidShowCustom ? 'Sembunyikan Alasan Manual' : 'Tulis Alasan Tambahan'}</span>
                    </button>

                    {voidShowCustom && (
                      <input
                        type="text"
                        value={voidReason}
                        onChange={(e) => setVoidReason(e.target.value)}
                        placeholder="Tulis keterangan tambahan..."
                        className="w-full px-4 py-3 text-base rounded-2xl border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                      />
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
                      Apakah Anda yakin membatalkan Nota No. {voidingReceipt.receiptNo}?
                    </h4>
                    <div className="p-5 rounded-2xl bg-rose-50/80 dark:bg-rose-950/40 border-2 border-rose-200 dark:border-rose-900 text-sm text-rose-900 dark:text-rose-200 space-y-2">
                      <div className="font-extrabold">Dampak Sinkronisasi Otomatis:</div>
                      <ul className="list-disc pl-5 space-y-1 text-rose-800 dark:text-rose-300">
                        <li>Nota ditandai berstatus <b>BATAL</b> permanen di jejak audit.</li>
                        <li>Tautan pada <b>{voidingReceipt.linkedMutationsCount} item mutasi barang</b> dilepaskan (kembali ke <i>Nota Menyusul</i>).</li>
                        <li>Alasan tercatat: <b>{composedVoidReason}</b>.</li>
                      </ul>
                    </div>
                  </div>
                )}
              </div>

              <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => (voidStep === 1 ? setVoidingReceipt(null) : setVoidStep(1))}
                  disabled={isSubmittingVoid}
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 text-slate-700 dark:text-slate-200 font-bold text-sm cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>{voidStep === 1 ? 'Tidak, Tutup' : 'Kembali'}</span>
                </button>

                {voidStep === 1 ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (!composedVoidReason) {
                        setFeedbackError('Pilih minimal satu alasan pembatalan.');
                        return;
                      }
                      setFeedbackError(null);
                      setVoidStep(2);
                    }}
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-sm shadow-md cursor-pointer"
                  >
                    <span>Lanjut Konfirmasi</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={isSubmittingVoid}
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-sm shadow-md cursor-pointer disabled:opacity-50"
                  >
                    <Ban className="w-4 h-4" />
                    <span>{isSubmittingVoid ? 'Membatalkan...' : 'Ya, Batalkan Nota'}</span>
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL TAMBAH NOTA / KUITANSI KE ALBUM (3 KARTU Q/A INTERAKTIF)
      ========================================================================= */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-70 flex items-center justify-center p-3 sm:p-5 bg-slate-950/85 animate-in fade-in duration-200">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-indigo-500/40 overflow-hidden flex flex-col max-h-[92vh]">
            <div className="px-6 py-4 bg-gradient-to-r from-indigo-600 to-blue-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Plus className="w-6 h-6" />
                <div>
                  <h3 className="text-base font-extrabold">
                    Tambah Nota / Kuitansi ke Album
                  </h3>
                  <p className="text-xs text-white/85">
                    Kartu {addStep} dari 3 — 1 berkas induk untuk banyak transaksi
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="p-1.5 rounded-xl hover:bg-white/20 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (addStep === 3) void handleConfirmAdd();
              }}
              className="p-6 space-y-5 overflow-y-auto"
            >
              {feedbackError && (
                <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs font-bold text-rose-700 dark:text-rose-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{feedbackError}</span>
                </div>
              )}

              {/* KARTU 1: PILIH JENIS SUMBER BERKAS */}
              {addStep === 1 && (
                <div className="space-y-4">
                  <div>
                    <h4 className="text-lg font-extrabold text-slate-900 dark:text-white">
                      Jenis berkas bukti apa yang ingin Anda tambahkan?
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Setelah tersimpan, nota/kuitansi ini dapat ditautkan ke banyak baris Mutasi Barang maupun Mutasi Dana.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-3">
                    {(
                      [
                        {
                          id: 'BELANJA_BARANG',
                          title: 'Nota Belanja Barang / Material',
                          desc: 'Faktur toko bangunan, surat jalan bermuatan nilai, atau nota pembelian material fisik.',
                        },
                        {
                          id: 'KAS_OPERASIONAL',
                          title: 'Kuitansi Kas / Slip Transfer',
                          desc: 'Bukti transfer bank, kuitansi upah/ongkir, atau bukti penerimaan/pengeluaran kas.',
                        },
                        {
                          id: 'TERPADU',
                          title: 'Terpadu (Barang & Kas Sekaligus)',
                          desc: 'Satu nota fisik yang mencakup rincian barang masuk sekaligus pelunasan kas.',
                        },
                      ] as const
                    ).map((opt) => {
                      const active = addScope === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setAddScope(opt.id)}
                          className={`text-left p-4 rounded-2xl border-2 transition-all cursor-pointer flex items-start justify-between gap-3 ${
                            active
                              ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40'
                              : 'border-slate-200 dark:border-slate-700 hover:border-indigo-300'
                          }`}
                        >
                          <div>
                            <div className="text-sm font-extrabold text-slate-900 dark:text-white">
                              {opt.title}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                              {opt.desc}
                            </div>
                          </div>
                          <span
                            className={`shrink-0 px-2.5 py-1 rounded-full text-[10px] font-extrabold ${
                              active
                                ? 'bg-indigo-600 text-white'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {active ? 'Dipilih' : 'Pilih'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* KARTU 2: UNGGAH BERKAS & IDENTITAS NOTA */}
              {addStep === 2 && (
                <div className="space-y-4">
                  <div>
                    <h4 className="text-lg font-extrabold text-slate-900 dark:text-white">
                      Unggah foto / PDF dan lengkapi identitas berkas
                    </h4>
                  </div>

                  <div>
                    <label className="inline-flex items-center gap-2 px-4 py-3 rounded-2xl border-2 border-dashed border-indigo-400 hover:border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/30 text-indigo-700 dark:text-indigo-200 text-xs font-extrabold cursor-pointer">
                      <Camera className="w-4 h-4" />
                      <span>
                        {addFiles.length > 0
                          ? `Tambah / Ubah Foto atau PDF (${addFiles.length}/5)`
                          : 'Pilih Foto Nota atau Berkas PDF (Maks 5)'}
                      </span>
                      <input
                        type="file"
                        accept="image/*,application/pdf"
                        multiple
                        onChange={handleSelectAddFiles}
                        className="hidden"
                      />
                    </label>

                    {addFiles.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {addFiles.map((f, idx) => {
                          const isPdfFile = f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf');
                          return (
                            <div
                              key={`${f.name}-${idx}`}
                              className="relative w-16 h-16 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-100 dark:bg-slate-800 flex items-center justify-center"
                            >
                              {isPdfFile ? (
                                <div className="flex flex-col items-center text-rose-600">
                                  <FileText className="w-5 h-5" />
                                  <span className="text-[9px] font-bold">PDF</span>
                                </div>
                              ) : (
                                <img
                                  src={addFilePreviews[idx]}
                                  alt={f.name}
                                  className="w-full h-full object-cover"
                                />
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setAddFiles((p) => p.filter((_, i) => i !== idx));
                                  setAddFilePreviews((p) => p.filter((_, i) => i !== idx));
                                  setAddFileHashes((p) => p.filter((_, i) => i !== idx));
                                }}
                                className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-rose-600 text-white text-[9px] flex items-center justify-center cursor-pointer"
                              >
                                ✕
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {addDuplicateMatch && (
                    <div className="rounded-2xl border-2 border-amber-400 bg-amber-50/90 dark:border-amber-700 dark:bg-amber-950/40 p-3.5 space-y-2 text-xs">
                      <div className="font-extrabold text-amber-900 dark:text-amber-200 flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>Deteksi Duplikat: {addDuplicateMatch.label}</span>
                      </div>
                      <p className="text-[11px] text-amber-800 dark:text-amber-300">
                        Nota/kuitansi ini sudah terdaftar aktif di Album. Anda tidak perlu membuat kartu kembar.
                      </p>
                      <button
                        type="button"
                        onClick={() => setAddDismissedDupId(addDuplicateMatch.item.id)}
                        className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold cursor-pointer"
                      >
                        Tetap Simpan sebagai Kartu Baru
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Nomor Nota / Kuitansi (Opsional)
                      </label>
                      <input
                        type="text"
                        value={addReceiptNo}
                        onChange={(e) => setAddReceiptNo(e.target.value)}
                        placeholder="Kosong = dibuatkan otomatis"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Tanggal Nota / Kuitansi
                      </label>
                      <input
                        type="date"
                        value={addReceiptDate}
                        onChange={(e) => setAddReceiptDate(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                      Nama Toko / Penerima / Pihak Terkait
                    </label>
                    <input
                      type="text"
                      value={addStoreName}
                      onChange={(e) => setAddStoreName(e.target.value)}
                      placeholder="Contoh: TB Siaga Muda, PT IMK, atau Kas Lapangan"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                    />
                    <EntityDuplicateGuardHint
                      value={addStoreName}
                      existingPool={suggestedAlbumStores}
                      kind="store"
                      entityNoun="nama toko / pihak"
                      onSelectCanonical={(canonical) => setAddStoreName(canonical)}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Total Nominal Fisik di Nota (Rp)
                      </label>
                      <CurrencyInput
                        value={addPhysicalTotal ? Number(addPhysicalTotal) : null}
                        onChange={(val) => setAddPhysicalTotal(val ? String(val) : '')}
                        placeholder="Contoh: 4.500.000"
                        inputClassName="px-3.5 py-2.5 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Kontak Toko / Catatan Singkat
                      </label>
                      <input
                        type="text"
                        value={addNotes}
                        onChange={(e) => setAddNotes(e.target.value)}
                        placeholder="Keterangan singkat..."
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* KARTU 3: KONFIRMASI SIMPAN */}
              {addStep === 3 && (
                <div className="space-y-4">
                  <h4 className="text-lg font-extrabold text-slate-900 dark:text-white">
                    Periksa ringkasan sebelum menyimpan ke Album:
                  </h4>
                  <div className="rounded-2xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/60 dark:bg-indigo-950/30 p-4 space-y-2 text-xs">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Jenis Berkas:</span>
                      <span className="font-extrabold text-slate-900 dark:text-white">{addScope}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Nomor Nota / Kuitansi:</span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white">
                        {addReceiptNo.trim() || '(Otomatis oleh sistem)'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Toko / Pihak:</span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {addStoreName.trim() || `${currentUser?.name || 'Kas'} / Kas Lapangan`}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Tanggal:</span>
                      <span className="font-bold text-slate-900 dark:text-white">{addReceiptDate}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Nominal Fisik:</span>
                      <span className="font-mono font-extrabold text-indigo-700 dark:text-indigo-300">
                        Rp {(parseFloat(addPhysicalTotal.replace(/\D/g, '')) || 0).toLocaleString('id-ID')}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Lampiran Berkas:</span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {addFiles.length} berkas
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Navigasi Kartu Q/A */}
              <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() =>
                    addStep === 1 ? setIsAddModalOpen(false) : setAddStep((s) => (s - 1) as 1 | 2 | 3)
                  }
                  disabled={isSubmittingAdd}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  {addStep > 1 && <ArrowLeft className="w-4 h-4" />}
                  <span>{addStep === 1 ? 'Tidak, Tutup' : 'Kembali'}</span>
                </button>

                {addStep < 3 ? (
                  <button
                    key="add-next-btn"
                    type="button"
                    onClick={() => {
                      if (addStep === 2 && addFiles.length === 0 && !addReceiptNo.trim() && !addStoreName.trim()) {
                        setFeedbackError('Unggah minimal 1 berkas atau isi Nomor/Nama Toko terlebih dahulu.');
                        return;
                      }
                      setFeedbackError(null);
                      setAddStep((s) => (s + 1) as 1 | 2 | 3);
                    }}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-md cursor-pointer"
                  >
                    <span>Selanjutnya</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    key="add-submit-btn"
                    type="button"
                    disabled={isSubmittingAdd}
                    onClick={() => void handleConfirmAdd()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold shadow-md cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{isSubmittingAdd ? 'Menyimpan...' : 'Ya, Simpan ke Album'}</span>
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL GABUNGKAN NOTA TERPILIH JADI 1 NOTA INDUK (Kartu Q/A Interaktif)
      ========================================================================= */}
      {isMergeModalOpen && mergeableCandidates.length >= 2 && (
        <div className="fixed inset-0 z-70 flex items-center justify-center p-3 sm:p-5 bg-slate-950/85 animate-in fade-in duration-200">
          <div className="w-full max-w-xl bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-amber-500/40 overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-6 py-4 bg-gradient-to-r from-amber-600 to-indigo-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <GitMerge className="w-6 h-6" />
                <div>
                  <h3 className="text-base font-extrabold">
                    Gabungkan {mergeableCandidates.length} Nota Jadi 1 Induk
                  </h3>
                  <p className="text-xs text-white/85">
                    Semua transaksi barang &amp; kas akan dialihkan aman ke Nota Induk pilihan Anda.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsMergeModalOpen(false)}
                className="p-1.5 rounded-xl hover:bg-white/20 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmMerge} className="p-6 space-y-4 overflow-y-auto">
              <div className="space-y-2">
                <div className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Pilih mana yang menjadi Nota Induk utama?
                </div>
                <div className="space-y-2">
                  {mergeableCandidates.map((cand) => {
                    const isSelectedTarget = mergeTargetId === cand.receiptId;
                    return (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() => setMergeTargetId(cand.receiptId || '')}
                        className={`w-full text-left p-3.5 rounded-2xl border-2 transition-all cursor-pointer flex items-center justify-between gap-3 ${
                          isSelectedTarget
                            ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40'
                            : 'border-slate-200 dark:border-slate-700 hover:border-indigo-300'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                            {cand.receiptNo} · {cand.storeName}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {cand.receiptDate ? formatDateTime(cand.receiptDate).split(',')[0] : '-'} · Rp{' '}
                            {cand.totalPhysicalAmount.toLocaleString('id-ID')} · {cand.linkedMutationsCount} baris aktif
                          </div>
                        </div>
                        <span
                          className={`shrink-0 px-2.5 py-1 rounded-full text-[10px] font-extrabold ${
                            isSelectedTarget
                              ? 'bg-indigo-600 text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {isSelectedTarget ? 'Nota Induk' : 'Pilih'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Catatan Jejak Audit Penggabungan
                </label>
                <input
                  type="text"
                  value={mergeReason}
                  onChange={(e) => setMergeReason(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                  placeholder="Contoh: 1 slip transfer dirujuk oleh 2 pos kas"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsMergeModalOpen(false)}
                  disabled={isSubmittingMerge}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={!mergeTargetId || isSubmittingMerge}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-extrabold shadow-md cursor-pointer"
                >
                  <GitMerge className="w-4 h-4" />
                  <span>{isSubmittingMerge ? 'Menggabungkan...' : 'Ya, Gabungkan Sekarang'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
