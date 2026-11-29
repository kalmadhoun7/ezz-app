import { db } from './database';
import { getSettings } from './settingsService';
import { deriveWaterCycleTitle } from './waterService';
import { formatDateSlash } from '../utils/format';
import type { Cycle } from '../types/models';

export async function getOpenCycleForMeter(mainMeterId: number): Promise<Cycle | undefined> {
  const cycles = await db.cycles.where('meter_id').equals(mainMeterId).toArray();
  return cycles.find((c) => c.status === 'OPEN');
}

export async function getCyclesForMeter(mainMeterId: number): Promise<Cycle[]> {
  const cycles = await db.cycles.where('meter_id').equals(mainMeterId).toArray();
  return cycles.sort((a, b) => (b.id ?? 0) - (a.id ?? 0));
}

export async function updateCycleTitle(cycleId: number, title: string): Promise<void> {
  const trimmed = title.trim();
  if (!trimmed) throw new Error('اسم الدورة لا يمكن أن يكون فارغاً');
  await db.transaction('rw', [db.cycles, db.water_cycles], async () => {
    await db.cycles.update(cycleId, { title: trimmed });
    const linkedWaterCycles = await db.water_cycles
      .filter((wc) => wc.linked_electricity_cycle_id === cycleId)
      .toArray();
    for (const wc of linkedWaterCycles) {
      if (wc.id !== undefined) {
        await db.water_cycles.update(wc.id, {
          title: deriveWaterCycleTitle(trimmed),
        });
      }
    }
  });
}

export async function createHistoricalClosedCycle(input: {
  meter_id: number;
  title?: string;
  start_date: string;
  end_date: string;
  opening_reading_tenths: number;
  closing_reading_tenths: number;
  kwh_price_agorot: number;
  bill_amount_agorot: number;
  userEntries: {
    user_id: number;
    kwh_tenths: number;
    discount_kwh_tenths: number;
  }[];
}): Promise<number> {
  if (input.closing_reading_tenths < input.opening_reading_tenths) {
    throw new Error('القراءة الختامية لا يمكن أن تكون أقل من القراءة الافتتاحية');
  }
  return db.transaction(
    'rw',
    [db.cycles, db.readings, db.cycle_user_adjustments, db.cycle_snapshots],
    async () => {
      const title =
        input.title?.trim() ||
        `دورة "${formatDateSlash(input.start_date)} - ${formatDateSlash(input.end_date)}"`;
      const billKwh = input.closing_reading_tenths - input.opening_reading_tenths;

      const cycleId = (await db.cycles.add({
        meter_id: input.meter_id,
        title,
        start_date: input.start_date,
        end_date: input.end_date,
        opening_reading_tenths: input.opening_reading_tenths,
        closing_reading_tenths: input.closing_reading_tenths,
        kwh_price_agorot: input.kwh_price_agorot,
        status: 'CLOSED',
        bill_prev_tenths: input.opening_reading_tenths,
        bill_curr_tenths: input.closing_reading_tenths,
        bill_kwh_tenths: billKwh,
        bill_amount_agorot: input.bill_amount_agorot,
        unallocated_loss_tenths: 0,
        surcharge_agorot: 0,
        closed_at: new Date().toISOString(),
      })) as number;

      let cursor = input.opening_reading_tenths;
      let seq = 1;
      const createdReadings = [];

      for (const entry of input.userEntries) {
        if (entry.kwh_tenths > 0) {
          const prev = cursor;
          const curr = prev + entry.kwh_tenths;
          cursor = curr;
          const rec = {
            cycle_id: cycleId,
            meter_id: input.meter_id,
            user_id: entry.user_id,
            prev_reading_tenths: prev,
            curr_reading_tenths: curr,
            consumption_tenths: entry.kwh_tenths,
            recorded_at: input.end_date,
            notes: '',
            linked_sub_reading_id: null,
            is_system_generated_from_loss: false,
            sequence_order: seq++,
          };
          const rid = (await db.readings.add(rec)) as number;
          createdReadings.push({ ...rec, id: rid });
        }
        if (entry.discount_kwh_tenths > 0) {
          await db.cycle_user_adjustments.add({
            cycle_id: cycleId,
            user_id: entry.user_id,
            discount_kwh_tenths: entry.discount_kwh_tenths,
            surcharge_agorot: 0,
          });
        }
      }

      await db.cycle_snapshots.add({
        cycle_id: cycleId,
        snapshot_type: 'PRE_CLOSE_ORIGINAL',
        payload_json: JSON.stringify({
          readings: createdReadings,
          pending_gaps: [],
        }),
        created_at: new Date().toISOString(),
      });

      return cycleId;
    }
  );
}

export async function getClosedElectricityCycleEditData(cycleId: number): Promise<{
  cycle: Cycle | undefined;
  userEntries: { user_id: number; kwh_tenths: number; discount_kwh_tenths: number }[];
}> {
  const [cycle, readings, adjs] = await Promise.all([
    db.cycles.get(cycleId),
    db.readings.where('cycle_id').equals(cycleId).toArray(),
    db.cycle_user_adjustments.where('cycle_id').equals(cycleId).toArray(),
  ]);

  const kwhByUser = new Map<number, number>();
  for (const r of readings) {
    if (cycle && r.meter_id !== cycle.meter_id) continue;
    kwhByUser.set(r.user_id, (kwhByUser.get(r.user_id) ?? 0) + r.consumption_tenths);
  }
  const discByUser = new Map<number, number>();
  for (const a of adjs) {
    discByUser.set(a.user_id, a.discount_kwh_tenths);
  }

  const allUids = new Set<number>([...kwhByUser.keys(), ...discByUser.keys()]);
  const userEntries = Array.from(allUids).map((uid) => ({
    user_id: uid,
    kwh_tenths: kwhByUser.get(uid) ?? 0,
    discount_kwh_tenths: discByUser.get(uid) ?? 0,
  }));

  return { cycle, userEntries };
}

export async function updateHistoricalClosedCycle(input: {
  cycleId: number;
  title?: string;
  start_date: string;
  end_date: string;
  opening_reading_tenths: number;
  closing_reading_tenths: number;
  kwh_price_agorot: number;
  bill_amount_agorot: number;
  userEntries: {
    user_id: number;
    kwh_tenths: number;
    discount_kwh_tenths: number;
  }[];
}): Promise<void> {
  return db.transaction(
    'rw',
    [db.cycles, db.readings, db.cycle_user_adjustments, db.water_cycles],
    async () => {
      const existing = await db.cycles.get(input.cycleId);
      if (!existing) throw new Error('الدورة غير موجودة');

      const billKwhTenths = Math.max(
        0,
        input.closing_reading_tenths - input.opening_reading_tenths
      );
      const title =
        input.title?.trim() ||
        `دورة "${formatDateSlash(input.start_date)} - ${formatDateSlash(input.end_date)}"`;

      await db.cycles.update(input.cycleId, {
        status: 'CLOSED',
        title,
        start_date: input.start_date,
        end_date: input.end_date,
        opening_reading_tenths: input.opening_reading_tenths,
        closing_reading_tenths: input.closing_reading_tenths,
        kwh_price_agorot: input.kwh_price_agorot,
        bill_prev_tenths: input.opening_reading_tenths,
        bill_curr_tenths: input.closing_reading_tenths,
        bill_kwh_tenths: billKwhTenths,
        bill_amount_agorot: input.bill_amount_agorot,
      });

      const oldReadings = await db.readings
        .where('cycle_id')
        .equals(input.cycleId)
        .filter((r) => r.meter_id === existing.meter_id)
        .toArray();
      for (const r of oldReadings) {
        if (r.id !== undefined) await db.readings.delete(r.id);
      }
      await db.cycle_user_adjustments.where('cycle_id').equals(input.cycleId).delete();

      let seq = 1;
      for (const entry of input.userEntries) {
        if (entry.kwh_tenths > 0) {
          await db.readings.add({
            cycle_id: input.cycleId,
            meter_id: existing.meter_id,
            user_id: entry.user_id,
            prev_reading_tenths: 0,
            curr_reading_tenths: entry.kwh_tenths,
            consumption_tenths: entry.kwh_tenths,
            recorded_at: input.end_date,
            sequence_order: seq++,
            notes: 'تعديل دورة كهرباء مغلقة',
            linked_sub_reading_id: null,
            is_system_generated_from_loss: false,
          });
        }
        if (entry.discount_kwh_tenths > 0) {
          await db.cycle_user_adjustments.add({
            cycle_id: input.cycleId,
            user_id: entry.user_id,
            discount_kwh_tenths: entry.discount_kwh_tenths,
            surcharge_agorot: 0,
          });
        }
      }

      const linkedWaterCycles = await db.water_cycles
        .filter((wc) => wc.linked_electricity_cycle_id === input.cycleId)
        .toArray();
      for (const wc of linkedWaterCycles) {
        if (wc.id !== undefined) {
          await db.water_cycles.update(wc.id, {
            title: deriveWaterCycleTitle(title),
          });
        }
      }
    }
  );
}

export async function getSuggestedOpeningReading(mainMeterId: number): Promise<number> {
  const cycles = await getCyclesForMeter(mainMeterId);
  const lastClosed = cycles.find((c) => c.status === 'CLOSED' && c.closing_reading_tenths !== null);
  return lastClosed?.closing_reading_tenths ?? 0;
}

export async function openNewCycle(input: {
  meter_id: number;
  title?: string;
  start_date?: string;
  opening_reading_tenths: number;
  kwh_price_agorot?: number;
}): Promise<number> {
  return db.transaction('rw', [db.cycles, db.settings, db.meters], async () => {
    const meter = await db.meters.get(input.meter_id);
    if (!meter || meter.type !== 'MAIN') {
      throw new Error('يجب اختيار عداد رئيسي صالح لفتح الدورة');
    }

    const existingOpen = await getOpenCycleForMeter(input.meter_id);
    if (existingOpen) {
      throw new Error('توجد دورة مفتوحة بالفعل لهذا العداد الرئيسي. يجب إقفالها أولاً.');
    }

    const settings = await getSettings();
    const startDate = input.start_date || new Date().toISOString();
    const title = input.title?.trim() || `دورة "${formatDateSlash(startDate)}"`;
    const price = input.kwh_price_agorot ?? settings.default_kwh_price_agorot;

    const id = await db.cycles.add({
      meter_id: input.meter_id,
      title,
      start_date: startDate,
      end_date: null,
      opening_reading_tenths: input.opening_reading_tenths,
      closing_reading_tenths: null,
      kwh_price_agorot: price,
      status: 'OPEN',
      bill_prev_tenths: null,
      bill_curr_tenths: null,
      bill_kwh_tenths: null,
      bill_amount_agorot: null,
      unallocated_loss_tenths: 0,
      surcharge_agorot: 0,
      closed_at: null,
    });

    return id as number;
  });
}

/**
 * Returns the last recorded reading (curr_reading_tenths) on a meter.
 * For MAIN meter: checks readings in the given cycle; falls back to cycle opening_reading_tenths.
 * For SUB meter: checks the latest reading across all cycles for that sub-meter (or 0 if none).
 */
export async function getLastReadingForMeter(
  meterId: number,
  cycleId?: number
): Promise<number> {
  const meter = await db.meters.get(meterId);
  if (!meter) return 0;

  if (meter.type === 'MAIN' && cycleId !== undefined) {
    const cycle = await db.cycles.get(cycleId);
    const readings = await db.readings
      .where('cycle_id')
      .equals(cycleId)
      .filter((r) => r.meter_id === meterId)
      .toArray();
    const opening = cycle?.opening_reading_tenths ?? 0;
    if (readings.length === 0) {
      return opening;
    }
    return Math.max(opening, ...readings.map((r) => r.curr_reading_tenths));
  }

  // SUB meter (or MAIN without cycleId)
  const readings = await db.readings.where('meter_id').equals(meterId).toArray();
  if (readings.length === 0) return 0;
  readings.sort((a, b) => {
    const t = a.recorded_at.localeCompare(b.recorded_at);
    return t !== 0 ? t : (a.id ?? 0) - (b.id ?? 0);
  });
  return readings[readings.length - 1].curr_reading_tenths;
}
