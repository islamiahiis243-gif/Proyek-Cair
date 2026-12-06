import React, { useState, useEffect, useMemo } from 'react';
import { useApp } from '../context/AppContext';
import { getSupabaseClient } from '../lib/supabase';
import {
  CheckCircle2,
  AlertTriangle,
  FileText,
  User,
  KeyRound,
  Search,
  ArrowLeft,
  Building2,
  Copy,
  ShieldCheck,
} from 'lucide-react';
import QRCode from 'qrcode';
import { formatDateTime, formatDateOnly } from '../lib/formatters';
import { filterDocumentsForPov } from '../lib/projectReportEngine';
import { getDirectDailyReportBadge } from '../lib/dailyProgressEngine';
import { DokumenLaporan } from '../types';

const DOC_TYPE_LABELS: Record<string, string> = {
  MUTASI_STOK: 'Berita Acara Mutasi Barang',
  MUTASI_KAS: 'Berita Acara Mutasi Dana',
  PO_PENGADAAN: 'Surat Pesanan (PO Toko)',
  LAPORAN_HARIAN: 'Laporan Progres Harian (13 Poin)',
  GABUNGAN_PROYEK: 'Laporan Proyek Terpadu',
  INVENTARIS_LENGKAP: 'Laporan Inventaris Lengkap',
};

const AUDIENCE_LABELS: Record<string, string> = {
  KONTRAKTOR: 'Edisi Kontraktor',
  KLIEN: 'Edisi Klien',
  UMUM: 'Umum / Bersama',
};

const WORKFLOW_STATUS_LABELS: Record<string, string> = {
  DITERBITKAN: 'Tahap 1 · Diterbitkan',
  DIPERIKSA: 'Tahap 2 · Diperiksa',
  DISETUJUI: 'Tahap 3 · Disetujui',
  MENGETAHUI: 'Tahap 4 · Sah (TTE/QR)',
  BATAL: 'Dibatalkan',
  DIGANTI: 'Diganti Revisi Baru',
};

export interface VerificationPortalProps {
  publicDocId?: string;
  onExitToAuth?: () => void;
}

export const VerificationPortal: React.FC<VerificationPortalProps> = ({
  publicDocId,
  onExitToAuth,
}) => {
  const {
    documents,
    dailyProgressReports,
    verifyingDocId,
    setVerifyingDocId,
    setCurrentView,
    activeProject,
    activeWorkspaceId,
    activeCompany,
    activeRole,
    canViewFinancials,
    dataReady,
    dataError,
    refreshData,
  } = useApp();

  const isViewer = activeRole === 'Viewer/Pengamat';
  const canReadDocuments = Boolean(
    activeProject
      ? activeProject.permissions.includes('document.read') ||
          activeProject.permissions.includes('REPORT_READ') ||
          activeProject.permissions.length === 0
      : true
  );

  // Saring arsip sesuai sudut pandang pihak aktif (Pengamat/Klien tidak pernah bisa membuka MUTASI_KAS / KONTRAKTOR)
  // Sertakan juga Laporan Progres Harian yang sudah sah TTE / aktif agar kode QR PROYEKCAIR-LPH terverifikasi mulus
  const visibleDocuments = useMemo(() => {
    const baseDocs = filterDocumentsForPov(
      documents,
      isViewer || !canViewFinancials ? 'KLIEN' : 'KONTRAKTOR'
    );
    const dailyDocs: DokumenLaporan[] = (dailyProgressReports || []).map((r) => ({
      id: r.report_no,
      db_id: r.id,
      judul: `${r.is_batal ? '[DIBATALKAN] ' : ''}Laporan Progres Harian · ${r.report_date}${r.day_number ? ` (Hari ke-${r.day_number})` : ''}`,
      jenis: 'LAPORAN_HARIAN' as any,
      status: r.is_batal ? 'REVOKED' : 'ISSUED',
      periode_awal: r.report_date,
      periode_akhir: r.report_date,
      dibuat_pada: r.created_at || `${r.report_date}T00:00:00Z`,
      penandatangan_nama: r.created_by_name || 'Pelaksana Lapangan',
      penandatangan_jabatan: r.review_meta?.author_role || 'Pelaksana Lapangan',
      penandatangan_email: '',
      hash_keamanan: r.tte_qr_code || '',
      total_transaksi: (r.work_items?.length || 0) + (r.client_requests?.length || 0),
      ringkasan_nilai_rp: 0,
      qr_payload: r.tte_qr_code || r.report_no,
      lifecycle_status: r.is_batal ? 'REVOKED' : 'ACTIVE',
      revoked_at: r.is_batal ? r.updated_at || r.created_at || null : null,
      audience_pov: 'UMUM',
      status_dokumen: r.status_dokumen,
      diperiksa_oleh: r.diperiksa_oleh,
      disetujui_oleh: r.disetujui_oleh,
      mengetahui_oleh: r.mengetahui_oleh,
      tte_qr_code: r.tte_qr_code,
      is_batal: r.is_batal,
      alasan_batal_ganti: r.alasan_batal,
    }));
    return [...baseDocs, ...dailyDocs];
  }, [documents, dailyProgressReports, isViewer, canViewFinancials]);

  const [inputSearchDoc, setInputSearchDoc] = useState('');
  const [searchError, setSearchError] = useState('');
  const [activeQrDataUrl, setActiveQrDataUrl] = useState<string>('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [integrityStatus, setIntegrityStatus] = useState<
    'checking' | 'valid' | 'invalid' | 'unavailable'
  >('unavailable');

  // State pencarian dokumen via RPC publik jika tidak ada di memori lokal
  const [publicDocData, setPublicDocData] = useState<any | null>(null);
  const [publicLoading, setPublicLoading] = useState(Boolean(publicDocId));

  useEffect(() => {
    const docQuery = publicDocId || verifyingDocId;
    if (!docQuery) return;

    const localFound = visibleDocuments.find(
      (d) => d.id === docQuery || d.db_id === docQuery || d.tte_qr_code === docQuery
    );
    if (localFound) return;

    let active = true;
    setPublicLoading(true);
    setSearchError('');
    const fetchDoc = async () => {
      try {
        const db = getSupabaseClient();
        const { data, error }: any = await db.rpc('verify_public_document', { p_doc_id: docQuery.trim() });
        if (!active) return;
        setPublicLoading(false);
        if (error || !data || !data.ok) {
          setSearchError(data?.error || error?.message || 'Dokumen tidak ditemukan pada sistem registrasi.');
          setPublicDocData(null);
        } else {
          setPublicDocData(data);
        }
      } catch (err: any) {
        if (!active) return;
        setPublicLoading(false);
        setSearchError(err?.message || 'Gagal menghubungi server verifikasi.');
        setPublicDocData(null);
      }
    };
    void fetchDoc();

    return () => {
      active = false;
    };
  }, [publicDocId, verifyingDocId, visibleDocuments]);

  // Petakan dokumen dari RPC publik jika ditemukan
  const publicDocMapped = useMemo<DokumenLaporan | null>(() => {
    if (!publicDocData || !publicDocData.ok) return null;
    const isRevoked = Boolean(
      publicDocData.is_batal ||
      publicDocData.is_ganti ||
      publicDocData.status === 'REVOKED' ||
      publicDocData.status_dokumen === 'BATAL' ||
      publicDocData.status_dokumen === 'DIGANTI'
    );
    return {
      id: publicDocData.document_no || publicDocId || '',
      db_id: publicDocId || '',
      judul: publicDocData.title || 'Dokumen Berita Acara Resmi',
      jenis: publicDocData.document_type || 'MUTASI_STOK',
      status: publicDocData.status || 'ISSUED',
      periode_awal: publicDocData.period_start || publicDocData.created_at,
      periode_akhir: publicDocData.period_end || publicDocData.created_at,
      dibuat_pada: publicDocData.created_at,
      penandatangan_nama: publicDocData.signer_name || 'Petugas Berwenang',
      penandatangan_jabatan: publicDocData.signer_role || 'Penanggung Jawab',
      penandatangan_email: '',
      hash_keamanan: publicDocData.content_sha256 || publicDocData.tte_qr_code || '',
      total_transaksi: 0,
      ringkasan_nilai_rp: 0,
      qr_payload: publicDocData.tte_qr_code || publicDocData.document_no || '',
      lifecycle_status: isRevoked ? 'REVOKED' : 'ACTIVE',
      revoked_at: isRevoked ? publicDocData.created_at : null,
      audience_pov: 'UMUM',
      status_dokumen: publicDocData.status_dokumen || 'DITERBITKAN',
      diperiksa_oleh: publicDocData.diperiksa_oleh || undefined,
      disetujui_oleh: publicDocData.disetujui_oleh || undefined,
      mengetahui_oleh: publicDocData.mengetahui_oleh || undefined,
      tte_qr_code: publicDocData.tte_qr_code || undefined,
      is_batal: publicDocData.is_batal,
      is_ganti: publicDocData.is_ganti,
    };
  }, [publicDocData, publicDocId]);

  // Pilih dokumen sesuai publicDocMapped atau verifyingDocId lokal atau dokumen terbaru
  const currentDoc =
    publicDocMapped ||
    (verifyingDocId
      ? visibleDocuments.find(
          (d) =>
            d.id === verifyingDocId ||
            d.db_id === verifyingDocId ||
            d.tte_qr_code === verifyingDocId
        ) || null
      : visibleDocuments[0] || null);

  const activeDocId = currentDoc?.id || '';
  const lifecycleStatus = currentDoc?.lifecycle_status || 'TIDAK_TERSEDIA';
  const isRevokedOrReplaced = Boolean(
    currentDoc &&
      (currentDoc.is_batal ||
        currentDoc.is_ganti ||
        currentDoc.revoked_at ||
        currentDoc.status === 'REVOKED' ||
        currentDoc.status_dokumen === 'BATAL' ||
        currentDoc.status_dokumen === 'DIGANTI')
  );
  const lifecycleActive = Boolean(
    currentDoc &&
      !isRevokedOrReplaced &&
      lifecycleStatus === 'ACTIVE' &&
      ['ISSUED', 'SIGNED', 'TERVERIFIKASI'].includes(currentDoc.status)
  );

  const displayProjectName =
    publicDocData?.project_name || activeProject?.name || activeProject?.project_code || 'Proyek Konstruksi';
  const displayCompanyName =
    publicDocData?.company_name || activeCompany?.name || 'Perusahaan';

  useEffect(() => {
    let active = true;
    setActiveQrDataUrl('');

    const verify = async () => {
      setIntegrityStatus('checking');
      if (!currentDoc) {
        setIntegrityStatus('unavailable');
        return;
      }
      if (!currentDoc.hash_keamanan) {
        setIntegrityStatus('unavailable');
        return;
      }
      if (currentDoc.snapshot_json) {
        try {
          const parsed = JSON.parse(currentDoc.snapshot_json);
          const stable = (value: any): string =>
            Array.isArray(value)
              ? '[' + value.map((item) => (item === undefined ? 'null' : stable(item))).join(',') + ']'
              : value && typeof value === 'object'
              ? '{' +
                Object.keys(value)
                  .filter((k) => value[k] !== undefined)
                  .sort()
                  .map((k) => JSON.stringify(k) + ':' + stable(value[k]))
                  .join(',') +
                '}'
              : JSON.stringify(value);
          const digest = await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode(stable(parsed))
          );
          const computedHex = Array.from(new Uint8Array(digest))
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('')
            .toLowerCase();
          const storedHex = currentDoc.hash_keamanan
            .replace(/^SHA256:/i, '')
            .trim()
            .toLowerCase();

          if (active) {
            setIntegrityStatus(computedHex === storedHex ? 'valid' : 'invalid');
          }
        } catch {
          if (active) setIntegrityStatus('invalid');
        }
      } else {
        // Dokumen publik tanpa snapshot lokal: hanya terkonfirmasi terdaftar di server
        if (active) {
          setIntegrityStatus('server_only' as any);
        }
      }
    };

    void verify();

    if (currentDoc) {
      const url = `${window.location.origin}/?verify_doc=${encodeURIComponent(currentDoc.id)}`;
      QRCode.toDataURL(url, {
        margin: 1,
        width: 200,
        color: { dark: '#0f172a', light: '#ffffff' },
      })
        .then((qrUrl) => {
          if (active) setActiveQrDataUrl(qrUrl);
        })
        .catch(() => {
          if (active) setActiveQrDataUrl('');
        });
    }

    return () => {
      active = false;
    };
  }, [currentDoc]);

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputSearchDoc.trim()) return;
    const query = inputSearchDoc.trim();
    const found = visibleDocuments.find(
      (d) =>
        d.id.toLowerCase() === query.toLowerCase() ||
        (d.db_id && d.db_id.toLowerCase() === query.toLowerCase())
    );
    if (found) {
      setSearchError('');
      setPublicDocData(null);
      setVerifyingDocId(found.id);
    } else {
      setPublicLoading(true);
      setSearchError('');
      try {
        const db = getSupabaseClient();
        const { data, error }: any = await db.rpc('verify_public_document', { p_doc_id: query });
        setPublicLoading(false);
        if (error || !data || !data.ok) {
          setSearchError(`Dokumen "${inputSearchDoc}" tidak ditemukan pada sistem registrasi resmi.`);
          setPublicDocData(null);
        } else {
          setSearchError('');
          setPublicDocData(data);
          setVerifyingDocId(data.document_no);
        }
      } catch (err: any) {
        setPublicLoading(false);
        setSearchError(err?.message || 'Gagal menghubungi server verifikasi.');
      }
    }
  };

  const handleCopyVerificationLink = async () => {
    if (!activeDocId) return;
    const url = `${window.location.origin}/?verify_doc=${encodeURIComponent(activeDocId)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setSearchError('Peramban tidak mengizinkan penyalinan tautan secara otomatis.');
    }
  };

  if (publicLoading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="max-w-4xl mx-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center text-sm text-slate-600 dark:text-slate-300 font-medium shadow-sm"
      >
        <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
        <p className="font-semibold text-slate-900 dark:text-white">Memeriksa keabsahan dokumen resmi...</p>
        <p className="text-xs text-slate-500 mt-1">Menghubungi server registrasi kriptografis SHA-256 Proyek Cair.</p>
      </div>
    );
  }

  const isPublicStandalone = Boolean(publicDocId || publicDocMapped || onExitToAuth);

  if (!isPublicStandalone) {
    if (!dataReady) {
      return (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border bg-white p-8 text-center text-sm text-slate-600 dark:text-slate-300 font-medium dark:border-slate-800 dark:bg-slate-900"
        >
          Memuat arsip dokumen proyek aktif…
        </div>
      );
    }

    if (!activeProject || activeProject.workspace_id !== activeWorkspaceId) {
      return (
        <div
          role="status"
          className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-6 text-sm text-amber-900 dark:text-amber-200"
        >
          Pilih proyek aktif terlebih dahulu untuk membuka pemeriksaan integritas dokumen.
        </div>
      );
    }

    if (dataError) {
      return (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-6 text-sm text-rose-900 dark:text-rose-200"
        >
          <p>Arsip dokumen gagal dimuat: {dataError}</p>
          <button
            onClick={() => void refreshData()}
            className="mt-3 rounded-lg bg-rose-700 hover:bg-rose-800 px-3 py-2 text-xs font-semibold text-white cursor-pointer"
          >
            Coba Lagi
          </button>
        </div>
      );
    }

    if (!canReadDocuments) {
      return (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-6 text-sm text-amber-900 dark:text-amber-200"
        >
          Hak akses baca arsip dokumen pada proyek aktif diperlukan untuk membuka portal pemeriksaan integritas ini.
        </div>
      );
    }
  }

  const docTypeLabel = currentDoc
    ? DOC_TYPE_LABELS[currentDoc.jenis || currentDoc.document_type || ''] || 'Dokumen Resmi Proyek'
    : '';
  const audienceLabel = currentDoc?.audience_pov
    ? AUDIENCE_LABELS[currentDoc.audience_pov] || currentDoc.audience_pov
    : null;
  const isDailyReportDoc =
    (currentDoc?.jenis as string) === 'LAPORAN_HARIAN' ||
    currentDoc?.document_type === 'LAPORAN_HARIAN';
  const matchedLocalDailyReport = useMemo(
    () =>
      isDailyReportDoc && currentDoc
        ? (dailyProgressReports || []).find(
            (r) =>
              r.id === currentDoc.db_id ||
              r.report_no === currentDoc.id ||
              (r.tte_qr_code && r.tte_qr_code === currentDoc.tte_qr_code)
          ) || null
        : null,
    [isDailyReportDoc, currentDoc, dailyProgressReports]
  );
  const effectiveDailyReviewMeta =
    matchedLocalDailyReport?.review_meta || publicDocData?.review_meta || null;
  const effectiveDailyClientAck =
    matchedLocalDailyReport?.client_acknowledged_by ||
    publicDocData?.client_acknowledged_by ||
    null;

  const workflowLabel = isDailyReportDoc
    ? matchedLocalDailyReport
      ? getDirectDailyReportBadge(matchedLocalDailyReport).label
      : currentDoc?.is_batal
      ? 'Dibatalkan'
      : effectiveDailyReviewMeta?.client_review_status === 'BEDA_PANDANG'
      ? 'Catatan / Estimasi Klien'
      : effectiveDailyReviewMeta?.client_review_status === 'SEPAKAT' || effectiveDailyClientAck
      ? 'Disepakati Klien'
      : effectiveDailyReviewMeta?.corrected_by_role
      ? `Aktif · Dikoreksi ${effectiveDailyReviewMeta.corrected_by_role}`
      : 'Aktif · Berlaku Langsung'
    : currentDoc?.status_dokumen
    ? WORKFLOW_STATUS_LABELS[currentDoc.status_dokumen] || currentDoc.status_dokumen
    : null;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header Atas */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white dark:bg-slate-900 p-5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm transition-colors">
        <div className="flex items-center gap-3">
          <button
            onClick={() => {
              if (onExitToAuth) {
                onExitToAuth();
              } else {
                setCurrentView('reports');
              }
            }}
            aria-label={onExitToAuth ? 'Kembali / Masuk Akun' : 'Kembali ke Studio Laporan'}
            className="p-2 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors border border-slate-200 dark:border-slate-700 cursor-pointer"
            title={onExitToAuth ? 'Kembali / Masuk Akun' : 'Kembali ke Studio Laporan'}
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Portal Pemeriksaan Integritas Dokumen
            </h1>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 font-medium">
              Pemeriksaan kode integritas SHA-256 terhadap rekaman data resmi proyek yang tersimpan di basis data.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {onExitToAuth && (
            <button
              type="button"
              onClick={onExitToAuth}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white shadow-xs transition-colors cursor-pointer"
            >
              Masuk ke Proyek Cair
            </button>
          )}

          {/* Kotak Pencarian Dokumen */}
          <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                aria-label="Cari nomor registrasi dokumen"
                placeholder="Cari No. Registrasi Dokumen..."
                value={inputSearchDoc}
                onChange={(e) => {
                  setInputSearchDoc(e.target.value);
                  setSearchError('');
                }}
                className="pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 w-52"
              />
            </div>
            <button
              type="submit"
              className="px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
            >
              Periksa
            </button>
          </form>
        </div>
      </div>

      {searchError && (
        <p
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200"
        >
          {searchError}
        </p>
      )}

      {/* Pemilih Cepat Dokumen Bila Tersedia > 1 */}
      {visibleDocuments.length > 1 && (
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3 flex items-center gap-2 overflow-x-auto">
          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 shrink-0 px-1">
            Arsip Terdaftar ({visibleDocuments.length}):
          </span>
          {visibleDocuments.slice(0, 8).map((doc) => {
            const isSelected = currentDoc?.id === doc.id;
            return (
              <button
                key={doc.id}
                type="button"
                onClick={() => {
                  setSearchError('');
                  setVerifyingDocId(doc.id);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border transition-colors shrink-0 cursor-pointer ${
                  isSelected
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400'
                }`}
              >
                {doc.id}
              </button>
            );
          })}
        </div>
      )}

      {!currentDoc ? (
        <div
          role="status"
          className="bg-white dark:bg-slate-900 p-12 text-center rounded-xl border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 font-medium"
        >
          {verifyingDocId
            ? 'Dokumen yang diminta tidak ditemukan pada arsip yang dapat Anda akses.'
            : 'Belum ada arsip dokumen resmi yang diterbitkan untuk diperiksa. Terbitkan berita acara melalui Studio Laporan atau modul Mutasi Proyek.'}
        </div>
      ) : (
        /* Sertifikat Pemeriksaan Integritas */
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-md overflow-hidden transition-colors">
          {/* Banner Header Sertifikat */}
          <div className="bg-slate-900 dark:bg-slate-950 text-white p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6 border-b border-slate-800">
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <img
                  src="/mascot_3d.png"
                  alt="Proyek Cair"
                  className="w-10 h-10 sm:w-12 sm:h-12 object-contain drop-shadow-md shrink-0"
                />
                <img
                  src="/words_PNG2.png"
                  alt="Proyek Cair - Platform Operasional Proyek Konstruksi"
                  className="h-9 sm:h-11 w-auto max-w-[220px] sm:max-w-[260px] object-contain shrink-0 drop-shadow-md"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${
                    integrityStatus === 'valid' && lifecycleActive
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                      : integrityStatus === 'invalid'
                      ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                      : 'bg-amber-500/20 text-amber-200 border-amber-500/40'
                  }`}
                >
                  {integrityStatus === 'valid' && lifecycleActive ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-300" />
                  )}
                  <span>
                    {integrityStatus === 'checking'
                      ? 'MEMERIKSA INTEGRITAS DATA...'
                      : (integrityStatus as string) === 'server_only'
                      ? lifecycleActive
                        ? 'TERDAFTAR DI SERVER (TANPA VERIFIKASI SNAPSHOT LOKAL)'
                        : 'TERDAFTAR DI SERVER · DOKUMEN TIDAK BERLAKU'
                      : integrityStatus === 'valid' && !lifecycleActive
                      ? 'DATA COCOK · DOKUMEN TIDAK BERLAKU'
                      : integrityStatus === 'valid'
                      ? 'INTEGRITAS DATA COCOK & AKTIF'
                      : integrityStatus === 'invalid'
                      ? 'INTEGRITAS DATA TIDAK COCOK'
                      : 'REKAMAN INTEGRITAS BELUM TERSEDIA'}
                  </span>
                </div>

                {audienceLabel && (
                  <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-500/20 text-blue-200 border border-blue-400/30">
                    {audienceLabel}
                  </span>
                )}
              </div>

              {currentDoc && integrityStatus === 'valid' && !lifecycleActive && (
                <p
                  role="alert"
                  className="max-w-xl rounded-lg border border-amber-400/40 bg-amber-500/10 p-3 text-xs text-amber-200"
                >
                  Sidik integritas rekaman cocok, tetapi status masa berlaku dokumen ini sudah tidak aktif (dibatalkan atau telah diganti revisi baru). Jangan gunakan sebagai dokumen aktif terbaru.
                </p>
              )}

              <h2 className="text-2xl font-bold tracking-tight text-white">
                Registrasi Laporan &amp; Pemeriksaan Integritas Data
              </h2>
              <div className="text-xs text-slate-300 flex items-center gap-2 flex-wrap">
                <Building2 className="w-3.5 h-3.5" />
                <span>
                  Proyek: {displayProjectName}
                </span>
                <span className="text-slate-500">·</span>
                <span>{docTypeLabel}</span>
              </div>
            </div>

            {/* Kotak Pratinjau Kode QR */}
            <div className="bg-white p-3 rounded-xl border border-slate-200 dark:border-slate-700 shadow-inner flex flex-col items-center justify-center shrink-0 w-32">
              {activeQrDataUrl && (
                <img
                  src={activeQrDataUrl}
                  alt="Kode QR Verifikasi"
                  className="w-24 h-24 object-contain"
                />
              )}
              <span className="text-[9px] font-bold text-slate-700 mt-1 uppercase tracking-wider">
                Verifikasi Internal
              </span>
            </div>
          </div>

          {/* Isi Sertifikat */}
          <div className="p-6 sm:p-8 space-y-6">
            {/* Grid Metadata */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50 dark:bg-slate-800/60 p-4 rounded-xl border border-slate-200 dark:border-slate-800 text-xs">
              <div>
                <div className="text-slate-600 dark:text-slate-300 text-[11px] font-medium">
                  Nomor Registrasi Dokumen
                </div>
                <div className="text-sm font-bold font-mono text-slate-900 dark:text-white mt-0.5">
                  {currentDoc.id}
                </div>
              </div>

              <div>
                <div className="text-slate-600 dark:text-slate-300 text-[11px] font-medium">
                  Judul Berita Acara / Laporan
                </div>
                <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                  {currentDoc.judul}
                </div>
              </div>

              <div>
                <div className="text-slate-600 dark:text-slate-300 text-[11px] font-medium">
                  Periode Transaksi
                </div>
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                  {formatDateOnly(currentDoc.periode_awal)} s/d {formatDateOnly(currentDoc.periode_akhir)}
                </div>
              </div>

              <div>
                <div className="text-slate-600 dark:text-slate-300 text-[11px] font-medium">
                  Tanggal &amp; Waktu Penerbitan
                </div>
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 mt-0.5 font-mono">
                  {formatDateTime(currentDoc.dibuat_pada)}
                </div>
              </div>
            </div>

            {/* Identitas Penyusun Laporan */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 bg-transparent">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-2">
                  <User className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>Identitas Penyusun &amp; Jejak Pengesahan Berjenjang</span>
                </h3>
                {workflowLabel && (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-200 border border-blue-200 dark:border-blue-800">
                    {workflowLabel}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <div className="text-slate-600 dark:text-slate-300 text-[11px] font-medium">
                    Nama Penyusun
                  </div>
                  <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                    {currentDoc.penandatangan_nama}
                  </div>
                </div>

                <div>
                  <div className="text-slate-600 dark:text-slate-300 text-[11px] font-medium">
                    Jabatan Struktural
                  </div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                    {currentDoc.penandatangan_jabatan}
                  </div>
                </div>

                <div>
                  <div className="text-slate-600 dark:text-slate-300 text-[11px] font-medium">
                    Surel Akun Penanggung Jawab
                  </div>
                  <div className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">
                    {currentDoc.penandatangan_email || '-'}
                  </div>
                </div>
              </div>

              {/* Jejak Penerbitan Langsung, Koreksi Atasan & Mitigasi Klien untuk Laporan Harian vs Jejak Berjenjang untuk Dokumen Lain */}
              {isDailyReportDoc ? (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Penerbitan Langsung
                    </div>
                    <div className="mt-1 font-semibold text-slate-900 dark:text-white">
                      {currentDoc.penandatangan_nama} ({currentDoc.penandatangan_jabatan})
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-800/70">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                      Koreksi Pihak Lebih Tinggi
                    </div>
                    <div className="mt-1 font-semibold text-slate-900 dark:text-white">
                      {effectiveDailyReviewMeta?.corrected_by_name || 'Sesuai Laporan Pelaksana'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/70">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3" />
                      <span>Tinjauan / Kesepakatan Klien</span>
                    </div>
                    <div className="mt-1 font-semibold text-slate-900 dark:text-white">
                      {effectiveDailyReviewMeta?.client_review_status === 'BEDA_PANDANG'
                        ? `${effectiveDailyReviewMeta.client_reviewed_by || 'Klien'} (Catatan/Estimasi)`
                        : effectiveDailyReviewMeta?.client_reviewed_by ||
                          effectiveDailyClientAck ||
                          'Belum Ditinjau Klien'}
                    </div>
                  </div>
                </div>
              ) : (currentDoc.diperiksa_oleh || currentDoc.disetujui_oleh || currentDoc.mengetahui_oleh) ? (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Tahap 2 · Diperiksa Oleh
                    </div>
                    <div className="mt-1 font-semibold text-slate-900 dark:text-white">
                      {currentDoc.diperiksa_oleh || 'Belum diperiksa'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Tahap 3 · Disetujui Oleh
                    </div>
                    <div className="mt-1 font-semibold text-slate-900 dark:text-white">
                      {currentDoc.disetujui_oleh || 'Belum disetujui'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/70">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3" />
                      <span>Tahap 4 · Mengetahui (Sah TTE)</span>
                    </div>
                    <div className="mt-1 font-semibold text-slate-900 dark:text-white">
                      {currentDoc.mengetahui_oleh || 'Menunggu pengesahan akhir'}
                    </div>
                  </div>
                </div>
              ) : null}

              {currentDoc.alasan_batal_ganti && (
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
                  <span className="font-bold">Catatan Pembatalan / Penggantian: </span>
                  {currentDoc.alasan_batal_ganti}
                </div>
              )}
            </div>

            {/* Sidik Integritas SHA-256 */}
            <div className="bg-slate-900 dark:bg-slate-950 text-slate-300 p-4 rounded-xl border border-slate-800 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-blue-400" />
                  <span>Sidik Integritas SHA-256 Rekaman Data</span>
                </span>
                <span className="text-[10px] text-slate-200 font-mono font-bold">
                  {integrityStatus === 'valid'
                    ? lifecycleActive
                      ? 'COCOK'
                      : 'COCOK · TIDAK AKTIF'
                    : integrityStatus === 'invalid'
                    ? 'TIDAK COCOK'
                    : 'BELUM TERVERIFIKASI'}
                </span>
              </div>
              <div className="text-[11px] font-mono text-slate-300 break-all bg-slate-950 dark:bg-black/60 p-2.5 rounded-lg border border-slate-800">
                {currentDoc.hash_keamanan}
              </div>
              <div className="text-[10px] text-slate-400 dark:text-slate-300">
                Sidik SHA-256 ini memeriksa kesesuaian isi rekaman transaksi yang tersimpan di basis data proyek. Pemeriksaan ini memverifikasi keutuhan rekaman internal dan bukan sertifikat tanda tangan elektronik tersertifikasi eksternal.
              </div>
            </div>

            {/* Baris Aksi */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
              <button
                onClick={handleCopyVerificationLink}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors border border-slate-200 dark:border-slate-700 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-slate-700 dark:text-slate-300" />
                <span>{copiedLink ? 'Tautan Disalin!' : 'Salin Tautan Internal'}</span>
              </button>

              <button
                onClick={() => setCurrentView('reports')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm transition-colors cursor-pointer"
              >
                <FileText className="w-4 h-4" />
                <span>Cetak / Ekspor Ulang Dokumen PDF</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
