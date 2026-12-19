export type AvailabilityStatus = 'Belum Dicatat' | 'Tersedia' | 'Stok Menipis' | 'Tidak Tersedia';

export type AppMode = 'PERSONAL' | 'IMPERSONATE' | 'CSA' | 'PSA';
export type ImpersonateRole =
  | 'Clerk'
  | 'Foreman'
  | 'Spv.'
  | 'Dept. Manager'
  | 'KTT/Proj. Manager'
  | 'CEO/Direktur'
  | 'Viewer/Pengamat'
  | 'Pengamat Kontraktor';
export type StatusDokumenWorkflow = 'DRAFT' | 'DITERBITKAN' | 'DIPERIKSA' | 'DISETUJUI' | 'MENGETAHUI' | 'BATAL' | 'DIGANTI';

export interface CustomRolePermissions {
  canIssue?: boolean;
  canCheck?: boolean;
  canApprove?: boolean;
  canAcknowledge?: boolean;
  canInitiateBatalGanti?: boolean;
  canInstructBatalGanti?: boolean;
  canViewFinancials?: boolean;
  canManageCash?: boolean;
  canManageInventory?: boolean;
}

export interface ItemBarang {
  parent_section_id?: string | null;
  source_excel_row?: number | null;
  source_qty?: number | null;
  source_uom?: string | null;
  id: string;
  kode_boq: string;
  source_sheet?: string;
  source_row?: number;
  nama_barang: string;
  kategori: string;
  satuan: string;
  qty_boq: number;
  is_stock_item: boolean;
  has_stock_history: boolean;
  qty_tambahan_disetujui: number;
  target_kebutuhan_total: number;
  qty_masuk_total: number;
  qty_keluar_total: number;
  qty_pemenuhan_sisa: number;
  total_boq_material_gabungan?: number;
  jumlah_pos_material_gabungan?: number;
  sisa_belum_tiba_gudang?: number;
  progress_pemenuhan: number;
  status_pemenuhan: 'Belum dipenuhi' | 'Dalam pemenuhan' | 'Terpenuhi' | 'Melebihi BOQ';
  harga_satuan: number;
  stok_saat_ini: number;
  stok_minimum: number;
  status: AvailabilityStatus;
  terakhir_mutasi?: string;
  keterangan?: string;
}

export interface PhysicalBudgetLine {
  id: string;
  kode_boq: string;
  kategori: string;
  qty_boq: number;
  qty_keluar_total: number;
  sisa_anggaran: number;
  keterangan?: string;
}

export interface PhysicalMaterialItem {
  id: string; // ID item primer (untuk referensi transaksi masuk)
  nama_barang: string;
  satuan: string;
  stok_fisik: number;
  total_qty_boq: number;
  total_qty_masuk: number;
  total_qty_keluar: number;
  is_stock_item: boolean;
  budget_lines: PhysicalBudgetLine[];
  // Finansial & Kalkulasi Rata-rata Tertimbang (Moving Weighted Average)
  total_nilai_belanja_riil?: number;
  harga_beli_rata_rata?: number;
  harga_beli_terakhir?: number;
  tanggal_beli_terakhir?: string;
  count_nota_menyusul?: number;
}

export type JenisMutasiBarang = 'MASUK' | 'KELUAR';
export type BebanBiaya = 'PROYEK_BOQ' | 'OPERASIONAL' | 'KLIEN' | 'BONUS_KLIEN' | 'KONTRAKTOR';
export type AsalBarang = 'KONTRAKTOR' | 'KLIEN' | 'TOKO_BEBAS' | 'BELUM_DIPASTIKAN';
export type TujuanPengeluaran = 'PROYEK_BOQ' | 'OPERASIONAL' | 'PERMINTAAN_KLIEN' | 'BONUS_KLIEN';

export type NonBoqBillingType = 'TAGIH_KLIEN' | 'BEBAN_KONTRAKTOR';

export interface MutasiBarang {
  id: string;
  barang_id: string;
  nama_barang: string;
  jenis: JenisMutasiBarang;
  jumlah: number;
  satuan: string;
  tujuan_keperluan: string; // misal: "Pengecoran sloof 6x8", "Pemasangan kabel ruang rapat"
  pic_penerima_penyerah: string;
  nomor_surat_jalan?: string;
  tanggal: string; // ISO String
  created_at?: string;
  stok_sebelum: number;
  stok_sesudah: number;
  catatan?: string;
  source_name?: string;
  destination_name?: string;
  recipient_name?: string;
  owner_type?: 'KONTRAKTOR'|'IMK'|'KLIEN';
  purpose?: string;
  beban_biaya?: BebanBiaya;
  asal_barang?: AsalBarang;
  is_custom_item?: boolean;
  addition_id?: string;
  created_by_name?: string;
  status_dokumen?: StatusDokumenWorkflow;
  diperiksa_oleh?: string;
  disetujui_oleh?: string;
  mengetahui_oleh?: string;
  tte_qr_code?: string;
  is_batal?: boolean;
  is_ganti?: boolean;
  referensi_ganti_id?: string;
  alasan_batal_ganti?: string;
  harga_satuan_beli?: number;
  status_harga?: 'TERCATAT' | 'BELUM_DIKETAHUI' | 'NOTA_MENYUSUL' | 'JATAH_KLIEN';
  nama_item_aktual?: string;
  nomor_nota?: string;
  tanggal_nota?: string;
  nama_toko?: string;
  toko_kontak?: string;
  total_nota_fisik?: number;
  lampiran_nota_urls?: string[];
  lampiran_file_hashes?: string[];
  receipt_id?: string;
  po_id?: string;
  po_item_id?: string;
  is_non_boq?: boolean;
  non_boq_billing_type?: NonBoqBillingType | null;
  allocation_group_id?: string | null;
}

export type PoPaymentTerms =
  | 'TUNAI_SAAT_TIBA'
  | 'DP_PELUNASAN'
  | 'TEMPO_7'
  | 'TEMPO_14'
  | 'TEMPO_30';

export interface SupplierStore {
  id: string;
  project_id?: string;
  nama_toko: string;
  telepon?: string;
  alamat?: string;
  kategori?: string;
  pic_toko?: string;
  syarat_bayar_default?: PoPaymentTerms;
  catatan?: string;
  is_active?: boolean;
  created_at?: string;
}

export interface PurchaseOrderItem {
  id: string;
  po_id: string;
  project_id?: string;
  boq_item_id?: string | null;
  nama_barang: string;
  satuan: string;
  qty_pesan: number;
  harga_satuan_po: number;
  harga_pagu_boq: number;
  subtotal_rp: number;
  catatan?: string;
  sort_order?: number;
  created_at?: string;
}

export interface PurchaseOrder {
  id: string;
  workspace_id?: string;
  project_id: string;
  po_no: string;
  store_id?: string | null;
  nama_toko: string;
  toko_kontak?: string;
  tanggal_po: string; // ISO string
  estimasi_tiba?: string | null; // YYYY-MM-DD
  payment_terms: PoPaymentTerms;
  jatuh_tempo_bayar?: string | null; // YYYY-MM-DD
  dp_amount_rp: number;
  total_amount_rp: number;
  catatan_toko?: string;
  sent_to_store_at?: string | null;
  created_by?: string;
  created_by_name?: string;
  status_dokumen?: StatusDokumenWorkflow;
  diperiksa_oleh?: string;
  disetujui_oleh?: string;
  mengetahui_oleh?: string;
  tte_qr_code?: string;
  is_batal?: boolean;
  is_ganti?: boolean;
  referensi_ganti_id?: string;
  alasan_batal_ganti?: string;
  created_at?: string;
  updated_at?: string;
  items: PurchaseOrderItem[];
}

export type JenisMutasiKas = 'MASUK' | 'KELUAR';

export type CashInCategory =
  | 'Dana Termin Proyek'
  | 'Modal Kerja Kontraktor'
  | 'Pengembalian Panjar'
  | 'Penggantian Talangan Klien'
  | 'Penerimaan Lainnya';

export type CashOutCategory =
  | 'Material'
  | 'Upah & Konsumsi'
  | 'Sewa Alat & Angkut'
  | 'Operasional'
  | 'Panjar / Kasbon'
  | 'Talangan Klien'
  | 'Bonus Klien'
  | 'Lainnya';

export type KategoriMutasiKas = CashInCategory | CashOutCategory;
export type MetodePembayaran = 'TUNAI' | 'TRANSFER' | 'GIRO_CEK' | 'DOMPET_DIGITAL';
export type StatusBuktiKas = 'TERLAMPIR' | 'BUKTI_MENYUSUL' | 'TANPA_BUKTI' | 'REKONSILIASI_NOTA';
export type StatusKasbon = 'TIDAK_BERLAKU' | 'TERBUKA' | 'SEBAGIAN' | 'LUNAS';
export type ReceiptScope = 'BELANJA_BARANG' | 'KAS_OPERASIONAL' | 'TERPADU';
export type ProjectModuleCode =
  | 'KAS_LANGSUNG'
  | 'MUTASI_BARANG'
  | 'PO_PENGADAAN'
  | 'UPAH_MANDOR'
  | 'TERMIN_BAP'
  | 'SUBKON_ALAT';
export type DocumentAudiencePov = 'KONTRAKTOR' | 'KLIEN' | 'UMUM';

export interface MutasiKas {
  id: string;
  jenis: JenisMutasiKas;
  jumlah_rp: number;
  untuk_apa: string; // Uraian peruntukan / alasan kas
  kategori_keperluan: KategoriMutasiKas;
  pic: string;
  nomor_kuitansi?: string;
  tanggal: string; // ISO String (occurred_at)
  created_at?: string;
  saldo_setelah: number; // Running balance
  catatan?: string;
  created_by_name?: string;
  payment_method?: MetodePembayaran;
  beban_biaya?: BebanBiaya;
  status_bukti?: StatusBuktiKas;
  boq_item_id?: string;
  is_kasbon?: boolean;
  status_kasbon?: StatusKasbon;
  kasbon_induk_id?: string;
  nominal_lpj?: number;
  lpj_kategori_riil?: CashOutCategory | string;
  source_module?: ProjectModuleCode;
  source_entity_id?: string;
  source_entity_no?: string;
  status_dokumen?: StatusDokumenWorkflow;
  diperiksa_oleh?: string;
  disetujui_oleh?: string;
  mengetahui_oleh?: string;
  tte_qr_code?: string;
  is_batal?: boolean;
  is_ganti?: boolean;
  referensi_ganti_id?: string;
  alasan_batal_ganti?: string;
  harga_satuan_beli?: number;
  status_harga?: 'TERCATAT' | 'BELUM_DIKETAHUI' | 'NOTA_MENYUSUL' | 'JATAH_KLIEN';
  nama_item_aktual?: string;
  nomor_nota?: string;
  tanggal_nota?: string;
  nama_toko?: string;
  toko_kontak?: string;
  total_nota_fisik?: number;
  lampiran_nota_urls?: string[];
  lampiran_file_hashes?: string[];
  receipt_id?: string;
}

export interface DokumenLaporan {
  id: string; // document_no legacy key used by the internal checksum route
  judul: string;
  jenis: 'MUTASI_STOK' | 'MUTASI_KAS' | 'PO_PENGADAAN' | 'GABUNGAN_PROYEK';
  status: string;
  periode_awal: string;
  periode_akhir: string;
  dibuat_pada: string;
  penandatangan_nama: string;
  penandatangan_jabatan: string;
  penandatangan_email: string;
  hash_keamanan: string;
  total_transaksi: number;
  ringkasan_nilai_rp: number;
  qr_payload: string;
  verification_token?: string;
  snapshot_json?: string;
  audience_pov?: DocumentAudiencePov;
  // Raw scoped documents fields retained for ReportsView and lifecycle-aware verification.
  document_no?: string;
  title?: string;
  document_type?: string;
  created_at?: string;
  issued_at?: string | null;
  revision_number?: number;
  lifecycle_status?: string;
  revoked_at?: string | null;
  replaces_document_id?: string | null;
  replaced_by_document_id?: string | null;
  content_sha256?: string | null;
  signer_name?: string | null;
  signer_role?: string | null;
  approval_level?: string | null;
  workspace_id?: string;
  project_id?: string;
  db_id?: string;
  status_dokumen?: StatusDokumenWorkflow;
  diperiksa_oleh?: string;
  disetujui_oleh?: string;
  mengetahui_oleh?: string;
  tte_qr_code?: string;
  is_batal?: boolean;
  is_ganti?: boolean;
  referensi_ganti_id?: string;
  alasan_batal_ganti?: string;
  harga_satuan_beli?: number;
  status_harga?: 'TERCATAT' | 'BELUM_DIKETAHUI' | 'NOTA_MENYUSUL' | 'JATAH_KLIEN';
  nama_item_aktual?: string;
  nomor_nota?: string;
  tanggal_nota?: string;
  nama_toko?: string;
  toko_kontak?: string;
  total_nota_fisik?: number;
  lampiran_nota_urls?: string[];
  lampiran_file_hashes?: string[];
  receipt_id?: string;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  avatar_url?: string;
  role: string;
  provider: 'google' | 'email';
  personalWorkspaceId?: string;
  workspaceType?: 'PERSONAL' | 'COMPANY';
}

export interface SupabaseConfig {
  url: string;
  anonKey: string;
  isConnected: boolean;
  lastSynced?: string;
}

export interface BoqSection {
  id:string; source_sheet:string; source_row:number; node_code:string; description:string; level:1|2|3; parent_id:string|null; sort_order:number; source_color:string; source_qty:number|null; source_uom:string|null; source_total_price:number|null; calculated_total_price:number; quantities_by_uom:Record<string,number>; item_count:number; source_total_variance:number; imk_total_price?:number;
}

export interface TenantBranding {
  projectId?: string;
  contractorName: string;
  contractorNpwp: string;
  contractorAddress?: string;
  contractorContact?: string;
  contractorLogoUrl?: string;
  clientName: string;
  clientLogoUrl?: string;
  projectName: string;
  projectCode: string;
  directorName: string;
  directorEmail: string;
}

export interface ProjectReceipt {
  id: string;
  project_id: string;
  reference_no: string;
  nama_toko: string;
  toko_kontak?: string;
  tanggal_nota: string;
  total_nota_fisik?: number;
  lampiran_nota_urls?: string[];
  file_hashes?: string[];
  notes?: string;
  receipt_scope?: ReceiptScope;
  status_verifikasi?: 'TERCATAT' | 'TERVERIFIKASI' | 'BATAL' | 'DIGANTI';
  is_batal?: boolean;
  is_ganti?: boolean;
  referensi_ganti_id?: string;
  alasan_batal_ganti?: string;
  created_by?: string;
  created_by_name?: string;
  created_at?: string;
  updated_at?: string;
}

export interface ProjectReceiptAlbumItem {
  id: string;
  receiptId?: string;
  receiptNo: string;
  storeName: string;
  storeContact?: string;
  receiptDate?: string;
  totalPhysicalAmount: number;
  attachmentUrls: string[];
  fileHashes?: string[];
  linkedMutationsCount: number;
  sampleItemNames: string[];
  rawMutations: MutasiBarang[];
  rawCashMutations?: MutasiKas[];
  archivedMutations?: MutasiBarang[];
  archivedCashMutations?: MutasiKas[];
  receiptScope?: ReceiptScope;
  is_batal?: boolean;
  is_ganti?: boolean;
  referensi_ganti_id?: string;
  alasan_batal_ganti?: string;
  status_verifikasi?: string;
  created_at?: string;
}

// ============================================================================
// MODUL LAPORAN PROGRES HARIAN (13 POIN STANDAR KONSTRUKSI)
// ============================================================================

export type DailyOverallStatus = 'LANCAR' | 'ADA_HAMBATAN' | 'KRITIS';
export type DailyWorkStatus = 'MULAI' | 'SELESAI' | 'BERJALAN' | 'TERTUNDA';
export type DailyEquipmentStatus = 'BEROPERASI' | 'STANDBY' | 'RUSAK';
export type DailyHseStatus = 'NIHIL_KECELAKAAN' | 'NEAR_MISS' | 'INSIDEN';
export type DailyWeatherCondition = 'CERAH' | 'BERAWAN' | 'HUJAN_RINGAN' | 'HUJAN_DERAS' | 'ANGIN_KENCANG';
export type DailyWeatherImpact = 'NORMAL' | 'HENTI_KERJA';
export type DailyClientRequestCategory =
  | 'MATERIAL_JATAH_KLIEN'
  | 'PEMINJAMAN_ALAT'
  | 'IZIN_KERJA_PTW'
  | 'KEPUTUSAN_TEKNIS'
  | 'LAINNYA';
export type DailyClientRequestStatus = 'DIAJUKAN' | 'DIPROSES' | 'DISETUJUI' | 'DITOLAK' | 'DIKEMBALIKAN';

export interface DailyWorkBoqLink {
  boq_item_id: string;
  kode_boq: string;
  nama_barang: string;
}

export interface DailyWorkItem {
  id: string;
  area_zona: string;
  uraian_pekerjaan: string;
  boq_item_id?: string | null;
  kode_boq?: string;
  boq_links?: DailyWorkBoqLink[];
  metode_alat?: string;
  target_rencana?: string;
  realisasi_volume: number;
  satuan: string;
  progress_persen: number;
  status: DailyWorkStatus;
  catatan?: string;
}

export interface DailyManpowerEntry {
  id: string;
  jabatan_keahlian: string;
  jumlah_orang: number;
  jam_normal: number;
  jam_lembur: number;
  keterangan?: string;
}

export interface DailyEquipmentEntry {
  id: string;
  nama_alat: string;
  jumlah_unit: number;
  status: DailyEquipmentStatus;
  jam_operasi: number;
  keterangan?: string;
}

export interface DailyIssueEntry {
  id: string;
  area_pekerjaan: string;
  kendala: string;
  dampak?: string;
  tindakan_korektif: string;
  pic?: string;
  status: 'TERBUKA' | 'SELESAI';
}

export interface DailyHseChecklist {
  status_k3: DailyHseStatus;
  toolbox_meeting_done: boolean;
  apd_wajib_lengkap: boolean;
  izin_kerja_ptw_aktif: boolean;
  housekeeping_baik: boolean;
  standar_k3_proyek?: string;
  catatan_k3_mutu?: string;
}

export interface DailyWeatherEntry {
  id: string;
  rentang_jam: string; // misal: "07:00 - 12:00"
  kondisi: DailyWeatherCondition;
  dampak: DailyWeatherImpact;
  durasi_henti_menit?: number;
  catatan?: string;
}

export interface ProjectWeatherLog {
  id: string;
  workspace_id?: string;
  project_id: string;
  log_date: string; // YYYY-MM-DD
  started_at: string; // ISO string
  ended_at?: string | null; // ISO string (null bila hujan masih berlangsung)
  kondisi: DailyWeatherCondition;
  dampak: DailyWeatherImpact;
  durasi_henti_menit: number;
  catatan?: string;
  created_by?: string;
  created_by_name?: string;
  created_at?: string;
  updated_at?: string;
}

export interface DailyNextPlanItem {
  id: string;
  area_zona: string;
  rencana_pekerjaan: string;
  target_output?: string;
  kebutuhan_sumber_daya?: string;
  dari_carry_over?: boolean;
}

export interface DailyPhotoAttachment {
  id: string;
  url: string;
  caption: string;
  area?: string;
  taken_at?: string;
}

export interface DailyClientRequest {
  id: string;
  kategori: DailyClientRequestCategory;
  boq_item_id?: string | null;
  uraian_permohonan: string;
  spesifikasi_jumlah?: string;
  kebutuhan_tanggal?: string; // YYYY-MM-DD
  tanggal_rencana_kembali?: string; // YYYY-MM-DD (khusus peminjaman alat klien)
  dikembalikan_pada?: string; // ISO string saat alat dikembalikan ke klien
  jenis_izin_ptw?: string; // Khusus IZIN_KERJA_PTW (mis. Bekerja di Ketinggian, Pekerjaan Panas, dll.)
  nomor_ptw?: string; // Nomor izin kerja resmi dari HSE/Klien
  berlaku_sampai?: string; // YYYY-MM-DD masa berlaku izin kerja
  prioritas: 'NORMAL' | 'MENDESAK';
  status: DailyClientRequestStatus;
  tanggapan_klien?: string;
  sumber_konfirmasi?: 'KLIEN_APLIKASI' | 'KOORDINASI_LAPANGAN';
  dikonfirmasi_oleh?: string;
  dikonfirmasi_pada?: string;
  pic_tindak_lanjut?: string;
  dari_carry_over?: boolean;
}

export interface DailyWbsProgressSnapshot {
  wbs_code: string;
  boq_ref?: string;
  name: string;
  weight_pct: number;
  actual_pct: number; // 0..100
  weighted_pct: number; // (actual_pct / 100) * weight_pct
  client_estimate_pct?: number | null;
  client_estimate_note?: string | null;
}

export interface ProjectScheduleWeek {
  week: number; // 1..N
  label: string; // M1..Mn
  date: string; // YYYY-MM-DD (tanggal awal/patokan minggu)
}

export type ScheduleProgressStatus = 'BELUM_MULAI' | 'MULAI' | 'BERJALAN' | 'SELESAI' | 'TERTUNDA';
export type ScheduleProviderTag = 'KONTRAKTOR' | 'KLIEN' | 'CAMPURAN';

export interface ScheduleWeeklyActualPoint {
  week: number;
  label: string;
  plannedCumPct?: number | null;
  actualCumPct: number | null;
}

export interface ProjectScheduleItem {
  id: string;
  wbs_code: string; // Mis. '1.1', '2.3', 'I.A', 'I.C.1', 'I.D.2.2-5'
  boq_ref?: string; // Referensi BOQ komposit, mis. 'I.B + IV.B.1', 'II.C-D + IV.B.2', 'IV.B.4, 9'
  division_code: string; // Mis. 'FASE 1: ...', 'I. SIPIL', 'II. PLUMBING'
  name: string;
  budget_rp: number; // Disembunyikan di UI untuk POV Klien/Viewer
  weight_pct: number; // Bobot (%) terhadap 100%
  weekly_weights: Record<string, number>; // { M1: 0.15, M2: 0.15, ... }
  start_week: number; // 1..N
  end_week: number; // 1..N
  is_time_based?: boolean; // True untuk Manpower / Operasional berbasis hari kalender
  actual_pct: number; // 0..100 progres fisik terkini
  daily_status?: ScheduleProgressStatus;
  actual_start_date?: string | null;
  actual_end_date?: string | null;
  delay_reason?: string | null;
  provider_responsibility?: ScheduleProviderTag;
  actual_updated_at?: string;
  actual_updated_by?: string;
  locked_by_role?: ImpersonateRole;
  locked_by_rank?: number;
  correction_note?: string;
  client_estimate_pct?: number | null;
  client_reviewed_actual_pct?: number | null;
  client_review_status?: 'SEPAKAT' | 'BEDA_PANDANG' | null;
  client_estimate_note?: string | null;
  client_estimated_by?: string | null;
  client_estimated_at?: string | null;
}

export interface ProjectSchedule {
  id: string;
  workspace_id?: string;
  project_id: string;
  title: string;
  work_name?: string;
  location?: string;
  boq_ref?: string;
  contractor_name?: string;
  revision: string;
  revision_reason?: string | null;
  start_date: string; // YYYY-MM-DD
  total_weeks: number;
  retention_days: number;
  retention_date?: string | null;
  total_budget_rp: number;
  week_dates: ProjectScheduleWeek[];
  weekly_actual_series?: ScheduleWeeklyActualPoint[];
  items: ProjectScheduleItem[];
  created_by?: string;
  created_by_name?: string;
  created_at?: string;
  updated_at?: string;
}

export interface ProjectScheduleRevision {
  id: string;
  project_id: string;
  workspace_id?: string;
  schedule_id?: string;
  revision: string;
  change_reason: string;
  change_source: 'EXCEL' | 'CSV' | 'BOQ' | 'EDIT' | 'MIGRATION' | 'ADDENDUM' | 'MANUAL' | string;
  start_date: string;
  total_weeks: number;
  total_budget_rp: number;
  snapshot: Omit<ProjectSchedule, 'id' | 'project_id' | 'workspace_id' | 'created_at' | 'updated_at'>;
  created_by?: string;
  created_by_name?: string;
  created_at: string;
}

export type ProjectMediaType = 'PHOTO' | 'VIDEO' | 'PDF' | 'TEXT';
export type ProjectMediaVisibility = 'PROJECT_ONLY' | 'PORTFOLIO_CANDIDATE' | 'PORTFOLIO_VERIFIED';
export type ProjectReelChannel = 'KOORDINASI' | 'RESMI';
export type ProjectMediaReactionKey = 'mantap' | 'cepat' | 'k3_aman' | 'perlu_cek';
export type ClientFeedbackTag = 'OK' | 'PERBAIKAN' | 'KLARIFIKASI';

export interface ProjectMediaComment {
  id: string;
  author_id?: string;
  author_name: string;
  role: string;
  text: string;
  is_client_special?: boolean;
  feedback_tag?: ClientFeedbackTag | null;
  reply_to_id?: string | null;
  reply_to_author?: string | null;
  created_at: string;
}

export interface ProjectMediaAsset {
  id: string;
  workspace_id?: string;
  project_id: string;
  media_date: string; // YYYY-MM-DD
  media_type: ProjectMediaType;
  reel_channel: ProjectReelChannel;
  share_with_client: boolean;
  storage_path?: string;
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
  visibility: ProjectMediaVisibility;
  likes_count: number;
  reactions?: Partial<Record<ProjectMediaReactionKey, string[]>>;
  client_notes: ProjectMediaComment[];
  client_viewed_at?: string | null;
  client_viewed_by?: string | null;
  created_by?: string;
  created_by_name?: string;
  created_at?: string;
  updated_at?: string;
}

export type B2bPartnerCategory =
  | 'MATERIAL'
  | 'ALAT_BERAT'
  | 'ASURANSI'
  | 'PEMBIAYAAN'
  | 'JASA_SUBKON'
  | 'LAINNYA';

export interface B2bPartnerPlacement {
  id: string;
  company_name: string;
  category: B2bPartnerCategory;
  headline: string;
  description: string;
  promo_badge?: string | null;
  contact_whatsapp: string;
  cta_label: string;
  cta_url?: string | null;
  target_pov: 'CONTRACTOR' | 'CLIENT' | 'BOTH';
  status: 'PENDING' | 'ACTIVE' | 'PAUSED' | 'EXPIRED';
  clicks_count: number;
  leads_count: number;
  submitted_by?: string | null;
  submitted_workspace_id?: string | null;
  created_at?: string;
}

export type P2pListingType = 'SEWA_ALAT' | 'JASA_SUBKON' | 'SURPLUS_MATERIAL';

export interface P2pResourceListing {
  id: string;
  workspace_id?: string | null;
  contractor_name: string;
  listing_type: P2pListingType;
  title: string;
  location: string;
  rate_label?: string | null;
  contact_whatsapp: string;
  notes?: string | null;
  is_active: boolean;
  inquiries_count: number;
  created_by?: string | null;
  created_at?: string;
}

export interface DailyReportReviewMeta {
  author_role?: ImpersonateRole;
  author_rank?: number;
  corrected_by_role?: ImpersonateRole;
  corrected_by_rank?: number;
  corrected_by_name?: string;
  corrected_at?: string;
  correction_note?: string;
  client_review_status?: 'SEPAKAT' | 'BEDA_PANDANG';
  client_review_note?: string | null;
  client_wbs_estimates?: Record<string, { pct: number; note?: string }>;
  client_estimated_cum_pct?: number | null;
  client_reviewed_by?: string;
  client_reviewed_at?: string;
  rejected_reel_ids?: string[];
}

export interface DailyProgressReport {
  id: string;
  workspace_id?: string;
  project_id: string;
  report_date: string; // YYYY-MM-DD
  report_no: string;
  day_number?: number | null;
  location?: string;
  overall_status: DailyOverallStatus;
  executive_summary: string;
  work_items: DailyWorkItem[];
  manpower_logs: DailyManpowerEntry[];
  equipment_logs: DailyEquipmentEntry[];
  issues_logs: DailyIssueEntry[];
  hse_data: DailyHseChecklist;
  weather_logs: DailyWeatherEntry[];
  next_day_plan: DailyNextPlanItem[];
  photo_attachments: DailyPhotoAttachment[];
  client_requests: DailyClientRequest[];
  planned_cum_pct?: number | null;
  actual_cum_pct?: number | null;
  wbs_progress?: DailyWbsProgressSnapshot[];
  review_meta?: DailyReportReviewMeta;
  status_dokumen: StatusDokumenWorkflow;
  created_by?: string;
  created_by_name?: string;
  diperiksa_oleh?: string;
  disetujui_oleh?: string;
  mengetahui_oleh?: string;
  client_acknowledged_by?: string;
  client_acknowledged_at?: string;
  tte_qr_code?: string;
  is_batal?: boolean;
  alasan_batal?: string;
  created_at?: string;
  updated_at?: string;
}

export interface StockWarehouseFocusContext {
  wbsCode?: string;
  wbsName?: string;
  boqRef?: string;
  boqItemIds: string[];
  sourceLabel?: string;
}

export interface WarehouseNavigationTarget {
  tab?: 'BOQ_MONITOR' | 'WAREHOUSE_SUMMARY';
  wbsCode?: string;
  wbsName?: string;
  boqRef?: string;
  boqItemIds?: string[];
  sourceLabel?: string;
}
