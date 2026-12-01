import React, { useMemo, useState } from 'react';
import { Calendar, Droplets, Plus, Trash2 } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  computeWaterCyclePricing,
  deleteWaterReading,
  getElectricityUserCycleBreakdown,
} from '../../db/waterService';
import {
  formatCurrency,
  formatDateAr,
  formatDateTimeAr,
  formatKwh,
  formatWaterCups,
} from '../../utils/format';
import type {
  Cycle,
  Settings,
  WaterCycle,
  WaterReading,
  WaterResident,
} from '../../types/models';

interface WaterDashboardTabProps {
  openCycle: WaterCycle | undefined;
  readings: WaterReading[];
  residents: WaterResident[];
  electricityCycles: Cycle[];
  settings: Settings;
  onAddReadingClick: () => void;
  onOpenCycleClick: () => void;
}

export const WaterDashboardTab: React.FC<WaterDashboardTabProps> = ({
  openCycle,
  readings,
  residents,
  electricityCycles,
  settings,
  onAddReadingClick,
  onOpenCycleClick,
}) => {
  const [showAllReadings, setShowAllReadings] = useState(false);
  const resMap = new Map(residents.map((r) => [r.id!, r]));
  const totalCups = readings.reduce((s, r) => s + r.consumption_thousandths, 0);
  const latestReadings = useMemo(
    () => [...readings].sort((a, b) => b.recorded_at.localeCompare(a.recorded_at) || (b.id ?? 0) - (a.id ?? 0)),
    [readings]
  );
  const visibleReadings = showAllReadings ? latestReadings : latestReadings.slice(0, 5);
  const coveredResidents = new Set(readings.map((reading) => reading.resident_id)).size;
  const readingProgress = residents.length > 0
    ? Math.min(100, Math.round((new Set(readings.map((reading) => reading.resident_id)).size / residents.length) * 100))
    : 0;

  const targetElecCycleId =
    openCycle?.linked_electricity_cycle_id ??
    electricityCycles.find((c) => c.status === 'OPEN')?.id ??
    null;
  const sourceElecUserId =
    openCycle?.source_electricity_user_id ??
    settings.water_source_electricity_user_id ??
    null;

  const buildingBreakdown = useLiveQuery(async () => {
    if (!targetElecCycleId || !sourceElecUserId) return null;
    return getElectricityUserCycleBreakdown(targetElecCycleId, sourceElecUserId);
  }, [targetElecCycleId, sourceElecUserId, readings.length, electricityCycles]);

  const readingByResident = useMemo(
    () => new Map(readings.map((r) => [r.resident_id, r])),
    [readings]
  );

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

  return (
    <div className="space-y-5 pb-24">
      <header className="flex items-center justify-between gap-3 px-1 pt-1">
        <div>
          <p className="text-xs font-bold text-brand-secondary-700">إدارة المياه</p>
          <h1 className="mt-0.5 text-2xl font-extrabold tracking-tight text-brand-900">الرئيسية</h1>
        </div>
        <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-secondary-100 text-brand-secondary-800"><Droplets className="h-5 w-5" /></span>
      </header>
      {openCycle ? (
        <section className="relative overflow-hidden rounded-[1.75rem] bg-brand-700 p-5 text-white shadow-lg shadow-brand-900/10">
          <div aria-hidden="true" className="pointer-events-none absolute -left-12 -top-16 h-52 w-52 rounded-full bg-brand-secondary-300/35 blur-3xl" />
          <div className="relative flex items-start justify-between gap-3">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-bold text-white/90">
                <span className="h-1.5 w-1.5 rounded-full bg-accent-400" />
                دورة المياه الحالية
              </span>
              <h2 className="mt-3 text-xl font-extrabold">{openCycle.title}</h2>
              <p className="mt-1 flex items-center gap-1.5 text-xs text-white/70">
                <Calendar className="h-3.5 w-3.5" />
                <span>بدأت في {formatDateAr(openCycle.start_date)}</span>
              </p>
            </div>
          </div>

          <div className="relative mt-5 rounded-2xl border border-white/10 bg-white/[0.07] p-4">
            <p className="text-xs font-semibold text-white/65">إجمالي استهلاك المياه</p>
            <p className="mt-1 text-3xl font-extrabold tabular-nums tracking-tight text-white">
              {formatWaterCups(totalCups)} كوب
            </p>
            <p className="mt-1 text-[11px] text-white/55">مجموع الاستهلاك المسجل في الدورة</p>
          </div>

          <div className="relative mt-3 grid grid-cols-2 gap-2.5">
            <div className="rounded-2xl border border-white/10 bg-white/[0.07] p-3">
              <p className="text-[10px] leading-5 text-white/60">سعر الكوب التقديري</p>
              <p className="mt-0.5 text-base font-extrabold tabular-nums text-accent-300">
                {totalCups > 0 && buildingBreakdown ? `${formatCurrency(estimatedPricePerCupAgorot)} ${settings.currency_symbol}` : '—'}
              </p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.07] p-3">
              <p className="text-[10px] leading-5 text-white/60">فاتورة كهرباء العمارة</p>
              <p className="mt-0.5 text-base font-extrabold tabular-nums text-white">
                {buildingBreakdown
                  ? `${formatCurrency(buildingBreakdown.netAmountAgorot)} ${settings.currency_symbol}`
                  : '—'}
              </p>
              {buildingBreakdown && (
                <p className="mt-0.5 text-[10px] tabular-nums text-white/55">
                  {formatKwh(buildingBreakdown.kwhTenths)} ك.و سحب
                </p>
              )}
            </div>
          </div>
          <div className="relative mt-3 rounded-2xl border border-white/10 bg-white/[0.07] px-3.5 py-3">
            <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-white/90">
              <span>إنجاز تسجيل القراءات</span>
              <span className="tabular-nums">{coveredResidents} من {residents.length} ساكن · {readingProgress}%</span>
            </div>
            <div role="progressbar" aria-label="نسبة السكان المسجل لهم قراءة مياه" aria-valuemin={0} aria-valuemax={100} aria-valuenow={readingProgress} className="h-2 overflow-hidden rounded-full bg-black/20">
              <div className="h-full rounded-full bg-accent-400 transition-[width]" style={{ width: `${readingProgress}%` }} />
            </div>
          </div>
        </section>
      ) : (
        <div className="space-y-3 rounded-[1.75rem] border border-dashed border-brand-secondary-200 bg-white p-7 text-center shadow-sm">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-secondary-100 text-brand-secondary-800"><Droplets className="h-5 w-5" /></span>
          <p className="text-base font-extrabold text-brand-900">
            لا توجد دورة مياه مفتوحة حالياً
          </p>
          <p className="text-xs text-slate-500">
            افتح دورة مياه جديدة لتسجيل قراءات عدادات السكان.
          </p>
          <button
            type="button"
            onClick={onOpenCycleClick}
            className="min-h-[44px] rounded-xl bg-brand-700 px-5 text-sm font-bold text-white hover:bg-brand-800"
          >
            + فتح دورة مياه جديدة
          </button>
        </div>
      )}

      {/* Readings list */}
      <div className="space-y-3">
        <div className="flex items-end justify-between gap-2 px-1">
          <div>
            <h3 className="text-base font-extrabold text-brand-900">حركة القراءات</h3>
            <p className="mt-0.5 text-xs text-slate-500">آخر القراءات المسجلة للسكان</p>
          </div>
          <span className="shrink-0 rounded-full bg-brand-secondary-50 px-2.5 py-1 text-[11px] font-bold text-brand-secondary-800">
            {readings.length} قراءة
          </span>
        </div>

        {readings.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
            <p className="text-sm font-bold text-slate-700">بانتظار أول قراءة</p>
            <p className="mt-1 text-xs text-slate-500">ستظهر هنا قراءات السكان واستهلاك المياه.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {visibleReadings.map((r) => {
              const res = resMap.get(r.resident_id);
              return (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-sm shadow-slate-900/[0.02]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-slate-900">
                      {res?.name ?? 'ساكن'}
                    </p>
                    <p className="mt-1 text-xs font-semibold tabular-nums text-slate-600">
                      {formatWaterCups(r.prev_reading_thousandths)} ←{' '}
                      {formatWaterCups(r.curr_reading_thousandths)}
                      <span className="mx-1.5 text-slate-300">|</span>
                      <span className="font-bold text-brand-secondary-800">
                        {formatWaterCups(r.consumption_thousandths)} كوب
                      </span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {formatDateTimeAr(r.recorded_at)}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="حذف قراءة المياه"
                    onClick={async () => {
                      if (window.confirm('هل تريد حذف هذه القراءة؟')) {
                        await deleteWaterReading(r.id!);
                      }
                    }}
                    className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
            {latestReadings.length > 5 && (
              <button
                type="button"
                onClick={() => setShowAllReadings((current) => !current)}
                className="min-h-[44px] w-full rounded-2xl border border-slate-200 bg-white px-4 text-xs font-bold text-brand-700 transition hover:bg-brand-50"
              >
                {showAllReadings ? 'عرض أحدث 5 قراءات' : `عرض كل القراءات (${latestReadings.length})`}
              </button>
            )}
          </div>
        )}
      </div>

      {openCycle && (
        <button
          type="button"
          onClick={onAddReadingClick}
          className="fixed bottom-20 left-4 z-20 flex min-h-[52px] items-center gap-2 rounded-2xl bg-accent-400 px-5 text-sm font-extrabold text-brand-900 shadow-lg shadow-brand-900/20 transition hover:bg-brand-900 hover:text-white active:scale-[0.98] sm:left-[calc(50%-20rem+1rem)]"
        >
          <Plus className="h-5 w-5" />
          <span>تسجيل قراءة مياه</span>
        </button>
      )}
    </div>
  );
};
