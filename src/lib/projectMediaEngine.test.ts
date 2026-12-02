import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MEDIA_LIMITS,
  computeProjectMediaQuota,
  detectMediaTypeFromFile,
  formatBytesCompact,
  groupMediaIntoDailyReels,
  validateMediaFileForUpload,
} from './projectMediaEngine';
import type { DailyProgressReport, ProjectMediaAsset, ProjectWeatherLog } from '../types';

test('detectMediaTypeFromFile & validateMediaFileForUpload enforce strict free-tier limits', () => {
  assert.equal(detectMediaTypeFromFile({ type: 'image/jpeg', name: 'foto.jpg' }), 'PHOTO');
  assert.equal(detectMediaTypeFromFile({ type: 'application/pdf', name: 'ba.pdf' }), 'PDF');
  assert.equal(detectMediaTypeFromFile({ type: 'video/webm', name: 'klip.webm' }), 'VIDEO');
  assert.equal(detectMediaTypeFromFile({ type: 'application/zip', name: 'arsip.zip' }), null);

  // Video terlalu besar (> 1.5 MB) ditolak
  const bigVideo = validateMediaFileForUpload({ size: 2.5 * 1024 * 1024, type: 'video/mp4', name: 'hd.mp4' }, 10);
  assert.equal(bigVideo.valid, false);

  // Video terlalu lama (> 15 detik) ditolak
  const longVideo = validateMediaFileForUpload({ size: 800 * 1024, type: 'video/webm', name: 'lama.webm' }, 25);
  assert.equal(longVideo.valid, false);

  // Video mikro valid (<= 1.5 MB & <= 15 dtk) diterima
  const okVideo = validateMediaFileForUpload({ size: 950 * 1024, type: 'video/webm', name: 'mikro.webm' }, 12);
  assert.equal(okVideo.valid, true);
  assert.equal(okVideo.mediaType, 'VIDEO');

  // PDF > 3 MB ditolak, <= 3 MB diterima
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
      media_url: 'https://example.com/1.jpg',
      file_size_bytes: 120 * 1024,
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
      media_url: 'https://example.com/2.webm',
      file_size_bytes: 900 * 1024,
      duration_sec: 12,
      caption: 'Timelapse cor',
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

test('groupMediaIntoDailyReels orders videos/photos before PDFs and enriches with Kurva S & rain context', () => {
  const assets: ProjectMediaAsset[] = [
    {
      id: 'p1',
      project_id: 'prj',
      media_date: '2026-12-03',
      media_type: 'PDF',
      media_url: 'https://example.com/ba.pdf',
      file_size_bytes: 500000,
      caption: 'Berita Acara',
      visibility: 'PROJECT_ONLY',
      likes_count: 0,
      client_notes: [],
    },
    {
      id: 'v1',
      project_id: 'prj',
      media_date: '2026-12-03',
      media_type: 'VIDEO',
      media_url: 'https://example.com/klip.webm',
      file_size_bytes: 800000,
      duration_sec: 10,
      caption: 'Klip pengecoran',
      visibility: 'PROJECT_ONLY',
      likes_count: 3,
      client_notes: [{ id: 'c1', author_name: 'Klien', role: 'Viewer/Pengamat', text: 'Bagus!', created_at: '2026-12-03T10:00:00Z' }],
    },
  ];
  const reports: DailyProgressReport[] = [
    {
      id: 'r1',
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
      status_dokumen: 'DITERBITKAN',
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

  const reels = groupMediaIntoDailyReels(assets, reports, weather);
  assert.equal(reels.length, 1);
  assert.equal(reels[0].coverItem.media_type, 'VIDEO');
  assert.equal(reels[0].totalLikes, 3);
  assert.equal(reels[0].totalComments, 1);
  assert.equal(reels[0].plannedCumPct, 15.66);
  assert.equal(reels[0].actualCumPct, 16.2);
  assert.equal(reels[0].rainDelayMinutes, 45);
});
