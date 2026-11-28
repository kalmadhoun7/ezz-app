import { beforeEach, describe, expect, it } from 'vitest';
import { db, ensureInitialData } from '../db/database';
import { addUser } from '../db/userService';
import { openNewCycle } from '../db/cycleService';
import { addReading } from '../db/readingService';
import { executeCloseCycle } from '../db/closingEngine';
import {
  addWaterPayment,
  addWaterResident,
  executeCloseWaterCycle,
  getWaterCycleReport,
  getWaterResidentFinancialSummary,
  openNewWaterCycle,
  reopenWaterCycle,
  saveWaterReading,
} from '../db/waterService';
import {
  computePricePerCupAgorot,
  computeWaterAmountAgorot,
  parseWaterToThousandths,
  roundShekelByThreshold,
} from '../utils/math';

describe('Water Meter Module & 0.30 Shekel Rounding', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await ensureInitialData();
  });

  it('rounds amounts using 0.30 shekel threshold (> 0.30 up, <= 0.30 down)', () => {
    expect(roundShekelByThreshold(1000)).toBe(1000); // 10.00 -> 10.00
    expect(roundShekelByThreshold(1029)).toBe(1000); // 10.29 -> 10.00
    expect(roundShekelByThreshold(1030)).toBe(1000); // 10.30 -> 10.00
    expect(roundShekelByThreshold(1031)).toBe(1100); // 10.31 -> 11.00
    expect(roundShekelByThreshold(1099)).toBe(1100); // 10.99 -> 11.00
  });

  it('parses 3-decimal water readings and computes cup price cleanly', () => {
    expect(parseWaterToThousandths('15.254')).toBe(15254);
    expect(parseWaterToThousandths('١٠٫٥')).toBe(10500);
    // 495.00 ILS / 15.000 cups = 33.00 ILS/cup
    const pricePerCup = computePricePerCupAgorot(49500, 15000);
    expect(pricePerCup).toBe(3300);
    expect(computeWaterAmountAgorot(5000, pricePerCup)).toBe(16500);
  });

  it('closes water cycle linked to electricity cycle, combines personal electricity + manual discount, and unifies payments', async () => {
    const mainId = (await db.meters.where('type').equals('MAIN').first())!.id!;
    const haramain = await addUser({ name: 'عمارة الحرمين' });
    const residentElec = await addUser({ name: 'أبو أحمد' });

    const eCycleId = await openNewCycle({
      meter_id: mainId,
      opening_reading_tenths: 10000,
      kwh_price_agorot: 3300, // 33.00 ILS/kWh
    });

    // عمارة الحرمين: 15.0 kWh (495 ILS), أبو أحمد: 2.0 kWh (66 ILS)
    await addReading({
      cycle_id: eCycleId,
      meter_id: mainId,
      user_id: haramain,
      prev_reading_tenths: 10000,
      curr_reading_tenths: 10150,
      recorded_at: '2026-11-21T10:00:00.000Z',
    });
    await addReading({
      cycle_id: eCycleId,
      meter_id: mainId,
      user_id: residentElec,
      prev_reading_tenths: 10150,
      curr_reading_tenths: 10170,
      recorded_at: '2026-11-22T10:00:00.000Z',
    });

    await executeCloseCycle({
      cycleId: eCycleId,
      billPrevTenths: 10000,
      billCurrTenths: 10170,
      billKwhTenths: 170,
      billAmountAgorot: 56100,
      endDate: '2026-11-28T10:00:00.000Z',
      gapAssignments: {},
      userLossAllocations: {},
      unallocatedLossTenths: 0,
      userDiscountKwh: {},
    });

    // Water residents: res1 (linked to أبو أحمد) uses 10.000 cups; res2 uses 5.000 cups
    const res1 = await addWaterResident({
      name: 'أبو أحمد',
      linked_electricity_user_id: residentElec,
    });
    const res2 = await addWaterResident({ name: 'سعيد' });

    const wCycleId = await openNewWaterCycle();
    await saveWaterReading({
      water_cycle_id: wCycleId,
      resident_id: res1,
      prev_reading_thousandths: 0,
      curr_reading_thousandths: 10000,
      recorded_at: '2026-11-28T12:00:00.000Z',
    });
    await saveWaterReading({
      water_cycle_id: wCycleId,
      resident_id: res2,
      prev_reading_thousandths: 0,
      curr_reading_thousandths: 5000,
      recorded_at: '2026-11-28T12:00:00.000Z',
    });

    // Close water cycle with manual discount 10.00 ILS on res1 (tank fill)
    await executeCloseWaterCycle({
      waterCycleId: wCycleId,
      linkedElectricityCycleId: eCycleId,
      sourceElectricityUserId: haramain,
      discountMode: 'NET_BUILDING_BILL',
      endDate: '2026-11-28T14:00:00.000Z',
      residentDiscountsAgorot: {
        [res1]: 1000, // 10.00 ILS discount
      },
    });

    const report = await getWaterCycleReport(wCycleId);
    // Price/cup = 495 / 15 = 33.00 ILS
    expect(report.cycle?.price_per_cup_agorot).toBe(3300);

    const r1Row = report.rows.find((r) => r.residentId === res1)!;
    // res1: water 330 + elec 66 - discount 10 = 386.00 ILS
    expect(r1Row.waterAmountAgorot).toBe(33000);
    expect(r1Row.electricityAmountAgorot).toBe(6600);
    expect(r1Row.finalNetAmountAgorot).toBe(38600);

    // Unified payment of 100.00 ILS leaves 286.00 ILS (no double counting!)
    await addWaterPayment({ resident_id: res1, amount_agorot: 10000 });
    const summary = await getWaterResidentFinancialSummary(res1);
    expect(summary.closedDueAgorot).toBe(38600);
    expect(summary.balanceDueAgorot).toBe(28600);

    // Reopen water cycle works cleanly
    await reopenWaterCycle(wCycleId);
    const reopened = await db.water_cycles.get(wCycleId);
    expect(reopened?.status).toBe('OPEN');
  });

  it('charges exempt water resident full gross cup price while passing building discount to others', async () => {
    const mainId = (await db.meters.where('type').equals('MAIN').first())!.id!;
    const haramain = await addUser({ name: 'عمارة الحرمين' });
    const eCycleId = await openNewCycle({
      meter_id: mainId,
      opening_reading_tenths: 10000,
      kwh_price_agorot: 3300, // 33 ILS/kWh
    });

    // Building uses 13.0 kWh (429 ILS gross), gets 5.0 kWh discount (165 ILS) => 264 ILS net
    await addReading({
      cycle_id: eCycleId,
      meter_id: mainId,
      user_id: haramain,
      prev_reading_tenths: 10000,
      curr_reading_tenths: 10130,
      recorded_at: '2026-11-21T10:00:00.000Z',
    });
    await executeCloseCycle({
      cycleId: eCycleId,
      billPrevTenths: 10000,
      billCurrTenths: 10130,
      billKwhTenths: 130,
      billAmountAgorot: 26400,
      endDate: '2026-11-28T10:00:00.000Z',
      gapAssignments: {},
      userLossAllocations: {},
      unallocatedLossTenths: 0,
      userDiscountKwh: { [haramain]: 50 }, // 5.0 kWh discount
    });

    const exemptRes = await addWaterResident({
      name: 'ساكن مستثنى',
      exempt_from_building_discount: true,
    });
    const normalRes = await addWaterResident({ name: 'ساكن عادي' });

    const wCycleId = await openNewWaterCycle();
    // Total 15.000 cups: exempt 5.000, normal 10.000
    await saveWaterReading({
      water_cycle_id: wCycleId,
      resident_id: exemptRes,
      prev_reading_thousandths: 0,
      curr_reading_thousandths: 5000,
      recorded_at: '2026-11-28T12:00:00.000Z',
    });
    await saveWaterReading({
      water_cycle_id: wCycleId,
      resident_id: normalRes,
      prev_reading_thousandths: 0,
      curr_reading_thousandths: 10000,
      recorded_at: '2026-11-28T12:00:00.000Z',
    });

    await executeCloseWaterCycle({
      waterCycleId: wCycleId,
      linkedElectricityCycleId: eCycleId,
      sourceElectricityUserId: haramain,
      discountMode: 'NET_BUILDING_BILL',
      endDate: '2026-11-28T14:00:00.000Z',
      residentDiscountsAgorot: {},
    });

    const report = await getWaterCycleReport(wCycleId);
    // Gross cup price = 429 / 15 = 28.60 ILS => exempt 5 cups = 143.00 ILS
    expect(report.cycle?.exempt_price_per_cup_agorot).toBe(2860);
    const exRow = report.rows.find((r) => r.residentId === exemptRes)!;
    expect(exRow.finalNetAmountAgorot).toBe(14300);

    // Remaining net = 264 - 143 = 121 ILS across 10 normal cups => 12.10 ILS/cup => 121.00 ILS
    expect(report.cycle?.price_per_cup_agorot).toBe(1210);
    const normRow = report.rows.find((r) => r.residentId === normalRes)!;
    expect(normRow.finalNetAmountAgorot).toBe(12100);
  });
});
