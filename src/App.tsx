import React, { useState, Suspense, lazy } from 'react';
import { Analytics } from '@vercel/analytics/react';
import { SpeedInsights } from '@vercel/speed-insights/react';
import { AppProvider, useApp } from './context/AppContext';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { DashboardView } from './components/DashboardView';
import { InventoryView } from './components/InventoryView';
import { SettingsView } from './components/SettingsView';
import { RfinARequestView } from './components/RfinARequestView';
import { RfinBInputView } from './components/RfinBInputView';
import { NotificationBanner } from './components/NotificationBanner';
import { AuthGate } from './components/AuthGate';
import { LiveVoiceAssistantModal } from './components/LiveVoiceAssistantModal';
import { ItemBarang, JenisMutasiBarang, JenisMutasiKas, KategoriMutasiKas } from './types';

// Code-splitting Lazy Loading untuk view-view besar demi optimasi INP (Interaction to Next Paint)
const StockMutationView = lazy(() =>
  import('./components/StockMutationView').then((m) => ({ default: m.StockMutationView }))
);
const CashflowView = lazy(() =>
  import('./components/CashflowView').then((m) => ({ default: m.CashflowView }))
);
const DailyProgressView = lazy(() =>
  import('./components/DailyProgressView').then((m) => ({ default: m.DailyProgressView }))
);
const ReportsView = lazy(() =>
  import('./components/ReportsView').then((m) => ({ default: m.ReportsView }))
);
const PersonalDashboardView = lazy(() =>
  import('./components/PersonalDashboardView').then((m) => ({ default: m.PersonalDashboardView }))
);
const PlatformConsole = lazy(() =>
  import('./components/PlatformConsole').then((m) => ({ default: m.PlatformConsole }))
);
const CompanyConsole = lazy(() =>
  import('./components/CompanyConsole').then((m) => ({ default: m.CompanyConsole }))
);
const VerificationPortal = lazy(() =>
  import('./components/VerificationPortal').then((m) => ({ default: m.VerificationPortal }))
);
const LandingPageView = lazy(() =>
  import('./components/LandingPageView').then((m) => ({ default: m.LandingPageView }))
);
const ReceiptAlbumView = lazy(() =>
  import('./components/ReceiptAlbumView').then((m) => ({ default: m.ReceiptAlbumView }))
);

const ViewFallback: React.FC = () => (
  <div className="flex flex-col items-center justify-center min-h-[360px] p-8 text-center animate-in fade-in duration-100">
    <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mb-2.5"></div>
    <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Memuat tampilan...</span>
  </div>
);

const MainApp: React.FC = () => {
  const { currentView, appMode, activeRole, canViewFinancials, rolePermissions } = useApp();
  const isClientObserver = activeRole === 'Viewer/Pengamat';
  const isContractorObserver = activeRole === 'Pengamat Kontraktor';
  const isViewer = isClientObserver;
  const hasFinancialAccess = !isClientObserver && Boolean(canViewFinancials);
  const canWriteStock =
    !isClientObserver && !isContractorObserver && Boolean(rolePermissions?.canIssue ?? true);
  const [isStockModalOpen, setIsStockModalOpen] = useState(false);
  const [preselectedStockItem, setPreselectedStockItem] = useState<ItemBarang | null>(null);
  const [preselectedStockType, setPreselectedStockType] = useState<JenisMutasiBarang>('MASUK');
  const [isCashModalOpen, setIsCashModalOpen] = useState(false);
  const [preselectedCashType, setPreselectedCashType] = useState<JenisMutasiKas>('KELUAR');
  const [preselectedCashCategory, setPreselectedCashCategory] = useState<KategoriMutasiKas | undefined>(undefined);
  const [preselectedCashPurpose, setPreselectedCashPurpose] = useState<string | undefined>(undefined);

  const handleOpenStockModal = (type: JenisMutasiBarang = 'MASUK', item: ItemBarang | null = null) => {
    if (!canWriteStock) return;
    setPreselectedStockType(type);
    setPreselectedStockItem(item);
    setIsStockModalOpen(true);
  };

  const handleOpenCashModal = (
    type: JenisMutasiKas = 'KELUAR',
    category?: KategoriMutasiKas,
    purpose?: string
  ) => {
    if (!hasFinancialAccess) return;
    setPreselectedCashType(type);
    setPreselectedCashCategory(category);
    setPreselectedCashPurpose(purpose);
    setIsCashModalOpen(true);
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-sans transition-colors">
      <Header />
      <div className="flex-1 flex flex-col md:flex-row">
        <Sidebar />
        <main className="flex-1 p-3 sm:p-5 lg:p-8 max-w-7xl w-full mx-auto overflow-y-auto touch-scroll">
          {/* Kotak Notifikasi / Undangan Resmi In-House */}
          <NotificationBanner />

          <Suspense fallback={<ViewFallback />}>
            {/* Landing Page & Portal Verifikasi (Dapat Diakses dari Mode Mana Saja) */}
            {currentView === 'landing' && <LandingPageView />}
            {currentView === 'verification' && <VerificationPortal />}

            {/* Mode PSA */}
            {currentView !== 'landing' && currentView !== 'verification' && appMode === 'PSA' && <PlatformConsole />}

            {/* Mode CSA */}
            {currentView !== 'landing' && currentView !== 'verification' && appMode === 'CSA' && <CompanyConsole />}

            {/* Mode Personal */}
            {currentView !== 'landing' && currentView !== 'verification' && appMode === 'PERSONAL' && (
              <>
                {currentView === 'rfin-a-request' ? (
                  <RfinARequestView />
                ) : currentView === 'rfin-b-input' ? (
                  <RfinBInputView />
                ) : currentView === 'settings' ? (
                  <SettingsView />
                ) : (
                  <PersonalDashboardView />
                )}
              </>
            )}

            {/* Mode Impersonate (Operasional Modul Proyek — dengan Fallback Aman Anti Blank-Screen) */}
            {currentView !== 'landing' && currentView !== 'verification' && appMode === 'IMPERSONATE' && (
              <>
                {currentView === 'rfin-b-input' ? (
                  <RfinBInputView />
                ) : currentView === 'rfin-a-request' ? (
                  <RfinARequestView />
                ) : currentView === 'inventory' && !isClientObserver ? (
                  <InventoryView
                    onQuickMutate={(item, type) => handleOpenStockModal(type, item)}
                    canMutate={canWriteStock}
                  />
                ) : currentView === 'stock-mutations' && !isClientObserver ? (
                  <StockMutationView
                    isModalOpen={isStockModalOpen}
                    setIsModalOpen={setIsStockModalOpen}
                    preselectedItem={preselectedStockItem}
                    preselectedType={preselectedStockType}
                  />
                ) : currentView === 'cashflow' && hasFinancialAccess ? (
                  <CashflowView
                    isModalOpen={isCashModalOpen}
                    setIsModalOpen={setIsCashModalOpen}
                    defaultType={preselectedCashType}
                    defaultCategory={preselectedCashCategory}
                    defaultPurpose={preselectedCashPurpose}
                  />
                ) : currentView === 'cashflow' ? (
                  <DashboardView
                    onOpenStockModal={handleOpenStockModal}
                    onOpenCashModal={handleOpenCashModal}
                  />
                ) : currentView === 'daily-progress' ? (
                  <DailyProgressView
                    onOpenStockModal={canWriteStock ? handleOpenStockModal : undefined}
                    onOpenCashModal={hasFinancialAccess ? handleOpenCashModal : undefined}
                  />
                ) : currentView === 'receipt-album' && !isClientObserver ? (
                  <ReceiptAlbumView />
                ) : currentView === 'reports' ? (
                  <ReportsView />
                ) : currentView === 'settings' && !isClientObserver ? (
                  <SettingsView />
                ) : (
                  <DashboardView
                    onOpenStockModal={handleOpenStockModal}
                    onOpenCashModal={handleOpenCashModal}
                  />
                )}
              </>
            )}
          </Suspense>
        </main>
      </div>

      {/* Modal Dialog Pop-up Transaksi (HANYA dimount saat modal benar-benar terbuka demi optimalisasi INP & memori) */}
      <Suspense fallback={null}>
        {isStockModalOpen && currentView !== 'stock-mutations' && appMode === 'IMPERSONATE' && (
          <StockMutationView
            isModalOpen={isStockModalOpen}
            setIsModalOpen={setIsStockModalOpen}
            preselectedItem={preselectedStockItem}
            preselectedType={preselectedStockType}
            modalOnly
          />
        )}
        {isCashModalOpen && currentView !== 'cashflow' && appMode === 'IMPERSONATE' && hasFinancialAccess && (
          <CashflowView
            isModalOpen={isCashModalOpen}
            setIsModalOpen={setIsCashModalOpen}
            defaultType={preselectedCashType}
            defaultCategory={preselectedCashCategory}
            defaultPurpose={preselectedCashPurpose}
            modalOnly
          />
        )}
      </Suspense>

      {/* Asisten Suara Mengambang Percakapan Langsung (Zero-Menu Live AI) */}
      <LiveVoiceAssistantModal />
    </div>
  );
};

export default function App() {
  const [publicVerifyId, setPublicVerifyId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('verify_doc');
  });

  if (publicVerifyId) {
    return (
      <AppProvider>
        <Suspense fallback={<ViewFallback />}>
          <div className="min-h-screen bg-slate-50 dark:bg-slate-950 p-3 sm:p-6 lg:p-8">
            <VerificationPortal
              publicDocId={publicVerifyId}
              onExitToAuth={() => {
                const url = new URL(window.location.href);
                url.searchParams.delete('verify_doc');
                window.history.replaceState({}, '', url.toString());
                setPublicVerifyId(null);
              }}
            />
          </div>
        </Suspense>
      </AppProvider>
    );
  }

  return (
    <AuthGate>
      <AppProvider>
        <MainApp />
        <Analytics />
        <SpeedInsights />
      </AppProvider>
    </AuthGate>
  );
}
