import { getSupabaseClient } from './supabase';
import {
  SupplierStore,
  MutasiBarang,
  MutasiKas,
  ProjectReceiptAlbumItem,
  ProjectReceipt,
  ReceiptScope,
} from '../types';
import {
  doReceiptStoresMatch,
  isClientSuppliedStockMutation,
  normalizeReceiptRef,
  normalizeReceiptStoreName,
} from './cashflowEngine';
import {
  deduplicateSupplierStores,
  formatCanonicalEntityLabel,
  isNonStoreSystemPlaceholder,
  normalizeEntityKey,
} from './entityDeduplication';

/**
 * Fallback aman untuk kolom NOT NULL pada tabel project_receipts
 * (reference_no, nama_toko, tanggal_nota) khususnya untuk kuitansi kas kecil/lapangan.
 */
export function buildSafeReceiptFields(
  receipt: Partial<ProjectReceipt>,
  fallbackPic?: string
): { reference_no: string; nama_toko: string; tanggal_nota: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const todayStr = `${y}-${m}-${d}`;
  const rand4 = Math.random().toString(36).substring(2, 6).toUpperCase();

  const rawRef = (receipt.reference_no || '').trim();
  const reference_no =
    rawRef && rawRef !== '-' && rawRef.toLowerCase() !== 'null'
      ? rawRef
      : `KWT-${y}${m}${d}-${rand4}`;

  const rawStore = formatCanonicalEntityLabel(receipt.nama_toko, 'store');
  const cleanFallbackPic = formatCanonicalEntityLabel(fallbackPic, 'person');
  const nama_toko =
    rawStore || (cleanFallbackPic ? `${cleanFallbackPic} / Kas Lapangan` : 'Kas Lapangan');

  const rawDate = (receipt.tanggal_nota || '').trim();
  const tanggal_nota = rawDate ? rawDate.slice(0, 10) : todayStr;

  return { reference_no, nama_toko, tanggal_nota };
}

/**
 * Kompresi gambar nota di sisi peramban sebelum diunggah (Hemat Kuota & Cepat di Lapangan)
 * Menghasilkan file JPEG tajam ~200-400KB dari foto asli kamera HP 5-15MB.
 */
export async function compressReceiptImage(file: File, maxDim = 1800, quality = 0.82): Promise<Blob> {
  if (file.type === 'application/pdf') {
    return file; // Jangan ubah berkas PDF
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(file);
          return;
        }

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (blob) => {
            if (blob) {
              resolve(blob);
            } else {
              resolve(file);
            }
          },
          'image/jpeg',
          quality
        );
      };
      img.onerror = () => resolve(file);
      img.src = e.target?.result as string;
    };
    reader.onerror = () => resolve(file);
    reader.readAsDataURL(file);
  });
}

/**
 * Konversi berkas ke Base64 Data URL (Fallback aman bila jaringan offline)
 */
export function fileToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * Unggah Berkas Bukti Nota ke Supabase Storage (Bucket: receipts)
 * Mengembalikan URL publik atau Fallback Data URL.
 */
export async function uploadReceiptFile(
  file: File,
  projectId: string,
  receiptNo = 'nota'
): Promise<string> {
  const cleanProjectId = (projectId || '').trim();
  if (!cleanProjectId) {
    throw new Error('Proyek aktif belum dipilih. Tidak dapat mengunggah lampiran berkas.');
  }
  const cleanReceipt = receiptNo.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 30) || 'nota';
  const timestamp = Date.now();
  const isPdf = file.type === 'application/pdf';
  const ext = isPdf ? 'pdf' : 'jpg';
  const filePath = `${cleanProjectId}/${cleanReceipt}_${timestamp}_${Math.random().toString(36).substring(2, 6)}.${ext}`;

  try {
    const compressed = isPdf ? file : await compressReceiptImage(file);
    const client = getSupabaseClient();

    if (client) {
      const { data, error } = await client.storage
        .from('receipts')
        .upload(filePath, compressed, {
          contentType: isPdf ? 'application/pdf' : 'image/jpeg',
          upsert: true
        });

      if (!error && data) {
        const { data: signedData } = await client.storage
          .from('receipts')
          .createSignedUrl(filePath, 3600);

        if (signedData?.signedUrl) {
          return signedData.signedUrl;
        }

        const { data: pubData } = client.storage
          .from('receipts')
          .getPublicUrl(filePath);

        if (pubData?.publicUrl) {
          return pubData.publicUrl;
        }
      } else if (error) {
        throw new Error(`Gagal mengunggah bukti nota ke cloud: ${error.message}`);
      }
    }
    throw new Error('Koneksi penyimpanan cloud Supabase belum tersedia. Periksa internet lalu coba lagi.');
  } catch (err: any) {
    throw new Error(err?.message || 'Gagal mengunggah bukti nota ke cloud. Periksa koneksi internet lalu coba lagi.');
  }
}

const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

/**
 * Memeriksa apakah Signed URL Supabase Storage masih valid (belum kedaluwarsa)
 * dengan membaca klaim `exp` pada JWT query `?token=...`.
 */
export function isSignedUrlStillValid(rawUrl: string, minRemainingSec = 300): boolean {
  if (!rawUrl || !rawUrl.includes('/object/sign/receipts/')) return false;
  try {
    const qIdx = rawUrl.indexOf('?');
    if (qIdx === -1) return false;
    const params = new URLSearchParams(rawUrl.slice(qIdx + 1));
    const token = params.get('token');
    if (!token) return false;
    const parts = token.split('.');
    if (parts.length < 2) return false;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const jsonStr =
      typeof atob === 'function'
        ? atob(b64 + pad)
        : Buffer.from(b64 + pad, 'base64').toString('utf8');
    const payload = JSON.parse(jsonStr);
    if (typeof payload?.exp !== 'number') return false;
    return payload.exp * 1000 > Date.now() + minRemainingSec * 1000;
  } catch {
    return false;
  }
}

/**
 * Dapatkan Signed URL bertempo (default 1 jam / 3600 detik) untuk berkas bukti nota/media pada bucket privat 'receipts'.
 * Otomatis membuat ulang Signed URL jika token sebelumnya sudah kedaluwarsa (mis. tab/foto dibuka lagi keesokan hari).
 */
export async function getReceiptSignedUrl(
  rawUrlOrPath: string,
  expiresInSeconds = 3600,
  forceRefresh = false
): Promise<string> {
  if (!rawUrlOrPath) return '';
  // Data URL / blob URL lokal tidak memerlukan signed URL
  if (rawUrlOrPath.startsWith('data:') || rawUrlOrPath.startsWith('blob:')) {
    return rawUrlOrPath;
  }
  // Jika sudah merupakan signed URL yang MASIH VALID (sisa > 5 menit) dan tidak dipaksa refresh
  if (!forceRefresh && rawUrlOrPath.includes('/object/sign/receipts/') && isSignedUrlStillValid(rawUrlOrPath)) {
    return rawUrlOrPath;
  }
  // URL eksternal di luar Supabase receipts
  if ((rawUrlOrPath.startsWith('http://') || rawUrlOrPath.startsWith('https://')) && !rawUrlOrPath.includes('/receipts/')) {
    return rawUrlOrPath;
  }

  try {
    const client = getSupabaseClient();
    if (!client) return rawUrlOrPath;

    // Ekstrak path berkas di dalam bucket 'receipts'
    let storagePath = rawUrlOrPath;
    const publicMarker = '/storage/v1/object/public/receipts/';
    const signMarker = '/storage/v1/object/sign/receipts/';
    const authMarker = '/storage/v1/object/authenticated/receipts/';

    if (storagePath.includes(publicMarker)) {
      storagePath = storagePath.split(publicMarker)[1]?.split('?')[0] || '';
    } else if (storagePath.includes(signMarker)) {
      storagePath = storagePath.split(signMarker)[1]?.split('?')[0] || '';
    } else if (storagePath.includes(authMarker)) {
      storagePath = storagePath.split(authMarker)[1]?.split('?')[0] || '';
    } else if (storagePath.startsWith('receipts/')) {
      storagePath = storagePath.replace(/^receipts\//, '').split('?')[0] || '';
    } else {
      storagePath = storagePath.split('?')[0] || '';
    }

    if (!storagePath) return rawUrlOrPath;
    storagePath = decodeURIComponent(storagePath);

    const cached = signedUrlCache.get(storagePath);
    if (!forceRefresh && cached && cached.expiresAt > Date.now() + 300_000) {
      return cached.url;
    }

    const { data, error } = await client.storage
      .from('receipts')
      .createSignedUrl(storagePath, expiresInSeconds);

    if (!error && data?.signedUrl) {
      signedUrlCache.set(storagePath, {
        url: data.signedUrl,
        expiresAt: Date.now() + expiresInSeconds * 1000,
      });
      return data.signedUrl;
    }
  } catch (err) {
    console.warn('Gagal membuat signed URL bukti nota:', err);
  }

  return rawUrlOrPath;
}

/**
 * Ambil daftar toko / suplier langganan untuk auto-complete cepat
 */
export async function fetchSupplierStores(projectId?: string): Promise<SupplierStore[]> {
  try {
    const client = getSupabaseClient();
    if (!client) return [];
    let query = client
      .from('supplier_stores')
      .select('*')
      .order('nama_toko', { ascending: true });

    if (projectId) {
      query = query.or(`project_id.eq.${projectId},project_id.is.null`);
    }

    const { data, error } = await query;
    if (error) {
      console.warn('Gagal memuat daftar toko suplier:', error);
      return [];
    }
    return deduplicateSupplierStores((data as SupplierStore[]) || []);
  } catch (e) {
    return [];
  }
}

/**
 * Simpan Toko / Suplier Baru atau perbarui informasi rekanan jika sudah ada
 * (Dilengkapi pencegah & penyatu duplikasi kunci baku lintas penulisan huruf besar/titik)
 */
export async function saveSupplierStore(store: {
  id?: string;
  nama_toko: string;
  telepon?: string;
  alamat?: string;
  kategori?: string;
  pic_toko?: string;
  syarat_bayar_default?: string;
  catatan?: string;
  is_active?: boolean;
  project_id?: string;
}): Promise<SupplierStore | null> {
  const rawName = (store.nama_toko || '').trim();
  if (!rawName || isNonStoreSystemPlaceholder(rawName)) return null;

  const cleanName = formatCanonicalEntityLabel(rawName, 'store');
  const targetKey = normalizeEntityKey(cleanName, 'store');
  if (!cleanName || !targetKey) return null;

  try {
    const client = getSupabaseClient();
    if (!client) return null;

    if (store.id) {
      const { data, error } = await client
        .from('supplier_stores')
        .update({
          nama_toko: cleanName,
          telepon: store.telepon?.trim() || null,
          alamat: store.alamat?.trim() || null,
          kategori: store.kategori?.trim() || null,
          pic_toko: store.pic_toko?.trim() || null,
          syarat_bayar_default: store.syarat_bayar_default || 'TUNAI_SAAT_TIBA',
          catatan: store.catatan?.trim() || null,
          is_active: store.is_active !== false,
        })
        .eq('id', store.id)
        .select()
        .single();
      if (error) throw error;
      return (data as SupplierStore) || null;
    }

    // AUD-62 + Anti-Duplikasi Baku: cek seluruh toko proyek & global berdasarkan kunci normalisasi
    let dupQuery = client.from('supplier_stores').select('*');
    if (store.project_id) {
      dupQuery = dupQuery.or(`project_id.eq.${store.project_id},project_id.is.null`);
    } else {
      dupQuery = dupQuery.is('project_id', null);
    }
    const { data: candidates } = await dupQuery;
    const matched = ((candidates as SupplierStore[]) || []).find(
      (s) => normalizeEntityKey(s.nama_toko, 'store') === targetKey
    );

    if (matched) {
      // Jika nama lama masih berformat kasar (misal "CV. MENARA MEGAH") atau ada tambahan kontak baru, rapikan ke nama baku
      const needsPolish =
        matched.nama_toko !== cleanName ||
        (!matched.telepon && Boolean(store.telepon?.trim())) ||
        (!matched.alamat && Boolean(store.alamat?.trim())) ||
        (!matched.pic_toko && Boolean(store.pic_toko?.trim()));

      if (needsPolish && matched.id) {
        const { data: updated } = await client
          .from('supplier_stores')
          .update({
            nama_toko: cleanName,
            telepon: matched.telepon || store.telepon?.trim() || null,
            alamat: matched.alamat || store.alamat?.trim() || null,
            pic_toko: matched.pic_toko || store.pic_toko?.trim() || null,
          })
          .eq('id', matched.id)
          .select()
          .single();
        if (updated) return updated as SupplierStore;
      }
      return { ...matched, nama_toko: cleanName };
    }

    const { data: inserted, error } = await client
      .from('supplier_stores')
      .insert({
        nama_toko: cleanName,
        telepon: store.telepon?.trim() || null,
        alamat: store.alamat?.trim() || null,
        kategori: store.kategori?.trim() || null,
        pic_toko: store.pic_toko?.trim() || null,
        syarat_bayar_default: store.syarat_bayar_default || 'TUNAI_SAAT_TIBA',
        catatan: store.catatan?.trim() || null,
        is_active: store.is_active !== false,
        project_id: store.project_id || null,
      })
      .select()
      .single();
    if (error) throw error;
    return (inserted as SupplierStore) || null;
  } catch (err) {
    console.warn('Gagal menyimpan toko suplier baru:', err);
    return null;
  }
}

/**
 * Ambil daftar nota resmi fisik proyek dari tabel project_receipts
 */
export async function fetchProjectReceipts(projectId: string): Promise<ProjectReceipt[]> {
  try {
    const client = getSupabaseClient();
    if (!client) return [];
    const { data, error } = await client
      .from('project_receipts')
      .select('*')
      .eq('project_id', projectId)
      .order('created_at', { ascending: false });

    if (error) {
      console.warn('Gagal memuat daftar project_receipts:', error);
      return [];
    }
    return data || [];
  } catch (err) {
    console.warn('Error fetchProjectReceipts:', err);
    return [];
  }
}

/**
 * Buat entitas nota resmi baru di project_receipts (mendukung Barang, Kas, maupun Terpadu)
 */
export async function createProjectReceipt(
  receipt: Partial<ProjectReceipt>,
  fallbackPic?: string
): Promise<ProjectReceipt | null> {
  try {
    const client = getSupabaseClient();
    if (!client) return null;
    const safe = buildSafeReceiptFields(receipt, fallbackPic);
    const { data, error } = await client
      .from('project_receipts')
      .insert({
        project_id: receipt.project_id,
        reference_no: safe.reference_no,
        nama_toko: safe.nama_toko,
        toko_kontak: receipt.toko_kontak || null,
        tanggal_nota: safe.tanggal_nota,
        total_nota_fisik: receipt.total_nota_fisik || 0,
        lampiran_nota_urls: receipt.lampiran_nota_urls || [],
        file_hashes: receipt.file_hashes || [],
        notes: receipt.notes || null,
        receipt_scope: receipt.receipt_scope || 'BELANJA_BARANG',
        status_verifikasi: receipt.status_verifikasi || 'TERCATAT',
        is_batal: false,
        is_ganti: false,
        referensi_ganti_id: receipt.referensi_ganti_id || null,
        alasan_batal_ganti: receipt.alasan_batal_ganti || null,
        created_by: receipt.created_by || null,
        created_by_name: receipt.created_by_name || null
      })
      .select()
      .single();

    if (error) {
      console.error('Gagal createProjectReceipt:', error);
      return null;
    }
    return data;
  } catch (err) {
    console.error('Error createProjectReceipt:', err);
    return null;
  }
}

/**
 * Naikkan cakupan nota gudang menjadi TERPADU ketika sudah dilunasi lewat Mutasi Dana
 */
export async function upgradeReceiptScopeToTerpadu(receiptId: string): Promise<boolean> {
  if (!isUUID(receiptId)) return false;
  try {
    const client = getSupabaseClient();
    if (!client) return false;
    const { error } = await client
      .from('project_receipts')
      .update({
        receipt_scope: 'TERPADU',
        updated_at: new Date().toISOString(),
      })
      .eq('id', receiptId);
    if (error) {
      console.warn('Gagal menaikkan receipt_scope ke TERPADU:', error);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Turunkan kembali cakupan nota dari TERPADU menjadi BELANJA_BARANG
 * bila pembayaran kas yang menautkannya dibatalkan (BATAL) dan tidak ada pembayaran aktif lain.
 */
export async function downgradeReceiptScopeToBelanjaBarang(receiptId: string): Promise<boolean> {
  if (!isUUID(receiptId)) return false;
  try {
    const client = getSupabaseClient();
    if (!client) return false;
    const { error } = await client
      .from('project_receipts')
      .update({
        receipt_scope: 'BELANJA_BARANG',
        updated_at: new Date().toISOString(),
      })
      .eq('id', receiptId)
      .eq('receipt_scope', 'TERPADU');
    if (error) {
      console.warn('Gagal menurunkan receipt_scope ke BELANJA_BARANG:', error);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

// Helper untuk cek validitas UUID
const isUUID = (str?: string | null): boolean => {
  if (!str) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str);
};

/**
 * Metode GANTI Nota:
 * 1. Menerbitkan nota baru pengganti di tabel project_receipts
 * 2. Menandai nota lama sebagai DIGANTI (is_ganti = true) jika tercatat di project_receipts
 * 3. Mengalihkan seluruh mutasi barang & mutasi kas yang tertaut ke nota lama agar otomatis tertaut ke nota baru
 */
export async function supersedeProjectReceipt(
  oldReceiptId: string,
  newReceiptData: Partial<ProjectReceipt>,
  reason: string,
  currentUser?: { id?: string; name?: string },
  targetMutationIds?: string[],
  targetCashMutationIds?: string[]
): Promise<ProjectReceipt | null> {
  try {
    const client = getSupabaseClient();
    if (!client) return null;

    const oldIsUuid = isUUID(oldReceiptId);

    // 1. Buat Nota Baru di tabel project_receipts
    const newReceipt = await createProjectReceipt(
      {
        ...newReceiptData,
        receipt_scope: newReceiptData.receipt_scope || 'BELANJA_BARANG',
        referensi_ganti_id: oldIsUuid ? oldReceiptId : undefined,
        alasan_batal_ganti: reason,
        created_by: currentUser?.id,
        created_by_name: currentUser?.name
      },
      currentUser?.name
    );

    if (!newReceipt) return null;

    // 2. Tandai Nota Lama sebagai DIGANTI jika ID-nya merupakan UUID project_receipts sah
    if (oldIsUuid) {
      const { error: oldReceiptErr } = await client
        .from('project_receipts')
        .update({
          is_ganti: true,
          status_verifikasi: 'DIGANTI',
          referensi_ganti_id: newReceipt.id,
          alasan_batal_ganti: reason,
          updated_at: new Date().toISOString()
        })
        .eq('id', oldReceiptId);
      if (oldReceiptErr) throw oldReceiptErr;

      // Otomatis alihkan seluruh mutasi barang yang tertaut ke oldReceiptId agar tertaut ke newReceipt.id
      const { error: invErr } = await client
        .from('inventory_transactions')
        .update({
          receipt_id: newReceipt.id,
          reference_no: newReceipt.reference_no,
          nama_toko: newReceipt.nama_toko,
          tanggal_nota: newReceipt.tanggal_nota,
          total_nota_fisik: newReceipt.total_nota_fisik,
          lampiran_nota_urls: newReceipt.lampiran_nota_urls,
          status_harga: 'TERCATAT'
        })
        .eq('receipt_id', oldReceiptId);
      if (invErr) throw invErr;

      // Otomatis alihkan seluruh mutasi kas yang tertaut ke oldReceiptId agar tertaut ke newReceipt.id
      const { error: cashErr } = await client
        .from('cash_transactions')
        .update({
          receipt_id: newReceipt.id,
          reference_no: newReceipt.reference_no,
          nama_toko: newReceipt.nama_toko,
          toko_kontak: newReceipt.toko_kontak || null,
          tanggal_nota: newReceipt.tanggal_nota,
          total_nota_fisik: newReceipt.total_nota_fisik,
          lampiran_nota_urls: newReceipt.lampiran_nota_urls,
          status_bukti: newReceipt.receipt_scope === 'TERPADU' ? 'REKONSILIASI_NOTA' : 'TERLAMPIR'
        })
        .eq('receipt_id', oldReceiptId);
      if (cashErr) throw cashErr;
    }

    // 3. Jika ada mutasi barang target eksplisit (misal data legacy atau mutasi tertentu)
    if (targetMutationIds && targetMutationIds.length > 0) {
      const { error: targetInvErr } = await client
        .from('inventory_transactions')
        .update({
          receipt_id: newReceipt.id,
          reference_no: newReceipt.reference_no,
          nama_toko: newReceipt.nama_toko,
          tanggal_nota: newReceipt.tanggal_nota,
          total_nota_fisik: newReceipt.total_nota_fisik,
          lampiran_nota_urls: newReceipt.lampiran_nota_urls,
          status_harga: 'TERCATAT'
        })
        .in('id', targetMutationIds);
      if (targetInvErr) throw targetInvErr;
    }

    // 4. Jika ada mutasi kas target eksplisit
    if (targetCashMutationIds && targetCashMutationIds.length > 0) {
      const { error: targetCashErr } = await client
        .from('cash_transactions')
        .update({
          receipt_id: newReceipt.id,
          reference_no: newReceipt.reference_no,
          nama_toko: newReceipt.nama_toko,
          toko_kontak: newReceipt.toko_kontak || null,
          tanggal_nota: newReceipt.tanggal_nota,
          total_nota_fisik: newReceipt.total_nota_fisik,
          lampiran_nota_urls: newReceipt.lampiran_nota_urls,
          status_bukti: newReceipt.receipt_scope === 'TERPADU' ? 'REKONSILIASI_NOTA' : 'TERLAMPIR'
        })
        .in('id', targetCashMutationIds);
      if (targetCashErr) throw targetCashErr;
    }

    return newReceipt;
  } catch (err) {
    console.error('Error supersedeProjectReceipt:', err);
    return null;
  }
}

/**
 * Metode BATAL Nota:
 * 1. Menandai nota sebagai BATAL (is_batal = true, status_verifikasi = 'BATAL') di project_receipts
 * 2. Melepaskan tautan mutasi barang (NOTA_MENYUSUL) & mutasi kas (BUKTI_MENYUSUL)
 */
export async function voidProjectReceipt(
  receiptId: string,
  reason: string,
  _currentUser?: { id?: string; name?: string },
  targetMutationIds?: string[],
  targetCashMutationIds?: string[]
): Promise<boolean> {
  try {
    const client = getSupabaseClient();
    if (!client) return false;

    // 1. Jika receiptId merupakan UUID sah project_receipts, tandai BATAL
    if (isUUID(receiptId)) {
      const { error: voidErr } = await client
        .from('project_receipts')
        .update({
          is_batal: true,
          status_verifikasi: 'BATAL',
          alasan_batal_ganti: reason,
          updated_at: new Date().toISOString()
        })
        .eq('id', receiptId);

      if (voidErr) {
        console.error('Gagal membatalkan nota di project_receipts:', voidErr);
        return false;
      }

      // Lepaskan tautan nota pada mutasi barang yang tertaut ke receipt_id ini
      await client
        .from('inventory_transactions')
        .update({
          receipt_id: null,
          reference_no: null,
          total_nota_fisik: null,
          lampiran_nota_urls: [],
          status_harga: 'NOTA_MENYUSUL'
        })
        .eq('receipt_id', receiptId);

      // Lepaskan tautan kuitansi pada mutasi kas yang tertaut ke receipt_id ini
      await client
        .from('cash_transactions')
        .update({
          receipt_id: null,
          total_nota_fisik: null,
          lampiran_nota_urls: [],
          status_bukti: 'BUKTI_MENYUSUL'
        })
        .eq('receipt_id', receiptId);
    }

    // 2. Lepaskan juga jika ada daftar mutasi barang eksplisit (misal data legacy)
    if (targetMutationIds && targetMutationIds.length > 0) {
      const { error: mutErr } = await client
        .from('inventory_transactions')
        .update({
          receipt_id: null,
          reference_no: null,
          total_nota_fisik: null,
          lampiran_nota_urls: [],
          status_harga: 'NOTA_MENYUSUL'
        })
        .in('id', targetMutationIds);

      if (mutErr) {
        console.error('Gagal melepaskan mutasi target:', mutErr);
        return false;
      }
    }

    // 3. Lepaskan juga daftar mutasi kas eksplisit jika ada
    if (targetCashMutationIds && targetCashMutationIds.length > 0) {
      const { error: cashErr } = await client
        .from('cash_transactions')
        .update({
          receipt_id: null,
          total_nota_fisik: null,
          lampiran_nota_urls: [],
          status_bukti: 'BUKTI_MENYUSUL'
        })
        .in('id', targetCashMutationIds);

      if (cashErr) {
        console.error('Gagal melepaskan mutasi kas target:', cashErr);
        return false;
      }
    }

    return true;
  } catch (err) {
    console.error('Error voidProjectReceipt:', err);
    return false;
  }
}

/**
 * Hitung sidik jari SHA-256 dari berkas gambar/PDF agar deteksi duplikat akurat
 * meskipun nama file atau nomor nota ditulis berbeda.
 */
export async function computeFileSha256(file: Blob): Promise<string> {
  try {
    if (typeof crypto === 'undefined' || !crypto.subtle) return '';
    const buf = await file.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return '';
  }
}

export interface DuplicateReceiptMatchResult {
  item: ProjectReceiptAlbumItem;
  reason: 'FILE_HASH' | 'REFERENCE_AND_STORE' | 'EXACT_URL';
  label: string;
}

const stripUrlToken = (rawUrl: string): string => {
  const clean = (rawUrl || '').trim();
  if (!clean) return '';
  const qIdx = clean.indexOf('?');
  return qIdx >= 0 ? clean.slice(0, qIdx) : clean;
};

/**
 * Deteksi apakah berkas/nomor nota yang sedang diunggah sudah terdaftar di Album aktif
 * sehingga user bisa langsung menautkan ke Nota Induk tanpa membuat kartu ganda.
 */
export function findDuplicateReceiptMatch(
  albumItems: ProjectReceiptAlbumItem[],
  candidate: {
    fileHashes?: string[];
    referenceNo?: string;
    storeName?: string;
    receiptDate?: string;
    attachmentUrls?: string[];
  }
): DuplicateReceiptMatchResult | null {
  const activeItems = (albumItems || []).filter(
    (it) =>
      !it.is_batal &&
      !it.is_ganti &&
      it.status_verifikasi !== 'BATAL' &&
      it.status_verifikasi !== 'DIGANTI'
  );
  if (activeItems.length === 0) return null;

  const hashSet = new Set((candidate.fileHashes || []).map((h) => h.trim()).filter(Boolean));
  if (hashSet.size > 0) {
    for (const item of activeItems) {
      if ((item.fileHashes || []).some((h) => hashSet.has(h))) {
        return {
          item,
          reason: 'FILE_HASH',
          label: `Berkas foto/PDF identik sudah ada pada nota "${item.receiptNo}" (${item.storeName}).`,
        };
      }
    }
  }

  const candidateUrlPaths = new Set(
    (candidate.attachmentUrls || []).map(stripUrlToken).filter(Boolean)
  );
  if (candidateUrlPaths.size > 0) {
    for (const item of activeItems) {
      if ((item.attachmentUrls || []).some((u) => candidateUrlPaths.has(stripUrlToken(u)))) {
        return {
          item,
          reason: 'EXACT_URL',
          label: `Lampiran berkas yang sama sudah terdaftar pada "${item.receiptNo}" (${item.storeName}).`,
        };
      }
    }
  }

  const refNorm = normalizeReceiptRef(candidate.referenceNo);
  const storeNorm = normalizeReceiptStoreName(candidate.storeName);
  if (refNorm && storeNorm) {
    for (const item of activeItems) {
      if (
        normalizeReceiptRef(item.receiptNo) === refNorm &&
        doReceiptStoresMatch(item.storeName, candidate.storeName)
      ) {
        return {
          item,
          reason: 'REFERENCE_AND_STORE',
          label: `Nomor bukti "${item.receiptNo}" dari "${item.storeName}" sudah tercatat di Album.`,
        };
      }
    }
  }

  return null;
}

/**
 * Gabungkan beberapa kartu nota/kuitansi aktif menjadi 1 Nota Induk tunggal.
 * Seluruh baris Mutasi Barang & Mutasi Dana dipindahkan ke Nota Induk secara aman tanpa menghapus transaksi.
 */
export async function mergeProjectReceipts(
  targetReceiptId: string,
  sourceReceiptIds: string[],
  reason = 'Digabung ke 1 Nota Induk untuk mencegah duplikasi berkas',
  _currentUser?: { id?: string; name?: string }
): Promise<boolean> {
  if (!isUUID(targetReceiptId)) return false;
  const cleanSources = Array.from(new Set(sourceReceiptIds)).filter(
    (id) => isUUID(id) && id !== targetReceiptId
  );
  if (cleanSources.length === 0) return false;

  try {
    const client = getSupabaseClient();
    if (!client) return false;

    const { data: targetRow, error: targetErr } = await client
      .from('project_receipts')
      .select('*')
      .eq('id', targetReceiptId)
      .single();
    if (targetErr || !targetRow) return false;

    const { data: sourceRows } = await client
      .from('project_receipts')
      .select('*')
      .in('id', cleanSources);

    const mergedUrls = new Set<string>(
      Array.isArray(targetRow.lampiran_nota_urls) ? targetRow.lampiran_nota_urls.filter(Boolean) : []
    );
    const mergedHashes = new Set<string>(
      Array.isArray(targetRow.file_hashes) ? targetRow.file_hashes.filter(Boolean) : []
    );
    for (const s of sourceRows || []) {
      if (Array.isArray(s.lampiran_nota_urls)) {
        s.lampiran_nota_urls.filter(Boolean).forEach((u: string) => mergedUrls.add(u));
      }
      if (Array.isArray(s.file_hashes)) {
        s.file_hashes.filter(Boolean).forEach((h: string) => mergedHashes.add(h));
      }
    }

    const finalUrls = Array.from(mergedUrls).slice(0, 8);
    const finalHashes = Array.from(mergedHashes).slice(0, 12);

    // 1. Pindahkan seluruh mutasi barang dari sourceReceiptIds ke targetReceiptId
    await client
      .from('inventory_transactions')
      .update({
        receipt_id: targetReceiptId,
        reference_no: targetRow.reference_no,
        nama_toko: targetRow.nama_toko,
        tanggal_nota: targetRow.tanggal_nota,
        total_nota_fisik: targetRow.total_nota_fisik,
        lampiran_nota_urls: finalUrls,
      })
      .in('receipt_id', cleanSources);

    // 2. Pindahkan seluruh mutasi kas dari sourceReceiptIds ke targetReceiptId
    await client
      .from('cash_transactions')
      .update({
        receipt_id: targetReceiptId,
        reference_no: targetRow.reference_no,
        nama_toko: targetRow.nama_toko,
        toko_kontak: targetRow.toko_kontak || null,
        tanggal_nota: targetRow.tanggal_nota,
        total_nota_fisik: targetRow.total_nota_fisik,
        lampiran_nota_urls: finalUrls,
      })
      .in('receipt_id', cleanSources);

    // 3. Cek apakah targetReceipt kini menampung Barang + Kas -> naikkan scope ke TERPADU
    const [{ count: stockCnt }, { count: cashCnt }] = await Promise.all([
      client
        .from('inventory_transactions')
        .select('id', { count: 'exact', head: true })
        .eq('receipt_id', targetReceiptId)
        .eq('is_batal', false),
      client
        .from('cash_transactions')
        .select('id', { count: 'exact', head: true })
        .eq('receipt_id', targetReceiptId)
        .eq('is_batal', false),
    ]);

    const nextScope: ReceiptScope =
      (stockCnt || 0) > 0 && (cashCnt || 0) > 0
        ? 'TERPADU'
        : (targetRow.receipt_scope as ReceiptScope) || 'BELANJA_BARANG';

    await client
      .from('project_receipts')
      .update({
        lampiran_nota_urls: finalUrls,
        file_hashes: finalHashes,
        receipt_scope: nextScope,
        updated_at: new Date().toISOString(),
      })
      .eq('id', targetReceiptId);

    // 4. Arsipkan kartu duplikat sebagai DIGANTI (merujuk ke Nota Induk)
    const { error: archiveErr } = await client
      .from('project_receipts')
      .update({
        is_ganti: true,
        status_verifikasi: 'DIGANTI',
        referensi_ganti_id: targetReceiptId,
        alasan_batal_ganti: reason,
        updated_at: new Date().toISOString(),
      })
      .in('id', cleanSources);

    if (archiveErr) throw archiveErr;
    return true;
  } catch (err) {
    console.error('Gagal menggabungkan nota:', err);
    return false;
  }
}

/**
 * Lepas tautan 1 baris transaksi Barang atau Kas dari Nota Induk tanpa membatalkan transaksinya.
 */
export async function unlinkReceiptFromTransaction(
  kind: 'STOCK' | 'CASH',
  txId: string
): Promise<boolean> {
  if (!txId) return false;
  try {
    const client = getSupabaseClient();
    if (!client) return false;
    if (kind === 'STOCK') {
      const { error } = await client
        .from('inventory_transactions')
        .update({
          receipt_id: null,
          reference_no: null,
          total_nota_fisik: null,
          lampiran_nota_urls: [],
          status_harga: 'NOTA_MENYUSUL',
        })
        .eq('id', txId);
      if (error) throw error;
    } else {
      const { error } = await client
        .from('cash_transactions')
        .update({
          receipt_id: null,
          total_nota_fisik: null,
          lampiran_nota_urls: [],
          status_bukti: 'BUKTI_MENYUSUL',
        })
        .eq('id', txId);
      if (error) throw error;
    }
    return true;
  } catch (err) {
    console.error('Gagal melepas tautan transaksi dari nota:', err);
    return false;
  }
}

/**
 * Membangun Album Nota & Kuitansi Fisik Proyek Terpadu
 * (Hybrid: Master Tabel project_receipts + Mutasi Barang + Mutasi Kas)
 */
export function buildProjectReceiptAlbum(
  mutations: MutasiBarang[],
  dbReceipts: ProjectReceipt[] = [],
  cashMutations: MutasiKas[] = [],
  clientName?: string
): ProjectReceiptAlbumItem[] {
  const map = new Map<string, ProjectReceiptAlbumItem>();

  // 1. Masukkan semua nota dari tabel project_receipts sebagai entitas resmi utama
  (dbReceipts || []).forEach((rc) => {
    const key = rc.id;
    map.set(key, {
      id: key,
      receiptId: rc.id,
      receiptNo: rc.reference_no,
      storeName: rc.nama_toko,
      storeContact: rc.toko_kontak,
      receiptDate: rc.tanggal_nota,
      totalPhysicalAmount: Number(rc.total_nota_fisik) || 0,
      attachmentUrls: Array.isArray(rc.lampiran_nota_urls) ? rc.lampiran_nota_urls.filter(Boolean) : [],
      fileHashes: Array.isArray(rc.file_hashes) ? rc.file_hashes.filter(Boolean) : [],
      linkedMutationsCount: 0,
      sampleItemNames: [],
      rawMutations: [],
      rawCashMutations: [],
      archivedMutations: [],
      archivedCashMutations: [],
      receiptScope: (rc.receipt_scope as ReceiptScope) || 'BELANJA_BARANG',
      is_batal: rc.is_batal,
      is_ganti: rc.is_ganti,
      referensi_ganti_id: rc.referensi_ganti_id,
      alasan_batal_ganti: rc.alasan_batal_ganti,
      status_verifikasi: rc.status_verifikasi,
      created_at: rc.created_at
    });
  });

  // 2. Petakan mutasi barang ke nota yang bersesuaian (pisahkan arsip Batal/Ganti ke archivedMutations)
  (mutations || []).forEach((m) => {
    const isStockArchived = Boolean(m.is_batal || m.is_ganti || m.status_dokumen === 'BATAL' || m.status_dokumen === 'DIGANTI');
    if (m.is_batal && !m.is_ganti && !(m.receipt_id && map.has(m.receipt_id))) return;

    let targetItem: ProjectReceiptAlbumItem | undefined;

    if (m.receipt_id && map.has(m.receipt_id)) {
      targetItem = map.get(m.receipt_id);
    } else if (!m.receipt_id && !m.is_batal) {
      const rNo = normalizeReceiptRef(m.nomor_nota || m.nomor_surat_jalan);
      const rawStore = m.nama_toko || m.source_name;
      if (rNo) {
        for (const item of map.values()) {
          if (item.receiptScope === 'KAS_OPERASIONAL') continue;
          if (
            normalizeReceiptRef(item.receiptNo) === rNo &&
            doReceiptStoresMatch(item.storeName, rawStore)
          ) {
            targetItem = item;
            break;
          }
        }
      }
    }

    if (targetItem) {
      if (isStockArchived) {
        if (!targetItem.archivedMutations) targetItem.archivedMutations = [];
        targetItem.archivedMutations.push(m);
      } else {
        targetItem.rawMutations.push(m);
        targetItem.linkedMutationsCount += 1;
        if (m.nama_barang && !targetItem.sampleItemNames.includes(m.nama_barang) && targetItem.sampleItemNames.length < 5) {
          targetItem.sampleItemNames.push(m.nama_barang);
        }
      }
      return;
    }

    const rNo = (m.nomor_nota || m.nomor_surat_jalan || '').trim();
    const sName = (m.nama_toko || m.source_name || '').trim();
    const urls = Array.isArray(m.lampiran_nota_urls) ? m.lampiran_nota_urls.filter(Boolean) : [];
    const hasValidDocNo = Boolean(normalizeReceiptRef(rNo));
    const hasAttachments = urls.length > 0;
    const isValidReceipt = hasAttachments || hasValidDocNo;

    if (!isValidReceipt) return;

    const normStoreKey = normalizeReceiptStoreName(sName) || 'toko-umum';
    const legacyKey = `legacy_${normalizeReceiptRef(rNo) || 'tanpa-no'}|${normStoreKey}`;

    if (!map.has(legacyKey)) {
      map.set(legacyKey, {
        id: legacyKey,
        receiptNo: rNo && rNo !== '-' ? rNo : 'Tanpa No. Seri',
        storeName: sName || 'Toko / Suplier Belanja',
        storeContact: m.toko_kontak,
        receiptDate: m.tanggal_nota || m.tanggal,
        totalPhysicalAmount: m.total_nota_fisik || (m.harga_satuan_beli ? m.harga_satuan_beli * m.jumlah : 0),
        attachmentUrls: [...urls],
        linkedMutationsCount: !m.is_ganti ? 1 : 0,
        sampleItemNames: m.nama_barang ? [m.nama_barang] : [],
        rawMutations: [m],
        rawCashMutations: [],
        receiptScope: 'BELANJA_BARANG'
      });
    } else {
      const item = map.get(legacyKey)!;
      item.rawMutations.push(m);
      if (!m.is_ganti) {
        item.linkedMutationsCount += 1;
      }
      if (m.nama_barang && !item.sampleItemNames.includes(m.nama_barang) && item.sampleItemNames.length < 5) {
        item.sampleItemNames.push(m.nama_barang);
      }
      if (m.total_nota_fisik && m.total_nota_fisik > item.totalPhysicalAmount) {
        item.totalPhysicalAmount = m.total_nota_fisik;
      }
      urls.forEach((u) => {
        if (!item.attachmentUrls.includes(u)) {
          item.attachmentUrls.push(u);
        }
      });
    }
  });

  // 3. Petakan mutasi kas ke nota/kuitansi yang bersesuaian (termasuk penggabungan TERPADU berbasis toko & arsip Batal/Ganti yang tertaut receipt_id)
  (cashMutations || []).forEach((c) => {
    const isCashArchived = Boolean(c.is_batal || c.is_ganti || c.status_dokumen === 'BATAL' || c.status_dokumen === 'DIGANTI');

    const cashReceiptId =
      c.receipt_id || (c.source_module === 'MUTASI_BARANG' ? c.source_entity_id : undefined);

    if (isCashArchived && !(cashReceiptId && map.has(cashReceiptId))) return;

    let targetItem: ProjectReceiptAlbumItem | undefined;
    if (cashReceiptId && map.has(cashReceiptId)) {
      targetItem = map.get(cashReceiptId);
    } else if (!cashReceiptId && !isCashArchived) {
      const rNo = normalizeReceiptRef(c.nomor_kuitansi || c.nomor_nota || c.source_entity_no);
      const cashStoreNorm = normalizeReceiptStoreName(c.nama_toko);
      if (rNo) {
        for (const item of map.values()) {
          if (normalizeReceiptRef(item.receiptNo) !== rNo) continue;

          const isStockAlbumItem = item.receiptScope !== 'KAS_OPERASIONAL';
          if (isStockAlbumItem) {
            // Hanya kas KELUAR yang dapat melunasi nota belanja gudang
            if (c.jenis !== 'KELUAR') continue;
            // Jangan pernah menautkan kas ke nota yang seluruh item aktifnya adalah Jatah Klien
            const activeStockRows = item.rawMutations.filter(
              (m) => !m.is_batal && !m.is_ganti && m.status_dokumen !== 'BATAL' && m.status_dokumen !== 'DIGANTI'
            );
            if (
              activeStockRows.length > 0 &&
              activeStockRows.every((m) => isClientSuppliedStockMutation(m, clientName))
            ) {
              continue;
            }
            const itemStoreNorm = normalizeReceiptStoreName(item.storeName);
            if (
              !itemStoreNorm &&
              !cashStoreNorm &&
              c.source_module !== 'MUTASI_BARANG' &&
              c.kategori_keperluan !== 'Material' &&
              c.kategori_keperluan !== 'Talangan Klien'
            ) {
              continue;
            }
          }

          if (!doReceiptStoresMatch(item.storeName, c.nama_toko)) {
            continue;
          }
          targetItem = item;
          break;
        }
      }
    }

    if (targetItem) {
      if (isCashArchived) {
        if (!targetItem.archivedCashMutations) targetItem.archivedCashMutations = [];
        targetItem.archivedCashMutations.push(c);
      } else {
        if (!targetItem.rawCashMutations) targetItem.rawCashMutations = [];
        targetItem.rawCashMutations.push(c);
        targetItem.linkedMutationsCount += 1;
        // Jika ada mutasi barang MASUK Kontraktor DAN kas KELUAR aktif pada nota yang sama -> TERPADU
        const hasContractorStock = targetItem.rawMutations.some(
          (m) =>
            m.jenis === 'MASUK' &&
            !m.is_batal &&
            !m.is_ganti &&
            m.status_dokumen !== 'BATAL' &&
            m.status_dokumen !== 'DIGANTI' &&
            !isClientSuppliedStockMutation(m, clientName)
        );
        if (c.jenis === 'KELUAR' && hasContractorStock) {
          targetItem.receiptScope = 'TERPADU';
        }
        if (c.untuk_apa && !targetItem.sampleItemNames.includes(c.untuk_apa) && targetItem.sampleItemNames.length < 5) {
          targetItem.sampleItemNames.push(c.untuk_apa);
        }
        const urls = Array.isArray(c.lampiran_nota_urls) ? c.lampiran_nota_urls.filter(Boolean) : [];
        urls.forEach((u) => {
          if (!targetItem!.attachmentUrls.includes(u)) targetItem!.attachmentUrls.push(u);
        });
      }
      return;
    }

    // Fallback: transaksi kas yang memiliki berkas bukti lampiran namun belum tercatat di project_receipts
    const urls = Array.isArray(c.lampiran_nota_urls) ? c.lampiran_nota_urls.filter(Boolean) : [];
    const rNo = (c.nomor_kuitansi || c.nomor_nota || '').trim();
    if (urls.length === 0) return;

    const cashKey = `cash_rc_${c.id}`;
    map.set(cashKey, {
      id: cashKey,
      receiptNo: rNo && rNo !== '-' ? rNo : `KWT-${c.id.slice(0, 6).toUpperCase()}`,
      storeName: c.nama_toko || `${c.pic || 'Kas'} · ${c.kategori_keperluan}`,
      storeContact: c.toko_kontak,
      receiptDate: c.tanggal_nota || c.tanggal,
      totalPhysicalAmount: c.total_nota_fisik || c.jumlah_rp || 0,
      attachmentUrls: [...urls],
      linkedMutationsCount: !c.is_ganti ? 1 : 0,
      sampleItemNames: c.untuk_apa ? [c.untuk_apa] : [],
      rawMutations: [],
      rawCashMutations: [c],
      receiptScope: 'KAS_OPERASIONAL'
    });
  });

  return Array.from(map.values()).sort((a, b) => {
    const timeA = a.receiptDate ? new Date(a.receiptDate).getTime() : 0;
    const timeB = b.receiptDate ? new Date(b.receiptDate).getTime() : 0;
    return timeB - timeA;
  });
}
