import React, { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Activity, Droplets, Minus, Play, Plus, RotateCcw, Users as UsersIcon, Zap } from 'lucide-react';
import { Modal } from '../common/Modal';
import type { Cycle, Meter, PendingGap, Reading, Settings, User, WaterCycle, WaterReading, WaterResident } from '../../types/models';
import {
  computeWaterCyclePricing,
  getElectricityUserCycleBreakdown,
  getLastWaterReadingForResident,
  saveWaterCycleTempReadings,
  sortWaterResidentsByCustomOrder,
} from '../../db/waterService';
import { formatCurrency, formatDateAr, formatDateTimeAr, formatKwh, formatWaterCups } from '../../utils/format';
import { parseWaterToThousandths } from '../../utils/math';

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

type HomeSubTab = 'electricity' | 'water';

const TEMP_WATER_STORAGE_KEY = 'water_temp_readings_v1';

function loadTempWaterFromStorage(): Record<number, string> {
  try {
    const raw = localStorage.getItem(TEMP_WATER_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    const result: Record<number, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const id = Number(k);
      if (Number.isFinite(id) && typeof v === 'string') result[id] = v;
    }
    return result;
  } catch {
    return {};
  }
}

function saveTempWaterToStorage(data: Record<number, string>) {
  try {
    localStorage.setItem(TEMP_WATER_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // ignore storage errors
  }
}

function formatThousandthsToInput(thousandths: number): string {
  const value = Math.max(0, Math.round(thousandths)) / 1000;
  return Number.isInteger(value) ? String(value) : value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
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
  const [activeSubTab, setActiveSubTab] = useState<HomeSubTab>('electricity');
  const [selectedElecUser, setSelectedElecUser] = useState<User | null>(null);
  // قراءات المياه المؤقتة على الصفحة الرئيسية (محفوظة في قاعدة البيانات داخل الدورة المفتوحة)
  const [tempWaterInputs, setTempWaterInputs] = useState<Record<number, string>>(
    () => waterCycle?.temp_readings ?? loadTempWaterFromStorage()
  );

  // مزامنة القراءات المؤقتة من قاعدة البيانات عند تغيرها
  useEffect(() => {
    if (waterCycle?.temp_readings) {
      setTempWaterInputs(waterCycle.temp_readings);
    }
  }, [waterCycle?.id, waterCycle?.temp_readings]);

  const orderedResidents = useMemo(() => sortWaterResidentsByCustomOrder(residents), [residents]);

  // القراءة السابقة الثابتة لكل مستخدم مياه (من آخر قراءة مسجلة في قاعدة البيانات عبر الدورات)
  const previousWaterByResident = useLiveQuery(async () => {
    const map: Record<number, number> = {};
    for (const r of orderedResidents) {
      if (r.id === undefined) continue;
      map[r.id] = await getLastWaterReadingForResident(r.id);
    }
    return map;
  }, [orderedResidents, waterReadings]);

  const persistTempWater = (next: Record<number, string>) => {
    if (waterCycle?.id !== undefined) {
      void saveWaterCycleTempReadings(waterCycle.id, next);
    } else {
      saveTempWaterToStorage(next);
    }
  };

  // تهيئة القراءات الحالية المؤقتة عند اكتمال تحميل القراءة السابقة دون الكتابة فوق تعديلات المستخدم
  useEffect(() => {
    if (!previousWaterByResident) return;
    setTempWaterInputs((prev) => {
      const source = waterCycle?.temp_readings ?? prev;
      const next: Record<number, string> = {};
      let changed = false;
      for (const r of orderedResidents) {
        if (r.id === undefined) continue;
        if (source[r.id] !== undefined) {
          next[r.id] = source[r.id];
        } else {
          next[r.id] = formatThousandthsToInput(previousWaterByResident[r.id] ?? 0);
          changed = true;
        }
      }
      if (changed) persistTempWater(next);
      return next;
    });
  }, [orderedResidents, previousWaterByResident, waterCycle?.id]);

  const handleWaterInputChange = (residentId: number, val: string) => {
    setTempWaterInputs((prev) => {
      const next = { ...prev, [residentId]: val };
      persistTempWater(next);
      return next;
    });
  };

  const handleWaterStep = (residentId: number, deltaThousandths: number) => {
    const prevBase = previousWaterByResident?.[residentId] ?? 0;
    const currentParsed = parseWaterToThousandths(tempWaterInputs[residentId] ?? '');
    const base = currentParsed !== null ? currentParsed : prevBase;
    const nextThousandths = Math.max(prevBase, base + deltaThousandths);
    setTempWaterInputs((prev) => {
      const next = {
        ...prev,
        [residentId]: formatThousandthsToInput(nextThousandths),
      };
      persistTempWater(next);
      return next;
    });
  };

  const handleResetTempWater = () => {
    if (!previousWaterByResident) return;
    const reset: Record<number, string> = {};
    for (const r of orderedResidents) {
      if (r.id === undefined) continue;
      reset[r.id] = formatThousandthsToInput(previousWaterByResident[r.id] ?? 0);
    }
    persistTempWater(reset);
    setTempWaterInputs(reset);
  };

  const recentElectricity = useMemo(
    () => [...electricityReadings].sort((a, b) => b.recorded_at.localeCompare(a.recorded_at) || (b.id ?? 0) - (a.id ?? 0)),
    [electricityReadings]
  );

  const latestElectricityByUser = useMemo(() => {
    const map = new Map<number, Reading>();
    for (const r of recentElectricity) {
      if (!map.has(r.user_id)) map.set(r.user_id, r);
    }
    return map;
  }, [recentElectricity]);

  const electricityKwhByUser = useMemo(() => {
    const map = new Map<number, number>();
    for (const r of electricityReadings) {
      map.set(r.user_id, (map.get(r.user_id) ?? 0) + r.consumption_tenths);
    }
    return map;
  }, [electricityReadings]);

  const electricityUsersWithReadings = useMemo(
    () => users.filter((u) => u.id !== undefined && latestElectricityByUser.has(u.id)),
    [users, latestElectricityByUser]
  );

  const totalElectricity = useMemo(
    () => electricityReadings.reduce((sum, reading) => sum + reading.consumption_tenths, 0),
    [electricityReadings]
  );

  const linkedElectricityCycleId = waterCycle?.linked_electricity_cycle_id ?? electricityCycle?.id ?? null;
  const sourceElectricityUserId = waterCycle?.source_electricity_user_id ?? settings.water_source_electricity_user_id ?? null;

  const buildingBreakdown = useLiveQuery(async () => {
    if (!linkedElectricityCycleId || !sourceElectricityUserId) return null;
    return getElectricityUserCycleBreakdown(linkedElectricityCycleId, sourceElectricityUserId);
  }, [linkedElectricityCycleId, sourceElectricityUserId, electricityCycles, waterReadings.length]);

  const tempWaterSummary = useMemo(() => {
    let totalConsumedThousandths = 0;
    const tempReadingByResident = new Map<number, WaterReading>();

    const rows = orderedResidents
      .filter((resident): resident is WaterResident & { id: number } => resident.id !== undefined)
      .map((resident) => {
        const prevThousandths = previousWaterByResident?.[resident.id] ?? 0;
        const rawInput = tempWaterInputs[resident.id] ?? formatThousandthsToInput(prevThousandths);
        const parsed = parseWaterToThousandths(rawInput);
        const currentThousandths = parsed !== null ? parsed : prevThousandths;
        const consumedThousandths = Math.max(0, currentThousandths - prevThousandths);
        totalConsumedThousandths += consumedThousandths;

        tempReadingByResident.set(resident.id, {
          water_cycle_id: waterCycle?.id ?? 0,
          resident_id: resident.id,
          prev_reading_thousandths: prevThousandths,
          curr_reading_thousandths: currentThousandths,
          consumption_thousandths: consumedThousandths,
          recorded_at: new Date().toISOString(),
          notes: '',
        });

        return {
          resident,
          prevThousandths,
          rawInput,
          consumedThousandths,
          isInvalid: parsed !== null && parsed < prevThousandths,
        };
      });

    const estimatedPricePerCupAgorot =
      buildingBreakdown && totalConsumedThousandths > 0
        ? computeWaterCyclePricing({
            residents: orderedResidents,
            readingByResident: tempReadingByResident,
            buildingGrossAgorot: buildingBreakdown.grossAmountAgorot,
            buildingNetAgorot: buildingBreakdown.netAmountAgorot,
            discountMode: 'NET_BUILDING_BILL',
          }).standardPricePerCupAgorot
        : null;

    return {
      rows,
      totalConsumedThousandths,
      estimatedPricePerCupAgorot,
    };
  }, [orderedResidents, previousWaterByResident, tempWaterInputs, waterCycle?.id, buildingBreakdown]);

  return (
    <div className="space-y-4">
      {/* شريط التبديل بين تبويب الكهرباء وتبويب المياه */}
      <div className="rounded-2xl border border-brand-secondary-200 bg-white p-1.5 shadow-sm flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setActiveSubTab('electricity')}
          className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-bold transition ${
            activeSubTab === 'electricity'
              ? 'bg-accent-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Zap className="w-4 h-4" />
          <span>الكهرباء</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('water')}
          className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-bold transition ${
            activeSubTab === 'water'
              ? 'bg-brand-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Droplets className="w-4 h-4" />
          <span>المياه</span>
        </button>
      </div>

      {/* تبويب الكهرباء */}
      {activeSubTab === 'electricity' && (
        <div className="space-y-4">
          <div className="rounded-3xl border border-brand-secondary-200 bg-white p-4 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-accent-100 text-accent-700 flex items-center justify-center">
                  <Zap className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-brand-900">
                    {activeMainMeter ? `لوحة الكهرباء — ${activeMainMeter.name}` : 'لوحة الكهرباء'}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {electricityCycle
                      ? `${electricityCycle.title} · بدأت ${formatDateAr(electricityCycle.start_date)}`
                      : 'لا توجد دورة كهرباء مفتوحة حالياً'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {!electricityCycle ? (
                  <button
                    type="button"
                    onClick={() => onOpenCycle('electricity')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-accent-600 px-3 py-2 text-xs font-bold text-white hover:bg-accent-700"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>فتح دورة كهرباء</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onChoose('electricity', 'add-reading')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-brand-secondary-200 bg-brand-secondary-50 px-3 py-2 text-xs font-bold text-brand-900 hover:bg-brand-secondary-100"
                  >
                    <span>إدارة الكهرباء</span>
                  </button>
                )}
              </div>
            </div>

            {electricityCycle && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                <div className="rounded-xl bg-brand-secondary-50 p-3">
                  <p className="text-[11px] text-slate-500">إجمالي الاستهلاك</p>
                  <p className="text-sm font-bold text-accent-700 mt-0.5 tabular-nums" dir="ltr">
                    {formatKwh(totalElectricity)} kwh
                  </p>
                </div>
                <div className="rounded-xl bg-brand-secondary-50 p-3">
                  <p className="text-[11px] text-slate-500">عدد المستخدمين</p>
                  <p className="text-sm font-bold text-brand-900 mt-0.5 tabular-nums">{users.length}</p>
                </div>
                <div className="rounded-xl bg-brand-secondary-50 p-3 col-span-2 sm:col-span-1">
                  <p className="text-[11px] text-slate-500">فجوات بانتظار المراجعة</p>
                  <p className="text-sm font-bold text-brand-900 mt-0.5 tabular-nums">{pendingGaps.length}</p>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-3xl border border-brand-secondary-200 bg-white p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UsersIcon className="w-4 h-4 text-slate-500" />
                <h3 className="text-sm font-bold text-brand-900">
                  مستخدمو الكهرباء ({electricityUsersWithReadings.length})
                </h3>
              </div>
              <span className="text-xs text-slate-500">اضغط لعرض القراءات</span>
            </div>

            {electricityUsersWithReadings.length === 0 ? (
              <p className="text-sm text-slate-500 py-4 text-center">
                لا توجد قراءات مسجلة في الدورة الحالية بعد.
              </p>
            ) : (
              <div className="space-y-2">
                {electricityUsersWithReadings.map((user) => {
                  if (user.id === undefined) return null;
                  const last = latestElectricityByUser.get(user.id);
                  const cycleKwh = electricityKwhByUser.get(user.id) ?? 0;

                  return (
                    <button
                      key={user.id}
                      type="button"
                      onClick={() => setSelectedElecUser(user)}
                      className="w-full flex items-center justify-between gap-3 p-3.5 rounded-2xl border border-brand-secondary-200 hover:border-accent-400 bg-white text-right transition"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-sm font-bold text-brand-900 leading-snug break-words">
                          {user.name}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
                          <span className="font-bold text-accent-700 tabular-nums" dir="ltr">
                            {formatKwh(cycleKwh)} kwh
                          </span>
                          <span className="text-slate-500 tabular-nums">
                            {last ? `آخر عداد: ${formatKwh(last.curr_reading_tenths)}` : 'بدون قراءات'}
                          </span>
                          {last && (
                            <span className="text-[11px] text-slate-400">
                              {formatDateTimeAr(last.recorded_at)}
                            </span>
                          )}
                        </div>
                      </div>

                      <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-accent-100 text-accent-800 shrink-0">
                        عرض القراءات
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* تبويب المياه */}
      {activeSubTab === 'water' && (
        <div className="space-y-4">
          <div className="rounded-3xl border border-brand-secondary-200 bg-white p-4 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-brand-secondary-200 text-brand-700 flex items-center justify-center">
                  <Droplets className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-brand-900">
                    حاسبة المياه السريعة (مؤقتة بدون حفظ)
                  </h2>
                  <p className="text-xs text-slate-500">
                    {waterCycle
                      ? `${waterCycle.title} · بدأت ${formatDateAr(waterCycle.start_date)}`
                      : 'لا توجد دورة مياه مفتوحة — المعاينة للحساب فقط'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleResetTempWater}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-brand-secondary-200 bg-brand-secondary-50 px-3 py-2 text-xs font-bold text-brand-900 hover:bg-brand-secondary-100"
                  title="إعادة القراءات المؤقتة للقراءة السابقة"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>تصفير المؤقت</span>
                </button>
                {!waterCycle ? (
                  <button
                    type="button"
                    onClick={() => onOpenCycle('water')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3 py-2 text-xs font-bold text-white hover:bg-brand-700"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>فتح دورة مياه</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onChoose('water', 'add-reading')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-brand-secondary-200 bg-brand-secondary-50 px-3 py-2 text-xs font-bold text-brand-900 hover:bg-brand-secondary-100"
                  >
                    <span>إدارة المياه</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
              <div className="rounded-xl bg-brand-secondary-50 p-3">
                <p className="text-[11px] text-slate-500">عدد العدادات</p>
                <p className="text-sm font-bold text-brand-900 mt-0.5 tabular-nums">{orderedResidents.length}</p>
              </div>
              <div className="rounded-xl bg-brand-secondary-50 p-3">
                <p className="text-[11px] text-slate-500">إجمالي الأكواب المؤقت</p>
                <p className="text-sm font-bold text-brand-700 mt-0.5 tabular-nums">
                  {formatWaterCups(tempWaterSummary.totalConsumedThousandths)} كوب
                </p>
              </div>
              <div className="rounded-xl bg-brand-secondary-50 p-3 col-span-2 sm:col-span-1">
                <p className="text-[11px] text-slate-500">سعر الكوب التقديري</p>
                <p className="text-sm font-bold text-emerald-700 mt-0.5 tabular-nums">
                  {tempWaterSummary.estimatedPricePerCupAgorot !== null
                    ? formatCurrency(tempWaterSummary.estimatedPricePerCupAgorot)
                    : '—'}
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-3xl border border-brand-secondary-200 bg-white p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-brand-600" />
                <h3 className="text-sm font-bold text-brand-900">مستخدمو عدادات المياه (بالترتيب المعتمد)</h3>
              </div>
              <span className="text-[11px] text-slate-500">تعديل مؤقت بدون حفظ</span>
            </div>

            {orderedResidents.length === 0 ? (
              <p className="text-sm text-slate-500 py-4 text-center">لا يوجد مستخدمو مياه مسجلون بعد.</p>
            ) : (
              <div className="space-y-2.5">
                {tempWaterSummary.rows.map(
                  ({ resident, prevThousandths, rawInput, consumedThousandths, isInvalid }, idx) => (
                    <div
                      key={resident.id}
                      className={`p-3 rounded-2xl border transition ${
                        isInvalid
                          ? 'border-rose-300 bg-rose-50/40'
                          : 'border-brand-secondary-200 bg-white'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                        <div className="flex items-center gap-2">
                          <span className="w-6 h-6 rounded-full bg-brand-secondary-100 text-brand-700 text-xs font-bold flex items-center justify-center">
                            {idx + 1}
                          </span>
                          <span className="text-sm font-bold text-brand-900">{resident.name}</span>
                        </div>

                        <div className="flex items-center gap-3 text-xs">
                          <span className="text-slate-500">
                            الاستهلاك:{' '}
                            <strong className="text-brand-700 tabular-nums">
                              {formatWaterCups(consumedThousandths)} كوب
                            </strong>
                          </span>
                          <button
                            type="button"
                            onClick={() => onAddForPerson('water', resident.id)}
                            className="text-[11px] font-semibold text-brand-600 hover:underline"
                          >
                            حفظ قراءة فعلية
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                        {/* القراءة السابقة الثابتة */}
                        <div className="rounded-xl bg-brand-secondary-50 px-3 py-2 flex items-center justify-between">
                          <span className="text-xs text-slate-500">القراءة السابقة (ثابتة)</span>
                          <span className="text-sm font-bold text-brand-900 tabular-nums" dir="ltr">
                            {formatWaterCups(prevThousandths)}
                          </span>
                        </div>

                        {/* القراءة الحالية المتغيرة + عداد 0.1 */}
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleWaterStep(resident.id, -1)}
                            disabled={consumedThousandths <= 0}
                            className="p-2 rounded-xl border border-brand-secondary-200 bg-brand-secondary-50 hover:bg-brand-secondary-100 text-brand-900 disabled:opacity-40 disabled:cursor-not-allowed"
                            title="إنقاص 0.001"
                          >
                            <Minus className="w-4 h-4" />
                          </button>

                          <div className="flex-1">
                            <input
                              type="number"
                              step="0.001"
                              min="0"
                              dir="ltr"
                              value={rawInput}
                              onChange={(e) => handleWaterInputChange(resident.id, e.target.value)}
                              className="w-full text-center font-bold text-sm rounded-xl border border-brand-secondary-300 bg-white px-2.5 py-1.5 text-brand-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-500"
                              aria-label={`القراءة الحالية المؤقتة لـ ${resident.name}`}
                            />
                          </div>

                          <button
                            type="button"
                            onClick={() => handleWaterStep(resident.id, 1)}
                            className="px-2.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold flex items-center gap-1"
                            title="إضافة 0.001"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>0.001</span>
                          </button>
                        </div>
                      </div>

                      {isInvalid && (
                        <p className="text-[11px] text-rose-600 mt-1.5">
                          القراءة الحالية المؤقتة أقل من القراءة السابقة.
                        </p>
                      )}
                    </div>
                  )
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* مودل عرض قراءات مستخدم الكهرباء */}
      <Modal
        open={Boolean(selectedElecUser)}
        onClose={() => setSelectedElecUser(null)}
        title={selectedElecUser ? `قراءات ${selectedElecUser.name}` : 'قراءات المستخدم'}
        maxWidthClass="max-w-lg"
      >
        {selectedElecUser && (
          <div className="space-y-3">
            {(() => {
              const userReadings = recentElectricity.filter((r) => r.user_id === selectedElecUser.id);
              const totalUserKwh = userReadings.reduce((sum, r) => sum + r.consumption_tenths, 0);
              return (
                <>
                  <div className="rounded-xl bg-brand-secondary-50 p-3 flex items-center justify-between">
                    <span className="text-xs text-slate-600">إجمالي الاستهلاك في الدورة</span>
                    <span className="text-sm font-bold text-accent-700 tabular-nums" dir="ltr">
                      {formatKwh(totalUserKwh)} kwh
                    </span>
                  </div>

                  {userReadings.length === 0 ? (
                    <p className="text-sm text-slate-500 text-center py-4">
                      لا توجد قراءات مسجلة لهذا المستخدم في الدورة الحالية.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-80 overflow-y-auto">
                      {userReadings.map((r) => (
                        <div
                          key={r.id ?? `${r.user_id}-${r.recorded_at}`}
                          className="rounded-xl border border-brand-secondary-200 p-3 flex items-center justify-between gap-2"
                        >
                          <div className="space-y-0.5">
                            <div className="text-xs font-bold text-brand-900 tabular-nums" dir="ltr">
                              {formatKwh(r.prev_reading_tenths)} → {formatKwh(r.curr_reading_tenths)}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {formatDateTimeAr(r.recorded_at)}
                            </div>
                          </div>
                          <span className="text-sm font-bold text-accent-700 tabular-nums shrink-0" dir="ltr">
                            {formatKwh(r.consumption_tenths)} kwh
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        )}
      </Modal>
    </div>
  );
};
