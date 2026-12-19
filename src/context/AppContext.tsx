import React, { createContext, useContext, useEffect, useState, useCallback, useMemo, startTransition } from 'react';
import {
  ItemBarang,
  MutasiBarang,
  MutasiKas,
  DokumenLaporan,
  UserProfile,
  SupabaseConfig,
  AvailabilityStatus,
  BoqSection,
  AppMode,
  ImpersonateRole,
  StatusDokumenWorkflow,
  PhysicalMaterialItem,
  PhysicalBudgetLine,
  BebanBiaya,
  TenantBranding,
  ProjectReceipt,
  DocumentAudiencePov,
  MetodePembayaran,
  StatusBuktiKas,
  StatusKasbon,
  ProjectModuleCode,
  PoPaymentTerms,
  PurchaseOrder,
  PurchaseOrderItem,
  SupplierStore,
  CustomRolePermissions,
  DailyProgressReport,
  DailyClientRequest,
  DailyClientRequestStatus,
  DailyReportReviewMeta,
  DailyWeatherCondition,
  DailyWeatherImpact,
  ProjectWeatherLog,
  ProjectSchedule,
  ProjectScheduleItem,
  ProjectScheduleRevision,
  ProjectMediaAsset,
  ProjectMediaType,
  ScheduleWeeklyActualPoint,
  ProjectReelChannel,
  ProjectMediaReactionKey,
  ClientFeedbackTag,
} from '../types';
import {
  createDefaultHseChecklist,
  DailyProgressKpiSummary,
  extractLocalDateFromIso,
  generateDailyReportNo,
  getDailyReportStatusDisplay,
  getLocalDateIso,
  suggestNextDayNumber,
  summarizeDailyProgressMetrics,
  validateDailyProgressTransition,
} from '../lib/dailyProgressEngine';
import {
  buildAutoDailyReportFromSchedule,
  evaluateContractorClientMitigation,
  evaluateReportCorrectionAccess,
  getRoleHierarchyRank,
  recalculateScheduleWeightsFromBoq,
  upsertWeeklyActualSeries,
} from '../lib/scheduleEngine';
import {
  getStoredConfig,
  getStoredUser,
  saveStoredUser,
  DEFAULT_USER,
  getSupabaseClient,
  signOutSupabase,
  resolveMyActiveContext,
  ActiveContext
} from '../lib/supabase';
import {
  CashReplacementInputOptions,
  CashSummaryMetrics,
  computeCashSummaryMetrics,
  computeRunningCashBalances,
  countPendingCashApprovals,
  countPendingDocumentApprovals,
  countPendingStockApprovals,
  deriveBebanBiayaFromCategory,
  isCashRowExcluded,
  KasbonSettlementInput,
  planCashCancellationDomino,
  planCashReplacementDomino,
  planKasbonSettlement,
  resolveCashEvalContext,
  validateSerialWorkflowTransition,
} from '../lib/cashflowEngine';
import {
  createProjectReceipt,
  downgradeReceiptScopeToBelanjaBarang,
  saveSupplierStore,
  upgradeReceiptScopeToTerpadu,
} from '../lib/receiptStorage';
import {
  deduplicateSupplierStores,
  formatCanonicalEntityLabel,
  isNonStoreSystemPlaceholder,
  resolveCanonicalEntity,
} from '../lib/entityDeduplication';
import {
  computeDueDateFromTerms,
  computePoPaymentProgress,
  computePoReceiveProgress,
  computeProcurementSummaryMetrics,
  countPendingPoApprovals,
  generateNextPoNumber,
  ProcurementSummaryMetrics,
} from '../lib/procurementEngine';
import { ENABLE_PROCUREMENT_MODULE } from '../lib/featureFlags';

export type CashflowTabKey = 'SUMMARY' | 'RECONCILIATION' | 'JOURNAL' | 'DOCUMENTS';
export type ProcurementTabKey = 'NEEDS_STORES' | 'PO_LIST' | 'DELIVERIES' | 'DOCUMENTS';

export interface CreatePurchaseOrderInput {
  po_no?: string;
  store_id?: string | null;
  nama_toko: string;
  toko_kontak?: string;
  tanggal_po: string;
  estimasi_tiba?: string | null;
  payment_terms: PoPaymentTerms;
  jatuh_tempo_bayar?: string | null;
  dp_amount_rp?: number;
  catatan_toko?: string;
  items: Array<{
    boq_item_id?: string | null;
    nama_barang: string;
    satuan: string;
    qty_pesan: number;
    harga_satuan_po: number;
    harga_pagu_boq: number;
    catatan?: string;
  }>;
}

export interface ReceivePurchaseOrderInput {
  poId: string;
  tanggal: string;
  nomor_surat_jalan?: string;
  pic_penerima: string;
  catatan?: string;
  lampiran_nota_urls?: string[];
  items: Array<{
    po_item_id: string;
    qty_terima: number;
  }>;
}

export interface PayPurchaseOrderInput {
  poId: string;
  jumlah_rp: number;
  tanggal: string;
  payment_method: MetodePembayaran;
  pic: string;
  nomor_kuitansi?: string;
  lampiran_nota_urls?: string[];
  catatan?: string;
  jenis_bayar?: 'DP' | 'PELUNASAN' | 'SEBAGIAN';
}

function stableStringify(value: any): string {
  if (Array.isArray(value)) {
    return '[' + value.map((item) => (item === undefined ? 'null' : stableStringify(item))).join(',') + ']';
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

async function computeDeterministicSha256(snapshot: Record<string, unknown>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(stableStringify(snapshot)));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export interface RolePermissions {
  canRead: boolean;
  canIssue: boolean;
  canInitiateBatalGanti: boolean;
  canInstructBatalGanti: boolean;
  canCheck: boolean;
  canApprove: boolean;
  canAcknowledge: boolean;
}

export function getRolePermissions(role: ImpersonateRole): RolePermissions {
  switch (role) {
    case 'Clerk':
      return { canRead: true, canIssue: true, canInitiateBatalGanti: true, canInstructBatalGanti: false, canCheck: false, canApprove: false, canAcknowledge: false };
    case 'Foreman':
      return { canRead: true, canIssue: false, canInitiateBatalGanti: false, canInstructBatalGanti: true, canCheck: true, canApprove: false, canAcknowledge: false };
    case 'Spv.':
      return { canRead: true, canIssue: false, canInitiateBatalGanti: false, canInstructBatalGanti: true, canCheck: true, canApprove: true, canAcknowledge: false };
    case 'Dept. Manager':
      return { canRead: true, canIssue: false, canInitiateBatalGanti: false, canInstructBatalGanti: true, canCheck: false, canApprove: true, canAcknowledge: true };
    case 'KTT/Proj. Manager':
      return { canRead: true, canIssue: false, canInitiateBatalGanti: false, canInstructBatalGanti: true, canCheck: false, canApprove: false, canAcknowledge: true };
    case 'CEO/Direktur':
      return { canRead: true, canIssue: false, canInitiateBatalGanti: false, canInstructBatalGanti: true, canCheck: false, canApprove: false, canAcknowledge: true };
    case 'Viewer/Pengamat':
    case 'Pengamat Kontraktor':
      return { canRead: true, canIssue: false, canInitiateBatalGanti: false, canInstructBatalGanti: false, canCheck: false, canApprove: false, canAcknowledge: false };
  }
}

interface AppContextType {
  activeContext: ActiveContext | null;
  activeWorkspaceId: string;
  activeProjectId: string;
  activeProject: ActiveContext['projects'][number] | null;
  hasActiveProjectScope: boolean;
  setActiveProjectId: (id: string) => void;
  refreshActiveContext: () => Promise<void>;
  refreshData: () => Promise<void>;
  setActiveWorkspaceId: (id: string) => void;
  items: ItemBarang[];
  physicalMaterials: PhysicalMaterialItem[];
  boqSections: BoqSection[];
  stockMutations: MutasiBarang[];
  cashMutations: MutasiKas[];
  purchaseOrders: PurchaseOrder[];
  supplierStores: SupplierStore[];
  documents: DokumenLaporan[];
  projectReceipts: ProjectReceipt[];
  dailyProgressReports: DailyProgressReport[];
  projectWeatherLogs: ProjectWeatherLog[];
  projectSchedule: ProjectSchedule | null;
  scheduleRevisions: ProjectScheduleRevision[];
  projectMediaAssets: ProjectMediaAsset[];
  addProjectMediaAsset: (params: {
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
    wbs_code?: string;
    daily_report_id?: string | null;
    post_group_id?: string | null;
    feeling_activity?: string | null;
    tagged_people?: string[];
  }) => Promise<{ success: boolean; message: string; asset?: ProjectMediaAsset }>;
  promoteMediaToOfficial: (assetId: string) => Promise<{ success: boolean; message: string }>;
  deleteProjectMediaAsset: (assetId: string) => Promise<{ success: boolean; message: string }>;
  linkMediaToDailyReport: (
    mediaIds: string[],
    dailyReportId: string | null
  ) => Promise<{ success: boolean; message: string }>;
  reactProjectMedia: (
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
  markMediaViewedByClient: (mediaIds: string[]) => Promise<void>;
  saveProjectSchedule: (
    draft: Omit<ProjectSchedule, 'id' | 'project_id' | 'workspace_id' | 'created_at' | 'updated_at'>,
    options?: { changeReason?: string; changeSource?: string }
  ) => Promise<{ success: boolean; message: string }>;
  updateScheduleWbsProgress: (
    updatedItems: ProjectScheduleItem[],
    correctionNote?: string,
    options?: { unlockIds?: string[]; updatedWeeklySeries?: ScheduleWeeklyActualPoint[] }
  ) => Promise<{ success: boolean; message: string }>;
  promoteNonBoqToAddendum: (payload: {
    txId: string;
    targetWbsCode?: string;
    namaBarang: string;
    satuan: string;
    qtyBoq: number;
    hargaSatuan: number;
    kategori?: string;
    catatanAddendum?: string;
    autoSyncSchedule?: boolean;
  }) => Promise<{ success: boolean; message: string; boqCode?: string }>;
  dailyProgressKpi: DailyProgressKpiSummary;
  startRainWeatherLog: (params?: {
    kondisi?: DailyWeatherCondition;
    dampak?: DailyWeatherImpact;
    catatan?: string;
  }) => Promise<{ success: boolean; message: string }>;
  stopRainWeatherLog: (
    logId: string,
    catatan?: string
  ) => Promise<{ success: boolean; message: string }>;
  addManualWeatherLog: (params: {
    log_date: string;
    start_time: string;
    end_time: string;
    kondisi: DailyWeatherCondition;
    dampak: DailyWeatherImpact;
    catatan?: string;
  }) => Promise<{ success: boolean; message: string }>;
  deleteWeatherLog: (logId: string) => Promise<{ success: boolean; message: string }>;
  pendingDailyProgressApprovalCount: number;
  saveDailyProgressReport: (
    input: Omit<DailyProgressReport, 'id' | 'project_id' | 'workspace_id' | 'created_at' | 'updated_at'> & { id?: string }
  ) => Promise<{ success: boolean; message: string; report?: DailyProgressReport }>;
  advanceDailyProgressWorkflow: (
    reportId: string,
    nextStatus: StatusDokumenWorkflow
  ) => Promise<{ success: boolean; message: string }>;
  updateDailyClientRequestStatus: (
    reportId: string,
    requestId: string,
    status: DailyClientRequestStatus,
    tanggapanKlien?: string
  ) => Promise<{ success: boolean; message: string }>;
  acknowledgeDailyProgressReport: (
    reportId: string
  ) => Promise<{ success: boolean; message: string }>;
  submitClientProgressReview: (params: {
    reportId: string;
    status: 'SEPAKAT' | 'BEDA_PANDANG';
    note?: string;
    wbsEstimates?: Record<string, { pct: number; note?: string }>;
  }) => Promise<{ success: boolean; message: string }>;
  createStandaloneClientRequest: (
    request: DailyClientRequest,
    targetDate?: string
  ) => Promise<{ success: boolean; message: string }>;
  batalDailyProgressReport: (
    reportId: string,
    reason: string
  ) => Promise<{ success: boolean; message: string }>;
  refreshProjectReceipts: () => Promise<void>;
  saveProjectStore: (store: Partial<SupplierStore> & { nama_toko: string }) => Promise<{ success: boolean; message: string; store?: SupplierStore | null }>;
  createPurchaseOrder: (input: CreatePurchaseOrderInput) => Promise<{ success: boolean; message: string; po?: PurchaseOrder }>;
  advancePurchaseOrderWorkflow: (poId: string, nextStatus: StatusDokumenWorkflow, customActorRole?: ImpersonateRole) => Promise<{ success: boolean; message: string }>;
  markPurchaseOrderSent: (poId: string) => Promise<{ success: boolean; message: string }>;
  receivePurchaseOrderItems: (input: ReceivePurchaseOrderInput) => Promise<{ success: boolean; message: string }>;
  payPurchaseOrder: (input: PayPurchaseOrderInput) => Promise<{ success: boolean; message: string }>;
  batalPurchaseOrder: (poId: string, reason: string) => Promise<{ success: boolean; message: string }>;
  gantiPurchaseOrder: (poId: string, newInput: CreatePurchaseOrderInput, reason: string) => Promise<{ success: boolean; message: string }>;
  user: UserProfile;
  supabaseConfig: SupabaseConfig;
  currentView: string;
  setCurrentView: (view: string) => void;
  goBack: () => void;
  previousView: string | null;
  verifyingDocId: string | null;
  setVerifyingDocId: (id: string | null) => void;
  addStockMutation: (mutation: Omit<MutasiBarang, 'id' | 'stok_sebelum' | 'stok_sesudah'>) => Promise<{ success: boolean; message: string; id?: string }>;
  reverseStockMutation: (id: string, reason: string) => Promise<{ success: boolean; message: string }>;
  batalStockMutation: (id: string, reason: string) => Promise<{ success: boolean; message: string }>;
  gantiStockMutation: (id: string, newMutation: Omit<MutasiBarang, 'id' | 'stok_sebelum' | 'stok_sesudah'>, reason: string) => Promise<{ success: boolean; message: string }>;
  advanceStockWorkflow: (id: string, nextStatus: StatusDokumenWorkflow) => Promise<{ success: boolean; message: string }>;
  addCashMutation: (cash: Omit<MutasiKas, 'id' | 'saldo_setelah'>) => Promise<{ success: boolean; message: string }>;
  reverseCashMutation: (id: string, reason: string) => Promise<{ success: boolean; message: string }>;
  batalCashMutation: (id: string, reason: string) => Promise<{ success: boolean; message: string }>;
  gantiCashMutation: (
    id: string,
    newMutation: Omit<MutasiKas, 'id' | 'saldo_setelah'>,
    reason: string,
    options?: CashReplacementInputOptions
  ) => Promise<{ success: boolean; message: string }>;
  advanceCashWorkflow: (id: string, nextStatus: StatusDokumenWorkflow) => Promise<{ success: boolean; message: string }>;
  lengkapiBuktiCashMutation: (
    targetTx: MutasiKas,
    proof: {
      nomor_kuitansi?: string;
      nama_toko?: string;
      toko_kontak?: string;
      tanggal_nota?: string;
      lampiran_nota_urls: string[];
      receipt_id?: string;
      catatan?: string;
      reason?: string;
    }
  ) => Promise<{ success: boolean; message: string }>;
  selesaikanKasbonMutation: (input: KasbonSettlementInput) => Promise<{ success: boolean; message: string }>;
  issueOfficialDocument: (params: {
    jenis: 'MUTASI_STOK' | 'MUTASI_KAS' | 'PO_PENGADAAN' | 'INVENTARIS_LENGKAP' | 'GABUNGAN_PROYEK';
    judul: string;
    periode: string;
    ringkasan: string;
    total_nilai_atau_item: string;
    audience_pov?: DocumentAudiencePov;
    extraSnapshot?: Record<string, unknown>;
  }) => Promise<{ success: boolean; message: string }>;
  advanceDocumentWorkflow: (
    dbId: string,
    nextStatus: StatusDokumenWorkflow,
    customActorRole?: ImpersonateRole
  ) => Promise<{ success: boolean; message: string }>;
  batalOfficialDocument: (dbId: string, reason: string) => Promise<{ success: boolean; message: string }>;
  gantiOfficialDocument: (
    dbId: string,
    params: {
      jenis: 'MUTASI_STOK' | 'MUTASI_KAS' | 'PO_PENGADAAN' | 'INVENTARIS_LENGKAP' | 'GABUNGAN_PROYEK';
      judul: string;
      periode: string;
      ringkasan: string;
      total_nilai_atau_item: string;
      audience_pov?: DocumentAudiencePov;
      extraSnapshot?: Record<string, unknown>;
    },
    reason: string
  ) => Promise<{ success: boolean; message: string }>;
  logout: () => Promise<void>;
  updateUserProfile: (updates: Partial<UserProfile>) => Promise<void>;
  totalStockAssetValue: number;
  currentCashBalance: number;
  outOfStockCount: number;
  lowStockCount: number;
  availableStockCount: number;
  cashSummaryMetrics: CashSummaryMetrics;
  procurementSummary: ProcurementSummaryMetrics;
  cashCriticalAlertCount: number;
  cashActionBadgeCount: number;
  pendingStockApprovalCount: number;
  pendingCashApprovalCount: number;
  pendingPoApprovalCount: number;
  pendingDocumentApprovalCount: number;
  pendingApprovalCount: number;
  cashTargetTab: CashflowTabKey | null;
  setCashTargetTab: (tab: CashflowTabKey | null) => void;
  stockTargetTab: string | null;
  setStockTargetTab: (tab: string | null) => void;
  stockFocusContext: import('../types').StockWarehouseFocusContext | null;
  setStockFocusContext: (ctx: import('../types').StockWarehouseFocusContext | null) => void;
  procurementTargetTab: ProcurementTabKey | null;
  setProcurementTargetTab: (tab: ProcurementTabKey | null) => void;
  dailyProgressTargetTab: 'REPORTS' | 'SCHEDULE' | 'MEDIA' | 'CLIENT_REQUESTS' | 'WEATHER' | null;
  setDailyProgressTargetTab: (
    tab: 'REPORTS' | 'SCHEDULE' | 'MEDIA' | 'CLIENT_REQUESTS' | 'WEATHER' | null
  ) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  dataReady: boolean;
  dataError: string | null;
  cashAccess: boolean;
  cashWriteAccess: boolean;
  cashHasEntries: boolean;
  recordedStockCount: number;
  unrecordedStockCount: number;
  stockWriteAccess: boolean;
  // Persona & Mode System (Sesuai Gambar 1 & Gambar 2)
  appMode: AppMode;
  setAppMode: (mode: AppMode) => void;
  activeRole: ImpersonateRole;
  setActiveRole: (role: ImpersonateRole) => void;
  activeCompany: { id: string; name: string; npwp: string; logoUrl?: string };
  setActiveCompany: React.Dispatch<React.SetStateAction<{ id: string; name: string; npwp: string; logoUrl?: string }>>;
  updateCompanyLogo: (logoUrl: string) => Promise<void>;
  tenantBranding: TenantBranding;
  rolePermissions: RolePermissions;
  canViewFinancials: boolean;
}

const AppContext = createContext<AppContextType | undefined>(undefined);
const THEME_KEY = 'proyek_cair_theme';
const APP_MODE_KEY = 'proyek_cair_app_mode';
const ACTIVE_ROLE_KEY = 'proyek_cair_active_role';

export function computeItemStatus(stok: number, minStok: number, hasHistory = true): AvailabilityStatus {
  if (!hasHistory) return 'Belum Dicatat';
  if (stok <= 0) return 'Tidak Tersedia';
  if (stok <= minStok) return 'Stok Menipis';
  return 'Tersedia';
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeContext, setActiveContext] = useState<ActiveContext | null>(null);
  const [activeWorkspaceId, setActiveWorkspaceIdState] = useState(
    () => localStorage.getItem('proyek_cair_active_workspace') || ''
  );
  const [activeProjectId, setActiveProjectIdState] = useState(
    () => localStorage.getItem('proyek_cair_active_project') || ''
  );
  const [user, setUser] = useState<UserProfile>(() => getStoredUser());
  const [supabaseConfig] = useState<SupabaseConfig>(() => getStoredConfig());
  const initialVerifyDoc = typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search).get('verify_doc') || null
    : null;
  const initialRfinParam = typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search).get('rfin')?.trim() || null
    : null;
  if (typeof window !== 'undefined' && initialRfinParam) {
    try {
      sessionStorage.setItem('proyek_cair_pending_rfin', initialRfinParam);
    } catch {}
  }
  const initialViewFromUrl = initialVerifyDoc
    ? 'verification'
    : initialRfinParam
    ? 'rfin-b-input'
    : 'landing';
  const [currentView, setCurrentViewRaw] = useState(initialViewFromUrl);
  const [viewHistory, setViewHistory] = useState<string[]>([initialViewFromUrl]);

  const setCurrentView = useCallback((view: string) => {
    startTransition(() => {
      setViewHistory(prev => {
        if (prev[prev.length - 1] === view) return prev;
        return [...prev, view];
      });
      setCurrentViewRaw(view);
    });
  }, []);

  const goBack = useCallback(() => {
    const nextHistory: typeof viewHistory = viewHistory.length > 1 ? viewHistory.slice(0, -1) : ['dashboard'];
    const target = nextHistory[nextHistory.length - 1] || 'dashboard';
    startTransition(() => {
      setViewHistory(nextHistory);
      setCurrentViewRaw(target);
    });
  }, [viewHistory]);

  const previousView = viewHistory.length > 1 ? viewHistory[viewHistory.length - 2] : null;
  const [verifyingDocId, setVerifyingDocId] = useState<string | null>(initialVerifyDoc);
  const [cashTargetTab, setCashTargetTab] = useState<CashflowTabKey | null>(null);
  const [stockTargetTab, setStockTargetTab] = useState<string | null>(null);
  const [stockFocusContext, setStockFocusContext] = useState<import('../types').StockWarehouseFocusContext | null>(null);
  const [procurementTargetTab, setProcurementTargetTab] = useState<ProcurementTabKey | null>(null);
  const [dailyProgressTargetTab, setDailyProgressTargetTab] = useState<
    'REPORTS' | 'SCHEDULE' | 'MEDIA' | 'CLIENT_REQUESTS' | 'WEATHER' | null
  >(null);
  const [dataReady, setDataReady] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  // App Mode & Impersonate State (Default aman selalu PERSONAL ala filosofi Coretax)
  const [appMode, setAppModeState] = useState<AppMode>(() => {
    try {
      const saved = localStorage.getItem(APP_MODE_KEY);
      if (saved === 'PERSONAL' || saved === 'IMPERSONATE' || saved === 'CSA' || saved === 'PSA') return saved;
    } catch {}
    return 'PERSONAL';
  });

  const [activeRole, setActiveRoleState] = useState<ImpersonateRole>(() => {
    try {
      const saved = localStorage.getItem(ACTIVE_ROLE_KEY) as ImpersonateRole;
      if (
        [
          'Clerk',
          'Foreman',
          'Spv.',
          'Dept. Manager',
          'KTT/Proj. Manager',
          'CEO/Direktur',
          'Viewer/Pengamat',
          'Pengamat Kontraktor',
        ].includes(saved)
      ) {
        return saved;
      }
    } catch {}
    return 'Clerk';
  });

  const [activeCompany, setActiveCompany] = useState<{ id: string; name: string; npwp: string; logoUrl?: string }>({
    id: '',
    name: 'Akun Pribadi',
    npwp: '',
    logoUrl: ''
  });
  const [activeClientName, setActiveClientName] = useState<string>('');

  const setAppMode = (mode: AppMode) => {
    setAppModeState(mode);
    localStorage.setItem(APP_MODE_KEY, mode);
    // Set default view: PERSONAL default ke landing (katalog & beranda), mode lain ke dashboard
    if (mode === 'PERSONAL') {
      setCurrentView('landing');
    } else {
      setCurrentView('dashboard');
    }
  };

  const setActiveRole = (role: ImpersonateRole) => {
    setActiveRoleState(role);
    localStorage.setItem(ACTIVE_ROLE_KEY, role);
  };

  const activeProject = activeContext?.projects.find(p => p.id === activeProjectId && p.workspace_id === activeWorkspaceId) || null;
  const hasActiveProjectScope = Boolean(activeContext && activeProject && activeContext.projects.some(p => p.id === activeProject.id && p.workspace_id === activeWorkspaceId));

  // Wewenang Dinamis: Menggabungkan wewenang standar peran + wewenang kustom yang diberikan CSA via RFIN-B
  const rolePermissions = useMemo<RolePermissions>(() => {
    const base = getRolePermissions(activeRole);
    const custom = activeProject?.custom_permissions;
    if (custom && typeof custom === 'object') {
      return {
        canRead: true,
        canIssue: custom.canIssue !== undefined ? Boolean(custom.canIssue) : base.canIssue,
        canCheck: custom.canCheck !== undefined ? Boolean(custom.canCheck) : base.canCheck,
        canApprove: custom.canApprove !== undefined ? Boolean(custom.canApprove) : base.canApprove,
        canAcknowledge: custom.canAcknowledge !== undefined ? Boolean(custom.canAcknowledge) : base.canAcknowledge,
        canInitiateBatalGanti: custom.canInitiateBatalGanti !== undefined ? Boolean(custom.canInitiateBatalGanti) : base.canInitiateBatalGanti,
        canInstructBatalGanti: custom.canInstructBatalGanti !== undefined ? Boolean(custom.canInstructBatalGanti) : base.canInstructBatalGanti
      };
    }
    return base;
  }, [activeRole, activeProject?.custom_permissions]);

  const setActiveWorkspaceId = (id: string) => {
    setActiveWorkspaceIdState(prev => {
      if (prev !== id) {
        setActiveProjectIdState('');
        localStorage.removeItem('proyek_cair_active_project');
      }
      return id;
    });
    localStorage.setItem('proyek_cair_active_workspace', id);
  };

  const setActiveProjectId = (id: string) => {
    setActiveProjectIdState(id);
    localStorage.setItem('proyek_cair_active_project', id);
  };

  const refreshActiveContext = async () => {
    try {
      const next = await resolveMyActiveContext();
      setActiveContext(next);

      const latestStored = getStoredUser();
      if (latestStored?.id) {
        setUser(latestStored);
      }

      const isPlatformAdmin = Boolean(next.is_platform_super_admin);
      const isCompanyAdmin = (next.workspaces || []).some(w => w.type === 'COMPANY' && (w as any).is_company_super_admin);
      const hasProjects = (next.projects || []).length > 0;

      // Pengamanan E2E: Cegah akun tanpa wewenang proyek masuk ke mode IMPERSONATE
      if (appMode === 'IMPERSONATE' && !hasProjects) {
        if (isCompanyAdmin) {
          setAppModeState('CSA');
        } else if (isPlatformAdmin) {
          setAppModeState('PSA');
        } else {
          setAppModeState('PERSONAL');
        }
      }

      if (next.workspaces.length > 0) {
        const companyWs = next.workspaces.find(w => w.type === 'COMPANY');
        if (companyWs) {
          setActiveCompany({
            id: companyWs.company_id || companyWs.id,
            name: companyWs.name || 'Perusahaan',
            npwp: (companyWs as any).company_npwp || (companyWs as any).npwp || '',
            logoUrl: (companyWs as any).company_logo_url || ''
          });
        } else {
          setActiveCompany({
            id: '',
            name: 'Akun Pribadi',
            npwp: '',
            logoUrl: ''
          });
        }
      } else {
        setActiveCompany({
          id: '',
          name: 'Akun Pribadi',
          npwp: ''
        });
      }
    } catch {
      // Ignored
    }
  };

  const [items, setItems] = useState<ItemBarang[]>([]);
  const [physicalMaterials, setPhysicalMaterials] = useState<PhysicalMaterialItem[]>([]);
  const [boqSections, setBoqSections] = useState<BoqSection[]>([]);
  const [stockMutations, setStockMutations] = useState<MutasiBarang[]>([]);
  const [cashMutations, setCashMutations] = useState<MutasiKas[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [supplierStores, setSupplierStores] = useState<SupplierStore[]>([]);
  const [documents, setDocuments] = useState<DokumenLaporan[]>([]);
  const [projectReceipts, setProjectReceipts] = useState<ProjectReceipt[]>([]);
  const [dailyProgressReports, setDailyProgressReports] = useState<DailyProgressReport[]>([]);
  const [projectWeatherLogs, setProjectWeatherLogs] = useState<ProjectWeatherLog[]>([]);
  const [projectSchedule, setProjectSchedule] = useState<ProjectSchedule | null>(null);
  const [scheduleRevisions, setScheduleRevisions] = useState<ProjectScheduleRevision[]>([]);
  const [projectMediaAssets, setProjectMediaAssets] = useState<ProjectMediaAsset[]>([]);

  const cashWriteAccess = appMode === 'IMPERSONATE'
    ? rolePermissions.canIssue
    : (Boolean(activeProject?.permissions.includes('cash.transaction.create')) || rolePermissions.canIssue);
  const stockWriteAccess = appMode === 'IMPERSONATE'
    ? rolePermissions.canIssue
    : (Boolean(activeProject?.permissions.includes('inventory.movement.create')) || rolePermissions.canIssue);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const v = localStorage.getItem(THEME_KEY);
      if (v === 'dark' || v === 'light') return v;
    } catch {}
    return 'dark';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  const toggleTheme = () => setTheme(v => (v === 'light' ? 'dark' : 'light'));

  const refreshData = async () => {
    const next = await resolveMyActiveContext();
    setActiveContext(next);

    const isPlatformAdmin = Boolean(next.is_platform_super_admin);
    const isCompanyAdmin = (next.workspaces || []).some(w => w.type === 'COMPANY' && (w as any).is_company_super_admin);
    const hasProjects = (next.projects || []).length > 0;

    let effectiveMode = appMode;
    const savedMode = localStorage.getItem(APP_MODE_KEY);
    if (!savedMode) {
      if (isPlatformAdmin) {
        effectiveMode = 'PSA';
        setAppModeState('PSA');
      } else if (isCompanyAdmin) {
        effectiveMode = 'CSA';
        setAppModeState('CSA');
      } else if (hasProjects) {
        effectiveMode = 'IMPERSONATE';
        setAppModeState('IMPERSONATE');
      }
    } else if (effectiveMode === 'IMPERSONATE' && !hasProjects) {
      effectiveMode = isCompanyAdmin ? 'CSA' : isPlatformAdmin ? 'PSA' : 'PERSONAL';
      setAppModeState(effectiveMode);
    }

    const companyWs = next.workspaces.find(w => w.type === 'COMPANY');
    if (companyWs) {
      setActiveCompany({
        id: companyWs.company_id || companyWs.id,
        name: companyWs.name || 'Perusahaan',
        npwp: (companyWs as any).company_npwp || (companyWs as any).npwp || '',
        logoUrl: (companyWs as any).company_logo_url || ''
      });
    }

    // Ambil workspace aktif atau fallback ke company workspace pertama
    let targetWorkspaceId = activeWorkspaceId;
    if ((!targetWorkspaceId || (effectiveMode !== 'PERSONAL' && !next.workspaces.some(w => w.id === targetWorkspaceId && w.type === 'COMPANY'))) && next.workspaces.length > 0) {
      const comp = companyWs || next.workspaces[0];
      targetWorkspaceId = comp.id;
      setActiveWorkspaceIdState(targetWorkspaceId);
      localStorage.setItem('proyek_cair_active_workspace', targetWorkspaceId);
    }

    let selectedProject = next.projects.find(p => p.id === activeProjectId && p.workspace_id === targetWorkspaceId);
    if (!selectedProject && next.projects.length > 0) {
      selectedProject = next.projects.find(p => p.workspace_id === targetWorkspaceId) || next.projects[0];
      if (selectedProject) {
        setActiveProjectIdState(selectedProject.id);
        localStorage.setItem('proyek_cair_active_project', selectedProject.id);
        if (selectedProject.workspace_id && selectedProject.workspace_id !== targetWorkspaceId) {
          targetWorkspaceId = selectedProject.workspace_id;
          setActiveWorkspaceIdState(targetWorkspaceId);
          localStorage.setItem('proyek_cair_active_workspace', targetWorkspaceId);
        }
      }
    }

    // Isolasi E2E: Jika Akun Personal, PSA, atau tidak memiliki penugasan proyek yang sah,
    // data rahasia operasional tenant (BOQ, mutasi kas, stok) TIDAK dimuat.
    if (effectiveMode === 'PERSONAL' || effectiveMode === 'PSA' || next.projects.length === 0 || !selectedProject) {
      setItems([]);
      setPhysicalMaterials([]);
      setBoqSections([]);
      setStockMutations([]);
      setCashMutations([]);
      setPurchaseOrders([]);
      setSupplierStores([]);
      setDocuments([]);
      setProjectReceipts([]);
      setDailyProgressReports([]);
      setProjectWeatherLogs([]);
      setProjectSchedule(null);
      setScheduleRevisions([]);
      setProjectMediaAssets([]);
      setActiveClientName('');
      setDataReady(true);
      setDataError(null);
      return;
    }

    const client = getSupabaseClient();
    const [boqRes, sectionsRes, stockRes, cashRes, docsRes, reversalsRes, clientRelRes, receiptsRes, storesRes] = await Promise.all([
      client.from('boq_items').select('*').eq('project_id', selectedProject.id).eq('is_active', true).order('source_row'),
      client.from('boq_sections').select('*').eq('project_id', selectedProject.id).eq('is_active', true).order('sort_order'),
      client.from('inventory_transactions').select('*').eq('project_id', selectedProject.id).order('occurred_at', { ascending: true }).order('created_at', { ascending: true }),
      client.from('cash_transactions').select('*').eq('project_id', selectedProject.id).order('occurred_at', { ascending: true }).order('created_at', { ascending: true }),
      client.from('documents').select('*').eq('project_id', selectedProject.id).in('document_type', ['MUTASI_KAS', 'MUTASI_STOK', 'GABUNGAN_PROYEK', 'INVENTARIS_LENGKAP']).order('created_at', { ascending: false }),
      client.from('inventory_transaction_reversals').select('original_transaction_id').eq('project_id', selectedProject.id),
      client.from('project_client_relationships').select('client_name, relationship_type').eq('project_id', selectedProject.id).order('created_at', { ascending: true }),
      client.from('project_receipts').select('*').eq('project_id', selectedProject.id).order('created_at', { ascending: false }),
      client.from('supplier_stores').select('*').or(`project_id.eq.${selectedProject.id},project_id.is.null`).order('nama_toko', { ascending: true })
    ]);

    setProjectReceipts(receiptsRes.data || []);
    setSupplierStores(deduplicateSupplierStores((storesRes.data as SupplierStore[]) || []));
    setPurchaseOrders([]);

    const mainClientRow =
      (clientRelRes.data || []).find((r: any) => r.relationship_type === 'MAIN_CLIENT') ||
      (clientRelRes.data || [])[0];
    setActiveClientName(mainClientRow?.client_name || '');

    const reversedIds = new Set((reversalsRes.data || []).map((r: any) => r.original_transaction_id));

    // 1. Indeks Material Fisik dari data mentah boq_items (Prinsip: Satukan Masuk, Bedakan Keluar)
    const rawBoq = boqRes.data || [];
    const itemToKey = new Map<string, string>();
    const itemById = new Map<string, any>();
    const totalBoqByKey = new Map<string, number>();
    const posCountByKey = new Map<string, number>();
    rawBoq.forEach((b: any) => {
      itemById.set(b.id, b);
      const key = `${(b.description || '').trim().toLowerCase().replace(/\s+/g, ' ')}|${(b.uom || '').trim().toLowerCase()}`;
      itemToKey.set(b.id, key);
      totalBoqByKey.set(key, (totalBoqByKey.get(key) || 0) + (Number(b.quantity) || 0));
      posCountByKey.set(key, (posCountByKey.get(key) || 0) + 1);
    });

    // 2. Lacak Saldo Fisik Gudang Bersama (Satukan Masuk) & Serapan per Pos BOQ (Bedakan Keluar)
    const physicalBalance = new Map<string, number>();
    const physicalReceived = new Map<string, number>();
    const physicalConsumed = new Map<string, number>();
    const boqItemConsumed = new Map<string, number>();
    const stockHistory = new Set<string>();
    // Finansial Belanja Riil & Weighted Average per Jenis Material
    const physicalFinancialTotal = new Map<string, number>();
    const physicalFinancialQty = new Map<string, number>();
    const physicalLastPrice = new Map<string, { price: number; date: string }>();
    const physicalPendingInvoiceCount = new Map<string, number>();

    const stockRows: MutasiBarang[] = (stockRes.data || []).map((t: any) => {
      const targetItem = itemById.get(t.item_id);
      const key = targetItem
        ? itemToKey.get(t.item_id)!
        : `${(t.nama_barang || '').trim().toLowerCase().replace(/\s+/g, ' ')}|${(t.uom || '').trim().toLowerCase()}`;
      
      const beforePhysical = physicalBalance.get(key) || 0;
      const incoming = ['MASUK', 'PENYESUAIAN_MASUK'].includes(t.transaction_type);
      const isVoid = Boolean(
        t.is_batal ||
        t.is_ganti ||
        t.status_dokumen === 'BATAL' ||
        t.status_dokumen === 'DIGANTI' ||
        reversedIds.has(t.id)
      );
      const isStock = targetItem ? Boolean(targetItem.is_stock_item) : true;
      const qtyNum = Number(t.quantity) || 0;
      const delta = isVoid || !isStock ? 0 : incoming ? qtyNum : -qtyNum;
      const afterPhysical = beforePhysical + delta;

      if (!isVoid) {
        if (isStock) {
          physicalBalance.set(key, afterPhysical);
        }
        if (incoming) {
          if (isStock) {
            physicalReceived.set(key, (physicalReceived.get(key) || 0) + qtyNum);
          }

          const unitPrice = t.harga_satuan_beli != null ? Number(t.harga_satuan_beli) : null;
          if (unitPrice != null && unitPrice > 0) {
            const lineTotal = unitPrice * qtyNum;
            physicalFinancialTotal.set(key, (physicalFinancialTotal.get(key) || 0) + lineTotal);
            physicalFinancialQty.set(key, (physicalFinancialQty.get(key) || 0) + qtyNum);
            physicalLastPrice.set(key, { price: unitPrice, date: t.occurred_at || t.created_at });
          } else if (t.status_harga === 'NOTA_MENYUSUL' || t.status_harga === 'BELUM_DIKETAHUI') {
            physicalPendingInvoiceCount.set(key, (physicalPendingInvoiceCount.get(key) || 0) + 1);
          }
        } else {
          if (isStock) {
            physicalConsumed.set(key, (physicalConsumed.get(key) || 0) + qtyNum);
          }
          // Pemakaian Non-BOQ (VO / Beban Kontraktor) mengurangi stok fisik gudang,
          // tetapi TIDAK mengotori progres pemakaian pos BOQ kontrak.
          if (!t.is_non_boq) {
            boqItemConsumed.set(t.item_id, (boqItemConsumed.get(t.item_id) || 0) + qtyNum);
          }
        }
        if (t.item_id) stockHistory.add(t.item_id);
      }

      return {
        id: t.id,
        barang_id: t.item_id || '',
        nama_barang: t.nama_barang || targetItem?.description || 'Material',
        jenis: incoming ? 'MASUK' : 'KELUAR',
        jumlah: Number(t.quantity),
        satuan: t.uom || targetItem?.uom || 'Unit',
        tujuan_keperluan: t.purpose || t.location || t.notes || '-',
        pic_penerima_penyerah: t.counterparty || '-',
        nomor_surat_jalan: t.reference_no || undefined,
        tanggal: t.occurred_at || t.created_at,
        created_at: t.created_at || undefined,
        stok_sebelum: beforePhysical,
        stok_sesudah: afterPhysical,
        catatan: t.notes || undefined,
        source_name: t.source_name || undefined,
        destination_name: t.destination_name || undefined,
        recipient_name: t.recipient_name || undefined,
        owner_type: t.owner_type || 'KONTRAKTOR',
        purpose: t.purpose || undefined,
        beban_biaya: (t.beban_biaya as BebanBiaya) || 'KONTRAKTOR',
        is_custom_item: Boolean(t.is_custom_item),
        is_non_boq: Boolean(t.is_non_boq),
        non_boq_billing_type: (t.non_boq_billing_type as 'TAGIH_KLIEN' | 'BEBAN_KONTRAKTOR' | null) || null,
        allocation_group_id: t.allocation_group_id || null,
        created_by_name: t.created_by_name || t.created_by || 'Clerk',
        status_dokumen: (t.status_dokumen as StatusDokumenWorkflow) || (isVoid ? 'BATAL' : 'DITERBITKAN'),
        diperiksa_oleh: t.diperiksa_oleh || undefined,
        disetujui_oleh: t.disetujui_oleh || undefined,
        mengetahui_oleh: t.mengetahui_oleh || undefined,
        tte_qr_code: t.tte_qr_code || undefined,
        is_batal: Boolean(t.is_batal || t.status_dokumen === 'BATAL' || reversedIds.has(t.id)),
        is_ganti: Boolean(t.is_ganti || t.status_dokumen === 'DIGANTI'),
        referensi_ganti_id: t.referensi_ganti_id || undefined,
        alasan_batal_ganti: t.alasan_batal_ganti || undefined,
        harga_satuan_beli: t.harga_satuan_beli != null ? Number(t.harga_satuan_beli) : undefined,
        status_harga: t.status_harga || undefined,
        nama_item_aktual: t.nama_item_aktual || undefined,
        nomor_nota: t.reference_no || t.nomor_nota || undefined,
        tanggal_nota: t.tanggal_nota || undefined,
        nama_toko: t.nama_toko || t.source_name || undefined,
        toko_kontak: t.toko_kontak || undefined,
        total_nota_fisik: t.total_nota_fisik != null ? Number(t.total_nota_fisik) : undefined,
        lampiran_nota_urls: Array.isArray(t.lampiran_nota_urls) ? t.lampiran_nota_urls : [],
        receipt_id: t.receipt_id || undefined,
        po_id: t.po_id || undefined,
        po_item_id: t.po_item_id || undefined
      };
    });

    // 3. Petakan Item BOQ Terperinci dengan Alokasi FIFO Kedatangan Gudang (Mencegah Duplikasi Multi-Pos)
    const remainingReceivedPool = new Map<string, number>();
    physicalReceived.forEach((qty, key) => remainingReceivedPool.set(key, qty));

    const mappedItems: ItemBarang[] = rawBoq.map((b: any) => {
      const baseTarget = Number(b.quantity) || 0;
      const key = itemToKey.get(b.id)!;
      const totalBoqGabungan = totalBoqByKey.get(key) || baseTarget;
      const jumlahPosGabungan = posCountByKey.get(key) || 1;
      const physicalStock = Math.max(0, physicalBalance.get(key) || 0);
      const masukGudangTotal = physicalReceived.get(key) || 0;
      const terpakaiDiPosIni = boqItemConsumed.get(b.id) || 0;

      // Alokasi kedatangan material untuk pos ini:
      // - Untuk item 1 pos: seluruh kedatangan masuk ke pos ini
      // - Untuk item multi-pos: alokasikan secara berurutan (FIFO) dari pool penerimaan fisik yang ada
      let masukKePosIni = 0;
      if (jumlahPosGabungan === 1) {
        masukKePosIni = masukGudangTotal;
      } else {
        const poolAvailable = remainingReceivedPool.get(key) || 0;
        masukKePosIni = Math.min(baseTarget, poolAvailable);
        remainingReceivedPool.set(key, Math.max(0, poolAvailable - masukKePosIni));
      }

      // Sisa Kebutuhan Pemakaian di level pos (Dimensi Realisasi BOQ: target - terpakai)
      const sisaKebutuhanPos = Math.max(0, baseTarget - terpakaiDiPosIni);
      // Sisa Belum Tiba di Gudang (Dimensi Pengadaan: total target BOQ gabungan - total fisik masuk)
      const sisaBelumTibaGudang = Math.max(0, totalBoqGabungan - masukGudangTotal);
      
      const EPS = 0.0001;
      // Status Pemenuhan Pos BOQ (Baku & Murni Berdasarkan Realisasi Lapangan):
      // Pos baru 'Terpenuhi' jika terpasang/terpakai >= target, bukan sekadar barang baru tiba di gudang
      let statusPemenuhan: ItemBarang['status_pemenuhan'] = 'Belum dipenuhi';
      if (terpakaiDiPosIni >= baseTarget - EPS && baseTarget > 0) {
        statusPemenuhan = terpakaiDiPosIni > baseTarget + EPS ? 'Melebihi BOQ' : 'Terpenuhi';
      } else if (terpakaiDiPosIni > 0) {
        statusPemenuhan = 'Dalam pemenuhan';
      }

      const progress = baseTarget > 0 ? Math.min((terpakaiDiPosIni / baseTarget) * 100, 100) : 0;

      return {
        id: b.id,
        parent_section_id: b.parent_section_id || null,
        source_excel_row: b.source_excel_row ?? null,
        source_qty: b.quantity == null ? null : Number(b.quantity),
        source_uom: b.uom ?? null,
        kode_boq: b.boq_code,
        source_sheet: b.source_sheet,
        source_row: b.source_row,
        nama_barang: b.description,
        kategori: b.category || 'Tanpa kategori',
        qty_boq: baseTarget,
        qty_tambahan_disetujui: 0,
        target_kebutuhan_total: baseTarget,
        is_stock_item: Boolean(b.is_stock_item),
        has_stock_history: stockHistory.has(b.id) || masukGudangTotal > 0 || terpakaiDiPosIni > 0,
        qty_masuk_total: masukKePosIni,
        qty_keluar_total: terpakaiDiPosIni,
        qty_pemenuhan_sisa: sisaKebutuhanPos,
        total_boq_material_gabungan: totalBoqGabungan,
        jumlah_pos_material_gabungan: jumlahPosGabungan,
        sisa_belum_tiba_gudang: sisaBelumTibaGudang,
        progress_pemenuhan: progress,
        status_pemenuhan: statusPemenuhan,
        satuan: b.uom || 'Unit',
        harga_satuan: Number(b.unit_rate || 0),
        stok_saat_ini: physicalStock,
        stok_minimum: 0,
        status: computeItemStatus(physicalStock, 0, stockHistory.has(b.id) || masukGudangTotal > 0 || terpakaiDiPosIni > 0),
        keterangan: b.remarks || ''
      };
    });

    // 4. Kelompokkan Material Fisik Terpadu (Pemasukan Disatukan, Pengeluaran Dirincikan)
    const physicalGroupMap = new Map<string, {
      id: string;
      nama_barang: string;
      satuan: string;
      is_stock_item: boolean;
      total_qty_boq: number;
      budget_lines: PhysicalBudgetLine[];
    }>();

    mappedItems.forEach(item => {
      const key = itemToKey.get(item.id)!;
      if (!physicalGroupMap.has(key)) {
        physicalGroupMap.set(key, {
          id: item.id,
          nama_barang: item.nama_barang,
          satuan: item.satuan,
          is_stock_item: item.is_stock_item,
          total_qty_boq: 0,
          budget_lines: []
        });
      }
      const g = physicalGroupMap.get(key)!;
      g.total_qty_boq += item.qty_boq;
      if (item.is_stock_item) g.is_stock_item = true;
      g.budget_lines.push({
        id: item.id,
        kode_boq: item.kode_boq,
        kategori: item.kategori,
        qty_boq: item.qty_boq,
        qty_keluar_total: item.qty_keluar_total,
        sisa_anggaran: item.qty_pemenuhan_sisa,
        keterangan: item.keterangan
      });
    });

    const calculatedPhysicalMaterials: PhysicalMaterialItem[] = Array.from(physicalGroupMap.entries()).map(([key, g]) => {
      const totalBelanja = physicalFinancialTotal.get(key) || 0;
      const totalQtyFin = physicalFinancialQty.get(key) || 0;
      const avgPrice = totalQtyFin > 0 ? Math.round(totalBelanja / totalQtyFin) : undefined;
      const lastPriceInfo = physicalLastPrice.get(key);

      return {
        id: g.id,
        nama_barang: g.nama_barang,
        satuan: g.satuan,
        stok_fisik: physicalBalance.get(key) || 0,
        total_qty_boq: g.total_qty_boq,
        total_qty_masuk: physicalReceived.get(key) || 0,
        total_qty_keluar: physicalConsumed.get(key) || 0,
        is_stock_item: g.is_stock_item,
        budget_lines: g.budget_lines,
        total_nilai_belanja_riil: totalBelanja,
        harga_beli_rata_rata: avgPrice,
        harga_beli_terakhir: lastPriceInfo?.price,
        tanggal_beli_terakhir: lastPriceInfo?.date,
        count_nota_menyusul: physicalPendingInvoiceCount.get(key) || 0
      };
    });

    setPhysicalMaterials(calculatedPhysicalMaterials);

    const nameById = new Map(mappedItems.map(x => [x.id, x.nama_barang]));
    stockRows.forEach(x => {
      x.nama_barang = nameById.get(x.barang_id) || x.nama_barang || 'Item BOQ';
    });

    const rawCashRows: MutasiKas[] = (cashRes.data || []).map((t: any) => {
      const isBatalFlag = Boolean(t.is_batal || t.status_dokumen === 'BATAL');
      const isGantiFlag = Boolean(t.is_ganti || t.status_dokumen === 'DIGANTI');
      const isExcluded = isBatalFlag || isGantiFlag;
      const jenis = (t.transaction_type || 'KELUAR') as MutasiKas['jenis'];
      const category = (t.category || 'Lainnya') as MutasiKas['kategori_keperluan'];
      const urls: string[] = Array.isArray(t.lampiran_nota_urls) ? t.lampiran_nota_urls.filter(Boolean) : [];
      const resolvedStatusBukti: StatusBuktiKas =
        (t.status_bukti as StatusBuktiKas) ||
        (t.receipt_id && t.source_module === 'MUTASI_BARANG'
          ? 'REKONSILIASI_NOTA'
          : urls.length > 0
          ? 'TERLAMPIR'
          : 'TANPA_BUKTI');

      return {
        id: t.id,
        jenis,
        jumlah_rp: Number(t.amount),
        untuk_apa: t.description,
        kategori_keperluan: category,
        pic: t.pic || '-',
        nomor_kuitansi: t.reference_no || undefined,
        tanggal: t.occurred_at || t.created_at,
        created_at: t.created_at || undefined,
        saldo_setelah: 0,
        catatan: t.notes || undefined,
        created_by_name: t.created_by_name || undefined,
        payment_method: (t.payment_method as MetodePembayaran) || 'TUNAI',
        beban_biaya: (t.beban_biaya as BebanBiaya) || deriveBebanBiayaFromCategory(jenis, category),
        status_bukti: resolvedStatusBukti,
        boq_item_id: t.boq_item_id || undefined,
        is_kasbon: Boolean(t.is_kasbon || category === 'Panjar / Kasbon'),
        status_kasbon: (t.status_kasbon as StatusKasbon) || (t.is_kasbon ? 'TERBUKA' : 'TIDAK_BERLAKU'),
        kasbon_induk_id: t.kasbon_induk_id || undefined,
        nominal_lpj: t.nominal_lpj != null ? Number(t.nominal_lpj) : 0,
        lpj_kategori_riil: t.lpj_kategori_riil || undefined,
        source_module: (t.source_module as ProjectModuleCode) || 'KAS_LANGSUNG',
        source_entity_id: t.source_entity_id || undefined,
        source_entity_no: t.source_entity_no || undefined,
        status_dokumen: (t.status_dokumen as StatusDokumenWorkflow) || (isBatalFlag ? 'BATAL' : isGantiFlag ? 'DIGANTI' : 'DITERBITKAN'),
        diperiksa_oleh: t.diperiksa_oleh || undefined,
        disetujui_oleh: t.disetujui_oleh || undefined,
        mengetahui_oleh: t.mengetahui_oleh || undefined,
        tte_qr_code: t.tte_qr_code || undefined,
        is_batal: isBatalFlag,
        is_ganti: isGantiFlag,
        referensi_ganti_id: t.referensi_ganti_id || undefined,
        alasan_batal_ganti: t.alasan_batal_ganti || undefined,
        harga_satuan_beli: t.harga_satuan_beli != null ? Number(t.harga_satuan_beli) : undefined,
        status_harga: t.status_harga || undefined,
        nama_item_aktual: t.nama_item_aktual || undefined,
        nomor_nota: t.reference_no || t.nomor_nota || undefined,
        tanggal_nota: t.tanggal_nota || undefined,
        nama_toko: t.nama_toko || t.source_name || undefined,
        toko_kontak: t.toko_kontak || undefined,
        total_nota_fisik: t.total_nota_fisik != null ? Number(t.total_nota_fisik) : undefined,
        lampiran_nota_urls: urls,
        receipt_id: t.receipt_id || undefined,
        // flag internal tidak mengubah saldo untuk baris dikecualikan
        ...(isExcluded ? {} : {}),
      };
    });

    const runningMap = computeRunningCashBalances(rawCashRows);
    let lastValidRunning = 0;
    const cashRows: MutasiKas[] = rawCashRows.map((row) => {
      const bal = runningMap.get(row.id);
      if (bal != null) {
        lastValidRunning = bal;
        return { ...row, saldo_setelah: bal };
      }
      return { ...row, saldo_setelah: lastValidRunning };
    });

    const sectionRows: BoqSection[] = (sectionsRes.data || []).map((s: any) => ({
      id: s.id,
      source_sheet: s.source_sheet,
      source_row: s.source_row,
      node_code: s.node_code,
      description: s.description,
      level: s.level,
      parent_id: s.parent_id,
      sort_order: s.sort_order,
      source_color: s.source_color,
      source_qty: s.source_qty,
      source_uom: s.source_uom,
      source_total_price: s.source_total_price,
      calculated_total_price: Number(s.source_total_price || 0),
      quantities_by_uom: {},
      item_count: 0,
      source_total_variance: 0
    }));

    const docRows: DokumenLaporan[] = (docsRes.data || []).map((d: any) => {
      const isRevoked = Boolean(d.is_batal || d.is_ganti || d.status === 'REVOKED' || d.status_dokumen === 'BATAL' || d.status_dokumen === 'DIGANTI');
      const docType = (d.document_type || 'MUTASI_STOK') as DokumenLaporan['jenis'];
      const defaultPov: DocumentAudiencePov =
        docType === 'MUTASI_KAS' || docType === 'PO_PENGADAAN'
          ? 'KONTRAKTOR'
          : docType === 'MUTASI_STOK'
          ? 'UMUM'
          : 'KONTRAKTOR';

      return {
        id: d.document_no || d.id,
        db_id: d.id,
        judul: d.title || 'Dokumen Berita Acara',
        jenis: docType,
        status: d.status || 'ISSUED',
        periode_awal: d.period_start || d.created_at,
        periode_akhir: d.period_end || d.created_at,
        dibuat_pada: d.created_at,
        penandatangan_nama: d.signer_name || 'Clerk',
        penandatangan_jabatan: d.signer_role || 'Clerk',
        penandatangan_email: d.signer_email || '',
        hash_keamanan: d.content_sha256 || '',
        total_transaksi: Number(d.total_transactions || 0),
        ringkasan_nilai_rp: Number(d.amount_summary || 0),
        qr_payload: d.qr_payload || '',
        verification_token: d.verification_token || undefined,
        snapshot_json: d.snapshot ? (typeof d.snapshot === 'string' ? d.snapshot : JSON.stringify(d.snapshot)) : undefined,
        lifecycle_status: isRevoked ? 'REVOKED' : 'ACTIVE',
        revoked_at: isRevoked ? (d.updated_at || d.created_at) : null,
        audience_pov: (d.audience_pov as DocumentAudiencePov) || defaultPov,
        document_no: d.document_no,
        title: d.title,
        document_type: d.document_type,
        created_at: d.created_at,
        issued_at: d.issued_at,
        content_sha256: d.content_sha256,
        signer_name: d.signer_name,
        signer_role: d.signer_role,
        workspace_id: d.workspace_id,
        project_id: d.project_id,
        status_dokumen: (d.status_dokumen as StatusDokumenWorkflow) || (d.is_batal ? 'BATAL' : d.is_ganti ? 'DIGANTI' : 'DITERBITKAN'),
        diperiksa_oleh: d.diperiksa_oleh || undefined,
        disetujui_oleh: d.disetujui_oleh || undefined,
        mengetahui_oleh: d.mengetahui_oleh || undefined,
        tte_qr_code: d.tte_qr_code || undefined,
        is_batal: Boolean(d.is_batal),
        is_ganti: Boolean(d.is_ganti),
        referensi_ganti_id: d.referensi_ganti_id || undefined,
        alasan_batal_ganti: d.alasan_batal_ganti || undefined
      };
    });

    setItems(mappedItems);
    setBoqSections(sectionRows);
    setStockMutations(stockRows.reverse());
    setCashMutations(cashRows.reverse());
    setDocuments(docRows);

    // Muat Laporan Progres Harian langsung dari Supabase (100% live cloud, tanpa fallback/mock lokal)
    const { data: dprRows, error: dprErr } = await client
      .from('daily_progress_reports')
      .select('*')
      .eq('project_id', selectedProject.id)
      .order('report_date', { ascending: false })
      .order('created_at', { ascending: false });

    if (dprErr) {
      setDailyProgressReports([]);
    } else {
      const mappedDpr: DailyProgressReport[] = (dprRows || []).map((r: any) => ({
        id: r.id,
        workspace_id: r.workspace_id || undefined,
        project_id: r.project_id,
        report_date: r.report_date,
        report_no: r.report_no,
        day_number: r.day_number ?? null,
        location: r.location || undefined,
        overall_status: r.overall_status || 'LANCAR',
        executive_summary: r.executive_summary || '',
        work_items: Array.isArray(r.work_items) ? r.work_items : [],
        manpower_logs: Array.isArray(r.manpower_logs) ? r.manpower_logs : [],
        equipment_logs: Array.isArray(r.equipment_logs) ? r.equipment_logs : [],
        issues_logs: Array.isArray(r.issues_logs) ? r.issues_logs : [],
        hse_data: r.hse_data && typeof r.hse_data === 'object' ? r.hse_data : {},
        weather_logs: Array.isArray(r.weather_logs) ? r.weather_logs : [],
        next_day_plan: Array.isArray(r.next_day_plan) ? r.next_day_plan : [],
        photo_attachments: Array.isArray(r.photo_attachments) ? r.photo_attachments : [],
        client_requests: Array.isArray(r.client_requests) ? r.client_requests : [],
        planned_cum_pct: r.planned_cum_pct != null ? Number(r.planned_cum_pct) : null,
        actual_cum_pct: r.actual_cum_pct != null ? Number(r.actual_cum_pct) : null,
        wbs_progress: Array.isArray(r.wbs_progress) ? r.wbs_progress : [],
        review_meta: r.review_meta && typeof r.review_meta === 'object' ? r.review_meta : {},
        status_dokumen: (r.status_dokumen as StatusDokumenWorkflow) || 'DITERBITKAN',
        created_by: r.created_by || undefined,
        created_by_name: r.created_by_name || undefined,
        diperiksa_oleh: r.diperiksa_oleh || undefined,
        disetujui_oleh: r.disetujui_oleh || undefined,
        mengetahui_oleh: r.mengetahui_oleh || undefined,
        client_acknowledged_by: r.client_acknowledged_by || undefined,
        client_acknowledged_at: r.client_acknowledged_at || undefined,
        tte_qr_code: r.tte_qr_code || undefined,
        is_batal: Boolean(r.is_batal),
        alasan_batal: r.alasan_batal || undefined,
        created_at: r.created_at || undefined,
        updated_at: r.updated_at || undefined,
      }));
      setDailyProgressReports(mappedDpr);
    }

    // Muat Pencatatan Hujan & Cuaca Lapangan langsung dari Supabase (100% live cloud)
    const { data: weatherRows, error: weatherErr } = await client
      .from('project_weather_logs')
      .select('*')
      .eq('project_id', selectedProject.id)
      .order('log_date', { ascending: false })
      .order('started_at', { ascending: false });

    if (weatherErr) {
      setProjectWeatherLogs([]);
    } else {
      setProjectWeatherLogs(
        (weatherRows || []).map((w: any) => ({
          id: w.id,
          workspace_id: w.workspace_id || undefined,
          project_id: w.project_id,
          log_date: w.log_date,
          started_at: w.started_at,
          ended_at: w.ended_at || null,
          kondisi: w.kondisi || 'HUJAN_DERAS',
          dampak: w.dampak || 'HENTI_KERJA',
          durasi_henti_menit: Number(w.durasi_henti_menit) || 0,
          catatan: w.catatan || undefined,
          created_by: w.created_by || undefined,
          created_by_name: w.created_by_name || undefined,
          created_at: w.created_at || undefined,
          updated_at: w.updated_at || undefined,
        }))
      );
    }

    // Muat Jadwal Induk & Kurva "S" proyek langsung dari Supabase (100% live cloud, multi-tenant)
    const { data: schRow, error: schErr } = await client
      .from('project_schedules')
      .select('*')
      .eq('project_id', selectedProject.id)
      .maybeSingle();

    if (schErr || !schRow) {
      setProjectSchedule(null);
    } else {
      setProjectSchedule({
        id: schRow.id,
        workspace_id: schRow.workspace_id || undefined,
        project_id: schRow.project_id,
        title: schRow.title || 'Time Schedule & Kurva S',
        work_name: schRow.work_name || undefined,
        location: schRow.location || undefined,
        boq_ref: schRow.boq_ref || undefined,
        contractor_name: schRow.contractor_name || undefined,
        revision: schRow.revision || '01',
        revision_reason: schRow.revision_reason || null,
        start_date: String(schRow.start_date || '').slice(0, 10),
        total_weeks: Number(schRow.total_weeks) || 12,
        retention_days: Number(schRow.retention_days ?? 30),
        retention_date: schRow.retention_date ? String(schRow.retention_date).slice(0, 10) : null,
        total_budget_rp: Number(schRow.total_budget_rp) || 0,
        week_dates: Array.isArray(schRow.week_dates) ? schRow.week_dates : [],
        weekly_actual_series: Array.isArray(schRow.weekly_actual_series) ? schRow.weekly_actual_series : [],
        items: Array.isArray(schRow.items) ? schRow.items : [],
        created_by: schRow.created_by || undefined,
        created_by_name: schRow.created_by_name || undefined,
        created_at: schRow.created_at || undefined,
        updated_at: schRow.updated_at || undefined,
      });
    }

    // Muat arsip riwayat revisi jadwal proyek
    const { data: revRows, error: revErr } = await client
      .from('project_schedule_revisions')
      .select('*')
      .eq('project_id', selectedProject.id)
      .order('created_at', { ascending: false });

    if (revErr || !revRows) {
      setScheduleRevisions([]);
    } else {
      setScheduleRevisions(
        revRows.map((r: any) => ({
          id: r.id,
          project_id: r.project_id,
          workspace_id: r.workspace_id || undefined,
          schedule_id: r.schedule_id || undefined,
          revision: r.revision || '01',
          change_reason: r.change_reason || 'Pembaruan jadwal',
          change_source: r.change_source || 'MANUAL',
          start_date: String(r.start_date || '').slice(0, 10),
          total_weeks: Number(r.total_weeks) || 12,
          total_budget_rp: Number(r.total_budget_rp) || 0,
          snapshot: r.snapshot || {},
          created_by: r.created_by || undefined,
          created_by_name: r.created_by_name || undefined,
          created_at: r.created_at,
        }))
      );
    }

    // Muat Album Media & Reel Harian proyek dari Supabase (100% live cloud, multi-tenant)
    const { data: mediaRows, error: mediaErr } = await client
      .from('project_media_assets')
      .select('*')
      .eq('project_id', selectedProject.id)
      .order('media_date', { ascending: false })
      .order('created_at', { ascending: false });

    if (mediaErr) {
      setProjectMediaAssets([]);
    } else {
      setProjectMediaAssets(
        (mediaRows || []).map((m: any) => ({
          id: m.id,
          workspace_id: m.workspace_id || undefined,
          project_id: m.project_id,
          media_date: String(m.media_date || '').slice(0, 10),
          media_type: (m.media_type as ProjectMediaType) || 'PHOTO',
          reel_channel: (m.reel_channel as ProjectReelChannel) || 'RESMI',
          share_with_client: m.share_with_client !== false,
          storage_path: m.storage_path || undefined,
          media_url: m.media_url,
          file_name: m.file_name || undefined,
          mime_type: m.mime_type || undefined,
          file_size_bytes: Number(m.file_size_bytes) || 0,
          duration_sec: m.duration_sec != null ? Number(m.duration_sec) : null,
          caption: m.caption || '',
          area_zona: m.area_zona || undefined,
          wbs_code: m.wbs_code || undefined,
          daily_report_id: m.daily_report_id || null,
          post_group_id: m.post_group_id || null,
          visibility: m.visibility || 'PROJECT_ONLY',
          likes_count: Number(m.likes_count) || 0,
          reactions: m.reactions && typeof m.reactions === 'object' ? m.reactions : {},
          client_notes: Array.isArray(m.client_notes) ? m.client_notes : [],
          client_viewed_at: m.client_viewed_at || null,
          client_viewed_by: m.client_viewed_by || null,
          created_by: m.created_by || undefined,
          created_by_name: m.created_by_name || undefined,
          created_at: m.created_at || undefined,
          updated_at: m.updated_at || undefined,
        }))
      );
    }

    setDataError(null);
    setDataReady(true);
  };

  const refreshProjectReceipts = useCallback(async () => {
    if (!activeProjectId) return;
    const client = getSupabaseClient();
    if (!client) return;
    const { data } = await client
      .from('project_receipts')
      .select('*')
      .eq('project_id', activeProjectId)
      .order('created_at', { ascending: false });
    setProjectReceipts(data || []);
  }, [activeProjectId]);

  useEffect(() => {
    if (!user.id) return;
    let live = true;
    setDataReady(false);
    refreshData().catch((e: any) => {
      if (live) {
        setDataError(e.message || 'Gagal memuat data operasional dari Supabase.');
        setDataReady(true);
      }
    });
    return () => {
      live = false;
    };
  }, [user.id, activeProjectId, activeWorkspaceId, appMode]);

  // Transaksi Baru Mutasi Barang (Diterbitkan oleh Clerk)
  const addStockMutation = async (data: Omit<MutasiBarang, 'id' | 'stok_sebelum' | 'stok_sesudah'>) => {
    try {
      if (/viewer|pengamat|observer/i.test(activeRole || '')) {
        return { success: false, message: 'Akses ditolak: Akun Pengamat (Viewer) tidak memiliki wewenang menerbitkan mutasi barang.' };
      }
      const client = getSupabaseClient();
      const targetProj = activeProject || activeContext?.projects[0];
      const wsId = targetProj?.workspace_id || activeWorkspaceId || (activeContext?.workspaces.find(w => w.type === 'COMPANY')?.id as string);
      const prId = targetProj?.id || activeProjectId;

      const canonicalStorePool = [
        ...supplierStores.map((s) => s.nama_toko),
        ...cashMutations.map((c) => c.nama_toko),
        ...stockMutations.map((m) => m.nama_toko),
      ];
      const canonicalPicPool = [
        user.name,
        ...cashMutations.map((c) => c.pic),
        ...stockMutations.map((m) => m.pic_penerima_penyerah),
      ];
      const cleanStockPic =
        resolveCanonicalEntity(data.pic_penerima_penyerah, canonicalPicPool, 'person').value ||
        data.pic_penerima_penyerah;
      const cleanStockStore =
        resolveCanonicalEntity(data.nama_toko || data.source_name, canonicalStorePool, 'store').value ||
        null;
      const cleanSourceName =
        resolveCanonicalEntity(data.source_name || data.nama_toko, canonicalStorePool, 'store').value ||
        null;
      const cleanRecipient =
        resolveCanonicalEntity(data.recipient_name || data.pic_penerima_penyerah, canonicalPicPool, 'person')
          .value || cleanStockPic;

      if (cleanStockStore && !isNonStoreSystemPlaceholder(cleanStockStore) && prId) {
        void saveSupplierStore({
          nama_toko: cleanStockStore,
          project_id: prId,
        });
      }

      const { data: insertedRow, error } = await client.from('inventory_transactions').insert({
        idempotency_key: crypto.randomUUID(),
        workspace_id: wsId,
        project_id: prId,
        item_id: data.barang_id || null,
        nama_barang: data.nama_barang,
        transaction_type: data.jenis,
        quantity: data.jumlah,
        uom: data.satuan,
        occurred_at: data.tanggal,
        reference_no: data.nomor_surat_jalan || data.nomor_nota || null,
        counterparty: cleanStockPic,
        notes: data.catatan || null,
        purpose: data.purpose || data.tujuan_keperluan,
        beban_biaya: data.beban_biaya || 'KONTRAKTOR',
        is_custom_item: Boolean(data.is_custom_item),
        is_non_boq: Boolean(data.is_non_boq),
        non_boq_billing_type: data.non_boq_billing_type || null,
        allocation_group_id: data.allocation_group_id || null,
        destination_name: data.destination_name || null,
        source_name: cleanSourceName,
        recipient_name: cleanRecipient,
        owner_type: data.owner_type || 'KONTRAKTOR',
        status_dokumen: 'DITERBITKAN',
        created_by_name: `${user.name} (${activeRole})`,
        harga_satuan_beli: data.harga_satuan_beli != null ? data.harga_satuan_beli : null,
        status_harga: data.status_harga || null,
        nama_item_aktual: data.nama_item_aktual || null,
        po_id: data.po_id || null,
        po_item_id: data.po_item_id || null,
        nama_toko: cleanStockStore,
        tanggal_nota: data.tanggal_nota || null,
        total_nota_fisik: data.total_nota_fisik != null ? data.total_nota_fisik : null,
        lampiran_nota_urls: Array.isArray(data.lampiran_nota_urls) ? data.lampiran_nota_urls : [],
        receipt_id: data.receipt_id || null,
      }).select().single();

      if (error) throw error;
      await refreshData();
      return { success: true, message: 'Catatan mutasi barang berhasil disimpan.', id: insertedRow?.id };
    } catch (e: any) {
      return { success: false, message: e.message || 'Penerbitan mutasi inventaris gagal.' };
    }
  };

  // Helper Audit Log Terpusat (Mencatat mutasi status krusial ke public.audit_logs)
  const logAuditEvent = async (
    action: 'BATAL' | 'GANTI' | 'APPROVE' | 'REJECT',
    entityType: 'MUTASI_BARANG' | 'MUTASI_KAS' | 'PO_PENGADAAN' | 'DOKUMEN_SERIAL',
    entityId: string,
    details: Record<string, any>
  ) => {
    try {
      const client = getSupabaseClient();
      const targetProj = activeProject || activeContext?.projects[0];
      const wsId = targetProj?.workspace_id || activeWorkspaceId;
      const prId = targetProj?.id || activeProjectId;
      await client.from('audit_logs').insert({
        workspace_id: wsId || null,
        project_id: prId || null,
        actor_id: user.id || null,
        action,
        entity_type: entityType,
        entity_id: entityId,
        details: {
          ...details,
          actor_name: user.name,
          actor_role: activeRole,
          recorded_at: new Date().toISOString()
        }
      });
    } catch (err) {
      console.warn('[AuditLog] Pencatatan audit trail di latar belakang gagal:', err);
    }
  };

  // Batalkan Mutasi Barang (Nominal dinolkan / tidak dihitung di stok, data tetap ada)
  const batalStockMutation = async (id: string, reason: string) => {
    try {
      if (/viewer|pengamat|observer/i.test(activeRole || '')) {
        return { success: false, message: 'Akses ditolak: Akun Pengamat (Viewer) tidak memiliki wewenang membatalkan mutasi barang.' };
      }
      if (!reason || reason.trim().length < 5) throw new Error('Alasan pembatalan minimal 5 karakter.');
      const client = getSupabaseClient();
      const { error } = await client.from('inventory_transactions').update({
        is_batal: true,
        status_dokumen: 'BATAL',
        alasan_batal_ganti: `Dibatalkan oleh ${user.name} (${activeRole}). Alasan: ${reason.trim()}`
      }).eq('id', id);

      if (error) throw error;
      await logAuditEvent('BATAL', 'MUTASI_BARANG', id, { reason: reason.trim() });
      await refreshData();
      return { success: true, message: 'Transaksi mutasi berhasil dibatalkan. Riwayat tetap tercatat dan stok disesuaikan secara otomatis.' };
    } catch (e: any) {
      return { success: false, message: e.message || 'Pembatalan transaksi gagal.' };
    }
  };

  // Ganti Mutasi Barang (Tautkan ke baris revisi baru, data lama dinolkan)
  const gantiStockMutation = async (id: string, newMutation: Omit<MutasiBarang, 'id' | 'stok_sebelum' | 'stok_sesudah'>, reason: string) => {
    try {
      if (/viewer|pengamat|observer/i.test(activeRole || '')) {
        return { success: false, message: 'Akses ditolak: Akun Pengamat (Viewer) tidak memiliki wewenang mengganti mutasi barang.' };
      }
      if (!reason || reason.trim().length < 5) throw new Error('Alasan penggantian minimal 5 karakter.');
      const client = getSupabaseClient();
      const targetProj = activeProject || activeContext?.projects[0];
      const wsId = targetProj?.workspace_id || activeWorkspaceId || (activeContext?.workspaces.find(w => w.type === 'COMPANY')?.id as string);
      const prId = targetProj?.id || activeProjectId;

      const oldRow = stockMutations.find(m => m.id === id);

      const canonicalStorePool = [
        ...supplierStores.map((s) => s.nama_toko),
        ...cashMutations.map((c) => c.nama_toko),
        ...stockMutations.map((m) => m.nama_toko),
      ];
      const canonicalPicPool = [
        user.name,
        ...cashMutations.map((c) => c.pic),
        ...stockMutations.map((m) => m.pic_penerima_penyerah),
      ];
      const cleanGantiPic =
        resolveCanonicalEntity(newMutation.pic_penerima_penyerah, canonicalPicPool, 'person').value ||
        newMutation.pic_penerima_penyerah;
      const rawGantiSource =
        newMutation.source_name || newMutation.nama_toko || oldRow?.source_name || oldRow?.nama_toko || null;
      const rawGantiStore = newMutation.nama_toko || oldRow?.nama_toko || null;
      const cleanGantiSource = resolveCanonicalEntity(rawGantiSource, canonicalStorePool, 'store').value || null;
      const cleanGantiStore = resolveCanonicalEntity(rawGantiStore, canonicalStorePool, 'store').value || null;
      const cleanGantiRecipient =
        resolveCanonicalEntity(
          newMutation.recipient_name || newMutation.pic_penerima_penyerah,
          canonicalPicPool,
          'person'
        ).value || cleanGantiPic;

      // 1. Masukkan mutasi baru dengan menyalin seluruh metadata PO dan nota lama jika tidak diisi
      const { data: newRow, error: insertErr } = await client.from('inventory_transactions').insert({
        idempotency_key: crypto.randomUUID(),
        workspace_id: wsId,
        project_id: prId,
        item_id: newMutation.barang_id || null,
        nama_barang: newMutation.nama_barang,
        transaction_type: newMutation.jenis,
        quantity: newMutation.jumlah,
        uom: newMutation.satuan,
        occurred_at: newMutation.tanggal,
        reference_no: newMutation.nomor_surat_jalan || newMutation.nomor_nota || oldRow?.nomor_surat_jalan || oldRow?.nomor_nota || null,
        counterparty: cleanGantiPic,
        notes: newMutation.catatan || null,
        purpose: newMutation.purpose || newMutation.tujuan_keperluan,
        beban_biaya: newMutation.beban_biaya || oldRow?.beban_biaya || 'KONTRAKTOR',
        is_custom_item: Boolean(newMutation.is_custom_item),
        is_non_boq:
          typeof newMutation.is_non_boq === 'boolean'
            ? newMutation.is_non_boq
            : Boolean(oldRow?.is_non_boq),
        non_boq_billing_type:
          newMutation.non_boq_billing_type !== undefined
            ? newMutation.non_boq_billing_type
            : oldRow?.non_boq_billing_type || null,
        allocation_group_id:
          newMutation.allocation_group_id !== undefined
            ? newMutation.allocation_group_id
            : oldRow?.allocation_group_id || null,
        destination_name: newMutation.destination_name || null,
        source_name: cleanGantiSource,
        recipient_name: cleanGantiRecipient,
        owner_type: newMutation.owner_type || oldRow?.owner_type || 'KONTRAKTOR',
        status_dokumen: 'DITERBITKAN',
        referensi_ganti_id: id,
        harga_satuan_beli: newMutation.harga_satuan_beli != null ? newMutation.harga_satuan_beli : (oldRow?.harga_satuan_beli ?? null),
        status_harga: newMutation.status_harga || oldRow?.status_harga || null,
        nama_item_aktual: newMutation.nama_item_aktual || oldRow?.nama_item_aktual || null,
        created_by_name: `${user.name} (${activeRole})`,
        po_id: newMutation.po_id || oldRow?.po_id || null,
        po_item_id: newMutation.po_item_id || oldRow?.po_item_id || null,
        receipt_id: newMutation.receipt_id || oldRow?.receipt_id || null,
        nama_toko: cleanGantiStore,
        tanggal_nota: newMutation.tanggal_nota || oldRow?.tanggal_nota || null,
        total_nota_fisik: newMutation.total_nota_fisik != null ? newMutation.total_nota_fisik : (oldRow?.total_nota_fisik ?? null),
        lampiran_nota_urls: newMutation.lampiran_nota_urls?.length ? newMutation.lampiran_nota_urls : (oldRow?.lampiran_nota_urls || [])
      }).select().single();

      if (insertErr) throw insertErr;

      // 2. Tandai mutasi lama sebagai DIGANTI dan tautkan referensi_ganti_id ke baris baru
      const { error: updateErr } = await client.from('inventory_transactions').update({
        is_ganti: true,
        status_dokumen: 'DIGANTI',
        referensi_ganti_id: newRow?.id || null,
        alasan_batal_ganti: `Digantikan oleh baris #${newRow?.id?.slice(0, 8)} oleh ${user.name} (${activeRole}). Alasan: ${reason.trim()}`
      }).eq('id', id);

      if (updateErr) throw updateErr;
      await logAuditEvent('GANTI', 'MUTASI_BARANG', id, { new_row_id: newRow?.id, reason: reason.trim() });
      await refreshData();
      return { success: true, message: 'Baris mutasi berhasil diganti. Data revisi baru telah tercatat dan baris lama dinolkan secara otomatis.' };
    } catch (e: any) {
      return { success: false, message: e.message || 'Penggantian mutasi gagal.' };
    }
  };

  // Alur Persetujuan Berjenjang (Berseri) Mutasi Barang — dengan validasi urutan serial ketat (Fleksibel Solo Clerk)
  const advanceStockWorkflow = async (id: string, nextStatus: StatusDokumenWorkflow) => {
    try {
      const client = getSupabaseClient();
      const targetRow = stockMutations.find((m) => m.id === id);
      if (!targetRow) throw new Error('Baris mutasi barang tidak ditemukan.');
      const currentStatus = targetRow.status_dokumen || 'DITERBITKAN';

      // Jika memegang wewenang rangkap (Solo Clerk / Klerk Mandiri Lapangan), izinkan pengesahan langsung tanpa terkunci kursi ganda
      const isSoloAllInOne = rolePermissions.canCheck && rolePermissions.canApprove && rolePermissions.canAcknowledge;
      if (!isSoloAllInOne) {
        const serialErr = validateSerialWorkflowTransition(currentStatus, nextStatus);
        if (serialErr) throw new Error(serialErr);
      }

      const payload: any = { status_dokumen: nextStatus };
      const actorTag = `${user.name} (${activeRole})`;

      if (nextStatus === 'DIPERIKSA') {
        if (!rolePermissions.canCheck) throw new Error('Jabatan Anda tidak memiliki hak untuk Memeriksa dokumen ini.');
        payload.diperiksa_oleh = actorTag;
      } else if (nextStatus === 'DISETUJUI') {
        if (!rolePermissions.canApprove) throw new Error('Jabatan Anda tidak memiliki hak untuk Menyetujui dokumen ini.');
        payload.disetujui_oleh = actorTag;
      } else if (nextStatus === 'MENGETAHUI') {
        if (!rolePermissions.canAcknowledge) throw new Error('Jabatan Anda tidak memiliki hak untuk Mengesahkan (TTE/QR) dokumen ini.');
        if (isSoloAllInOne) {
          payload.diperiksa_oleh = payload.diperiksa_oleh || `${user.name} (Pemeriksa)`;
          payload.disetujui_oleh = payload.disetujui_oleh || `${user.name} (Penyetuju)`;
        }
        payload.mengetahui_oleh = actorTag;
        payload.tte_qr_code = `TTE-${activeCompany.npwp}-${id.slice(0, 8)}-${Date.now()}`;
      }

      const { error } = await client.from('inventory_transactions').update(payload).eq('id', id);
      if (error) throw error;
      await refreshData();
      return { success: true, message: `Status dokumen mutasi barang berhasil dinaikkan ke: ${nextStatus}.` };
    } catch (e: any) {
      return { success: false, message: e.message || 'Pembaruan persetujuan gagal.' };
    }
  };

  // Helper internal membangun payload insert cash_transactions lengkap
  const buildCashInsertRow = (
    wsId: string,
    prId: string,
    data: Omit<MutasiKas, 'id' | 'saldo_setelah'>,
    referensiGantiId?: string
  ) => {
    const isPanjar =
      Boolean(data.is_kasbon) ||
      (data.jenis === 'KELUAR' && data.kategori_keperluan === 'Panjar / Kasbon');
    const urls = Array.isArray(data.lampiran_nota_urls) ? data.lampiran_nota_urls.filter(Boolean) : [];
    const statusBukti: StatusBuktiKas =
      data.status_bukti ||
      (data.receipt_id && data.source_module === 'MUTASI_BARANG'
        ? 'REKONSILIASI_NOTA'
        : urls.length > 0
        ? 'TERLAMPIR'
        : 'TANPA_BUKTI');

    const canonicalStorePool = [
      ...supplierStores.map((s) => s.nama_toko),
      ...cashMutations.map((c) => c.nama_toko),
      ...stockMutations.map((m) => m.nama_toko),
    ];
    const canonicalPicPool = [
      user.name,
      ...cashMutations.map((c) => c.pic),
      ...stockMutations.map((m) => m.pic_penerima_penyerah),
    ];
    const cleanPic =
      resolveCanonicalEntity(data.pic || user.name, canonicalPicPool, 'person').value ||
      user.name ||
      '-';
    const cleanStore = data.nama_toko
      ? resolveCanonicalEntity(data.nama_toko, canonicalStorePool, 'store').value || null
      : null;

    return {
      idempotency_key: crypto.randomUUID(),
      workspace_id: wsId,
      project_id: prId,
      transaction_type: data.jenis,
      amount: Math.round(Number(data.jumlah_rp) || 0),
      occurred_at: data.tanggal,
      category: data.kategori_keperluan,
      description: data.untuk_apa,
      reference_no: data.nomor_kuitansi || null,
      pic: cleanPic,
      notes: data.catatan || null,
      created_by: user.id || null,
      created_by_name: `${user.name} (${activeRole})`,
      payment_method: data.payment_method || 'TUNAI',
      beban_biaya: data.beban_biaya || deriveBebanBiayaFromCategory(data.jenis, data.kategori_keperluan),
      status_bukti: statusBukti,
      nama_toko: cleanStore,
      toko_kontak: data.toko_kontak || null,
      tanggal_nota: data.tanggal_nota || null,
      total_nota_fisik: data.total_nota_fisik != null ? Number(data.total_nota_fisik) : null,
      lampiran_nota_urls: urls,
      receipt_id: data.receipt_id || null,
      boq_item_id: data.boq_item_id || null,
      is_kasbon: isPanjar,
      status_kasbon: isPanjar ? (data.status_kasbon || 'TERBUKA') : 'TIDAK_BERLAKU',
      kasbon_induk_id: data.kasbon_induk_id || null,
      nominal_lpj: data.nominal_lpj != null ? Number(data.nominal_lpj) : 0,
      lpj_kategori_riil: data.lpj_kategori_riil || null,
      source_module: data.source_module || 'KAS_LANGSUNG',
      source_entity_id: data.source_entity_id || null,
      source_entity_no: data.source_entity_no || null,
      status_dokumen: 'DITERBITKAN',
      ...(referensiGantiId ? { referensi_ganti_id: referensiGantiId } : {}),
    };
  };

  // Transaksi Baru Mutasi Kas (Diterbitkan oleh Clerk)
  const addCashMutation = async (data: Omit<MutasiKas, 'id' | 'saldo_setelah'>) => {
    try {
      if (/viewer|pengamat|observer/i.test(activeRole || '') || !canViewFinancials) {
        return { success: false, message: 'Akses ditolak: Anda tidak memiliki wewenang mencatat kas proyek.' };
      }
      const client = getSupabaseClient();
      const targetProj = activeProject || activeContext?.projects[0];
      const wsId = targetProj?.workspace_id || activeWorkspaceId || (activeContext?.workspaces.find(w => w.type === 'COMPANY')?.id as string);
      const prId = targetProj?.id || activeProjectId;

      let resolvedReceiptId = data.receipt_id;
      const urls = Array.isArray(data.lampiran_nota_urls) ? data.lampiran_nota_urls.filter(Boolean) : [];

      // Jika mengunggah bukti langsung dari kas tanpa receipt_id -> buat entitas resmi di project_receipts (KAS_OPERASIONAL)
      if (!resolvedReceiptId && urls.length > 0 && prId) {
        const createdRc = await createProjectReceipt(
          {
            project_id: prId,
            reference_no: data.nomor_kuitansi || '',
            nama_toko: data.nama_toko || '',
            toko_kontak: data.toko_kontak,
            tanggal_nota: extractLocalDateFromIso(data.tanggal_nota || data.tanggal) || getLocalDateIso(),
            total_nota_fisik: data.total_nota_fisik || data.jumlah_rp,
            lampiran_nota_urls: urls,
            file_hashes: data.lampiran_file_hashes || [],
            notes: data.catatan || data.untuk_apa,
            receipt_scope: 'KAS_OPERASIONAL',
            created_by: user.id || undefined,
            created_by_name: `${user.name} (${activeRole})`,
          },
          data.pic || user.name
        );
        if (createdRc?.id) {
          resolvedReceiptId = createdRc.id;
        }
      }

      const row = buildCashInsertRow(wsId, prId, {
        ...data,
        receipt_id: resolvedReceiptId,
      });

      const { error } = await client.from('cash_transactions').insert(row);
      if (error) throw error;

      // Jika melunasi nota gudang (receipt_id berasal dari BELANJA_BARANG), naikkan receipt_scope -> TERPADU
      if (resolvedReceiptId) {
        const existingRc = projectReceipts.find((r) => r.id === resolvedReceiptId);
        if (data.source_module === 'MUTASI_BARANG' || existingRc?.receipt_scope === 'BELANJA_BARANG') {
          await upgradeReceiptScopeToTerpadu(resolvedReceiptId);
        }
      }

      await refreshData();
      return { success: true, message: 'Transaksi kas berhasil dicatat ke dalam jurnal.' };
    } catch (e: any) {
      return { success: false, message: e.message || 'Pencatatan transaksi kas gagal.' };
    }
  };

  // Batalkan Mutasi Kas (Nominal tidak dihitung di saldo, data tetap ada; sinkronkan Nota Gudang & Panjar/LPJ)
  const batalCashMutation = async (id: string, reason: string) => {
    try {
      if (/viewer|pengamat|observer/i.test(activeRole || '') || !canViewFinancials) {
        return { success: false, message: 'Akses ditolak: Anda tidak memiliki wewenang membatalkan kas proyek.' };
      }
      if (!reason || reason.trim().length < 5) throw new Error('Alasan pembatalan minimal 5 karakter.');
      const client = getSupabaseClient();
      const targetTx = cashMutations.find((c) => c.id === id);
      const domino = planCashCancellationDomino(targetTx, cashMutations);
      const trimmedReason = reason.trim();

      const { error } = await client.from('cash_transactions').update({
        is_batal: true,
        status_dokumen: 'BATAL',
        alasan_batal_ganti: `Dibatalkan oleh ${user.name} (${activeRole}). Alasan: ${trimmedReason}`
      }).eq('id', id);

      if (error) throw error;

      // Domino 1: Jika panjar induk dibatalkan, batalkan juga seluruh baris anak LPJ (pengembalian/kurang bayar) agar saldo kas tetap akurat
      if (domino.childIdsToCancel.length > 0) {
        await client
          .from('cash_transactions')
          .update({
            is_batal: true,
            status_dokumen: 'BATAL',
            alasan_batal_ganti: `Otomatis ikut dibatalkan karena panjar induk #${id.slice(0, 8)} dibatalkan oleh ${user.name} (${activeRole}). Alasan: ${trimmedReason}`,
          })
          .in('id', domino.childIdsToCancel);
      }

      // Domino 2: Jika baris anak pengembalian/pelunasan LPJ dibatalkan, sesuaikan kembali status panjar induk
      if (domino.reopenedParentKasbon) {
        await client
          .from('cash_transactions')
          .update({
            status_kasbon: domino.reopenedParentKasbon.status_kasbon,
            nominal_lpj: domino.reopenedParentKasbon.nominal_lpj,
          })
          .eq('id', domino.reopenedParentKasbon.id);
      }

      // Domino 3: Jika transaksi menautkan nota gudang (TERPADU) dan tidak ada kas aktif lain pada nota tsb, kembalikan ke antrean BELANJA_BARANG
      if (domino.receiptIdToDowngrade) {
        await downgradeReceiptScopeToBelanjaBarang(domino.receiptIdToDowngrade);
      }

      await logAuditEvent('BATAL', 'MUTASI_KAS', id, {
        reason: trimmedReason,
        cancelled_children: domino.childIdsToCancel,
        reopened_parent_id: domino.reopenedParentKasbon?.id || null,
        downgraded_receipt_id: domino.receiptIdToDowngrade,
      });
      await refreshData();

      const extraInfo: string[] = [];
      if (domino.receiptIdToDowngrade) {
        extraInfo.push('Nota belanja gudang dikembalikan ke antrean belum dibayar.');
      }
      if (domino.childIdsToCancel.length > 0) {
        extraInfo.push(`${domino.childIdsToCancel.length} baris penyelesaian LPJ terkait turut dibatalkan.`);
      }
      if (domino.reopenedParentKasbon) {
        extraInfo.push(`Status panjar induk disesuaikan kembali menjadi ${domino.reopenedParentKasbon.status_kasbon}.`);
      }

      return {
        success: true,
        message: ['Transaksi kas berhasil dibatalkan dan saldo disesuaikan otomatis.', ...extraInfo].join(' '),
      };
    } catch (e: any) {
      return { success: false, message: e.message || 'Pembatalan transaksi kas gagal.' };
    }
  };

  // Ganti Mutasi Kas (Revisi ke baris baru, pertahankan tanggal asli & sinkronkan Nota Gudang / Panjar / Album Kuitansi)
  const gantiCashMutation = async (
    id: string,
    newMutation: Omit<MutasiKas, 'id' | 'saldo_setelah'>,
    reason: string,
    options?: CashReplacementInputOptions
  ) => {
    try {
      if (/viewer|pengamat|observer/i.test(activeRole || '') || !canViewFinancials) {
        return { success: false, message: 'Akses ditolak: Anda tidak memiliki wewenang mengganti transaksi kas proyek.' };
      }
      if (!reason || reason.trim().length < 5) throw new Error('Alasan penggantian minimal 5 karakter.');
      const client = getSupabaseClient();
      const targetProj = activeProject || activeContext?.projects[0];
      const wsId = targetProj?.workspace_id || activeWorkspaceId || (activeContext?.workspaces.find(w => w.type === 'COMPANY')?.id as string);
      const prId = targetProj?.id || activeProjectId;

      const oldRow = cashMutations.find((c) => c.id === id);
      const domino = planCashReplacementDomino(oldRow, newMutation, cashMutations, options);
      const mergedData = { ...domino.mergedData };
      const trimmedReason = reason.trim();

      // Jika ada unggahan foto bukti pada baris pengganti tanpa receipt_id -> daftarkan ke Album Kuitansi Proyek (KAS_OPERASIONAL)
      const attachedUrls = (mergedData.lampiran_nota_urls || []).filter(Boolean);
      if (!mergedData.receipt_id && attachedUrls.length > 0 && prId) {
        const createdRc = await createProjectReceipt(
          {
            project_id: prId,
            reference_no: mergedData.nomor_kuitansi || '',
            nama_toko: mergedData.nama_toko || '',
            toko_kontak: mergedData.toko_kontak,
            tanggal_nota:
              extractLocalDateFromIso(mergedData.tanggal_nota || mergedData.tanggal) || getLocalDateIso(),
            total_nota_fisik: mergedData.jumlah_rp,
            lampiran_nota_urls: attachedUrls,
            notes: mergedData.catatan || mergedData.untuk_apa,
            receipt_scope: 'KAS_OPERASIONAL',
            created_by: user.id || undefined,
            created_by_name: `${user.name} (${activeRole})`,
          },
          mergedData.pic || user.name
        );
        if (createdRc?.id) {
          mergedData.receipt_id = createdRc.id;
        }
      }

      if (mergedData.nama_toko && prId) {
        await saveSupplierStore({
          nama_toko: mergedData.nama_toko,
          telepon: mergedData.toko_kontak,
          project_id: prId,
        });
      }

      const insertPayload = buildCashInsertRow(wsId, prId, mergedData, id);

      const { data: newRow, error: insertErr } = await client
        .from('cash_transactions')
        .insert(insertPayload)
        .select()
        .single();

      if (insertErr) throw insertErr;

      const { error: updateErr } = await client.from('cash_transactions').update({
        is_ganti: true,
        status_dokumen: 'DIGANTI',
        referensi_ganti_id: newRow?.id || null,
        alasan_batal_ganti: `Digantikan oleh baris #${newRow?.id?.slice(0, 8)} oleh ${user.name} (${activeRole}). Alasan: ${trimmedReason}`
      }).eq('id', id);

      if (updateErr) throw updateErr;

      // Domino 1: Jika baris panjar induk diganti & tetap panjar, alihkan kasbon_induk_id baris anak ke ID baris baru
      if (domino.rebindKasbonChildrenFromParentId && newRow?.id) {
        await client
          .from('cash_transactions')
          .update({ kasbon_induk_id: newRow.id })
          .eq('kasbon_induk_id', domino.rebindKasbonChildrenFromParentId);
      }

      // Domino 2: Jika panjar induk diubah menjadi pengeluaran non-panjar, batalkan baris anak LPJ yatim
      if (domino.orphanChildIdsToCancel.length > 0) {
        await client
          .from('cash_transactions')
          .update({
            is_batal: true,
            status_dokumen: 'BATAL',
            alasan_batal_ganti: `Otomatis dibatalkan karena panjar induk #${id.slice(0, 8)} direvisi menjadi transaksi non-panjar oleh ${user.name} (${activeRole}).`,
          })
          .in('id', domino.orphanChildIdsToCancel);
      }

      // Domino 3: Sinkronisasi status nota belanja gudang (kembalikan ke antrean bila tautan dilepas, atau naikkan ke TERPADU)
      if (domino.receiptIdToDowngrade) {
        await downgradeReceiptScopeToBelanjaBarang(domino.receiptIdToDowngrade);
      }
      if (domino.receiptIdToUpgrade) {
        await upgradeReceiptScopeToTerpadu(domino.receiptIdToUpgrade);
      }

      await logAuditEvent('GANTI', 'MUTASI_KAS', id, {
        new_row_id: newRow?.id,
        reason: trimmedReason,
        downgraded_receipt_id: domino.receiptIdToDowngrade,
      });
      await refreshData();

      const extraNotes: string[] = [];
      if (domino.receiptIdToDowngrade) {
        extraNotes.push('Nota gudang sebelumnya dikembalikan ke antrean belum dibayar.');
      }

      return {
        success: true,
        message: [
          'Transaksi kas berhasil diganti dengan baris revisi baru dan nominal lama dinolkan.',
          ...extraNotes,
        ].join(' '),
      };
    } catch (e: any) {
      return { success: false, message: e.message || 'Penggantian transaksi kas gagal.' };
    }
  };

  // Lengkapi Bukti Kuitansi untuk transaksi BUKTI_MENYUSUL (mengikuti metode GANTI abadi)
  const lengkapiBuktiCashMutation = async (
    targetTx: MutasiKas,
    proof: {
      nomor_kuitansi?: string;
      nama_toko?: string;
      toko_kontak?: string;
      tanggal_nota?: string;
      lampiran_nota_urls: string[];
      receipt_id?: string;
      catatan?: string;
      reason?: string;
    }
  ) => {
    try {
      const targetProj = activeProject || activeContext?.projects[0];
      const prId = targetProj?.id || activeProjectId;
      let receiptId = proof.receipt_id || targetTx.receipt_id;
      const urls = (proof.lampiran_nota_urls || []).filter(Boolean);
      const resolvedNo = proof.nomor_kuitansi?.trim() || targetTx.nomor_kuitansi;

      if (!receiptId && urls.length > 0 && prId) {
        const created = await createProjectReceipt(
          {
            project_id: prId,
            reference_no: resolvedNo || '',
            nama_toko: proof.nama_toko || targetTx.nama_toko || '',
            toko_kontak: proof.toko_kontak || targetTx.toko_kontak,
            tanggal_nota: extractLocalDateFromIso(proof.tanggal_nota || targetTx.tanggal) || getLocalDateIso(),
            total_nota_fisik: targetTx.jumlah_rp,
            lampiran_nota_urls: urls,
            notes: proof.catatan || targetTx.untuk_apa,
            receipt_scope: 'KAS_OPERASIONAL',
            created_by: user.id || undefined,
            created_by_name: `${user.name} (${activeRole})`,
          },
          targetTx.pic || user.name
        );
        if (created?.id) receiptId = created.id;
      }

      const hasProof = urls.length > 0 || Boolean(receiptId) || Boolean(resolvedNo);
      const nextStatusBukti: StatusBuktiKas = hasProof
        ? targetTx.source_module === 'MUTASI_BARANG'
          ? 'REKONSILIASI_NOTA'
          : 'TERLAMPIR'
        : 'BUKTI_MENYUSUL';

      return await gantiCashMutation(
        targetTx.id,
        {
          ...targetTx,
          nomor_kuitansi: resolvedNo,
          nama_toko: proof.nama_toko?.trim() || targetTx.nama_toko,
          toko_kontak: proof.toko_kontak?.trim() || targetTx.toko_kontak,
          tanggal_nota: proof.tanggal_nota || targetTx.tanggal_nota || targetTx.tanggal,
          lampiran_nota_urls: urls,
          receipt_id: receiptId,
          status_bukti: nextStatusBukti,
          catatan: proof.catatan?.trim() || targetTx.catatan,
        },
        proof.reason?.trim() || 'Melengkapi bukti kuitansi / nota transaksi kas'
      );
    } catch (e: any) {
      return { success: false, message: e.message || 'Gagal melengkapi bukti kuitansi kas.' };
    }
  };

  // Penyelesaian / Pertanggungjawaban (LPJ) Panjar / Kasbon — 3 Skenario Bebas Double-Counting
  const selesaikanKasbonMutation = async (input: KasbonSettlementInput) => {
    try {
      if (!rolePermissions.canIssue) {
        throw new Error('Hanya Clerk yang dapat mencatat pelunasan LPJ panjar.');
      }
      const client = getSupabaseClient();
      const targetProj = activeProject || activeContext?.projects[0];
      const wsId = targetProj?.workspace_id || activeWorkspaceId || (activeContext?.workspaces.find(w => w.type === 'COMPANY')?.id as string);
      const prId = targetProj?.id || activeProjectId;

      // Hitung total pengembalian tunai sebelumnya untuk panjar induk ini agar tidak terjadi double-return
      const computedPreviousReturnedRp =
        input.previousReturnedRp !== undefined
          ? input.previousReturnedRp
          : cashMutations
              .filter(
                (c) =>
                  !isCashRowExcluded(c) &&
                  c.jenis === 'MASUK' &&
                  c.kasbon_induk_id === input.kasbonTx.id
              )
              .reduce((sum, c) => sum + (Number(c.jumlah_rp) || 0), 0);

      const plan = planKasbonSettlement({
        ...input,
        previousReturnedRp: computedPreviousReturnedRp,
      });

      // Jika Kasus 3 (Belanja Riil > Pokok Panjar Efektif -> perlu KELUAR tambahan), pastikan saldo kas mencukupi
      if (plan.followUpTransaction && plan.followUpTransaction.jenis === 'KELUAR') {
        const activeBalance = cashMutations
          .filter((c) => !isCashRowExcluded(c))
          .reduce((s, c) => s + (c.jenis === 'MASUK' ? c.jumlah_rp : -c.jumlah_rp), 0);
        if (plan.followUpTransaction.jumlah_rp > activeBalance) {
          throw new Error(
            `Saldo kas saat ini (Rp ${activeBalance.toLocaleString('id-ID')}) belum mencukupi untuk menutup kekurangan bayar panjar sebesar Rp ${plan.followUpTransaction.jumlah_rp.toLocaleString('id-ID')}. Catat Kas Masuk terlebih dahulu.`
          );
        }
      }

      // Jika ada unggahan foto bukti LPJ baru tanpa receiptId -> buat di project_receipts
      let resolvedReceiptId = input.receiptId;
      const urls = (input.attachmentUrls || []).filter(Boolean);
      const mergedParentUrls = Array.from(
        new Set([...(input.kasbonTx.lampiran_nota_urls || []), ...urls].filter(Boolean))
      );
      if (!resolvedReceiptId && urls.length > 0 && prId) {
        const rc = await createProjectReceipt(
          {
            project_id: prId,
            reference_no: input.receiptNo || `LPJ-${input.kasbonTx.id.slice(0, 6).toUpperCase()}`,
            nama_toko: `LPJ ${input.kasbonTx.pic || 'Lapangan'}`,
            tanggal_nota: extractLocalDateFromIso(input.settlementDate) || getLocalDateIso(),
            total_nota_fisik: input.realSpentRp,
            lampiran_nota_urls: urls,
            notes: input.notes || `Bukti LPJ Panjar ${input.kasbonTx.untuk_apa}`,
            receipt_scope: 'KAS_OPERASIONAL',
            created_by: user.id || undefined,
            created_by_name: `${user.name} (${activeRole})`,
          },
          input.kasbonTx.pic || user.name
        );
        if (rc?.id) resolvedReceiptId = rc.id;
      }

      // 1. Perbarui status & alokasi pos biaya riil pada baris panjar induk
      const parentUpdate: Record<string, any> = {
        status_kasbon: plan.updatedParent.status_kasbon,
        nominal_lpj: plan.updatedParent.nominal_lpj,
        lpj_kategori_riil: plan.updatedParent.lpj_kategori_riil,
      };
      if (resolvedReceiptId) parentUpdate.receipt_id = resolvedReceiptId;
      if (mergedParentUrls.length > 0) {
        parentUpdate.lampiran_nota_urls = mergedParentUrls;
        parentUpdate.status_bukti = 'TERLAMPIR';
      }

      const { error: updErr } = await client
        .from('cash_transactions')
        .update(parentUpdate)
        .eq('id', input.kasbonTx.id);
      if (updErr) throw updErr;

      // 2. Jika Kasus 1 (<) atau Kasus 3 (>) atau Bertahap dengan setor sisa, terbitkan baris tindak lanjut (amount > 0!)
      if (plan.followUpTransaction && plan.followUpTransaction.jumlah_rp > 0) {
        const followPayload = buildCashInsertRow(wsId, prId, {
          ...plan.followUpTransaction,
          receipt_id: resolvedReceiptId || plan.followUpTransaction.receipt_id,
          lampiran_nota_urls: urls.length > 0 ? urls : plan.followUpTransaction.lampiran_nota_urls,
        });
        const { error: insErr } = await client.from('cash_transactions').insert(followPayload);
        if (insErr) {
          // Kompensasi bila insert baris tindak lanjut gagal agar induk tidak menggantung di status LUNAS
          await client
            .from('cash_transactions')
            .update({
              status_kasbon: input.kasbonTx.status_kasbon || 'TERBUKA',
              nominal_lpj: input.kasbonTx.nominal_lpj || 0,
              lpj_kategori_riil: input.kasbonTx.lpj_kategori_riil || null,
            })
            .eq('id', input.kasbonTx.id);
          throw insErr;
        }
      }

      await refreshData();
      return { success: true, message: plan.summaryText };
    } catch (e: any) {
      return { success: false, message: e.message || 'Gagal menyelesaikan LPJ panjar.' };
    }
  };

  // Alur Persetujuan Berjenjang (Berseri) Mutasi Kas — dengan validasi urutan serial ketat (Fleksibel Solo Clerk)
  const advanceCashWorkflow = async (id: string, nextStatus: StatusDokumenWorkflow) => {
    try {
      const client = getSupabaseClient();
      const targetRow = cashMutations.find((c) => c.id === id);
      if (!targetRow) throw new Error('Baris transaksi kas tidak ditemukan.');
      const currentStatus = targetRow.status_dokumen || 'DITERBITKAN';

      // Jika memegang wewenang rangkap (Solo Clerk / Klerk Mandiri Lapangan), izinkan pengesahan langsung tanpa terkunci kursi ganda
      const isSoloAllInOne = rolePermissions.canCheck && rolePermissions.canApprove && rolePermissions.canAcknowledge;
      if (!isSoloAllInOne) {
        const serialErr = validateSerialWorkflowTransition(currentStatus, nextStatus);
        if (serialErr) throw new Error(serialErr);
      }

      const payload: any = { status_dokumen: nextStatus };
      const actorTag = `${user.name} (${activeRole})`;

      if (nextStatus === 'DIPERIKSA') {
        if (!rolePermissions.canCheck) throw new Error('Jabatan Anda tidak memiliki hak untuk Memeriksa dokumen ini.');
        payload.diperiksa_oleh = actorTag;
      } else if (nextStatus === 'DISETUJUI') {
        if (!rolePermissions.canApprove) throw new Error('Jabatan Anda tidak memiliki hak untuk Menyetujui dokumen ini.');
        payload.disetujui_oleh = actorTag;
      } else if (nextStatus === 'MENGETAHUI') {
        if (!rolePermissions.canAcknowledge) throw new Error('Jabatan Anda tidak memiliki hak untuk Mengesahkan (TTE/QR) dokumen ini.');
        if (isSoloAllInOne) {
          payload.diperiksa_oleh = payload.diperiksa_oleh || `${user.name} (Pemeriksa)`;
          payload.disetujui_oleh = payload.disetujui_oleh || `${user.name} (Penyetuju)`;
        }
        payload.mengetahui_oleh = actorTag;
        payload.tte_qr_code = `TTE-${activeCompany.npwp}-${id.slice(0, 8)}-${Date.now()}`;
      }

      const { error } = await client.from('cash_transactions').update(payload).eq('id', id);
      if (error) throw error;
      await refreshData();
      return { success: true, message: `Status transaksi kas berhasil dinaikkan ke: ${nextStatus}.` };
    } catch (e: any) {
      return { success: false, message: e.message || 'Pembaruan persetujuan kas gagal.' };
    }
  };

  // ============================================================================
  // MODUL PENGADAAN MATERIAL & SURAT PESANAN PO TOKO (3-WAY MATCHING)
  // ============================================================================
  const saveProjectStore = async (store: Partial<SupplierStore> & { nama_toko: string }) => {
    try {
      if (!rolePermissions.canIssue) {
        throw new Error('Hanya Clerk (Pelaksana) yang dapat menambah atau memperbarui direktori toko rekanan.');
      }
      const targetProj = activeProject || activeContext?.projects[0];
      const prId = targetProj?.id || activeProjectId;
      const saved = await saveSupplierStore({
        ...store,
        project_id: store.project_id || prId,
      });
      if (!saved) {
        throw new Error('Gagal menyimpan data toko rekanan.');
      }
      await refreshData();
      return { success: true, message: `Toko rekanan "${saved.nama_toko}" berhasil disimpan.`, store: saved };
    } catch (e: any) {
      return { success: false, message: e.message || 'Gagal menyimpan data toko rekanan.' };
    }
  };

  const createPurchaseOrder = async (input: CreatePurchaseOrderInput) => {
    try {
      if (!rolePermissions.canIssue) {
        throw new Error('Hanya Clerk (Pelaksana Administrasi) yang berwenang menerbitkan Surat Pesanan (PO) baru.');
      }
      if (!input.nama_toko?.trim()) {
        throw new Error('Nama toko rekanan wajib diisi.');
      }
      const validItems = (input.items || []).filter(
        (it) => it.nama_barang?.trim() && Number(it.qty_pesan) > 0
      );
      if (validItems.length === 0) {
        throw new Error('Tambahkan minimal 1 material dengan kuantitas pesanan lebih dari 0.');
      }

      const client = getSupabaseClient();
      const targetProj = activeProject || activeContext?.projects[0];
      const wsId =
        targetProj?.workspace_id ||
        activeWorkspaceId ||
        (activeContext?.workspaces.find((w) => w.type === 'COMPANY')?.id as string);
      const prId = targetProj?.id || activeProjectId;

      let resolvedStoreId = input.store_id || null;
      if (!resolvedStoreId) {
        const savedStore = await saveSupplierStore({
          nama_toko: input.nama_toko.trim(),
          telepon: input.toko_kontak?.trim(),
          syarat_bayar_default: input.payment_terms,
          project_id: prId,
        });
        if (savedStore?.id) resolvedStoreId = savedStore.id;
      }

      const poNo = input.po_no?.trim() || generateNextPoNumber(purchaseOrders, input.tanggal_po);
      const totalAmountRp = Math.round(
        validItems.reduce(
          (sum, it) => sum + Math.max(0, Number(it.qty_pesan) || 0) * Math.max(0, Number(it.harga_satuan_po) || 0),
          0
        )
      );
      const dpAmountRp =
        input.payment_terms === 'DP_PELUNASAN'
          ? Math.min(totalAmountRp, Math.max(0, Math.round(Number(input.dp_amount_rp) || 0)))
          : 0;
      const dueDate =
        input.jatuh_tempo_bayar !== undefined
          ? input.jatuh_tempo_bayar
          : computeDueDateFromTerms(input.tanggal_po, input.payment_terms);

      const { data: insertedPo, error: poErr } = await client
        .from('purchase_orders')
        .insert({
          workspace_id: wsId || null,
          project_id: prId,
          po_no: poNo,
          store_id: resolvedStoreId,
          nama_toko: input.nama_toko.trim(),
          toko_kontak: input.toko_kontak?.trim() || null,
          tanggal_po: input.tanggal_po || new Date().toISOString(),
          estimasi_tiba: input.estimasi_tiba || null,
          payment_terms: input.payment_terms || 'TUNAI_SAAT_TIBA',
          jatuh_tempo_bayar: dueDate || null,
          dp_amount_rp: dpAmountRp,
          total_amount_rp: totalAmountRp,
          catatan_toko: input.catatan_toko?.trim() || null,
          created_by: user.id || null,
          created_by_name: `${user.name} (${activeRole})`,
          status_dokumen: 'DITERBITKAN',
        })
        .select()
        .single();

      if (poErr || !insertedPo) throw poErr || new Error('Gagal membuat header Surat Pesanan.');

      const itemRows = validItems.map((it, idx) => ({
        po_id: insertedPo.id,
        project_id: prId,
        boq_item_id: it.boq_item_id || null,
        nama_barang: it.nama_barang.trim(),
        satuan: it.satuan?.trim() || 'Unit',
        qty_pesan: Number(it.qty_pesan),
        harga_satuan_po: Math.max(0, Number(it.harga_satuan_po) || 0),
        harga_pagu_boq: Math.max(0, Number(it.harga_pagu_boq) || 0),
        subtotal_rp: Math.round(Number(it.qty_pesan) * Math.max(0, Number(it.harga_satuan_po) || 0)),
        catatan: it.catatan?.trim() || null,
        sort_order: idx,
      }));

      const { data: insertedItems, error: itemsErr } = await client
        .from('purchase_order_items')
        .insert(itemRows)
        .select();

      if (itemsErr) throw itemsErr;

      await refreshData();
      const createdPo: PurchaseOrder = {
        ...insertedPo,
        dp_amount_rp: Number(insertedPo.dp_amount_rp) || 0,
        total_amount_rp: Number(insertedPo.total_amount_rp) || 0,
        items: (insertedItems || []).map((pi: any) => ({
          ...pi,
          qty_pesan: Number(pi.qty_pesan) || 0,
          harga_satuan_po: Number(pi.harga_satuan_po) || 0,
          harga_pagu_boq: Number(pi.harga_pagu_boq) || 0,
          subtotal_rp: Number(pi.subtotal_rp) || 0,
        })),
      };
      return {
        success: true,
        message: `Surat Pesanan ${poNo} berhasil diterbitkan dan masuk antrean pengesahan berantai.`,
        po: createdPo,
      };
    } catch (e: any) {
      return { success: false, message: e.message || 'Gagal menerbitkan Surat Pesanan (PO).' };
    }
  };

  const advancePurchaseOrderWorkflow = async (
    poId: string,
    nextStatus: StatusDokumenWorkflow,
    customActorRole?: ImpersonateRole
  ) => {
    try {
      const client = getSupabaseClient();
      const targetPo = purchaseOrders.find((p) => p.id === poId);
      if (!targetPo) throw new Error('Surat Pesanan (PO) tidak ditemukan.');

      const effectiveRole = customActorRole || activeRole;
      const effectivePerms = customActorRole ? getRolePermissions(customActorRole) : rolePermissions;
      const isSoloAllInOne = effectivePerms.canCheck && effectivePerms.canApprove && effectivePerms.canAcknowledge;
      if (!isSoloAllInOne) {
        const serialErr = validateSerialWorkflowTransition(targetPo.status_dokumen, nextStatus);
        if (serialErr) throw new Error(serialErr);
      }

      const actorTag = `${user.name} (${effectiveRole}) · ${new Date().toLocaleString('id-ID')}`;
      const payload: Record<string, any> = {
        status_dokumen: nextStatus,
        updated_at: new Date().toISOString(),
      };

      if (nextStatus === 'DIPERIKSA') {
        if (!effectivePerms.canCheck) {
          throw new Error('Jabatan Anda tidak memiliki hak untuk Memeriksa PO ini.');
        }
        payload.diperiksa_oleh = actorTag;
      } else if (nextStatus === 'DISETUJUI') {
        if (!effectivePerms.canApprove) {
          throw new Error('Jabatan Anda tidak memiliki hak untuk Menyetujui PO ini.');
        }
        payload.disetujui_oleh = actorTag;
      } else if (nextStatus === 'MENGETAHUI') {
        if (!effectivePerms.canAcknowledge) {
          throw new Error('Jabatan Anda tidak memiliki hak untuk Mengesahkan (TTE/QR) PO ini.');
        }
        if (isSoloAllInOne) {
          payload.diperiksa_oleh = payload.diperiksa_oleh || `${user.name} (Pemeriksa)`;
          payload.disetujui_oleh = payload.disetujui_oleh || `${user.name} (Penyetuju)`;
        }
        payload.mengetahui_oleh = actorTag;
        payload.tte_qr_code = `TTE-PO-${activeCompany.npwp || 'NA'}-${targetPo.po_no}-${Date.now()}`;
      }

      const { error } = await client.from('purchase_orders').update(payload).eq('id', poId);
      if (error) throw error;
      await refreshData();
      return {
        success: true,
        message:
          nextStatus === 'MENGETAHUI'
            ? `Surat Pesanan ${targetPo.po_no} resmi DISAHKAN (TTE/QR) dan siap dikirim ke toko rekanan!`
            : `Status Surat Pesanan ${targetPo.po_no} berhasil dinaikkan menjadi ${nextStatus}.`,
      };
    } catch (e: any) {
      return { success: false, message: e.message || 'Gagal memperbarui status pengesahan PO.' };
    }
  };

  const markPurchaseOrderSent = async (poId: string) => {
    try {
      if (!rolePermissions.canIssue) {
        throw new Error('Hanya Clerk (Pelaksana) yang dapat menandai PO telah dikirim ke toko.');
      }
      const targetPo = purchaseOrders.find((p) => p.id === poId);
      if (!targetPo) throw new Error('Surat Pesanan tidak ditemukan.');
      if (targetPo.status_dokumen !== 'MENGETAHUI') {
        throw new Error('PO wajib disahkan hingga tahap Mengetahui (TTE/QR) sebelum dikirim ke toko.');
      }
      const client = getSupabaseClient();
      const nowIso = new Date().toISOString();
      const { error } = await client
        .from('purchase_orders')
        .update({ sent_to_store_at: nowIso, updated_at: nowIso })
        .eq('id', poId);
      if (error) throw error;
      await refreshData();
      return {
        success: true,
        message: `Surat Pesanan ${targetPo.po_no} ditandai terkirim ke ${targetPo.nama_toko}.`,
      };
    } catch (e: any) {
      return { success: false, message: e.message || 'Gagal memperbarui status pengiriman PO.' };
    }
  };

  const receivePurchaseOrderItems = async (input: ReceivePurchaseOrderInput) => {
    try {
      if (!rolePermissions.canIssue) {
        throw new Error('Hanya Clerk (Pelaksana) yang dapat mencatat penerimaan barang PO ke gudang.');
      }
      const targetPo = purchaseOrders.find((p) => p.id === input.poId);
      if (!targetPo) throw new Error('Surat Pesanan (PO) tidak ditemukan.');
      if (targetPo.is_batal || targetPo.is_ganti || targetPo.status_dokumen === 'BATAL' || targetPo.status_dokumen === 'DIGANTI') {
        throw new Error('PO yang dibatalkan atau diganti tidak dapat menerima barang.');
      }
      if (targetPo.status_dokumen !== 'MENGETAHUI') {
        throw new Error('PO harus disahkan (TTE/QR) terlebih dahulu sebelum mencatat penerimaan barang.');
      }

      const receiveProg = computePoReceiveProgress(targetPo, stockMutations);
      const progByItemId = new Map(receiveProg.itemProgress.map((p) => [p.item.id, p]));

      const rowsToReceive = (input.items || []).filter((x) => Number(x.qty_terima) > 0);
      if (rowsToReceive.length === 0) {
        throw new Error('Masukkan kuantitas barang tiba pada minimal 1 material.');
      }

      for (const r of rowsToReceive) {
        const p = progByItemId.get(r.po_item_id);
        if (!p) throw new Error('Item PO tidak dikenali.');
        if (Number(r.qty_terima) > p.qtySisaTerima + 0.0001) {
          throw new Error(
            `Kuantitas diterima untuk "${p.item.nama_barang}" (${r.qty_terima}) melebihi sisa pesanan (${p.qtySisaTerima} ${p.item.satuan}).`
          );
        }
      }

      const client = getSupabaseClient();
      const targetProj = activeProject || activeContext?.projects[0];
      const wsId =
        targetProj?.workspace_id ||
        activeWorkspaceId ||
        (activeContext?.workspaces.find((w) => w.type === 'COMPANY')?.id as string);
      const prId = targetProj?.id || activeProjectId;

      const totalBatchValueRp = Math.round(
        rowsToReceive.reduce((sum, r) => {
          const p = progByItemId.get(r.po_item_id)!;
          return sum + Number(r.qty_terima) * (Number(p.item.harga_satuan_po) || 0);
        }, 0)
      );

      let receiptId: string | null = null;
      const cleanSj = input.nomor_surat_jalan?.trim() || '';
      const urls = (input.lampiran_nota_urls || []).filter(Boolean);
      if (cleanSj || urls.length > 0) {
        const createdRc = await createProjectReceipt({
          project_id: prId,
          reference_no: cleanSj || `SJ-${targetPo.po_no}`,
          nama_toko: targetPo.nama_toko,
          toko_kontak: targetPo.toko_kontak,
          tanggal_nota: extractLocalDateFromIso(input.tanggal) || getLocalDateIso(),
          total_nota_fisik: totalBatchValueRp,
          lampiran_nota_urls: urls,
          notes: `Surat Jalan Penerimaan ${targetPo.po_no}${input.catatan ? ` · ${input.catatan.trim()}` : ''}`,
          receipt_scope: 'BELANJA_BARANG',
          created_by: user.id || undefined,
          created_by_name: `${user.name} (${activeRole})`,
        });
        if (createdRc?.id) receiptId = createdRc.id;
      }

      const insertPayload = rowsToReceive.map((r) => {
        const p = progByItemId.get(r.po_item_id)!;
        const unitPrice = Math.max(0, Number(p.item.harga_satuan_po) || 0);
        return {
          idempotency_key: crypto.randomUUID(),
          workspace_id: wsId,
          project_id: prId,
          item_id: p.item.boq_item_id || null,
          nama_barang: p.item.nama_barang,
          transaction_type: 'MASUK',
          quantity: Number(r.qty_terima),
          uom: p.item.satuan || 'Unit',
          occurred_at: input.tanggal || new Date().toISOString(),
          reference_no: cleanSj || targetPo.po_no,
          counterparty: input.pic_penerima?.trim() || user.name || 'Gudang',
          notes: input.catatan?.trim() || `Penerimaan barang dari ${targetPo.po_no} (${targetPo.nama_toko})`,
          purpose: `Penerimaan ${targetPo.po_no} (${targetPo.nama_toko})`,
          beban_biaya: 'PROYEK_BOQ',
          is_custom_item: !p.item.boq_item_id,
          source_name: targetPo.nama_toko,
          recipient_name: input.pic_penerima?.trim() || user.name || 'Gudang',
          owner_type: 'KONTRAKTOR',
          status_dokumen: 'DITERBITKAN',
          created_by_name: `${user.name} (${activeRole})`,
          harga_satuan_beli: unitPrice,
          status_harga: unitPrice > 0 ? 'TERCATAT' : 'BELUM_DIKETAHUI',
          nama_toko: targetPo.nama_toko,
          toko_kontak: targetPo.toko_kontak || null,
          tanggal_nota: extractLocalDateFromIso(input.tanggal) || getLocalDateIso(),
          total_nota_fisik: totalBatchValueRp,
          lampiran_nota_urls: urls,
          receipt_id: receiptId,
          po_id: targetPo.id,
          po_item_id: p.item.id,
        };
      });

      const { error: invErr } = await client.from('inventory_transactions').insert(insertPayload);
      if (invErr) throw invErr;

      if (!targetPo.sent_to_store_at) {
        await client
          .from('purchase_orders')
          .update({ sent_to_store_at: new Date().toISOString(), updated_at: new Date().toISOString() })
          .eq('id', targetPo.id);
      }

      await refreshData();
      return {
        success: true,
        message: `${rowsToReceive.length} jenis material dari ${targetPo.po_no} berhasil masuk gudang dengan harga PO terkunci.`,
      };
    } catch (e: any) {
      return { success: false, message: e.message || 'Gagal mencatat penerimaan barang PO.' };
    }
  };

  const payPurchaseOrder = async (input: PayPurchaseOrderInput) => {
    try {
      if (!rolePermissions.canIssue) {
        throw new Error('Hanya Clerk (Pelaksana) yang dapat mencatat pembayaran PO dari kas proyek.');
      }
      const targetPo = purchaseOrders.find((p) => p.id === input.poId);
      if (!targetPo) throw new Error('Surat Pesanan (PO) tidak ditemukan.');
      if (targetPo.is_batal || targetPo.is_ganti || targetPo.status_dokumen === 'BATAL' || targetPo.status_dokumen === 'DIGANTI') {
        throw new Error('PO yang dibatalkan atau diganti tidak dapat dibayar.');
      }
      if (targetPo.status_dokumen !== 'MENGETAHUI') {
        throw new Error('PO wajib disahkan (TTE/QR) sebelum melakukan pembayaran.');
      }

      const amount = Math.round(Number(input.jumlah_rp) || 0);
      if (amount <= 0) throw new Error('Nominal pembayaran harus lebih dari Rp 0.');

      const payProg = computePoPaymentProgress(targetPo, cashMutations);
      if (amount > payProg.sisaBayarRp + 1) {
        throw new Error(
          `Nominal bayar melebihi sisa tagihan PO (sisa: Rp ${payProg.sisaBayarRp.toLocaleString('id-ID')}).`
        );
      }
      if (amount > currentCashBalance) {
        throw new Error(
          `Saldo kas proyek saat ini (Rp ${currentCashBalance.toLocaleString('id-ID')}) tidak mencukupi. Catat dana masuk terlebih dahulu.`
        );
      }

      const jenisLabel =
        input.jenis_bayar === 'DP'
          ? 'Pembayaran Uang Muka (DP)'
          : amount >= payProg.sisaBayarRp
            ? 'Pelunasan'
            : 'Pembayaran Sebagian';
      const urls = (input.lampiran_nota_urls || []).filter(Boolean);

      const res = await addCashMutation({
        jenis: 'KELUAR',
        jumlah_rp: amount,
        untuk_apa: `${jenisLabel} ${targetPo.po_no} — ${targetPo.nama_toko}`,
        kategori_keperluan: 'Material',
        beban_biaya: 'PROYEK_BOQ',
        pic: input.pic?.trim() || user.name || 'Clerk',
        nomor_kuitansi: input.nomor_kuitansi?.trim() || targetPo.po_no,
        tanggal: input.tanggal || new Date().toISOString(),
        payment_method: input.payment_method || 'TRANSFER',
        status_bukti: urls.length > 0 ? 'TERLAMPIR' : 'BUKTI_MENYUSUL',
        lampiran_nota_urls: urls,
        nama_toko: targetPo.nama_toko,
        toko_kontak: targetPo.toko_kontak,
        source_module: 'PO_PENGADAAN',
        source_entity_id: targetPo.id,
        source_entity_no: targetPo.po_no,
        catatan: input.catatan?.trim() || `Pembayaran otomatis tertaut ke Surat Pesanan ${targetPo.po_no}`,
      });

      if (!res.success) return res;
      return {
        success: true,
        message: `${jenisLabel} ${targetPo.po_no} sebesar Rp ${amount.toLocaleString('id-ID')} berhasil dicatat ke Mutasi Dana.`,
      };
    } catch (e: any) {
      return { success: false, message: e.message || 'Gagal mencatat pembayaran PO.' };
    }
  };

  const batalPurchaseOrder = async (poId: string, reason: string) => {
    try {
      if (!rolePermissions.canInitiateBatalGanti && !rolePermissions.canInstructBatalGanti) {
        throw new Error('Jabatan Anda tidak memiliki akses untuk membatalkan Surat Pesanan.');
      }
      if (!reason || reason.trim().length < 5) {
        throw new Error('Alasan pembatalan PO minimal 5 karakter.');
      }
      const targetPo = purchaseOrders.find((p) => p.id === poId);
      if (!targetPo) throw new Error('Surat Pesanan tidak ditemukan.');

      const receiveProg = computePoReceiveProgress(targetPo, stockMutations);
      const payProg = computePoPaymentProgress(targetPo, cashMutations);
      if (receiveProg.totalQtyDiterima > 0 || payProg.totalDibayarRp > 0) {
        throw new Error(
          'PO tidak dapat dibatalkan karena sudah memiliki penerimaan barang gudang atau pembayaran kas aktif. Batalkan mutasi terkait terlebih dahulu.'
        );
      }

      const client = getSupabaseClient();
      const { error } = await client
        .from('purchase_orders')
        .update({
          is_batal: true,
          status_dokumen: 'BATAL',
          alasan_batal_ganti: `Dibatalkan oleh ${user.name} (${activeRole}). Alasan: ${reason.trim()}`,
          updated_at: new Date().toISOString(),
        })
        .eq('id', poId);

      if (error) throw error;
      await logAuditEvent('BATAL', 'PO_PENGADAAN', poId, { reason: reason.trim(), po_no: targetPo.po_no });
      await refreshData();
      return {
        success: true,
        message: `Surat Pesanan ${targetPo.po_no} berhasil dibatalkan. Kuota pemesanan BOQ otomatis dikembalikan.`,
      };
    } catch (e: any) {
      return { success: false, message: e.message || 'Gagal membatalkan Surat Pesanan.' };
    }
  };

  const gantiPurchaseOrder = async (
    poId: string,
    newInput: CreatePurchaseOrderInput,
    reason: string
  ) => {
    try {
      if (!rolePermissions.canInitiateBatalGanti && !rolePermissions.canInstructBatalGanti) {
        throw new Error('Jabatan Anda tidak memiliki akses untuk mengganti Surat Pesanan.');
      }
      if (!reason || reason.trim().length < 5) {
        throw new Error('Alasan penggantian PO minimal 5 karakter.');
      }
      const oldPo = purchaseOrders.find((p) => p.id === poId);
      if (!oldPo) throw new Error('Surat Pesanan lama tidak ditemukan.');

      const receiveProg = computePoReceiveProgress(oldPo, stockMutations);
      const payProg = computePoPaymentProgress(oldPo, cashMutations);
      if (receiveProg.totalQtyDiterima > 0 || payProg.totalDibayarRp > 0) {
        throw new Error(
          'PO yang sudah memiliki penerimaan barang atau pembayaran kas tidak dapat diganti langsung. Buat PO susulan baru atau batalkan mutasi terkait terlebih dahulu.'
        );
      }

      const revSuffix = `REV${Math.floor(10 + Math.random() * 89)}`;
      const revPoNo = `${oldPo.po_no}-${revSuffix}`;
      const created = await createPurchaseOrder({ ...newInput, po_no: revPoNo });
      if (!created.success || !created.po) {
        throw new Error(created.message || 'Gagal menerbitkan PO revisi pengganti.');
      }

      const client = getSupabaseClient();
      await client
        .from('purchase_orders')
        .update({ referensi_ganti_id: oldPo.id })
        .eq('id', created.po.id);

      const { error: updErr } = await client
        .from('purchase_orders')
        .update({
          is_ganti: true,
          status_dokumen: 'DIGANTI',
          referensi_ganti_id: created.po.id,
          alasan_batal_ganti: `Digantikan oleh ${revPoNo} oleh ${user.name} (${activeRole}). Alasan: ${reason.trim()}`,
          updated_at: new Date().toISOString(),
        })
        .eq('id', oldPo.id);

      if (updErr) throw updErr;
      await logAuditEvent('GANTI', 'PO_PENGADAAN', poId, { new_po_id: created.po.id, new_po_no: created.po.po_no, reason: reason.trim() });
      await refreshData();
      return {
        success: true,
        message: `Surat Pesanan ${oldPo.po_no} ditandai DIGANTI dan revisi baru ${revPoNo} berhasil diterbitkan.`,
      };
    } catch (e: any) {
      return { success: false, message: e.message || 'Gagal mengganti Surat Pesanan.' };
    }
  };

  // ============================================================================
  // DOKUMEN RESMI & PERSETUJUAN BERANTAI (SERIAL APPROVAL + CHECKSUM SHA-256 ASLI)
  // ============================================================================
  const issueOfficialDocument = async (params: {
    jenis: 'MUTASI_STOK' | 'MUTASI_KAS' | 'PO_PENGADAAN' | 'INVENTARIS_LENGKAP' | 'GABUNGAN_PROYEK';
    judul: string;
    periode: string;
    ringkasan: string;
    total_nilai_atau_item: string;
    audience_pov?: DocumentAudiencePov;
    extraSnapshot?: Record<string, unknown>;
  }) => {
    try {
      if (!rolePermissions.canIssue) {
        throw new Error('Hanya Clerk (Pelaksana Administrasi) yang memiliki wewenang menerbitkan Dokumen Resmi baru.');
      }
      const client = getSupabaseClient();
      const targetProj = activeProject || activeContext?.projects[0];
      const wsId = targetProj?.workspace_id || activeWorkspaceId || (activeContext?.workspaces.find(w => w.type === 'COMPANY')?.id as string);
      const prId = targetProj?.id || activeProjectId;

      const prefix =
        params.jenis === 'MUTASI_STOK'
          ? 'BA-STOK'
          : params.jenis === 'MUTASI_KAS'
          ? 'BA-KAS'
          : params.jenis === 'PO_PENGADAAN'
          ? 'BA-PO'
          : params.jenis === 'GABUNGAN_PROYEK'
          ? 'BA-PROYEK'
          : 'BA-INV';
      const docCode = `${prefix}-${getLocalDateIso().replace(/-/g, '')}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
      const issuedAt = new Date().toISOString();
      const resolvedAudience: DocumentAudiencePov =
        params.audience_pov ||
        (params.jenis === 'MUTASI_KAS' || params.jenis === 'PO_PENGADAAN'
          ? 'KONTRAKTOR'
          : params.jenis === 'MUTASI_STOK'
          ? 'UMUM'
          : 'KONTRAKTOR');

      const snapshotObj: Record<string, unknown> = {
        document_no: docCode,
        jenis: params.jenis,
        judul: params.judul.trim(),
        periode: params.periode,
        ringkasan: params.ringkasan,
        total_nilai_atau_item: params.total_nilai_atau_item,
        audience_pov: resolvedAudience,
        penandatangan: user.name,
        jabatan: activeRole,
        issued_at: issuedAt,
        ...(params.extraSnapshot || {}),
      };

      const shaHash = await computeDeterministicSha256(snapshotObj);

      const activeCashForDoc = cashMutations.filter((c) => !isCashRowExcluded(c));
      const activeCashBalanceForDoc = activeCashForDoc.reduce(
        (sum, c) => sum + (c.jenis === 'MASUK' ? Number(c.jumlah_rp) || 0 : -(Number(c.jumlah_rp) || 0)),
        0
      );

      const resolvedTotalTx =
        typeof params.extraSnapshot?.active_count === 'number'
          ? params.extraSnapshot.active_count
          : typeof params.extraSnapshot?.total_pos_boq === 'number'
          ? params.extraSnapshot.total_pos_boq + (resolvedAudience === 'KONTRAKTOR' ? activeCashForDoc.length : 0)
          : params.jenis === 'MUTASI_KAS'
          ? activeCashForDoc.length
          : params.jenis === 'MUTASI_STOK'
          ? stockMutations.filter((m) => !m.is_batal && !m.is_ganti).length
          : items.length;

      const resolvedAmountSummary =
        typeof params.extraSnapshot?.saldo_akhir === 'number'
          ? params.extraSnapshot.saldo_akhir
          : typeof params.extraSnapshot?.aset_kerja_rp === 'number'
          ? params.extraSnapshot.aset_kerja_rp
          : params.jenis === 'MUTASI_KAS'
          ? activeCashBalanceForDoc
          : 0;

      const { error } = await client.from('documents').insert({
        workspace_id: wsId,
        project_id: prId,
        document_no: docCode,
        document_type: params.jenis,
        title: params.judul.trim(),
        status: 'ISSUED',
        status_dokumen: 'DITERBITKAN',
        audience_pov: resolvedAudience,
        signer_name: user.name,
        signer_role: activeRole,
        signer_email: user.email || null,
        total_transactions: Math.max(0, Math.round(resolvedTotalTx)),
        amount_summary: Number.isFinite(resolvedAmountSummary) ? resolvedAmountSummary : 0,
        content_sha256: shaHash,
        qr_payload: `DOC:${docCode}:${activeCompany.npwp}`,
        snapshot: snapshotObj,
        created_by: user.id || null,
        issued_at: issuedAt
      });

      if (error) throw error;
      await refreshData();
      return { success: true, message: `Dokumen Resmi ${docCode} berhasil diterbitkan oleh Clerk dan siap memasuki alur persetujuan berantai.` };
    } catch (e: any) {
      return { success: false, message: e.message || 'Gagal menerbitkan dokumen resmi.' };
    }
  };

  const advanceDocumentWorkflow = async (
    docDbId: string,
    nextStatus: StatusDokumenWorkflow,
    customActorRole?: ImpersonateRole
  ) => {
    try {
      const client = getSupabaseClient();
      const targetDoc = documents.find((d) => d.db_id === docDbId || d.id === docDbId);
      if (!targetDoc) throw new Error('Dokumen resmi tidak ditemukan pada arsip proyek.');
      const currentStatus = targetDoc.status_dokumen || 'DITERBITKAN';

      const effectiveRole = customActorRole || activeRole;
      const effectivePerms = customActorRole ? getRolePermissions(customActorRole) : rolePermissions;
      const isSoloAllInOne = effectivePerms.canCheck && effectivePerms.canApprove && effectivePerms.canAcknowledge;
      if (!isSoloAllInOne) {
        const serialErr = validateSerialWorkflowTransition(currentStatus, nextStatus);
        if (serialErr) throw new Error(serialErr);
      }

      const actorTag = `${user.name} (${effectiveRole}) · ${new Date().toLocaleString('id-ID')}`;
      const payload: any = { status_dokumen: nextStatus };

      if (nextStatus === 'DIPERIKSA') {
        if (!effectivePerms.canCheck) throw new Error('Jabatan Anda tidak memiliki wewenang untuk Memeriksa (Tahap 2) dokumen ini.');
        payload.diperiksa_oleh = actorTag;
      } else if (nextStatus === 'DISETUJUI') {
        if (!effectivePerms.canApprove) throw new Error('Jabatan Anda tidak memiliki wewenang untuk Menyetujui (Tahap 3) dokumen ini.');
        payload.disetujui_oleh = actorTag;
      } else if (nextStatus === 'MENGETAHUI') {
        if (!effectivePerms.canAcknowledge) throw new Error('Jabatan Anda tidak memiliki wewenang untuk Mengesahkan TTE/QR (Tahap 4) dokumen ini.');
        if (isSoloAllInOne) {
          payload.diperiksa_oleh = payload.diperiksa_oleh || `${user.name} (Pemeriksa)`;
          payload.disetujui_oleh = payload.disetujui_oleh || `${user.name} (Penyetuju)`;
        }
        payload.mengetahui_oleh = actorTag;
        payload.status = 'SIGNED';
        payload.tte_qr_code = `TTE-DOC-${activeCompany.npwp}-${docDbId.slice(0, 8).toUpperCase()}-${Date.now()}`;
      }

      const { error } = await client.from('documents').update(payload).eq('id', docDbId);
      if (error) throw error;
      await refreshData();
      return {
        success: true,
        message:
          nextStatus === 'MENGETAHUI'
            ? 'Dokumen Resmi telah DISAHKAN dengan Tanda Tangan Elektronik (TTE) & QR Code Verifikasi!'
            : `Tahap persetujuan Dokumen Resmi berhasil dinaikkan menjadi: ${nextStatus}.`
      };
    } catch (e: any) {
      return { success: false, message: e.message || 'Gagal memproses persetujuan dokumen.' };
    }
  };

  const batalOfficialDocument = async (docDbId: string, reason: string) => {
    try {
      if (!rolePermissions.canInitiateBatalGanti && !rolePermissions.canInstructBatalGanti) {
        throw new Error('Jabatan Pengamat tidak memiliki akses untuk membatalkan dokumen.');
      }
      if (!reason || reason.trim().length < 5) throw new Error('Alasan pembatalan dokumen minimal 5 karakter.');
      const client = getSupabaseClient();
      const { error } = await client.from('documents').update({
        is_batal: true,
        status: 'REVOKED',
        status_dokumen: 'BATAL',
        alasan_batal_ganti: `Dibatalkan oleh ${user.name} (${activeRole}). Alasan: ${reason.trim()}`
      }).eq('id', docDbId);

      if (error) throw error;
      await refreshData();
      return { success: true, message: 'Dokumen Resmi berhasil dibatalkan. Riwayat dokumen tetap tersimpan sebagai jejak audit.' };
    } catch (e: any) {
      return { success: false, message: e.message || 'Gagal membatalkan dokumen resmi.' };
    }
  };

  const gantiOfficialDocument = async (
    docDbId: string,
    newParams: {
      jenis: 'MUTASI_STOK' | 'MUTASI_KAS' | 'PO_PENGADAAN' | 'INVENTARIS_LENGKAP' | 'GABUNGAN_PROYEK';
      judul: string;
      periode: string;
      ringkasan: string;
      total_nilai_atau_item: string;
      audience_pov?: DocumentAudiencePov;
      extraSnapshot?: Record<string, unknown>;
    },
    reason: string
  ) => {
    try {
      if (!rolePermissions.canInitiateBatalGanti && !rolePermissions.canInstructBatalGanti) {
        throw new Error('Jabatan Pengamat tidak memiliki akses untuk mengganti dokumen.');
      }
      if (!reason || reason.trim().length < 5) throw new Error('Alasan penggantian dokumen minimal 5 karakter.');
      const client = getSupabaseClient();
      const targetProj = activeProject || activeContext?.projects[0];
      const wsId = targetProj?.workspace_id || activeWorkspaceId || (activeContext?.workspaces.find(w => w.type === 'COMPANY')?.id as string);
      const prId = targetProj?.id || activeProjectId;

      const prefix =
        newParams.jenis === 'MUTASI_STOK'
          ? 'BA-STOK-REV'
          : newParams.jenis === 'MUTASI_KAS'
          ? 'BA-KAS-REV'
          : newParams.jenis === 'PO_PENGADAAN'
          ? 'BA-PO-REV'
          : newParams.jenis === 'GABUNGAN_PROYEK'
          ? 'BA-PROYEK-REV'
          : 'BA-INV-REV';
      const newDocCode = `${prefix}-${getLocalDateIso().replace(/-/g, '')}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
      const issuedAt = new Date().toISOString();
      const oldDoc = documents.find((d) => d.db_id === docDbId || d.id === docDbId);
      const resolvedAudience: DocumentAudiencePov =
        newParams.audience_pov ||
        oldDoc?.audience_pov ||
        (newParams.jenis === 'MUTASI_KAS' || newParams.jenis === 'PO_PENGADAAN'
          ? 'KONTRAKTOR'
          : newParams.jenis === 'MUTASI_STOK'
          ? 'UMUM'
          : 'KONTRAKTOR');

      const snapshotObj: Record<string, unknown> = {
        document_no: newDocCode,
        jenis: newParams.jenis,
        judul: newParams.judul.trim(),
        periode: newParams.periode,
        ringkasan: newParams.ringkasan,
        total_nilai_atau_item: newParams.total_nilai_atau_item,
        audience_pov: resolvedAudience,
        replaces_document_id: docDbId,
        penandatangan: user.name,
        jabatan: activeRole,
        issued_at: issuedAt,
        ...(newParams.extraSnapshot || {}),
      };
      const shaHash = await computeDeterministicSha256(snapshotObj);

      const activeCashForRev = cashMutations.filter((c) => !isCashRowExcluded(c));
      const activeCashBalanceForRev = activeCashForRev.reduce(
        (sum, c) => sum + (c.jenis === 'MASUK' ? Number(c.jumlah_rp) || 0 : -(Number(c.jumlah_rp) || 0)),
        0
      );

      const resolvedTotalTx =
        newParams.jenis === 'MUTASI_KAS'
          ? activeCashForRev.length
          : newParams.jenis === 'MUTASI_STOK'
          ? stockMutations.filter((m) => !m.is_batal && !m.is_ganti).length
          : items.length;
      const resolvedAmountSummary =
        newParams.jenis === 'MUTASI_KAS' ? activeCashBalanceForRev : 0;

      const { data: insertedDoc, error: insertErr } = await client.from('documents').insert({
        workspace_id: wsId,
        project_id: prId,
        document_no: newDocCode,
        document_type: newParams.jenis,
        title: newParams.judul.trim(),
        status: 'ISSUED',
        status_dokumen: 'DITERBITKAN',
        audience_pov: resolvedAudience,
        signer_name: user.name,
        signer_role: activeRole,
        signer_email: user.email || null,
        total_transactions: Math.max(0, Math.round(resolvedTotalTx)),
        amount_summary: Number.isFinite(resolvedAmountSummary) ? resolvedAmountSummary : 0,
        referensi_ganti_id: docDbId,
        content_sha256: shaHash,
        qr_payload: `DOC:${newDocCode}:${activeCompany.npwp}`,
        snapshot: snapshotObj,
        created_by: user.id || null,
        issued_at: issuedAt
      }).select().single();

      if (insertErr) throw insertErr;

      const { error: updateErr } = await client.from('documents').update({
        is_ganti: true,
        status: 'REVOKED',
        status_dokumen: 'DIGANTI',
        referensi_ganti_id: insertedDoc?.id || null,
        alasan_batal_ganti: `Digantikan oleh Dokumen Revisi ${insertedDoc?.document_no || newDocCode} oleh ${user.name} (${activeRole}). Alasan: ${reason.trim()}`
      }).eq('id', docDbId);

      if (updateErr) throw updateErr;
      await refreshData();
      return { success: true, message: `Dokumen lama ditandai DIGANTI dan Dokumen Revisi baru (${newDocCode}) berhasil diterbitkan!` };
    } catch (e: any) {
      return { success: false, message: e.message || 'Gagal mengganti dokumen resmi.' };
    }
  };

  const reverseStockMutation = batalStockMutation;
  const reverseCashMutation = batalCashMutation;

  const logout = async () => {
    try {
      await signOutSupabase();
    } finally {
      try {
        localStorage.removeItem(APP_MODE_KEY);
        localStorage.removeItem(ACTIVE_ROLE_KEY);
        localStorage.removeItem('proyek_cair_active_workspace');
        localStorage.removeItem('proyek_cair_active_project');
        sessionStorage.clear();
      } catch {
        // Abaikan bila storage browser tidak tersedia
      }
      setAppModeState('PERSONAL');
      setCurrentView('landing');
      setItems([]);
      setPhysicalMaterials([]);
      setBoqSections([]);
      setStockMutations([]);
      setCashMutations([]);
      setPurchaseOrders([]);
      setSupplierStores([]);
      setDocuments([]);
      setProjectReceipts([]);
      setDailyProgressReports([]);
      setProjectWeatherLogs([]);
      setProjectSchedule(null);
      setScheduleRevisions([]);
      setProjectMediaAssets([]);
      setActiveClientName('');
      setUser({ ...DEFAULT_USER, id: '', email: '' });
    }
  };

  const updateUserProfile = async (updates: Partial<UserProfile>) => {
    const updatedUser = { ...user, ...updates };
    setUser(updatedUser);
    saveStoredUser(updatedUser);

    try {
      const client = getSupabaseClient();
      if (user.id) {
        await client.auth.updateUser({
          data: {
            full_name: updates.name ?? user.name,
            avatar_url: updates.avatar_url ?? user.avatar_url
          }
        });
        const profileUpdates: Record<string, any> = {};
        if (updates.name) profileUpdates.full_name = updates.name;
        if (updates.avatar_url !== undefined) profileUpdates.avatar_url = updates.avatar_url;
        if (Object.keys(profileUpdates).length > 0) {
          await client.from('profiles').update(profileUpdates).eq('id', user.id);
        }
      }
    } catch (err) {
      console.warn('Sinkronisasi profil Supabase:', err);
    }
  };

  const stockItems = items.filter(x => x.is_stock_item);
  const totalStockAssetValue = stockItems.reduce((s, x) => s + x.stok_saat_ini * x.harga_satuan, 0);
  const recordedStockCount = stockItems.filter(x => x.has_stock_history).length;
  const unrecordedStockCount = stockItems.length - recordedStockCount;
  // Item yang benar-benar butuh perhatian pengadaan darurat (Kondisi S-4: Habis):
  // HANYA menghitung pos material fisik yang belum tuntas (qty_pemenuhan_sisa > 0.0001),
  // pernah memiliki histori stok masuk/keluar (has_stock_history === true && qty_keluar_total > 0),
  // dan saldo fisiknya saat ini habis (stok_saat_ini <= 0).
  // Pos S-1 yang pekerjaannya belum dimulai DILARANG memicu alarm palsu!
  const outOfStockCount = stockItems.filter(
    x => x.has_stock_history && x.qty_keluar_total > 0 && x.qty_pemenuhan_sisa > 0.0001 && x.stok_saat_ini <= 0
  ).length;
  const lowStockCount = stockItems.filter(
    x => x.has_stock_history && x.qty_pemenuhan_sisa > 0.0001 && x.stok_saat_ini > 0 && x.stok_saat_ini <= x.stok_minimum
  ).length;
  const availableStockCount = stockItems.filter(
    x => x.has_stock_history && (x.stok_saat_ini > x.stok_minimum || x.qty_pemenuhan_sisa <= 0.0001)
  ).length;

  const updateCompanyLogo = async (logoUrl: string) => {
    const targetCompanyId = activeCompany.id || activeContext?.workspaces.find(w => w.type === 'COMPANY')?.company_id;
    if (!targetCompanyId) throw new Error('ID Perusahaan tidak ditemukan.');
    const client = getSupabaseClient();
    const { error } = await client
      .from('companies')
      .update({ logo_url: logoUrl, updated_at: new Date().toISOString() })
      .eq('id', targetCompanyId);
    if (error) throw error;
    setActiveCompany(prev => ({ ...prev, logoUrl }));
    await refreshActiveContext();
    await refreshData();
  };

  const tenantBranding: TenantBranding = {
    projectId: activeProjectId || activeProject?.id || '',
    contractorName:
      formatCanonicalEntityLabel(
        activeProject?.company_name || (activeCompany.id ? activeCompany.name : ''),
        'company'
      ) || 'Kontraktor',
    contractorNpwp: activeProject?.company_npwp || activeCompany.npwp || '',
    contractorLogoUrl: activeProject?.company_logo_url || activeCompany.logoUrl || '',
    clientName: formatCanonicalEntityLabel(activeClientName, 'company') || 'Klien',
    projectName: activeProject?.name || 'Proyek Aktif',
    projectCode: activeProject?.project_code || '',
    directorName: activeRole === 'CEO/Direktur' && user?.name ? user.name : 'Direktur Utama',
    directorEmail: activeRole === 'CEO/Direktur' && user?.email ? user.email : ''
  };

  const canViewFinancials = useMemo(() => {
    // Pengamat/Klien 100% terproteksi dari finansial internal kontraktor (termasuk saat CSA meninjau mode Pengamat)
    if (/viewer|pengamat|observer/i.test(activeRole || '')) {
      return false;
    }
    if (activeRole === 'CEO/Direktur') return true;
    const currentWsId = activeProject?.workspace_id || activeWorkspaceId;
    const isCsa = activeContext?.workspaces?.some(
      w => w.id === currentWsId && w.type === 'COMPANY' && w.is_company_super_admin
    );
    if (isCsa) return true;

    const currentProj = activeProject || activeContext?.projects.find(p => p.id === activeProjectId);
    if (currentProj?.custom_permissions?.canViewFinancials !== undefined) {
      return Boolean(currentProj.custom_permissions.canViewFinancials);
    }
    if (currentProj && typeof currentProj.can_view_financials === 'boolean') {
      return currentProj.can_view_financials;
    }

    // Fail-closed: tanpa proyek/izin eksplisit, akses finansial ditutup
    return false;
  }, [activeRole, activeContext, activeProjectId, activeProject, activeWorkspaceId]);

  const cashAccess = Boolean(canViewFinancials);

  const cashEvalContext = useMemo(
    () =>
      resolveCashEvalContext(
        activeRole,
        rolePermissions,
        { contractorName: tenantBranding.contractorName, clientName: tenantBranding.clientName },
        canViewFinancials
      ),
    [activeRole, rolePermissions, tenantBranding.contractorName, tenantBranding.clientName, canViewFinancials]
  );

  const cashSummaryMetrics = useMemo(
    () => computeCashSummaryMetrics(cashMutations, stockMutations, projectReceipts, cashEvalContext),
    [cashMutations, stockMutations, projectReceipts, cashEvalContext]
  );

  const procurementSummary = useMemo(
    () =>
      computeProcurementSummaryMetrics(
        purchaseOrders,
        items,
        stockMutations,
        cashMutations,
        activeRole,
        undefined,
        rolePermissions
      ),
    [purchaseOrders, items, stockMutations, cashMutations, activeRole, rolePermissions]
  );

  const currentCashBalance = cashSummaryMetrics.saldoSaatIni;
  const cashHasEntries = cashSummaryMetrics.activeCount > 0;
  const cashCriticalAlertCount = cashSummaryMetrics.isCashCritical ? 1 : 0;

  const pendingStockApprovalCount = useMemo(
    () =>
      countPendingStockApprovals(stockMutations, activeRole, rolePermissions) +
      countPendingDocumentApprovals(documents, activeRole, 'MUTASI_STOK', rolePermissions),
    [stockMutations, documents, activeRole, rolePermissions]
  );

  const pendingCashApprovalCount = useMemo(
    () =>
      activeRole === 'Viewer/Pengamat' || activeRole === 'Pengamat Kontraktor'
        ? 0
        : countPendingCashApprovals(cashMutations, activeRole, rolePermissions) +
          countPendingDocumentApprovals(documents, activeRole, 'MUTASI_KAS', rolePermissions),
    [cashMutations, documents, activeRole, rolePermissions]
  );

  const pendingPoApprovalCount = useMemo(
    () =>
      !ENABLE_PROCUREMENT_MODULE ||
      activeRole === 'Viewer/Pengamat' ||
      activeRole === 'Pengamat Kontraktor'
        ? 0
        : countPendingPoApprovals(purchaseOrders, activeRole, rolePermissions) +
          countPendingDocumentApprovals(documents, activeRole, 'PO_PENGADAAN', rolePermissions),
    [purchaseOrders, documents, activeRole, rolePermissions]
  );

  const pendingDocumentApprovalCount = useMemo(
    () =>
      activeRole === 'Viewer/Pengamat' || activeRole === 'Pengamat Kontraktor'
        ? 0
        : countPendingDocumentApprovals(documents, activeRole, 'GABUNGAN_PROYEK', rolePermissions),
    [documents, activeRole, rolePermissions]
  );

  const dailyProgressKpi = useMemo(
    () => summarizeDailyProgressMetrics(dailyProgressReports),
    [dailyProgressReports]
  );

  // Tanpa antrean persetujuan berantai: hanya memberi tanda jika ada selisih penilaian Klien (Cek Bersama)
  const pendingDailyProgressApprovalCount = useMemo(() => {
    if (activeRole === 'Viewer/Pengamat' || activeRole === 'Pengamat Kontraktor') return 0;
    const mitigation = evaluateContractorClientMitigation(projectSchedule);
    return mitigation.disputedItems.length;
  }, [activeRole, projectSchedule]);

  const saveDailyProgressReport = useCallback(
    async (
      input: Omit<DailyProgressReport, 'id' | 'project_id' | 'workspace_id' | 'created_at' | 'updated_at'> & {
        id?: string;
      }
    ): Promise<{ success: boolean; message: string; report?: DailyProgressReport }> => {
      if (/viewer|pengamat|observer/i.test(activeRole || '')) {
        return { success: false, message: 'Peran Viewer/Pengamat menggunakan fitur Tinjauan / Estimasi Versi Klien.' };
      }
      if (!activeProjectId) {
        return { success: false, message: 'Pilih proyek aktif terlebih dahulu.' };
      }
      const client = getSupabaseClient();
      if (!client) {
        return { success: false, message: 'Koneksi Supabase belum aktif.' };
      }
      const existing = input.id ? dailyProgressReports.find((r) => r.id === input.id) : undefined;
      if (existing) {
        if (existing.is_batal) {
          return {
            success: false,
            message: 'Laporan yang sudah dibatalkan tidak dapat diubah.',
          };
        }
        const access = evaluateReportCorrectionAccess(activeRole, existing);
        if (!access.canEdit) {
          return {
            success: false,
            message: access.lockedReason || 'Laporan telah dikunci oleh koreksi jabatan yang lebih tinggi.',
          };
        }
      }

      const nowIso = new Date().toISOString();
      const actorName = user.name || activeRole || 'Pelaksana';
      const actorRank = getRoleHierarchyRank(activeRole);
      const prevMeta: DailyReportReviewMeta = {
        ...(existing?.review_meta || {}),
        ...(input.review_meta || {}),
      };

      const nextReviewMeta: DailyReportReviewMeta = !existing
        ? {
            ...prevMeta,
            author_role: activeRole,
            author_rank: actorRank,
          }
        : actorRank > (existing.review_meta?.author_rank || 1)
        ? {
            ...prevMeta,
            author_role: existing.review_meta?.author_role || 'Clerk',
            author_rank: existing.review_meta?.author_rank || 1,
            corrected_by_role: activeRole,
            corrected_by_rank: actorRank,
            corrected_by_name: `${actorName} (${activeRole})`,
            corrected_at: nowIso,
            correction_note:
              input.review_meta?.correction_note ||
              existing.review_meta?.correction_note ||
              `Dikoreksi oleh ${activeRole}`,
          }
        : prevMeta;

      let qrToken = input.tte_qr_code || existing?.tte_qr_code;
      if (!qrToken) {
        const hash = await computeDeterministicSha256({
          report_no: input.report_no,
          report_date: input.report_date,
          project_id: activeProjectId,
          actorName,
        });
        qrToken = `PROYEKCAIR-LPH:${input.report_no}:${hash.slice(0, 12).toUpperCase()}`;
      }

      const payload: Record<string, any> = {
        workspace_id: activeWorkspaceId || null,
        project_id: activeProjectId,
        report_date: input.report_date,
        report_no: input.report_no,
        day_number: input.day_number ?? null,
        location: input.location || null,
        overall_status: input.overall_status || 'LANCAR',
        executive_summary: input.executive_summary || '',
        work_items: input.work_items || [],
        manpower_logs: input.manpower_logs || [],
        equipment_logs: input.equipment_logs || [],
        issues_logs: input.issues_logs || [],
        hse_data: input.hse_data || {},
        weather_logs: input.weather_logs || [],
        next_day_plan: input.next_day_plan || [],
        photo_attachments: input.photo_attachments || [],
        client_requests: input.client_requests || [],
        planned_cum_pct: input.planned_cum_pct ?? null,
        actual_cum_pct: input.actual_cum_pct ?? null,
        wbs_progress: input.wbs_progress || [],
        review_meta: nextReviewMeta,
        status_dokumen: input.status_dokumen || existing?.status_dokumen || 'DITERBITKAN',
        tte_qr_code: qrToken,
        created_by: existing?.created_by || user.id || null,
        created_by_name: input.created_by_name || existing?.created_by_name || actorName,
        updated_at: nowIso,
      };

      try {
        let savedReport: DailyProgressReport;
        if (input.id) {
          const { data, error } = await client
            .from('daily_progress_reports')
            .update(payload)
            .eq('id', input.id)
            .select()
            .single();
          if (error) throw error;
          savedReport = data as DailyProgressReport;
        } else {
          const { data, error } = await client
            .from('daily_progress_reports')
            .insert(payload)
            .select()
            .single();
          if (error) throw error;
          savedReport = data as DailyProgressReport;
        }

        // Efek domino 2-arah: sinkronkan daily_report_id pada project_media_assets (tautkan yang terpilih & lepas yang ditolak)
        const attachedPhotos = Array.isArray(input.photo_attachments) ? input.photo_attachments : [];
        if (savedReport?.id) {
          const attachedIds = new Set(attachedPhotos.map((p) => p.id).filter(Boolean));
          const attachedUrls = new Set(attachedPhotos.map((p) => p.url).filter(Boolean));
          const matchingMediaIds = projectMediaAssets
            .filter(
              (a) =>
                (attachedIds.has(a.id) || attachedUrls.has(a.media_url)) &&
                a.daily_report_id !== savedReport.id
            )
            .map((a) => a.id);
          if (matchingMediaIds.length > 0) {
            await client
              .from('project_media_assets')
              .update({
                daily_report_id: savedReport.id,
                updated_at: nowIso,
              })
              .eq('project_id', activeProjectId)
              .in('id', matchingMediaIds);
          }

          const detachedMediaIds = projectMediaAssets
            .filter(
              (a) =>
                a.daily_report_id === savedReport.id &&
                !attachedIds.has(a.id) &&
                !attachedUrls.has(a.media_url)
            )
            .map((a) => a.id);
          if (detachedMediaIds.length > 0) {
            await client
              .from('project_media_assets')
              .update({
                daily_report_id: null,
                updated_at: nowIso,
              })
              .eq('project_id', activeProjectId)
              .in('id', detachedMediaIds);
          }
        }

        await refreshData();
        return {
          success: true,
          message: input.id
            ? 'Laporan Progres Harian berhasil diperbarui.'
            : 'Laporan Progres Harian berhasil diterbitkan.',
          report: savedReport,
        };
      } catch (err: any) {
        return { success: false, message: err?.message || 'Gagal menyimpan Laporan Progres Harian.' };
      }
    },
    [activeRole, activeProjectId, activeWorkspaceId, user, dailyProgressReports, projectMediaAssets]
  );

  const advanceDailyProgressWorkflow = useCallback(
    async (reportId: string, nextStatus: StatusDokumenWorkflow): Promise<{ success: boolean; message: string }> => {
      const target = dailyProgressReports.find((r) => r.id === reportId);
      if (!target) return { success: false, message: 'Laporan tidak ditemukan.' };
      if (target.is_batal) return { success: false, message: 'Laporan sudah dibatalkan.' };
      const transitionCheck = validateDailyProgressTransition(
        target.status_dokumen,
        nextStatus,
        activeRole,
        rolePermissions
      );
      if (!transitionCheck.ok) {
        return { success: false, message: transitionCheck.reason || 'Transisi pengesahan ditolak.' };
      }
      const client = getSupabaseClient();
      if (!client) return { success: false, message: 'Koneksi Supabase belum aktif.' };

      const actorStamp = `${user.name || activeRole} (${activeRole})`;
      const updates: Partial<DailyProgressReport> = {
        status_dokumen: nextStatus,
        updated_at: new Date().toISOString(),
      };
      if (nextStatus === 'DIPERIKSA') updates.diperiksa_oleh = actorStamp;
      if (nextStatus === 'DISETUJUI') updates.disetujui_oleh = actorStamp;
      if (nextStatus === 'MENGETAHUI') {
        updates.mengetahui_oleh = actorStamp;
        const hash = await computeDeterministicSha256({
          report_no: target.report_no,
          report_date: target.report_date,
          project_id: target.project_id,
          actorStamp,
        });
        updates.tte_qr_code = `PROYEKCAIR-LPH:${target.report_no}:${hash.slice(0, 12).toUpperCase()}`;
      }

      try {
        const { error } = await client
          .from('daily_progress_reports')
          .update(updates)
          .eq('id', reportId);
        if (error) throw error;
        await refreshData();
        return {
          success: true,
          message: `Status laporan berhasil diperbarui: ${getDailyReportStatusDisplay(nextStatus).label}.`,
        };
      } catch (err: any) {
        return { success: false, message: err?.message || 'Gagal memproses pengesahan laporan.' };
      }
    },
    [dailyProgressReports, user, activeRole, rolePermissions]
  );

  const updateDailyClientRequestStatus = useCallback(
    async (
      reportId: string,
      requestId: string,
      status: DailyClientRequestStatus,
      tanggapanKlien?: string
    ): Promise<{ success: boolean; message: string }> => {
      const target = dailyProgressReports.find((r) => r.id === reportId);
      if (!target) return { success: false, message: 'Laporan tidak ditemukan.' };
      const client = getSupabaseClient();
      if (!client) return { success: false, message: 'Koneksi Supabase belum aktif.' };

      const isClientActor = /viewer|pengamat|observer/i.test(activeRole || '');
      const sumber = isClientActor ? 'KLIEN_APLIKASI' : 'KOORDINASI_LAPANGAN';
      const actorLabel = isClientActor
        ? `${user.name || 'Perwakilan Klien'} (${tenantBranding.clientName || 'Klien'})`
        : `${user.name || activeRole} (${activeRole})`;

      try {
        const { data, error } = await client.rpc('respond_daily_client_request', {
          p_report_id: reportId,
          p_request_id: requestId,
          p_status: status,
          p_tanggapan: tanggapanKlien ?? null,
          p_sumber_konfirmasi: sumber,
          p_actor_name: actorLabel,
        });
        if (error) throw error;
        if (data && data.ok === false) {
          return { success: false, message: data.message || 'Gagal memperbarui status permohonan.' };
        }
        await refreshData();
        return {
          success: true,
          message: isClientActor
            ? 'Tanggapan Anda sebagai Klien berhasil dicatat.'
            : 'Hasil koordinasi dengan Klien berhasil dicatat.',
        };
      } catch (err: any) {
        return { success: false, message: err?.message || 'Gagal memperbarui status permohonan.' };
      }
    },
    [activeRole, dailyProgressReports, user, tenantBranding.clientName]
  );

  const acknowledgeDailyProgressReport = useCallback(
    async (reportId: string): Promise<{ success: boolean; message: string }> => {
      const client = getSupabaseClient();
      if (!client) return { success: false, message: 'Koneksi Supabase belum aktif.' };
      const actorLabel = `${user.name || 'Perwakilan Klien'} (${tenantBranding.clientName || 'Klien'})`;

      try {
        const { data, error } = await client.rpc('acknowledge_daily_progress_report', {
          p_report_id: reportId,
          p_actor_name: actorLabel,
        });
        if (error) throw error;
        if (data && data.ok === false) {
          return { success: false, message: data.message || 'Gagal mencatat tanda terima Klien.' };
        }
        await refreshData();
        return { success: true, message: 'Tanda terima laporan (Diketahui Klien) berhasil dicatat.' };
      } catch (err: any) {
        return { success: false, message: err?.message || 'Gagal mencatat tanda terima Klien.' };
      }
    },
    [user, tenantBranding.clientName]
  );

  const submitClientProgressReview = useCallback(
    async (params: {
      reportId: string;
      status: 'SEPAKAT' | 'BEDA_PANDANG';
      note?: string;
      wbsEstimates?: Record<string, { pct: number; note?: string }>;
    }): Promise<{ success: boolean; message: string }> => {
      const client = getSupabaseClient();
      if (!client) return { success: false, message: 'Koneksi Supabase belum aktif.' };
      const actorLabel = `${user.name || 'Perwakilan Klien'} (${tenantBranding.clientName || 'Klien'})`;

      try {
        const { data, error } = await client.rpc('submit_client_progress_review', {
          p_report_id: params.reportId,
          p_status: params.status,
          p_note: params.note ?? null,
          p_wbs_estimates: params.wbsEstimates ?? {},
          p_actor_name: actorLabel,
        });
        if (error) throw error;
        if (data && data.ok === false) {
          return { success: false, message: data.message || 'Gagal menyimpan penilaian Klien.' };
        }
        await refreshData();
        return {
          success: true,
          message:
            params.status === 'SEPAKAT'
              ? 'Laporan telah disepakati bersama sesuai pantauan lapangan.'
              : 'Penilaian versi Klien berhasil dicatat berdampingan secara adil.',
        };
      } catch (err: any) {
        return { success: false, message: err?.message || 'Gagal menyimpan penilaian Klien.' };
      }
    },
    [user, tenantBranding.clientName]
  );

  const createStandaloneClientRequest = useCallback(
    async (
      request: DailyClientRequest,
      targetDate?: string
    ): Promise<{ success: boolean; message: string }> => {
      if (/viewer|pengamat|observer/i.test(activeRole || '')) {
        return { success: false, message: 'Peran Klien tidak mengajukan permohonan dukungan ke diri sendiri.' };
      }
      if (!activeProjectId) {
        return { success: false, message: 'Pilih proyek aktif terlebih dahulu.' };
      }
      const dateIso = (targetDate || getLocalDateIso()).slice(0, 10);
      const existingToday = dailyProgressReports.find(
        (r) => !r.is_batal && (r.report_date || '').slice(0, 10) === dateIso
      );

      if (existingToday) {
        const client = getSupabaseClient();
        if (!client) {
          return { success: false, message: 'Koneksi Supabase belum aktif.' };
        }
        try {
          const { data, error } = await client.rpc('append_daily_client_request', {
            p_report_id: existingToday.id,
            p_request: request,
          });
          if (error) throw error;
          if (data && data.ok === false) {
            return {
              success: false,
              message: data.message || 'Gagal menambahkan permohonan dukungan.',
            };
          }
          await refreshData();
          return {
            success: true,
            message: `Permohonan dukungan ke ${tenantBranding.clientName || 'Klien'} berhasil dikirim dan terhubung ke laporan ${existingToday.report_no}.`,
          };
        } catch (err: any) {
          return {
            success: false,
            message: err?.message || 'Gagal menambahkan permohonan dukungan.',
          };
        }
      }

      const auto = buildAutoDailyReportFromSchedule({
        schedule: projectSchedule,
        boqItems: items,
        stockMutations,
        reportDate: dateIso,
        mode: 'HYBRID_GUDANG_DAN_PLAN',
      });
      const reportNo = generateDailyReportNo(dailyProgressReports, dateIso, tenantBranding.projectCode);
      const saveRes = await saveDailyProgressReport({
        report_date: dateIso,
        report_no: reportNo,
        day_number: suggestNextDayNumber(dailyProgressReports, dateIso, projectSchedule?.start_date),
        location: tenantBranding.projectName || 'Area Proyek',
        overall_status: 'LANCAR',
        executive_summary:
          auto.summaryText ||
          `Pengajuan permohonan dukungan kepada ${tenantBranding.clientName || 'Klien'} pada ${dateIso}.`,
        work_items: auto.workItems,
        manpower_logs: [],
        equipment_logs: [],
        issues_logs: [],
        hse_data: createDefaultHseChecklist(),
        weather_logs: [],
        next_day_plan: [],
        photo_attachments: [],
        client_requests: [request],
        planned_cum_pct: auto.plannedCumPct,
        actual_cum_pct: auto.suggestedActualCumPct,
        wbs_progress: auto.updatedScheduleItems.map((it) => ({
          wbs_code: it.wbs_code,
          ...(it.boq_ref ? { boq_ref: it.boq_ref } : {}),
          name: it.name,
          weight_pct: Number(it.weight_pct || 0),
          actual_pct: Number(it.actual_pct || 0),
          weighted_pct: Math.round((Number(it.actual_pct || 0) / 100) * Number(it.weight_pct || 0) * 100) / 100,
        })),
        status_dokumen: 'DITERBITKAN',
      });
      if (saveRes.success && projectSchedule && auto.updatedScheduleItems.length > 0) {
        const client = getSupabaseClient();
        if (client) {
          const actorRank = getRoleHierarchyRank(activeRole);
          const prevById = new Map(projectSchedule.items.map((it) => [it.id, it]));
          const safeItems = auto.updatedScheduleItems.map((it) => {
            const prev = prevById.get(it.id);
            if (prev && Number(prev.locked_by_rank || 0) > actorRank) return prev;
            return {
              ...prev,
              ...it,
              actual_pct: Math.max(Number(prev?.actual_pct || 0), Number(it.actual_pct || 0)),
            };
          });
          await client
            .from('project_schedules')
            .update({ items: safeItems, updated_at: new Date().toISOString() })
            .eq('id', projectSchedule.id);
          await refreshData();
        }
      }
      return saveRes;
    },
    [
      activeRole,
      activeProjectId,
      dailyProgressReports,
      saveDailyProgressReport,
      projectSchedule,
      items,
      stockMutations,
      tenantBranding.projectCode,
      tenantBranding.projectName,
      tenantBranding.clientName,
    ]
  );

  const batalDailyProgressReport = useCallback(
    async (reportId: string, reason: string): Promise<{ success: boolean; message: string }> => {
      if (/viewer|pengamat|observer/i.test(activeRole || '')) {
        return { success: false, message: 'Peran Viewer/Pengamat tidak dapat membatalkan laporan.' };
      }
      const target = dailyProgressReports.find((r) => r.id === reportId);
      if (!target) return { success: false, message: 'Laporan tidak ditemukan.' };
      if (target.is_batal) {
        return {
          success: false,
          message: 'Laporan sudah dibatalkan.',
        };
      }
      const voidAccess = evaluateReportCorrectionAccess(activeRole, target);
      if (!voidAccess.canEdit) {
        return {
          success: false,
          message: voidAccess.lockedReason || 'Tidak dapat membatalkan laporan yang sudah dikunci jabatan lebih tinggi.',
        };
      }
      const cleanReason = reason.trim();
      if (!cleanReason) return { success: false, message: 'Alasan pembatalan wajib diisi.' };
      const client = getSupabaseClient();
      if (!client) return { success: false, message: 'Koneksi Supabase belum aktif.' };

      const nowIso = new Date().toISOString();
      const updates = {
        is_batal: true,
        status_dokumen: 'BATAL' as StatusDokumenWorkflow,
        alasan_batal: cleanReason,
        updated_at: nowIso,
      };

      try {
        const { error } = await client
          .from('daily_progress_reports')
          .update(updates)
          .eq('id', reportId);
        if (error) throw error;

        // Efek domino: lepaskan tautan media Reel/Feed agar tidak menggantung ke laporan yang dibatalkan
        if (activeProjectId) {
          await client
            .from('project_media_assets')
            .update({ daily_report_id: null, updated_at: nowIso })
            .eq('project_id', activeProjectId)
            .eq('daily_report_id', reportId);
        }

        await refreshData();
        return { success: true, message: 'Laporan berhasil dibatalkan (arsip audit tetap terjaga).' };
      } catch (err: any) {
        return { success: false, message: err?.message || 'Gagal membatalkan laporan.' };
      }
    },
    [activeRole, activeProjectId, dailyProgressReports]
  );

  const startRainWeatherLog = useCallback(
    async (params?: {
      kondisi?: DailyWeatherCondition;
      dampak?: DailyWeatherImpact;
      catatan?: string;
    }): Promise<{ success: boolean; message: string }> => {
      if (/viewer|pengamat|observer/i.test(activeRole || '')) {
        return { success: false, message: 'Peran Viewer/Pengamat hanya dapat melihat catatan cuaca.' };
      }
      if (!activeProjectId) return { success: false, message: 'Pilih proyek aktif terlebih dahulu.' };
      if (projectWeatherLogs.some((w) => !w.ended_at)) {
        return { success: false, message: 'Stopwatch hujan sudah berjalan. Klik "Hujan Reda" terlebih dahulu.' };
      }
      const client = getSupabaseClient();
      if (!client) return { success: false, message: 'Koneksi Supabase belum aktif.' };

      const now = new Date();
      const logDate = getLocalDateIso(now);
      try {
        const { error } = await client.from('project_weather_logs').insert({
          workspace_id: activeWorkspaceId || null,
          project_id: activeProjectId,
          log_date: logDate,
          started_at: now.toISOString(),
          ended_at: null,
          kondisi: params?.kondisi || 'HUJAN_DERAS',
          dampak: params?.dampak || 'HENTI_KERJA',
          durasi_henti_menit: 0,
          catatan: params?.catatan?.trim() || null,
          created_by: user.id || null,
          created_by_name: user.name || activeRole || 'Pelaksana',
        });
        if (error) throw error;
        await refreshData();
        return { success: true, message: 'Catatan hujan mulai direkam. Klik "Hujan Reda" saat selesai.' };
      } catch (err: any) {
        return { success: false, message: err?.message || 'Gagal mencatat hujan.' };
      }
    },
    [activeRole, activeProjectId, activeWorkspaceId, user, projectWeatherLogs]
  );

  const stopRainWeatherLog = useCallback(
    async (logId: string, catatan?: string): Promise<{ success: boolean; message: string }> => {
      if (/viewer|pengamat|observer/i.test(activeRole || '')) {
        return { success: false, message: 'Peran Viewer/Pengamat tidak dapat mengubah catatan cuaca.' };
      }
      const target = projectWeatherLogs.find((w) => w.id === logId);
      if (!target) return { success: false, message: 'Catatan hujan tidak ditemukan.' };
      const client = getSupabaseClient();
      if (!client) return { success: false, message: 'Koneksi Supabase belum aktif.' };

      const now = new Date();
      const minutes = Math.max(
        1,
        Math.round((now.getTime() - new Date(target.started_at).getTime()) / 60000)
      );
      try {
        const { error } = await client
          .from('project_weather_logs')
          .update({
            ended_at: now.toISOString(),
            durasi_henti_menit: minutes,
            catatan: catatan?.trim() ? catatan.trim() : target.catatan || null,
            updated_at: now.toISOString(),
          })
          .eq('id', logId);
        if (error) throw error;
        await refreshData();
        return { success: true, message: `Hujan reda dicatat (durasi ${minutes} menit) & siap ditarik ke laporan.` };
      } catch (err: any) {
        return { success: false, message: err?.message || 'Gagal menghentikan catatan hujan.' };
      }
    },
    [activeRole, projectWeatherLogs]
  );

  const addManualWeatherLog = useCallback(
    async (params: {
      log_date: string;
      start_time: string;
      end_time: string;
      kondisi: DailyWeatherCondition;
      dampak: DailyWeatherImpact;
      catatan?: string;
    }): Promise<{ success: boolean; message: string }> => {
      if (/viewer|pengamat|observer/i.test(activeRole || '')) {
        return { success: false, message: 'Peran Viewer/Pengamat tidak dapat menambah catatan cuaca.' };
      }
      if (!activeProjectId) return { success: false, message: 'Pilih proyek aktif terlebih dahulu.' };
      const client = getSupabaseClient();
      if (!client) return { success: false, message: 'Koneksi Supabase belum aktif.' };

      const startDateObj = new Date(`${params.log_date}T${params.start_time || '08:00'}:00`);
      const endDateObj = new Date(`${params.log_date}T${params.end_time || '09:00'}:00`);
      if (
        Number.isNaN(startDateObj.getTime()) ||
        Number.isNaN(endDateObj.getTime()) ||
        endDateObj.getTime() <= startDateObj.getTime()
      ) {
        return { success: false, message: 'Jam selesai hujan harus lebih besar dari jam mulai.' };
      }
      const startIso = startDateObj.toISOString();
      const endIso = endDateObj.toISOString();
      const durasi = Math.max(1, Math.round((endDateObj.getTime() - startDateObj.getTime()) / 60000));

      try {
        const { error } = await client.from('project_weather_logs').insert({
          workspace_id: activeWorkspaceId || null,
          project_id: activeProjectId,
          log_date: params.log_date,
          started_at: startIso,
          ended_at: endIso,
          kondisi: params.kondisi,
          dampak: params.dampak,
          durasi_henti_menit: durasi,
          catatan: params.catatan?.trim() || null,
          created_by: user.id || null,
          created_by_name: user.name || activeRole || 'Pelaksana',
        });
        if (error) throw error;
        await refreshData();
        return { success: true, message: 'Catatan hujan tersimpan & otomatis masuk ke laporan tanggal terkait.' };
      } catch (err: any) {
        return { success: false, message: err?.message || 'Gagal menyimpan catatan hujan.' };
      }
    },
    [activeRole, activeProjectId, activeWorkspaceId, user]
  );

  const deleteWeatherLog = useCallback(
    async (logId: string): Promise<{ success: boolean; message: string }> => {
      if (/viewer|pengamat|observer/i.test(activeRole || '')) {
        return { success: false, message: 'Peran Viewer/Pengamat tidak dapat menghapus catatan cuaca.' };
      }
      const client = getSupabaseClient();
      if (!client) return { success: false, message: 'Koneksi Supabase belum aktif.' };
      try {
        const { error } = await client.from('project_weather_logs').delete().eq('id', logId);
        if (error) throw error;
        await refreshData();
        return { success: true, message: 'Catatan hujan dihapus.' };
      } catch (err: any) {
        return { success: false, message: err?.message || 'Gagal menghapus catatan hujan.' };
      }
    },
    [activeRole]
  );

  const saveProjectSchedule = useCallback(
    async (
      draft: Omit<ProjectSchedule, 'id' | 'project_id' | 'workspace_id' | 'created_at' | 'updated_at'>,
      options?: { changeReason?: string; changeSource?: string }
    ): Promise<{ success: boolean; message: string }> => {
      if (/viewer|pengamat|observer/i.test(activeRole || '')) {
        return { success: false, message: 'Peran Klien/Pengamat tidak dapat mengubah jadwal induk proyek.' };
      }
      if (!activeProjectId) {
        return { success: false, message: 'Pilih proyek aktif terlebih dahulu.' };
      }
      const client = getSupabaseClient();
      if (!client) return { success: false, message: 'Koneksi Supabase belum aktif.' };

      try {
        // Arsipkan versi jadwal sebelumnya sebelum menimpa agar riwayat revisi terjaga
        if (projectSchedule) {
          const reason =
            options?.changeReason?.trim() ||
            draft.revision_reason?.trim() ||
            `Pembaruan jadwal ke Rev. ${draft.revision || '01'}`;
          await client.from('project_schedule_revisions').insert({
            project_id: activeProjectId,
            workspace_id: activeWorkspaceId || null,
            schedule_id: projectSchedule.id,
            revision: projectSchedule.revision || '01',
            change_reason: reason,
            change_source: options?.changeSource || 'MANUAL',
            start_date: projectSchedule.start_date,
            total_weeks: projectSchedule.total_weeks,
            total_budget_rp: projectSchedule.total_budget_rp || 0,
            snapshot: {
              title: projectSchedule.title,
              work_name: projectSchedule.work_name,
              location: projectSchedule.location,
              boq_ref: projectSchedule.boq_ref,
              contractor_name: projectSchedule.contractor_name,
              revision: projectSchedule.revision,
              start_date: projectSchedule.start_date,
              total_weeks: projectSchedule.total_weeks,
              retention_days: projectSchedule.retention_days,
              retention_date: projectSchedule.retention_date,
              total_budget_rp: projectSchedule.total_budget_rp,
              week_dates: projectSchedule.week_dates,
              weekly_actual_series: projectSchedule.weekly_actual_series || [],
              items: projectSchedule.items,
            },
            created_by: user.id || null,
            created_by_name: `${user.name || activeRole || 'Pelaksana'} (${activeRole})`,
          });
        }

        const { error } = await client
          .from('project_schedules')
          .upsert(
            {
              workspace_id: activeWorkspaceId || null,
              project_id: activeProjectId,
              title: draft.title || 'Time Schedule & Kurva S',
              work_name: draft.work_name || null,
              location: draft.location || null,
              boq_ref: draft.boq_ref || null,
              contractor_name: draft.contractor_name || null,
              revision: draft.revision || '01',
              revision_reason: options?.changeReason?.trim() || draft.revision_reason || null,
              start_date: draft.start_date,
              total_weeks: draft.total_weeks,
              retention_days: draft.retention_days ?? 30,
              retention_date: draft.retention_date || null,
              total_budget_rp: draft.total_budget_rp || 0,
              week_dates: draft.week_dates || [],
              weekly_actual_series: draft.weekly_actual_series || projectSchedule?.weekly_actual_series || [],
              items: draft.items || [],
              created_by: user.id || null,
              created_by_name: user.name || activeRole || 'Pelaksana',
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'project_id' }
          );
        if (error) throw error;
        await refreshData();
        return { success: true, message: 'Jadwal Induk & Kurva "S" berhasil disimpan (versi lama diarsipkan).' };
      } catch (err: any) {
        return { success: false, message: err?.message || 'Gagal menyimpan jadwal proyek.' };
      }
    },
    [activeRole, activeProjectId, activeWorkspaceId, projectSchedule, user]
  );

  const updateScheduleWbsProgress = useCallback(
    async (
      updatedItems: ProjectScheduleItem[],
      correctionNote?: string,
      options?: { unlockIds?: string[]; updatedWeeklySeries?: ScheduleWeeklyActualPoint[] }
    ): Promise<{ success: boolean; message: string }> => {
      if (/viewer|pengamat|observer/i.test(activeRole || '')) {
        return { success: false, message: 'Peran Klien/Pengamat menggunakan fitur Estimasi Versi Klien.' };
      }
      if (!projectSchedule) {
        return { success: false, message: 'Jadwal induk belum tersedia untuk proyek ini.' };
      }
      const client = getSupabaseClient();
      if (!client) return { success: false, message: 'Koneksi Supabase belum aktif.' };

      const nowIso = new Date().toISOString();
      const actorName = user.name || activeRole || 'Pengawas';
      const actorRank = getRoleHierarchyRank(activeRole);
      const prevById = new Map(projectSchedule.items.map((it) => [it.id, it]));
      const unlockSet = new Set(options?.unlockIds || []);

      const stamped = updatedItems.map((it) => {
        const prev = prevById.get(it.id);
        const prevLockRank = Number(prev?.locked_by_rank || 0);
        // Lindungi item yang sudah dikunci oleh jabatan lebih tinggi dari perubahan oleh level di bawahnya
        if (prev && prevLockRank > 0 && actorRank < prevLockRank) {
          return prev;
        }
        const shouldUnlock = unlockSet.has(it.id) && actorRank >= prevLockRank;
        const nextPct = Math.max(0, Math.min(100, Number(it.actual_pct || 0)));
        const statusChanged = prev?.daily_status !== it.daily_status;
        const changed = !prev || Math.abs(nextPct - Number(prev.actual_pct || 0)) > 0.01 || statusChanged;
        return {
          ...it,
          actual_pct: nextPct,
          daily_status:
            it.daily_status ||
            (nextPct >= 99.9 ? 'SELESAI' : nextPct > 0 ? 'BERJALAN' : 'BELUM_MULAI'),
          actual_updated_at: changed || shouldUnlock ? nowIso : prev?.actual_updated_at || nowIso,
          actual_updated_by:
            changed || shouldUnlock ? `${actorName} (${activeRole})` : prev?.actual_updated_by || actorName,
          locked_by_role: shouldUnlock
            ? undefined
            : changed && actorRank > 1
            ? activeRole
            : prev?.locked_by_role,
          locked_by_rank: shouldUnlock
            ? undefined
            : changed && actorRank > 1
            ? Math.max(actorRank, prevLockRank)
            : prev?.locked_by_rank,
          correction_note:
            changed && correctionNote
              ? correctionNote
              : it.correction_note ?? prev?.correction_note,
          client_estimate_pct: it.client_estimate_pct ?? prev?.client_estimate_pct ?? null,
          client_reviewed_actual_pct:
            it.client_reviewed_actual_pct ?? prev?.client_reviewed_actual_pct ?? null,
          client_review_status: it.client_review_status ?? prev?.client_review_status ?? null,
          client_estimate_note: it.client_estimate_note ?? prev?.client_estimate_note ?? null,
          client_estimated_by: it.client_estimated_by ?? prev?.client_estimated_by ?? null,
          client_estimated_at: it.client_estimated_at ?? prev?.client_estimated_at ?? null,
        };
      });

      const nextCumActual = stamped.reduce(
        (s, it) => s + (Math.max(0, Math.min(100, Number(it.actual_pct || 0))) / 100) * Number(it.weight_pct || 0),
        0
      );
      const nextWeeklySeries =
        options?.updatedWeeklySeries ||
        upsertWeeklyActualSeries(projectSchedule, getLocalDateIso(), nextCumActual);

      try {
        const { error } = await client
          .from('project_schedules')
          .update({
            items: stamped,
            weekly_actual_series: nextWeeklySeries,
            updated_at: nowIso,
          })
          .eq('id', projectSchedule.id);
        if (error) throw error;
        await refreshData();
        return { success: true, message: 'Realisasi progres Kurva "S" berhasil diperbarui.' };
      } catch (err: any) {
        return { success: false, message: err?.message || 'Gagal memperbarui progres Kurva "S".' };
      }
    },
    [activeRole, projectSchedule, user]
  );

  const promoteNonBoqToAddendum = useCallback(
    async (payload: {
      txId: string;
      targetWbsCode?: string;
      namaBarang: string;
      satuan: string;
      qtyBoq: number;
      hargaSatuan: number;
      kategori?: string;
      catatanAddendum?: string;
      autoSyncSchedule?: boolean;
    }): Promise<{ success: boolean; message: string; boqCode?: string }> => {
      if (/viewer|pengamat|observer/i.test(activeRole || '') || !canViewFinancials) {
        return {
          success: false,
          message: 'Hanya peran Kontraktor berakses finansial yang dapat meresmikan Addendum BOQ.',
        };
      }
      if (!activeProjectId) {
        return { success: false, message: 'Pilih proyek aktif terlebih dahulu.' };
      }
      const nama = (payload.namaBarang || '').trim();
      const satuan = (payload.satuan || 'Unit').trim();
      const qtyBoq = Number(payload.qtyBoq || 0);
      const hargaSatuan = Math.max(0, Number(payload.hargaSatuan || 0));
      if (!nama || qtyBoq <= 0) {
        return { success: false, message: 'Nama pekerjaan/item dan volume Addendum (> 0) wajib diisi.' };
      }

      const client = getSupabaseClient();
      if (!client) return { success: false, message: 'Koneksi Supabase belum aktif.' };

      try {
        const existingAddendumCount = items.filter((it) =>
          /ADD/i.test(it.kode_boq || '')
        ).length;
        const seq = existingAddendumCount + 1;
        const cleanWbs = (payload.targetWbsCode || '').trim();
        const boqCode = cleanWbs ? `${cleanWbs}/ADD-${seq}` : `ADD/VO/${seq}`;
        const maxSourceRow = items.reduce(
          (mx, it) => Math.max(mx, Number((it as any).source_row || 0)),
          items.length
        );
        const kategori = (
          payload.kategori ||
          (cleanWbs ? `ADDENDUM ${cleanWbs}` : 'ADDENDUM PEKERJAAN TAMBAH (VO)')
        ).trim();
        const remarks = `Addendum Resmi dari VO Non-BOQ${
          payload.catatanAddendum?.trim() ? ` — ${payload.catatanAddendum.trim()}` : ''
        }`;

        const { data: insertedBoq, error: insertErr } = await client
          .from('boq_items')
          .insert({
            workspace_id: activeWorkspaceId || null,
            project_id: activeProjectId,
            boq_code: boqCode,
            description: nama,
            category: kategori,
            quantity: qtyBoq,
            uom: satuan,
            unit_rate: hargaSatuan,
            remarks,
            source_sheet: 'Addendum VO',
            source_row: maxSourceRow + 1,
            is_stock_item: true,
            is_active: true,
          })
          .select('id, boq_code')
          .single();

        if (insertErr || !insertedBoq) throw insertErr || new Error('Gagal membuat baris Addendum BOQ.');

        const origTx = stockMutations.find((t) => t.id === payload.txId);
        const nextNotes = [origTx?.catatan || '', `[Addendum BOQ: ${boqCode}]`]
          .filter(Boolean)
          .join(' · ');

        const { error: txErr } = await client
          .from('inventory_transactions')
          .update({
            item_id: insertedBoq.id,
            is_non_boq: false,
            non_boq_billing_type: null,
            notes: nextNotes,
          })
          .eq('id', payload.txId)
          .eq('project_id', activeProjectId);

        if (txErr) {
          // Rollback bersih baris Addendum BOQ yang baru dibuat agar tidak meninggalkan baris yatim
          await client.from('boq_items').delete().eq('id', insertedBoq.id).eq('project_id', activeProjectId);
          throw txErr;
        }

        let scheduleSyncedMsg = '';
        if (payload.autoSyncSchedule !== false && projectSchedule) {
          const newMappedItem: ItemBarang = {
            id: insertedBoq.id,
            kode_boq: boqCode,
            nama_barang: nama,
            kategori,
            satuan,
            qty_boq: qtyBoq,
            is_stock_item: true,
            has_stock_history: true,
            qty_tambahan_disetujui: 0,
            target_kebutuhan_total: qtyBoq,
            qty_masuk_total: 0,
            qty_keluar_total: 0,
            qty_pemenuhan_sisa: qtyBoq,
            progress_pemenuhan: 0,
            status_pemenuhan: 'Belum dipenuhi',
            harga_satuan: hargaSatuan,
            stok_saat_ini: 0,
            stok_minimum: 0,
            status: 'Tidak Tersedia',
            keterangan: remarks,
          };
          const syncedDraft = recalculateScheduleWeightsFromBoq(projectSchedule, [
            ...items,
            newMappedItem,
          ]);
          const { error: schedErr } = await client
            .from('project_schedules')
            .update({
              revision: syncedDraft.revision,
              total_budget_rp: syncedDraft.total_budget_rp,
              items: syncedDraft.items,
              updated_at: new Date().toISOString(),
            })
            .eq('id', projectSchedule.id);
          if (!schedErr) {
            scheduleSyncedMsg = ` & bobot Kurva "S" otomatis diselaraskan 100% (Rev. ${syncedDraft.revision})`;
          }
        }

        await refreshData();
        return {
          success: true,
          boqCode,
          message: `VO berhasil diresmikan menjadi Addendum BOQ (${boqCode})${scheduleSyncedMsg}.`,
        };
      } catch (err: any) {
        return {
          success: false,
          message: err?.message || 'Gagal meresmikan VO Non-BOQ menjadi Addendum BOQ.',
        };
      }
    },
    [activeRole, canViewFinancials, activeProjectId, activeWorkspaceId, items, stockMutations, projectSchedule]
  );

  const addProjectMediaAsset = useCallback(
    async (params: {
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
      wbs_code?: string;
      daily_report_id?: string | null;
      post_group_id?: string | null;
      feeling_activity?: string | null;
      tagged_people?: string[];
    }): Promise<{ success: boolean; message: string; asset?: ProjectMediaAsset }> => {
      if (/viewer|pengamat|observer/i.test(activeRole || '')) {
        return { success: false, message: 'Peran Klien/Pengamat hanya dapat menonton & memberi tanggapan pada Reel.' };
      }
      if (!activeProjectId) {
        return { success: false, message: 'Pilih proyek aktif terlebih dahulu.' };
      }
      const client = getSupabaseClient();
      if (!client) return { success: false, message: 'Koneksi Supabase belum aktif.' };

      const channel: ProjectReelChannel = params.reel_channel || 'RESMI';
      const shareWithClient =
        typeof params.share_with_client === 'boolean'
          ? params.share_with_client
          : channel === 'RESMI';

      try {
        const { data, error } = await client
          .from('project_media_assets')
          .insert({
            workspace_id: activeWorkspaceId || null,
            project_id: activeProjectId,
            media_date: params.media_date || getLocalDateIso(),
            media_type: params.media_type,
            reel_channel: channel,
            share_with_client: shareWithClient,
            storage_path: params.storage_path || null,
            media_url: params.media_url || '',
            file_name: params.file_name || null,
            mime_type: params.mime_type || null,
            file_size_bytes: Math.max(0, Math.round(params.file_size_bytes || 0)),
            duration_sec: params.duration_sec ?? null,
            caption: params.caption || '',
            area_zona: params.area_zona || null,
            wbs_code: params.wbs_code || null,
            daily_report_id: params.daily_report_id || null,
            post_group_id: params.post_group_id || null,
            feeling_activity: params.feeling_activity || null,
            tagged_people: Array.isArray(params.tagged_people) ? params.tagged_people : [],
            created_by: user.id || null,
            created_by_name: user.name || activeRole || 'Pelaksana',
          })
          .select()
          .single();
        if (error) throw error;
        await refreshData();
        return {
          success: true,
          message:
            channel === 'RESMI'
              ? 'Media berhasil disimpan ke Reel Progres Resmi.'
              : 'Media berhasil disimpan ke Reel Koordinasi Harian.',
          asset: data as ProjectMediaAsset,
        };
      } catch (err: any) {
        return { success: false, message: err?.message || 'Gagal menyimpan media proyek.' };
      }
    },
    [activeRole, activeProjectId, activeWorkspaceId, user]
  );

  const promoteMediaToOfficial = useCallback(
    async (assetId: string): Promise<{ success: boolean; message: string }> => {
      if (/viewer|pengamat|observer/i.test(activeRole || '')) {
        return { success: false, message: 'Peran Klien/Pengamat tidak dapat mempromosikan media.' };
      }
      const client = getSupabaseClient();
      if (!client) return { success: false, message: 'Koneksi Supabase belum aktif.' };
      try {
        const target = projectMediaAssets.find((m) => m.id === assetId);
        const query = client
          .from('project_media_assets')
          .update({
            reel_channel: 'RESMI',
            share_with_client: true,
            updated_at: new Date().toISOString(),
          });
        const { error } = target?.post_group_id
          ? await query.eq('post_group_id', target.post_group_id)
          : await query.eq('id', assetId);
        if (error) throw error;
        await refreshData();
        return { success: true, message: 'Postingan berhasil dipromosikan ke Reel Progres Resmi.' };
      } catch (err: any) {
        return { success: false, message: err?.message || 'Gagal mempromosikan media.' };
      }
    },
    [activeRole, projectMediaAssets]
  );

  const linkMediaToDailyReport = useCallback(
    async (
      mediaIds: string[],
      dailyReportId: string | null
    ): Promise<{ success: boolean; message: string }> => {
      if (/viewer|pengamat|observer/i.test(activeRole || '')) {
        return { success: false, message: 'Peran Klien/Pengamat tidak dapat menautkan media ke laporan harian.' };
      }
      if (!activeProjectId || !mediaIds || mediaIds.length === 0) {
        return { success: false, message: 'Tidak ada media yang dipilih untuk ditautkan.' };
      }
      const client = getSupabaseClient();
      if (!client) return { success: false, message: 'Koneksi Supabase belum aktif.' };

      try {
        const { error } = await client
          .from('project_media_assets')
          .update({
            daily_report_id: dailyReportId,
            updated_at: new Date().toISOString(),
          })
          .eq('project_id', activeProjectId)
          .in('id', mediaIds);
        if (error) throw error;
        await refreshData();
        return {
          success: true,
          message: dailyReportId
            ? `${mediaIds.length} media berhasil ditautkan ke Laporan Harian.`
            : `Tautan Laporan Harian pada ${mediaIds.length} media berhasil dilepas.`,
        };
      } catch (err: any) {
        return {
          success: false,
          message: err?.message || 'Gagal memperbarui tautan media ke Laporan Harian.',
        };
      }
    },
    [activeRole, activeProjectId]
  );

  const deleteProjectMediaAsset = useCallback(
    async (assetId: string): Promise<{ success: boolean; message: string }> => {
      if (/viewer|pengamat|observer/i.test(activeRole || '')) {
        return { success: false, message: 'Peran Klien/Pengamat tidak dapat menghapus media proyek.' };
      }
      const client = getSupabaseClient();
      if (!client) return { success: false, message: 'Koneksi Supabase belum aktif.' };

      try {
        const target = projectMediaAssets.find((m) => m.id === assetId);
        if (target?.storage_path) {
          await client.storage.from('receipts').remove([target.storage_path]);
        }
        const { error } = await client.from('project_media_assets').delete().eq('id', assetId);
        if (error) throw error;
        await refreshData();
        return { success: true, message: 'Media dihapus dari Album Proyek.' };
      } catch (err: any) {
        return { success: false, message: err?.message || 'Gagal menghapus media.' };
      }
    },
    [activeRole, projectMediaAssets]
  );

  const reactProjectMedia = useCallback(
    async (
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
    ): Promise<{ success: boolean; message: string }> => {
      const client = getSupabaseClient();
      if (!client) return { success: false, message: 'Koneksi Supabase belum aktif.' };
      const isClientSpecial = /viewer|pengamat|observer/i.test(activeRole || '');
      try {
        const { data, error } = await client.rpc('react_project_media', {
          p_media_id: mediaId,
          p_add_like: Boolean(params.addLike),
          p_comment: params.comment || null,
          p_author_name: user.name || activeRole || 'Anggota Proyek',
          p_role: activeRole || 'Anggota',
          p_reaction_key: params.reactionKey || null,
          p_feedback_tag: params.feedbackTag || null,
          p_is_client_special: isClientSpecial,
          p_reply_to_id: params.replyToId || null,
          p_reply_to_author: params.replyToAuthor || null,
          p_delete_comment_id: params.deleteCommentId || null,
        });
        if (error) throw error;
        if (data && data.success === false) {
          return { success: false, message: data.message || 'Gagal menyimpan tanggapan.' };
        }
        await refreshData();
        return {
          success: true,
          message: params.deleteCommentId
            ? 'Komentar berhasil dihapus.'
            : params.comment
            ? isClientSpecial
              ? 'Tanggapan resmi Klien tersimpan & dipin.'
              : params.replyToAuthor
              ? `Balasan untuk ${params.replyToAuthor} terkirim.`
              : 'Komentar berhasil dikirim.'
            : 'Reaksi diperbarui!',
        };
      } catch (err: any) {
        return { success: false, message: err?.message || 'Gagal mengirim tanggapan.' };
      }
    },
    [activeRole, user]
  );

  const markMediaViewedByClient = useCallback(
    async (mediaIds: string[]): Promise<void> => {
      if (!/viewer|pengamat|observer/i.test(activeRole || '')) return;
      if (!mediaIds.length) return;
      const client = getSupabaseClient();
      if (!client) return;
      try {
        await client.rpc('mark_project_media_viewed', {
          p_media_ids: mediaIds,
          p_viewer_name: user.name || 'Klien',
        });
      } catch {
        // Non-blocking read receipt
      }
    },
    [activeRole, user]
  );

  const pendingApprovalCount =
    pendingStockApprovalCount +
    pendingCashApprovalCount +
    pendingPoApprovalCount +
    pendingDocumentApprovalCount;

  const cashActionBadgeCount = useMemo(() => {
    if (activeRole === 'Viewer/Pengamat' || activeRole === 'Pengamat Kontraktor') return 0;
    if (cashCriticalAlertCount > 0) return cashCriticalAlertCount;
    if (pendingCashApprovalCount > 0) return pendingCashApprovalCount;
    return (
      cashSummaryMetrics.unreconciledStockReceiptsCount +
      cashSummaryMetrics.openKasbonCount +
      cashSummaryMetrics.pendingReceiptCount
    );
  }, [activeRole, cashCriticalAlertCount, pendingCashApprovalCount, cashSummaryMetrics]);

  return (
    <AppContext.Provider
      value={{
        activeContext,
        activeWorkspaceId,
        activeProjectId,
        activeProject,
        hasActiveProjectScope,
        setActiveProjectId,
        refreshActiveContext,
        refreshData,
        setActiveWorkspaceId,
        items,
        physicalMaterials,
        boqSections,
        stockMutations,
        cashMutations,
        purchaseOrders,
        supplierStores,
        documents,
        projectReceipts,
        dailyProgressReports,
        projectWeatherLogs,
        projectSchedule,
        scheduleRevisions,
        projectMediaAssets,
        addProjectMediaAsset,
        promoteMediaToOfficial,
        deleteProjectMediaAsset,
        linkMediaToDailyReport,
        reactProjectMedia,
        markMediaViewedByClient,
        saveProjectSchedule,
        updateScheduleWbsProgress,
        promoteNonBoqToAddendum,
        dailyProgressKpi,
        pendingDailyProgressApprovalCount,
        saveDailyProgressReport,
        advanceDailyProgressWorkflow,
        updateDailyClientRequestStatus,
        acknowledgeDailyProgressReport,
        submitClientProgressReview,
        createStandaloneClientRequest,
        batalDailyProgressReport,
        startRainWeatherLog,
        stopRainWeatherLog,
        addManualWeatherLog,
        deleteWeatherLog,
        refreshProjectReceipts,
        saveProjectStore,
        createPurchaseOrder,
        advancePurchaseOrderWorkflow,
        markPurchaseOrderSent,
        receivePurchaseOrderItems,
        payPurchaseOrder,
        batalPurchaseOrder,
        gantiPurchaseOrder,
        user,
        supabaseConfig,
        currentView,
        setCurrentView,
        goBack,
        previousView,
        verifyingDocId,
        setVerifyingDocId,
        addStockMutation,
        reverseStockMutation,
        batalStockMutation,
        gantiStockMutation,
        advanceStockWorkflow,
        addCashMutation,
        reverseCashMutation,
        batalCashMutation,
        gantiCashMutation,
        advanceCashWorkflow,
        lengkapiBuktiCashMutation,
        selesaikanKasbonMutation,
        issueOfficialDocument,
        advanceDocumentWorkflow,
        batalOfficialDocument,
        gantiOfficialDocument,
        logout,
        updateUserProfile,
        totalStockAssetValue,
        currentCashBalance,
        outOfStockCount,
        lowStockCount,
        availableStockCount,
        cashSummaryMetrics,
        procurementSummary,
        cashCriticalAlertCount,
        cashActionBadgeCount,
        pendingStockApprovalCount,
        pendingCashApprovalCount,
        pendingPoApprovalCount,
        pendingDocumentApprovalCount,
        pendingApprovalCount,
        cashTargetTab,
        setCashTargetTab,
        stockTargetTab,
        setStockTargetTab,
        stockFocusContext,
        setStockFocusContext,
        procurementTargetTab,
        setProcurementTargetTab,
        dailyProgressTargetTab,
        setDailyProgressTargetTab,
        theme,
        toggleTheme,
        dataReady,
        dataError,
        cashAccess,
        cashWriteAccess,
        stockWriteAccess,
        cashHasEntries,
        recordedStockCount,
        unrecordedStockCount,
        appMode,
        setAppMode,
        activeRole,
        setActiveRole,
        activeCompany,
        setActiveCompany,
        updateCompanyLogo,
        tenantBranding,
        rolePermissions,
        canViewFinancials
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const c = useContext(AppContext);
  if (!c) throw new Error('useApp must be used within AppProvider');
  return c;
};
