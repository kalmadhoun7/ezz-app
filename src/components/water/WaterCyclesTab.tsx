import React, { useMemo, useState } from 'react';
import { History, Lock, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { Modal } from '../common/Modal';
import { AddPastWaterCycleModal } from './AddPastWaterCycleModal';
import {
  deleteOpenWaterCycle,
  deriveWaterCycleTitle,
  updateOpenWaterCycle,
  updateWaterCycleTitle,
} from '../../db/waterService';
import { formatCurrency, formatDateAr, formatWaterCups } from '../../utils/format';
import type {
  Cycle,
  Settings,
  User,
  WaterCycle,
  WaterReading,
  WaterResident,
} from '../../types/models';

interface WaterCyclesTabProps {
  openCycle: WaterCycle | undefined;
  extraOpenCycles?: WaterCycle[];
  closedCycles: WaterCycle[];
  allWaterCycles: WaterCycle[];
  electricityCycles: Cycle[];
  residents: WaterResident[];
  electricityUsers: User[];
  readings: WaterReading[];
  settings: Settings;
  onOpenCycleClick: () => void;
  onStartClosingWizard: () => void;
}

export const WaterCyclesTab: React.FC<WaterCyclesTabProps> = ({
  openCycle,
  extraOpenCycles = [],
  closedCycles,
  allWaterCycles,
  electricityCycles,
  residents,
  electricityUsers,
  readings,
  settings,
  onOpenCycleClick,
  onStartClosingWizard,
}) => {
  const [editingCycle, setEditingCycle] = useState<WaterCycle | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editLinkedElecId, setEditLinkedElecId] = useState<number | ''>('');
  const [pastModalOpen, setPastModalOpen] = useState(false);
  const [editingClosedCycle, setEditingClosedCycle] = useState<WaterCycle | null>(null);
  const [error, setError] = useState('');
  const [cycleSearch, setCycleSearch] = useState('');

  const filteredClosedCycles = useMemo(() => {
    const term = cycleSearch.trim().toLocaleLowerCase('ar');
    if (!term) return closedCycles;
    return closedCycles.filter((cycle) =>
      `${cycle.title} ${formatDateAr(cycle.start_date)} ${cycle.end_date ? formatDateAr(cycle.end_date) : ''}`
        .toLocaleLowerCase('ar').includes(term)
    );
  }, [closedCycles, cycleSearch]);

  const availableElectricityForOpen = useMemo(() => {
    const linkedByOthers = new Set(
      allWaterCycles
        .filter((wc) => wc.id !== openCycle?.id)
        .map((wc) => wc.linked_electricity_cycle_id)
        .filter((id): id is number => id !== null)
    );
    return electricityCycles.filter((ec) => ec.id && !linkedByOthers.has(ec.id));
  }, [allWaterCycles, electricityCycles, openCycle?.id]);

  const linkedElecCycle = useMemo(
    () =>
      openCycle?.linked_electricity_cycle_id
        ? electricityCycles.find((c) => c.id === openCycle.linked_electricity_cycle_id)
        : undefined,
    [electricityCycles, openCycle?.linked_electricity_cycle_id]
  );

  const totalCups = readings.reduce((s, r) => s + r.consumption_thousandths, 0);

  const handleDeleteOpen = async () => {
    if (!openCycle?.id) return;
    setError('');
    const msg =
      readings.length > 0
        ? `هل تريد حذف دورة المياه المفتوحة "${openCycle.title}"؟ سيتم حذف ${readings.length} قراءة مسجلة بداخلها أيضاً.`
        : `هل تريد حذف دورة المياه المفتوحة "${openCycle.title}"؟`;
    if (!window.confirm(msg)) return;
    try {
      await deleteOpenWaterCycle(openCycle.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حذف دورة المياه');
    }
  };

  return (
    <div className="space-y-5">
      <header className="px-1"><h1 className="text-xl font-extrabold text-brand-secondary-900">دورات المياه</h1><p className="mt-1 text-xs text-slate-500">الدورة الحالية وسجل دورات المياه السابقة</p></header>
      {openCycle ? (
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <div>
              <span className="rounded-full bg-brand-secondary-100 px-2.5 py-0.5 text-[11px] font-bold text-brand-secondary-800">
                دورة المياه النشطة
              </span>
              <div className="mt-1 flex items-center gap-1.5">
                <h2 className="text-base font-bold text-slate-900">{openCycle.title}</h2>
                <button
                  type="button"
                  aria-label="تعديل دورة المياه"
                  onClick={() => {
                    setEditingCycle(openCycle);
                    setEditTitle(openCycle.title);
                    setEditLinkedElecId(openCycle.linked_electricity_cycle_id ?? '');
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="حذف الدورة المفتوحة"
                  onClick={handleDeleteOpen}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-rose-500 hover:bg-rose-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <p className="text-xs text-slate-500">
                بدأت في {formatDateAr(openCycle.start_date)}
              </p>
              {linkedElecCycle && (
                <p className="text-[11px] font-semibold text-brand-secondary-700">
                  مرتبطة مع: {linkedElecCycle.title}
                </p>
              )}
            </div>
            <div className="text-left">
              <p className="text-xs text-slate-500">إجمالي الأكواب</p>
              <p className="text-base font-bold tabular-nums text-brand-secondary-700">
                {formatWaterCups(totalCups)} كوب
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onStartClosingWizard}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white hover:bg-slate-800"
          >
            <Lock className="h-4 w-4" />
            <span>إقفال دورة المياه ومطابقتها مع الكهرباء</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3 rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-center">
          <p className="text-sm font-bold text-slate-700">
            لا توجد دورة مياه مفتوحة حالياً
          </p>
          <button
            type="button"
            onClick={onOpenCycleClick}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-brand-secondary-700 px-5 text-sm font-bold text-white hover:bg-brand-secondary-800"
          >
            <Plus className="h-4 w-4" />
            <span>فتح دورة مياه جديدة</span>
          </button>
        </div>
      )}

      {error && (
        <p className="rounded-xl bg-rose-50 p-3 text-xs font-bold text-rose-700">
          {error}
        </p>
      )}

      {extraOpenCycles.length > 0 && (
        <div className="space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-3.5">
          <h3 className="text-xs font-bold text-amber-900">
            دورات مياه مفتوحة إضافية ({extraOpenCycles.length})
          </h3>
          {extraOpenCycles.map((ec) => (
            <div
              key={ec.id}
              className="flex items-center justify-between gap-2 rounded-xl bg-white p-2.5 text-xs"
            >
              <div>
                <p className="font-bold text-slate-900">{ec.title}</p>
                <p className="text-[11px] text-slate-500">
                  بدأت في {formatDateAr(ec.start_date)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingClosedCycle(ec);
                  setPastModalOpen(true);
                }}
                className="min-h-[36px] rounded-lg bg-brand-secondary-700 px-3 font-bold text-white hover:bg-brand-secondary-800"
              >
                إقفال / تعديل
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-800">
            أرشيف دورات المياه المغلقة ({closedCycles.length})
          </h3>
          <button
            type="button"
            onClick={() => setPastModalOpen(true)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-brand-secondary-200 bg-brand-secondary-50 px-3 text-xs font-bold text-brand-secondary-800 hover:bg-brand-secondary-100"
          >
            <History className="h-3.5 w-3.5" />
            <span>إضافة دورة مياه سابقة (مغلقة)</span>
          </button>
        </div>
        {closedCycles.length > 0 && <label className="flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-3"><Search className="h-4 w-4 shrink-0 text-slate-400" /><input aria-label="البحث في دورات المياه المغلقة" value={cycleSearch} onChange={(event) => setCycleSearch(event.target.value)} placeholder="ابحث عن دورة بالاسم أو التاريخ" className="min-h-10 w-full border-0 bg-transparent text-sm outline-none" /></label>}
        {filteredClosedCycles.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-4 text-center text-xs text-slate-500">
            لا توجد دورات مياه مغلقة بعد.
          </div>
        ) : (
          <div className="space-y-2">
            {filteredClosedCycles.map((c) => (
              <div
                key={c.id}
                className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <h4 className="text-sm font-bold text-slate-900">{c.title}</h4>
                      <button
                        type="button"
                        aria-label="تعديل اسم الدورة"
                        onClick={() => {
                          setEditingCycle(c);
                          setEditTitle(c.title);
                        }}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="text-xs text-slate-500">
                      سعر الكوب: {formatCurrency(c.price_per_cup_agorot)}{' '}
                      {settings.currency_symbol}
                    </p>
                    {(c.water_deficit_agorot ?? 0) > 0 && (
                      <span className="mt-1 inline-block rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-800">
                        تحذير: دورة مغلقة مع عجز في الفاتورة
                      </span>
                    )}
                  </div>
                  <div className="text-left tabular-nums">
                    <p className="text-xs font-bold text-brand-secondary-700">
                      {formatWaterCups(c.total_cups_thousandths)} كوب
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {formatCurrency(c.building_electricity_amount_agorot)}{' '}
                      {settings.currency_symbol}
                    </p>
                  </div>
                </div>

                {(c.water_deficit_agorot ?? 0) > 0 && (
                  <div className="grid grid-cols-3 gap-2 rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-[11px] tabular-nums">
                    <div>
                      <p className="text-rose-700">إجمالي الفواتير المطلوبة</p>
                      <p className="font-bold text-slate-900">
                        {formatCurrency(
                          c.total_required_bill_agorot ?? c.building_net_bill_agorot ?? 0
                        )}{' '}
                        {settings.currency_symbol}
                      </p>
                    </div>
                    <div>
                      <p className="text-rose-700">إجمالي المحصّل النهائي</p>
                      <p className="font-bold text-slate-900">
                        {formatCurrency(
                          c.total_collected_final_agorot ??
                            c.water_cups_net_total_agorot ??
                            0
                        )}{' '}
                        {settings.currency_symbol}
                      </p>
                    </div>
                    <div>
                      <p className="text-rose-700">قيمة العجز</p>
                      <p className="font-bold text-rose-800">
                        {formatCurrency(c.water_deficit_agorot ?? 0)}{' '}
                        {settings.currency_symbol}
                      </p>
                    </div>
                  </div>
                )}

                <div className="border-t border-slate-100 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingClosedCycle(c);
                      setPastModalOpen(true);
                    }}
                    className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-brand-secondary-200 bg-brand-secondary-50 px-3 text-xs font-bold text-brand-secondary-900 hover:bg-brand-secondary-100"
                  >
                    <Pencil className="h-4 w-4" />
                    <span>تعديل الدورة</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <Modal
        open={!!editingCycle}
        onClose={() => setEditingCycle(null)}
        title={
          editingCycle?.status === 'OPEN'
            ? 'تعديل دورة المياه المفتوحة'
            : 'تعديل اسم دورة المياه'
        }
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!editingCycle?.id) return;
            setError('');
            try {
              if (editingCycle.status === 'OPEN') {
                await updateOpenWaterCycle(editingCycle.id, {
                  title: editTitle,
                  linked_electricity_cycle_id:
                    editLinkedElecId !== '' ? Number(editLinkedElecId) : null,
                });
              } else {
                await updateWaterCycleTitle(editingCycle.id, editTitle);
              }
              setEditingCycle(null);
            } catch (err) {
              setError(err instanceof Error ? err.message : 'تعذر تعديل الدورة');
            }
          }}
          className="space-y-4"
        >
          {editingCycle?.status === 'OPEN' && (
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                دورة الكهرباء المرتبطة:
              </label>
              <select
                value={editLinkedElecId}
                onChange={(e) => {
                  const val = e.target.value ? Number(e.target.value) : '';
                  setEditLinkedElecId(val);
                  if (val !== '') {
                    const chosen = availableElectricityForOpen.find((c) => c.id === val);
                    if (chosen) {
                      setEditTitle(deriveWaterCycleTitle(chosen.title));
                    }
                  }
                }}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-900"
              >
                {availableElectricityForOpen.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title} ({c.status === 'OPEN' ? 'مفتوحة' : 'مغلقة'})
                  </option>
                ))}
                <option value="">بدون ربط بدورة كهرباء</option>
              </select>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-bold text-slate-700">
              اسم دورة المياه:
            </label>
            <input
              type="text"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm font-bold"
              autoFocus
            />
          </div>
          <button
            type="submit"
            className="min-h-[44px] w-full rounded-xl bg-brand-secondary-700 px-4 text-sm font-bold text-white"
          >
            حفظ التعديلات
          </button>
        </form>
      </Modal>

      <AddPastWaterCycleModal
        open={pastModalOpen}
        onClose={() => {
          setPastModalOpen(false);
          setEditingClosedCycle(null);
        }}
        electricityCycles={electricityCycles}
        waterCycles={allWaterCycles}
        residents={residents}
        electricityUsers={electricityUsers}
        settings={settings}
        editingCycle={editingClosedCycle}
        canReopenAsActive={
          !!editingClosedCycle &&
          editingClosedCycle.id === closedCycles[0]?.id &&
          readings.length === 0
        }
      />
    </div>
  );
};
