import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Lock } from 'lucide-react';
import { Modal } from '../common/Modal';
import { NumericInput } from '../common/NumericInput';
import {
  computeWaterCyclePricing,
  executeCloseWaterCycle,
  getElectricityUserCycleBreakdown,
  getLastWaterReadingForResident,
  saveWaterCycleTempReadings,
  saveWaterReading,
  sortWaterResidentsByCustomOrder,
  type ElectricityUserCycleBreakdown,
} from '../../db/waterService';
import {
  computeWaterAmountAgorot,
  distributeProportionally,
  parseCurrencyToAgorot,
  parseWaterToThousandths,
  roundWithNoDeficit,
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

interface WaterClosingWizardModalProps {
  open: boolean;
  onClose: () => void;
  waterCycle: WaterCycle;
  waterReadings: WaterReading[];
  residents: WaterResident[];
  closedElectricityCycles: Cycle[];
  electricityUsers: User[];
  settings: Settings;
  onClosed: () => void;
}

export const WaterClosingWizardModal: React.FC<WaterClosingWizardModalProps> = ({
  open,
  onClose,
  waterCycle,
  waterReadings,
  residents,
  closedElectricityCycles,
  electricityUsers,
  settings,
  onClosed,
}) => {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [selectedElecCycleId, setSelectedElecCycleId] = useState<number>(
    closedElectricityCycles[0]?.id ?? 0
  );
  const [sourceElecUserId, setSourceElecUserId] = useState<number>(
    settings.water_source_electricity_user_id ?? electricityUsers[0]?.id ?? 0
  );
  const [discountMode, setDiscountMode] = useState<WaterDiscountMode>('NET_BUILDING_BILL');
  const [endDateStr, setEndDateStr] = useState(() => toDateTimeLocalValue());

  const [buildingBreakdown, setBuildingBreakdown] =
    useState<ElectricityUserCycleBreakdown | null>(null);
  const [residentElecMap, setResidentElecMap] = useState<
    Map<number, ElectricityUserCycleBreakdown>
  >(new Map());

  const [residentDiscountsAgorot, setResidentDiscountsAgorot] = useState<
    Record<number, number>
  >({});
  const [residentDiscountStrs, setResidentDiscountStrs] = useState<
    Record<number, string>
  >({});
  const [residentFundFeesAgorot, setResidentFundFeesAgorot] = useState<
    Record<number, number>
  >({});
  const [residentFundFeeStrs, setResidentFundFeeStrs] = useState<
    Record<number, string>
  >({});
  const [closingReadingStrs, setClosingReadingStrs] = useState<Record<number, string>>({});
  const [prevReadingsMap, setPrevReadingsMap] = useState<Record<number, number>>({});

  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setStep(1);
      const draft = waterCycle.closing_draft;
      const preferred =
        draft?.linkedElectricityCycleId &&
        closedElectricityCycles.some((c) => c.id === draft.linkedElectricityCycleId)
          ? draft.linkedElectricityCycleId
          : waterCycle.linked_electricity_cycle_id &&
            closedElectricityCycles.some((c) => c.id === waterCycle.linked_electricity_cycle_id)
          ? waterCycle.linked_electricity_cycle_id
          : closedElectricityCycles[0]?.id ?? 0;
      setSelectedElecCycleId(preferred);
      setSourceElecUserId(
        draft?.sourceElectricityUserId ??
          settings.water_source_electricity_user_id ??
          electricityUsers[0]?.id ??
          0
      );
      setDiscountMode(draft?.discountMode ?? 'NET_BUILDING_BILL');
      const preferredElec = closedElectricityCycles.find((c) => c.id === preferred);
      setEndDateStr(
        toDateTimeLocalValue(
          draft?.endDate ??
            preferredElec?.end_date ??
            preferredElec?.closed_at ??
            undefined
        )
      );
      const draftDiscounts = draft?.residentDiscountsAgorot ?? {};
      setResidentDiscountsAgorot({ ...draftDiscounts });
      const discStrs: Record<number, string> = {};
      for (const [rid, val] of Object.entries(draftDiscounts)) {
        if (val) discStrs[Number(rid)] = formatCurrency(val);
      }
      setResidentDiscountStrs(discStrs);

      const draftFundFees = draft?.residentFundFeesAgorot ?? {};
      setResidentFundFeesAgorot({ ...draftFundFees });
      const feeStrs: Record<number, string> = {};
      for (const [rid, val] of Object.entries(draftFundFees)) {
        if (val) feeStrs[Number(rid)] = formatCurrency(val);
      }
      setResidentFundFeeStrs(feeStrs);
      // تهيئة القراءات النهائية من العداد الحيوي المؤقت (temp_readings) أو القراءة المحفوظة
      void (async () => {
        const prevMap: Record<number, number> = {};
        const initStrs: Record<number, string> = {};
        for (const r of orderedResidents) {
          if (r.id === undefined) continue;
          const prevVal = await getLastWaterReadingForResident(r.id, waterCycle.id);
          prevMap[r.id] = prevVal;
          const tempVal = waterCycle.temp_readings?.[r.id];
          const savedVal = readingByResident.get(r.id)?.curr_reading_thousandths;
          if (tempVal !== undefined && tempVal !== '') {
            initStrs[r.id] = tempVal;
          } else if (savedVal !== undefined) {
            initStrs[r.id] = String(savedVal / 1000);
          } else {
            initStrs[r.id] = String(prevVal / 1000);
          }
        }
        setPrevReadingsMap(prevMap);
        setClosingReadingStrs(initStrs);
      })();
      setError('');
    }
  }, [open, waterCycle.id]);

  // Load building & linked residents electricity breakdowns for selected closed electricity cycle
  useEffect(() => {
    if (!open || !selectedElecCycleId || !sourceElecUserId) return;
    let cancelled = false;

    Promise.all([
      getElectricityUserCycleBreakdown(selectedElecCycleId, sourceElecUserId),
      Promise.all(
        residents
          .filter((r) => r.linked_electricity_user_id)
          .map(async (r) => ({
            residentId: r.id!,
            bd: await getElectricityUserCycleBreakdown(
              selectedElecCycleId,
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
  }, [open, selectedElecCycleId, sourceElecUserId, residents]);

  const totalCupsThousandths = useMemo(
    () => waterReadings.reduce((s, r) => s + r.consumption_thousandths, 0),
    [waterReadings]
  );

  const readingByResident = useMemo(
    () => new Map(waterReadings.map((r) => [r.resident_id, r])),
    [waterReadings]
  );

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

  const pricePerCupAgorot = pricing.standardPricePerCupAgorot;
  const exemptPricePerCupAgorot = pricing.grossPricePerCupAgorot;

  const orderedResidents = useMemo(
    () => sortWaterResidentsByCustomOrder(residents),
    [residents]
  );

  const activeCycleResidents = useMemo(
    () =>
      orderedResidents.filter((r) => {
        const cups = readingByResident.get(r.id!)?.consumption_thousandths ?? 0;
        const elec = residentElecMap.get(r.id!)?.netAmountAgorot ?? 0;
        return cups > 0 || elec > 0;
      }),
    [orderedResidents, readingByResident, residentElecMap]
  );

  const totalAllocatedDiscountAgorot = Object.values(residentDiscountsAgorot).reduce(
    (s, v) => s + (v || 0),
    0
  );
  const targetBuildingDiscountAgorot =
    discountMode === 'GROSS_WITH_MANUAL_DISCOUNT'
      ? buildingBreakdown?.discountAgorot ?? 0
      : 0;
  const remainingDiscountAgorot =
    targetBuildingDiscountAgorot - totalAllocatedDiscountAgorot;

  const totalFundFeesAgorot = Object.values(residentFundFeesAgorot).reduce(
    (s, v) => s + (v || 0),
    0
  );

  const liveRoundedMap = useMemo(() => {
    const items: Array<{ id: number; rawAgorot: number }> = [];
    let totalElec = 0;
    for (const res of residents) {
      if (!res.id) continue;
      const rid = res.id;
      const cups = readingByResident.get(rid)?.consumption_thousandths ?? 0;
      const cupRate = res.exempt_from_building_discount
        ? exemptPricePerCupAgorot
        : pricePerCupAgorot;
      const waterAmt = computeWaterAmountAgorot(cups, cupRate);
      const elecAmt = residentElecMap.get(rid)?.netAmountAgorot ?? 0;
      const fundFee = residentFundFeesAgorot[rid] ?? 0;
      const disc = residentDiscountsAgorot[rid] ?? 0;
      if (cups === 0 && elecAmt === 0 && fundFee === 0 && disc === 0) continue;
      totalElec += elecAmt;
      items.push({
        id: rid,
        rawAgorot: Math.max(0, waterAmt + elecAmt + fundFee - disc),
      });
    }
    const targetMin = (buildingBreakdown?.netAmountAgorot ?? 0) + totalElec + totalFundFeesAgorot;
    return roundWithNoDeficit(items, targetMin);
  }, [
    residents,
    readingByResident,
    exemptPricePerCupAgorot,
    pricePerCupAgorot,
    residentElecMap,
    residentFundFeesAgorot,
    residentDiscountsAgorot,
    buildingBreakdown?.netAmountAgorot,
    totalFundFeesAgorot,
  ]);

  const step3LiveTotals = useMemo(() => {
    let totalWaterAgorot = 0;
    let totalElecAgorot = 0;
    let totalFinalAgorot = 0;
    for (const res of residents) {
      if (!res.id) continue;
      const rid = res.id;
      const cups = readingByResident.get(rid)?.consumption_thousandths ?? 0;
      const cupRate = res.exempt_from_building_discount
        ? exemptPricePerCupAgorot
        : pricePerCupAgorot;
      const waterAmt = computeWaterAmountAgorot(cups, cupRate);
      const elecAmt = residentElecMap.get(rid)?.netAmountAgorot ?? 0;
      const fundFee = residentFundFeesAgorot[rid] ?? 0;
      const disc = residentDiscountsAgorot[rid] ?? 0;
      if (cups === 0 && elecAmt === 0 && fundFee === 0 && disc === 0) continue;
      const finalRounded = liveRoundedMap.get(rid)?.finalAgorot ?? 0;
      totalWaterAgorot += waterAmt;
      totalElecAgorot += elecAmt;
      totalFinalAgorot += finalRounded;
    }
    const netWaterCupsAgorot = Math.max(
      0,
      totalWaterAgorot - totalAllocatedDiscountAgorot
    );
    const buildingFinalBillAgorot = buildingBreakdown?.netAmountAgorot ?? 0;
    const totalRequiredBillAgorot =
      buildingFinalBillAgorot + totalElecAgorot + totalFundFeesAgorot;
    const overallDiffAgorot = totalFinalAgorot - totalRequiredBillAgorot;
    return {
      totalWaterAgorot,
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
    exemptPricePerCupAgorot,
    pricePerCupAgorot,
    residentElecMap,
    residentFundFeesAgorot,
    residentDiscountsAgorot,
    liveRoundedMap,
    totalAllocatedDiscountAgorot,
    buildingBreakdown?.netAmountAgorot,
    totalFundFeesAgorot,
  ]);

  const handleEqualDistributeDiscount = () => {
    const eligible = activeCycleResidents.filter(
      (r) => !r.exempt_from_building_discount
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
    setResidentDiscountsAgorot(next);
    setResidentDiscountStrs(nextStrs);
  };

  const handleConfirm = async () => {
    setError('');
    if (!selectedElecCycleId || !sourceElecUserId) {
      setError('يرجى اختيار دورة الكهرباء المغلقة والمستخدم المرتبط');
      return;
    }
    setSubmitting(true);
    try {
      // حفظ القراءات النهائية (المأخوذة من العداد المؤقت أو المعدلة في الإقفال) كقراءات رسمية ثابتة
      for (const r of orderedResidents) {
        if (r.id === undefined) continue;
        const raw = closingReadingStrs[r.id];
        if (raw === undefined || raw === '') continue;
        const currThousandths = parseWaterToThousandths(raw);
        const prevThousandths = prevReadingsMap[r.id] ?? 0;
        if (currThousandths !== null && currThousandths >= prevThousandths) {
          await saveWaterReading({
            water_cycle_id: waterCycle.id!,
            resident_id: r.id,
            prev_reading_thousandths: prevThousandths,
            curr_reading_thousandths: currThousandths,
            recorded_at: new Date(endDateStr).toISOString(),
            notes: '',
          });
        }
      }
      await executeCloseWaterCycle({
        waterCycleId: waterCycle.id!,
        linkedElectricityCycleId: selectedElecCycleId,
        sourceElectricityUserId: sourceElecUserId,
        discountMode,
        endDate: new Date(endDateStr).toISOString(),
        residentDiscountsAgorot,
        residentFundFeesAgorot,
      });
      await saveWaterCycleTempReadings(waterCycle.id!, undefined);
      try {
        localStorage.removeItem('water_temp_readings_v1');
      } catch {
        // ignore storage errors
      }
      onClosed();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إقفال دورة المياه');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="إقفال دورة المياه"
      headerExtra={
        step >= 3 ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold tabular-nums">
            <span className="rounded-lg bg-brand-secondary-100 px-2 py-0.5 text-brand-secondary-900">
              أكواب المياه: {formatCurrency(step3LiveTotals.netWaterCupsAgorot)}{' '}
              {settings.currency_symbol}
            </span>
            <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-slate-800">
              فاتورة العمارة: {formatCurrency(step3LiveTotals.buildingFinalBillAgorot)}{' '}
              {settings.currency_symbol}
            </span>
            <span
              className={`rounded-lg px-2 py-0.5 ${
                step3LiveTotals.overallDiffAgorot < 0
                  ? 'bg-rose-100 text-rose-800'
                  : 'bg-brand-secondary-100 text-brand-secondary-900'
              }`}
            >
              {step3LiveTotals.overallDiffAgorot < 0
                ? `عجز كلي: ${formatCurrency(
                    Math.abs(step3LiveTotals.overallDiffAgorot)
                  )} ${settings.currency_symbol}`
                : step3LiveTotals.overallDiffAgorot > 0
                ? `فائض: ${formatCurrency(step3LiveTotals.overallDiffAgorot)} ${
                    settings.currency_symbol
                  }`
                : 'متطابق'}
            </span>
            <span className="rounded-lg bg-brand-100 px-2 py-0.5 text-brand-900">
              كهرباء: {formatCurrency(step3LiveTotals.totalElecAgorot)}{' '}
              {settings.currency_symbol}
            </span>
            <span className="rounded-lg bg-slate-900 px-2 py-0.5 text-white">
              النهائي: {formatCurrency(step3LiveTotals.totalFinalAgorot)}{' '}
              {settings.currency_symbol}
            </span>
          </div>
        ) : undefined
      }
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-4">
        <div className="space-y-2 rounded-2xl border border-brand-secondary-200 bg-brand-secondary-50/70 p-3.5" role="progressbar" aria-label="تقدم إقفال دورة المياه" aria-valuemin={1} aria-valuemax={4} aria-valuenow={step}>
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-brand-secondary-800">الخطوة {step} من 4</p>
              <p className="mt-0.5 text-sm font-extrabold text-brand-900">
                {step === 1
                  ? 'ربط دورة الكهرباء'
                  : step === 2
                  ? 'تحديد التسعير والخصومات'
                  : step === 3
                  ? 'فواتير السكان والخصومات'
                  : 'صندوق العمارة (خدمات / صيانة)'}
              </p>
            </div>
            <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold tabular-nums text-brand-800">{Math.round((step / 4) * 100)}%</span>
          </div>
          <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
            {[1, 2, 3, 4].map((s) => (
              <div key={s} className={`h-1.5 rounded-full ${s <= step ? 'bg-brand-700' : 'bg-slate-200'}`} />
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-white p-3 text-xs sm:grid-cols-3">
          <div className="col-span-2 min-w-0 sm:col-span-1">
            <p className="text-[10px] font-semibold text-slate-500">دورة المياه</p>
            <p className="truncate font-bold text-brand-900">{waterCycle.title}</p>
          </div>
          <div className="sm:border-x sm:border-slate-100 sm:px-2">
            <p className="text-[10px] font-semibold text-slate-500">الاستهلاك المسجل</p>
            <p className="font-extrabold tabular-nums text-brand-secondary-900">{formatWaterCups(totalCupsThousandths)} كوب</p>
          </div>
          <div className="text-left sm:text-right">
            <p className="text-[10px] font-semibold text-slate-500">دورة الكهرباء</p>
            <p className="truncate font-bold text-brand-800">{closedElectricityCycles.find((cycle) => cycle.id === selectedElecCycleId)?.title ?? 'لم تُحدد بعد'}</p>
          </div>
        </div>

        {/* STEP 1: Link Closed Electricity Cycle */}
        {step === 1 && (
          <div className="space-y-4">
            <h4 className="text-sm font-bold text-slate-900">
              1. ربط دورة المياه بدورة كهرباء مغلقة
            </h4>

            {closedElectricityCycles.length === 0 ? (
              <p className="rounded-xl bg-accent-50 p-3 text-xs font-bold text-accent-900">
                لا توجد دورات كهرباء مغلقة بعد. يجب إقفال دورة الكهرباء أولاً.
              </p>
            ) : (
              <>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700">
                    دورة الكهرباء المغلقة:
                  </label>
                  <select
                    value={selectedElecCycleId}
                    onChange={(e) => {
                      const nextId = Number(e.target.value);
                      setSelectedElecCycleId(nextId);
                      const chosen = closedElectricityCycles.find((c) => c.id === nextId);
                      if (chosen) {
                        setEndDateStr(
                          toDateTimeLocalValue(
                            chosen.end_date ?? chosen.closed_at ?? undefined
                          )
                        );
                      }
                    }}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold"
                  >
                    {closedElectricityCycles.map((c) => (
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

                {buildingBreakdown && (
                  <div className="grid grid-cols-2 gap-2 rounded-xl border border-brand-secondary-200 bg-brand-secondary-50 p-3 text-xs">
                    <div>
                      <p className="text-brand-secondary-700">سحب العمارة (كهرباء)</p>
                      <p className="font-bold tabular-nums text-brand-secondary-950">
                        {formatKwh(buildingBreakdown.kwhTenths)} ك.و
                      </p>
                    </div>
                    <div>
                      <p className="text-brand-secondary-700">إجمالي الأكواب (مياه)</p>
                      <p className="font-bold tabular-nums text-brand-secondary-950">
                        {formatWaterCups(totalCupsThousandths)} كوب
                      </p>
                    </div>
                    <div>
                      <p className="text-brand-secondary-700">المبلغ قبل الخصم</p>
                      <p className="font-bold tabular-nums text-slate-900">
                        {formatCurrency(buildingBreakdown.grossAmountAgorot)}{' '}
                        {settings.currency_symbol}
                      </p>
                    </div>
                    <div>
                      <p className="text-brand-secondary-700">خصم العمارة</p>
                      <p className="font-bold tabular-nums text-brand-secondary-900">
                        {formatCurrency(buildingBreakdown.discountAgorot)}{' '}
                        {settings.currency_symbol} ({formatKwh(buildingBreakdown.discountKwhTenths)}{' '}
                        ك.و)
                      </p>
                    </div>
                  </div>
                )}

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700">
                    تاريخ إقفال دورة المياه:
                  </label>
                  <input
                    type="datetime-local"
                    value={endDateStr}
                    onChange={(e) => setEndDateStr(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm font-semibold"
                  />
                </div>
              </>
            )}
          </div>
        )}

        {/* STEP 2: Discount Method & Price Per Cup */}
        {step === 2 && (
          <div className="space-y-4">
            <h4 className="text-sm font-bold text-slate-900">
              2. طريقة احتساب سعر الكوب وخصم العمارة
            </h4>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setDiscountMode('NET_BUILDING_BILL')}
                className={`w-full rounded-xl border p-3 text-right transition ${
                  discountMode === 'NET_BUILDING_BILL'
                    ? 'border-brand-secondary-700 bg-brand-secondary-50'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <p className="text-xs font-bold text-slate-900">
                  الطريقة 1: خصم كامل كيلوات العمارة أولاً ثم قسمة الصافي على الأكواب
                </p>
                <p className="mt-1 text-[11px] text-slate-600">
                  ينخفض سعر الكوب على الجميع تلقائياً.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setDiscountMode('GROSS_WITH_MANUAL_DISCOUNT')}
                className={`w-full rounded-xl border p-3 text-right transition ${
                  discountMode === 'GROSS_WITH_MANUAL_DISCOUNT'
                    ? 'border-brand-secondary-700 bg-brand-secondary-50'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <p className="text-xs font-bold text-slate-900">
                  الطريقة 2: حساب سعر الكوب قبل الخصم + توزيع مبلغ الخصم على السكان
                </p>
                <p className="mt-1 text-[11px] text-slate-600">
                  يُحسب سعر الكوب على المبلغ الكامل، ويُطرح الخصم يدوياً (أو بالتساوي) من
                  السكان في الخطوة التالية.
                </p>
              </button>
            </div>

            <div className="rounded-xl border border-brand-secondary-200 bg-brand-secondary-700 p-4 text-center text-white">
              <p className="text-xs text-brand-secondary-100">سعر الكوب المحتسب لهذه الدورة</p>
              <p className="mt-1 text-2xl font-bold tabular-nums">
                {formatCurrency(pricePerCupAgorot)} {settings.currency_symbol} / كوب
              </p>
              {pricing.hasExemptResidents &&
                exemptPricePerCupAgorot !== pricePerCupAgorot && (
                  <p className="mt-1.5 text-xs font-bold text-accent-200 tabular-nums">
                    سعر الكوب للمستثنى من الخصم: {formatCurrency(exemptPricePerCupAgorot)}{' '}
                    {settings.currency_symbol} / كوب
                  </p>
                )}
            </div>
          </div>
        )}

        {/* STEP 3: Per-Resident Water + Electricity + Manual Discount + 0.3 Rounding */}
        {step === 3 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-slate-900">
                3. فواتير السكان والخصومات (مياه + كهرباء)
              </h4>
              {targetBuildingDiscountAgorot > 0 && (
                <button
                  type="button"
                  onClick={handleEqualDistributeDiscount}
                  className="min-h-[38px] rounded-xl bg-brand-secondary-700 px-3 text-xs font-bold text-white"
                >
                  توزيع بالتساوي
                </button>
              )}
            </div>

            {targetBuildingDiscountAgorot > 0 && (
              <div className="flex items-center justify-between rounded-xl bg-accent-50 px-3 py-2 text-xs font-bold text-accent-900">
                <span>خصم العمارة المتاح للتوزيع:</span>
                <span className="tabular-nums">
                  المتبقي: {formatCurrency(remainingDiscountAgorot)}{' '}
                  {settings.currency_symbol}
                </span>
              </div>
            )}

            {step3LiveTotals.overallDiffAgorot < 0 && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-bold text-rose-800 tabular-nums">
                تحذير: إجمالي المستحقات النهائية على السكان (
                {formatCurrency(step3LiveTotals.totalFinalAgorot)}{' '}
                {settings.currency_symbol}) أقل من إجمالي الفواتير المطلوبة (
                {formatCurrency(step3LiveTotals.totalRequiredBillAgorot)}{' '}
                {settings.currency_symbol}) بعجز قدره{' '}
                {formatCurrency(Math.abs(step3LiveTotals.overallDiffAgorot))}{' '}
                {settings.currency_symbol}. ستُغلق الدورة مع تسجيل تحذير العجز.
              </div>
            )}

            <div className="space-y-2.5">
              {activeCycleResidents.map((res) => {
                const rid = res.id!;
                const cups = readingByResident.get(rid)?.consumption_thousandths ?? 0;
                const cupRate = res.exempt_from_building_discount
                  ? exemptPricePerCupAgorot
                  : pricePerCupAgorot;
                const waterAmt = computeWaterAmountAgorot(cups, cupRate);
                const elecBd = residentElecMap.get(rid);
                const elecKwh = elecBd?.kwhTenths ?? 0;
                const elecAmt = elecBd?.netAmountAgorot ?? 0;
                const combined = waterAmt + elecAmt;
                const disc = residentDiscountsAgorot[rid] ?? 0;
                const finalRounded = liveRoundedMap.get(rid)?.finalAgorot ?? 0;

                return (
                  <div
                    key={rid}
                    className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-bold text-slate-900">{res.name}</span>
                        {res.exempt_from_building_discount && (
                          <span className="rounded-md bg-accent-100 px-1.5 py-0.5 text-[10px] font-bold text-accent-900">
                            سعر كامل (مستثنى)
                          </span>
                        )}
                      </div>
                      <span className="rounded-full bg-brand-secondary-100 px-2.5 py-0.5 font-bold tabular-nums text-brand-secondary-900">
                        الصافي: {formatCurrency(finalRounded)} {settings.currency_symbol}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 rounded-xl bg-white p-2.5 tabular-nums">
                      <div>
                        <p className="text-[11px] text-slate-500">سحب المياه</p>
                        <p className="font-bold text-brand-secondary-800">
                          {formatWaterCups(cups)} كوب = {formatCurrency(waterAmt)}{' '}
                          {settings.currency_symbol}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-slate-500">سحب الكهرباء</p>
                        <p className="font-bold text-brand-800">
                          {elecAmt > 0
                            ? `${formatKwh(elecKwh)} ك.و = ${formatCurrency(elecAmt)} ${
                                settings.currency_symbol
                              }`
                            : 'لا يوجد'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-700 tabular-nums">
                        مجموع الفاتورتين: {formatCurrency(combined)}{' '}
                        {settings.currency_symbol}
                      </span>
                      <div className="w-32">
                        <NumericInput
                          maxDecimals={2}
                          placeholder="خصم (0.00)"
                          value={
                            residentDiscountStrs[rid] ??
                            (disc ? formatCurrency(disc) : '')
                          }
                          onChange={(str) => {
                            setResidentDiscountStrs((p) => ({ ...p, [rid]: str }));
                            const ag = parseCurrencyToAgorot(str) ?? 0;
                            setResidentDiscountsAgorot((p) => ({ ...p, [rid]: ag }));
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

        {/* STEP 4: BUILDING FUND FEES & EMPTY APARTMENT ALERT */}
        {step === 4 && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  4. صندوق العمارة (اشتراك شهري / صيانة)
                </h4>
                <p className="text-[11px] text-slate-500">
                  أضف مبلغ الصندوق (مثل 100 شيكل) أو صيانة طارئة عند الحاجة.
                </p>
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const next: Record<number, number> = {};
                    const nextStrs: Record<number, string> = {};
                    for (const res of residents) {
                      if (!res.id) continue;
                      const cups = readingByResident.get(res.id)?.consumption_thousandths ?? 0;
                      const elec = residentElecMap.get(res.id)?.netAmountAgorot ?? 0;
                      if (cups > 0 || elec > 0) {
                        next[res.id] = 10000; // 100.00 ILS
                        nextStrs[res.id] = '100.00';
                      } else {
                        next[res.id] = 0;
                        nextStrs[res.id] = '';
                      }
                    }
                    setResidentFundFeesAgorot(next);
                    setResidentFundFeeStrs(nextStrs);
                  }}
                  className="min-h-[38px] rounded-xl bg-brand-700 px-3 text-xs font-bold text-white"
                >
                  تطبيق 100 للنشطين
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setResidentFundFeesAgorot({});
                    setResidentFundFeeStrs({});
                  }}
                  className="min-h-[38px] rounded-xl border border-slate-300 px-3 text-xs font-bold text-slate-700"
                >
                  تصفير الكل
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-brand-secondary-200 bg-brand-secondary-50 px-3 py-2 text-xs font-bold text-brand-secondary-900 tabular-nums">
              إجمالي صندوق العمارة المضاف في هذه الدورة: {formatCurrency(totalFundFeesAgorot)}{' '}
              {settings.currency_symbol}
            </div>

            <div className="space-y-2">
              {orderedResidents.map((res) => {
                if (!res.id) return null;
                const rid = res.id;
                const cups = readingByResident.get(rid)?.consumption_thousandths ?? 0;
                const elecAmt = residentElecMap.get(rid)?.netAmountAgorot ?? 0;
                const isInactive = cups === 0 && elecAmt === 0;
                const feeVal = residentFundFeesAgorot[rid] ?? 0;
                const finalRounded = liveRoundedMap.get(rid)?.finalAgorot ?? 0;

                return (
                  <div
                    key={rid}
                    className={`flex items-center justify-between gap-2 rounded-2xl border p-3 text-xs ${
                      isInactive
                        ? 'border-accent-300 bg-accent-50/70'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-slate-900">{res.name}</p>
                      {isInactive ? (
                        <p className="mt-0.5 text-[11px] font-bold text-accent-900">
                          ⚠️ لم يسجل استهلاك ماء أو كهرباء — شقة فارغة؟
                        </p>
                      ) : (
                        <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                          {cups > 0 ? `${formatWaterCups(cups)} كوب` : 'بدون عداد مياه'}
                          {elecAmt > 0 ? ` • كهرباء ${formatCurrency(elecAmt)} ${settings.currency_symbol}` : ''}
                          {finalRounded > 0 ? ` • الإجمالي: ${formatCurrency(finalRounded)} ${settings.currency_symbol}` : ''}
                        </p>
                      )}
                    </div>
                    <div className="w-32 shrink-0">
                      <NumericInput
                        maxDecimals={2}
                        placeholder="0.00"
                        value={
                          residentFundFeeStrs[rid] ??
                          (feeVal ? formatCurrency(feeVal) : '')
                        }
                        onChange={(str) => {
                          setResidentFundFeeStrs((p) => ({ ...p, [rid]: str }));
                          const ag = parseCurrencyToAgorot(str) ?? 0;
                          setResidentFundFeesAgorot((p) => ({ ...p, [rid]: ag }));
                        }}
                      />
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

        <div className="sticky bottom-0 z-20 -mx-4 flex items-center justify-between gap-2 border-t border-slate-200 bg-white/95 px-4 pt-3 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:-mx-6 sm:px-6">
          {step > 1 ? (
            <button
              type="button"
              onClick={() => setStep((s) => (s - 1) as 1 | 2 | 3 | 4)}
              className="flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-700"
            >
              <ArrowRight className="h-4 w-4" />
              <span>السابق</span>
            </button>
          ) : (
            <div />
          )}

          {step < 4 ? (
            <button
              type="button"
              disabled={closedElectricityCycles.length === 0 || totalCupsThousandths <= 0}
              onClick={() => setStep((s) => (s + 1) as 1 | 2 | 3 | 4)}
              className="flex min-h-[46px] items-center gap-1 rounded-xl bg-brand-700 px-5 text-sm font-bold text-white hover:bg-brand-800 disabled:opacity-40"
            >
              <span>التالي</span>
              <ArrowLeft className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={handleConfirm}
              className="flex min-h-[48px] items-center gap-2 rounded-xl bg-accent-400 px-5 text-sm font-extrabold text-brand-900 shadow-sm hover:bg-accent-300 disabled:opacity-50"
            >
              <Lock className="h-4 w-4" />
              <span>{submitting ? 'جارٍ الإقفال...' : 'تأكيد وإقفال دورة المياه'}</span>
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
};
