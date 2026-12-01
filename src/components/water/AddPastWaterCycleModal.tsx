import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, RotateCcw } from 'lucide-react';
import { Modal } from '../common/Modal';
import { NumericInput } from '../common/NumericInput';
import {
  computeWaterCyclePricing,
  createClosedPastWaterCycle,
  deriveWaterCycleTitle,
  getElectricityUserCycleBreakdown,
  getWaterCycleEditData,
  reopenWaterCycle,
  updateClosedWaterCycle,
  type ElectricityUserCycleBreakdown,
} from '../../db/waterService';
import {
  computeWaterAmountAgorot,
  distributeProportionally,
  parseCurrencyToAgorot,
  parseWaterToThousandths,
  roundShekelByThreshold,
} from '../../utils/math';
import {
  formatCurrency,
  formatKwh,
  formatWaterCups,
  toDateTimeLocalValue,
} from '../../utils/format';
import type {
  Cycle,
  Settings,
  User,
  WaterCycle,
  WaterDiscountMode,
  WaterReading,
  WaterResident,
} from '../../types/models';

interface AddPastWaterCycleModalProps {
  open: boolean;
  onClose: () => void;
  electricityCycles: Cycle[];
  waterCycles: WaterCycle[];
  residents: WaterResident[];
  electricityUsers: User[];
  settings: Settings;
  editingCycle?: WaterCycle | null;
  canReopenAsActive?: boolean;
}

export const AddPastWaterCycleModal: React.FC<AddPastWaterCycleModalProps> = ({
  open,
  onClose,
  electricityCycles,
  waterCycles,
  residents,
  electricityUsers,
  settings,
  editingCycle = null,
  canReopenAsActive = false,
}) => {
  const unlinkedClosedElecCycles = useMemo(() => {
    const linkedIds = new Set(
      waterCycles
        .filter((wc) => wc.id !== editingCycle?.id)
        .map((wc) => wc.linked_electricity_cycle_id)
        .filter((id): id is number => id !== null)
    );
    return electricityCycles.filter(
      (ec) => ec.id && ec.status === 'CLOSED' && !linkedIds.has(ec.id)
    );
  }, [electricityCycles, waterCycles, editingCycle?.id]);

  const [step, setStep] = useState<1 | 2>(1);
  const [selectedElecId, setSelectedElecId] = useState<number>(0);
  const [sourceElecUserId, setSourceElecUserId] = useState<number>(0);
  const [discountMode, setDiscountMode] = useState<WaterDiscountMode>('NET_BUILDING_BILL');
  const [title, setTitle] = useState('');
  const [endDateStr, setEndDateStr] = useState('');

  const [prevStrs, setPrevStrs] = useState<Record<number, string>>({});
  const [currStrs, setCurrStrs] = useState<Record<number, string>>({});
  const [discountStrs, setDiscountStrs] = useState<Record<number, string>>({});
  const [discountsAgorot, setDiscountsAgorot] = useState<Record<number, number>>({});

  const [buildingBreakdown, setBuildingBreakdown] =
    useState<ElectricityUserCycleBreakdown | null>(null);
  const [residentElecMap, setResidentElecMap] = useState<
    Map<number, ElectricityUserCycleBreakdown>
  >(new Map());

  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setStep(1);
    setError('');

    if (editingCycle?.id) {
      setSelectedElecId(editingCycle.linked_electricity_cycle_id ?? unlinkedClosedElecCycles[0]?.id ?? 0);
      setSourceElecUserId(
        editingCycle.source_electricity_user_id ??
          settings.water_source_electricity_user_id ??
          electricityUsers[0]?.id ??
          0
      );
      setDiscountMode(editingCycle.discount_mode ?? 'NET_BUILDING_BILL');
      setTitle(editingCycle.title);
      setEndDateStr(
        toDateTimeLocalValue(editingCycle.end_date ?? editingCycle.closed_at ?? undefined)
      );

      getWaterCycleEditData(editingCycle.id).then(({ readings, adjustments }) => {
        if (cancelled) return;
        const pStrs: Record<number, string> = {};
        const cStrs: Record<number, string> = {};
        for (const r of readings) {
          pStrs[r.resident_id] = formatWaterCups(r.prev_reading_thousandths);
          cStrs[r.resident_id] = formatWaterCups(r.curr_reading_thousandths);
        }
        const dAgorot: Record<number, number> = {};
        const dStrs: Record<number, string> = {};
        for (const a of adjustments) {
          if (a.discount_agorot > 0) {
            dAgorot[a.resident_id] = a.discount_agorot;
            dStrs[a.resident_id] = formatCurrency(a.discount_agorot);
          }
        }
        setPrevStrs(pStrs);
        setCurrStrs(cStrs);
        setDiscountsAgorot(dAgorot);
        setDiscountStrs(dStrs);
      });
    } else {
      const first = unlinkedClosedElecCycles[0];
      setSelectedElecId(first?.id ?? 0);
      setSourceElecUserId(
        settings.water_source_electricity_user_id ?? electricityUsers[0]?.id ?? 0
      );
      setDiscountMode('NET_BUILDING_BILL');
      setTitle(first ? deriveWaterCycleTitle(first.title) : '');
      setEndDateStr(
        toDateTimeLocalValue(first?.end_date ?? first?.closed_at ?? undefined)
      );
      setPrevStrs({});
      setCurrStrs({});
      setDiscountStrs({});
      setDiscountsAgorot({});
    }

    return () => {
      cancelled = true;
    };
  }, [open, editingCycle?.id, unlinkedClosedElecCycles.length]);

  useEffect(() => {
    if (!open || !selectedElecId || !sourceElecUserId) return;
    let cancelled = false;

    Promise.all([
      getElectricityUserCycleBreakdown(selectedElecId, sourceElecUserId),
      Promise.all(
        residents
          .filter((r) => r.linked_electricity_user_id)
          .map(async (r) => ({
            residentId: r.id!,
            bd: await getElectricityUserCycleBreakdown(
              selectedElecId,
              r.linked_electricity_user_id!
            ),
          }))
      ),
    ]).then(([bBd, resList]) => {
      if (cancelled) return;
      setBuildingBreakdown(bBd);
      const map = new Map<number, ElectricityUserCycleBreakdown>();
      for (const item of resList) map.set(item.residentId, item.bd);
      setResidentElecMap(map);
    });

    return () => {
      cancelled = true;
    };
  }, [open, selectedElecId, sourceElecUserId, residents]);

  const readingByResident = useMemo(() => {
    const map = new Map<number, WaterReading>();
    for (const r of residents) {
      if (!r.id) continue;
      const prev = parseWaterToThousandths(prevStrs[r.id] || '0') ?? 0;
      const curr = parseWaterToThousandths(currStrs[r.id] || '0') ?? 0;
      const cons = Math.max(0, curr - prev);
      map.set(r.id, {
        water_cycle_id: 0,
        resident_id: r.id,
        prev_reading_thousandths: prev,
        curr_reading_thousandths: curr,
        consumption_thousandths: cons,
        recorded_at: '',
        notes: '',
      });
    }
    return map;
  }, [residents, prevStrs, currStrs]);

  const pricing = useMemo(
    () =>
      computeWaterCyclePricing({
        residents,
        readingByResident,
        buildingGrossAgorot: buildingBreakdown?.grossAmountAgorot ?? 0,
        buildingNetAgorot: buildingBreakdown?.netAmountAgorot ?? 0,
        discountMode,
      }),
    [residents, readingByResident, buildingBreakdown, discountMode]
  );

  const totalAllocatedDiscountAgorot = Object.values(discountsAgorot).reduce(
    (s, v) => s + (v || 0),
    0
  );
  const targetBuildingDiscountAgorot =
    discountMode === 'GROSS_WITH_MANUAL_DISCOUNT'
      ? buildingBreakdown?.discountAgorot ?? 0
      : 0;
  const remainingDiscountAgorot =
    targetBuildingDiscountAgorot - totalAllocatedDiscountAgorot;

  const liveTotals = useMemo(() => {
    let totalWaterAgorot = 0;
    let totalElecAgorot = 0;
    let totalFinalAgorot = 0;
    for (const res of residents) {
      if (!res.id) continue;
      const cups = readingByResident.get(res.id)?.consumption_thousandths ?? 0;
      const cupRate = res.exempt_from_building_discount
        ? pricing.grossPricePerCupAgorot
        : pricing.standardPricePerCupAgorot;
      const waterAmt = computeWaterAmountAgorot(cups, cupRate);
      const elecAmt = residentElecMap.get(res.id)?.netAmountAgorot ?? 0;
      const disc = discountsAgorot[res.id] ?? 0;
      if (cups === 0 && elecAmt === 0 && disc === 0) continue;
      totalWaterAgorot += waterAmt;
      totalElecAgorot += elecAmt;
      totalFinalAgorot += roundShekelByThreshold(
        Math.max(0, waterAmt + elecAmt - disc)
      );
    }
    const netWaterCupsAgorot = Math.max(
      0,
      totalWaterAgorot - totalAllocatedDiscountAgorot
    );
    const buildingFinalBillAgorot = buildingBreakdown?.netAmountAgorot ?? 0;
    const totalRequiredBillAgorot = buildingFinalBillAgorot + totalElecAgorot;
    const overallDiffAgorot = totalFinalAgorot - totalRequiredBillAgorot;
    return {
      netWaterCupsAgorot,
      buildingFinalBillAgorot,
      totalRequiredBillAgorot,
      overallDiffAgorot,
      totalElecAgorot,
      totalFinalAgorot,
    };
  }, [
    residents,
    readingByResident,
    pricing,
    residentElecMap,
    discountsAgorot,
    totalAllocatedDiscountAgorot,
    buildingBreakdown?.netAmountAgorot,
  ]);

  const handleEqualDistributeDiscount = () => {
    const eligible = residents.filter(
      (r) =>
        r.id &&
        !r.exempt_from_building_discount &&
        ((readingByResident.get(r.id)?.consumption_thousandths ?? 0) > 0 ||
          (residentElecMap.get(r.id)?.netAmountAgorot ?? 0) > 0)
    );
    if (targetBuildingDiscountAgorot <= 0 || eligible.length === 0) return;
    const shares = distributeProportionally(
      targetBuildingDiscountAgorot,
      eligible.map((r) => ({ id: r.id!, weight: 1 }))
    );
    const next: Record<number, number> = {};
    const nextStrs: Record<number, string> = {};
    shares.forEach((val, rid) => {
      next[rid] = val;
      nextStrs[rid] = val ? formatCurrency(val) : '';
    });
    setDiscountsAgorot(next);
    setDiscountStrs(nextStrs);
  };

  const handleSubmit = async () => {
    setError('');
    if (!selectedElecId || !sourceElecUserId) {
      setError('يرجى اختيار دورة الكهرباء المغلقة والمستخدم المرتبط');
      return;
    }
    setSaving(true);
    try {
      const readingsPayload = residents
        .filter((r) => r.id)
        .map((r) => {
          const rid = r.id!;
          return {
            residentId: rid,
            previousReadingThousandths:
              parseWaterToThousandths(prevStrs[rid] || '0') ?? 0,
            currentReadingThousandths:
              parseWaterToThousandths(currStrs[rid] || '0') ?? 0,
          };
        });

      const chosenElec = unlinkedClosedElecCycles.find((c) => c.id === selectedElecId);
      if (editingCycle?.id) {
        await updateClosedWaterCycle({
          waterCycleId: editingCycle.id,
          linkedElectricityCycleId: selectedElecId,
          sourceElectricityUserId: sourceElecUserId,
          discountMode,
          title,
          endDate: endDateStr ? new Date(endDateStr).toISOString() : undefined,
          readings: readingsPayload,
          residentDiscountsAgorot: discountsAgorot,
        });
      } else {
        await createClosedPastWaterCycle({
          linkedElectricityCycleId: selectedElecId,
          sourceElectricityUserId: sourceElecUserId,
          discountMode,
          title,
          startDate: chosenElec?.start_date,
          endDate: endDateStr ? new Date(endDateStr).toISOString() : undefined,
          readings: readingsPayload,
          residentDiscountsAgorot: discountsAgorot,
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إضافة دورة المياه السابقة');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`${
        editingCycle ? 'تعديل دورة مياه مغلقة' : 'إضافة دورة مياه سابقة (مغلقة)'
      } — خطوة ${step} من 2`}
      headerExtra={
        step === 2 ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold tabular-nums">
            <span className="rounded-lg bg-brand-secondary-100 px-2 py-0.5 text-brand-secondary-900">
              أكواب المياه: {formatCurrency(liveTotals.netWaterCupsAgorot)}{' '}
              {settings.currency_symbol}
            </span>
            <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-slate-800">
              فاتورة العمارة: {formatCurrency(liveTotals.buildingFinalBillAgorot)}{' '}
              {settings.currency_symbol}
            </span>
            <span
              className={`rounded-lg px-2 py-0.5 ${
                liveTotals.overallDiffAgorot < 0
                  ? 'bg-rose-100 text-rose-800'
                  : 'bg-brand-secondary-100 text-brand-secondary-900'
              }`}
            >
              {liveTotals.overallDiffAgorot < 0
                ? `عجز كلي: ${formatCurrency(
                    Math.abs(liveTotals.overallDiffAgorot)
                  )} ${settings.currency_symbol}`
                : liveTotals.overallDiffAgorot > 0
                ? `فائض: ${formatCurrency(liveTotals.overallDiffAgorot)} ${
                    settings.currency_symbol
                  }`
                : 'متطابق'}
            </span>
            <span className="rounded-lg bg-brand-100 px-2 py-0.5 text-brand-900">
              كهرباء: {formatCurrency(liveTotals.totalElecAgorot)}{' '}
              {settings.currency_symbol}
            </span>
            <span className="rounded-lg bg-slate-900 px-2 py-0.5 text-white">
              النهائي: {formatCurrency(liveTotals.totalFinalAgorot)}{' '}
              {settings.currency_symbol}
            </span>
          </div>
        ) : undefined
      }
      maxWidthClass="max-w-xl"
    >
      {unlinkedClosedElecCycles.length === 0 ? (
        <p className="py-4 text-center text-xs font-bold text-accent-800">
          لا توجد دورات كهرباء مغلقة غير مرتبطة بدورة مياه حالياً.
        </p>
      ) : (
        <div className="space-y-4">
          {step === 1 && (
            <div className="space-y-3">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700">
                  دورة الكهرباء المغلقة غير المرتبطة بمياه:
                </label>
                <select
                  value={selectedElecId}
                  onChange={(e) => {
                    const nextId = Number(e.target.value);
                    setSelectedElecId(nextId);
                    const chosen = unlinkedClosedElecCycles.find((c) => c.id === nextId);
                    if (chosen) {
                      setTitle(deriveWaterCycleTitle(chosen.title));
                      setEndDateStr(
                        toDateTimeLocalValue(
                          chosen.end_date ?? chosen.closed_at ?? undefined
                        )
                      );
                    }
                  }}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold"
                >
                  {unlinkedClosedElecCycles.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700">
                  مستخدم الكهرباء الخاص بالعمارة / البئر:
                </label>
                <select
                  value={sourceElecUserId}
                  onChange={(e) => setSourceElecUserId(Number(e.target.value))}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold"
                >
                  {electricityUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">
                    اسم دورة المياه:
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">
                    تاريخ الإقفال:
                  </label>
                  <input
                    type="datetime-local"
                    value={endDateStr}
                    onChange={(e) => setEndDateStr(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm font-semibold"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-700">
                  طريقة احتساب سعر الكوب وخصم العمارة:
                </p>
                <button
                  type="button"
                  onClick={() => setDiscountMode('NET_BUILDING_BILL')}
                  className={`w-full rounded-xl border p-2.5 text-right text-xs font-bold ${
                    discountMode === 'NET_BUILDING_BILL'
                      ? 'border-brand-secondary-700 bg-brand-secondary-50 text-brand-secondary-900'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  الطريقة 1: خصم كامل كيلوات العمارة أولاً ثم قسمة الصافي على الأكواب
                </button>
                <button
                  type="button"
                  onClick={() => setDiscountMode('GROSS_WITH_MANUAL_DISCOUNT')}
                  className={`w-full rounded-xl border p-2.5 text-right text-xs font-bold ${
                    discountMode === 'GROSS_WITH_MANUAL_DISCOUNT'
                      ? 'border-brand-secondary-700 bg-brand-secondary-50 text-brand-secondary-900'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  الطريقة 2: حساب سعر الكوب قبل الخصم + توزيع الخصم على السكان
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 rounded-xl bg-brand-secondary-700 px-3 py-2 text-xs font-bold text-white">
                <span>
                  إجمالي الأكواب: {formatWaterCups(pricing.totalCupsThousandths)} كوب
                </span>
                <span>
                  سعر الكوب: {formatCurrency(pricing.standardPricePerCupAgorot)}{' '}
                  {settings.currency_symbol}
                </span>
              </div>

              {targetBuildingDiscountAgorot > 0 && (
                <div className="flex items-center justify-between rounded-xl bg-accent-50 px-3 py-2 text-xs font-bold text-accent-900">
                  <span>
                    خصم العمارة المتاح: {formatCurrency(remainingDiscountAgorot)}{' '}
                    {settings.currency_symbol}
                  </span>
                  <button
                    type="button"
                    onClick={handleEqualDistributeDiscount}
                    className="rounded-lg bg-brand-secondary-700 px-2.5 py-1 text-white"
                  >
                    توزيع بالتساوي
                  </button>
                </div>
              )}

              {liveTotals.overallDiffAgorot < 0 &&
                pricing.totalCupsThousandths > 0 && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800 tabular-nums">
                    تحذير: إجمالي المستحقات النهائية على السكان أقل من إجمالي الفواتير المطلوبة بعجز قدره{' '}
                    {formatCurrency(Math.abs(liveTotals.overallDiffAgorot))}{' '}
                    {settings.currency_symbol}.
                  </div>
                )}

              <div className="space-y-2.5">
                {residents.map((res) => {
                  if (!res.id) return null;
                  const rid = res.id;
                  const r = readingByResident.get(rid);
                  const cups = r?.consumption_thousandths ?? 0;
                  const cupRate = res.exempt_from_building_discount
                    ? pricing.grossPricePerCupAgorot
                    : pricing.standardPricePerCupAgorot;
                  const waterAmt = computeWaterAmountAgorot(cups, cupRate);
                  const elecBd = residentElecMap.get(rid);
                  const elecAmt = elecBd?.netAmountAgorot ?? 0;
                  const disc = discountsAgorot[rid] ?? 0;
                  const finalRounded = roundShekelByThreshold(
                    Math.max(0, waterAmt + elecAmt - disc)
                  );

                  return (
                    <div
                      key={rid}
                      className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-bold text-slate-900">{res.name}</span>
                        <span className="rounded-full bg-brand-secondary-100 px-2.5 py-0.5 font-bold tabular-nums text-brand-secondary-900">
                          الصافي: {formatCurrency(finalRounded)} {settings.currency_symbol}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="mb-0.5 block text-[11px] text-slate-500">
                            القراءة السابقة (أكواب)
                          </label>
                          <NumericInput
                            maxDecimals={3}
                            placeholder="0"
                            value={prevStrs[rid] ?? ''}
                            onChange={(val) =>
                              setPrevStrs((p) => ({ ...p, [rid]: val }))
                            }
                          />
                        </div>
                        <div>
                          <label className="mb-0.5 block text-[11px] text-slate-500">
                            القراءة الحالية (أكواب)
                          </label>
                          <NumericInput
                            maxDecimals={3}
                            placeholder="0"
                            value={currStrs[rid] ?? ''}
                            onChange={(val) =>
                              setCurrStrs((p) => ({ ...p, [rid]: val }))
                            }
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white p-2 tabular-nums">
                        <span>
                          المياه: {formatWaterCups(cups)} كوب ={' '}
                          <strong>
                            {formatCurrency(waterAmt)} {settings.currency_symbol}
                          </strong>
                        </span>
                        <span>
                          الكهرباء:{' '}
                          <strong>
                            {elecAmt > 0
                              ? `${formatKwh(elecBd?.kwhTenths ?? 0)} ك.و = ${formatCurrency(
                                  elecAmt
                                )} ${settings.currency_symbol}`
                              : '0.00'}
                          </strong>
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-700 tabular-nums">
                          مجموع الفاتورتين: {formatCurrency(waterAmt + elecAmt)}{' '}
                          {settings.currency_symbol}
                        </span>
                        <div className="w-32">
                          <NumericInput
                            maxDecimals={2}
                            placeholder="خصم (0.00)"
                            value={discountStrs[rid] ?? ''}
                            onChange={(str) => {
                              setDiscountStrs((p) => ({ ...p, [rid]: str }));
                              const ag = parseCurrencyToAgorot(str) ?? 0;
                              setDiscountsAgorot((p) => ({ ...p, [rid]: ag }));
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {error && (
            <p className="rounded-xl bg-rose-50 p-3 text-xs font-bold text-rose-700">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-3">
            {step === 2 ? (
              <button
                type="button"
                onClick={() => setStep(1)}
                className="flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-700"
              >
                <ArrowRight className="h-4 w-4" />
                <span>السابق</span>
              </button>
            ) : editingCycle?.id && canReopenAsActive ? (
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  if (
                    !window.confirm(
                      'هل تريد إرجاع هذه الدورة إلى دورة نشطة (مفتوحة)؟'
                    )
                  )
                    return;
                  setError('');
                  setSaving(true);
                  try {
                    await reopenWaterCycle(editingCycle.id!);
                    onClose();
                  } catch (err) {
                    setError(
                      err instanceof Error ? err.message : 'تعذر إعادة فتح الدورة'
                    );
                  } finally {
                    setSaving(false);
                  }
                }}
                className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-accent-300 bg-accent-50 px-3 text-xs font-bold text-accent-900 hover:bg-accent-100"
              >
                <RotateCcw className="h-4 w-4" />
                <span>إعادة فتح كدورة نشطة</span>
              </button>
            ) : (
              <div />
            )}

            {step === 1 ? (
              <button
                type="button"
                onClick={() => setStep(2)}
                className="flex min-h-[44px] items-center gap-1 rounded-xl bg-brand-secondary-700 px-5 text-sm font-bold text-white hover:bg-brand-secondary-800"
              >
                <span>التالي: القراءات والخصومات</span>
                <ArrowLeft className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={handleSubmit}
                className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-900 px-5 text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Check className="h-4 w-4" />
                <span>{saving ? 'جارٍ الحفظ...' : 'حفظ الدورة المغلقة'}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
};
