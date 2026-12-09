import React, { useMemo, useState, lazy, Suspense } from 'react';
import { ArrowLeft, Images } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { buildProjectReceiptAlbum } from '../lib/receiptStorage';
import { MutasiBarang, MutasiKas, ReceiptScope } from '../types';
import { ProjectReceiptAlbumModal } from './ProjectReceiptAlbumModal';

const ReceiptViewerModal = lazy(() =>
  import('./ReceiptViewerModal').then((m) => ({ default: m.ReceiptViewerModal }))
);

export const ReceiptAlbumView: React.FC = () => {
  const {
    stockMutations,
    projectReceipts,
    cashMutations,
    activeRole,
    canViewFinancials,
    tenantBranding,
    activeProjectId,
    user,
    refreshData,
    refreshProjectReceipts,
    goBack,
  } = useApp();

  const isFinancialHidden = activeRole === 'Viewer/Pengamat' || !canViewFinancials;

  const albumItems = useMemo(() => {
    const visibleReceipts = isFinancialHidden
      ? projectReceipts.filter((pr) => pr.receipt_scope !== 'KAS_OPERASIONAL')
      : projectReceipts;
    return buildProjectReceiptAlbum(
      stockMutations,
      visibleReceipts,
      isFinancialHidden ? [] : cashMutations,
      tenantBranding.clientName
    );
  }, [stockMutations, projectReceipts, cashMutations, isFinancialHidden, tenantBranding.clientName]);

  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerPrimaryStock, setViewerPrimaryStock] = useState<MutasiBarang | null>(null);
  const [viewerRelatedStock, setViewerRelatedStock] = useState<MutasiBarang[]>([]);
  const [viewerPrimaryCash, setViewerPrimaryCash] = useState<MutasiKas | null>(null);
  const [viewerRelatedCash, setViewerRelatedCash] = useState<MutasiKas[]>([]);
  const [viewerScope, setViewerScope] = useState<ReceiptScope | undefined>(undefined);

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header Halaman Album Terpadu */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={goBack}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Kembali</span>
          </button>
          <div>
            <div className="flex items-center gap-2">
              <Images className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
                Album Nota &amp; Kuitansi
              </h1>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Pusat bukti fisik tunggal untuk Mutasi Barang &amp; Mutasi Dana ({tenantBranding.projectName})
            </p>
          </div>
        </div>
      </div>

      <ProjectReceiptAlbumModal
        isOpen={true}
        mode="page"
        onClose={goBack}
        albumItems={albumItems}
        currentUser={user}
        projectId={activeProjectId}
        hideCashDetails={isFinancialHidden}
        onOpenReceiptViewer={(mut, related) => {
          setViewerPrimaryStock(mut);
          setViewerRelatedStock(related);
          setViewerPrimaryCash(null);
          setViewerRelatedCash([]);
          setViewerScope('BELANJA_BARANG');
          setViewerOpen(true);
        }}
        onOpenCashReceiptViewer={(cash, relatedCash, relatedStock, scope) => {
          setViewerPrimaryCash(cash);
          setViewerRelatedCash(relatedCash);
          setViewerPrimaryStock(relatedStock[0] || null);
          setViewerRelatedStock(relatedStock);
          setViewerScope(scope);
          setViewerOpen(true);
        }}
        onDataChanged={async () => {
          await Promise.all([refreshData(), refreshProjectReceipts()]);
        }}
      />

      <Suspense fallback={null}>
        {viewerOpen && (
          <ReceiptViewerModal
            isOpen={viewerOpen}
            onClose={() => setViewerOpen(false)}
            primaryMutation={viewerPrimaryStock}
            allMutationsInReceipt={viewerRelatedStock}
            primaryCashMutation={isFinancialHidden ? null : viewerPrimaryCash}
            allCashMutationsInReceipt={isFinancialHidden ? [] : viewerRelatedCash}
            receiptScope={isFinancialHidden ? 'BELANJA_BARANG' : viewerScope}
            hideFinancialDetails={isFinancialHidden}
          />
        )}
      </Suspense>
    </div>
  );
};
