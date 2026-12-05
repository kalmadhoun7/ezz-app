import { db } from './database';
import { getSettings } from './settingsService';
import { removePaymentFromFund, syncPaymentToFund } from './fundService';
import {
  computeAmountAgorot,
  computePricePerCupAgorot,
  computeWaterAmountAgorot,
  roundShekelByThreshold,
  roundWithNoDeficit,
} from '../utils/math';
import {
  formatCurrencyCompact,
  formatDateSlash,
  formatDayMonthSlash,
  formatKwh,
  formatWaterCups,
} from '../utils/format';
import type {
  Settings,
  WaterCycle,
  WaterCycleResidentAdjustment,
  WaterDiscountMode,
  WaterPayment,
  WaterReading,
  WaterResident,
} from '../types/models';

// ==========================================
// 1. Water Residents CRUD
// ==========================================

export const WATER_RESIDENT_CUSTOM_ORDER = [
  'الجبالي',
  'فريج',
  'عودة',
  'حسونة',
  'فزع',
  'مراد',
  'الجلد',
  'ابو شرار',
  'شهاب',
];

function normalizeArabicForOrder(s: string): string {
  return s.trim().replace(/[أإآ]/g, 'ا').replace(/\s+/g, ' ');
}

export async function saveWaterCycleTempReadings(
  waterCycleId: number,
  tempReadings: Record<number, string> | undefined
): Promise<void> {
  await db.water_cycles.update(waterCycleId, { temp_readings: tempReadings });
}

export function sortWaterResidentsByCustomOrder(residents: WaterResident[]): WaterResident[] {
  const getOrderIndex = (name: string): number => {
    const norm = normalizeArabicForOrder(name);
    const exactIdx = WATER_RESIDENT_CUSTOM_ORDER.findIndex((k) => norm === k);
    if (exactIdx !== -1) return exactIdx;
    const partialIdx = WATER_RESIDENT_CUSTOM_ORDER.findIndex((k) => norm.includes(k));
    return partialIdx !== -1 ? partialIdx : Number.MAX_SAFE_INTEGER;
  };

  return [...residents].sort((a, b) => {
    const ia = getOrderIndex(a.name);
    const ib = getOrderIndex(b.name);
    if (ia !== ib) return ia - ib;
    return a.name.localeCompare(b.name, 'ar');
  });
}

export async function getAllWaterResidents(includeArchived = false): Promise<WaterResident[]> {
  const all = await db.water_residents.toArray();
  const filtered = includeArchived ? all : all.filter((r) => r.is_active);
  return filtered.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}

export async function addWaterResident(input: {
  name: string;
  meter_name?: string;
  whatsapp_phone?: string | null;
  linked_electricity_user_id?: number | null;
  exempt_from_building_discount?: boolean;
  notes?: string;
}): Promise<number> {
  const name = input.name.trim();
  if (!name) throw new Error('اسم الساكن مطلوب');
  const existing = await db.water_residents.where('name').equals(name).first();
  if (existing) throw new Error('يوجد ساكن آخر بنفس الاسم');

  const id = await db.water_residents.add({
    name,
    meter_name: input.meter_name?.trim() || `عداد ${name}`,
    whatsapp_phone: input.whatsapp_phone?.trim() || null,
    linked_electricity_user_id: input.linked_electricity_user_id ?? null,
    exempt_from_building_discount: input.exempt_from_building_discount ?? false,
    notes: input.notes?.trim() || '',
    is_active: true,
    created_at: new Date().toISOString(),
  });
  return id as number;
}

export async function importWaterResidentsFromElectricityUsers(
  userIds: number[]
): Promise<number> {
  if (userIds.length === 0) return 0;
  return db.transaction('rw', [db.users, db.water_residents], async () => {
    const allResidents = await db.water_residents.toArray();
    const linkedElecIds = new Set(
      allResidents
        .map((r) => r.linked_electricity_user_id)
        .filter((id): id is number => id !== null)
    );
    const byName = new Map(allResidents.map((r) => [r.name, r]));

    let importedCount = 0;
    for (const userId of userIds) {
      if (linkedElecIds.has(userId)) continue;
      const elecUser = await db.users.get(userId);
      if (!elecUser || !elecUser.id) continue;

      const existingSameName = byName.get(elecUser.name);
      if (existingSameName?.id) {
        if (existingSameName.linked_electricity_user_id === null) {
          await db.water_residents.update(existingSameName.id, {
            linked_electricity_user_id: elecUser.id,
            is_active: true,
          });
          linkedElecIds.add(elecUser.id);
          importedCount++;
        }
        continue;
      }

      await db.water_residents.add({
        name: elecUser.name,
        meter_name: `عداد ${elecUser.name}`,
        whatsapp_phone: elecUser.whatsapp_phone ?? null,
        linked_electricity_user_id: elecUser.id,
        exempt_from_building_discount: false,
        notes: '',
        is_active: true,
        created_at: new Date().toISOString(),
      });
      linkedElecIds.add(elecUser.id);
      importedCount++;
    }
    return importedCount;
  });
}

export async function updateWaterResident(
  id: number,
  updates: Partial<
    Pick<
      WaterResident,
      | 'name'
      | 'meter_name'
      | 'whatsapp_phone'
      | 'linked_electricity_user_id'
      | 'exempt_from_building_discount'
      | 'notes'
      | 'is_active'
    >
  >
): Promise<void> {
  if (updates.name !== undefined) {
    const trimmed = updates.name.trim();
    if (!trimmed) throw new Error('اسم الساكن مطلوب');
    const existing = await db.water_residents.where('name').equals(trimmed).first();
    if (existing && existing.id !== id) throw new Error('يوجد ساكن آخر بنفس الاسم');
    updates.name = trimmed;
  }
  await db.water_residents.update(id, {
    ...updates,
    whatsapp_phone:
      updates.whatsapp_phone !== undefined
        ? updates.whatsapp_phone?.trim() || null
        : undefined,
    notes: updates.notes !== undefined ? updates.notes.trim() : undefined,
  });
}

export async function archiveOrDeleteWaterResident(id: number): Promise<'archived' | 'deleted'> {
  const rCount = await db.water_readings.where('resident_id').equals(id).count();
  const pCount = await db.water_payments.where('resident_id').equals(id).count();
  if (rCount > 0 || pCount > 0) {
    await db.water_residents.update(id, { is_active: false });
    return 'archived';
  }
  await db.water_residents.delete(id);
  return 'deleted';
}

// ==========================================
// 2. Water Cycles & Readings
// ==========================================

export function deriveWaterCycleTitle(electricityCycleTitle: string): string {
  return electricityCycleTitle.startsWith('دورة')
    ? electricityCycleTitle.replace(/^دورة/, 'دورة مياه')
    : `دورة مياه — ${electricityCycleTitle}`;
}

export async function openNewWaterCycle(input?: {
  title?: string;
  start_date?: string;
  linked_electricity_cycle_id?: number | null;
}): Promise<number> {
  return db.transaction('rw', [db.water_cycles, db.cycles], async () => {
    const existingOpen = await db.water_cycles.where('status').equals('OPEN').first();
    if (existingOpen) {
      throw new Error('توجد دورة مياه مفتوحة بالفعل. يجب إقفالها أولاً.');
    }

    let startDate = input?.start_date || new Date().toISOString();
    let title = input?.title?.trim() || '';
    const linkedId = input?.linked_electricity_cycle_id ?? null;

    if (linkedId) {
      const eCycle = await db.cycles.get(linkedId);
      if (eCycle) {
        startDate = eCycle.start_date;
        if (!title) {
          title = deriveWaterCycleTitle(eCycle.title);
        }
      }
    }

    if (!title) {
      title = `دورة مياه "${formatDateSlash(startDate)}"`;
    }

    const id = await db.water_cycles.add({
      title,
      start_date: startDate,
      end_date: null,
      status: 'OPEN',
      linked_electricity_cycle_id: linkedId,
      source_electricity_user_id: null,
      discount_mode: null,
      total_cups_thousandths: 0,
      building_kwh_tenths: 0,
      building_electricity_amount_agorot: 0,
      price_per_cup_agorot: 0,
      closed_at: null,
    });
    return id as number;
  });
}

export async function updateWaterCycleTitle(id: number, title: string): Promise<void> {
  const trimmed = title.trim();
  if (!trimmed) throw new Error('اسم دورة المياه مطلوب');
  await db.water_cycles.update(id, { title: trimmed });
}

export async function updateOpenWaterCycle(
  id: number,
  input: {
    title?: string;
    linked_electricity_cycle_id?: number | null;
  }
): Promise<void> {
  return db.transaction('rw', [db.water_cycles, db.cycles], async () => {
    const cycle = await db.water_cycles.get(id);
    if (!cycle) throw new Error('دورة المياه غير موجودة');
    if (cycle.status !== 'OPEN') {
      throw new Error('لا يمكن تعديل ربط دورة مغلقة إلا بعد إعادة فتحها');
    }

    const updates: Partial<WaterCycle> = {};

    if (input.linked_electricity_cycle_id !== undefined) {
      const linkedId = input.linked_electricity_cycle_id;
      if (linkedId !== null) {
        const conflict = await db.water_cycles
          .filter((wc) => wc.id !== id && wc.linked_electricity_cycle_id === linkedId)
          .first();
        if (conflict) {
          throw new Error('دورة الكهرباء المختارة مرتبطة بالفعل بدورة مياه أخرى');
        }
        const eCycle = await db.cycles.get(linkedId);
        if (!eCycle) throw new Error('دورة الكهرباء غير موجودة');
        updates.linked_electricity_cycle_id = linkedId;
        updates.start_date = eCycle.start_date;
      } else {
        updates.linked_electricity_cycle_id = null;
      }
    }

    if (input.title !== undefined) {
      const trimmed = input.title.trim();
      if (!trimmed) throw new Error('اسم دورة المياه مطلوب');
      updates.title = trimmed;
    }

    await db.water_cycles.update(id, updates);
  });
}

export async function deleteOpenWaterCycle(id: number): Promise<void> {
  return db.transaction('rw', [db.water_cycles, db.water_readings], async () => {
    const cycle = await db.water_cycles.get(id);
    if (!cycle) throw new Error('دورة المياه غير موجودة');
    if (cycle.status !== 'OPEN') {
      throw new Error('لا يمكن حذف دورة مياه مغلقة');
    }
    await db.water_readings.where('water_cycle_id').equals(id).delete();
    await db.water_cycles.delete(id);
  });
}

/**
 * Returns the last recorded water meter reading (thousandths) for a resident across previous cycles.
 */
export async function getLastWaterReadingForResident(
  residentId: number,
  excludeCycleId?: number
): Promise<number> {
  const all = await db.water_readings.where('resident_id').equals(residentId).toArray();
  const filtered = excludeCycleId
    ? all.filter((r) => r.water_cycle_id !== excludeCycleId)
    : all;
  if (filtered.length === 0) return 0;
  filtered.sort((a, b) => {
    const t = a.recorded_at.localeCompare(b.recorded_at);
    return t !== 0 ? t : (a.id ?? 0) - (b.id ?? 0);
  });
  return filtered[filtered.length - 1].curr_reading_thousandths;
}

export async function saveWaterReading(input: {
  water_cycle_id: number;
  resident_id: number;
  prev_reading_thousandths: number;
  curr_reading_thousandths: number;
  recorded_at: string;
  notes?: string;
}): Promise<number> {
  if (input.curr_reading_thousandths < input.prev_reading_thousandths) {
    throw new Error('القراءة الحالية لا يمكن أن تكون أقل من القراءة السابقة');
  }
  const delta = input.curr_reading_thousandths - input.prev_reading_thousandths;
  return db.transaction('rw', [db.water_readings], async () => {
    const existing = await db.water_readings
      .where('[water_cycle_id+resident_id]')
      .equals([input.water_cycle_id, input.resident_id])
      .first();

    if (existing?.id !== undefined) {
      await db.water_readings.update(existing.id, {
        prev_reading_thousandths: input.prev_reading_thousandths,
        curr_reading_thousandths: input.curr_reading_thousandths,
        consumption_thousandths: delta,
        recorded_at: input.recorded_at,
        notes: input.notes?.trim() || '',
      });
      return existing.id;
    }

    const id = await db.water_readings.add({
      water_cycle_id: input.water_cycle_id,
      resident_id: input.resident_id,
      prev_reading_thousandths: input.prev_reading_thousandths,
      curr_reading_thousandths: input.curr_reading_thousandths,
      consumption_thousandths: delta,
      recorded_at: input.recorded_at,
      notes: input.notes?.trim() || '',
    });
    return id as number;
  });
}

export async function deleteWaterReading(id: number): Promise<void> {
  await db.water_readings.delete(id);
}

// ==========================================
// 3. Water Closing Engine (Linked to Closed Electricity Cycle)
// ==========================================

export interface ElectricityUserCycleBreakdown {
  userId: number;
  kwhTenths: number;
  discountKwhTenths: number;
  grossAmountAgorot: number;
  discountAgorot: number;
  netAmountAgorot: number;
}

/**
 * Extracts a specific electricity user's consumption, discount, gross and net amounts
 * for a given closed electricity cycle.
 */
export async function getElectricityUserCycleBreakdown(
  electricityCycleId: number,
  electricityUserId: number
): Promise<ElectricityUserCycleBreakdown> {
  const cycle = await db.cycles.get(electricityCycleId);
  if (!cycle) {
    return {
      userId: electricityUserId,
      kwhTenths: 0,
      discountKwhTenths: 0,
      grossAmountAgorot: 0,
      discountAgorot: 0,
      netAmountAgorot: 0,
    };
  }

  const [readings, adj] = await Promise.all([
    db.readings
      .where('cycle_id')
      .equals(electricityCycleId)
      .filter((r) => r.meter_id === cycle.meter_id && r.user_id === electricityUserId)
      .toArray(),
    db.cycle_user_adjustments
      .where('[cycle_id+user_id]')
      .equals([electricityCycleId, electricityUserId])
      .first(),
  ]);

  const rawKwh = readings.reduce((s, r) => s + r.consumption_tenths, 0);
  const kwhTenths = Math.max(0, rawKwh + (adj?.reallocation_kwh_tenths ?? 0));
  const discountKwhTenths = adj?.discount_kwh_tenths ?? 0;
  const surchargeAgorot = adj?.surcharge_agorot ?? 0;

  const grossAmountAgorot =
    computeAmountAgorot(kwhTenths, cycle.kwh_price_agorot) + surchargeAgorot;
  const discountAgorot = computeAmountAgorot(discountKwhTenths, cycle.kwh_price_agorot);
  const netAmountAgorot = Math.max(0, grossAmountAgorot - discountAgorot);

  return {
    userId: electricityUserId,
    kwhTenths,
    discountKwhTenths,
    grossAmountAgorot,
    discountAgorot,
    netAmountAgorot,
  };
}

/**
 * Computes water cup pricing under Option B:
 * - Exempt residents pay full gross price per cup (building gross / total cups).
 * - In NET_BUILDING_BILL mode, exempt residents' water total is subtracted from
 *   the building's net bill, and the remainder is divided across non-exempt cups.
 */
export function computeWaterCyclePricing(params: {
  residents: WaterResident[];
  readingByResident: Map<number, WaterReading>;
  buildingGrossAgorot: number;
  buildingNetAgorot: number;
  discountMode: WaterDiscountMode;
}): {
  totalCupsThousandths: number;
  grossPricePerCupAgorot: number;
  standardPricePerCupAgorot: number;
  hasExemptResidents: boolean;
} {
  const { residents, readingByResident, buildingGrossAgorot, buildingNetAgorot, discountMode } =
    params;

  let totalCupsThousandths = 0;
  let exemptCups = 0;
  let nonExemptCups = 0;
  let hasExemptResidents = false;

  for (const res of residents) {
    if (!res.id) continue;
    const cups = readingByResident.get(res.id)?.consumption_thousandths ?? 0;
    totalCupsThousandths += cups;
    if (res.exempt_from_building_discount) {
      hasExemptResidents = true;
      exemptCups += cups;
    } else {
      nonExemptCups += cups;
    }
  }

  const grossPricePerCupAgorot = computePricePerCupAgorot(
    buildingGrossAgorot,
    totalCupsThousandths
  );

  if (discountMode === 'GROSS_WITH_MANUAL_DISCOUNT') {
    return {
      totalCupsThousandths,
      grossPricePerCupAgorot,
      standardPricePerCupAgorot: grossPricePerCupAgorot,
      hasExemptResidents,
    };
  }

  // NET_BUILDING_BILL mode
  if (!hasExemptResidents || exemptCups === 0) {
    return {
      totalCupsThousandths,
      grossPricePerCupAgorot,
      standardPricePerCupAgorot: computePricePerCupAgorot(
        buildingNetAgorot,
        totalCupsThousandths
      ),
      hasExemptResidents,
    };
  }

  const exemptTotalWater = computeWaterAmountAgorot(exemptCups, grossPricePerCupAgorot);
  const remainingNetForNonExempt = Math.max(0, buildingNetAgorot - exemptTotalWater);
  const standardPricePerCupAgorot =
    nonExemptCups > 0
      ? computePricePerCupAgorot(remainingNetForNonExempt, nonExemptCups)
      : grossPricePerCupAgorot;

  return {
    totalCupsThousandths,
    grossPricePerCupAgorot,
    standardPricePerCupAgorot,
    hasExemptResidents,
  };
}

export async function removeBuildingElectricityAutoSettlement(
  waterCycleId: number
): Promise<void> {
  const tag = `[WATER_AUTO_SETTLE:${waterCycleId}]`;
  const existing = await db.payments
    .filter((p) => p.notes.includes(tag))
    .toArray();
  for (const p of existing) {
    if (p.id !== undefined) await db.payments.delete(p.id);
  }
}

export async function syncBuildingElectricityAutoSettlement(params: {
  waterCycleId: number;
  linkedElectricityCycleId: number;
  sourceElectricityUserId: number;
  amountAgorot: number;
  settlementDate: string;
  waterCycleTitle: string;
}): Promise<void> {
  await removeBuildingElectricityAutoSettlement(params.waterCycleId);
  if (params.amountAgorot <= 0) return;
  await db.payments.add({
    user_id: params.sourceElectricityUserId,
    cycle_id: params.linkedElectricityCycleId,
    amount_agorot: params.amountAgorot,
    payment_date: params.settlementDate,
    notes: `تسوية تلقائية — إقفال ${params.waterCycleTitle} [WATER_AUTO_SETTLE:${params.waterCycleId}]`,
  });
}

export async function executeCloseWaterCycle(input: {
  waterCycleId: number;
  linkedElectricityCycleId: number;
  sourceElectricityUserId: number;
  discountMode: WaterDiscountMode;
  endDate: string;
  /** Manual discount in agorot per water resident */
  residentDiscountsAgorot: Record<number, number>;
  /** Building fund fee (monthly 100 ILS / maintenance) in agorot per resident */
  residentFundFeesAgorot?: Record<number, number>;
}): Promise<{ nextWaterCycleId: number }> {
  return db.transaction(
    'rw',
    [
      db.water_cycles,
      db.water_readings,
      db.water_residents,
      db.water_cycle_adjustments,
      db.cycles,
      db.readings,
      db.cycle_user_adjustments,
      db.payments,
    ],
    async () => {
      const wCycle = await db.water_cycles.get(input.waterCycleId);
      if (!wCycle || wCycle.status !== 'OPEN') {
        throw new Error('دورة المياه غير موجودة أو مغلقة بالفعل');
      }

      const eCycle = await db.cycles.get(input.linkedElectricityCycleId);
      if (!eCycle || eCycle.status !== 'CLOSED') {
        throw new Error('يجب ربط دورة المياه بدورة كهرباء مغلقة');
      }

      const wReadings = await db.water_readings
        .where('water_cycle_id')
        .equals(input.waterCycleId)
        .toArray();
      const totalCupsThousandths = wReadings.reduce(
        (s, r) => s + r.consumption_thousandths,
        0
      );
      if (totalCupsThousandths <= 0) {
        throw new Error('لا توجد قراءات مياه مسجلة في هذه الدورة');
      }

      const buildingBreakdown = await getElectricityUserCycleBreakdown(
        input.linkedElectricityCycleId,
        input.sourceElectricityUserId
      );

      const residents = await db.water_residents.toArray();
      const readingByResident = new Map(wReadings.map((r) => [r.resident_id, r]));

      const pricing = computeWaterCyclePricing({
        residents,
        readingByResident,
        buildingGrossAgorot: buildingBreakdown.grossAmountAgorot,
        buildingNetAgorot: buildingBreakdown.netAmountAgorot,
        discountMode: input.discountMode,
      });

      const buildingAmountUsed =
        input.discountMode === 'NET_BUILDING_BILL'
          ? buildingBreakdown.netAmountAgorot
          : buildingBreakdown.grossAmountAgorot;

      await db.water_cycle_adjustments
        .where('water_cycle_id')
        .equals(input.waterCycleId)
        .delete();

      let totalWaterBeforeDiscount = 0;
      let totalManualDiscount = 0;
      let totalResidentsElecAgorot = 0;
      let totalFundFeesAgorot = 0;

      const pendingItems: Array<{
        residentId: number;
        waterAmount: number;
        elecKwh: number;
        elecAmount: number;
        fundFee: number;
        manualDiscount: number;
        combinedBeforeRound: number;
      }> = [];

      for (const res of residents) {
        if (!res.id) continue;
        const wRead = readingByResident.get(res.id);
        const cups = wRead?.consumption_thousandths ?? 0;

        let elecKwh = 0;
        let elecAmount = 0;
        if (res.linked_electricity_user_id) {
          const eb = await getElectricityUserCycleBreakdown(
            input.linkedElectricityCycleId,
            res.linked_electricity_user_id
          );
          elecKwh = eb.kwhTenths;
          elecAmount = eb.netAmountAgorot;
        }

        const cupPriceForRes = res.exempt_from_building_discount
          ? pricing.grossPricePerCupAgorot
          : pricing.standardPricePerCupAgorot;
        const waterAmount = computeWaterAmountAgorot(cups, cupPriceForRes);
        const manualDiscount = input.residentDiscountsAgorot[res.id] ?? 0;
        const fundFee = input.residentFundFeesAgorot?.[res.id] ?? 0;

        if (cups === 0 && elecAmount === 0 && manualDiscount === 0 && fundFee === 0) continue;

        totalWaterBeforeDiscount += waterAmount;
        totalManualDiscount += manualDiscount;
        totalResidentsElecAgorot += elecAmount;
        totalFundFeesAgorot += fundFee;

        const combinedBeforeRound = Math.max(
          0,
          waterAmount + elecAmount + fundFee - manualDiscount
        );
        pendingItems.push({
          residentId: res.id,
          waterAmount,
          elecKwh,
          elecAmount,
          fundFee,
          manualDiscount,
          combinedBeforeRound,
        });
      }

      const buildingNetBill = buildingBreakdown.netAmountAgorot;
      const totalRequiredBill = buildingNetBill + totalResidentsElecAgorot;
      const roundedMap = roundWithNoDeficit(
        pendingItems.map((i) => ({ id: i.residentId, rawAgorot: i.combinedBeforeRound })),
        totalRequiredBill + totalFundFeesAgorot
      );

      let totalCollectedFinalAgorot = 0;
      for (const item of pendingItems) {
        const rounded = roundedMap.get(item.residentId);
        const finalNet = rounded?.finalAgorot ?? 0;
        const roundingAdj = rounded?.extraAdjustmentAgorot ?? 0;
        totalCollectedFinalAgorot += finalNet;

        await db.water_cycle_adjustments.add({
          water_cycle_id: input.waterCycleId,
          resident_id: item.residentId,
          water_amount_agorot: item.waterAmount,
          electricity_kwh_tenths: item.elecKwh,
          electricity_amount_agorot: item.elecAmount,
          fund_fee_agorot: item.fundFee,
          discount_agorot: item.manualDiscount,
          rounding_adjustment_agorot: roundingAdj,
          final_net_amount_agorot: finalNet,
        });
      }

      const waterCupsNetTotal = Math.max(0, totalWaterBeforeDiscount - totalManualDiscount);
      const waterDeficit = Math.max(
        0,
        totalRequiredBill + totalFundFeesAgorot - totalCollectedFinalAgorot
      );

      const closedTitle = `دورة مياه "${formatDateSlash(wCycle.start_date)} - ${formatDateSlash(input.endDate)}"`;
      await db.water_cycles.update(input.waterCycleId, {
        status: 'CLOSED',
        title: closedTitle,
        end_date: input.endDate,
        linked_electricity_cycle_id: input.linkedElectricityCycleId,
        source_electricity_user_id: input.sourceElectricityUserId,
        discount_mode: input.discountMode,
        total_cups_thousandths: totalCupsThousandths,
        building_kwh_tenths: buildingBreakdown.kwhTenths,
        building_electricity_amount_agorot: buildingAmountUsed,
        price_per_cup_agorot: pricing.standardPricePerCupAgorot,
        exempt_price_per_cup_agorot: pricing.grossPricePerCupAgorot,
        building_net_bill_agorot: buildingNetBill,
        water_cups_net_total_agorot: waterCupsNetTotal,
        total_required_bill_agorot: totalRequiredBill,
        total_collected_final_agorot: totalCollectedFinalAgorot,
        total_fund_fees_agorot: totalFundFeesAgorot,
        water_deficit_agorot: waterDeficit,
        closing_draft: {
          linkedElectricityCycleId: input.linkedElectricityCycleId,
          sourceElectricityUserId: input.sourceElectricityUserId,
          discountMode: input.discountMode,
          endDate: input.endDate,
          residentDiscountsAgorot: { ...input.residentDiscountsAgorot },
          residentFundFeesAgorot: { ...(input.residentFundFeesAgorot ?? {}) },
        },
        closed_at: new Date().toISOString(),
      });

      await syncBuildingElectricityAutoSettlement({
        waterCycleId: input.waterCycleId,
        linkedElectricityCycleId: input.linkedElectricityCycleId,
        sourceElectricityUserId: input.sourceElectricityUserId,
        amountAgorot: buildingNetBill,
        settlementDate: input.endDate,
        waterCycleTitle: closedTitle,
      });

      const openElecCycle = await db.cycles.where('status').equals('OPEN').first();
      const openElecAlreadyLinked = openElecCycle?.id
        ? await db.water_cycles
            .filter((wc) => wc.linked_electricity_cycle_id === openElecCycle.id)
            .first()
        : undefined;
      const autoLinkElec =
        openElecCycle?.id && !openElecAlreadyLinked ? openElecCycle : undefined;

      const nextWaterCycleId = (await db.water_cycles.add({
        title: autoLinkElec
          ? deriveWaterCycleTitle(autoLinkElec.title)
          : `دورة مياه "${formatDateSlash(input.endDate)}"`,
        start_date: autoLinkElec ? autoLinkElec.start_date : input.endDate,
        end_date: null,
        status: 'OPEN',
        linked_electricity_cycle_id: autoLinkElec?.id ?? null,
        source_electricity_user_id: null,
        discount_mode: null,
        total_cups_thousandths: 0,
        building_kwh_tenths: 0,
        building_electricity_amount_agorot: 0,
        price_per_cup_agorot: 0,
        closed_at: null,
      })) as number;

      return { nextWaterCycleId };
    }
  );
}

export async function createClosedPastWaterCycle(input: {
  linkedElectricityCycleId: number;
  sourceElectricityUserId: number;
  discountMode: WaterDiscountMode;
  title?: string;
  startDate?: string;
  endDate?: string;
  readings: Array<{
    residentId: number;
    previousReadingThousandths: number;
    currentReadingThousandths: number;
  }>;
  residentDiscountsAgorot: Record<number, number>;
}): Promise<number> {
  return db.transaction(
    'rw',
    [
      db.water_cycles,
      db.water_readings,
      db.water_residents,
      db.water_cycle_adjustments,
      db.cycles,
      db.readings,
      db.cycle_user_adjustments,
      db.payments,
    ],
    async () => {
      const eCycle = await db.cycles.get(input.linkedElectricityCycleId);
      if (!eCycle || eCycle.status !== 'CLOSED') {
        throw new Error('يجب اختيار دورة كهرباء مغلقة');
      }

      const alreadyLinked = await db.water_cycles
        .filter((wc) => wc.linked_electricity_cycle_id === input.linkedElectricityCycleId)
        .first();
      if (alreadyLinked) {
        throw new Error('دورة الكهرباء المختارة مرتبطة بالفعل بدورة مياه أخرى');
      }

      const startDate = input.startDate || eCycle.start_date;
      const endDate =
        input.endDate || eCycle.end_date || eCycle.closed_at || new Date().toISOString();
      const title = input.title?.trim() || deriveWaterCycleTitle(eCycle.title);

      const buildingBreakdown = await getElectricityUserCycleBreakdown(
        input.linkedElectricityCycleId,
        input.sourceElectricityUserId
      );

      const residents = await db.water_residents.toArray();
      const syntheticReadings = new Map<number, WaterReading>();
      let totalCupsThousandths = 0;

      for (const item of input.readings) {
        if (item.currentReadingThousandths < item.previousReadingThousandths) {
          throw new Error('القراءة الحالية لا يمكن أن تكون أقل من القراءة السابقة');
        }
        const consumption =
          item.currentReadingThousandths - item.previousReadingThousandths;
        totalCupsThousandths += consumption;
        if (consumption > 0 || item.currentReadingThousandths > 0) {
          syntheticReadings.set(item.residentId, {
            water_cycle_id: 0,
            resident_id: item.residentId,
            prev_reading_thousandths: item.previousReadingThousandths,
            curr_reading_thousandths: item.currentReadingThousandths,
            consumption_thousandths: consumption,
            recorded_at: endDate,
            notes: '',
          });
        }
      }

      if (totalCupsThousandths <= 0) {
        throw new Error('يجب إدخال استهلاك أكبر من صفر لساكن واحد على الأقل');
      }

      const pricing = computeWaterCyclePricing({
        residents,
        readingByResident: syntheticReadings,
        buildingGrossAgorot: buildingBreakdown.grossAmountAgorot,
        buildingNetAgorot: buildingBreakdown.netAmountAgorot,
        discountMode: input.discountMode,
      });

      const buildingAmountUsed =
        input.discountMode === 'NET_BUILDING_BILL'
          ? buildingBreakdown.netAmountAgorot
          : buildingBreakdown.grossAmountAgorot;

      const waterCycleId = (await db.water_cycles.add({
        title,
        start_date: startDate,
        end_date: endDate,
        status: 'CLOSED',
        linked_electricity_cycle_id: input.linkedElectricityCycleId,
        source_electricity_user_id: input.sourceElectricityUserId,
        discount_mode: input.discountMode,
        total_cups_thousandths: totalCupsThousandths,
        building_kwh_tenths: buildingBreakdown.kwhTenths,
        building_electricity_amount_agorot: buildingAmountUsed,
        price_per_cup_agorot: pricing.standardPricePerCupAgorot,
        exempt_price_per_cup_agorot: pricing.grossPricePerCupAgorot,
        building_net_bill_agorot: buildingBreakdown.netAmountAgorot,
        water_cups_net_total_agorot: 0,
        water_deficit_agorot: 0,
        closed_at: new Date().toISOString(),
      })) as number;

      for (const r of syntheticReadings.values()) {
        await db.water_readings.add({
          ...r,
          water_cycle_id: waterCycleId,
        });
      }

      let totalWaterBeforeDiscount = 0;
      let totalManualDiscount = 0;
      let totalResidentsElecAgorot = 0;
      let totalCollectedFinalAgorot = 0;

      for (const res of residents) {
        if (!res.id) continue;
        const cups = syntheticReadings.get(res.id)?.consumption_thousandths ?? 0;

        let elecKwh = 0;
        let elecAmount = 0;
        if (res.linked_electricity_user_id) {
          const eb = await getElectricityUserCycleBreakdown(
            input.linkedElectricityCycleId,
            res.linked_electricity_user_id
          );
          elecKwh = eb.kwhTenths;
          elecAmount = eb.netAmountAgorot;
        }

        const cupPriceForRes = res.exempt_from_building_discount
          ? pricing.grossPricePerCupAgorot
          : pricing.standardPricePerCupAgorot;
        const waterAmount = computeWaterAmountAgorot(cups, cupPriceForRes);
        const manualDiscount = input.residentDiscountsAgorot[res.id] ?? 0;

        if (cups === 0 && elecAmount === 0 && manualDiscount === 0) continue;

        totalWaterBeforeDiscount += waterAmount;
        totalManualDiscount += manualDiscount;
        totalResidentsElecAgorot += elecAmount;

        const finalNet = roundShekelByThreshold(
          Math.max(0, waterAmount + elecAmount - manualDiscount)
        );
        totalCollectedFinalAgorot += finalNet;

        await db.water_cycle_adjustments.add({
          water_cycle_id: waterCycleId,
          resident_id: res.id,
          water_amount_agorot: waterAmount,
          electricity_kwh_tenths: elecKwh,
          electricity_amount_agorot: elecAmount,
          discount_agorot: manualDiscount,
          final_net_amount_agorot: finalNet,
        });
      }

      const waterCupsNetTotal = Math.max(0, totalWaterBeforeDiscount - totalManualDiscount);
      const buildingNetBill = buildingBreakdown.netAmountAgorot;
      const totalRequiredBill = buildingNetBill + totalResidentsElecAgorot;
      const waterDeficit = Math.max(0, totalRequiredBill - totalCollectedFinalAgorot);

      await db.water_cycles.update(waterCycleId, {
        water_cups_net_total_agorot: waterCupsNetTotal,
        total_required_bill_agorot: totalRequiredBill,
        total_collected_final_agorot: totalCollectedFinalAgorot,
        water_deficit_agorot: waterDeficit,
      });

      await syncBuildingElectricityAutoSettlement({
        waterCycleId,
        linkedElectricityCycleId: input.linkedElectricityCycleId,
        sourceElectricityUserId: input.sourceElectricityUserId,
        amountAgorot: buildingNetBill,
        settlementDate: endDate,
        waterCycleTitle: title,
      });

      return waterCycleId;
    }
  );
}

export async function getWaterCycleEditData(waterCycleId: number): Promise<{
  cycle: WaterCycle | undefined;
  readings: WaterReading[];
  adjustments: WaterCycleResidentAdjustment[];
}> {
  const [cycle, readings, adjustments] = await Promise.all([
    db.water_cycles.get(waterCycleId),
    db.water_readings.where('water_cycle_id').equals(waterCycleId).toArray(),
    db.water_cycle_adjustments.where('water_cycle_id').equals(waterCycleId).toArray(),
  ]);
  return { cycle, readings, adjustments };
}

export async function updateClosedWaterCycle(input: {
  waterCycleId: number;
  linkedElectricityCycleId: number;
  sourceElectricityUserId: number;
  discountMode: WaterDiscountMode;
  title?: string;
  endDate?: string;
  readings: Array<{
    residentId: number;
    previousReadingThousandths: number;
    currentReadingThousandths: number;
  }>;
  residentDiscountsAgorot: Record<number, number>;
}): Promise<void> {
  return db.transaction(
    'rw',
    [
      db.water_cycles,
      db.water_readings,
      db.water_residents,
      db.water_cycle_adjustments,
      db.cycles,
      db.readings,
      db.cycle_user_adjustments,
      db.payments,
    ],
    async () => {
      const existingCycle = await db.water_cycles.get(input.waterCycleId);
      if (!existingCycle) {
        throw new Error('دورة المياه غير موجودة');
      }

      const eCycle = await db.cycles.get(input.linkedElectricityCycleId);
      if (!eCycle || eCycle.status !== 'CLOSED') {
        throw new Error('يجب اختيار دورة كهرباء مغلقة');
      }

      const conflict = await db.water_cycles
        .filter(
          (wc) =>
            wc.id !== input.waterCycleId &&
            wc.linked_electricity_cycle_id === input.linkedElectricityCycleId
        )
        .first();
      if (conflict) {
        throw new Error('دورة الكهرباء المختارة مرتبطة بالفعل بدورة مياه أخرى');
      }

      const endDate =
        input.endDate ||
        existingCycle.end_date ||
        eCycle.end_date ||
        eCycle.closed_at ||
        new Date().toISOString();
      const title = input.title?.trim() || deriveWaterCycleTitle(eCycle.title);

      const buildingBreakdown = await getElectricityUserCycleBreakdown(
        input.linkedElectricityCycleId,
        input.sourceElectricityUserId
      );

      const residents = await db.water_residents.toArray();
      const syntheticReadings = new Map<number, WaterReading>();
      let totalCupsThousandths = 0;

      for (const item of input.readings) {
        if (item.currentReadingThousandths < item.previousReadingThousandths) {
          throw new Error('القراءة الحالية لا يمكن أن تكون أقل من القراءة السابقة');
        }
        const consumption =
          item.currentReadingThousandths - item.previousReadingThousandths;
        totalCupsThousandths += consumption;
        if (consumption > 0 || item.currentReadingThousandths > 0) {
          syntheticReadings.set(item.residentId, {
            water_cycle_id: input.waterCycleId,
            resident_id: item.residentId,
            prev_reading_thousandths: item.previousReadingThousandths,
            curr_reading_thousandths: item.currentReadingThousandths,
            consumption_thousandths: consumption,
            recorded_at: endDate,
            notes: '',
          });
        }
      }

      if (totalCupsThousandths <= 0) {
        throw new Error('يجب إدخال استهلاك أكبر من صفر لساكن واحد على الأقل');
      }

      const pricing = computeWaterCyclePricing({
        residents,
        readingByResident: syntheticReadings,
        buildingGrossAgorot: buildingBreakdown.grossAmountAgorot,
        buildingNetAgorot: buildingBreakdown.netAmountAgorot,
        discountMode: input.discountMode,
      });

      const buildingAmountUsed =
        input.discountMode === 'NET_BUILDING_BILL'
          ? buildingBreakdown.netAmountAgorot
          : buildingBreakdown.grossAmountAgorot;

      await db.water_readings
        .where('water_cycle_id')
        .equals(input.waterCycleId)
        .delete();
      for (const r of syntheticReadings.values()) {
        await db.water_readings.add(r);
      }

      await db.water_cycle_adjustments
        .where('water_cycle_id')
        .equals(input.waterCycleId)
        .delete();

      let totalWaterBeforeDiscount = 0;
      let totalManualDiscount = 0;
      let totalResidentsElecAgorot = 0;
      let totalCollectedFinalAgorot = 0;

      for (const res of residents) {
        if (!res.id) continue;
        const cups = syntheticReadings.get(res.id)?.consumption_thousandths ?? 0;

        let elecKwh = 0;
        let elecAmount = 0;
        if (res.linked_electricity_user_id) {
          const eb = await getElectricityUserCycleBreakdown(
            input.linkedElectricityCycleId,
            res.linked_electricity_user_id
          );
          elecKwh = eb.kwhTenths;
          elecAmount = eb.netAmountAgorot;
        }

        const cupPriceForRes = res.exempt_from_building_discount
          ? pricing.grossPricePerCupAgorot
          : pricing.standardPricePerCupAgorot;
        const waterAmount = computeWaterAmountAgorot(cups, cupPriceForRes);
        const manualDiscount = input.residentDiscountsAgorot[res.id] ?? 0;

        if (cups === 0 && elecAmount === 0 && manualDiscount === 0) continue;

        totalWaterBeforeDiscount += waterAmount;
        totalManualDiscount += manualDiscount;
        totalResidentsElecAgorot += elecAmount;

        const finalNet = roundShekelByThreshold(
          Math.max(0, waterAmount + elecAmount - manualDiscount)
        );
        totalCollectedFinalAgorot += finalNet;

        await db.water_cycle_adjustments.add({
          water_cycle_id: input.waterCycleId,
          resident_id: res.id,
          water_amount_agorot: waterAmount,
          electricity_kwh_tenths: elecKwh,
          electricity_amount_agorot: elecAmount,
          discount_agorot: manualDiscount,
          final_net_amount_agorot: finalNet,
        });
      }

      const waterCupsNetTotal = Math.max(0, totalWaterBeforeDiscount - totalManualDiscount);
      const buildingNetBill = buildingBreakdown.netAmountAgorot;
      const totalRequiredBill = buildingNetBill + totalResidentsElecAgorot;
      const waterDeficit = Math.max(0, totalRequiredBill - totalCollectedFinalAgorot);

      await db.water_cycles.update(input.waterCycleId, {
        status: 'CLOSED',
        title,
        end_date: endDate,
        linked_electricity_cycle_id: input.linkedElectricityCycleId,
        source_electricity_user_id: input.sourceElectricityUserId,
        discount_mode: input.discountMode,
        total_cups_thousandths: totalCupsThousandths,
        building_kwh_tenths: buildingBreakdown.kwhTenths,
        building_electricity_amount_agorot: buildingAmountUsed,
        price_per_cup_agorot: pricing.standardPricePerCupAgorot,
        exempt_price_per_cup_agorot: pricing.grossPricePerCupAgorot,
        building_net_bill_agorot: buildingNetBill,
        water_cups_net_total_agorot: waterCupsNetTotal,
        total_required_bill_agorot: totalRequiredBill,
        total_collected_final_agorot: totalCollectedFinalAgorot,
        water_deficit_agorot: waterDeficit,
        closing_draft: {
          linkedElectricityCycleId: input.linkedElectricityCycleId,
          sourceElectricityUserId: input.sourceElectricityUserId,
          discountMode: input.discountMode,
          endDate,
          residentDiscountsAgorot: { ...input.residentDiscountsAgorot },
        },
      });

      await syncBuildingElectricityAutoSettlement({
        waterCycleId: input.waterCycleId,
        linkedElectricityCycleId: input.linkedElectricityCycleId,
        sourceElectricityUserId: input.sourceElectricityUserId,
        amountAgorot: buildingNetBill,
        settlementDate: endDate,
        waterCycleTitle: title,
      });
    }
  );
}

export async function reopenWaterCycle(waterCycleId: number): Promise<void> {
  await db.transaction(
    'rw',
    [db.water_cycles, db.water_readings, db.water_cycle_adjustments, db.cycles, db.payments],
    async () => {
      const cycle = await db.water_cycles.get(waterCycleId);
      if (!cycle || cycle.status !== 'CLOSED') {
        throw new Error('دورة المياه غير مغلقة');
      }
      const laterCycles = await db.water_cycles
        .filter((c) => {
          if (c.id === waterCycleId) return false;
          const cmp = c.start_date.localeCompare(cycle.start_date);
          return cmp > 0 || (cmp === 0 && (c.id ?? 0) > waterCycleId);
        })
        .toArray();
      if (laterCycles.some((c) => c.status === 'CLOSED')) {
        throw new Error('لا يمكن إعادة فتح دورة مياه لأن الدورة التالية مغلقة بالفعل');
      }
      for (const later of laterCycles) {
        if (later.status === 'OPEN' && later.id !== undefined) {
          const count = await db.water_readings
            .where('water_cycle_id')
            .equals(later.id)
            .count();
          if (count === 0) {
            await db.water_cycles.delete(later.id);
          } else {
            throw new Error('دورة المياه التالية تحتوي على قراءات؛ احذفها أولاً.');
          }
        }
      }

      await db.water_cycle_adjustments
        .where('water_cycle_id')
        .equals(waterCycleId)
        .delete();
      await removeBuildingElectricityAutoSettlement(waterCycleId);

      let restoredTitle = `دورة مياه "${formatDateSlash(cycle.start_date)}"`;
      if (cycle.linked_electricity_cycle_id) {
        const linkedElec = await db.cycles.get(cycle.linked_electricity_cycle_id);
        if (linkedElec) {
          restoredTitle = deriveWaterCycleTitle(linkedElec.title);
        }
      }

      await db.water_cycles.update(waterCycleId, {
        status: 'OPEN',
        title: restoredTitle,
        end_date: null,
        discount_mode: null,
        total_cups_thousandths: 0,
        building_kwh_tenths: 0,
        building_electricity_amount_agorot: 0,
        price_per_cup_agorot: 0,
        exempt_price_per_cup_agorot: undefined,
        building_net_bill_agorot: 0,
        water_cups_net_total_agorot: 0,
        water_deficit_agorot: 0,
        closed_at: null,
      });
    }
  );
}

// ==========================================
// 4. Unified Water + Linked Electricity Ledger & Reports
// ==========================================

export interface WaterResidentFinancialSummary {
  residentId: number;
  closedDueAgorot: number;
  totalPaidAgorot: number;
  balanceDueAgorot: number;
}

/**
 * Computes the unified financial balance for a water resident:
 * - Sums all CLOSED water_cycle_adjustments.final_net_amount_agorot (which already includes
 *   linked electricity for those cycles — no double counting!).
 * - Also includes any CLOSED electricity cycles for their linked electricity user that were NOT
 *   linked to a closed water cycle.
 * - Subtracts unified payments from both water_payments and electricity payments.
 */
export async function getWaterResidentFinancialSummary(
  residentId: number
): Promise<WaterResidentFinancialSummary> {
  const resident = await db.water_residents.get(residentId);
  if (!resident) {
    return { residentId, closedDueAgorot: 0, totalPaidAgorot: 0, balanceDueAgorot: 0 };
  }

  const [wCycles, wAdjs, wPayments] = await Promise.all([
    db.water_cycles.toArray(),
    db.water_cycle_adjustments.where('resident_id').equals(residentId).toArray(),
    db.water_payments.where('resident_id').equals(residentId).toArray(),
  ]);

  const closedWaterCycles = wCycles.filter((c) => c.status === 'CLOSED');
  const closedWaterIds = new Set(closedWaterCycles.map((c) => c.id!));
  const coveredElecCycleIds = new Set(
    closedWaterCycles
      .map((c) => c.linked_electricity_cycle_id)
      .filter((id): id is number => id !== null)
  );

  let closedDueAgorot = wAdjs
    .filter((a) => closedWaterIds.has(a.water_cycle_id))
    .reduce((s, a) => s + a.final_net_amount_agorot, 0);

  let totalPaidAgorot = wPayments.reduce((s, p) => s + p.amount_agorot, 0);

  if (resident.linked_electricity_user_id) {
    const uid = resident.linked_electricity_user_id;
    const [eCycles, ePayments, eAdjs] = await Promise.all([
      db.cycles.where('status').equals('CLOSED').toArray(),
      db.payments.where('user_id').equals(uid).toArray(),
      db.cycle_user_adjustments.where('user_id').equals(uid).toArray(),
    ]);
    const adjByCycle = new Map(eAdjs.map((a) => [a.cycle_id, a]));
    totalPaidAgorot += ePayments.reduce((s, p) => s + p.amount_agorot, 0);

    for (const ec of eCycles) {
      if (ec.id && !coveredElecCycleIds.has(ec.id)) {
        const eb = await getElectricityUserCycleBreakdown(ec.id, uid);
        const adj = adjByCycle.get(ec.id);
        const serviceFee = adj?.service_fee_agorot ?? 0;
        const roundingAdj = adj?.rounding_adjustment_agorot ?? 0;
        const inclusive = ec.rounding_rule_version === 2;
        closedDueAgorot +=
          roundShekelByThreshold(eb.netAmountAgorot + serviceFee, inclusive) +
          roundingAdj;
      }
    }
  }

  return {
    residentId,
    closedDueAgorot,
    totalPaidAgorot,
    balanceDueAgorot: closedDueAgorot - totalPaidAgorot,
  };
}

export async function addWaterPayment(input: {
  resident_id: number;
  water_cycle_id?: number | null;
  amount_agorot: number;
  payment_date?: string;
  notes?: string;
}): Promise<number> {
  if (input.amount_agorot <= 0) {
    throw new Error('مبلغ الدفعة يجب أن يكون أكبر من صفر');
  }
  const paymentDate = input.payment_date || new Date().toISOString();
  const notes = input.notes?.trim() || '';
  return db.transaction('rw', [db.water_payments, db.fund_transactions, db.water_residents], async () => {
    const id = (await db.water_payments.add({
      resident_id: input.resident_id,
      water_cycle_id: input.water_cycle_id ?? null,
      amount_agorot: input.amount_agorot,
      payment_date: paymentDate,
      notes,
    })) as number;
    const res = await db.water_residents.get(input.resident_id);
    await syncPaymentToFund({
      source: 'WATER',
      paymentId: id,
      amountAgorot: input.amount_agorot,
      paymentDate,
      personName: res?.name ?? 'ساكن',
      notes,
    });
    return id;
  });
}

export async function getWaterPayments(residentId: number): Promise<WaterPayment[]> {
  const list = await db.water_payments.where('resident_id').equals(residentId).toArray();
  return list.sort((a, b) => b.payment_date.localeCompare(a.payment_date));
}

export async function updateWaterPayment(
  paymentId: number,
  updates: { amount_agorot: number; payment_date: string; notes: string }
): Promise<void> {
  if (updates.amount_agorot <= 0) {
    throw new Error('مبلغ الدفعة يجب أن يكون أكبر من صفر');
  }
  await db.transaction('rw', [db.water_payments, db.fund_transactions, db.water_residents], async () => {
    const existing = await db.water_payments.get(paymentId);
    await db.water_payments.update(paymentId, {
      amount_agorot: updates.amount_agorot,
      payment_date: updates.payment_date,
      notes: updates.notes.trim(),
    });
    if (existing) {
      const res = await db.water_residents.get(existing.resident_id);
      await syncPaymentToFund({
        source: 'WATER',
        paymentId,
        amountAgorot: updates.amount_agorot,
        paymentDate: updates.payment_date,
        personName: res?.name ?? 'ساكن',
        notes: updates.notes.trim(),
      });
    }
  });
}

export async function deleteWaterPayment(paymentId: number): Promise<void> {
  await db.transaction('rw', [db.water_payments, db.fund_transactions], async () => {
    await db.water_payments.delete(paymentId);
    await removePaymentFromFund('WATER', paymentId);
  });
}

export interface WaterCycleReportRow {
  residentId: number;
  residentName: string;
  whatsappPhone: string | null;
  prevReadingThousandths: number;
  currReadingThousandths: number;
  cupsThousandths: number;
  waterAmountAgorot: number;
  electricityKwhTenths: number;
  electricityAmountAgorot: number;
  fundFeeAgorot: number;
  discountAgorot: number;
  finalNetAmountAgorot: number;
  cumulativeBalanceAgorot: number;
}

export async function getWaterCycleReport(waterCycleId: number): Promise<{
  cycle: WaterCycle | undefined;
  rows: WaterCycleReportRow[];
  readings: WaterReading[];
}> {
  const [cycle, residents, readings, adjs] = await Promise.all([
    db.water_cycles.get(waterCycleId),
    db.water_residents.toArray(),
    db.water_readings.where('water_cycle_id').equals(waterCycleId).toArray(),
    db.water_cycle_adjustments.where('water_cycle_id').equals(waterCycleId).toArray(),
  ]);

  const resMap = new Map(residents.map((r) => [r.id!, r]));
  const readingMap = new Map(readings.map((r) => [r.resident_id, r]));
  const adjMap = new Map(adjs.map((a) => [a.resident_id, a]));

  const residentIds = new Set<number>([...readingMap.keys(), ...adjMap.keys()]);
  const rows: WaterCycleReportRow[] = [];

  for (const rid of residentIds) {
    const res = resMap.get(rid);
    if (!res) continue;
    const read = readingMap.get(rid);
    const adj = adjMap.get(rid);
    const summary = await getWaterResidentFinancialSummary(rid);

    rows.push({
      residentId: rid,
      residentName: res.name,
      whatsappPhone: res.whatsapp_phone,
      prevReadingThousandths: read?.prev_reading_thousandths ?? 0,
      currReadingThousandths: read?.curr_reading_thousandths ?? 0,
      cupsThousandths: read?.consumption_thousandths ?? 0,
      waterAmountAgorot: adj?.water_amount_agorot ?? 0,
      electricityKwhTenths: adj?.electricity_kwh_tenths ?? 0,
      electricityAmountAgorot: adj?.electricity_amount_agorot ?? 0,
      fundFeeAgorot: adj?.fund_fee_agorot ?? 0,
      discountAgorot: adj?.discount_agorot ?? 0,
      finalNetAmountAgorot: adj?.final_net_amount_agorot ?? 0,
      cumulativeBalanceAgorot: summary.balanceDueAgorot,
    });
  }

  rows.sort((a, b) => a.residentName.localeCompare(b.residentName, 'ar'));
  return { cycle, rows, readings };
}

export interface WaterSmsOptions {
  showReadings?: boolean;
  showConsumption?: boolean;
  showExternalElec?: boolean;
  showFundFee?: boolean;
  showDiscount?: boolean;
  showPreviousBalance?: boolean;
}

export function buildWaterInvoiceMessage(params: {
  row: WaterCycleReportRow;
  cycle: WaterCycle;
  settings: Settings;
  mode?: 'COMPACT' | 'DETAILED';
  showDiscount?: boolean;
  showReadings?: boolean;
  showExternalElec?: boolean;
  options?: WaterSmsOptions;
}): string {
  const { row, cycle, mode, options } = params;
  const showReadings = options?.showReadings ?? params.showReadings ?? false;
  const showConsumption = options?.showConsumption ?? true;
  const showExternalElec =
    options?.showExternalElec ?? (mode === 'DETAILED' || (params.showExternalElec ?? false));
  const showFundFee = options?.showFundFee ?? true;
  const showDiscount = options?.showDiscount ?? params.showDiscount ?? false;
  const showPreviousBalance = options?.showPreviousBalance ?? (mode === 'DETAILED');

  const dateLabel = cycle.end_date
    ? formatDayMonthSlash(cycle.end_date)
    : formatDayMonthSlash(cycle.start_date);

  const lines: string[] = [row.residentName, `دورة ${dateLabel}`];

  if (showReadings && row.cupsThousandths > 0) {
    lines.push(
      `القراءة: ${formatWaterCups(row.prevReadingThousandths)} - ${formatWaterCups(
        row.currReadingThousandths
      )}`
    );
  }

  if (row.waterAmountAgorot > 0 || row.cupsThousandths > 0) {
    const waterCost = formatCurrencyCompact(row.waterAmountAgorot);
    if (showConsumption && row.cupsThousandths > 0) {
      lines.push(
        `المياه: ${formatWaterCups(row.cupsThousandths)} كوب ${waterCost} ش`
      );
    } else if (row.waterAmountAgorot > 0) {
      lines.push(`المياه: ${waterCost} ش`);
    }
  }

  if (showExternalElec && row.electricityAmountAgorot > 0) {
    const elecCost = formatCurrencyCompact(row.electricityAmountAgorot);
    if (showConsumption && row.electricityKwhTenths > 0) {
      lines.push(
        `الكهرباء: ${formatKwh(row.electricityKwhTenths)} kwh ${elecCost} ش`
      );
    } else {
      lines.push(`الكهرباء: ${elecCost} ش`);
    }
  }

  if (showFundFee && row.fundFeeAgorot > 0) {
    lines.push(`صندوق العمارة: ${formatCurrencyCompact(row.fundFeeAgorot)} ش`);
  }

  if (showDiscount && row.discountAgorot > 0) {
    lines.push(`خصم: -${formatCurrencyCompact(row.discountAgorot)} ش`);
  }

  lines.push(`المستحق: ${formatCurrencyCompact(row.finalNetAmountAgorot)} ش`);

  if (showPreviousBalance) {
    const isClosed = cycle.status === 'CLOSED';
    const prevCarry = isClosed
      ? row.cumulativeBalanceAgorot - row.finalNetAmountAgorot
      : row.cumulativeBalanceAgorot;
    const totalDue = prevCarry + row.finalNetAmountAgorot;

    if (prevCarry !== 0) {
      lines.push(
        prevCarry > 0
          ? `رصيد سابق: ${formatCurrencyCompact(prevCarry)} ش`
          : `رصيد دائن: ${formatCurrencyCompact(Math.abs(prevCarry))} ش`
      );
      lines.push(`الإجمالي: ${formatCurrencyCompact(totalDue)} ش`);
    }
  }

  return lines.join('\n');
}

export async function setWaterSourceElectricityUser(userId: number | null): Promise<void> {
  const s = await getSettings();
  await db.settings.put({ ...s, water_source_electricity_user_id: userId });
}
