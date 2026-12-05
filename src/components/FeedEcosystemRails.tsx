import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BadgePercent,
  Briefcase,
  Building2,
  CheckCircle2,
  ExternalLink,
  HardHat,
  Megaphone,
  Package,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
  Wrench,
  X,
} from 'lucide-react';
import type {
  B2bPartnerCategory,
  B2bPartnerPlacement,
  P2pListingType,
  P2pResourceListing,
} from '../types';
import type { LookAheadMaterialAlert } from '../lib/scheduleEngine';
import type { MediaQuotaSummary } from '../lib/projectMediaEngine';
import { getSupabaseClient } from '../lib/supabase';

export interface EcosystemRailsData {
  placements: B2bPartnerPlacement[];
  p2pListings: P2pResourceListing[];
  loading: boolean;
  refresh: () => Promise<void>;
}

const B2B_CATEGORY_LABEL: Record<B2bPartnerCategory, string> = {
  MATERIAL: 'Supplier Material',
  ALAT_BERAT: 'Sewa Alat Berat',
  ASURANSI: 'Asuransi Proyek',
  PEMBIAYAAN: 'Pembiayaan / SCF',
  JASA_SUBKON: 'Jasa Subkon',
  LAINNYA: 'Mitra Proyek',
};

const P2P_TYPE_LABEL: Record<P2pListingType, string> = {
  SEWA_ALAT: 'Sewa Alat Idle',
  JASA_SUBKON: 'Tim / Jasa Subkon',
  SURPLUS_MATERIAL: 'Surplus Material',
};

function normalizeWaNumber(raw: string): string {
  const digits = (raw || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

export function useFeedEcosystemData(enabled: boolean): EcosystemRailsData {
  const [placements, setPlacements] = useState<B2bPartnerPlacement[]>([]);
  const [p2pListings, setP2pListings] = useState<P2pResourceListing[]>([]);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    const client = getSupabaseClient();
    if (!client) return;
    setLoading(true);
    try {
      const [b2bRes, p2pRes] = await Promise.all([
        client
          .from('b2b_partner_placements')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(12),
        client
          .from('p2p_resource_listings')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(12),
      ]);
      if (!b2bRes.error && Array.isArray(b2bRes.data)) {
        setPlacements(b2bRes.data as B2bPartnerPlacement[]);
      }
      if (!p2pRes.error && Array.isArray(p2pRes.data)) {
        setP2pListings(p2pRes.data as P2pResourceListing[]);
      }
    } finally {
      setLoading(false);
    }
  }, [enabled]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { placements, p2pListings, loading, refresh };
}

interface FeedLeftRailProps {
  projectName: string;
  contractorName: string;
  workspaceId?: string | null;
  currentUserId: string;
  isClientViewer: boolean;
  plannedCumPct?: number | null;
  actualCumPct?: number | null;
  reportCount: number;
  officialPostCount: number;
  quota: MediaQuotaSummary;
  lookAheadAlerts: LookAheadMaterialAlert[];
  p2pListings: P2pResourceListing[];
  onRefreshEcosystem: () => Promise<void>;
  onOpenScheduleTab?: () => void;
  onOpenProcurement?: () => void;
  onNotify: (type: 'ok' | 'err', message: string) => void;
}

export const FeedLeftRail: React.FC<FeedLeftRailProps> = ({
  projectName,
  contractorName,
  workspaceId,
  currentUserId,
  isClientViewer,
  plannedCumPct,
  actualCumPct,
  reportCount,
  officialPostCount,
  quota,
  lookAheadAlerts,
  p2pListings,
  onRefreshEcosystem,
  onOpenScheduleTab,
  onOpenProcurement,
  onNotify,
}) => {
  const [p2pModalOpen, setP2pModalOpen] = useState(false);
  const [qaStep, setQaStep] = useState<1 | 2>(1);
  const [listingType, setListingType] = useState<P2pListingType>('SEWA_ALAT');
  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('');
  const [rateLabel, setRateLabel] = useState('');
  const [contactWa, setContactWa] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const hasCurve = typeof actualCumPct === 'number' && typeof plannedCumPct === 'number';
  const deviation = hasCurve ? Number((actualCumPct! - plannedCumPct!).toFixed(1)) : null;
  const activeP2p = p2pListings.filter((l) => l.is_active);

  const resetP2pModal = () => {
    setQaStep(1);
    setListingType('SEWA_ALAT');
    setTitle('');
    setLocation('');
    setRateLabel('');
    setContactWa('');
    setNotes('');
    setP2pModalOpen(false);
  };

  const handleSubmitP2p = async (e: React.FormEvent) => {
    e.preventDefault();
    if (qaStep < 2) return;
    const client = getSupabaseClient();
    if (!client) {
      onNotify('err', 'Koneksi Supabase belum aktif.');
      return;
    }
    if (!title.trim() || !location.trim() || !normalizeWaNumber(contactWa)) {
      onNotify('err', 'Lengkapi judul, lokasi, dan nomor WhatsApp aktif.');
      return;
    }
    setSaving(true);
    const { error } = await client.from('p2p_resource_listings').insert({
      workspace_id: workspaceId || null,
      contractor_name: contractorName || 'Kontraktor',
      listing_type: listingType,
      title: title.trim(),
      location: location.trim(),
      rate_label: rateLabel.trim() || 'Nego',
      contact_whatsapp: normalizeWaNumber(contactWa),
      notes: notes.trim() || null,
      is_active: true,
      created_by: currentUserId || null,
    });
    setSaving(false);
    if (error) {
      onNotify('err', error.message || 'Gagal memasang penawaran P2P.');
      return;
    }
    await onRefreshEcosystem();
    resetP2pModal();
    onNotify('ok', 'Penawaran P2P berhasil ditayangkan ke jaringan kontraktor Proyek Cair.');
  };

  const handleDeleteP2p = async (id: string) => {
    const client = getSupabaseClient();
    if (!client) return;
    const { error } = await client.from('p2p_resource_listings').delete().eq('id', id);
    if (error) {
      onNotify('err', error.message || 'Gagal menghapus penawaran.');
      return;
    }
    await onRefreshEcosystem();
    onNotify('ok', 'Penawaran P2P dihapus.');
  };

  const handleContactP2p = (item: P2pResourceListing) => {
    const client = getSupabaseClient();
    if (client) {
      void (async () => {
        try {
          await client.rpc('track_b2b_interaction', { p_kind: 'P2P_INQUIRY', p_target_id: item.id });
        } catch {}
      })();
    }
    const wa = normalizeWaNumber(item.contact_whatsapp);
    const msg = `Halo ${item.contractor_name}, saya tertarik dengan penawaran *${item.title}* (${item.rate_label || 'Nego'}) di Bursa P2P Proyek Cair untuk proyek *${projectName}*.`;
    window.open(`https://wa.me/${wa}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="space-y-3.5">
      {/* 1. Ringkasan Proyek & Kurva "S" Mini */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
            <TrendingUp className="h-3.5 w-3.5 text-emerald-500" />
            Ringkasan Proyek
          </span>
          {deviation !== null && (
            <span
              className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold ${
                deviation >= 0
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
              }`}
            >
              {deviation >= 0 ? `+${deviation}%` : `${deviation}%`}
            </span>
          )}
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-slate-50 p-2 dark:bg-slate-800/60">
            <div className="text-[10px] text-slate-500">Realisasi Fisik</div>
            <div className="mt-0.5 font-mono text-sm font-extrabold text-emerald-600 dark:text-emerald-400">
              {typeof actualCumPct === 'number' ? `${actualCumPct.toFixed(1)}%` : '—'}
            </div>
          </div>
          <div className="rounded-xl bg-slate-50 p-2 dark:bg-slate-800/60">
            <div className="text-[10px] text-slate-500">Rencana Kurva S</div>
            <div className="mt-0.5 font-mono text-sm font-extrabold text-blue-600 dark:text-blue-400">
              {typeof plannedCumPct === 'number' ? `${plannedCumPct.toFixed(1)}%` : '—'}
            </div>
          </div>
        </div>

        <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span>{reportCount} laporan · {officialPostCount} pos resmi</span>
          <span>{quota.usedPct}% kuota</span>
        </div>

        {onOpenScheduleTab && (
          <button
            type="button"
            onClick={onOpenScheduleTab}
            className="mt-2.5 flex w-full items-center justify-between rounded-xl border border-slate-200 px-3 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <span>Buka Jadwal & Kurva "S"</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* 2. Radar Kebutuhan Material 2 Minggu ke Depan (Khusus Kontraktor) */}
      {!isClientViewer && (
        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
              <Package className="h-3.5 w-3.5 text-amber-500" />
              Radar Material 2 Minggu
            </span>
            {lookAheadAlerts.length > 0 && (
              <span className="rounded-full bg-amber-500 px-1.5 py-0.2 text-[10px] font-extrabold text-white">
                {lookAheadAlerts.length}
              </span>
            )}
          </div>

          {lookAheadAlerts.length === 0 ? (
            <p className="mt-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              {onOpenProcurement
                ? 'Kebutuhan material 2 minggu ke depan terpantau aman atau sudah diproses di gudang/PO.'
                : 'Kebutuhan material 2 minggu ke depan terpantau aman atau sudah tersedia di gudang proyek.'}
            </p>
          ) : (
            <div className="mt-2 space-y-1.5">
              {lookAheadAlerts.slice(0, 3).map((al) => (
                <div
                  key={`${al.wbsCode}-${al.startWeek}`}
                  className="rounded-xl border border-amber-200/80 bg-amber-50/50 px-2.5 py-1.5 text-[11px] dark:border-amber-900/50 dark:bg-amber-950/20"
                >
                  <div className="flex items-center gap-1 font-bold text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    <span className="truncate">{al.wbsName}</span>
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-600 dark:text-slate-400">
                    {al.wbsCode} · M{al.startWeek} ·{' '}
                    {onOpenProcurement
                      ? `${al.missingItemCount} item belum PO`
                      : `${al.missingItemCount} item belum masuk gudang`}
                  </div>
                </div>
              ))}
            </div>
          )}

          {onOpenProcurement && (
            <button
              type="button"
              onClick={onOpenProcurement}
              className="mt-2.5 flex w-full items-center justify-between rounded-xl bg-amber-50 px-3 py-1.5 text-[11px] font-bold text-amber-800 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-950/70"
            >
              <span>Kelola Pengadaan & PO</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* 3. Bursa Alat Idle & Subkon P2P Antar-Kontraktor (Sumber Pemasukan Kontraktor) */}
      {!isClientViewer && (
        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
              <Wrench className="h-3.5 w-3.5 text-blue-500" />
              Bursa P2P Kontraktor
            </span>
            <button
              type="button"
              onClick={() => setP2pModalOpen(true)}
              className="inline-flex items-center gap-0.5 rounded-lg bg-blue-600 px-2 py-1 text-[10px] font-bold text-white hover:bg-blue-700"
            >
              <Plus className="h-3 w-3" />
              <span>Tawarkan</span>
            </button>
          </div>
          <p className="mt-1 text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">
            Sewakan alat idle, tawarkan tim subkon, atau surplus material ke sesama kontraktor Proyek Cair.
          </p>

          {activeP2p.length === 0 ? (
            <button
              type="button"
              onClick={() => setP2pModalOpen(true)}
              className="mt-2.5 w-full rounded-xl border border-dashed border-blue-300 bg-blue-50/40 px-3 py-2.5 text-left text-[11px] font-semibold text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:bg-blue-950/20 dark:text-blue-300"
            >
              Punya genset, scaffolding, atau tim nganggur? Pasang gratis untuk tambah pemasukan →
            </button>
          ) : (
            <div className="mt-2.5 space-y-2">
              {activeP2p.slice(0, 4).map((item) => {
                const isMine = Boolean(currentUserId && item.created_by === currentUserId);
                return (
                  <div
                    key={item.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-[11px] dark:border-slate-800 dark:bg-slate-800/50"
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <span className="rounded bg-blue-100 px-1.5 py-0.2 text-[9px] font-extrabold text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                        {P2P_TYPE_LABEL[item.listing_type]}
                      </span>
                      {isMine && (
                        <button
                          type="button"
                          onClick={() => handleDeleteP2p(item.id)}
                          className="text-slate-400 hover:text-rose-600"
                          title="Hapus penawaran Anda"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                    <div className="mt-1 font-bold text-slate-900 dark:text-white">{item.title}</div>
                    <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                      {item.contractor_name} · {item.location}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                        {item.rate_label || 'Nego'}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleContactP2p(item)}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-emerald-700"
                      >
                        <span>Hubungi WA</span>
                        <ExternalLink className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Modal QA Cards 2-Langkah: Pasang Penawaran P2P Kontraktor */}
      {p2pModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Pasang Penawaran Bursa P2P
                </h4>
                <p className="text-[11px] text-slate-500">
                  Kartu {qaStep} dari 2 — {qaStep === 1 ? 'Jenis & Detail Penawaran' : 'Tarif & Kontak WA'}
                </p>
              </div>
              <button
                type="button"
                onClick={resetP2pModal}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitP2p} className="space-y-3.5 p-5">
              {qaStep === 1 ? (
                <>
                  <div>
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
                      Apa yang ingin Anda tawarkan?
                    </label>
                    <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                      {(['SEWA_ALAT', 'JASA_SUBKON', 'SURPLUS_MATERIAL'] as P2pListingType[]).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setListingType(t)}
                          className={`rounded-xl border px-2 py-2 text-[11px] font-bold ${
                            listingType === t
                              ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
                              : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {P2P_TYPE_LABEL[t]}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Judul Penawaran
                    </label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="Mis. Sewa Scaffolding 50 Set / Genset 30 kVA"
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Kota / Lokasi Proyek
                    </label>
                    <input
                      type="text"
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      placeholder="Mis. Balikpapan / Jakarta Selatan / Surabaya"
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Tarif / Harga Perkiraan
                    </label>
                    <input
                      type="text"
                      value={rateLabel}
                      onChange={(e) => setRateLabel(e.target.value)}
                      placeholder="Mis. Rp 450.000 / hari atau Nego"
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Nomor WhatsApp PIC
                    </label>
                    <input
                      type="tel"
                      value={contactWa}
                      onChange={(e) => setContactWa(e.target.value)}
                      placeholder="Mis. 0812xxxxxxxx"
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Catatan Singkat (Opsional)
                    </label>
                    <textarea
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Kondisi alat, minimal sewa, atau jadwal tersedia..."
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                </>
              )}

              <div className="flex items-center justify-between border-t border-slate-200 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => (qaStep === 1 ? resetP2pModal() : setQaStep(1))}
                  className="rounded-xl border border-slate-300 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-300"
                >
                  {qaStep === 1 ? 'Batal' : 'Kembali'}
                </button>
                {qaStep === 1 ? (
                  <button
                    type="button"
                    disabled={!title.trim() || !location.trim()}
                    onClick={() => setQaStep(2)}
                    className="rounded-xl bg-blue-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-40"
                  >
                    Lanjut →
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={saving || !normalizeWaNumber(contactWa)}
                    className="rounded-xl bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-40"
                  >
                    {saving ? 'Menyimpan...' : 'Tayangkan Penawaran'}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

interface FeedRightRailProps {
  projectName: string;
  contractorName: string;
  workspaceId?: string | null;
  currentUserId: string;
  isClientViewer: boolean;
  placements: B2bPartnerPlacement[];
  onRefreshEcosystem: () => Promise<void>;
  onNotify: (type: 'ok' | 'err', message: string) => void;
}

export const FeedRightRail: React.FC<FeedRightRailProps> = ({
  projectName,
  contractorName,
  workspaceId,
  currentUserId,
  isClientViewer,
  placements,
  onRefreshEcosystem,
  onNotify,
}) => {
  const [partnerModalOpen, setPartnerModalOpen] = useState(false);
  const [qaStep, setQaStep] = useState<1 | 2>(1);
  const [companyName, setCompanyName] = useState('');
  const [category, setCategory] = useState<B2bPartnerCategory>('MATERIAL');
  const [headline, setHeadline] = useState('');
  const [description, setDescription] = useState('');
  const [promoBadge, setPromoBadge] = useState('');
  const [contactWa, setContactWa] = useState('');
  const [saving, setSaving] = useState(false);

  // Proteksi ketat POV Klien: hanya tampilkan Mitra yang bertarget CLIENT / BOTH
  const activePlacements = placements.filter((p) => {
    if (p.status !== 'ACTIVE') return false;
    if (isClientViewer) return p.target_pov === 'CLIENT' || p.target_pov === 'BOTH';
    return p.target_pov === 'CONTRACTOR' || p.target_pov === 'BOTH';
  });

  const myPendingPlacements = placements.filter(
    (p) => p.status === 'PENDING' && currentUserId && p.submitted_by === currentUserId
  );

  const resetPartnerModal = () => {
    setQaStep(1);
    setCompanyName('');
    setCategory('MATERIAL');
    setHeadline('');
    setDescription('');
    setPromoBadge('');
    setContactWa('');
    setPartnerModalOpen(false);
  };

  const handleSubmitPartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (qaStep < 2) return;
    const client = getSupabaseClient();
    if (!client) {
      onNotify('err', 'Koneksi Supabase belum aktif.');
      return;
    }
    if (!companyName.trim() || !headline.trim() || !normalizeWaNumber(contactWa)) {
      onNotify('err', 'Lengkapi nama perusahaan, judul penawaran, dan WhatsApp aktif.');
      return;
    }
    setSaving(true);
    const { error } = await client.from('b2b_partner_placements').insert({
      company_name: companyName.trim(),
      category,
      headline: headline.trim(),
      description: description.trim(),
      promo_badge: promoBadge.trim() || null,
      contact_whatsapp: normalizeWaNumber(contactWa),
      cta_label: 'Minta Penawaran',
      target_pov: 'CONTRACTOR',
      status: 'PENDING',
      submitted_by: currentUserId || null,
      submitted_workspace_id: workspaceId || null,
    });
    setSaving(false);
    if (error) {
      onNotify('err', error.message || 'Gagal mengirim pengajuan Mitra B2B.');
      return;
    }
    await onRefreshEcosystem();
    resetPartnerModal();
    onNotify('ok', 'Pengajuan Mitra B2B diterima & masuk antrean kurasi Proyek Cair.');
  };

  const handleLeadClick = (item: B2bPartnerPlacement) => {
    const client = getSupabaseClient();
    if (client) {
      void (async () => {
        try {
          await client.rpc('track_b2b_interaction', { p_kind: 'B2B_LEAD', p_target_id: item.id });
        } catch {}
      })();
    }
    const wa = normalizeWaNumber(item.contact_whatsapp);
    const msg = `Halo ${item.company_name}, saya melihat penawaran *${item.headline}* di ruang Mitra B2B Proyek Cair. Mohon info penawaran khusus untuk proyek *${projectName}*.`;
    window.open(`https://wa.me/${wa}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="space-y-3.5">
      {/* POV KLIEN: Info Resmi Proyek & Pelaksana (100% Bersih dari Iklan Grosir Kontraktor) */}
      {isClientViewer ? (
        <div className="rounded-2xl border border-emerald-200 bg-white p-3.5 shadow-2xs dark:border-emerald-900/50 dark:bg-slate-900">
          <div className="flex items-center gap-2 text-xs font-bold text-emerald-700 dark:text-emerald-300">
            <ShieldCheck className="h-4 w-4" />
            <span>Portal Transparansi Klien</span>
          </div>
          <div className="mt-2.5 space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
            <div className="flex items-center gap-1.5">
              <Building2 className="h-3.5 w-3.5 text-slate-400" />
              <span className="font-semibold text-slate-900 dark:text-white">{contractorName}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <HardHat className="h-3.5 w-3.5 text-slate-400" />
              <span>{projectName}</span>
            </div>
          </div>
          <p className="mt-2.5 rounded-xl bg-emerald-50/70 p-2.5 text-[10px] leading-relaxed text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">
            Setiap komentar Anda pada Reel Resmi otomatis dipin di posisi teratas sebagai Tanggapan Resmi Klien.
          </p>
        </div>
      ) : (
        /* POV KONTRAKTOR: Ruang Mitra B2B Terkurasi & Monetisasi Bagi Hasil */
        <>
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                <Megaphone className="h-3.5 w-3.5 text-indigo-500" />
                Mitra B2B Terkurasi
              </span>
              <span className="rounded bg-slate-100 px-1.5 py-0.2 text-[9px] font-bold text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                SPONSOR
              </span>
            </div>

            {activePlacements.length > 0 ? (
              <div className="mt-2.5 space-y-2.5">
                {activePlacements.slice(0, 3).map((ad) => (
                  <div
                    key={ad.id}
                    className="rounded-xl border border-indigo-200/70 bg-gradient-to-br from-indigo-50/60 to-white p-3 dark:border-indigo-900/50 dark:from-indigo-950/30 dark:to-slate-900"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                        {B2B_CATEGORY_LABEL[ad.category]}
                      </span>
                      {ad.promo_badge && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-600 px-2 py-0.2 text-[9px] font-extrabold text-white">
                          <BadgePercent className="h-2.5 w-2.5" />
                          {ad.promo_badge}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-xs font-extrabold text-slate-900 dark:text-white">
                      {ad.headline}
                    </div>
                    <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                      {ad.company_name}
                    </div>
                    {ad.description && (
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                        {ad.description}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => handleLeadClick(ad)}
                      className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-indigo-700"
                    >
                      <span>{ad.cta_label || 'Minta Penawaran'}</span>
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-2.5 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/40 p-3 dark:border-indigo-800 dark:bg-indigo-950/20">
                <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-800 dark:text-indigo-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Slot Mitra B2B Tersedia</span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                  Jangkau langsung Owner, PM, & Procurement proyek konstruksi aktif di seluruh Indonesia.
                </p>
                <button
                  type="button"
                  onClick={() => setPartnerModalOpen(true)}
                  className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-indigo-700"
                >
                  <Briefcase className="h-3.5 w-3.5" />
                  <span>Ajukan Penawaran Mitra</span>
                </button>
              </div>
            )}

            {activePlacements.length > 0 && (
              <button
                type="button"
                onClick={() => setPartnerModalOpen(true)}
                className="mt-2.5 w-full rounded-xl border border-slate-200 py-1.5 text-center text-[10px] font-bold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                + Pasang Penawaran Bisnis Anda di Sini
              </button>
            )}

            {myPendingPlacements.length > 0 && (
              <div className="mt-2.5 space-y-1 border-t border-slate-100 pt-2 dark:border-slate-800">
                <div className="text-[10px] font-bold text-slate-500">Pengajuan Anda:</div>
                {myPendingPlacements.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-lg bg-amber-50/70 px-2 py-1 text-[10px] text-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
                  >
                    <span className="truncate font-semibold">{p.headline}</span>
                    <span className="shrink-0 font-bold">Menunggu Kurasi</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Kartu Transparansi Ekosistem & Manfaat Bagi Hasil */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-900/70">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-800 dark:text-slate-200">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              <span>Manfaat Ekosistem Proyek Cair</span>
            </div>
            <ul className="mt-1.5 space-y-1 text-[10px] leading-relaxed text-slate-600 dark:text-slate-400">
              <li>• Subsidi kuota penyimpanan 100 MB/proyek pada paket Standar.</li>
              <li>• Cashback/diskon khusus saat minta penawaran dari Mitra Resmi.</li>
              <li>• Bursa P2P bebas biaya untuk sewakan alat idle antar-kontraktor.</li>
            </ul>
          </div>
        </>
      )}

      {/* Modal QA Cards 2-Langkah: Pengajuan Mitra B2B */}
      {partnerModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Ajukan Slot Mitra B2B Proyek Cair
                </h4>
                <p className="text-[11px] text-slate-500">
                  Kartu {qaStep} dari 2 — {qaStep === 1 ? 'Profil & Kategori Mitra' : 'Penawaran & Kontak WA'}
                </p>
              </div>
              <button
                type="button"
                onClick={resetPartnerModal}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitPartner} className="space-y-3.5 p-5">
              {qaStep === 1 ? (
                <>
                  <div>
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Nama Perusahaan / Toko / Vendor
                    </label>
                    <input
                      type="text"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="Mis. PT Baja Nusantara / CV Sewa Crane"
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Kategori Layanan B2B
                    </label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value as B2bPartnerCategory)}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    >
                      {(Object.keys(B2B_CATEGORY_LABEL) as B2bPartnerCategory[]).map((cat) => (
                        <option key={cat} value={cat}>
                          {B2B_CATEGORY_LABEL[cat]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Judul Penawaran Utama
                    </label>
                    <input
                      type="text"
                      value={headline}
                      onChange={(e) => setHeadline(e.target.value)}
                      placeholder="Mis. Besi Beton SNI Ready Stock & Kirim Cepat"
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Keunggulan / Promo Khusus Pengguna Proyek Cair (Opsional)
                    </label>
                    <input
                      type="text"
                      value={promoBadge}
                      onChange={(e) => setPromoBadge(e.target.value)}
                      placeholder="Mis. Diskon 3% / Tempo 14 Hari"
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Deskripsi Singkat
                    </label>
                    <textarea
                      rows={2}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Jelaskan cakupan wilayah, keunggulan stok, atau layanan Anda..."
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Nomor WhatsApp Sales / PIC
                    </label>
                    <input
                      type="tel"
                      value={contactWa}
                      onChange={(e) => setContactWa(e.target.value)}
                      placeholder="Mis. 0812xxxxxxxx"
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                </>
              )}

              <div className="flex items-center justify-between border-t border-slate-200 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => (qaStep === 1 ? resetPartnerModal() : setQaStep(1))}
                  className="rounded-xl border border-slate-300 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-300"
                >
                  {qaStep === 1 ? 'Batal' : 'Kembali'}
                </button>
                {qaStep === 1 ? (
                  <button
                    type="button"
                    disabled={!companyName.trim() || !headline.trim()}
                    onClick={() => setQaStep(2)}
                    className="rounded-xl bg-indigo-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-40"
                  >
                    Lanjut →
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={saving || !normalizeWaNumber(contactWa)}
                    className="rounded-xl bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-40"
                  >
                    {saving ? 'Mengirim...' : 'Kirim Pengajuan Mitra'}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
