import { db } from './database';
import { computeAmountAgorot, roundShekelByThreshold } from '../utils/math';
import { formatCurrencyCompact, formatDayMonthSlash, formatKwh } from '../utils/format';
import type { Cycle, Reading, Settings, User } from '../types/models';

export interface UserCycleReportRow {
  userId: number;
  userName: string;
  whatsappPhone: string | null;
  consumptionTenths: number;
  discountKwhTenths: number;
  surchargeAgorot: number;
  serviceFeeAgorot: number;
  grossAmountAgorot: number;
  netAmountAgorot: number;
  /** Cumulative balance across all closed cycles minus all payments */
  cumulativeBalanceAgorot: number;
}

export interface ReadingRangeReportRow {
  userId: number;
  userName: string;
  consumptionTenths: number;
  estimatedAmountAgorot: number;
}

export interface UserStatementRow {
  cycleId: number;
  cycleTitle: string;
  cycleStatus: 'OPEN' | 'CLOSED';
  startDate: string;
  endDate: string | null;
  kwhPriceAgorot: number;
  consumptionTenths: number;
  discountKwhTenths: number;
  surchargeAgorot: number;
  serviceFeeAgorot: number;
  netAmountAgorot: number;
  cumulativeDueAfterCycleAgorot: number;
}

/**
 * Mode 1: Report by Cycle ID (or Date Range on a Main Meter).
 * Counts ONLY MAIN meter readings so sub-meters are never double-billed.
 */
export async function getCycleOrDateRangeReport(params: {
  mainMeterId: number;
  cycleId?: number;
  fromDate?: string;
  toDate?: string;
}): Promise<{
  rows: UserCycleReportRow[];
  readings: Reading[];
  cycle?: Cycle;
}> {
  const [users, cycles, allReadings, adjustments, payments] = await Promise.all([
    db.users.toArray(),
    db.cycles.where('meter_id').equals(params.mainMeterId).toArray(),
    db.readings.where('meter_id').equals(params.mainMeterId).toArray(),
    db.cycle_user_adjustments.toArray(),
    db.payments.toArray(),
  ]);

  const userMap = new Map(users.map((u) => [u.id!, u]));
  const cycleMap = new Map(cycles.map((c) => [c.id!, c]));

  let targetReadings = allReadings;
  let selectedCycle: Cycle | undefined;

  if (params.cycleId !== undefined) {
    selectedCycle = cycleMap.get(params.cycleId);
    targetReadings = allReadings.filter((r) => r.cycle_id === params.cycleId);
  } else {
    if (params.fromDate) {
      targetReadings = targetReadings.filter((r) => r.recorded_at >= params.fromDate!);
    }
    if (params.toDate) {
      targetReadings = targetReadings.filter((r) => r.recorded_at <= params.toDate!);
    }
  }

  targetReadings.sort(
    (a, b) => a.sequence_order - b.sequence_order || (a.id ?? 0) - (b.id ?? 0)
  );

  // Aggregate per user for selected scope
  const agg = new Map<
    number,
    {
      consumptionTenths: number;
      grossAmountAgorot: number;
      netAmountAgorot: number;
      discountTenths: number;
      surchargeAgorot: number;
      serviceFeeAgorot: number;
    }
  >();

  // Group by user & cycle to apply cycle rate & adjustments accurately
  const byUserCycle = new Map<string, number>();
  for (const r of targetReadings) {
    const key = `${r.user_id}:${r.cycle_id}`;
    byUserCycle.set(key, (byUserCycle.get(key) ?? 0) + r.consumption_tenths);
  }

  const adjMap = new Map(adjustments.map((a) => [`${a.user_id}:${a.cycle_id}`, a]));

  for (const [key, rawKwh] of byUserCycle.entries()) {
    const [uidStr, cidStr] = key.split(':');
    const uid = Number(uidStr);
    const cid = Number(cidStr);
    const cyc = cycleMap.get(cid);
    const rate = cyc?.kwh_price_agorot ?? 0;
    const adj = adjMap.get(key);
    const kwh = Math.max(0, rawKwh + (adj?.reallocation_kwh_tenths ?? 0));
    const disc = adj?.discount_kwh_tenths ?? 0;
    const sur = adj?.surcharge_agorot ?? 0;
    const svc = adj?.service_fee_agorot ?? 0;
    const roundAdj = adj?.rounding_adjustment_agorot ?? 0;
    const netKwh = Math.max(0, kwh - disc);
    const grossAmount = computeAmountAgorot(kwh, rate) + sur + svc;
    const rawAmount = computeAmountAgorot(netKwh, rate) + sur + svc;
    const inclusive = cyc?.rounding_rule_version === 2;
    const amount =
      cyc?.status === 'CLOSED'
        ? roundShekelByThreshold(rawAmount, inclusive) + roundAdj
        : rawAmount;

    const prev = agg.get(uid) ?? {
      consumptionTenths: 0,
      grossAmountAgorot: 0,
      netAmountAgorot: 0,
      discountTenths: 0,
      surchargeAgorot: 0,
      serviceFeeAgorot: 0,
    };
    prev.consumptionTenths += kwh;
    prev.grossAmountAgorot += grossAmount;
    prev.netAmountAgorot += amount;
    prev.discountTenths += disc;
    prev.surchargeAgorot += sur;
    prev.serviceFeeAgorot += svc;
    agg.set(uid, prev);
  }

  // Also include users who had an adjustment in the selected cycle even if 0 readings
  if (params.cycleId !== undefined) {
    const cyc = cycleMap.get(params.cycleId);
    const inclusive = cyc?.rounding_rule_version === 2;
    for (const adj of adjustments) {
      if (adj.cycle_id === params.cycleId && !agg.has(adj.user_id)) {
        const svc = adj.service_fee_agorot ?? 0;
        const roundAdj = adj.rounding_adjustment_agorot ?? 0;
        const rawAmt = adj.surcharge_agorot + svc;
        const netAmt =
          cyc?.status === 'CLOSED'
            ? roundShekelByThreshold(rawAmt, inclusive) + roundAdj
            : rawAmt;
        agg.set(adj.user_id, {
          consumptionTenths: 0,
          grossAmountAgorot: rawAmt,
          netAmountAgorot: netAmt,
          discountTenths: adj.discount_kwh_tenths,
          surchargeAgorot: adj.surcharge_agorot,
          serviceFeeAgorot: svc,
        });
      }
    }
  }

  // Compute cumulative closed-cycle balance per user
  const closedCycleIds = new Set(
    cycles.filter((c) => c.status === 'CLOSED').map((c) => c.id!)
  );
  const closedDueByUser = new Map<number, number>();
  for (const cid of closedCycleIds) {
    const cyc = cycleMap.get(cid)!;
    const userKwhInCycle = new Map<number, number>();
    for (const r of allReadings) {
      if (r.cycle_id === cid) {
        userKwhInCycle.set(r.user_id, (userKwhInCycle.get(r.user_id) ?? 0) + r.consumption_tenths);
      }
    }
    const adjForCycle = adjustments.filter((a) => a.cycle_id === cid);
    const adjMapCycle = new Map(adjForCycle.map((a) => [a.user_id, a]));
    const uids = new Set<number>([...userKwhInCycle.keys(), ...adjMapCycle.keys()]);
    for (const uid of uids) {
      const rawKwh = userKwhInCycle.get(uid) ?? 0;
      const adj = adjMapCycle.get(uid);
      const kwh = Math.max(0, rawKwh + (adj?.reallocation_kwh_tenths ?? 0));
      const disc = adj?.discount_kwh_tenths ?? 0;
      const sur = adj?.surcharge_agorot ?? 0;
      const svc = adj?.service_fee_agorot ?? 0;
      const roundAdj = adj?.rounding_adjustment_agorot ?? 0;
      const netKwh = Math.max(0, kwh - disc);
      const inclusive = cyc.rounding_rule_version === 2;
      const rounded =
        roundShekelByThreshold(
          computeAmountAgorot(netKwh, cyc.kwh_price_agorot) + sur + svc,
          inclusive
        ) + roundAdj;
      closedDueByUser.set(uid, (closedDueByUser.get(uid) ?? 0) + rounded);
    }
  }

  const paidByUser = new Map<number, number>();
  for (const p of payments) {
    paidByUser.set(p.user_id, (paidByUser.get(p.user_id) ?? 0) + p.amount_agorot);
  }

  const rows: UserCycleReportRow[] = [];
  for (const [uid, data] of agg.entries()) {
    const u = userMap.get(uid);
    if (!u) continue;
    const cumBalance = (closedDueByUser.get(uid) ?? 0) - (paidByUser.get(uid) ?? 0);
    rows.push({
      userId: uid,
      userName: u.name,
      whatsappPhone: u.whatsapp_phone,
      consumptionTenths: data.consumptionTenths,
      discountKwhTenths: data.discountTenths,
      surchargeAgorot: data.surchargeAgorot,
      serviceFeeAgorot: data.serviceFeeAgorot,
      grossAmountAgorot: data.grossAmountAgorot,
      netAmountAgorot: data.netAmountAgorot,
      cumulativeBalanceAgorot: cumBalance,
    });
  }

  rows.sort((a, b) => a.userName.localeCompare(b.userName, 'ar'));
  return { rows, readings: targetReadings, cycle: selectedCycle };
}

/**
 * Mode 2: Query by Meter Reading Range [fromTenths, toTenths].
 * Prorates straddling readings cleanly to the overlapping interval.
 */
export async function getReadingRangeReport(params: {
  mainMeterId: number;
  fromTenths: number;
  toTenths: number;
}): Promise<ReadingRangeReportRow[]> {
  if (params.toTenths <= params.fromTenths) return [];

  const [users, cycles, readings] = await Promise.all([
    db.users.toArray(),
    db.cycles.where('meter_id').equals(params.mainMeterId).toArray(),
    db.readings.where('meter_id').equals(params.mainMeterId).toArray(),
  ]);

  const userMap = new Map(users.map((u) => [u.id!, u]));
  const cycleMap = new Map(cycles.map((c) => [c.id!, c]));
  const agg = new Map<number, { kwh: number; amount: number }>();

  for (const r of readings) {
    const overlapStart = Math.max(r.prev_reading_tenths, params.fromTenths);
    const overlapEnd = Math.min(r.curr_reading_tenths, params.toTenths);
    if (overlapEnd > overlapStart) {
      const sliceKwh = overlapEnd - overlapStart;
      const rate = cycleMap.get(r.cycle_id)?.kwh_price_agorot ?? 0;
      const sliceAmount = computeAmountAgorot(sliceKwh, rate);

      const prev = agg.get(r.user_id) ?? { kwh: 0, amount: 0 };
      prev.kwh += sliceKwh;
      prev.amount += sliceAmount;
      agg.set(r.user_id, prev);
    }
  }

  const rows: ReadingRangeReportRow[] = [];
  for (const [uid, data] of agg.entries()) {
    const u = userMap.get(uid);
    if (!u) continue;
    rows.push({
      userId: uid,
      userName: u.name,
      consumptionTenths: data.kwh,
      estimatedAmountAgorot: data.amount,
    });
  }
  return rows.sort((a, b) => a.userName.localeCompare(b.userName, 'ar'));
}

/**
 * Mode 3: Full User Statement across all cycles.
 */
export async function getUserFullStatement(userId: number): Promise<{
  user: User | undefined;
  rows: UserStatementRow[];
  totalPaidAgorot: number;
  finalBalanceAgorot: number;
}> {
  const [user, cycles, meters, readings, adjustments, payments] = await Promise.all([
    db.users.get(userId),
    db.cycles.toArray(),
    db.meters.toArray(),
    db.readings.where('user_id').equals(userId).toArray(),
    db.cycle_user_adjustments.where('user_id').equals(userId).toArray(),
    db.payments.where('user_id').equals(userId).toArray(),
  ]);

  const mainMeterIds = new Set(meters.filter((m) => m.type === 'MAIN').map((m) => m.id!));
  const adjByCycle = new Map(adjustments.map((a) => [a.cycle_id, a]));
  const sortedCycles = [...cycles].sort((a, b) => (a.id ?? 0) - (b.id ?? 0));

  const rows: UserStatementRow[] = [];
  let runningDue = 0;

  for (const c of sortedCycles) {
    const cycReadings = readings.filter(
      (r) => r.cycle_id === c.id && mainMeterIds.has(r.meter_id)
    );
    const rawKwh = cycReadings.reduce((s, r) => s + r.consumption_tenths, 0);
    const adj = adjByCycle.get(c.id!);
    const kwh = Math.max(0, rawKwh + (adj?.reallocation_kwh_tenths ?? 0));
    const disc = adj?.discount_kwh_tenths ?? 0;
    const sur = adj?.surcharge_agorot ?? 0;
    const svc = adj?.service_fee_agorot ?? 0;
    const roundAdj = adj?.rounding_adjustment_agorot ?? 0;

    if (kwh === 0 && disc === 0 && sur === 0 && svc === 0) continue;

    const netKwh = Math.max(0, kwh - disc);
    const rawNetAmount =
      computeAmountAgorot(netKwh, c.kwh_price_agorot) + sur + svc;
    const inclusive = c.rounding_rule_version === 2;
    const netAmount =
      c.status === 'CLOSED'
        ? roundShekelByThreshold(rawNetAmount, inclusive) + roundAdj
        : rawNetAmount;
    if (c.status === 'CLOSED') {
      runningDue += netAmount;
    }

    rows.push({
      cycleId: c.id!,
      cycleTitle: c.title,
      cycleStatus: c.status,
      startDate: c.start_date,
      endDate: c.end_date,
      kwhPriceAgorot: c.kwh_price_agorot,
      consumptionTenths: kwh,
      discountKwhTenths: disc,
      surchargeAgorot: sur,
      serviceFeeAgorot: svc,
      netAmountAgorot: netAmount,
      cumulativeDueAfterCycleAgorot: runningDue,
    });
  }

  const totalPaidAgorot = payments.reduce((s, p) => s + p.amount_agorot, 0);
  const finalBalanceAgorot = runningDue - totalPaidAgorot;

  return { user, rows, totalPaidAgorot, finalBalanceAgorot };
}

export interface ElectricitySmsOptions {
  showConsumption?: boolean;
  showDiscount?: boolean;
  showServiceFee?: boolean;
  showPreviousBalance?: boolean;
}

/**
 * Builds an ultra-compact SMS-friendly invoice message.
 * - Omits zero-value lines
 * - Uses end date DD/MM without year, "ش" instead of "شيكل", no parentheses
 */
export function buildInvoiceMessage(params: {
  row: UserCycleReportRow;
  cycleTitle: string;
  startDate: string;
  endDate: string | null;
  kwhPriceAgorot?: number;
  isCycleClosed?: boolean;
  settings: Settings;
  mode?: 'COMPACT' | 'DETAILED';
  showDiscount?: boolean;
  options?: ElectricitySmsOptions;
}): string {
  const {
    row,
    startDate,
    endDate,
    kwhPriceAgorot = 0,
    isCycleClosed = true,
    mode,
    options,
  } = params;

  const showConsumption = options?.showConsumption ?? (mode === 'DETAILED');
  const showDiscount = options?.showDiscount ?? params.showDiscount ?? false;
  const showServiceFee = options?.showServiceFee ?? true;
  const showPreviousBalance = options?.showPreviousBalance ?? (mode === 'DETAILED');

  const dateLabel = endDate
    ? formatDayMonthSlash(endDate)
    : formatDayMonthSlash(startDate);

  const lines: string[] = [row.userName, `دورة ${dateLabel}`];

  if (showConsumption && row.consumptionTenths > 0) {
    const elecCost = kwhPriceAgorot
      ? ` ${formatCurrencyCompact(computeAmountAgorot(row.consumptionTenths, kwhPriceAgorot))} ش`
      : '';
    lines.push(`الكهرباء: ${formatKwh(row.consumptionTenths)} kwh${elecCost}`);
  }

  if (showServiceFee && row.serviceFeeAgorot > 0) {
    lines.push(`صندوق العمارة: ${formatCurrencyCompact(row.serviceFeeAgorot)} ش`);
  }

  if (showDiscount && row.discountKwhTenths > 0) {
    const discMoney = kwhPriceAgorot
      ? ` -${formatCurrencyCompact(computeAmountAgorot(row.discountKwhTenths, kwhPriceAgorot))} ش`
      : ` -${formatKwh(row.discountKwhTenths)} kwh`;
    lines.push(`خصم:${discMoney}`);
  }

  lines.push(`المستحق: ${formatCurrencyCompact(row.netAmountAgorot)} ش`);

  if (showPreviousBalance) {
    const prevCarry = isCycleClosed
      ? row.cumulativeBalanceAgorot - row.netAmountAgorot
      : row.cumulativeBalanceAgorot;
    const totalDue = prevCarry + row.netAmountAgorot;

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
