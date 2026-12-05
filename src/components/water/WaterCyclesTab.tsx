import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { History, Lock, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { Modal } from '../common/Modal';
import { AddPastWaterCycleModal } from './AddPastWaterCycleModal';
import { EditWaterReadingModal } from './EditWaterReadingModal';
import { db } from '../../db/database';
import {
  computeWaterCyclePricing,
  deleteOpenWaterCycle,
  deriveWaterCycleTitle,
  getElectricityUserCycleBreakdown,
  getLastWaterReadingForResident,
  updateOpenWaterCycle,
  updateWaterCycleTitle,
} from '../../db/waterService';
import { formatCurrency, formatDateAr, formatDateTimeAr, formatKwh, formatWaterCups } from '../../utils/format';
import { parseWaterToThousandths } from '../../utils/math';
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
  const [editingReading, setEditingReading] = useState<WaterReading | null>(null);
  const [readingsViewCycle, setReadingsViewCycle] = useState<WaterCycle | null>(null);

  const residentMap = useMemo(
    () => new Map(residents.map((r) => [r.id!, r])),
    [residents]
  );

  const previousWaterByResident = useLiveQuery(async () => {
    const map: Record<number, number> = {};
    for (const r of residents) {
      if (r.id === undefined) continue;
      map[r.id] = await getLastWaterReadingForResident(r.id);
    }
    return map;
  }, [residents, readings]);

  const tempReadingsList = useMemo(() => {
    if (!openCycle || !previousWaterByResident || !openCycle.temp_readings) return [];
    const list: Array<WaterReading & { isTemp: true }> = [];
    for (const r of residents) {
      if (r.id === undefined) continue;
      const prevThousandths = previousWaterByResident[r.id] ?? 0;
      const rawInput = openCycle.temp_readings[r.id];
      if (rawInput === undefined) continue;
      const parsed = parseWaterToThousandths(rawInput);
      if (parsed === null || parsed <= prevThousandths) continue;
      list.push({
        water_cycle_id: openCycle.id ?? 0,
        resident_id: r.id,
        prev_reading_thousandths: prevThousandths,
        curr_reading_thousandths: parsed,
        consumption_thousandths: parsed - prevThousandths,
        recorded_at: openCycle.start_date,
        notes: '',
        isTemp: true,
      });
    }
    return list;
  }, [openCycle, previousWaterByResident, residents]);

  const cycleModalReadings = useLiveQuery(async () => {
    if (!readingsViewCycle?.id) return [];
    const arr = await db.water_readings
      .where('water_cycle_id')
      .equals(readingsViewCycle.id)
      .toArray();
    const saved: Array<WaterReading & { isTemp?: boolean }> = arr.map((r) => ({ ...r, isTemp: false }));
    const combined =
      readingsViewCycle.status === 'OPEN' && readingsViewCycle.id === openCycle?.id
        ? [...saved, ...tempReadingsList]
        : saved;
    return combined.sort(
      (a, b) =>
        a.prev_reading_thousandths - b.prev_reading_thousandths ||
        a.curr_reading_thousandths - b.curr_reading_thousandths ||
        (a.id ?? 0) - (b.id ?? 0)
    );
  }, [readingsViewCycle?.id, readingsViewCycle?.status, openCycle?.id, tempReadingsList]);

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

  const effectiveOpenReadings = useMemo(
    () => [...readings, ...tempReadingsList],
    [readings, tempReadingsList]
  );
  const totalCups = effectiveOpenReadings.reduce((s, r) => s + r.consumption_thousandths, 0);
  const coveredResidents = new Set(effectiveOpenReadings.map((reading) => reading.resident_id)).size;
  const readingProgress = residents.length ? Math.min(100, Math.round(coveredResidents / residents.length * 100)) : 0;
  const targetElecCycleId = openCycle?.linked_electricity_cycle_id ?? electricityCycles.find((cycle) => cycle.status === 'OPEN')?.id ?? null;
  const sourceElecUserId = openCycle?.source_electricity_user_id ?? settings.water_source_electricity_user_id ?? null;
  const buildingBreakdown = useLiveQuery(async () => {
    if (!targetElecCycleId || !sourceElecUserId) return null;
    return getElectricityUserCycleBreakdown(targetElecCycleId, sourceElecUserId);
  }, [targetElecCycleId, sourceElecUserId, readings.length, electricityCycles]);
  const readingByResident = useMemo(() => {
    const map = new Map<number, WaterReading>();
    for (const r of effectiveOpenReadings) {
      const existing = map.get(r.resident_id);
      if (!existing) {
        map.set(r.resident_id, { ...r });
      } else {
        map.set(r.resident_id, {
          ...existing,
          curr_reading_thousandths: Math.max(existing.curr_reading_thousandths, r.curr_reading_thousandths),
          consumption_thousandths: existing.consumption_thousandths + r.consumption_thousandths,
        });
      }
    }
    return map;
  }, [effectiveOpenReadings]);
  const estimatedPricePerCupAgorot = useMemo(() => {
    if (!buildingBreakdown || totalCups <= 0) return 0;
    return computeWaterCyclePricing({
      residents,
      readingByResident,
      buildingGrossAgorot: buildingBreakdown.grossAmountAgorot,
      buildingNetAgorot: buildingBreakdown.netAmountAgorot,
      discountMode: 'NET_BUILDING_BILL',
    }).standardPricePerCupAgorot;
  }, [buildingBreakdown, totalCups, residents, readingByResident]);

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
    <div className="space-y-6 pb-4">
      <header className="px-1 pt-1">
        <p className="text-xs font-bold text-brand-secondary-700">إدارة المياه</p>
        <h1 className="mt-0.5 text-2xl font-extrabold tracking-tight text-brand-900">الدورات</h1>
        <p className="mt-1 text-xs text-slate-500">تابع دورة المياه الحالية وراجع الدورات المغلقة.</p>
      </header>
      {openCycle ? (
        <section
          onClick={() => setReadingsViewCycle(openCycle)}
          className="cursor-pointer space-y-3 rounded-3xl border border-brand-secondary-200 bg-white p-3.5 shadow-sm shadow-brand-900/[0.04] transition hover:border-brand-secondary-300 sm:p-4"
        >
          <div className="flex flex-col gap-3 rounded-2xl bg-brand-700 p-4 text-white sm:flex-row sm:items-start sm:justify-between">
            <div>
              <span className="rounded-full bg-brand-secondary-300/20 px-2.5 py-1 text-[11px] font-bold text-brand-secondary-200">
                دورة المياه النشطة
              </span>
              <div className="mt-1 flex items-center gap-1.5">
                <h2 className="text-lg font-extrabold text-white">{openCycle.title}</h2>
                <button
                  type="button"
                  aria-label="تعديل دورة المياه"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingCycle(openCycle);
                    setEditTitle(openCycle.title);
                    setEditLinkedElecId(openCycle.linked_electricity_cycle_id ?? '');
                  }}
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-white/70 hover:bg-white/10 hover:text-white"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="حذف الدورة المفتوحة"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDeleteOpen();
                  }}
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-white/70 hover:bg-rose-500/20 hover:text-white"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <p className="mt-1 text-xs text-white/65">
                بدأت في {formatDateAr(openCycle.start_date)}
              </p>
              <span className={`mt-2 inline-flex rounded-lg px-2.5 py-1 text-[11px] font-bold ${openCycle.linked_electricity_cycle_id ? 'bg-brand-secondary-300/20 text-brand-secondary-200' : 'bg-white/10 text-white/70'}`}>
                {openCycle.linked_electricity_cycle_id
                  ? `مرتبطة بالكهرباء${linkedElecCycle ? ` · ${linkedElecCycle.title}` : ''}`
                  : 'بدون ربط كهربائي'}
              </span>
            </div>
            <div className="shrink-0 rounded-xl border border-white/10 bg-white/[0.07] px-3 py-2 text-left">
              <p className="text-[10px] text-white/60">إجمالي الاستهلاك</p>
              <p className="mt-0.5 text-base font-extrabold tabular-nums text-accent-300">
                {formatWaterCups(totalCups)} كوب
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-2xl bg-brand-secondary-50 p-3"><p className="text-[11px] text-slate-500">تغطية القراءات</p><p className="mt-1 font-extrabold text-brand-900">{coveredResidents} من {residents.length} · {readingProgress}%</p><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-brand-secondary-200"><div className="h-full rounded-full bg-accent-400" style={{ width: `${readingProgress}%` }} /></div></div>
            <div className="rounded-2xl bg-brand-secondary-50 p-3"><p className="text-[11px] text-slate-500">سعر الكوب التقديري</p><p className="mt-1 font-extrabold text-brand-900">{totalCups > 0 && buildingBreakdown ? `${formatCurrency(estimatedPricePerCupAgorot)} ${settings.currency_symbol}` : '—'}</p></div>
            <div className="rounded-2xl bg-brand-secondary-50 p-3"><p className="text-[11px] text-slate-500">تكلفة فاتورة المياه</p><p className="mt-1 font-extrabold text-brand-900">{buildingBreakdown ? `${formatCurrency(buildingBreakdown.netAmountAgorot)} ${settings.currency_symbol}` : '—'}</p></div>
            <div className="rounded-2xl bg-brand-secondary-50 p-3"><p className="text-[11px] text-slate-500">السحب من الكهرباء</p><p className="mt-1 font-extrabold text-brand-900">{buildingBreakdown ? `${formatKwh(buildingBreakdown.kwhTenths)} kwh` : '—'}</p></div>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onStartClosingWizard();
            }}
            className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-accent-400 px-4 text-sm font-extrabold text-brand-900 shadow-sm transition hover:bg-accent-300"
          >
            <Lock className="h-4 w-4" />
            <span>إقفال دورة المياه ومطابقتها مع الكهرباء</span>
          </button>
        </section>
      ) : (
        <div className="space-y-3 rounded-3xl border border-dashed border-brand-secondary-200 bg-white p-7 text-center shadow-sm">
          <p className="text-base font-extrabold text-brand-900">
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

      {/* Open water cycle readings moved to WaterAddReadingTab */}

      {error && (
        <p className="rounded-xl bg-rose-50 p-3 text-xs font-bold text-rose-700">
          {error}
        </p>
      )}

      {extraOpenCycles.length > 0 && (
        <div className="space-y-2 rounded-2xl border border-accent-300 bg-accent-50 p-3.5">
          <h3 className="text-xs font-bold text-accent-900">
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

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-brand-900">أرشيف الدورات</h3>
            <p className="mt-0.5 text-xs text-slate-500">{cycleSearch.trim() ? `${filteredClosedCycles.length} من ${closedCycles.length} دورة` : `${closedCycles.length} دورة مغلقة`}</p>
          </div>
          <button
            type="button"
            onClick={() => setPastModalOpen(true)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-brand-secondary-200 bg-brand-secondary-50 px-3 text-xs font-bold text-brand-secondary-800 hover:bg-brand-secondary-100"
          >
            <History className="h-3.5 w-3.5" />
            <span>إضافة دورة مياه سابقة (مغلقة)</span>
          </button>
        </div>
        {closedCycles.length > 0 && <label className="flex min-h-12 items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 shadow-sm"><Search className="h-4 w-4 shrink-0 text-slate-400" /><input aria-label="البحث في دورات المياه المغلقة" value={cycleSearch} onChange={(event) => setCycleSearch(event.target.value)} placeholder="ابحث بالاسم أو التاريخ" className="min-h-10 w-full border-0 bg-transparent text-sm outline-none" /></label>}
        {filteredClosedCycles.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-4 text-center text-xs text-slate-500">
            {cycleSearch.trim() ? 'لا توجد دورات تطابق البحث.' : 'لا توجد دورات مياه مغلقة بعد.'}
          </div>
        ) : (
          <div className="space-y-2">
            {filteredClosedCycles.map((c) => (
              <div
                key={c.id}
                onClick={() => setReadingsViewCycle(c)}
                className="cursor-pointer space-y-3 rounded-3xl border border-slate-200/80 bg-white p-4 shadow-sm shadow-brand-900/[0.03] transition hover:border-brand-secondary-300"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <h4 className="text-sm font-bold text-slate-900">{c.title}</h4>
                      <button
                        type="button"
                        aria-label="تعديل اسم الدورة"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingCycle(c);
                          setEditTitle(c.title);
                        }}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="text-xs text-slate-500">
                      {formatDateAr(c.start_date)}{c.end_date ? ` — ${formatDateAr(c.end_date)}` : ''}
                    </p>
                    <p className="mt-1 text-[11px] font-semibold text-slate-500">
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

                <div
                  onClick={(e) => e.stopPropagation()}
                  className="border-t border-slate-100 pt-2"
                >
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
      </section>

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
      <EditWaterReadingModal
        reading={editingReading}
        residents={residents}
        onClose={() => setEditingReading(null)}
        onSaved={() => setEditingReading(null)}
      />

      <Modal
        open={!!readingsViewCycle}
        onClose={() => setReadingsViewCycle(null)}
        title={`قراءات دورة المياه — ${readingsViewCycle?.title ?? ''}`}
        maxWidthClass="max-w-xl"
      >
        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between rounded-xl bg-brand-secondary-50 px-3 py-2">
            <span className="font-bold text-brand-900">
              {cycleModalReadings?.length ?? 0} قراءة مسجلة
            </span>
            <span className="text-[11px] text-slate-500">مرتبة حسب قراءة الساعة</span>
          </div>
          {!cycleModalReadings || cycleModalReadings.length === 0 ? (
            <p className="rounded-2xl bg-slate-50 p-4 text-center text-slate-500">
              لا توجد قراءات مسجلة في هذه الدورة.
            </p>
          ) : (
            <div className="max-h-[60vh] space-y-2 overflow-y-auto">
              {cycleModalReadings.map((r) => {
                const res = residentMap.get(r.resident_id);
                return (
                  <div
                    key={r.isTemp ? `temp-${r.resident_id}` : (r.id ?? `${r.resident_id}-${r.recorded_at}-${r.prev_reading_thousandths}`)}
                    className="rounded-xl border border-slate-200 bg-white p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-slate-900">
                          {res?.name ?? 'ساكن غير معروف'}
                        </span>
                        {r.isTemp && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                            مؤقتة
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {r.isTemp ? 'قراءة من العداد الحيوي المؤقت' : formatDateTimeAr(r.recorded_at)}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 tabular-nums">
                      <span className="font-semibold text-slate-600">
                        {formatWaterCups(r.prev_reading_thousandths)} ←{' '}
                        {formatWaterCups(r.curr_reading_thousandths)}
                      </span>
                      <span className="font-bold text-brand-secondary-800">
                        {formatWaterCups(r.consumption_thousandths)} كوب
                      </span>
                    </div>
                    {r.notes && (
                      <p className="mt-1 text-[11px] text-slate-500">ملاحظة: {r.notes}</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
};
