import React,{useEffect,useMemo,useState,startTransition} from 'react';
import {useApp} from '../context/AppContext';
import {ItemBarang} from '../types';
import {Search,ArrowDownLeft,ArrowUpRight,AlertCircle,CheckCircle2,XCircle,ClipboardList,History,X,ArrowLeft,ClipboardCheck,Trash2,Building2,Layers} from 'lucide-react';
import {formatRupiah} from '../lib/formatters';
import {getSupabaseClient} from '../lib/supabase';
import {makeBoqCsv,parseBoqCsv} from '../lib/boqCsv';
import {resolveEvalContext,evaluateBoqPos,getActionVariantClass,BoqPosEvaluation} from '../lib/boqExecutionEngine';
import {isClientProvidedRemark} from '../lib/stockMutationEngine';
import {buildClientSupplyRemark,evaluateBatchBoqEdit} from '../lib/massActionEngine';
import {computeServiceBoqProgressFromSchedule} from '../lib/scheduleEngine';
interface InventoryViewProps{onQuickMutate:(item:ItemBarang,type:'MASUK'|'KELUAR')=>void;canMutate:boolean;}
export const InventoryView:React.FC<InventoryViewProps>=({onQuickMutate,canMutate})=>{
 const {items,boqSections,stockMutations,purchaseOrders,physicalMaterials,projectSchedule,tenantBranding,dataReady,dataError,activeProject,activeWorkspaceId,refreshData,activeRole,canViewFinancials,setCurrentView,goBack}=useApp();
 const isViewer=activeRole==='Viewer/Pengamat';
 const canReadBoq=Boolean(activeProject?.permissions.includes('boq.read'));
 const canReadInventory=Boolean(activeProject?.permissions.includes('inventory.read'));
 const canImport=Boolean(activeProject?.permissions.includes('boq.create'));
 const canMassEditBoq=!isViewer&&(canImport||canMutate);
 const clientLabel=(tenantBranding?.clientName||'Klien').trim();
 const contractorLabel=(tenantBranding?.contractorName||'Kontraktor').trim();
 const evalContext=useMemo(()=>resolveEvalContext(activeRole,canMutate,tenantBranding),[activeRole,canMutate,tenantBranding]);
 const [historyItem,setHistoryItem]=useState<ItemBarang|null>(null);
 const [query,setQuery]=useState('');
 const [scope,setScope]=useState<'ALL'|'STOCK'|'SERVICE'>('ALL');
 const [csvPreview,setCsvPreview]=useState<{sections:any[];items:any[];errors:string[]}|null>(null);
 const [importReason,setImportReason]=useState('Sinkronisasi master BOQ dari berkas sumber yang telah diverifikasi');
 const [importBusy,setImportBusy]=useState(false);
 const [importMessage,setImportMessage]=useState('');
 const [selectedBoqIds,setSelectedBoqIds]=useState<string[]>([]);
 const [boqVisibleLimit,setBoqVisibleLimit]=useState<number>(60);
 const [massEditBusy,setMassEditBusy]=useState<boolean>(false);
 const [confirmDeleteDraftOpen,setConfirmDeleteDraftOpen]=useState<boolean>(false);

 useEffect(()=>{
  setSelectedBoqIds([]);
  setBoqVisibleLimit(60);
 },[activeProject?.id,activeRole]);

 useEffect(()=>{
  setBoqVisibleLimit(60);
 },[query,scope]);

 const visible=useMemo(()=>items.filter(x=>(scope==='ALL'||(scope==='STOCK'?x.is_stock_item:!x.is_stock_item))&&[x.kode_boq,x.nama_barang,x.kategori,x.keterangan||''].join(' ').toLowerCase().includes(query.toLowerCase())),[items,query,scope]);
 const selectedBoqIdSet=useMemo(()=>new Set(selectedBoqIds),[selectedBoqIds]);
 const boqMassEval=useMemo(()=>{
  const selectedObjs=items.filter(it=>selectedBoqIdSet.has(it.id));
  return evaluateBatchBoqEdit(selectedObjs,stockMutations,purchaseOrders||[],tenantBranding?.clientName);
 },[items,selectedBoqIdSet,stockMutations,purchaseOrders,tenantBranding?.clientName]);

 const applyMassBoqAction=async(action:'SET_CLIENT'|'SET_CONTRACTOR'|'SET_STOCK'|'SET_SERVICE'|'DELETE_DRAFT',skipConfirm=false)=>{
  if(!canMassEditBoq||!activeProject||massEditBusy||selectedBoqIds.length===0)return;
  if(action==='DELETE_DRAFT'&&!boqMassEval.canDeleteAny)return;
  if(action==='DELETE_DRAFT'&&!skipConfirm){
   setConfirmDeleteDraftOpen(true);
   return;
  }
  setMassEditBusy(true);
  setImportMessage('');
  try{
   const client=getSupabaseClient();
   const targetIds=action==='DELETE_DRAFT'?boqMassEval.deletableDraftItems.map(i=>i.id):selectedBoqIds;
   let patch:Record<string,any>={};
   let label='';
   if(action==='SET_CLIENT'){
    patch={remarks:buildClientSupplyRemark(clientLabel)};
    label=`${targetIds.length} item BOQ diatur sebagai Jatah ${clientLabel} (otomatis keluar dari daftar kebutuhan PO ${contractorLabel}).`;
   }else if(action==='SET_CONTRACTOR'){
    patch={remarks:''};
    label=`${targetIds.length} item BOQ diatur sebagai Belanja ${contractorLabel}.`;
   }else if(action==='SET_STOCK'){
    patch={is_stock_item:true};
    label=`${targetIds.length} item BOQ diatur sebagai Material Stok Gudang.`;
   }else if(action==='SET_SERVICE'){
    patch={is_stock_item:false};
    label=`${targetIds.length} item BOQ diatur sebagai Pos Jasa / Non-Stok.`;
   }else{
    patch={is_active:false};
    label=`${targetIds.length} item BOQ draf berhasil dinonaktifkan.${boqMassEval.protectedHistoryItems.length>0?` (${boqMassEval.protectedHistoryItems.length} item bertransaksi tetap terlindungi.)`:''}`;
   }
   const {error}=await client.from('boq_items').update(patch).eq('project_id',activeProject.id).in('id',targetIds);
   if(error)throw error;
   setSelectedBoqIds([]);
   await refreshData();
   setImportMessage(label);
  }catch(err:any){
   setImportMessage('Gagal memperbarui BOQ massal: '+(err?.message||'periksa izin akses database.'));
  }finally{
   setMassEditBusy(false);
  }
 };
 const exportMasterCsv=()=>{
  const csv=makeBoqCsv(boqSections,items);
  const blob=new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8;'});
  const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='proyek-cair-master-boq.csv';a.click();URL.revokeObjectURL(url);
 };
 const readCsvFile=async(file:File)=>{setImportMessage('');setCsvPreview(parseBoqCsv(await file.text()));};
 const commitCsvImport=async()=>{
  if(!csvPreview||csvPreview.errors.length||!canImport||!activeProject)return;
  setImportBusy(true);setImportMessage('');
  try{
   const result=await getSupabaseClient().rpc('import_boq_master_batch_scoped',{p_workspace_id:activeWorkspaceId,p_project_id:activeProject.id,p_sections:csvPreview.sections,p_items:csvPreview.items,p_reason:importReason});
   if(result.error)throw result.error;
   try{await refreshData();setCsvPreview(null);setImportMessage('Impor berhasil: '+(result.data?.sections_affected||0)+' kelompok dan '+(result.data?.items_affected||0)+' item. Master BOQ diperbarui tanpa memuat ulang halaman. Jejak audit tersimpan.');}
   catch(e:any){setImportMessage('Impor berhasil dan jejak audit tersimpan, tetapi master BOQ belum berhasil dimuat ulang: '+(e?.message||'kesalahan jaringan')+'. Tekan muat ulang data atau buka kembali proyek.');}
  }catch(e:any){setImportMessage('Impor gagal: '+(e?.message||'kesalahan jaringan'));}
  finally{setImportBusy(false);}
 };

 const renderBoqStatusBadge = (item: ItemBarang, evalPos: BoqPosEvaluation) => (
  <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold border shadow-xs ${evalPos.statusBadgeClass}`}>
   {evalPos.statusKey === 'TUNTAS' || evalPos.statusKey === 'LEBIH' ? (
    <CheckCircle2 className="w-3 h-3" />
   ) : evalPos.statusKey === 'PROSES' || evalPos.statusKey === 'SIAP_PAKAI' ? (
    <AlertCircle className="w-3 h-3" />
   ) : evalPos.statusKey === 'HABIS' ? (
    <XCircle className="w-3 h-3" />
   ) : null}
   <span>{evalPos.statusLabel}</span>
  </span>
 );

 const renderActionButtons = (item: ItemBarang, evalPos: BoqPosEvaluation) => {
  if (evalPos.actionType === 'RIWAYAT') {
   return (
    <button
     type="button"
     onClick={() => setHistoryItem(item)}
     title={evalPos.actionTooltip}
     className="inline-flex items-center justify-center gap-1.5 min-w-[100px] h-7 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer active:scale-95 border border-slate-200/60 dark:border-slate-700/60"
    >
     <History className="w-3 h-3" />
     <span>Riwayat</span>
    </button>
   );
  }
  if (evalPos.actionType === 'APPROVE') {
   return (
    <div className="flex items-center justify-center gap-1">
     <button
      type="button"
      onClick={() => setHistoryItem(item)}
      title={evalPos.actionTooltip}
      className={`inline-flex items-center justify-center gap-1 min-w-[76px] h-7 px-2 py-1 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${getActionVariantClass(evalPos.actionVariant)}`}
     >
      <CheckCircle2 className="w-3 h-3" />
      <span>{evalPos.actionLabel}</span>
     </button>
     <button
      type="button"
      onClick={() => setHistoryItem(item)}
      title="Lihat riwayat transaksi item ini"
      className="w-7 h-7 p-1 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center active:scale-95"
     >
      <History className="w-3.5 h-3.5" />
     </button>
    </div>
   );
  }
  if (!canMutate) {
   return (
    <button
     type="button"
     onClick={() => setHistoryItem(item)}
     title="Lihat riwayat fisik item ini"
     className="inline-flex items-center justify-center gap-1 min-w-[84px] h-7 px-2 py-1 rounded-lg text-[10px] font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 transition-colors cursor-pointer"
    >
     <History className="w-3 h-3" />
     <span>Riwayat</span>
    </button>
   );
  }
  if (evalPos.actionType === 'CATAT_JASA') {
   return (
    <div className="flex items-center justify-center gap-1">
     <button
      type="button"
      onClick={() => setCurrentView(!isViewer && canViewFinancials ? 'cashflow' : 'daily-progress')}
      title="Pos Jasa/Upah dibayar lewat Mutasi Kas & progresnya terhitung otomatis di Kurva S / Laporan Harian"
      className={`inline-flex items-center justify-center gap-1 min-w-[76px] h-7 px-2 py-1 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${getActionVariantClass('indigo')}`}
     >
      <ClipboardCheck className="w-3 h-3" />
      <span>{!isViewer && canViewFinancials ? 'Kas Upah' : 'Kurva S'}</span>
     </button>
     <button
      type="button"
      onClick={() => setHistoryItem(item)}
      title="Lihat riwayat transaksi item ini"
      className="w-7 h-7 p-1 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center active:scale-95"
     >
      <History className="w-3.5 h-3.5" />
     </button>
    </div>
   );
  }
  if (evalPos.actionType === 'PAKAI') {
   return (
    <div className="flex items-center justify-center gap-1">
     <button
      type="button"
      onClick={() => onQuickMutate(item, 'KELUAR')}
      title={evalPos.actionTooltip}
      className={`inline-flex items-center justify-center gap-1 min-w-[76px] h-7 px-2 py-1 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${getActionVariantClass('rose')}`}
     >
      <ArrowUpRight className="w-3 h-3" />
      <span>Pakai</span>
     </button>
     <button
      type="button"
      onClick={() => setHistoryItem(item)}
      title="Lihat riwayat transaksi item ini"
      className="w-7 h-7 p-1 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center active:scale-95"
     >
      <History className="w-3.5 h-3.5" />
     </button>
    </div>
   );
  }
  return (
   <div className="flex items-center justify-center gap-1">
    <button
     type="button"
     onClick={() => onQuickMutate(item, 'MASUK')}
     title={evalPos.actionTooltip}
     className={`inline-flex items-center justify-center gap-1 min-w-[76px] h-7 px-2 py-1 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${getActionVariantClass(evalPos.actionVariant)}`}
    >
     <ArrowDownLeft className="w-3 h-3" />
     <span>Masuk</span>
    </button>
    <button
     type="button"
     onClick={() => setHistoryItem(item)}
     title="Lihat riwayat transaksi item ini"
     className="w-7 h-7 p-1 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center active:scale-95"
    >
     <History className="w-3.5 h-3.5" />
    </button>
   </div>
  );
 };

 const [expanded,setExpanded]=useState<Set<string>>(new Set());
 const sectionChildren=(id:string)=>boqSections.filter(s=>s.parent_id===id).sort((a,b)=>a.sort_order-b.sort_order);
 const sectionItems=(id:string)=>visible.filter(x=>x.parent_section_id===id).sort((a,b)=>(a.source_excel_row||0)-(b.source_excel_row||0));
 const hasMatch=(sectionId:string):boolean=>{
  if(!query.trim())return true;
  if(sectionItems(sectionId).length)return true;
  return sectionChildren(sectionId).some(c=>hasMatch(c.id));
 };
 const renderSection=(section:any,depth=0):React.ReactNode=>{
  const children=sectionChildren(section.id);const ownItems=sectionItems(section.id);
  if(!hasMatch(section.id))return null;
  const isOpen=expanded.has(section.id);
  const color=section.level===1?'bg-[#FFFF00] text-slate-900':section.level===2?'bg-[#92D050] text-slate-900':'bg-[#D9D9D9] text-slate-900';
  return <React.Fragment key={section.id}>
   <tr className={color}>
    <td colSpan={2} className="px-3 py-2" style={{paddingLeft:12+depth*18}}>
     <button onClick={()=>setExpanded(prev=>{const next=new Set(prev);next.has(section.id)?next.delete(section.id):next.add(section.id);return next;})} className="inline-flex items-center gap-2 text-left">
      <span className="font-mono text-[10px] font-bold">{section.node_code}</span><span className="font-bold">{section.description}</span><span className="text-[10px] opacity-70">L{section.level}</span>{isOpen?'▾':'▸'}
     </button>
    </td>
    <td className="px-3 py-2 text-[10px]">{section.item_count} item turunan</td>
    <td className="px-3 py-2 text-right font-mono">{section.source_qty==null?'—':Number(section.source_qty).toLocaleString('id-ID',{maximumFractionDigits:4})}</td>
    <td className="px-3 py-2">{section.source_uom||Object.keys(section.quantities_by_uom||{}).join(', ')||'—'}</td>
    <td colSpan={2} className="px-3 py-2 text-right font-semibold">{isViewer ? `${section.item_count} item` : formatRupiah(Number(section.calculated_total_price||0))}</td>
    <td colSpan={5} className="px-3 py-2 text-[10px]">{isViewer ? 'Akses Fisik QTY' : (Math.abs(Number(section.source_total_variance||0))>1?'Selisih subtotal sumber: '+formatRupiah(Number(section.source_total_variance)) :'Subtotal sesuai sumber') + ` · Jatah Klien: ${formatRupiah(Number(section.imk_total_price||0))}`}</td>
   </tr>
   {isOpen&&children.map(child=>renderSection(child,depth+1))}
   {isOpen&&ownItems.map(x=>{
    const pm = (physicalMaterials || []).find((p) => p.id === x.id || (p.budget_lines && p.budget_lines.some((bl) => bl.id === x.id)) || p.nama_barang === x.nama_barang);
    const evalPos = evaluateBoqPos(x, pm, stockMutations, evalContext);
    return (
     <tr key={x.id} className="border-b border-slate-100 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/40">
      <td className="px-3 py-2 font-mono text-[10px]">{x.kode_boq}</td>
      <td className="px-3 py-2">
       <div className="font-semibold">{x.nama_barang}</div>
       {!isViewer&&<div className="text-[10px] text-slate-400">{formatRupiah(x.harga_satuan)} / {x.satuan}</div>}
      </td>
      <td className="px-3 py-2 text-[10px]">{x.keterangan||'—'}</td>
      <td className="px-3 py-2 text-right font-mono">{x.qty_boq.toLocaleString('id-ID',{maximumFractionDigits:4})}</td>
      <td className="px-3 py-2">{x.satuan}</td>
      <td className="px-3 py-2 text-right font-mono text-emerald-600">{canReadInventory?(x.is_stock_item?x.qty_masuk_total.toLocaleString('id-ID',{maximumFractionDigits:4}):(x.qty_masuk_total>0?x.qty_masuk_total.toLocaleString('id-ID',{maximumFractionDigits:4}):'—')):'—'}</td>
      <td className="px-3 py-2 text-right font-mono text-rose-600">{canReadInventory?(x.qty_keluar_total>0?x.qty_keluar_total.toLocaleString('id-ID',{maximumFractionDigits:4}):(x.is_stock_item?'0':'—')):'—'}</td>
      <td className="px-3 py-2 text-right font-mono">{canReadInventory?x.qty_pemenuhan_sisa.toLocaleString('id-ID',{maximumFractionDigits:4}):'—'}</td>
      <td className="px-3 py-2 text-right font-mono">{canReadInventory&&x.is_stock_item?x.stok_saat_ini.toLocaleString('id-ID',{maximumFractionDigits:4}):canReadInventory?'— (Jasa)':'—'}</td>
      <td className="px-3 py-2 text-[10px]">{canReadInventory?(x.is_stock_item||x.qty_keluar_total>0?x.status_pemenuhan:'Jasa / non-stok'):'—'}</td>
      <td className="px-3 py-2 text-center">{canReadInventory?renderBoqStatusBadge(x, evalPos):<span className="text-[10px] text-slate-400">—</span>}</td>
      <td className="px-3 py-2 text-center">{renderActionButtons(x, evalPos)}</td>
     </tr>
    );
   })}
  </React.Fragment>;
 };
 if(!dataReady)return <div role="status" aria-live="polite" className="rounded-xl border bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">Memuat Master BOQ dan data stok proyek aktif…</div>;
 if(!activeProject||activeProject.workspace_id!==activeWorkspaceId)return <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800">Pilih proyek aktif untuk membuka Master BOQ dan Kontrol Stok. Data lama tidak ditampilkan di luar lingkup proyek aktif.</div>;
 if(dataError)return <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800"><p>Data Master BOQ / Gudang gagal dimuat: {dataError}</p><button onClick={()=>void refreshData()} className="mt-3 rounded-lg bg-rose-700 px-3 py-2 text-xs font-semibold text-white">Coba lagi</button></div>;
 if(!canReadBoq)return <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800">Izin baca BOQ pada proyek aktif diperlukan untuk melihat Master BOQ.</div>;
 return <div className="space-y-5">
  {!canReadInventory&&<div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">Izin baca gudang tidak tersedia. Master BOQ tetap dapat dilihat, tetapi saldo, status stok, dan riwayat mutasi disembunyikan.</div>}
  <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
   <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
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
          Master BOQ & Kontrol Stok
        </span>
      </div>
      <h1 className="text-xl font-bold text-slate-900 dark:text-white">Master BOQ & Kontrol Stok</h1>
      <p className="text-xs text-slate-500">Volume dan satuan kontrak bersumber dari Master BOQ yang diimpor. Saldo fisik dihitung penuh dari buku catatan mutasi.</p>
    </div>
    <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 shrink-0">
      <div className="rounded-lg bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 dark:bg-blue-950/40 dark:text-blue-300">
        {items.length} baris master dari basis data
      </div>
      {/* Banner Rata Kanan: words_PNG2 */}
      <div className="flex items-center justify-end self-center shrink-0">
        <img
          src="/words_PNG2.png"
          alt="Proyek Cair"
          className="h-12 sm:h-14 lg:h-16 w-auto max-w-[180px] sm:max-w-[240px] lg:max-w-[280px] object-contain drop-shadow-md dark:block hidden transition-transform hover:scale-105"
        />
        <img
          src="/words_light.png"
          alt="Proyek Cair"
          className="h-12 sm:h-14 lg:h-16 w-auto max-w-[180px] sm:max-w-[240px] lg:max-w-[280px] object-contain drop-shadow-md dark:hidden block transition-transform hover:scale-105"
        />
      </div>
    </div>
   </div>
   <div className="mt-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
    <div className="relative flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Cari kode BOQ, uraian, kategori..." className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"/></div>
    <div className="flex gap-1">{[{id:'ALL',label:'Semua BOQ'},{id:'STOCK',label:'Material stok'},{id:'SERVICE',label:'Jasa / non-stok'}].map(x=><button key={x.id} onClick={()=>setScope(x.id as any)} className={`rounded-lg px-3 py-2 text-xs font-semibold ${scope===x.id?'bg-blue-600 text-white':'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>{x.label}</button>)}</div>
   </div>
   <div className="mt-3 flex flex-wrap items-center gap-2">
    {activeRole !== 'Viewer/Pengamat' && canViewFinancials && (
     <button onClick={exportMasterCsv} className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300">Ekspor Master BOQ (CSV)</button>
    )}
    {canImport&&<label className="cursor-pointer rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">Pilih CSV untuk diimpor<input type="file" accept=".csv,text/csv" className="hidden" onChange={e=>{const file=e.target.files?.[0];if(file)readCsvFile(file);e.currentTarget.value='';}}/></label>}
    <span className="text-[10px] text-slate-500">Impor massal memerlukan izin buat BOQ; setiap perubahan dicatat di jejak audit.</span>
   </div>
   {csvPreview&&<div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800">
    <div className="flex justify-between text-xs font-semibold"><span>Pratinjau: {csvPreview.sections.length} kelompok · {csvPreview.items.length} item</span><button onClick={()=>setCsvPreview(null)} className="text-rose-600">Tutup</button></div>
    {csvPreview.errors.length>0?<ul className="mt-2 list-disc pl-5 text-[11px] text-rose-600">{csvPreview.errors.slice(0,10).map((x,i)=><li key={i}>{x}</li>)}</ul>:<p className="mt-1 text-[11px] text-emerald-700">Format sesuai. Impor akan memperbarui master berdasarkan kode BOQ dan mencatat perubahan pada jejak audit.</p>}
    <label className="mt-2 block text-[11px]">Alasan impor<input value={importReason} onChange={e=>setImportReason(e.target.value)} className="mt-1 w-full rounded border bg-white px-2 py-1.5 dark:bg-slate-900"/></label>
    <button disabled={!canImport||importBusy||csvPreview.errors.length>0||!csvPreview.items.length||importReason.trim().length<8} onClick={commitCsvImport} className="mt-2 rounded bg-blue-600 px-3 py-2 text-[11px] font-semibold text-white disabled:opacity-40">{importBusy?'Mengimpor…':'Konfirmasi Impor Massal'}</button>
   </div>}
   {importMessage&&<p role="status" aria-live="polite" className="mt-2 text-[11px] text-blue-700">{importMessage}</p>}
  </div>
  {dataReady&&boqSections.length>0&&<div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900"><div className="flex items-center justify-between border-b p-4 dark:border-slate-700"><div><h2 className="text-sm font-bold">Struktur Master BOQ</h2><p className="text-[10px] text-slate-500">4 tingkat hierarki; subtotal kelompok dihitung dari item turunan. Warna mengikuti master Excel.</p></div><button onClick={()=>setExpanded(expanded.size===boqSections.length?new Set():new Set(boqSections.map(x=>x.id)))} className="rounded border px-3 py-1.5 text-[10px]">{expanded.size===boqSections.length?'Tutup semua':'Buka semua'}</button></div><div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead className="bg-slate-50 text-[10px] uppercase text-slate-500 dark:bg-slate-800"><tr><th className="px-3 py-2">Kode / Kelompok / Item</th><th className="px-3 py-2">Uraian</th><th className="px-3 py-2">Kepemilikan</th><th className="px-3 py-2 text-right">Vol. BOQ</th><th className="px-3 py-2">Satuan</th><th className="px-3 py-2 text-right">Masuk</th><th className="px-3 py-2 text-right">Keluar</th><th className="px-3 py-2 text-right">Sisa penuhi</th><th className="px-3 py-2 text-right">Saldo</th><th className="px-3 py-2">Serapan</th><th className="px-3 py-2 text-center">Status Pos</th><th className="px-3 py-2 text-center">Aksi Cepat</th></tr></thead><tbody>{boqSections.filter(x=>!x.parent_id).sort((a,b)=>a.sort_order-b.sort_order).map(x=>renderSection(x))}</tbody></table></div></div>}
  {!canReadInventory&&<p className="sr-only">Izin baca gudang belum diberikan; data stok tidak ditampilkan.</p>}
  {!dataReady?<div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">Memuat master BOQ…</div>:visible.length===0?<div role="status" className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">{items.length===0?'Belum ada data Master BOQ pada proyek aktif.':'Tidak ada baris BOQ yang cocok dengan saringan.'}</div>:
  <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
   {canMassEditBoq&&boqMassEval.selectedCount>0&&(
    <div className="px-4 py-2.5 bg-blue-50 dark:bg-blue-950/60 border-b border-blue-200 dark:border-blue-800 flex flex-wrap items-center justify-between gap-2 text-xs">
     <div className="flex flex-wrap items-center gap-2">
      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-blue-600 text-white">{boqMassEval.selectedCount} Item BOQ Dipilih</span>
      <span className="text-[11px] text-blue-900 dark:text-blue-200 font-medium">{boqMassEval.smartHint}</span>
     </div>
     <div className="flex flex-wrap items-center gap-1.5">
      <button type="button" disabled={massEditBusy} onClick={()=>applyMassBoqAction('SET_CLIENT')} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 disabled:opacity-40 text-white text-[11px] font-bold cursor-pointer"><Building2 className="w-3.5 h-3.5"/><span>Jatah {clientLabel}</span></button>
      <button type="button" disabled={massEditBusy} onClick={()=>applyMassBoqAction('SET_CONTRACTOR')} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-[11px] font-bold cursor-pointer"><Layers className="w-3.5 h-3.5"/><span>Belanja {contractorLabel}</span></button>
      <button type="button" disabled={massEditBusy} onClick={()=>applyMassBoqAction(boqMassEval.serviceItemCount>0?'SET_STOCK':'SET_SERVICE')} className="px-2.5 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-800 disabled:opacity-40 text-white text-[11px] font-bold cursor-pointer">{boqMassEval.serviceItemCount>0?'Atur Material Stok':'Atur Jasa / Non-Stok'}</button>
      {boqMassEval.canDeleteAny&&<button type="button" disabled={massEditBusy} onClick={()=>applyMassBoqAction('DELETE_DRAFT')} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white text-[11px] font-bold cursor-pointer"><Trash2 className="w-3.5 h-3.5"/><span>Hapus Draf ({boqMassEval.deletableDraftItems.length})</span></button>}
      <button type="button" disabled={massEditBusy} onClick={()=>setSelectedBoqIds([])} className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 cursor-pointer">Batal</button>
     </div>
    </div>
   )}
   <div className="overflow-x-auto"><table className="w-full border-collapse text-left text-xs"><thead><tr className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500 dark:border-slate-700 dark:bg-slate-800">{canMassEditBoq&&<th className="px-2.5 py-3 text-center w-9"><input type="checkbox" aria-label="Pilih semua item BOQ yang tampil" checked={visible.length>0&&visible.slice(0,boqVisibleLimit).every(x=>selectedBoqIdSet.has(x.id))} onChange={e=>{const checked=e.target.checked;startTransition(()=>setSelectedBoqIds(checked?visible.slice(0,boqVisibleLimit).map(x=>x.id):[]));}} className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500 cursor-pointer"/></th>}<th className="px-3 py-3">Kode / Baris</th><th className="px-3 py-3">Uraian BOQ</th><th className="px-3 py-3">Kategori / Kepemilikan</th><th className="px-3 py-3 text-right">Target BOQ</th><th className="px-3 py-3">Satuan</th><th className="px-3 py-3 text-right">Total Masuk Fisik</th><th className="px-3 py-3 text-right">Terpakai di Pos</th><th className="px-3 py-3 text-right">Sisa Anggaran Pos</th><th className="px-3 py-3 text-right">Saldo Fisik Gudang</th><th className="px-3 py-3">Serapan Pos BOQ</th><th className="px-3 py-3 text-center">Status Pos</th><th className="px-3 py-3 text-center">Aksi Cepat</th></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{visible.slice(0,boqVisibleLimit).map(x=>{
    const pm = (physicalMaterials || []).find((p) => p.id === x.id || (p.budget_lines && p.budget_lines.some((bl) => bl.id === x.id)) || p.nama_barang === x.nama_barang);
    const evalPos = evaluateBoqPos(x, pm, stockMutations, evalContext);
    const isClientSupply = isClientProvidedRemark(x.keterangan, tenantBranding?.clientName);
    const isSelectedBoq = selectedBoqIdSet.has(x.id);
    return (
     <tr key={x.id} className={isSelectedBoq ? 'bg-blue-50/70 dark:bg-blue-950/30' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'}>
      {canMassEditBoq&&<td className="px-2.5 py-3 text-center"><input type="checkbox" aria-label={`Pilih BOQ ${x.nama_barang}`} checked={isSelectedBoq} onChange={e=>{const checked=e.target.checked;setSelectedBoqIds(prev=>checked?(prev.includes(x.id)?prev:[...prev,x.id]):prev.filter(id=>id!==x.id));}} className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500 cursor-pointer"/></td>}
      <td className="whitespace-nowrap px-3 py-3"><div className="font-mono font-semibold text-slate-800 dark:text-slate-200">{x.kode_boq}</div><div className="text-[10px] text-slate-400">Baris Excel {x.source_excel_row??x.source_row}</div></td>
      <td className="min-w-[240px] px-3 py-3"><div className="font-semibold text-slate-900 dark:text-white">{x.nama_barang}</div>{!isViewer&&<div className="mt-1 text-[10px] text-slate-500">{formatRupiah(x.harga_satuan)} / {x.satuan}</div>}</td>
      <td className="min-w-[190px] px-3 py-3">
       <div className="text-slate-600 dark:text-slate-300">{x.kategori}</div>
       <div className={`mt-1 text-[10px] font-semibold ${isClientSupply ? 'text-purple-600 dark:text-purple-400' : 'text-slate-400'}`}>
        {isClientSupply ? `Jatah Klien (${clientLabel})` : (x.keterangan || `Kepemilikan ${contractorLabel}`)}
       </div>
       <div className="mt-1 text-[10px] text-slate-400">{x.is_stock_item?(canMutate?'Dikontrol mutasi fisik':'Material stok • hanya baca'):'Jasa / non-stok'}</div>
      </td>
      <td className="px-3 py-3 text-right font-mono font-semibold text-slate-800 dark:text-slate-200">{x.qty_boq.toLocaleString('id-ID',{maximumFractionDigits:4})}</td>
      <td className="px-3 py-3 font-mono text-slate-600 dark:text-slate-300">{x.satuan}</td>
      <td className="px-3 py-3 text-right font-mono font-semibold text-emerald-700 dark:text-emerald-400">{canReadInventory?(x.is_stock_item?x.qty_masuk_total.toLocaleString('id-ID',{maximumFractionDigits:4}):(x.qty_masuk_total>0?x.qty_masuk_total.toLocaleString('id-ID',{maximumFractionDigits:4}):'—')):'—'}</td>
      <td className="px-3 py-3 text-right font-mono text-rose-700 dark:text-rose-400">{canReadInventory?(x.qty_keluar_total>0?x.qty_keluar_total.toLocaleString('id-ID',{maximumFractionDigits:4}):(x.is_stock_item?'0':'—')):'—'}</td>
      <td className="px-3 py-3 text-right font-mono font-semibold text-amber-700 dark:text-amber-400">{canReadInventory?x.qty_pemenuhan_sisa.toLocaleString('id-ID',{maximumFractionDigits:4}):'—'}</td>
      <td className="px-3 py-3 text-right font-mono font-semibold text-slate-900 dark:text-white">{canReadInventory&&x.is_stock_item?x.stok_saat_ini.toLocaleString('id-ID',{maximumFractionDigits:4}):canReadInventory?'— (Jasa)':'—'}</td>
      <td className="min-w-[145px] px-3 py-3">{!canReadInventory?<span className="text-[10px] text-slate-400">—</span>:!x.is_stock_item?(()=>{const svc=computeServiceBoqProgressFromSchedule(x,projectSchedule,undefined,clientLabel);const pct=svc.progressPct;return <div><div className="flex items-center justify-between gap-2 text-[10px]"><span className="font-semibold text-indigo-700 dark:text-indigo-300">{pct>=100?'Tuntas':pct>0?'Berjalan (Kurva S)':'Sesuai Jadwal'}</span><span className="font-mono text-slate-500">{pct.toLocaleString('id-ID',{maximumFractionDigits:1})}%</span></div><div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-700"><div className={`h-full rounded-full ${pct>=100?'bg-emerald-500':'bg-indigo-500'}`} style={{width:`${Math.min(pct,100)}%`}}/></div><div className="mt-1 text-[9px] text-slate-400">{svc.basisLabel}</div></div>;})():<div><div className="flex items-center justify-between gap-2 text-[10px]"><span className="font-semibold text-slate-700 dark:text-slate-200">{x.status_pemenuhan}</span><span className="font-mono text-slate-500">{x.progress_pemenuhan.toLocaleString('id-ID',{maximumFractionDigits:1})}%</span></div><div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-700"><div className={`h-full rounded-full ${x.status_pemenuhan==='Terpenuhi'?'bg-emerald-500':x.status_pemenuhan==='Melebihi BOQ'?'bg-violet-500':'bg-blue-500'}`} style={{width:`${Math.min(x.progress_pemenuhan,100)}%`}}/></div><div className="mt-1 text-[9px] text-slate-400">Masuk kumulatif ÷ Qty BOQ</div></div>}</td>
      <td className="px-3 py-3 text-center">{canReadInventory?renderBoqStatusBadge(x, evalPos):<span className="text-[10px] text-slate-400">—</span>}</td>
      <td className="px-3 py-3 text-center">{renderActionButtons(x, evalPos)}</td>
     </tr>
    );
   })}</tbody></table></div>
   {visible.length>boqVisibleLimit&&(
    <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex flex-wrap items-center justify-between gap-2 text-xs">
     <span className="text-slate-600 dark:text-slate-300">Menampilkan <strong>{boqVisibleLimit}</strong> dari <strong>{visible.length}</strong> pos BOQ</span>
     <div className="flex items-center gap-2">
      <button type="button" onClick={()=>startTransition(()=>setBoqVisibleLimit(p=>p+60))} className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-[11px] cursor-pointer">Tampilkan 60 Berikutnya</button>
      <button type="button" onClick={()=>startTransition(()=>setBoqVisibleLimit(visible.length))} className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-[11px] cursor-pointer">Tampilkan Semua</button>
     </div>
    </div>
   )}
   <div className="flex items-center gap-2 border-t border-slate-100 px-4 py-3 text-[10px] text-slate-500 dark:border-slate-800"><ClipboardList className="h-3.5 w-3.5"/>Prinsip operasional terpadu: Pemasukan disatukan (penerimaan fisik bertambah di kartu stok gudang tanpa pemecahan pos fiktif), sedangkan pengeluaran dirincikan (pemakaian memotong saldo fisik gudang sekaligus mencatat serapan riil pada pos anggaran BOQ terkait).</div></div>}
  {confirmDeleteDraftOpen&&(
   <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4">
    <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
     <h3 className="text-sm font-bold text-slate-900 dark:text-white">Nonaktifkan Item BOQ Draf?</h3>
     <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">
      Sebanyak <strong>{boqMassEval.deletableDraftItems.length}</strong> item BOQ draf yang belum pernah bertransaksi akan dinonaktifkan.
      {boqMassEval.protectedHistoryItems.length>0?` (${boqMassEval.protectedHistoryItems.length} item yang sudah memiliki riwayat transaksi tetap dilindungi otomatis.)`:''}
     </p>
     <div className="mt-4 flex items-center justify-end gap-2">
      <button type="button" onClick={()=>setConfirmDeleteDraftOpen(false)} className="rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">Batal</button>
      <button type="button" onClick={()=>{setConfirmDeleteDraftOpen(false);void applyMassBoqAction('DELETE_DRAFT',true);}} className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-rose-700">Ya, Nonaktifkan</button>
     </div>
    </div>
   </div>
  )}
  {historyItem&&canReadInventory&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"><div className="max-h-[85vh] w-full max-w-4xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900"><div className="flex items-center justify-between border-b p-4 dark:border-slate-700"><div><h2 className="text-sm font-bold text-slate-900 dark:text-white">Riwayat mutasi item</h2><p className="text-xs text-slate-500">{historyItem.kode_boq} · {historyItem.nama_barang}</p></div><button onClick={()=>setHistoryItem(null)} className="rounded p-2 hover:bg-slate-100 dark:hover:bg-slate-800"><X className="h-4 w-4"/></button></div><div className="max-h-[70vh] overflow-auto"><table className="w-full text-left text-xs"><thead className="sticky top-0 bg-slate-50 dark:bg-slate-800"><tr><th className="p-3">Waktu</th><th className="p-3">Jenis</th><th className="p-3">Jumlah</th><th className="p-3">Asal</th><th className="p-3">Tujuan</th><th className="p-3">Pihak</th><th className="p-3">Dicatat oleh</th><th className="p-3">Referensi / Catatan</th></tr></thead><tbody>{stockMutations.filter(m=>m.barang_id===historyItem.id).map(m=><tr key={m.id} className="border-t dark:border-slate-800"><td className="p-3 whitespace-nowrap">{new Date(m.tanggal).toLocaleString('id-ID')}</td><td className="p-3">{m.jenis}</td><td className="p-3 font-mono">{m.jumlah} {m.satuan}</td><td className="p-3">{m.source_name||'—'}</td><td className="p-3">{m.destination_name||m.tujuan_keperluan||'—'}</td><td className="p-3">{m.pic_penerima_penyerah}</td><td className="p-3">{m.created_by_name||'—'}</td><td className="p-3">{m.nomor_surat_jalan||m.catatan||'—'}</td></tr>)}</tbody></table>{stockMutations.filter(m=>m.barang_id===historyItem.id).length===0&&<p className="p-8 text-center text-xs text-slate-500">Belum ada riwayat mutasi untuk item ini.</p>}</div></div></div>}
 </div>;
};
