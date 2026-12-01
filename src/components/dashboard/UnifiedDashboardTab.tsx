import React, { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Calendar, Clock3, Droplets, Plus, UserPlus, Zap } from 'lucide-react';
import type { Cycle, PendingGap, Reading, Settings, User, WaterCycle, WaterReading, WaterResident, Meter } from '../../types/models';
import { computeWaterCyclePricing, getElectricityUserCycleBreakdown } from '../../db/waterService';
import { formatCurrency, formatDateAr, formatDateTimeAr, formatKwh, formatWaterCups } from '../../utils/format';

interface Props {
  activeMainMeter?: Meter;
  electricityCycle?: Cycle;
  electricityReadings: Reading[];
  pendingGaps: PendingGap[];
  users: User[];
  waterCycle?: WaterCycle;
  waterReadings: WaterReading[];
  residents: WaterResident[];
  electricityCycles: Cycle[];
  settings: Settings;
  onChoose: (service: 'electricity' | 'water', destination: 'add-reading' | 'cycles') => void;
  onOpenCycle: (service: 'electricity' | 'water') => void;
  onAddForPerson: (service: 'electricity' | 'water', personId: number) => void;
}

export const UnifiedDashboardTab: React.FC<Props> = ({
  activeMainMeter,
  electricityCycle,
  electricityReadings,
  pendingGaps,
  users,
  waterCycle,
  waterReadings,
  residents,
  electricityCycles,
  settings,
  onChoose,
  onOpenCycle,
  onAddForPerson,
}) => {
  const recentElectricity = useMemo(
    () => [...electricityReadings].sort((a, b) => b.recorded_at.localeCompare(a.recorded_at) || (b.id ?? 0) - (a.id ?? 0)),
    [electricityReadings]
  );
  const recentWater = useMemo(
    () => [...waterReadings].sort((a, b) => b.recorded_at.localeCompare(a.recorded_at) || (b.id ?? 0) - (a.id ?? 0)),
    [waterReadings]
  );
  const latestElectricityPerUser = useMemo(() => {
    const seen = new Set<number>();
    return recentElectricity.filter((reading) => {
      if (seen.has(reading.user_id)) return false;
      seen.add(reading.user_id);
      return true;
    });
  }, [recentElectricity]);
  const totalElectricity = electricityReadings.reduce((sum, reading) => sum + reading.consumption_tenths, 0);
  const totalWater = waterReadings.reduce((sum, reading) => sum + reading.consumption_thousandths, 0);
  const lastElectricityReading = electricityReadings.length
    ? Math.max(electricityCycle?.opening_reading_tenths ?? 0, ...electricityReadings.map((reading) => reading.curr_reading_tenths))
    : electricityCycle?.opening_reading_tenths ?? 0;
  const coveredUsers = new Set(electricityReadings.map((reading) => reading.user_id)).size;
  const coveredResidents = new Set(waterReadings.map((reading) => reading.resident_id)).size;
  const electricityProgress = users.length ? Math.min(100, Math.round(coveredUsers / users.length * 100)) : 0;
  const waterProgress = residents.length ? Math.min(100, Math.round(coveredResidents / residents.length * 100)) : 0;

  const linkedElectricityCycleId = waterCycle?.linked_electricity_cycle_id ?? electricityCycle?.id ?? null;
  const sourceElectricityUserId = waterCycle?.source_electricity_user_id ?? settings.water_source_electricity_user_id ?? null;
  const buildingBreakdown = useLiveQuery(async () => {
    if (!linkedElectricityCycleId || !sourceElectricityUserId) return null;
    return getElectricityUserCycleBreakdown(linkedElectricityCycleId, sourceElectricityUserId);
  }, [linkedElectricityCycleId, sourceElectricityUserId, electricityCycles, waterReadings.length]);
  const readingByResident = useMemo(() => new Map(waterReadings.map((reading) => [reading.resident_id, reading])), [waterReadings]);
  const estimatedPricePerCup = useMemo(() => {
    if (!buildingBreakdown || totalWater <= 0) return null;
    return computeWaterCyclePricing({
      residents,
      readingByResident,
      buildingGrossAgorot: buildingBreakdown.grossAmountAgorot,
      buildingNetAgorot: buildingBreakdown.netAmountAgorot,
      discountMode: 'NET_BUILDING_BILL',
    }).standardPricePerCupAgorot;
  }, [buildingBreakdown, totalWater, residents, readingByResident]);

  const serviceCard = (service: 'electricity' | 'water') => {
    const isWater = service === 'water';
    const cycle = isWater ? waterCycle : electricityCycle;
    const reads = isWater ? recentWater : recentElectricity;
    const count = reads.length;
    const progress = isWater ? waterProgress : electricityProgress;
    const totalLabel = isWater ? `${formatWaterCups(totalWater)} كوب` : `${formatKwh(totalElectricity)} ك.و.س`;
    const latestReadings = (isWater ? recentWater : latestElectricityPerUser).slice(0, 3);
    const coveredPersonIds = new Set(isWater ? waterReadings.map((reading) => reading.resident_id) : electricityReadings.map((reading) => reading.user_id));
    const peopleWithoutReadings = (isWater ? residents : users).filter((person) => person.id !== undefined && !coveredPersonIds.has(person.id));

    return <section key={service} className="overflow-hidden rounded-3xl border border-brand-secondary-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b border-brand-secondary-200 bg-brand-secondary-50 px-4 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${isWater ? 'bg-brand-secondary-200 text-brand-700' : 'bg-accent-100 text-accent-700'}`}>{isWater ? <Droplets className="h-5 w-5" /> : <Zap className="h-5 w-5" />}</span>
          <div className="min-w-0"><h2 className="text-lg font-extrabold text-brand-900">{isWater ? 'المياه' : 'الكهرباء'}</h2><p className="truncate text-xs text-slate-500">{cycle ? cycle.title : 'لا توجد دورة مفتوحة'}{!isWater && activeMainMeter ? ` · ${activeMainMeter.name}` : ''}</p></div>
        </div>
        {cycle && <span className="shrink-0 rounded-full bg-brand-secondary-100 px-2.5 py-1 text-[10px] font-bold text-brand-800">مفتوحة</span>}
      </div>

      <div className="space-y-4 p-4">
        {cycle && <p className="flex items-center gap-1.5 text-xs text-slate-500"><Calendar className="h-3.5 w-3.5" />بدأت في {formatDateAr(cycle.start_date)}</p>}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-2xl bg-brand-secondary-50 p-3"><p className="text-[11px] text-slate-500">الاستهلاك المسجل</p><p className="mt-1 font-extrabold text-brand-900">{totalLabel}</p></div>
          <div className="rounded-2xl bg-brand-secondary-50 p-3"><p className="text-[11px] text-slate-500">القراءات</p><p className="mt-1 font-extrabold text-brand-900">{count}</p></div>
          <div className="rounded-2xl bg-brand-secondary-50 p-3"><p className="text-[11px] text-slate-500">تغطية السكان</p><p className="mt-1 font-extrabold text-brand-900">{isWater ? `${coveredResidents} من ${residents.length}` : `${coveredUsers} من ${users.length}`}</p><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-brand-secondary-200"><div className="h-full rounded-full bg-accent-400" style={{ width: `${progress}%` }} /></div></div>
          {isWater ? <div className="rounded-2xl bg-brand-secondary-50 p-3"><p className="text-[11px] text-slate-500">سعر الكوب التقديري</p><p className="mt-1 font-extrabold text-brand-900">{estimatedPricePerCup !== null ? `${formatCurrency(estimatedPricePerCup)} ${settings.currency_symbol}` : '—'}</p></div> : <div className="rounded-2xl bg-brand-secondary-50 p-3"><p className="text-[11px] text-slate-500">سعر الكيلو واط</p><p className="mt-1 font-extrabold text-brand-900">{electricityCycle ? `${formatCurrency(electricityCycle.kwh_price_agorot)} ${settings.currency_symbol}` : '—'}</p></div>}
        </div>

        {!isWater && electricityCycle && <div className="grid grid-cols-2 gap-2"><div className="rounded-xl border border-brand-secondary-100 px-3 py-2 text-xs text-slate-600">القراءة الافتتاحية: <strong className="text-brand-900">{formatKwh(electricityCycle.opening_reading_tenths)} ك.و.س</strong></div><div className="rounded-xl border border-brand-secondary-100 px-3 py-2 text-xs text-slate-600">آخر قراءة رئيسية: <strong className="text-brand-900">{formatKwh(lastElectricityReading)} ك.و.س</strong></div></div>}
        {!isWater && pendingGaps.length > 0 && <p className="rounded-xl bg-accent-50 px-3 py-2 text-xs font-bold text-accent-900">هناك {pendingGaps.length} فجوة قراءة معلّقة تحتاج متابعة.</p>}
        {isWater && buildingBreakdown && <p className="rounded-xl bg-brand-secondary-50 px-3 py-2 text-xs text-slate-600">فاتورة الكهرباء المرتبطة: <strong className="text-brand-900">{formatCurrency(buildingBreakdown.netAmountAgorot)} {settings.currency_symbol}</strong> · سحب {formatKwh(buildingBreakdown.kwhTenths)} ك.و.س</p>}

        <div>
          <div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-extrabold text-brand-900">أحدث القراءات</h3><span className="text-[11px] text-slate-500">{count} في الدورة</span></div>
          {latestReadings.length === 0 ? <p className="rounded-2xl border border-dashed border-brand-secondary-300 p-3 text-center text-xs text-slate-500">{cycle ? 'بانتظار أول قراءة في هذه الدورة.' : 'افتح دورة لبدء تسجيل القراءات.'}</p> : <div className="space-y-2">{latestReadings.map((reading) => {
            const person = isWater
              ? residents.find((resident) => resident.id === (reading as WaterReading).resident_id)?.name
              : users.find((user) => user.id === (reading as Reading).user_id)?.name;
            const personId = isWater ? (reading as WaterReading).resident_id : (reading as Reading).user_id;
            const consumption = isWater ? formatWaterCups((reading as WaterReading).consumption_thousandths) : formatKwh((reading as Reading).consumption_tenths);
            return <div key={reading.id} className="flex items-center justify-between gap-2 rounded-xl border border-brand-secondary-100 px-3 py-2"><div className="min-w-0"><p className="truncate text-xs font-bold text-brand-900">{person ?? (isWater ? 'ساكن' : 'مستخدم')}</p><p className="mt-0.5 flex items-center gap-1 text-[10px] text-slate-500"><Clock3 className="h-3 w-3" />{formatDateTimeAr(reading.recorded_at)}</p></div><span className="shrink-0 rounded-lg bg-brand-700 px-2.5 py-1 text-xs font-bold text-white">{consumption} {isWater ? 'كوب' : 'ك.و.س'}</span>{!isWater && <button type="button" aria-label={`تسجيل قراءة جديدة للمستخدم ${person ?? ''}`} onClick={() => onAddForPerson('electricity', personId)} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-brand-700 hover:bg-brand-secondary-100"><UserPlus className="h-4 w-4" /></button>}</div>;
          })}</div>}
        </div>

        {isWater && cycle && peopleWithoutReadings.length > 0 && <section className="rounded-2xl border border-accent-200 bg-accent-50/70 p-3"><div className="mb-2"><h3 className="text-xs font-extrabold text-brand-900">سكان لم تُسجل لهم قراءة بعد</h3><p className="mt-0.5 text-[11px] text-slate-600">اختر ساكناً لتعبئة نموذج المياه باسمه.</p></div><div className="flex flex-wrap gap-2">{peopleWithoutReadings.slice(0, 4).map((person) => <button key={person.id} type="button" onClick={() => onAddForPerson('water', person.id!)} className="flex min-h-9 items-center gap-1.5 rounded-lg border border-brand-secondary-300 bg-white px-2.5 text-xs font-bold text-brand-800"><Plus className="h-3.5 w-3.5" />{person.name}</button>)}</div>{peopleWithoutReadings.length > 4 && <p className="mt-2 text-[10px] text-slate-500">و{peopleWithoutReadings.length - 4} سكان آخرون؛ اخترهم من نموذج القراءة.</p>}</section>}

        <div className="grid grid-cols-2 gap-2">
          {cycle ? <button type="button" onClick={() => onChoose(service, 'add-reading')} className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-accent-400 px-3 text-sm font-extrabold text-brand-900"><Plus className="h-4 w-4" />قراءة جديدة</button> : <button type="button" onClick={() => onOpenCycle(service)} className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-700 px-3 text-sm font-bold text-white"><Plus className="h-4 w-4" />فتح دورة</button>}
          <button type="button" onClick={() => onChoose(service, 'cycles')} className="min-h-11 rounded-xl border border-brand-secondary-300 px-3 text-sm font-bold text-brand-800">سجل القراءات والدورات</button>
        </div>
      </div>
    </section>;
  };

  return <div className="space-y-4 pb-24">
    <header className="px-1"><h1 className="text-2xl font-extrabold text-brand-900">الرئيسية</h1><p className="mt-1 text-sm text-slate-600">ملخص الدورات المفتوحة وآخر القراءات لكل خدمة.</p></header>
    {serviceCard('electricity')}
    {serviceCard('water')}
  </div>;
};
