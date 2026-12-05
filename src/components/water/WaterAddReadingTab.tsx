import React, { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertCircle, Droplets, Minus, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Modal } from '../common/Modal';
import { NumericInput } from '../common/NumericInput';
import { UserSearchSelect } from '../common/UserSearchSelect';
import { InlineFeedback } from '../common/InlineFeedback';
import { EditWaterReadingModal } from './EditWaterReadingModal';
import {
  computeWaterCyclePricing,
  deleteWaterReading,
  getElectricityUserCycleBreakdown,
  getLastWaterReadingForResident,
  saveWaterCycleTempReadings,
  saveWaterReading,
  sortWaterResidentsByCustomOrder,
} from '../../db/waterService';
import { formatCurrency, formatDateTimeAr, formatWaterCups, toDateTimeLocalValue } from '../../utils/format';
import { parseWaterToThousandths } from '../../utils/math';
import type { Cycle, Settings, WaterCycle, WaterReading, WaterResident } from '../../types/models';

interface WaterAddReadingTabProps {
  openCycle: WaterCycle | undefined;
  readings?: WaterReading[];
  residents: WaterResident[];
  electricityCycles?: Cycle[];
  settings?: Settings;
  preselectedResidentId?: number | null;
  onGoToCycles: () => void;
  onGoToSettings: () => void;
}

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

export const WaterAddReadingTab: React.FC<WaterAddReadingTabProps> = ({
  openCycle,
  readings = [],
  residents,
  electricityCycles = [],
  settings,
  preselectedResidentId,
  onGoToCycles,
  onGoToSettings,
}) => {
  const [addModalOpen, setAddModalOpen] = useState(Boolean(preselectedResidentId));
  const [showAllOpenReadings, setShowAllOpenReadings] = useState(false);
  const [editingReading, setEditingReading] = useState<WaterReading | null>(null);
  const [selectedResidentId, setSelectedResidentId] = useState<number>(preselectedResidentId ?? 0);
  const [prevStr, setPrevStr] = useState('');
  const [currStr, setCurrStr] = useState('');
  const [recordedAt, setRecordedAt] = useState(() => toDateTimeLocalValue());
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [saving, setSaving] = useState(false);

  const orderedResidents = useMemo(() => sortWaterResidentsByCustomOrder(residents), [residents]);
  const [tempWaterInputs, setTempWaterInputs] = useState<Record<number, string>>(
    () => openCycle?.temp_readings ?? loadTempWaterFromStorage()
  );

  useEffect(() => {
    if (openCycle?.temp_readings) {
      setTempWaterInputs(openCycle.temp_readings);
    }
  }, [openCycle?.id, openCycle?.temp_readings]);

  const persistTempWater = (next: Record<number, string>) => {
    if (openCycle?.id !== undefined) {
      void saveWaterCycleTempReadings(openCycle.id, next);
    } else {
      saveTempWaterToStorage(next);
    }
  };

  const previousWaterByResident = useLiveQuery(async () => {
    const map: Record<number, number> = {};
    for (const r of orderedResidents) {
      if (r.id === undefined) continue;
      map[r.id] = await getLastWaterReadingForResident(r.id);
    }
    return map;
  }, [orderedResidents, readings]);

  useEffect(() => {
    if (!previousWaterByResident) return;
    setTempWaterInputs((prev) => {
      const source = openCycle?.temp_readings ?? prev;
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
  }, [orderedResidents, previousWaterByResident, openCycle?.id]);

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

  useEffect(() => {
    if (preselectedResidentId) {
      setSelectedResidentId(preselectedResidentId);
      setAddModalOpen(true);
    }
  }, [preselectedResidentId]);

  useEffect(() => {
    if (selectedResidentId && !residents.some((r) => r.id === selectedResidentId)) {
      setSelectedResidentId(0);
    }
  }, [residents, selectedResidentId]);

  useEffect(() => {
    let cancelled = false;
    if (!selectedResidentId || !openCycle?.id) {
      setPrevStr('');
      setCurrStr('');
      return;
    }
    getLastWaterReadingForResident(selectedResidentId, openCycle.id).then((last) => {
      if (!cancelled) {
        const f = formatWaterCups(last);
        const tempRaw = tempWaterInputs[selectedResidentId];
        const tempParsed = tempRaw !== undefined ? parseWaterToThousandths(tempRaw) : null;
        setPrevStr(f);
        setCurrStr(tempParsed !== null && tempParsed > last ? formatWaterCups(tempParsed) : f);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedResidentId, openCycle?.id, successMsg]);

  const deltaThousandths = useMemo(() => {
    const p = parseWaterToThousandths(prevStr);
    const c = parseWaterToThousandths(currStr);
    if (p === null || c === null || c < p) return null;
    return c - p;
  }, [prevStr, currStr]);

  if (!openCycle) {
    return (
      <div className="space-y-3 rounded-3xl border border-accent-200 bg-accent-50 p-6 text-center">
        <AlertCircle className="mx-auto h-8 w-8 text-accent-700" />
        <p className="text-sm font-bold text-brand-900">
          لا توجد دورة مياه مفتوحة حالياً
        </p>
        <button
          type="button"
          onClick={onGoToCycles}
          className="min-h-[44px] rounded-xl bg-brand-700 px-5 text-sm font-bold text-white hover:bg-brand-800"
        >
          الانتقال لفتح دورة مياه
        </button>
      </div>
    );
  }

  if (residents.length === 0) {
    return (
      <div className="space-y-3 rounded-3xl border border-accent-200 bg-accent-50 p-6 text-center">
        <AlertCircle className="mx-auto h-8 w-8 text-accent-700" />
        <p className="text-sm font-bold text-brand-900">
          لا يوجد سكان مسجلون في قسم المياه بعد
        </p>
        <button
          type="button"
          onClick={onGoToSettings}
          className="min-h-[44px] rounded-xl bg-brand-700 px-5 text-sm font-bold text-white hover:bg-brand-800"
        >
          إضافة سكان المياه
        </button>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    const p = parseWaterToThousandths(prevStr);
    const c = parseWaterToThousandths(currStr);
    if (p === null || c === null) {
      setError('يرجى إدخال قراءات صحيحة');
      return;
    }
    if (c < p) {
      setError('القراءة الحالية لا يمكن أن تكون أقل من القراءة السابقة');
      return;
    }

    setSaving(true);
    try {
      await saveWaterReading({
        water_cycle_id: openCycle.id!,
        resident_id: selectedResidentId,
        prev_reading_thousandths: p,
        curr_reading_thousandths: c,
        recorded_at: new Date(recordedAt).toISOString(),
        notes,
      });
      setNotes('');
      setRecordedAt(toDateTimeLocalValue());
      setAddModalOpen(false);
      setSuccessMsg('تم حفظ قراءة المياه بنجاح');
      setTimeout(() => setSuccessMsg(''), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ القراءة');
    } finally {
      setSaving(false);
    }
  };

  const recentReadings = useMemo(
    () =>
      [...readings].sort(
        (a, b) => b.recorded_at.localeCompare(a.recorded_at) || (b.id ?? 0) - (a.id ?? 0)
      ),
    [readings]
  );

  const tempReadingsList = useMemo(() => {
    if (!previousWaterByResident) return [];
    const list: Array<WaterReading & { isTemp: true }> = [];
    for (const r of orderedResidents) {
      if (r.id === undefined) continue;
      const prevThousandths = previousWaterByResident[r.id] ?? 0;
      const rawInput = tempWaterInputs[r.id];
      if (rawInput === undefined) continue;
      const parsed = parseWaterToThousandths(rawInput);
      if (parsed === null || parsed <= prevThousandths) continue;
      list.push({
        water_cycle_id: openCycle?.id ?? 0,
        resident_id: r.id,
        prev_reading_thousandths: prevThousandths,
        curr_reading_thousandths: parsed,
        consumption_thousandths: parsed - prevThousandths,
        recorded_at: openCycle?.start_date ?? new Date().toISOString(),
        notes: '',
        isTemp: true,
      });
    }
    return list;
  }, [orderedResidents, previousWaterByResident, tempWaterInputs, openCycle?.id, openCycle?.start_date]);

  const combinedReadings = useMemo(
    () => [
      ...recentReadings.map((r) => ({ ...r, isTemp: false as const })),
      ...tempReadingsList,
    ],
    [recentReadings, tempReadingsList]
  );
  const visibleReadings = showAllOpenReadings ? combinedReadings : combinedReadings.slice(0, 5);

  const totalCups = useMemo(
    () => combinedReadings.reduce((sum, r) => sum + r.consumption_thousandths, 0),
    [combinedReadings]
  );
  const targetElecCycleId =
    openCycle?.linked_electricity_cycle_id ??
    electricityCycles.find((c) => c.status === 'OPEN')?.id ??
    null;
  const sourceElecUserId =
    openCycle?.source_electricity_user_id ??
    settings?.water_source_electricity_user_id ??
    null;
  const buildingBreakdown = useLiveQuery(async () => {
    if (!targetElecCycleId || !sourceElecUserId) return null;
    return getElectricityUserCycleBreakdown(targetElecCycleId, sourceElecUserId);
  }, [targetElecCycleId, sourceElecUserId, readings.length, electricityCycles]);
  const readingByResident = useMemo(() => {
    const map = new Map<number, WaterReading>();
    for (const r of combinedReadings) {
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
  }, [combinedReadings]);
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
  const currencySymbol = settings?.currency_symbol ?? '₪';

  return (
    <div className="space-y-4 pb-4">
      <div className="flex items-center justify-between gap-3 rounded-3xl border border-brand-secondary-200 bg-white p-4 shadow-sm">
        <div>
          <p className="text-xs font-bold text-brand-secondary-700">{openCycle.title}</p>
          <h2 className="mt-0.5 text-lg font-extrabold text-brand-900">قراءات المياه</h2>
          <p className="text-xs text-slate-500">
            {combinedReadings.length} قراءة في الدورة المفتوحة
            {tempReadingsList.length > 0 ? ` (${tempReadingsList.length} مؤقتة)` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setSelectedResidentId(0);
            setError('');
            setAddModalOpen(true);
          }}
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl bg-accent-400 px-4 text-xs font-extrabold text-brand-900 shadow-sm hover:bg-accent-300"
        >
          <Plus className="h-4 w-4" />
          <span>إضافة قراءة</span>
        </button>
      </div>

      {successMsg && <InlineFeedback tone="success" message={successMsg} />}

      <section className="space-y-3 rounded-3xl border border-brand-secondary-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold text-brand-900">قراءات دورة المياه المفتوحة</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              {combinedReadings.length} قراءة، الأحدث أولاً
              {tempReadingsList.length > 0 ? ` (${tempReadingsList.length} مؤقتة)` : ''}
            </p>
          </div>
          <span className="rounded-full bg-brand-secondary-100 px-3 py-1 text-xs font-bold text-brand-800">
            {combinedReadings.length}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-2xl bg-brand-secondary-50 p-3">
            <p className="text-[11px] text-slate-500">سعر الكوب التقديري</p>
            <p className="mt-1 text-sm font-extrabold tabular-nums text-brand-900">
              {totalCups > 0 && buildingBreakdown
                ? `${formatCurrency(estimatedPricePerCupAgorot)} ${currencySymbol}`
                : '—'}
            </p>
          </div>
          <div className="rounded-2xl bg-brand-secondary-50 p-3">
            <p className="text-[11px] text-slate-500">مجموع الأكواب</p>
            <p className="mt-1 text-sm font-extrabold tabular-nums text-brand-900">
              {formatWaterCups(totalCups)} كوب
            </p>
          </div>
        </div>
        {visibleReadings.length === 0 ? (
          <p className="rounded-2xl bg-brand-secondary-50 p-4 text-center text-sm text-slate-500">
            لم تُسجل قراءات في هذه الدورة بعد.
          </p>
        ) : (
          <div className="space-y-2">
            {visibleReadings.map((reading) => {
              const resident = residents.find((item) => item.id === reading.resident_id);
              return (
                <article
                  key={reading.isTemp ? `temp-${reading.resident_id}` : reading.id}
                  className="rounded-2xl border border-brand-secondary-200 bg-brand-secondary-50 p-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-sm font-extrabold text-brand-900">
                          {resident?.name ?? 'ساكن غير معروف'}
                        </p>
                        {reading.isTemp && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                            مؤقتة
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {reading.isTemp ? 'قراءة من العداد الحيوي المؤقت' : formatDateTimeAr(reading.recorded_at)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <span className="ml-1 rounded-lg bg-brand-700 px-2.5 py-1.5 text-xs font-bold text-white">
                        {formatWaterCups(reading.consumption_thousandths)} كوب
                      </span>
                      {reading.isTemp ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedResidentId(reading.resident_id);
                            setPrevStr(formatThousandthsToInput(reading.prev_reading_thousandths));
                            setCurrStr(formatThousandthsToInput(reading.curr_reading_thousandths));
                            setError('');
                            setAddModalOpen(true);
                          }}
                          className="min-h-10 rounded-xl bg-accent-400 px-3 text-xs font-extrabold text-brand-900 hover:bg-accent-300"
                        >
                          حفظ فعلية
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            aria-label={`إضافة قراءة جديدة لـ ${resident?.name ?? ''}`}
                            title="إضافة قراءة جديدة لهذا الساكن"
                            onClick={() => {
                              setSelectedResidentId(reading.resident_id);
                              setError('');
                              setAddModalOpen(true);
                            }}
                            className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-400 text-brand-900 hover:bg-accent-300"
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            aria-label={`تعديل قراءة ${resident?.name ?? ''}`}
                            onClick={() => setEditingReading(reading)}
                            className="flex h-10 w-10 items-center justify-center rounded-xl text-brand-700 hover:bg-brand-secondary-200"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            aria-label={`حذف قراءة ${resident?.name ?? ''}`}
                            onClick={async () => {
                              if (!window.confirm('هل تريد حذف قراءة المياه هذه؟')) return;
                              await deleteWaterReading(reading.id!);
                            }}
                            className="flex h-10 w-10 items-center justify-center rounded-xl text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                    <p className="rounded-xl bg-white px-3 py-2 text-slate-600">
                      السابقة: <strong className="text-brand-900">{formatWaterCups(reading.prev_reading_thousandths)}</strong>
                    </p>
                    <p className="rounded-xl bg-white px-3 py-2 text-slate-600">
                      الحالية: <strong className="text-brand-900">{formatWaterCups(reading.curr_reading_thousandths)}</strong>
                    </p>
                  </div>
                  {reading.notes && <p className="mt-2 text-xs text-slate-600">ملاحظة: {reading.notes}</p>}
                </article>
              );
            })}
          </div>
        )}
        {combinedReadings.length > 5 && (
          <button
            type="button"
            onClick={() => setShowAllOpenReadings((value) => !value)}
            className="min-h-10 w-full rounded-xl border border-brand-secondary-300 text-sm font-bold text-brand-800"
          >
            {showAllOpenReadings ? 'عرض أحدث 5 قراءات' : `عرض كل القراءات (${combinedReadings.length})`}
          </button>
        )}
      </section>

      {/* مستخدمو عدادات المياه (بنفس تصميم الصفحة الرئيسية والترتيب المعتمد) */}
      <section className="rounded-3xl border border-brand-secondary-200 bg-white p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-brand-900">
              مستخدمو عدادات المياه ({orderedResidents.length})
            </h3>
            <p className="text-[11px] text-slate-500">
              عداد حيوي مؤقت بالترتيب المعتمد — اضغط حفظ قراءة فعلية للتسجيل
            </p>
          </div>
          <button
            type="button"
            onClick={handleResetTempWater}
            className="inline-flex items-center gap-1.5 rounded-xl border border-brand-secondary-200 bg-brand-secondary-50 px-3 py-1.5 text-xs font-bold text-brand-900 hover:bg-brand-secondary-100"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>تصفير المؤقت</span>
          </button>
        </div>

        {orderedResidents.length === 0 ? (
          <p className="text-sm text-slate-500 py-4 text-center">لا يوجد مستخدمو مياه مسجلون بعد.</p>
        ) : (
          <div className="space-y-2.5">
            {orderedResidents
              .filter((resident): resident is WaterResident & { id: number } => resident.id !== undefined)
              .map((resident, idx) => {
                const prevThousandths = previousWaterByResident?.[resident.id] ?? 0;
                const rawInput =
                  tempWaterInputs[resident.id] ?? formatThousandthsToInput(prevThousandths);
                const parsed = parseWaterToThousandths(rawInput);
                const currentThousandths = parsed !== null ? parsed : prevThousandths;
                const consumedThousandths = Math.max(0, currentThousandths - prevThousandths);
                const isInvalid = parsed !== null && parsed < prevThousandths;

                return (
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
                          onClick={() => {
                            setSelectedResidentId(resident.id);
                            setAddModalOpen(true);
                          }}
                          className="text-[11px] font-semibold text-brand-600 hover:underline"
                        >
                          حفظ قراءة فعلية
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                      <div className="rounded-xl bg-brand-secondary-50 px-3 py-2 flex items-center justify-between">
                        <span className="text-xs text-slate-500">القراءة السابقة (ثابتة)</span>
                        <span className="text-sm font-bold text-brand-900 tabular-nums" dir="ltr">
                          {formatWaterCups(prevThousandths)}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleWaterStep(resident.id, -100)}
                          disabled={consumedThousandths <= 0}
                          className="p-2 rounded-xl border border-brand-secondary-200 bg-brand-secondary-50 hover:bg-brand-secondary-100 text-brand-900 disabled:opacity-40 disabled:cursor-not-allowed"
                          title="إنقاص 0.1"
                        >
                          <Minus className="w-4 h-4" />
                        </button>

                        <div className="flex-1">
                          <input
                            type="number"
                            step="0.1"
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
                          onClick={() => handleWaterStep(resident.id, 100)}
                          className="px-2.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold flex items-center gap-1"
                          title="إضافة 0.1"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>0.1</span>
                        </button>
                      </div>
                    </div>

                    {isInvalid && (
                      <p className="text-[11px] text-rose-600 mt-1.5">
                        القراءة الحالية المؤقتة أقل من القراءة السابقة.
                      </p>
                    )}
                  </div>
                );
              })}
          </div>
        )}
      </section>

      <Modal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title="تسجيل قراءة مياه جديدة"
        maxWidthClass="max-w-lg"
      >
      <form
        onSubmit={handleSubmit}
        className="space-y-4"
      >
      <div>
        <label className="mb-1.5 block text-sm font-bold text-brand-900">الساكن / عداد المياه</label>
        <UserSearchSelect
          items={residents
            .filter((r) => r.id !== undefined)
            .map((r) => ({ id: r.id!, name: r.name }))}
          value={selectedResidentId}
          onChange={setSelectedResidentId}
          placeholder="ابحث واختر الساكن..."
        />
      </div>

      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-extrabold text-brand-900">قراءة العداد</h2>
          <p className="mt-0.5 text-[11px] text-slate-500">تأكد من القراءة السابقة ثم أدخل الرقم الظاهر على العداد.</p>
        </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3">
        <NumericInput
          label="القراءة السابقة (كوب)"
          value={prevStr}
          onChange={setPrevStr}
          maxDecimals={3}
          suffix="كوب"
        />
        <p className="mb-1 mt-1 text-[10px] text-slate-500">تُعبّأ بآخر قراءة للساكن ويمكن تعديلها.</p>
        </div>
        <div className="rounded-2xl border border-brand-secondary-200 bg-brand-secondary-50/60 p-3">
        <NumericInput
          label="القراءة الحالية (كوب)"
          value={currStr}
          onChange={setCurrStr}
          maxDecimals={3}
          suffix="كوب"
          autoFocus
        />
        </div>
      </div>
      </section>

      <div className="rounded-2xl bg-brand-700 p-4 text-white shadow-sm shadow-brand-900/10">
        <p className="text-xs font-bold text-white/70">ملخص القراءة</p>
        <div className="mt-3 flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-secondary-300/15 text-brand-secondary-300"><Droplets className="h-5 w-5" /></span>
          <div>
            <p className="text-[11px] font-semibold text-white/65">استهلاك المياه</p>
            <p className="mt-0.5 text-xl font-extrabold tabular-nums text-white">
              {deltaThousandths !== null ? `${formatWaterCups(deltaThousandths)} كوب` : '—'}
            </p>
          </div>
        </div>
      </div>

      <details className="group rounded-2xl border border-slate-200 bg-slate-50/60">
        <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between px-4 text-sm font-bold text-brand-800">
          تفاصيل إضافية <span className="text-xs font-medium text-slate-500 group-open:hidden">التاريخ والملاحظة</span>
        </summary>
        <div className="space-y-3 border-t border-slate-200 px-4 py-4">
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">التاريخ والوقت</label>
            <input type="datetime-local" value={recordedAt} onChange={(e) => setRecordedAt(e.target.value)} className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold" />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">ملاحظة (اختياري)</label>
            <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="أي تفاصيل إضافية..." className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm" />
          </div>
        </div>
      </details>

      {error && <InlineFeedback tone="error" message={error} />}
      {successMsg && <InlineFeedback tone="success" message={successMsg} />}

      <button
        type="submit"
        disabled={saving}
        className="min-h-[48px] w-full rounded-2xl bg-accent-400 px-4 text-base font-extrabold text-brand-900 shadow-sm transition hover:bg-accent-300 disabled:opacity-50"
      >
        {saving ? 'جارٍ الحفظ...' : 'حفظ قراءة المياه'}
      </button>
    </form>
      </Modal>

      <EditWaterReadingModal
        reading={editingReading}
        residents={residents}
        onClose={() => setEditingReading(null)}
        onSaved={() => setEditingReading(null)}
      />
    </div>
  );
};
