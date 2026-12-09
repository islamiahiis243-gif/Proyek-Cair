/**
 * Layanan Integrasi Real AI (Google Gemini 1.5/2.0 Flash) untuk Proyek Cair
 * Menghubungkan asisten suara, pemahaman bahasa alami (NLP), dan Vision OCR nota fisik
 * dengan fallback tangguh ke mesin heuristik lokal saat luring.
 */

import { AgentContextSnapshot, AgentIntentResult, parseAgentQuery } from './agentEngine';

const GEMINI_API_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const CANDIDATE_MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest'];

let memoryApiKey = '';

function isClientObserverRole(role?: string): boolean {
  if (!role) return false;
  if (/pengamat\s*\(?kontraktor\)?|contractor_observer/i.test(role)) return false;
  return /viewer|pengamat|observer/i.test(role);
}

function isViewerRole(role?: string): boolean {
  return /viewer|pengamat|observer/i.test(role || '');
}

/**
 * Post-guard privasi & peran yang WAJIB dijalankan pada semua keluaran LLM Gemini
 * agar Klien/Viewer tidak pernah mendapat data kas/harga atau aksi tulis,
 * dan Pengamat Kontraktor tetap read-only (tidak boleh eksekusi tulis).
 */
function enforceRolePrivacyGuard(
  parsed: AgentIntentResult,
  context: AgentContextSnapshot
): AgentIntentResult {
  const isViewer = isViewerRole(context.userRole);
  const isClientObserver = isClientObserverRole(context.userRole);
  const cannotViewFin = context.canViewFinancials === false || isClientObserver;

  if (isViewer) {
    parsed.actionRequired = false;
    if (
      ['STOCK_IN_AND_CASH', 'STOCK_IN_ONLY', 'STOCK_OUT', 'CASH_EXPENSE', 'CONFIRM_ACTION'].includes(
        parsed.type
      )
    ) {
      return {
        ...parsed,
        type: 'GENERAL_QUERY',
        actionRequired: false,
        spokenResponse:
          'Peran Anda adalah Pengamat (Klien). Anda memiliki akses pantau progres fisik dan tidak dapat mencatat mutasi barang atau kas.',
        proposedActionTitle: 'Akses Terbatas: Hanya Pantau',
        proposedActionSubtitle: 'Akun Pengamat tidak memiliki hak mengubah data proyek.',
        data: {},
      };
    }
  }

  if (cannotViewFin) {
    if (
      parsed.type === 'CHECK_CASH_BALANCE' ||
      parsed.type === 'CHECK_PROFIT_LOSS' ||
      parsed.type === 'CASH_EXPENSE'
    ) {
      return {
        ...parsed,
        type: 'GENERAL_QUERY',
        actionRequired: false,
        spokenResponse:
          'Maaf, peran Anda tidak memiliki akses untuk melihat saldo kas, harga satuan, maupun laporan keuangan internal proyek.',
        proposedActionTitle: 'Akses Finansial Dibatasi',
        proposedActionSubtitle: 'Hubungi pengelola proyek untuk akses keuangan.',
        data: {},
      };
    }
    if (
      parsed.type === 'NAVIGATE' &&
      (parsed.data?.targetView === 'cashflow' || parsed.data?.targetView === 'procurement')
    ) {
      return {
        ...parsed,
        type: 'GENERAL_QUERY',
        actionRequired: false,
        spokenResponse:
          'Maaf, halaman Arus Kas dan Pengadaan PO tidak tersedia untuk peran Anda.',
        data: {},
      };
    }
  }

  return parsed;
}

/**
 * Mendapatkan API Key Gemini dari penyimpanan lokal pengguna atau environment variable
 */
export function getGeminiApiKey(): string {
  if (memoryApiKey) {
    return memoryApiKey;
  }

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const userKey = window.localStorage.getItem('pc_gemini_api_key');
      if (userKey && userKey.trim()) {
        return userKey.trim();
      }
    }
  } catch {}

  const env = (import.meta as any)?.env || {};
  return (
    env.VITE_GEMINI_API_KEY ||
    env.GEMINI_API_KEY ||
    (typeof process !== 'undefined' ? process.env?.GEMINI_API_KEY : '') ||
    ''
  ).trim();
}

/**
 * Menyimpan API Key Gemini ke localStorage pengguna
 */
export function setGeminiApiKey(key: string): void {
  memoryApiKey = key ? key.trim() : '';
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (key && key.trim()) {
        window.localStorage.setItem('pc_gemini_api_key', key.trim());
      } else {
        window.localStorage.removeItem('pc_gemini_api_key');
      }
    }
  } catch {}
}

/**
 * Memeriksa apakah integrasi Gemini AI aktif
 */
export function isGeminiAiAvailable(): boolean {
  const key = getGeminiApiKey();
  return Boolean(key && key.length > 20);
}

/**
 * Menguji koneksi ke API Google Gemini
 */
export async function testGeminiConnection(customKey?: string): Promise<{
  success: boolean;
  message: string;
  model?: string;
}> {
  const key = customKey?.trim() || getGeminiApiKey();
  if (!key) {
    return {
      success: false,
      message: 'API Key Google Gemini belum dimasukkan. Masukkan kunci dari Google AI Studio.'
    };
  }

  let lastErrMsg = '';
  for (const model of CANDIDATE_MODELS) {
    try {
      const endpoint = `${GEMINI_API_URL}/${model}:generateContent?key=${key}`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [{ text: 'Balas hanya satu kata: Terhubung.' }]
            }
          ],
          generationConfig: {
            maxOutputTokens: 10,
            temperature: 0.1
          }
        }),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (response.ok) {
        return {
          success: true,
          message: `Koneksi ke Google Gemini AI berhasil terhubung! (Model: ${model})`,
          model: model
        };
      } else {
        const errJson = await response.json().catch(() => null);
        lastErrMsg = errJson?.error?.message || `HTTP ${response.status} ${response.statusText}`;
      }
    } catch (err: any) {
      lastErrMsg = err.message || 'Timeout/Jaringan terputus';
    }
  }

  return {
    success: false,
    message: `Koneksi ditolak oleh Google: ${lastErrMsg}`
  };
}

/**
 * Mengonversi File atau Blob menjadi base64 string
 */
export async function fileToBase64(file: File | Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => {
        const result = reader.result as string;
        const base64Data = result.split(',')[1] || result;
        resolve(base64Data);
      };
      reader.onerror = error => reject(error);
    });
  }

  // Node.js test environment fallback
  if (typeof (file as any).arrayBuffer === 'function') {
    const arrayBuffer = await (file as any).arrayBuffer();
    return Buffer.from(arrayBuffer).toString('base64');
  }

  return '';
}

/**
 * Menganalisis Rekaman Audio Suara Langsung menggunakan Google Gemini Flash Multimodal
 */
export async function processAudioWithGemini(
  audioBlob: Blob,
  context: AgentContextSnapshot
): Promise<AgentIntentResult> {
  const key = getGeminiApiKey();
  if (!key) {
    return {
      type: 'GENERAL_QUERY',
      confidence: 0.5,
      spokenResponse: 'Rekaman suara diterima, namun Google Gemini API Key belum aktif. Masukkan API Key di Pengaturan agar suara dapat dianalisis cerdas.',
      actionRequired: false,
      proposedActionTitle: 'Rekaman Suara Diterima',
      proposedActionSubtitle: 'Aktifkan Gemini API Key di Pengaturan',
      data: {}
    };
  }

  const base64Data = await fileToBase64(audioBlob);
  const mimeType = audioBlob.type || 'audio/webm';

  const isViewer = isViewerRole(context.userRole);
  const cannotViewFin = context.canViewFinancials === false || isClientObserverRole(context.userRole);

  const boqSummary = context.items
    .slice(0, 35)
    .map((it) =>
      cannotViewFin
        ? `- [ID: ${it.id}] ${it.nama_barang} (Satuan: ${it.satuan}, Stok: ${it.stok_saat_ini})`
        : `- [ID: ${it.id}] ${it.nama_barang} (Satuan: ${it.satuan}, Stok: ${it.stok_saat_ini}, Harga: Rp ${it.harga_satuan.toLocaleString('id-ID')})`
    )
    .join('\n');

  const systemPrompt = `
Anda adalah "Live AI Proyek Cair", asisten cerdas lapangan berbasis rekaman suara percakapan alami untuk proyek konstruksi.
Tugas Anda:
1. Dengarkan rekaman suara bahasa Indonesia pengguna ini secara cermat.
2. Pahami maksud/intensi pengguna (apakah mencatat barang masuk, pengeluaran kas, cek stok barang, cek saldo kas, laba rugi, dsb).
3. Konteks Proyek Aktif:
   * Proyek: ${context.projectName}
   * Pengguna: ${context.userName} (Jabatan: ${context.userRole})
   * Hak Akses Finansial: ${cannotViewFin ? 'DIBATASI (Dilarang membocorkan saldo kas, laba rugi, atau harga satuan)' : 'Terbuka'}
   ${cannotViewFin ? '' : `* Saldo Kas Saat Ini: Rp ${(context.currentCashBalance || 0).toLocaleString('id-ID')}`}
   * Daftar Material Master BOQ Proyek:
${boqSummary}

Hasilkan output HANYA JSON valid tanpa teks atau markdown:
{
  "type": "STOCK_IN_AND_CASH" | "STOCK_OUT" | "CASH_EXPENSE" | "CHECK_STOCK" | "CHECK_CASH_BALANCE" | "CHECK_PROFIT_LOSS" | "CHECK_APPROVAL_QUEUE" | "NAVIGATE" | "CONFIRM_ACTION" | "CANCEL_ACTION" | "GENERAL_QUERY",
  "confidence": 0.95,
  "spokenResponse": "Jawaban asisten ramah dalam bahasa Indonesia yang akan disuarakan TTS...",
  "actionRequired": boolean,
  "proposedActionTitle": "Judul kartu aksi jika ada",
  "proposedActionSubtitle": "Rincian singkat",
  "data": {
    "matchedItemId": "id_dari_master_atau_null",
    "matchedItemName": "Nama Barang",
    "quantity": 10,
    "unit": "sak/rit/m3/kg/unit",
    "pricePerUnit": 65000,
    "totalAmount": 650000,
    "storeName": "Nama Toko",
    "paymentScenario": "KAS_PROYEK" | "KANTOR_PUSAT" | "TEMPO_TOKO" | "PANJAR_LAPANGAN",
    "category": "Material" | "Upah" | "Alat" | "Operasional" | "Panjar / Kasbon",
    "notes": "Catatan ringkas"
  }
}
`;

  for (const model of CANDIDATE_MODELS) {
    try {
      const endpoint = `${GEMINI_API_URL}/${model}:generateContent?key=${key}`;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: systemPrompt },
                {
                  inlineData: {
                    mimeType: mimeType,
                    data: base64Data
                  }
                }
              ]
            }
          ],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 1024,
            responseMimeType: 'application/json'
          }
        })
      });

      if (!response.ok) continue;

      const resJson = await response.json();
      const text = resJson?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) continue;

      const cleanText = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed: AgentIntentResult = JSON.parse(cleanText);
      return enforceRolePrivacyGuard(parsed, context);
    } catch {
      continue;
    }
  }

  return {
    type: 'GENERAL_QUERY',
    confidence: 0.5,
    spokenResponse: 'Rekaman suara telah diterima, namun analisis cloud Gemini sedang mengalami kendala jaringan. Anda dapat mencoba kembali atau mengetik instruksi.',
    actionRequired: false,
    proposedActionTitle: 'Rekaman Suara Lapangan',
    proposedActionSubtitle: 'Audio berhasil ditangkap',
    data: {}
  };
}

/**
 * Menganalisis Foto Nota Fisik menggunakan Gemini Vision OCR
 */
export async function analyzeReceiptWithGemini(
  file: File,
  context: AgentContextSnapshot
): Promise<AgentIntentResult> {
  if (isViewerRole(context.userRole) || context.canViewFinancials === false) {
    return {
      type: 'GENERAL_QUERY',
      confidence: 1,
      spokenResponse:
        'Maaf, pemindaian nota belanja hanya tersedia bagi pelaksana yang memiliki akses finansial proyek.',
      actionRequired: false,
      proposedActionTitle: 'Akses Pindai Nota Dibatasi',
      proposedActionSubtitle: 'Peran Anda tidak memiliki hak pembukuan nota belanja.',
      data: {},
    };
  }
  const key = getGeminiApiKey();
  if (!key) {
    // Fallback tanpa API Key: ekstraksi cerdas dari nama berkas atau waktu
    return {
      type: 'STOCK_IN_AND_CASH',
      confidence: 0.6,
      spokenResponse: `Foto nota "${file.name}" telah terlampir. Silakan sebutkan nama toko dan total belanja untuk dibukukan, atau masukkan Google Gemini API Key di Pengaturan agar nota dibaca otomatis.`,
      actionRequired: true,
      proposedActionTitle: `📸 Pemindaian Nota Lapangan: ${file.name}`,
      proposedActionSubtitle: 'Foto nota berhasil disiapkan. Lengkapi nominal atau konfirmasi untuk mencatat.',
      data: {
        storeName: 'Toko Rekanan Lapangan',
        notes: `Nota fisik dari berkas ${file.name}`
      }
    };
  }

  try {
    const base64Data = await fileToBase64(file);
    const mimeType = file.type || 'image/jpeg';

    const itemsSummary = context.items
      .slice(0, 30)
      .map(it => `- ${it.nama_barang} (Satuan: ${it.satuan}, Harga Ref: Rp ${it.harga_satuan.toLocaleString('id-ID')})`)
      .join('\n');

    const promptText = `
Anda adalah sistem Vision AI OCR pemeriksa bukti belanja dan nota fisik material proyek konstruksi "Proyek Cair".
Tugas Anda:
1. Baca teks, logo toko, cap stempel, dan angka dari foto nota fisik ini secara cermat.
2. Identifikasi:
   - Nama Toko/Supplier (misal: "TB Subur Makmur", "Toko Bangunan Jaya").
   - Tanggal nota fisik (format YYYY-MM-DD).
   - Barang material yang dibeli (nama barang, kuantitas, satuan, harga per unit).
   - Total nominal akhir nota fisik (Rp).
   - Skenario pembayaran: apakah lunas tunai/kas proyek ("KAS_PROYEK"), transfer kantor ("KANTOR_PUSAT"), hutang/tempo toko ("TEMPO_TOKO"), atau panjar ("PANJAR_LAPANGAN").
3. Cocokkan barang dengan master BOQ proyek di bawah jika sesuai:
${itemsSummary}

Keluarkan HANYA JSON valid tanpa markdown, dengan format:
{
  "storeName": "Nama Toko",
  "receiptDate": "YYYY-MM-DD",
  "matchedItemId": "id_dari_master_atau_null",
  "matchedItemName": "Nama Material di Nota",
  "quantity": 10,
  "unit": "sak/rit/batang/unit",
  "pricePerUnit": 65000,
  "totalAmount": 650000,
  "paymentScenario": "KAS_PROYEK",
  "summaryNotes": "Deskripsi singkat isi nota"
}
`;

    let parsed: any = null;
    let lastErr = '';

    for (const model of CANDIDATE_MODELS) {
      try {
        const endpoint = `${GEMINI_API_URL}/${model}:generateContent?key=${key}`;
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: promptText },
                  {
                    inlineData: {
                      mimeType: mimeType,
                      data: base64Data
                    }
                  }
                ]
              }
            ],
            generationConfig: {
              temperature: 0.2,
              maxOutputTokens: 1024,
              responseMimeType: 'application/json'
            }
          })
        });

        if (!response.ok) {
          const errBody = await response.json().catch(() => null);
          lastErr = errBody?.error?.message || `HTTP ${response.status}`;
          continue;
        }

        const resJson = await response.json();
        const candidateText = resJson?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!candidateText) continue;

        parsed = JSON.parse(candidateText);
        break;
      } catch (e: any) {
        lastErr = e.message;
        continue;
      }
    }

    if (!parsed) {
      throw new Error(`Semua model Vision Gemini gagal memproses nota: ${lastErr}`);
    }
    const store = parsed.storeName || 'Toko Material Lapangan';
    const itemName = parsed.matchedItemName || 'Material Belanja';
    const qty = Number(parsed.quantity) || 1;
    const unit = parsed.unit || 'unit';
    const total = Number(parsed.totalAmount) || 0;
    const scenario = parsed.paymentScenario || 'KAS_PROYEK';

    // Cari ID item BOQ yang paling sesuai jika belum matched
    let matchedId = parsed.matchedItemId;
    if (!matchedId) {
      const found = context.items.find(
        it => it.nama_barang.toLowerCase().includes(itemName.toLowerCase()) ||
              itemName.toLowerCase().includes(it.nama_barang.toLowerCase())
      );
      if (found) matchedId = found.id;
    }

    const spokenMsg = `Vision AI berhasil membaca nota dari ${store} untuk ${qty} ${unit} ${itemName} dengan total Rp ${total.toLocaleString('id-ID')}. Apakah Anda ingin langsung membukukan ke mutasi barang dan kas?`;

    return {
      type: 'STOCK_IN_AND_CASH',
      confidence: 0.95,
      spokenResponse: spokenMsg,
      actionRequired: true,
      proposedActionTitle: `🧾 Hasil Pindai Nota: ${qty} ${unit} ${itemName}`,
      proposedActionSubtitle: `${store} · Total Rp ${total.toLocaleString('id-ID')} · Foto Nota Terverifikasi AI`,
      data: {
        matchedItemId: matchedId,
        matchedItemName: itemName,
        quantity: qty,
        unit: unit,
        pricePerUnit: parsed.pricePerUnit || (total && qty ? Math.round(total / qty) : 0),
        totalAmount: total,
        storeName: store,
        paymentScenario: scenario,
        notes: parsed.summaryNotes || `Hasil scan nota Vision AI dari ${store}`
      }
    };
  } catch (err: any) {
    console.warn('[GeminiVision] Gagal memindai nota via Gemini API:', err);
    // Fallback aman ke ekstraksi nama berkas
    return {
      type: 'STOCK_IN_AND_CASH',
      confidence: 0.7,
      spokenResponse: `Foto nota telah diterima. Saya mencatat lampiran foto. Silakan sebutkan nama toko dan total nominalnya untuk konfirmasi pembukuan.`,
      actionRequired: true,
      proposedActionTitle: `📸 Nota Fisik Terlampir: ${file.name}`,
      proposedActionSubtitle: 'Foto berhasil disimpan. Konfirmasi untuk membukukan mutasi.',
      data: {
        storeName: 'Toko Rekanan',
        notes: `Nota fisik lampiran: ${file.name}`
      }
    };
  }
}

/**
 * Percakapan Alami Cerdas Multi-turn dengan Google Gemini AI
 * Menerjemahkan bahasa manusia santai menjadi tindakan terstruktur sistem Proyek Cair
 */
export async function processWithGemini(
  userQuery: string,
  context: AgentContextSnapshot
): Promise<AgentIntentResult> {
  const key = getGeminiApiKey();

  // Jika tidak ada API Key atau kueri kosong, fallback ke parser lokal
  if (!key) {
    return parseAgentQuery(userQuery, context);
  }

  // Pre-guard keamanan: akun Viewer/Pengamat tidak boleh mengeksekusi mutasi atau melihat finansial
  const isViewer = isViewerRole(context.userRole);
  const cannotViewFin = context.canViewFinancials === false || isClientObserverRole(context.userRole);

  const boqSummary = context.items
    .slice(0, 35)
    .map((it) =>
      cannotViewFin
        ? `- [ID: ${it.id}] ${it.nama_barang} (Satuan: ${it.satuan}, Stok: ${it.stok_saat_ini})`
        : `- [ID: ${it.id}] ${it.nama_barang} (Satuan: ${it.satuan}, Stok: ${it.stok_saat_ini}, Harga: Rp ${it.harga_satuan.toLocaleString('id-ID')})`
    )
    .join('\n');

  const systemPrompt = `
Anda adalah "Live AI Proyek Cair", asisten cerdas lapangan berbasis percakapan alami untuk sistem manajemen proyek konstruksi.
Karakter Anda:
- Berbahasa 100% native Indonesia yang ramah, ringkas, profesional, dan paham bahasa percakapan lapangan/santai (misal: "semen 5 sak", "ambil pasir 1 rit", "kasbon", "tempo", "transfer kantor", "uang kas sisa berapa", "posisi laba").
- Jangan pernah menggunakan bahasa Inggris untuk istilah operasional.
- Konteks Proyek Aktif:
  * Proyek: ${context.projectName}
  * Pengguna: ${context.userName} (Jabatan: ${context.userRole})
  * Hak Akses Finansial: ${cannotViewFin ? 'Dibatasi (Hanya Lihat Fisik Barang, Dilarang Akses Kas/Laba/Uang)' : 'Terbuka'}
  ${cannotViewFin ? '' : `* Saldo Kas Saat Ini: Rp ${(context.currentCashBalance || 0).toLocaleString('id-ID')}\n  * Valuasi Stok Gudang: Rp ${(context.totalStockAssetValue || 0).toLocaleString('id-ID')}`}
  * Antrean Dokumen Pending Approval: ${context.pendingApprovalCount || 0}
  * Daftar Material Master BOQ Proyek:
${boqSummary}

ATURAN KEAMANAN & PRIVASI:
1. Jika pengguna adalah Viewer/Pengamat atau Hak Akses Finansial Dibatasi:
   - Dilarang membocorkan nominal saldo kas atau laba rugi.
   - Dilarang mengizinkan aksi catat mutasi keluar/masuk (actionRequired = false).
2. Jika pengguna meminta catat transaksi:
   - Cocokkan nama material ke salah satu ID master BOQ di atas.
   - Tentukan skenario pembayaran:
     * KAS_PROYEK (bayar kas tunai lapangan)
     * KANTOR_PUSAT (transfer dari kantor pusat/direksi)
     * TEMPO_TOKO (hutang/tempo/bon toko)
     * PANJAR_LAPANGAN (kasbon/panjar kerja)
3. Hasilkan output HANYA JSON valid tanpa teks lain:
{
  "type": "STOCK_IN_AND_CASH" | "STOCK_OUT" | "CASH_EXPENSE" | "CHECK_STOCK" | "CHECK_CASH_BALANCE" | "CHECK_PROFIT_LOSS" | "CHECK_APPROVAL_QUEUE" | "NAVIGATE" | "CONFIRM_ACTION" | "CANCEL_ACTION" | "GENERAL_QUERY",
  "confidence": 0.95,
  "spokenResponse": "Jawaban lisan ringkas dan bersahabat yang akan disuarakan oleh TTS...",
  "actionRequired": boolean,
  "proposedActionTitle": "Judul kartu aksi jika ada",
  "proposedActionSubtitle": "Subjudul rincian dampak stok/kas",
  "data": {
    "matchedItemId": "id_dari_master_atau_null",
    "matchedItemName": "Nama Barang",
    "quantity": 10,
    "unit": "sak/rit/m3/kg/unit",
    "pricePerUnit": 65000,
    "totalAmount": 650000,
    "storeName": "Nama Toko",
    "paymentScenario": "KAS_PROYEK" | "KANTOR_PUSAT" | "TEMPO_TOKO" | "PANJAR_LAPANGAN",
    "category": "Material" | "Upah" | "Alat" | "Operasional" | "Panjar / Kasbon",
    "notes": "Catatan ringkas",
    "targetView": "stock-mutations" | "cashflow" | "daily-progress" | "reports" | "dashboard"
  }
}
`;

  for (const model of CANDIDATE_MODELS) {
    try {
      const endpoint = `${GEMINI_API_URL}/${model}:generateContent?key=${key}`;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: systemPrompt },
                { text: `Pesan pengguna: "${userQuery}"` }
              ]
            }
          ],
          generationConfig: {
            temperature: 0.3,
            maxOutputTokens: 1024,
            responseMimeType: 'application/json'
          }
        })
      });

      if (!response.ok) {
        continue;
      }

      const resJson = await response.json();
      const candidateText = resJson?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!candidateText) {
        continue;
      }

      const parsed: AgentIntentResult = JSON.parse(candidateText);
      return enforceRolePrivacyGuard(parsed, context);
    } catch {
      continue;
    }
  }

  // Fallback lokal jika semua model Gemini sedang sibuk atau luring
  return parseAgentQuery(userQuery, context);
}
