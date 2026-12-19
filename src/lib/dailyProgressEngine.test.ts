import test from 'node:test';
import assert from 'node:assert/strict';
import {
  carryOverOpenItemsFromPreviousReport,
  checkBoqWarehouseSyncForDate,
  checkClientRequestMaterialArrived,
  collectActiveLoanedClientEquipment,
  collectOpenClientRequests,
  collectRelevantPtwPermits,
  computeManpowerTotals,
  createDefaultHseChecklist,
  deriveOverallStatusFromFacts,
  evaluateDailyReportRow,
  extractClientSuppliedShortageItems,
  extractDailyMaterialSummary,
  extractDailyOutgoingWorkSuggestions,
  extractDailyWeatherLogsForDate,
  extractLocalDateFromIso,
  generateDailyReportNo,
  getClientRequestStatusLabel,
  getDailyReportStatusDisplay,
  getDirectDailyReportBadge,
  getLocalDateIso,
  isClientRequestStillOpen,
  suggestNextDayNumber,
  summarizeDailyProgressMetrics,
  summarizeMultiBoqWarehouseSync,
  validateDailyProgressTransition,
} from './dailyProgressEngine';
import { DailyProgressReport, ItemBarang, MutasiBarang } from '../types';

const makeReport = (overrides: Partial<DailyProgressReport> = {}): DailyProgressReport => ({
  id: 'rep-1',
  project_id: 'proj-1',
  report_date: '2026-12-01',
  report_no: 'LPH-PRJ-20261201-01',
  day_number: 1,
  overall_status: 'LANCAR',
  executive_summary: 'Pemasangan struktur atap selesai 80%.',
  work_items: [],
  manpower_logs: [],
  equipment_logs: [],
  issues_logs: [],
  hse_data: createDefaultHseChecklist(),
  weather_logs: [],
  next_day_plan: [],
  photo_attachments: [],
  client_requests: [],
  status_dokumen: 'DITERBITKAN',
  ...overrides,
});

test('1. generateDailyReportNo & suggestNextDayNumber menghasilkan nomor multi-tenant berurutan', () => {
  const existing = [
    makeReport({ report_no: 'LPH-GDG-20261201-01', day_number: 4 }),
    makeReport({ id: 'rep-2', report_no: 'LPH-GDG-20261201-02', day_number: 5 }),
  ];
  assert.equal(generateDailyReportNo(existing, '2026-12-01', 'GDG-01'), 'LPH-GDG01-20261201-01');
  assert.equal(generateDailyReportNo(existing, '2026-12-01', 'GDG'), 'LPH-GDG-20261201-03');
  assert.equal(suggestNextDayNumber(existing), 6);
  assert.equal(suggestNextDayNumber(existing, '2026-12-19', '2026-11-13'), 37);
  assert.equal(suggestNextDayNumber(existing, '2026-11-13', '2026-11-13'), 1);
});

test('2. extractDailyMaterialSummary menarik log material harian POV-safe tanpa harga beli & abaikan baris batal', () => {
  const mutations: MutasiBarang[] = [
    {
      id: 'm1',
      barang_id: 'b1',
      nama_barang: 'Atap Spandek 0.35mm',
      jenis: 'MASUK',
      jumlah: 50,
      satuan: 'lembar',
      tujuan_keperluan: 'Pengiriman tahap 1',
      pic_penerima_penyerah: 'Budi',
      tanggal: '2026-12-01T08:00:00Z',
      stok_sebelum: 0,
      stok_sesudah: 50,
      asal_barang: 'KONTRAKTOR',
      harga_satuan_beli: 300000,
    },
    {
      id: 'm2',
      barang_id: 'b1',
      nama_barang: 'Atap Spandek 0.35mm',
      jenis: 'KELUAR',
      jumlah: 20,
      satuan: 'lembar',
      tujuan_keperluan: 'Pemasangan atap zona utara',
      pic_penerima_penyerah: 'Mandor A',
      tanggal: '2026-12-01T13:00:00Z',
      stok_sebelum: 50,
      stok_sesudah: 30,
    },
    {
      id: 'm3',
      barang_id: 'b2',
      nama_barang: 'Semen Portland',
      jenis: 'MASUK',
      jumlah: 100,
      satuan: 'sak',
      tujuan_keperluan: 'Drop jatah klien',
      pic_penerima_penyerah: 'Budi',
      tanggal: '2026-12-01T09:00:00Z',
      stok_sebelum: 0,
      stok_sesudah: 100,
      asal_barang: 'KLIEN',
    },
    {
      id: 'm4',
      barang_id: 'b2',
      nama_barang: 'Semen Portland',
      jenis: 'MASUK',
      jumlah: 999,
      satuan: 'sak',
      tujuan_keperluan: 'Dibatalkan',
      pic_penerima_penyerah: 'Budi',
      tanggal: '2026-12-01T10:00:00Z',
      stok_sebelum: 0,
      stok_sesudah: 0,
      is_batal: true,
    },
  ];

  const summary = extractDailyMaterialSummary(mutations, '2026-12-01', 'PT Klien Nusantara');
  assert.equal(summary.totalMasukEvents, 2);
  assert.equal(summary.totalKeluarEvents, 1);
  assert.equal(summary.items.length, 2);

  const spandek = summary.items.find((x) => x.nama_barang === 'Atap Spandek 0.35mm')!;
  assert.equal(spandek.qty_masuk, 50);
  assert.equal(spandek.qty_keluar, 20);
  assert.equal(spandek.sumber_label, 'Pasokan Kontraktor');
  assert.equal('harga_satuan_beli' in spandek, false);

  const semen = summary.items.find((x) => x.nama_barang === 'Semen Portland')!;
  assert.equal(semen.qty_masuk, 100);
  assert.equal(semen.sumber_label, 'Jatah PT Klien Nusantara');
});

test('3. carryOverOpenItemsFromPreviousReport menarik pekerjaan belum tuntas & permohonan klien terbuka saja', () => {
  const prev = makeReport({
    work_items: [
      {
        id: 'w1',
        area_zona: 'Zona A',
        uraian_pekerjaan: 'Pengecoran lantai',
        realisasi_volume: 100,
        satuan: 'm2',
        progress_persen: 100,
        status: 'SELESAI',
      },
      {
        id: 'w2',
        area_zona: 'Zona B',
        uraian_pekerjaan: 'Pemasangan rangka baja',
        realisasi_volume: 40,
        satuan: 'm2',
        progress_persen: 60,
        status: 'BERJALAN',
      },
    ],
    next_day_plan: [
      {
        id: 'p1',
        area_zona: 'Zona C',
        rencana_pekerjaan: 'Instalasi panel listrik',
      },
    ],
    client_requests: [
      {
        id: 'r1',
        kategori: 'PEMINJAMAN_ALAT',
        uraian_permohonan: 'Peminjaman forklift 3 ton',
        prioritas: 'MENDESAK',
        status: 'DIAJUKAN',
      },
      {
        id: 'r2',
        kategori: 'IZIN_KERJA_PTW',
        uraian_permohonan: 'PTW kerja ketinggian',
        prioritas: 'NORMAL',
        status: 'DISETUJUI',
      },
    ],
  });

  const carried = carryOverOpenItemsFromPreviousReport(prev);
  assert.equal(carried.suggestedWorkItems.length, 1);
  assert.equal(carried.suggestedWorkItems[0].uraian_pekerjaan, 'Instalasi panel listrik');
  assert.equal(carried.carryOverWorkPlans.length, 1);
  assert.ok(carried.carryOverWorkPlans[0].rencana_pekerjaan.includes('Pemasangan rangka baja'));
  assert.equal(carried.carryOverClientRequests.length, 1);
  assert.equal(carried.carryOverClientRequests[0].uraian_permohonan, 'Peminjaman forklift 3 ton');
});

test('4. computeManpowerTotals, summarizeDailyProgressMetrics & collectOpenClientRequests akurat', () => {
  const r1 = makeReport({
    id: 'r1',
    report_date: '2026-12-01',
    manpower_logs: [
      { id: 'mp1', jabatan_keahlian: 'Tukang', jumlah_orang: 5, jam_normal: 8, jam_lembur: 2 },
      { id: 'mp2', jabatan_keahlian: 'Mandor', jumlah_orang: 1, jam_normal: 8, jam_lembur: 0 },
    ],
    client_requests: [
      {
        id: 'cr1',
        kategori: 'MATERIAL_JATAH_KLIEN',
        uraian_permohonan: 'Pengiriman kabel NYY',
        prioritas: 'MENDESAK',
        status: 'DIPROSES',
      },
    ],
  });

  const mp = computeManpowerTotals(r1);
  assert.equal(mp.totalWorkers, 6);
  assert.equal(mp.totalManHours, 58);

  const kpi = summarizeDailyProgressMetrics([r1]);
  assert.equal(kpi.totalReports, 1);
  assert.equal(kpi.pendingApprovalCount, 0); // Berlaku langsung tanpa antrean persetujuan berantai
  assert.equal(kpi.openClientRequestsCount, 1);
  assert.equal(kpi.urgentClientRequestsCount, 1);
  assert.equal(kpi.zeroIncidentDays, 1);

  const openReqs = collectOpenClientRequests([r1]);
  assert.equal(openReqs.length, 1);
  assert.equal(openReqs[0].request.uraian_permohonan, 'Pengiriman kabel NYY');

  // Deduplikasi lintas hari: jika cr1 terbawa ke laporan berikutnya & disetujui, tidak terhitung ganda / menggantung
  const r2 = makeReport({
    id: 'r2',
    report_date: '2026-12-02',
    client_requests: [
      {
        id: 'cr1',
        kategori: 'MATERIAL_JATAH_KLIEN',
        uraian_permohonan: 'Pengiriman kabel NYY',
        prioritas: 'MENDESAK',
        status: 'DIPROSES',
      },
    ],
  });
  assert.equal(collectOpenClientRequests([r1, r2]).length, 1);
  assert.equal(summarizeDailyProgressMetrics([r1, r2]).openClientRequestsCount, 1);

  const r3Closed = makeReport({
    id: 'r3',
    report_date: '2026-12-03',
    client_requests: [
      {
        id: 'cr1',
        kategori: 'MATERIAL_JATAH_KLIEN',
        uraian_permohonan: 'Pengiriman kabel NYY',
        prioritas: 'MENDESAK',
        status: 'DISETUJUI',
      },
    ],
  });
  assert.equal(collectOpenClientRequests([r1, r2, r3Closed]).length, 0);
});

test('5. evaluateDailyReportRow menghasilkan Smart-Button tepat sesuai peran & tahap pengesahan', () => {
  const issued = makeReport({ status_dokumen: 'DITERBITKAN' });
  assert.equal(evaluateDailyReportRow(issued, 'Foreman').type, 'PERIKSA');
  assert.equal(evaluateDailyReportRow(issued, 'Viewer/Pengamat').type, 'DETAIL');

  const checked = makeReport({ status_dokumen: 'DIPERIKSA' });
  assert.equal(evaluateDailyReportRow(checked, 'Spv.').type, 'SETUJUI');

  const approved = makeReport({ status_dokumen: 'DISETUJUI' });
  assert.equal(evaluateDailyReportRow(approved, 'CEO/Direktur').type, 'SAHKAN');

  const finalDoc = makeReport({ status_dokumen: 'MENGETAHUI' });
  assert.equal(evaluateDailyReportRow(finalDoc, 'Viewer/Pengamat').type, 'AKUI_KLIEN');
  const ackDoc = makeReport({ status_dokumen: 'MENGETAHUI', client_acknowledged_by: 'Bapak Klien' });
  assert.equal(evaluateDailyReportRow(ackDoc, 'Viewer/Pengamat').type, 'UNDUH_PDF');
});

test('6. validateDailyProgressTransition menolak lompat tahap & peran tidak berwenang (anti-bypass)', () => {
  assert.equal(validateDailyProgressTransition('DITERBITKAN', 'MENGETAHUI', 'CEO/Direktur').ok, false);
  assert.equal(validateDailyProgressTransition('DITERBITKAN', 'DIPERIKSA', 'Clerk').ok, false);
  assert.equal(validateDailyProgressTransition('DITERBITKAN', 'DIPERIKSA', 'Viewer/Pengamat').ok, false);
  assert.equal(validateDailyProgressTransition('DITERBITKAN', 'DIPERIKSA', 'Foreman').ok, true);
  assert.equal(validateDailyProgressTransition('DIPERIKSA', 'DISETUJUI', 'Spv.').ok, true);
  assert.equal(validateDailyProgressTransition('DISETUJUI', 'MENGETAHUI', 'CEO/Direktur').ok, true);
  assert.equal(validateDailyProgressTransition('MENGETAHUI', 'DIPERIKSA', 'Foreman').ok, false);
});

test('7. Efek domino Gudang/BOQ: extractClientSuppliedShortageItems & checkClientRequestMaterialArrived', () => {
  const boqItems: ItemBarang[] = [
    {
      id: 'boq-1',
      kode_boq: 'I/E/14',
      nama_barang: 'Wall Angel Grid',
      kategori: 'Plafon',
      satuan: 'ea',
      qty_boq: 43,
      is_stock_item: true,
      has_stock_history: true,
      qty_tambahan_disetujui: 0,
      target_kebutuhan_total: 43,
      qty_masuk_total: 10,
      qty_keluar_total: 0,
      qty_pemenuhan_sisa: 43,
      progress_pemenuhan: 0,
      status_pemenuhan: 'Belum dipenuhi',
      harga_satuan: 0,
      stok_saat_ini: 10,
      stok_minimum: 0,
      status: 'Tersedia',
      keterangan: 'Disediakan oleh PT Klien Nusantara',
    },
  ];
  const shortages = extractClientSuppliedShortageItems(boqItems, [], 'PT Klien Nusantara');
  assert.equal(shortages.length, 1);
  assert.equal(shortages[0].sisaBelumTiba, 33);

  const arrived = checkClientRequestMaterialArrived('boq-1', '2026-12-01', [
    {
      id: 'm-arr-1',
      barang_id: 'boq-1',
      nama_barang: 'Wall Angel Grid',
      jenis: 'MASUK',
      jumlah: 33,
      satuan: 'ea',
      tujuan_keperluan: 'Drop klien',
      pic_penerima_penyerah: 'Budi',
      tanggal: '2026-12-02T09:00:00Z',
      stok_sebelum: 10,
      stok_sesudah: 43,
    },
  ]);
  assert.equal(arrived.arrived, true);
  assert.equal(arrived.totalQtyArrived, 33);
});

test('8. Siklus pinjam-kembali alat klien tetap terlacak aktif sampai DIKEMBALIKAN & siap ditarik ke Log Alat', () => {
  const activeLoan = {
    id: 'loan-1',
    kategori: 'PEMINJAMAN_ALAT' as const,
    uraian_permohonan: 'Forklift 3 Ton',
    prioritas: 'NORMAL' as const,
    status: 'DISETUJUI' as const,
    tanggal_rencana_kembali: '2026-12-03',
  };
  const returnedLoan = { ...activeLoan, id: 'loan-2', status: 'DIKEMBALIKAN' as const };

  assert.equal(getClientRequestStatusLabel(activeLoan), 'Sedang Dipinjam');
  assert.equal(isClientRequestStillOpen(activeLoan), true);
  assert.equal(isClientRequestStillOpen(returnedLoan), false);

  const loaned = collectActiveLoanedClientEquipment([
    makeReport({ client_requests: [activeLoan, returnedLoan] }),
  ]);
  assert.equal(loaned.length, 1);
  assert.equal(loaned[0].request.uraian_permohonan, 'Forklift 3 Ton');
});

test('9. Izin Kerja PTW / HSE Klien: status aktif vs kedaluwarsa & integrasi ke Tab K3', () => {
  const ptwActive = {
    id: 'ptw-1',
    kategori: 'IZIN_KERJA_PTW' as const,
    jenis_izin_ptw: 'Bekerja di Ketinggian (Atap / Perancah)',
    nomor_ptw: 'PTW-2026-019',
    uraian_permohonan: 'Pembongkaran atap bangunan lama',
    berlaku_sampai: '2026-12-05',
    prioritas: 'MENDESAK' as const,
    status: 'DISETUJUI' as const,
  };
  const ptwExpired = { ...ptwActive, id: 'ptw-2', uraian_permohonan: 'Pengelasan rangka', berlaku_sampai: '2026-11-28' };

  assert.equal(getClientRequestStatusLabel(ptwActive, '2026-12-01'), 'Izin PTW Aktif');
  assert.equal(getClientRequestStatusLabel(ptwExpired, '2026-12-01'), 'Izin PTW Kedaluwarsa');

  const permits = collectRelevantPtwPermits([makeReport({ client_requests: [ptwActive, ptwExpired] })], '2026-12-01');
  assert.equal(permits.length, 2);
  assert.equal(permits.find((p) => p.request.id === 'ptw-1')?.isExpired, false);
  assert.equal(permits.find((p) => p.request.id === 'ptw-2')?.isExpired, true);
});

test('10. deriveOverallStatusFromFacts menurunkan status otomatis dari fakta tanpa membebani Clerk', () => {
  assert.equal(
    deriveOverallStatusFromFacts({
      workItems: [],
      issuesLogs: [],
      hseStatus: 'NIHIL_KECELAKAAN',
      weatherLogs: [{ dampak: 'NORMAL' }],
    }),
    'LANCAR'
  );
  assert.equal(
    deriveOverallStatusFromFacts({
      workItems: [],
      issuesLogs: [{ kendala: 'Semen terlambat tiba' }],
      hseStatus: 'NIHIL_KECELAKAAN',
      weatherLogs: [{ dampak: 'NORMAL' }],
    }),
    'ADA_HAMBATAN'
  );
  assert.equal(
    deriveOverallStatusFromFacts({
      workItems: [],
      issuesLogs: [],
      hseStatus: 'INSIDEN',
      weatherLogs: [{ dampak: 'NORMAL' }],
    }),
    'KRITIS'
  );
});

test('11. extractDailyWeatherLogsForDate menarik otomatis catatan hujan per tanggal tanpa data Cerah palsu', () => {
  const emptyDay = extractDailyWeatherLogsForDate([], '2026-12-02');
  assert.equal(emptyDay.rainEventCount, 0);
  assert.equal(emptyDay.entries.length, 0);

  const rainyDay = extractDailyWeatherLogsForDate(
    [
      {
        id: 'w1',
        project_id: 'p1',
        log_date: '2026-12-02',
        started_at: '2026-12-02T00:05:00Z',
        ended_at: '2026-12-02T00:30:00Z',
        kondisi: 'HUJAN_DERAS',
        dampak: 'HENTI_KERJA',
        durasi_henti_menit: 25,
      },
    ],
    '2026-12-02'
  );
  assert.equal(rainyDay.rainEventCount, 1);
  assert.equal(rainyDay.totalStopMinutes, 25);
  assert.equal(rainyDay.entries[0].kondisi, 'HUJAN_DERAS');
});

test('12. getLocalDateIso & extractLocalDateFromIso akurat untuk tanggal lokal & ISO UTC', () => {
  const localMorning = new Date(2026, 11, 2, 6, 15, 0); // 2 Des 2026 06:15 lokal
  assert.equal(getLocalDateIso(localMorning), '2026-12-02');
  assert.equal(extractLocalDateFromIso('2026-12-02'), '2026-12-02');
  assert.equal(extractLocalDateFromIso(localMorning.toISOString()), '2026-12-02');
});

test('13. Sinkronisasi 2-arah Gudang (Barang Keluar) <-> Pos BOQ Kartu 1 tanpa potong stok ganda', () => {
  const boqItems: ItemBarang[] = [
    {
      id: 'boq-atap',
      kode_boq: 'I/H/6',
      nama_barang: 'Atap Spandek 0.35mm',
      kategori: 'Atap',
      satuan: 'lembar',
      qty_boq: 150,
      is_stock_item: true,
      has_stock_history: true,
      qty_tambahan_disetujui: 0,
      target_kebutuhan_total: 150,
      qty_masuk_total: 50,
      qty_keluar_total: 20,
      qty_pemenuhan_sisa: 130,
      progress_pemenuhan: 13,
      status_pemenuhan: 'Dalam pemenuhan',
      harga_satuan: 300000,
      stok_saat_ini: 30,
      stok_minimum: 5,
      status: 'Tersedia',
    },
    {
      id: 'boq-semen',
      kode_boq: 'I/B/3',
      nama_barang: 'Semen Portland',
      kategori: 'Struktur',
      satuan: 'sak',
      qty_boq: 100,
      is_stock_item: true,
      has_stock_history: true,
      qty_tambahan_disetujui: 0,
      target_kebutuhan_total: 100,
      qty_masuk_total: 40,
      qty_keluar_total: 0,
      qty_pemenuhan_sisa: 100,
      progress_pemenuhan: 0,
      status_pemenuhan: 'Belum dipenuhi',
      harga_satuan: 70000,
      stok_saat_ini: 40,
      stok_minimum: 5,
      status: 'Tersedia',
    },
  ];
  const mutations: MutasiBarang[] = [
    {
      id: 'out-1',
      barang_id: 'boq-atap',
      nama_barang: 'Atap Spandek 0.35mm',
      jenis: 'KELUAR',
      jumlah: 20,
      satuan: 'lembar',
      tujuan_keperluan: 'Pemasangan atap kantor',
      pic_penerima_penyerah: 'Mandor A',
      tanggal: '2026-12-02T09:00:00Z',
      stok_sebelum: 50,
      stok_sesudah: 30,
    },
    {
      id: 'm-nonboq',
      barang_id: 'boq-semen',
      nama_barang: 'Semen PCC 50kg',
      jenis: 'KELUAR',
      is_non_boq: true,
      jumlah: 5,
      satuan: 'sak',
      tujuan_keperluan: 'Pekerjaan tambah non-BOQ',
      pic_penerima_penyerah: 'Mandor B',
      tanggal: '2026-12-02T10:00:00Z',
      stok_sebelum: 40,
      stok_sesudah: 35,
    },
  ];

  // Arah 1: Gudang -> Laporan Harian (mutasi Non-BOQ tidak boleh bocor ke saran pos BOQ)
  const suggestions = extractDailyOutgoingWorkSuggestions(mutations, boqItems, '2026-12-02');
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].kodeBoq, 'I/H/6');
  assert.equal(suggestions[0].totalQtyKeluar, 20);

  // Arah 2: Laporan Harian -> Gudang
  const synced = checkBoqWarehouseSyncForDate('boq-atap', '2026-12-02', mutations, boqItems);
  assert.equal(synced?.status, 'SINKRON');
  assert.equal(synced?.qtyKeluarHariIni, 20);

  const notYetOut = checkBoqWarehouseSyncForDate('boq-semen', '2026-12-02', mutations, boqItems);
  assert.equal(notYetOut?.status, 'BELUM_KELUAR_GUDANG');
  assert.equal(notYetOut?.stokSaatIni, 40);

  // Multi-BOQ dalam 1 kegiatan (mis. Atap + Semen sekaligus)
  const multi = summarizeMultiBoqWarehouseSync(['boq-atap', 'boq-semen'], '2026-12-02', mutations, boqItems);
  assert.equal(multi?.totalLinked, 2);
  assert.equal(multi?.syncedCount, 1);
  assert.equal(multi?.notYetOutCount, 1);
});

test('14. getDailyReportStatusDisplay menampilkan pihak yang ditunggu secara jelas di setiap tahap', () => {
  const issued = getDailyReportStatusDisplay('DITERBITKAN');
  assert.match(issued.label, /Menunggu Diperiksa/);
  assert.equal(issued.waitingRole, 'Foreman / Supervisor');

  const checked = getDailyReportStatusDisplay('DIPERIKSA');
  assert.match(checked.label, /Menunggu Disetujui/);
  assert.equal(checked.waitingRole, 'Dept. Manager');

  const approved = getDailyReportStatusDisplay('DISETUJUI');
  assert.match(approved.label, /Menunggu TTE/);
  assert.equal(approved.waitingRole, 'PM / KTT');

  const final = getDailyReportStatusDisplay('MENGETAHUI');
  assert.equal(final.label, 'Disahkan (TTE)');
  assert.equal(final.waitingRole, null);

  const cancelled = getDailyReportStatusDisplay('BATAL');
  assert.equal(cancelled.label, 'Dibatalkan');
  assert.equal(cancelled.waitingRole, null);
});

test('15. getDirectDailyReportBadge menampilkan status berlaku langsung, koreksi atasan, dan kesepakatan/estimasi klien', () => {
  const fresh = makeReport({ status_dokumen: 'DITERBITKAN' });
  assert.equal(getDirectDailyReportBadge(fresh, 'PT IMK').label, 'Aktif · Berlaku Langsung');

  const corrected = makeReport({
    review_meta: {
      author_role: 'Clerk',
      author_rank: 1,
      corrected_by_role: 'Spv.',
      corrected_by_rank: 3,
      correction_note: 'Penyesuaian volume pasangan batako',
    },
  });
  const corrBadge = getDirectDailyReportBadge(corrected, 'PT IMK');
  assert.equal(corrBadge.label, 'Aktif · Dikoreksi Spv.');
  assert.equal(corrBadge.subHint, 'Penyesuaian volume pasangan batako');

  const agreed = makeReport({
    review_meta: {
      client_review_status: 'SEPAKAT',
    },
    client_acknowledged_by: 'Bpk. Hendra (PT IMK)',
  });
  assert.equal(getDirectDailyReportBadge(agreed, 'PT IMK').label, 'Disepakati PT IMK');

  const disputed = makeReport({
    review_meta: {
      client_review_status: 'BEDA_PANDANG',
      client_estimated_cum_pct: 22.5,
      client_review_note: 'Finishing plesteran sisi timur belum selesai',
    },
  });
  const dispBadge = getDirectDailyReportBadge(disputed, 'PT IMK');
  assert.equal(dispBadge.label, 'Catatan PT IMK (22.5%)');
  assert.equal(dispBadge.subHint, 'Finishing plesteran sisi timur belum selesai');
});
