import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MEDIA_LIMITS,
  buildWhatsAppShareText,
  computeProjectMediaQuota,
  detectMediaTypeFromFile,
  formatBytesCompact,
  formatRelativeTimeId,
  formatTaggedPeopleSummary,
  groupMediaIntoDailyReels,
  groupMediaIntoFeedPosts,
  validateMediaFileForUpload,
} from './projectMediaEngine';
import type { DailyProgressReport, ProjectMediaAsset, ProjectWeatherLog } from '../types';

test('detectMediaTypeFromFile & validateMediaFileForUpload enforce strict free-tier limits', () => {
  assert.equal(detectMediaTypeFromFile({ type: 'image/jpeg', name: 'foto.jpg' }), 'PHOTO');
  assert.equal(detectMediaTypeFromFile({ type: 'application/pdf', name: 'ba.pdf' }), 'PDF');
  assert.equal(detectMediaTypeFromFile({ type: 'video/webm', name: 'klip.webm' }), 'VIDEO');
  assert.equal(detectMediaTypeFromFile({ type: 'application/zip', name: 'arsip.zip' }), null);

  // Batas akhir cloud 3 MB & durasi 10 detik
  assert.equal(validateMediaFileForUpload({ size: 4 * 1024 * 1024, type: 'video/mp4', name: 'hd.mp4' }, 8).valid, false);
  assert.equal(validateMediaFileForUpload({ size: 800 * 1024, type: 'video/webm', name: 'lama.webm' }, 15).valid, false);

  const okVideo = validateMediaFileForUpload({ size: 2.5 * 1024 * 1024, type: 'video/mp4', name: 'pendek.mp4' }, 9);
  assert.equal(okVideo.valid, true);
  assert.equal(okVideo.mediaType, 'VIDEO');
  assert.equal(okVideo.needsCompression, false);
  assert.equal(okVideo.needsTrim, false);

  // Mode Hibrida Galeri: video 36 detik (12 MB) -> valid + needsTrim: true + needsCompression: true
  const trimCandidate = validateMediaFileForUpload(
    { size: 12 * 1024 * 1024, type: 'video/quicktime', name: 'kamera_hp_36s.mov' },
    36,
    { allowAutoCompress: true }
  );
  assert.equal(trimCandidate.valid, true);
  assert.equal(trimCandidate.mediaType, 'VIDEO');
  assert.equal(trimCandidate.needsTrim, true);
  assert.equal(trimCandidate.needsCompression, true);

  // > 60 MB mentah -> ditolak
  const tooBigRaw = validateMediaFileForUpload(
    { size: 65 * 1024 * 1024, type: 'video/mp4', name: 'terlalu_besar.mp4' },
    36,
    { allowAutoCompress: true }
  );
  assert.equal(tooBigRaw.valid, false);

  assert.equal(validateMediaFileForUpload({ size: 4 * 1024 * 1024, type: 'application/pdf', name: 'besar.pdf' }).valid, false);
  assert.equal(validateMediaFileForUpload({ size: 1.2 * 1024 * 1024, type: 'application/pdf', name: 'ptw.pdf' }).valid, true);
});

test('computeProjectMediaQuota summarizes usage and warning states accurately', () => {
  const assets: ProjectMediaAsset[] = [
    {
      id: 'a1',
      project_id: 'p1',
      media_date: '2026-12-03',
      media_type: 'PHOTO',
      reel_channel: 'RESMI',
      share_with_client: true,
      media_url: 'https://example.com/1.webp',
      file_size_bytes: 90 * 1024,
      caption: 'Cor pondasi',
      visibility: 'PROJECT_ONLY',
      likes_count: 2,
      client_notes: [],
    },
    {
      id: 'a2',
      project_id: 'p1',
      media_date: '2026-12-03',
      media_type: 'VIDEO',
      reel_channel: 'KOORDINASI',
      share_with_client: false,
      media_url: 'https://example.com/2.webm',
      file_size_bytes: 900 * 1024,
      duration_sec: 12,
      caption: 'Cek bekisting',
      visibility: 'PROJECT_ONLY',
      likes_count: 1,
      client_notes: [],
    },
  ];
  const q = computeProjectMediaQuota(assets, MEDIA_LIMITS.FREE_TIER_PROJECT_QUOTA_BYTES);
  assert.equal(q.photoCount, 1);
  assert.equal(q.videoCount, 1);
  assert.equal(q.pdfCount, 0);
  assert.equal(q.isNearLimit, false);
  assert.equal(formatBytesCompact(1024 * 1024), '1.00 MB');
});

test('groupMediaIntoDailyReels separates RESMI vs KOORDINASI, hides internal KOORDINASI from Client, and tracks feedback/read receipts', () => {
  const assets: ProjectMediaAsset[] = [
    {
      id: 'k1',
      project_id: 'prj',
      media_date: '2026-12-03',
      media_type: 'PHOTO',
      reel_channel: 'KOORDINASI',
      share_with_client: false,
      media_url: 'https://example.com/internal.webp',
      file_size_bytes: 80000,
      caption: 'Koordinasi internal tim besi',
      visibility: 'PROJECT_ONLY',
      likes_count: 1,
      client_notes: [],
    },
    {
      id: 'r1',
      project_id: 'prj',
      media_date: '2026-12-03',
      media_type: 'VIDEO',
      reel_channel: 'RESMI',
      share_with_client: true,
      media_url: 'https://example.com/klip.webm',
      file_size_bytes: 800000,
      duration_sec: 10,
      caption: 'Klip pengecoran resmi',
      visibility: 'PROJECT_ONLY',
      likes_count: 3,
      client_viewed_at: '2026-12-03T11:00:00Z',
      client_viewed_by: 'Pengawas Klien',
      client_notes: [
        {
          id: 'c1',
          author_name: 'Klien',
          role: 'Viewer/Pengamat',
          text: 'Mohon rapikan pinggir bekisting',
          is_client_special: true,
          feedback_tag: 'PERBAIKAN',
          created_at: '2026-12-03T10:00:00Z',
        },
      ],
    },
  ];
  const reports: DailyProgressReport[] = [
    {
      id: 'rep1',
      project_id: 'prj',
      report_date: '2026-12-03',
      report_no: 'LPH-001',
      overall_status: 'LANCAR',
      executive_summary: 'OK',
      work_items: [],
      manpower_logs: [],
      equipment_logs: [],
      issues_logs: [],
      hse_data: {} as DailyProgressReport['hse_data'],
      weather_logs: [],
      next_day_plan: [],
      photo_attachments: [],
      client_requests: [],
      planned_cum_pct: 15.66,
      actual_cum_pct: 16.2,
      status_dokumen: 'DISETUJUI',
    },
  ];
  const weather: ProjectWeatherLog[] = [
    {
      id: 'w1',
      project_id: 'prj',
      log_date: '2026-12-03',
      started_at: '2026-12-03T08:00:00Z',
      ended_at: '2026-12-03T08:45:00Z',
      kondisi: 'HUJAN_DERAS',
      dampak: 'HENTI_KERJA',
      durasi_henti_menit: 45,
    },
  ];

  // Kontraktor melihat 2 kanal (RESMI dulu, lalu KOORDINASI)
  const contractorReels = groupMediaIntoDailyReels(assets, reports, weather, { isClientViewer: false });
  assert.equal(contractorReels.length, 2);
  assert.equal(contractorReels[0].channel, 'RESMI');
  assert.equal(contractorReels[0].reportStatus, 'Aktif · Berlaku Langsung');
  assert.equal(contractorReels[0].clientSpecialCount, 1);
  assert.equal(contractorReels[0].viewedByClient, true);
  assert.equal(contractorReels[1].channel, 'KOORDINASI');

  // Klien HANYA melihat Reel RESMI (KOORDINASI internal disembunyikan)
  const clientReels = groupMediaIntoDailyReels(assets, reports, weather, { isClientViewer: true });
  assert.equal(clientReels.length, 1);
  assert.equal(clientReels[0].channel, 'RESMI');

  const waText = buildWhatsAppShareText(clientReels[0], assets[1], 'Proyek Uji');
  assert.ok(waText.includes('Reel Progres Resmi'));
  assert.ok(waText.includes('Proyek Cair'));
  assert.ok(waText.includes('16.2%'));
});

test('groupMediaIntoFeedPosts combines batch uploads into 1 Facebook collage post and links to Daily Progress Report', () => {
  const batchAssets: ProjectMediaAsset[] = [
    {
      id: 'p1',
      project_id: 'prj',
      media_date: '2026-12-03',
      media_type: 'PHOTO',
      reel_channel: 'RESMI',
      share_with_client: true,
      post_group_id: 'batch-1',
      media_url: 'https://example.com/1.webp',
      file_size_bytes: 80000,
      caption: 'Pengecoran selesai',
      visibility: 'PROJECT_ONLY',
      likes_count: 1,
      client_notes: [],
    },
    {
      id: 'p2',
      project_id: 'prj',
      media_date: '2026-12-03',
      media_type: 'PHOTO',
      reel_channel: 'RESMI',
      share_with_client: true,
      post_group_id: 'batch-1',
      media_url: 'https://example.com/2.webp',
      file_size_bytes: 75000,
      caption: 'Foto sudut 2',
      visibility: 'PROJECT_ONLY',
      likes_count: 0,
      client_notes: [],
    },
  ];
  const reports: DailyProgressReport[] = [
    {
      id: 'rep-03',
      project_id: 'prj',
      report_date: '2026-12-03',
      report_no: 'LPH-20261203-01',
      overall_status: 'LANCAR',
      executive_summary: 'OK',
      work_items: [],
      manpower_logs: [],
      equipment_logs: [],
      issues_logs: [],
      hse_data: {} as DailyProgressReport['hse_data'],
      weather_logs: [],
      next_day_plan: [],
      photo_attachments: [],
      client_requests: [],
      planned_cum_pct: 18.0,
      actual_cum_pct: 19.5,
      status_dokumen: 'DITERBITKAN',
    },
  ];

  const posts = groupMediaIntoFeedPosts(batchAssets, reports, [], { isClientViewer: true });
  assert.equal(posts.length, 1);
  assert.equal(posts[0].photos.length, 2);
  assert.equal(posts[0].linkedReportId, 'rep-03');
  assert.equal(posts[0].reportNo, 'LPH-20261203-01');
  assert.equal(posts[0].actualCumPct, 19.5);
});

test('Facebook-style TEXT status, Merasa..., and Bersama... work cleanly without breaking visual Reels', () => {
  assert.equal(formatTaggedPeopleSummary(['Pak Budi']), 'Pak Budi');
  assert.equal(formatTaggedPeopleSummary(['Pak Budi', 'Tim Sipil']), 'Pak Budi dan Tim Sipil');
  assert.equal(formatTaggedPeopleSummary(['Pak Budi', 'Tim Sipil', 'Klien']), 'Pak Budi dan 2 lainnya');
  assert.equal(formatRelativeTimeId(new Date().toISOString()), 'Baru saja');

  const statusAsset: ProjectMediaAsset = {
    id: 'txt-1',
    project_id: 'prj',
    media_date: '2026-12-03',
    media_type: 'TEXT',
    reel_channel: 'KOORDINASI',
    share_with_client: false,
    media_url: '',
    file_size_bytes: 0,
    caption: 'Briefing pagi sebelum pengecoran kontainer kiri.',
    feeling_activity: 'merasa Semangat 🔥',
    tagged_people: ['Pak Budi', 'Tim Sipil', 'Mandor Agus'],
    visibility: 'PROJECT_ONLY',
    likes_count: 0,
    client_notes: [],
  };

  // Status teks tampil di Feed dengan metadata lengkap
  const feed = groupMediaIntoFeedPosts([statusAsset], [], [], { isClientViewer: false });
  assert.equal(feed.length, 1);
  assert.equal(feed[0].isTextOnly, true);
  assert.equal(feed[0].feelingActivity, 'merasa Semangat 🔥');
  assert.deepEqual(feed[0].taggedPeople, ['Pak Budi', 'Tim Sipil', 'Mandor Agus']);

  // Status teks tidak masuk ke Reel visual fullscreen
  const reels = groupMediaIntoDailyReels([statusAsset], [], [], { isClientViewer: false });
  assert.equal(reels.length, 0);
});
