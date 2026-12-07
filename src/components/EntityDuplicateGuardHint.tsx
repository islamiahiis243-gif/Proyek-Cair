import React, { useMemo } from 'react';
import { CheckCircle2, Sparkles } from 'lucide-react';
import {
  checkEntityDuplicateHint,
  EntityDedupKind,
} from '../lib/entityDeduplication';

interface EntityDuplicateGuardHintProps {
  value: string;
  existingPool: Array<string | null | undefined>;
  kind: EntityDedupKind;
  onSelectCanonical: (canonical: string) => void;
  entityNoun?: string;
}

/**
 * Penjaga Anti-Duplikasi Interaktif pada Kartu Q/A:
 * - Memberi tahu secara ramah apabila ketikan pengguna sama dengan nama baku yang sudah ada (beda titik/huruf besar)
 *   dan menyediakan tombol 1-klik untuk menyamakan (disertai penyamaan otomatis saat lanjut/simpan).
 * - Menawarkan saran 1-klik apabila ketikan sangat mirip (beda awalan Toko/TB/Pak atau salah ketik 1-2 huruf)
 *   tanpa memblokir apabila memang benar entitas baru yang berbeda.
 */
export const EntityDuplicateGuardHint: React.FC<EntityDuplicateGuardHintProps> = ({
  value,
  existingPool,
  kind,
  onSelectCanonical,
  entityNoun = 'nama',
}) => {
  const hint = useMemo(
    () => checkEntityDuplicateHint(value, existingPool, kind),
    [value, existingPool, kind]
  );

  if (hint.exactVariantOf) {
    return (
      <div className="mt-2.5 p-3 rounded-2xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/80 dark:bg-emerald-950/35 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-emerald-900 dark:text-emerald-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>
            Disamakan otomatis ke {entityNoun} baku yang sudah tercatat:{' '}
            <strong className="font-extrabold">{hint.exactVariantOf}</strong> (cegah data ganda)
          </span>
        </div>
        <button
          type="button"
          onClick={() => onSelectCanonical(hint.exactVariantOf!)}
          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold transition-colors cursor-pointer"
        >
          Pakai Nama Baku
        </button>
      </div>
    );
  }

  if (hint.nearMatches.length > 0) {
    return (
      <div className="mt-2.5 p-3 rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/35 space-y-2 text-xs">
        <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-semibold">
          <Sparkles className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>
            Mirip dengan {entityNoun} yang sudah ada — sentuh untuk menyamakan agar tidak ganda:
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {hint.nearMatches.map((match) => (
            <button
              key={match}
              type="button"
              onClick={() => onSelectCanonical(match)}
              className="px-3 py-1.5 rounded-full text-xs font-bold border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-all cursor-pointer"
            >
              Pakai &ldquo;{match}&rdquo;
            </button>
          ))}
        </div>
      </div>
    );
  }

  return null;
};
