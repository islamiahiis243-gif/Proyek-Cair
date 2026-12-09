import React, { useEffect, useState } from 'react';
import { getSupabaseClient } from '../lib/supabase';
import { useApp } from '../context/AppContext';
import { KeyRound, ShieldCheck, CheckCircle2, AlertTriangle, ArrowRight, Building2, Users, ArrowLeft } from 'lucide-react';

export const RfinBInputView: React.FC = () => {
  const { user, refreshActiveContext, setCurrentView, goBack } = useApp();
  const db = getSupabaseClient();
  const [code, setCode] = useState('');
  const [preview, setPreview] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState<'info'|'success'|'error'>('info');

  const runPreviewCode = async (targetCode: string) => {
    const trimmed = targetCode.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setMessage('Memeriksa token undangan...');
    setMessageTone('info');
    try {
      const { data, error } = await db.rpc('preview_rfin_redemption', { p_code: trimmed });
      if (error) throw error;
      setPreview(data);
      setMessage('Kode undangan valid. Silakan tinjau ringkasan Jabatan sebelum aktivasi.');
      setMessageTone('success');
    } catch (err: any) {
      setPreview(null);
      setMessage(err?.message || 'Kode RFIN tidak valid atau sudah kedaluwarsa.');
      setMessageTone('error');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const urlRfin = params.get('rfin')?.trim();
    const storedRfin = sessionStorage.getItem('proyek_cair_pending_rfin')?.trim();
    const initialRfin = urlRfin || storedRfin || '';
    if (initialRfin && !code) {
      setCode(initialRfin);
      void runPreviewCode(initialRfin);
    }
  }, []);

  const handlePreview = async (e: React.FormEvent) => {
    e.preventDefault();
    await runPreviewCode(code);
  };

  const handleRedeem = async () => {
    if (!preview || busy) return;
    setBusy(true);
    setMessage('Mengaktifkan penugasan Jabatan proyek...');
    setMessageTone('info');
    try {
      const { data, error } = await db.rpc('redeem_rfin', { p_code: code.trim() });
      if (error) throw error;
      if (!data?.ok) {
        throw new Error(data?.error || 'Aktivasi kode gagal.');
      }
      if (typeof window !== 'undefined') {
        sessionStorage.removeItem('proyek_cair_pending_rfin');
        const url = new URL(window.location.href);
        if (url.searchParams.has('rfin')) {
          url.searchParams.delete('rfin');
          window.history.replaceState({}, '', url.toString());
        }
      }
      setMessage(`Aktivasi berhasil! Anda kini resmi memegang Jabatan pada ${preview.company_name || 'perusahaan'}.`);
      setMessageTone('success');
      setCode('');
      setPreview(null);
      await refreshActiveContext();
    } catch (err: any) {
      setMessage(err?.message || 'Gagal mengaktifkan kode undangan.');
      setMessageTone('error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 sm:gap-6">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-100 text-amber-600 dark:bg-amber-950 dark:text-amber-400 shrink-0">
              <KeyRound className="h-6 w-6" />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => goBack ? goBack() : setCurrentView('dashboard')}
                  className="inline-flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors cursor-pointer mr-1"
                  title="Kembali ke satu langkah/halaman sebelumnya"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Dasbor</span>
                </button>
                <span className="text-slate-300 dark:text-slate-700">/</span>
                <span className="text-xs font-extrabold text-blue-600 dark:text-blue-400">
                  Aktivasi Tim (RFIN-B)
                </span>
              </div>
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">Aktivasi Kode Undangan (RFIN-B)</h1>
              <p className="text-xs text-slate-600 dark:text-slate-300 font-medium">
                Masukkan kode RFIN-B yang Anda terima dari Admin Utama Perusahaan untuk mengaktifkan Jabatan resmi Anda pada proyek perusahaan.
              </p>
            </div>
          </div>

          {/* Banner Rata Kanan: words_PNG2 */}
          <div className="flex items-center justify-end self-center shrink-0">
            <img
              src="/words_PNG2.png"
              alt="Proyek Cair"
              className="h-12 sm:h-14 lg:h-16 w-auto max-w-[180px] sm:max-w-[240px] lg:max-w-[280px] object-contain drop-shadow-md dark:block hidden"
            />
            <img
              src="/words_light.png"
              alt="Proyek Cair"
              className="h-12 sm:h-14 lg:h-16 w-auto max-w-[180px] sm:max-w-[240px] lg:max-w-[280px] object-contain drop-shadow-md dark:hidden block"
            />
          </div>
        </div>
      </div>

      {message && (
        <div
          className={`flex items-start gap-3 rounded-xl border p-4 text-sm ${
            messageTone === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'
              : messageTone === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200'
              : 'border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200'
          }`}
        >
          {messageTone === 'success' ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <AlertTriangle className="h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
          )}
          <div className="flex-1 leading-relaxed">{message}</div>
        </div>
      )}

      {/* Kartu Q/A Input Kode */}
      <form onSubmit={handlePreview} className="rounded-3xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-4">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
            Apa kode undangan jabatan (RFIN-B) yang Anda terima?
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            Tempelkan kode undangan dari Admin Perusahaan untuk memeriksa rincian jabatan sebelum diaktifkan.
          </p>
          <div className="mt-4 flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              required
              disabled={busy}
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                setPreview(null);
              }}
              placeholder="Contoh: RFB-XXXX-XXXX-XXXX"
              className="flex-1 rounded-2xl border-2 border-slate-300 bg-white p-4 font-mono text-base font-extrabold uppercase dark:border-slate-700 dark:bg-slate-950 tracking-wider"
            />
            <button
              type="submit"
              disabled={busy || !code.trim()}
              className="inline-flex items-center justify-center gap-2 rounded-2xl bg-blue-600 px-6 py-4 text-sm font-extrabold text-white shadow-md hover:bg-blue-700 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <span>{busy ? 'Memeriksa...' : 'Periksa Kode'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
          <p className="mt-2.5 text-xs text-slate-600 dark:text-slate-300 font-medium">
            Kode RFIN-B dikirim ke akun Anda ({user.email}) oleh Admin Utama Perusahaan.
          </p>
        </div>
      </form>

      {/* Ringkasan Undangan */}
      {preview && (
        <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-6 dark:border-blue-900 dark:bg-blue-950/30 space-y-4">
          <div className="flex items-center gap-2 text-blue-700 dark:text-blue-300 font-bold text-sm">
            <ShieldCheck className="h-5 w-5" /> Ringkasan Hak Akses & Penugasan
          </div>

          <div className="rounded-xl border border-blue-200/60 bg-white p-4 dark:border-blue-900/60 dark:bg-slate-900 grid gap-3 sm:grid-cols-2">
            <div>
              <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">Perusahaan</span>
              <div className="font-semibold text-sm text-slate-900 dark:text-white flex items-center gap-1.5 mt-0.5">
                <Building2 className="h-4 w-4 text-blue-500" />
                {preview.company_name || 'Perusahaan Terkait'}
              </div>
            </div>

            <div>
              <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">Penerima Undangan</span>
              <div className="font-semibold text-sm text-slate-900 dark:text-white mt-0.5">
                {preview.recipient_email || user.email}
              </div>
            </div>

            <div>
              <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">Jabatan yang Diberikan</span>
              <div className="font-semibold text-sm text-blue-600 dark:text-blue-400 mt-0.5 flex items-center gap-1.5">
                <Users className="h-4 w-4" />
                {Array.isArray(preview.personas) && preview.personas.length > 0
                  ? preview.personas.map((p: any) => p.name || p.display_name).join(', ')
                  : 'Anggota Proyek Operasional'}
              </div>
            </div>

            <div>
              <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">Masa Berlaku</span>
              <div className="font-semibold text-sm text-slate-700 dark:text-slate-300 mt-0.5">
                {preview.expires_at ? new Date(preview.expires_at).toLocaleDateString('id-ID') : '7 Hari'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-3 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleRedeem}
              className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-6 py-3.5 text-sm font-extrabold text-white shadow-md hover:bg-emerald-700 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>{busy ? 'Mengaktifkan...' : 'Ya, Aktifkan Jabatan Ini'}</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setPreview(null);
                setCode('');
              }}
              className="rounded-2xl border border-slate-300 px-5 py-3.5 text-sm font-bold dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Tidak, Batal
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
