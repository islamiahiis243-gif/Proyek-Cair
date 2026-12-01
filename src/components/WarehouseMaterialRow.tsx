import React from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  History,
} from 'lucide-react';
import { PhysicalMaterialItem } from '../types';
import {
  getActionVariantClass,
  getResidualChipClass,
  WarehouseRowEvaluation,
} from '../lib/boqExecutionEngine';
import { summarizeMaterialIncomingDiscrepancy } from '../lib/stockMutationEngine';

export type MaterialIncomingDiscrepancySummary = ReturnType<
  typeof summarizeMaterialIncomingDiscrepancy
>;

export interface WarehouseMaterialRowProps {
  pm: PhysicalMaterialItem;
  idx: number;
  evalRow: WarehouseRowEvaluation;
  matDiscrepancy: MaterialIncomingDiscrepancySummary;
  isSelected: boolean;
  showCheckbox: boolean;
  canViewFinancials: boolean;
  onToggleSelect: (id: string, checked: boolean) => void;
  onOpenIn: (pm: PhysicalMaterialItem) => void;
  onOpenOut: (pm: PhysicalMaterialItem) => void;
  onViewHistory: (namaBarang: string) => void;
  onOpenApproval: (namaBarang: string, mutationId?: string) => void;
}

const WarehouseMaterialRowInner: React.FC<WarehouseMaterialRowProps> = ({
  pm,
  idx,
  evalRow,
  matDiscrepancy,
  isSelected,
  showCheckbox,
  canViewFinancials,
  onToggleSelect,
  onOpenIn,
  onOpenOut,
  onViewHistory,
  onOpenApproval,
}) => {
  const totalTarget = pm.total_qty_boq || 0;
  const totalMasuk = pm.total_qty_masuk || 0;
  const totalKeluar = pm.total_qty_keluar || 0;
  const sisaBelumTiba = evalRow.sisaBelumTiba;
  const pctTiba = totalTarget > 0 ? Math.round((totalMasuk / totalTarget) * 100) : 0;
  const posCount = pm.budget_lines.length;

  return (
    <tr
      className={`hover:bg-slate-50/90 dark:hover:bg-slate-800/60 transition-colors ${
        isSelected
          ? 'bg-blue-50/80 dark:bg-blue-950/35'
          : matDiscrepancy.hasMismatch
          ? 'bg-amber-50/50 dark:bg-amber-950/20'
          : totalMasuk > 0
          ? 'bg-emerald-50/20 dark:bg-emerald-950/10'
          : ''
      }`}
    >
      {showCheckbox && (
        <td className="py-3 px-2.5 text-center">
          <input
            type="checkbox"
            aria-label={`Pilih material ${pm.nama_barang}`}
            checked={isSelected}
            onChange={(e) => onToggleSelect(pm.id, e.target.checked)}
            className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
          />
        </td>
      )}
      <td className="py-3 px-3.5 text-center font-mono text-[11px] text-slate-600 dark:text-slate-300 font-medium">
        {idx + 1}
      </td>
      <td className="py-3 px-3.5">
        <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
          <span>{pm.nama_barang}</span>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300">
            {posCount} Pos BOQ
          </span>
        </div>
        <div className="text-[10px] text-slate-600 dark:text-slate-300 font-medium mt-0.5">
          Kode BOQ{' '}
          <span className="font-mono">
            {pm.budget_lines.slice(0, 5).map((bl) => bl.kode_boq).join(', ')}
            {posCount > 5 ? ` (+${posCount - 5} pos lainnya)` : ''}
          </span>
        </div>
        {matDiscrepancy.mixedBreakdownText && (
          <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-200 dark:border-indigo-800/70 mr-1.5">
            <span>{matDiscrepancy.mixedBreakdownText}</span>
          </div>
        )}
        {matDiscrepancy.hasMismatch && (
          <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700/70">
            <AlertTriangle className="w-3 h-3 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>{matDiscrepancy.summaryText}</span>
          </div>
        )}
      </td>
      <td className="py-3 px-3 text-center font-mono font-semibold text-slate-700 dark:text-slate-200">
        {pm.satuan}
      </td>
      <td className="py-3 px-3 text-right font-mono font-bold text-slate-800 dark:text-slate-200">
        {totalTarget.toLocaleString('id-ID', { maximumFractionDigits: 3 })}
      </td>
      <td className="py-3 px-3 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">
        <div>{totalMasuk.toLocaleString('id-ID', { maximumFractionDigits: 3 })}</div>
        <div className="text-[10px] font-medium text-slate-600 dark:text-slate-300">
          {pctTiba}% Tiba
        </div>
      </td>
      <td className="py-3 px-3 text-right font-mono text-slate-700 dark:text-slate-300 font-medium">
        {evalRow.canQuickAddResidual ? (
          <button
            type="button"
            onClick={() => onOpenIn(pm)}
            title={`Pintasan 1-klik: Catat kedatangan sisa ${sisaBelumTiba.toLocaleString('id-ID')} ${pm.satuan}`}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-xs font-bold ${getResidualChipClass(
              evalRow.residualChipVariant || 'emerald'
            )}`}
          >
            <span>{sisaBelumTiba.toLocaleString('id-ID', { maximumFractionDigits: 3 })}</span>
            <span className="text-[10px]">+</span>
          </button>
        ) : (
          sisaBelumTiba.toLocaleString('id-ID', { maximumFractionDigits: 3 })
        )}
      </td>
      <td className="py-3 px-3 text-right font-mono font-semibold text-rose-600 dark:text-rose-400">
        {totalKeluar.toLocaleString('id-ID', { maximumFractionDigits: 3 })}
      </td>
      <td className="py-3 px-3 text-right font-mono font-black">
        <span
          className={
            pm.stok_fisik > 0
              ? 'text-emerald-600 dark:text-emerald-400 text-sm'
              : 'text-slate-600 dark:text-slate-300'
          }
        >
          {pm.stok_fisik.toLocaleString('id-ID', { maximumFractionDigits: 3 })}
        </span>
      </td>
      {canViewFinancials && (
        <>
          <td className="py-3 px-3 text-right font-mono text-slate-800 dark:text-slate-200">
            {pm.harga_beli_rata_rata != null && pm.harga_beli_rata_rata > 0 ? (
              <div>
                <div className="font-bold text-slate-900 dark:text-white">
                  Rp {pm.harga_beli_rata_rata.toLocaleString('id-ID')}
                </div>
                {pm.count_nota_menyusul != null && pm.count_nota_menyusul > 0 && (
                  <div className="text-[9px] font-semibold text-amber-600 dark:text-amber-400">
                    {pm.count_nota_menyusul} nota menyusul
                  </div>
                )}
              </div>
            ) : pm.count_nota_menyusul != null && pm.count_nota_menyusul > 0 ? (
              <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                {pm.count_nota_menyusul} nota menyusul
              </span>
            ) : (
              <span className="text-slate-400">-</span>
            )}
          </td>
          <td className="py-3 px-3 text-right font-mono font-bold text-emerald-700 dark:text-emerald-300">
            {pm.total_nilai_belanja_riil != null && pm.total_nilai_belanja_riil > 0 ? (
              `Rp ${pm.total_nilai_belanja_riil.toLocaleString('id-ID')}`
            ) : (
              <span className="text-slate-400 font-normal">-</span>
            )}
          </td>
        </>
      )}
      <td className="py-3 px-3 text-center">
        <span
          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
            evalRow.statusKey === 'TERSEDIA'
              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
              : evalRow.statusKey === 'BELUM_SERAH'
              ? 'bg-purple-100 text-purple-800 border border-purple-300 dark:bg-purple-950/60 dark:text-purple-200 dark:border-purple-700'
              : evalRow.statusKey === 'TUNTAS'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-200 dark:border-emerald-800'
              : evalRow.statusKey === 'HABIS'
              ? 'bg-orange-100 text-orange-800 border border-orange-300 dark:bg-orange-950/60 dark:text-orange-200 dark:border-orange-700'
              : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
          }`}
        >
          {evalRow.statusKey === 'TERSEDIA' && <CheckCircle2 className="w-3 h-3" />}
          <span>
            {evalRow.statusKey === 'TERSEDIA'
              ? `Tersedia (${pm.stok_fisik.toLocaleString('id-ID', { maximumFractionDigits: 3 })} ${pm.satuan})`
              : evalRow.statusLabel}
          </span>
        </span>
      </td>
      <td className="py-3 px-3.5 text-center">
        <div className="flex items-center justify-center gap-1.5 flex-nowrap">
          {evalRow.actionType === 'RIWAYAT' ? (
            <button
              type="button"
              onClick={() => onViewHistory(pm.nama_barang)}
              title={evalRow.actionTooltip}
              className="inline-flex items-center justify-center gap-1.5 min-w-[114px] h-7 sm:h-7 min-h-[28px] max-sm:min-h-[34px] px-2.5 py-1 rounded-lg text-[10px] font-bold bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer active:scale-95 border border-slate-200/60 dark:border-slate-700/60"
            >
              <History className="w-3 h-3" />
              <span>Riwayat</span>
            </button>
          ) : evalRow.actionType === 'APPROVE' ? (
            <>
              <button
                type="button"
                onClick={() => onOpenApproval(pm.nama_barang, evalRow.pendingApprovalMutationId)}
                title={evalRow.actionTooltip}
                className={`inline-flex items-center justify-center gap-1 min-w-[82px] h-7 sm:h-7 min-h-[28px] max-sm:min-h-[34px] px-2.5 py-1 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${getActionVariantClass(
                  evalRow.actionVariant
                )}`}
              >
                <CheckCircle2 className="w-3 h-3" />
                <span>{evalRow.actionLabel}</span>
              </button>
              <button
                type="button"
                onClick={() => onViewHistory(pm.nama_barang)}
                title="Lihat riwayat transaksi material ini"
                className="w-7 h-7 sm:w-7 sm:h-7 min-h-[28px] max-sm:min-h-[34px] p-1 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center active:scale-95"
              >
                <History className="w-3.5 h-3.5" />
              </button>
            </>
          ) : evalRow.actionType === 'PAKAI' ? (
            <>
              <button
                type="button"
                onClick={() => onOpenOut(pm)}
                title={evalRow.actionTooltip}
                className={`inline-flex items-center justify-center gap-1 min-w-[82px] h-7 sm:h-7 min-h-[28px] max-sm:min-h-[34px] px-2.5 py-1 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${getActionVariantClass(
                  'rose'
                )}`}
              >
                <ArrowUpRight className="w-3 h-3" />
                <span>Pakai</span>
              </button>
              <button
                type="button"
                onClick={() => onViewHistory(pm.nama_barang)}
                title="Lihat riwayat transaksi material ini"
                className="w-7 h-7 sm:w-7 sm:h-7 min-h-[28px] max-sm:min-h-[34px] p-1 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center active:scale-95"
              >
                <History className="w-3.5 h-3.5" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onOpenIn(pm)}
                title={evalRow.actionTooltip}
                className={`inline-flex items-center justify-center gap-1 min-w-[82px] h-7 sm:h-7 min-h-[28px] max-sm:min-h-[34px] px-2.5 py-1 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${getActionVariantClass(
                  evalRow.actionVariant
                )}`}
              >
                <ArrowDownLeft className="w-3 h-3" />
                <span>Masuk</span>
              </button>
              <button
                type="button"
                onClick={() => onViewHistory(pm.nama_barang)}
                title="Lihat riwayat transaksi material ini"
                className="w-7 h-7 sm:w-7 sm:h-7 min-h-[28px] max-sm:min-h-[34px] p-1 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center active:scale-95"
              >
                <History className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </td>
    </tr>
  );
};

export const WarehouseMaterialRow = React.memo(
  WarehouseMaterialRowInner,
  (prev, next) =>
    prev.pm === next.pm &&
    prev.idx === next.idx &&
    prev.isSelected === next.isSelected &&
    prev.showCheckbox === next.showCheckbox &&
    prev.canViewFinancials === next.canViewFinancials &&
    prev.evalRow === next.evalRow &&
    prev.matDiscrepancy === next.matDiscrepancy
);
