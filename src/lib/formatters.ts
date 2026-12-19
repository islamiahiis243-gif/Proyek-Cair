/**
 * Utilitas pemformatan ringan (Rupiah & Tanggal Indonesia) tanpa dependensi PDF/jsPDF.
 * Dipisahkan dari pdfGenerator.ts agar bundle awal aplikasi tidak menarik ~615 KB library PDF.
 */

export function formatRupiah(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatDateTime(isoString: string): string {
  try {
    const d = new Date(isoString);
    return d.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return isoString;
  }
}

export function formatDateTimeSeconds(isoString?: string | null): string {
  if (!isoString) return '-';
  try {
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return isoString;
    return d.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return isoString;
  }
}

export function formatDateOnly(dateString: string): string {
  try {
    const d = new Date(dateString);
    return d.toLocaleDateString('id-ID', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });
  } catch {
    return dateString;
  }
}

/**
 * Mengubah kode/nama peran sistem menjadi label Bahasa Indonesia ringkas & tidak ambigu
 * untuk lencana jabatan (badge user) di seluruh antarmuka, tanpa mengubah kode peran di database.
 */
export function formatRoleLabel(role?: string | null, isSoloClerk?: boolean): string {
  if (isSoloClerk) return 'Klerk Mandiri';
  if (!role) return 'Petugas';
  const raw = role.trim();
  const upper = raw.toUpperCase();
  if (upper === 'CLERK' || upper === 'KLERK') return 'Klerk';
  if (upper === 'KLERK SOLO' || upper === '⭐ KLERK SOLO') return 'Klerk Mandiri';
  if (upper === 'FOREMAN' || upper === 'MANDOR') return 'Mandor';
  if (upper === 'SPV.' || upper === 'SPV' || upper === 'SUPERVISOR' || upper === 'PENGAWAS') return 'Pengawas';
  if (upper === 'DEPT. MANAGER' || upper === 'DEPT_MANAGER' || upper === 'MANAGER' || upper === 'MANAJER BAGIAN') {
    return 'Manajer Bagian';
  }
  if (
    upper === 'KTT/PROJ. MANAGER' ||
    upper === 'KTT_PM' ||
    upper === 'PM' ||
    upper === 'PROJECT MANAGER' ||
    upper === 'MANAJER PROYEK'
  ) {
    return 'Manajer Proyek';
  }
  if (upper === 'CEO/DIREKTUR' || upper === 'CEO' || upper === 'DIRECTOR' || upper === 'DIREKTUR') {
    return 'Direktur';
  }
  if (
    upper === 'PENGAMAT KONTRAKTOR' ||
    upper === 'CONTRACTOR_OBSERVER' ||
    upper === 'PENGAMAT (KONTRAKTOR)'
  ) {
    return 'Pengamat (Kontraktor)';
  }
  if (
    upper === 'VIEWER/PENGAMAT' ||
    upper === 'VIEWER' ||
    upper === 'OBSERVER' ||
    upper === 'PENGAMAT' ||
    upper === 'PENGAMAT (KLIEN)'
  ) {
    return 'Pengamat (Klien)';
  }
  if (upper === 'CSA' || upper === 'COMPANY_SUPER_ADMIN') return 'Admin Perusahaan';
  if (upper === 'PSA' || upper === 'PLATFORM_SUPER_ADMIN') return 'Admin Platform';
  return raw;
}

