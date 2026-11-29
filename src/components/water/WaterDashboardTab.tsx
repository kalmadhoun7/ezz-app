import React, { useMemo } from 'react';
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
  const resMap = new Map(residents.map((r) => [r.id!, r]));
  const totalCups = readings.reduce((s, r) => s + r.consumption_thousandths, 0);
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
    <div className="space-y-4 pb-20">
      <header className="flex items-end justify-between gap-3 px-1">
        <div><h1 className="text-xl font-extrabold text-brand-900">لوحة المياه</h1><p className="mt-1 text-xs text-slate-500">ملخص سريع لدورة المياه الحالية</p></div>
        <span className="rounded-full bg-brand-secondary-50 px-3 py-1.5 text-[11px] font-bold text-brand-secondary-900">قسم المياه</span>
      </header>
      {openCycle ? (
        <div className="rounded-2xl border border-brand-secondary-200 bg-gradient-to-br from-brand-secondary-700 to-brand-secondary-800 p-4 text-white shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-bold text-brand-secondary-100">
                <Droplets className="h-3 w-3" />
                دورة مياه مفتوحة
              </span>
              <h2 className="mt-1.5 text-lg font-bold">{openCycle.title}</h2>
              <p className="mt-0.5 flex items-center gap-1 text-xs text-brand-secondary-100">
                <Calendar className="h-3.5 w-3.5" />
                <span>بدأت في {formatDateAr(openCycle.start_date)}</span>
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-black/15 p-3 text-center sm:grid-cols-4">
            <div>
              <p className="text-[11px] text-brand-secondary-100">إجمالي الأكواب المسجلة</p>
              <p className="mt-0.5 text-base font-bold tabular-nums text-brand-secondary-100">
                {formatWaterCups(totalCups)} كوب
              </p>
            </div>
            <div>
              <p className="text-[11px] text-brand-secondary-100">سحب كهرباء العمارة</p>
              <p className="mt-0.5 text-base font-bold tabular-nums text-amber-200">
                {buildingBreakdown
                  ? `${formatKwh(buildingBreakdown.kwhTenths)} ك.و`
                  : '—'}
              </p>
              {buildingBreakdown && (
                <p className="text-[10px] tabular-nums text-brand-secondary-200">
                  {formatCurrency(buildingBreakdown.netAmountAgorot)}{' '}
                  {settings.currency_symbol}
                </p>
              )}
            </div>
            <div>
              <p className="text-[11px] text-brand-secondary-100">سعر الكوب (تقديري)</p>
              <p className="mt-0.5 text-base font-bold tabular-nums text-emerald-200">
                {totalCups > 0 && buildingBreakdown
                  ? `${formatCurrency(estimatedPricePerCupAgorot)} ${
                      settings.currency_symbol
                    }`
                  : '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-brand-secondary-100">السكان المسجلة قراءاتهم</p>
              <p className="mt-0.5 text-base font-bold tabular-nums">
                {readings.length} / {residents.length}
              </p>
            </div>
          </div>
          <div className="mt-3 rounded-xl bg-white/10 px-3 py-2.5">
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold text-white/90">
              <span>تغطية القراءات</span>
              <span className="tabular-nums">{new Set(readings.map((reading) => reading.resident_id)).size} من {residents.length} ساكن</span>
            </div>
            <div role="progressbar" aria-label="نسبة السكان المسجل لهم قراءة مياه" aria-valuemin={0} aria-valuemax={100} aria-valuenow={readingProgress} className="h-2 overflow-hidden rounded-full bg-black/20">
              <div className="h-full rounded-full bg-accent-500 transition-[width]" style={{ width: `${readingProgress}%` }} />
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-3 rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center">
          <p className="text-base font-bold text-slate-800">
            لا توجد دورة مياه مفتوحة حالياً
          </p>
          <p className="text-xs text-slate-500">
            افتح دورة مياه جديدة لتسجيل قراءات عدادات السكان.
          </p>
          <button
            type="button"
            onClick={onOpenCycleClick}
            className="min-h-[44px] rounded-xl bg-brand-secondary-700 px-5 text-sm font-bold text-white hover:bg-brand-secondary-800"
          >
            + فتح دورة مياه جديدة
          </button>
        </div>
      )}

      {/* Readings list */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-800">قراءات السكان في الدورة</h3>
          <span className="text-xs font-semibold text-slate-500">
            {readings.length} قراءة
          </span>
        </div>

        {readings.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-5 text-center text-xs text-slate-500">
            لم تُسجل أي قراءات مياه في هذه الدورة بعد.
          </div>
        ) : (
          <div className="space-y-2">
            {readings.map((r) => {
              const res = resMap.get(r.resident_id);
              return (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-slate-900">
                      {res?.name ?? 'ساكن'}
                    </p>
                    <p className="mt-0.5 text-xs font-semibold tabular-nums text-slate-600">
                      {formatWaterCups(r.prev_reading_thousandths)} ←{' '}
                      {formatWaterCups(r.curr_reading_thousandths)}
                      <span className="mx-1.5 text-slate-300">|</span>
                      <span className="text-brand-secondary-700">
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
          </div>
        )}
      </div>

      {openCycle && (
        <button
          type="button"
          onClick={onAddReadingClick}
          className="fixed bottom-20 left-4 z-20 flex min-h-[52px] items-center gap-2 rounded-2xl bg-accent-500 px-5 text-sm font-bold text-brand-secondary-950 shadow-lg transition hover:bg-brand-secondary-700 hover:text-white active:scale-[0.98] sm:left-[calc(50%-20rem+1rem)]"
        >
          <Plus className="h-5 w-5" />
          <span>تسجيل قراءة مياه</span>
        </button>
      )}
    </div>
  );
};
