import test from 'node:test';
import assert from 'node:assert/strict';
import {
  areEntitiesEquivalent,
  checkEntityDuplicateHint,
  deduplicateEntities,
  deduplicateSupplierStores,
  formatCanonicalEntityLabel,
  isNonStoreSystemPlaceholder,
  normalizeEntityKey,
  resolveCanonicalEntity,
} from './entityDeduplication';

test('normalizeEntityKey & formatCanonicalEntityLabel unify CV. MENARA MEGAH vs CV Menara Megah cleanly', () => {
  const a = 'Pengadaan Kontraktor (CV Menara Megah)';
  const b = 'Pengadaan Kontraktor (CV. MENARA MEGAH)';

  assert.equal(normalizeEntityKey(a, 'store'), normalizeEntityKey(b, 'store'));
  assert.equal(areEntitiesEquivalent(a, b, 'store'), true);
  assert.equal(formatCanonicalEntityLabel(b, 'store'), 'Pengadaan Kontraktor (CV Menara Megah)');
  assert.equal(formatCanonicalEntityLabel('CV. MENARA MEGAH', 'company'), 'CV Menara Megah');
  assert.equal(formatCanonicalEntityLabel('pt. imk', 'company'), 'PT IMK');
  assert.equal(formatCanonicalEntityLabel('PT INDO MURO KENCANA', 'company'), 'PT Indo Muro Kencana');
  assert.equal(formatCanonicalEntityLabel('tb. sinar jaya', 'store'), 'TB Sinar Jaya');
});

test('deduplicateEntities eliminates duplicate store pills while preserving distinct stores', () => {
  const rawStores = [
    'Kepala Tukang',
    'Pengadaan Kontraktor (CV. MENARA MEGAH)',
    'Pengadaan Kontraktor (CV Menara Megah)',
    'PT IMK',
    'pt. imk',
    'Siaga Muda',
    'Toko Virtual App',
    'Lainnya / Toko Bebas',
    'Islamiah / Kas Lapangan',
  ];

  const deduped = deduplicateEntities(rawStores, 'store');
  assert.deepEqual(deduped, [
    'Kepala Tukang',
    'Pengadaan Kontraktor (CV Menara Megah)',
    'PT IMK',
    'Siaga Muda',
    'Toko Virtual App',
  ]);

  // Pastikan toko berbeda yang mirip sebagian kata TIDAK digabung paksa
  const distinctStores = deduplicateEntities(['TB. Sinar A', 'TB Sinar Abadi', 'TB Sinar A'], 'store');
  assert.deepEqual(distinctStores, ['TB Sinar A', 'TB Sinar Abadi']);
});

test('deduplicateSupplierStores merges duplicate SupplierStore records and preserves contact info', () => {
  const stores = [
    {
      id: 'old-caps',
      nama_toko: 'Pengadaan Kontraktor (CV. MENARA MEGAH)',
      telepon: '08123456789',
      is_active: true,
    },
    {
      id: 'clean-canonical',
      nama_toko: 'Pengadaan Kontraktor (CV Menara Megah)',
      telepon: null,
      is_active: true,
    },
    {
      id: 'placeholder',
      nama_toko: 'Lainnya / Toko Bebas',
      telepon: null,
      is_active: true,
    },
  ];

  const deduped = deduplicateSupplierStores(stores);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].nama_toko, 'Pengadaan Kontraktor (CV Menara Megah)');
  assert.equal(deduped[0].telepon, '08123456789');
});

test('resolveCanonicalEntity snaps typed variants to existing canonical label and cleans new entries', () => {
  const pool = ['Pengadaan Kontraktor (CV Menara Megah)', 'PT IMK', 'Siaga Muda'];

  const res1 = resolveCanonicalEntity('Pengadaan Kontraktor (CV. MENARA MEGAH)', pool, 'store');
  assert.equal(res1.matchedExisting, true);
  assert.equal(res1.value, 'Pengadaan Kontraktor (CV Menara Megah)');

  const res2 = resolveCanonicalEntity('pt. imk ', pool, 'store');
  assert.equal(res2.matchedExisting, true);
  assert.equal(res2.value, 'PT IMK');

  const res3 = resolveCanonicalEntity('tb. berkah utama', pool, 'store');
  assert.equal(res3.matchedExisting, false);
  assert.equal(res3.value, 'TB Berkah Utama');
});

test('checkEntityDuplicateHint detects exact formatting variants and typo/prefix near-matches', () => {
  const pool = ['Pengadaan Kontraktor (CV Menara Megah)', 'Siaga Muda', 'Sumarlin'];

  const exactHint = checkEntityDuplicateHint('pengadaan kontraktor (cv. menara megah)', pool, 'store');
  assert.equal(exactHint.exactVariantOf, 'Pengadaan Kontraktor (CV Menara Megah)');

  const prefixHint = checkEntityDuplicateHint('Toko Siaga Muda', pool, 'store');
  assert.equal(prefixHint.exactVariantOf, null);
  assert.deepEqual(prefixHint.nearMatches, ['Siaga Muda']);

  const typoHint = checkEntityDuplicateHint('Sumarln', pool, 'person');
  assert.deepEqual(typoHint.nearMatches, ['Sumarlin']);

  assert.equal(isNonStoreSystemPlaceholder('Sumarlin / Kas Lapangan'), true);
  assert.equal(isNonStoreSystemPlaceholder('Siaga Muda'), false);
});
