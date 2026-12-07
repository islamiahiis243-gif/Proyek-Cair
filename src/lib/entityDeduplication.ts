/**
 * Mesin Terpusat Pencegah & Eliminasi Duplikasi Entitas (Multi-Tenant Seluruh Indonesia)
 *
 * Menangani:
 * 1. Normalisasi kunci pembanding (tanda titik badan usaha CV./PT./TB./UD., kurung, huruf besar/kecil, spasi ganda).
 * 2. Pemformatan label baku (Title Case rapi dengan tetap menjaga singkatan resmi seperti PT, CV, IMK, UDU, PLN, K3).
 * 3. Eliminasi duplikasi pada daftar saran pintar (smart-suggestion pills) lintas modul.
 * 4. Deteksi kemiripan / salah ketik (near-duplicate guardrail) saat pengguna mengetik di kartu Q/A.
 * 5. Penyamaan otomatis (canonical snap) saat menyimpan ke database agar variasi penulisan tidak melahirkan data ganda.
 */

export type EntityDedupKind = 'store' | 'person' | 'area' | 'company' | 'generic';

const ALWAYS_UPPERCASE_ACRONYMS = new Set([
  'PT',
  'CV',
  'UD',
  'TB',
  'PD',
  'FA',
  'KSU',
  'KJPP',
  'BUMN',
  'BUMD',
  'IMK',
  'UDU',
  'PLN',
  'PDAM',
  'SPBU',
  'ATK',
  'BBM',
  'BPJS',
  'K3',
  'HSE',
  'BOQ',
  'LPJ',
  'PIC',
  'KTT',
  'CEO',
  'RAB',
  'PO',
  'SJ',
  'KWT',
  'INV',
  'BSI',
  'BRI',
  'BCA',
  'BNI',
  'BTN',
  'SNI',
  'PVC',
  'UPVC',
  'ACP',
  'HPL',
  'MDF',
  'GRC',
  'WF',
  'HBM',
  'CNP',
  'UNP',
  'LED',
  'MCB',
  'MCCB',
  'CCTV',
  'AC',
  'RT',
  'RW',
]);

const LOWERCASE_PARTICLES = new Set(['dan', 'di', 'ke', 'dari', 'untuk', 'pada', 'atau', 'serta']);

const SHORT_TITLECASE_WORDS = new Set([
  'cat',
  'las',
  'air',
  'gas',
  'mas',
  'dua',
  'tiga',
  'esa',
  'asri',
  'jaya',
  'muda',
  'baru',
  'raya',
  'pak',
  'ibu',
  'bu',
  'cak',
  'mas',
  'bang',
  'ko',
  'ci',
  'app',
  'pro',
  'toko',
  'kios',
]);

const LEGAL_ENTITY_DOT_REGEX = /\b(PT|CV|UD|TB|PD|FA|KSU|KJPP|BUMN|BUMD)\.\s*/gi;

/**
 * Mengecek apakah string merupakan placeholder sistem generik yang bukan nama toko rekanan nyata.
 * Catatan: "Pengadaan Kontraktor (...)" BUKAN diblokir dari saran jika dibutuhkan, melainkan disatukan ke bentuk bakunya;
 * namun placeholder murni seperti "-" / "Lainnya / Toko Bebas" / "... / Kas Lapangan" disaring dari direktori toko.
 */
export function isNonStoreSystemPlaceholder(raw?: string | null): boolean {
  const clean = (raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!clean || clean === '-' || clean === 'null' || clean === 'undefined') return true;
  if (
    clean === 'lainnya / toko bebas' ||
    clean === 'lainnya toko bebas' ||
    clean === 'toko / suplier' ||
    clean === 'toko / suplier belanja' ||
    clean === 'toko / pihak lawan' ||
    clean === 'kas lapangan' ||
    clean.endsWith('/ kas lapangan') ||
    clean.startsWith('belum dipastikan')
  ) {
    return true;
  }
  return false;
}

/**
 * Menghasilkan kunci pembanding baku (fingerprint) untuk mendeteksi dua nama yang sejatinya sama.
 * Contoh:
 * - "Pengadaan Kontraktor (CV. MENARA MEGAH)" -> "pengadaan kontraktor cv menara megah"
 * - "Pengadaan Kontraktor (CV Menara Megah)"  -> "pengadaan kontraktor cv menara megah"
 * - "PT. IMK"                                 -> "pt imk"
 * - "TB. Sinar A"                             -> "tb sinar a" (berbeda dari "tb sinar abadi")
 */
export function normalizeEntityKey(raw?: string | null, _kind: EntityDedupKind = 'generic'): string {
  if (!raw) return '';
  const cleaned = raw
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .toLowerCase()
    .replace(/^(lainnya|toko\s+bebas)\s*:\s*/i, '')
    .replace(/[.,:/\-_()'"[\]{}]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || cleaned === '-' || cleaned === 'null' || cleaned === 'undefined') {
    return '';
  }
  return cleaned;
}

/**
 * Mengecek apakah dua string entitas merujuk pada entitas yang sama secara baku.
 */
export function areEntitiesEquivalent(
  a?: string | null,
  b?: string | null,
  kind: EntityDedupKind = 'generic'
): boolean {
  const keyA = normalizeEntityKey(a, kind);
  const keyB = normalizeEntityKey(b, kind);
  if (!keyA || !keyB) return false;
  return keyA === keyB;
}

function formatSingleWord(word: string, isFirstWord: boolean): string {
  if (!word) return word;

  // Pisahkan tanda baca pembuka/penutup seperti "(" atau ")"
  const match = word.match(/^([(['"]*)([A-Za-z0-9.&-]+)([)\]'"]*)$/);
  if (!match) return word;

  const [, leading, coreRaw, trailing] = match;
  // Bersihkan titik di ujung singkatan badan usaha atau akhir kata biasa (misal "CV." -> "CV", "Sumarlin." -> "Sumarlin")
  const core = coreRaw.replace(/\.+$/, '');
  if (!core) return word;

  const upper = core.toUpperCase();
  const lower = core.toLowerCase();

  if (upper === 'TBK') {
    return `${leading}Tbk${trailing}`;
  }

  if (ALWAYS_UPPERCASE_ACRONYMS.has(upper)) {
    return `${leading}${upper}${trailing}`;
  }

  if (!isFirstWord && LOWERCASE_PARTICLES.has(lower)) {
    return `${leading}${lower}${trailing}`;
  }

  const isAllUpper = core === upper && /[A-Z]/.test(core);
  const isAllLower = core === lower && /[a-z]/.test(core);

  // Jika kata sudah mixed-case sengaja (contoh: "iBox", "GoPay", "Menara"), pertahankan!
  if (!isAllUpper && !isAllLower) {
    return `${leading}${core}${trailing}`;
  }

  // Singkatan pendek 2-3 huruf kapital yang bukan kata umum (contoh: "GM", "RKM", "BJM") pertahankan kapital
  if (isAllUpper && core.length <= 3 && !SHORT_TITLECASE_WORDS.has(lower)) {
    return `${leading}${upper}${trailing}`;
  }

  // Konversi ke Title Case (termasuk kata berpenghubung tanda hubung, misal "Al-Falah" / "Sub-Kontraktor")
  const titled = lower
    .split('-')
    .map((seg) => {
      if (!seg) return seg;
      const segUpper = seg.toUpperCase();
      if (ALWAYS_UPPERCASE_ACRONYMS.has(segUpper)) return segUpper;
      return seg.charAt(0).toUpperCase() + seg.slice(1);
    })
    .join('-');

  return `${leading}${titled}${trailing}`;
}

/**
 * Mengubah variasi penulisan kasar menjadi label baku Bahasa Indonesia yang rapi dan konsisten.
 * Contoh:
 * - "CV. MENARA MEGAH" -> "CV Menara Megah"
 * - "Pengadaan Kontraktor (CV. MENARA MEGAH)" -> "Pengadaan Kontraktor (CV Menara Megah)"
 * - "pt. imk" -> "PT IMK"
 * - "SUMARLIN" -> "Sumarlin"
 */
export function formatCanonicalEntityLabel(
  raw?: string | null,
  _kind: EntityDedupKind = 'generic'
): string {
  if (!raw) return '';
  const normalizedSpaces = raw
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(LEGAL_ENTITY_DOT_REGEX, '$1 ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalizedSpaces || normalizedSpaces === '-') return '';

  const tokens = normalizedSpaces.split(' ');
  return tokens
    .map((tok, idx) => {
      // Jika diawali "(" maka kata di dalam kurung dianggap awal frasa baru
      const isPhraseStart = idx === 0 || tok.startsWith('(') || tokens[idx - 1]?.endsWith('/');
      return formatSingleWord(tok, isPhraseStart);
    })
    .join(' ');
}

function scoreCandidateLabel(raw: string, formatted: string, preferredSet: Set<string>): number {
  let score = 0;
  const trimmed = raw.trim();
  if (preferredSet.has(trimmed)) score += 100;
  if (trimmed === formatted) score += 50;
  if (!LEGAL_ENTITY_DOT_REGEX.test(trimmed)) score += 20;
  // Hindari SHOUTING ALL CAPS untuk teks panjang
  const lettersOnly = trimmed.replace(/[^A-Za-z]/g, '');
  if (lettersOnly.length > 5 && lettersOnly !== lettersOnly.toUpperCase()) {
    score += 15;
  }
  if (lettersOnly.length > 3 && lettersOnly !== lettersOnly.toLowerCase()) {
    score += 10;
  }
  return score;
}

export interface DeduplicateEntitiesOptions {
  limit?: number;
  excludePlaceholders?: boolean;
  preferredCanonicals?: Array<string | null | undefined>;
}

/**
 * Menyaring daftar kandidat entitas menjadi daftar unik bebas duplikasi dengan label baku terbaik.
 */
export function deduplicateEntities(
  candidates: Array<string | null | undefined>,
  kind: EntityDedupKind = 'generic',
  options?: DeduplicateEntitiesOptions
): string[] {
  const excludePlaceholders = options?.excludePlaceholders ?? (kind === 'store');
  const preferredSet = new Set<string>(
    (options?.preferredCanonicals || [])
      .map((p) => formatCanonicalEntityLabel(p, kind))
      .filter(Boolean)
  );

  interface Bucket {
    bestLabel: string;
    bestScore: number;
    count: number;
    firstIndex: number;
  }

  const buckets = new Map<string, Bucket>();
  let idx = 0;

  // Masukkan preferredCanonicals terlebih dahulu sebagai patokan hanya jika muncul di kandidat
  for (const raw of candidates) {
    if (!raw) continue;
    const trimmed = raw.trim();
    if (!trimmed || trimmed === '-') continue;
    if (excludePlaceholders && isNonStoreSystemPlaceholder(trimmed)) continue;
    if (kind === 'person' && trimmed.length <= 1) continue;

    const key = normalizeEntityKey(trimmed, kind);
    if (!key) continue;

    const formatted = formatCanonicalEntityLabel(trimmed, kind);
    const candidateScore = scoreCandidateLabel(trimmed, formatted, preferredSet);

    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, {
        bestLabel: formatted,
        bestScore: candidateScore,
        count: 1,
        firstIndex: idx++,
      });
    } else {
      existing.count += 1;
      if (candidateScore > existing.bestScore) {
        existing.bestLabel = formatted;
        existing.bestScore = candidateScore;
      }
    }
  }

  const result = Array.from(buckets.values())
    .sort((a, b) => a.firstIndex - b.firstIndex)
    .map((b) => b.bestLabel);

  if (options?.limit && options.limit > 0) {
    return result.slice(0, options.limit);
  }
  return result;
}

/**
 * Menyaring dan menyatukan baris SupplierStore yang memiliki nama toko duplikat secara baku.
 */
export function deduplicateSupplierStores<
  T extends {
    id?: string;
    nama_toko: string;
    telepon?: string | null;
    alamat?: string | null;
    pic_toko?: string | null;
    is_active?: boolean;
  }
>(stores: T[], preferredCanonicals?: Array<string | null | undefined>): T[] {
  const preferredSet = new Set<string>(
    (preferredCanonicals || [])
      .map((p) => formatCanonicalEntityLabel(p, 'store'))
      .filter(Boolean)
  );

  const byKey = new Map<string, { item: T; score: number }>();

  for (const st of stores || []) {
    const rawName = (st?.nama_toko || '').trim();
    if (!rawName || isNonStoreSystemPlaceholder(rawName)) continue;

    const key = normalizeEntityKey(rawName, 'store');
    if (!key) continue;

    const formattedName = formatCanonicalEntityLabel(rawName, 'store');
    let score = scoreCandidateLabel(rawName, formattedName, preferredSet);
    if (st.is_active !== false) score += 10;
    if (st.telepon?.trim()) score += 8;
    if (st.pic_toko?.trim()) score += 5;
    if (st.alamat?.trim()) score += 5;

    const normalizedStore: T = {
      ...st,
      nama_toko: formattedName,
    };

    const existing = byKey.get(key);
    if (!existing || score > existing.score) {
      byKey.set(key, {
        item: existing
          ? {
              ...normalizedStore,
              telepon: normalizedStore.telepon || existing.item.telepon,
              alamat: normalizedStore.alamat || existing.item.alamat,
              pic_toko: normalizedStore.pic_toko || existing.item.pic_toko,
            }
          : normalizedStore,
        score,
      });
    } else if (existing) {
      // Lengkapi metadata kontak jika baris duplikat lama punya nomor telepon/alamat
      existing.item = {
        ...existing.item,
        telepon: existing.item.telepon || normalizedStore.telepon,
        alamat: existing.item.alamat || normalizedStore.alamat,
        pic_toko: existing.item.pic_toko || normalizedStore.pic_toko,
      };
    }
  }

  return Array.from(byKey.values()).map((entry) => entry.item);
}

/**
 * Menyelesaikan input pengguna terhadap kumpulan entitas proyek yang sudah ada:
 * - Jika cocok secara kunci baku dengan entitas yang sudah tercatat, otomatis memakai nama baku yang sudah ada.
 * - Jika entitas baru, diformat rapi secara baku sebelum disimpan.
 */
export function resolveCanonicalEntity(
  input?: string | null,
  existingPool: Array<string | null | undefined> = [],
  kind: EntityDedupKind = 'generic'
): {
  value: string;
  matchedExisting: boolean;
  canonicalMatch: string | null;
} {
  const raw = (input || '').trim();
  if (!raw || raw === '-') {
    return { value: '', matchedExisting: false, canonicalMatch: null };
  }

  const inputKey = normalizeEntityKey(raw, kind);
  if (!inputKey) {
    return { value: '', matchedExisting: false, canonicalMatch: null };
  }

  const canonicalPool = deduplicateEntities(existingPool, kind, {
    excludePlaceholders: false,
  });

  for (const existing of canonicalPool) {
    if (normalizeEntityKey(existing, kind) === inputKey) {
      return {
        value: existing,
        matchedExisting: true,
        canonicalMatch: existing,
      };
    }
  }

  return {
    value: formatCanonicalEntityLabel(raw, kind),
    matchedExisting: false,
    canonicalMatch: null,
  };
}

function stripEntityHonorificOrPrefix(normKey: string, kind: EntityDedupKind): string {
  if (!normKey) return '';
  let core = normKey;
  if (kind === 'store' || kind === 'company') {
    const prefixRe = /^(pengadaan\s+kontraktor|toko\s+bangunan|tb|toko|ud|cv|pt|pd|warung|depot|kios)\s+/i;
    while (prefixRe.test(core)) {
      const next = core.replace(prefixRe, '').trim();
      if (!next) break;
      core = next;
    }
  } else if (kind === 'person') {
    const honorificRe = /^(bapak|bpk|pak|ibu|bu|mas|bang|mandor|tukang)\s+/i;
    while (honorificRe.test(core)) {
      const next = core.replace(honorificRe, '').trim();
      if (!next) break;
      core = next;
    }
  }
  return core;
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > 3) return 99;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

export interface EntityDuplicateCheckResult {
  /** Terisi bila input sama secara kunci baku dengan data yang sudah ada namun penulisannya berbeda (misal "cv. menara megah" vs "CV Menara Megah") */
  exactVariantOf: string | null;
  /** Daftar kandidat mirip (salah ketik 1-2 huruf atau beda awalan Toko/TB/Pak) untuk ditawarkan sebagai tombol 1-klik */
  nearMatches: string[];
}

/**
 * Mendeteksi potensi duplikasi secara real-time saat pengguna mengetik di kartu Q/A.
 */
export function checkEntityDuplicateHint(
  input?: string | null,
  existingPool: Array<string | null | undefined> = [],
  kind: EntityDedupKind = 'generic'
): EntityDuplicateCheckResult {
  const trimmed = (input || '').trim();
  if (trimmed.length < 2) {
    return { exactVariantOf: null, nearMatches: [] };
  }

  const inputKey = normalizeEntityKey(trimmed, kind);
  if (!inputKey) {
    return { exactVariantOf: null, nearMatches: [] };
  }

  const canonicalPool = deduplicateEntities(existingPool, kind);

  for (const candidate of canonicalPool) {
    if (normalizeEntityKey(candidate, kind) === inputKey) {
      // Jika sudah persis sama karakter-demi-karakter dengan yang baku, tidak perlu peringatan
      if (trimmed === candidate) {
        return { exactVariantOf: null, nearMatches: [] };
      }
      return {
        exactVariantOf: candidate,
        nearMatches: [],
      };
    }
  }

  const inputCore = stripEntityHonorificOrPrefix(inputKey, kind);
  const near: Array<{ label: string; distance: number }> = [];

  for (const candidate of canonicalPool) {
    const candKey = normalizeEntityKey(candidate, kind);
    if (!candKey) continue;
    const candCore = stripEntityHonorificOrPrefix(candKey, kind);

    // 1. Inti nama sama persis namun beda awalan (misal "Toko Siaga Muda" vs "Siaga Muda", "Pak Sumarlin" vs "Sumarlin")
    if (inputCore.length >= 3 && inputCore === candCore) {
      near.push({ label: candidate, distance: 0 });
      continue;
    }

    // 2. Salah ketik tipis (jarak edit <= 2 untuk panjang >= 5, atau <= 1 untuk panjang >= 4)
    const maxDist = Math.min(inputCore.length, candCore.length) >= 6 ? 2 : 1;
    if (inputCore.length >= 4 && candCore.length >= 4) {
      const dist = levenshteinDistance(inputCore, candCore);
      if (dist > 0 && dist <= maxDist) {
        near.push({ label: candidate, distance: dist });
      }
    }
  }

  near.sort((a, b) => a.distance - b.distance);
  return {
    exactVariantOf: null,
    nearMatches: near.slice(0, 3).map((n) => n.label),
  };
}
