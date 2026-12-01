import { db } from './database';
import { deriveWaterCycleTitle } from './waterService';
import { getSettings } from './settingsService';
import { agorotToKwhTenths, computeAmountAgorot, roundWithNoDeficit } from '../utils/math';
import { formatDateSlash } from '../utils/format';
import type {
  CycleClosingDraft,
  CycleSnapshotPayload,
  Reading,
} from '../types/models';

export interface OverflowAnalysis {
  fullyAfter: Reading[];
  straddling: Reading[];
  inCycleReadings: Reading[];
  lastInCycleCurrTenths: number;
}

export interface CycleDiscrepancyItem {
  key: string;
  kind: 'PENDING_GAP' | 'INTERNAL_GAP' | 'CLOSING_GAP' | 'OVERLAP';
  fromTenths: number;
  toTenths: number;
  amountTenths: number; // positive for gap, positive magnitude for overlap
  pendingGapId?: number;
  prevUserId?: number;
  nextUserId?: number;
  prevReadingId?: number;
  nextReadingId?: number;
  detectedAt?: string;
}

export interface CycleDiscrepancyReport {
  billKwhTenths: number;
  recordedKwhTenths: number;
  netLossTenths: number;
  items: CycleDiscrepancyItem[];
}

/**
 * Scans all in-cycle main readings (including any straddling part 1) against
 * [billPrevTenths, billCurrTenths] to surface every gap (opening, between users,
 * pending, closing) and any overlap between consecutive users' readings.
 */
export function analyzeCycleDiscrepancies(
  inCycleReadings: Reading[],
  straddlingReadings: Reading[],
  pendingGaps: { id?: number; from_reading_tenths: number; to_reading_tenths: number; gap_tenths: number; detected_at: string; status: string }[],
  billPrevTenths: number,
  billCurrTenths: number
): CycleDiscrepancyReport {
  const effective: Reading[] = [
    ...inCycleReadings.map((r) => ({ ...r })),
    ...straddlingReadings.map((r) => ({
      ...r,
      curr_reading_tenths: billCurrTenths,
      consumption_tenths: Math.max(0, billCurrTenths - r.prev_reading_tenths),
    })),
  ].sort(
    (a, b) =>
      a.prev_reading_tenths - b.prev_reading_tenths ||
      a.curr_reading_tenths - b.curr_reading_tenths ||
      (a.id ?? 0) - (b.id ?? 0)
  );

  const items: CycleDiscrepancyItem[] = [];
  const activePending = pendingGaps.filter((g) => g.status === 'PENDING');
  const matchedPendingIds = new Set<number>();

  const findMatchingPending = (from: number, to: number) =>
    activePending.find(
      (g) =>
        !matchedPendingIds.has(g.id!) &&
        g.from_reading_tenths === from &&
        g.to_reading_tenths === to
    );

  let cursor = billPrevTenths;
  let prevUserId: number | undefined;
  let prevReadingId: number | undefined;

  for (const r of effective) {
    if (r.prev_reading_tenths > cursor) {
      const pending = findMatchingPending(cursor, r.prev_reading_tenths);
      if (pending) {
        matchedPendingIds.add(pending.id!);
        items.push({
          key: `pending-${pending.id}`,
          kind: 'PENDING_GAP',
          fromTenths: pending.from_reading_tenths,
          toTenths: pending.to_reading_tenths,
          amountTenths: pending.gap_tenths,
          pendingGapId: pending.id,
          prevUserId,
          nextUserId: r.user_id,
          prevReadingId,
          nextReadingId: r.id,
          detectedAt: pending.detected_at,
        });
      } else {
        items.push({
          key: `gap-${cursor}-${r.prev_reading_tenths}`,
          kind: 'INTERNAL_GAP',
          fromTenths: cursor,
          toTenths: r.prev_reading_tenths,
          amountTenths: r.prev_reading_tenths - cursor,
          prevUserId,
          nextUserId: r.user_id,
          prevReadingId,
          nextReadingId: r.id,
          detectedAt: r.recorded_at,
        });
      }
    } else if (r.prev_reading_tenths < cursor) {
      const overlapEnd = Math.min(cursor, r.curr_reading_tenths);
      items.push({
        key: `overlap-${r.prev_reading_tenths}-${overlapEnd}-${r.id ?? ''}`,
        kind: 'OVERLAP',
        fromTenths: r.prev_reading_tenths,
        toTenths: overlapEnd,
        amountTenths: overlapEnd - r.prev_reading_tenths,
        prevUserId,
        nextUserId: r.user_id,
        prevReadingId,
        nextReadingId: r.id,
      });
    }

    if (r.curr_reading_tenths > cursor) {
      cursor = r.curr_reading_tenths;
      prevUserId = r.user_id;
      prevReadingId = r.id;
    }
  }

  // Include any remaining unmatched pending gaps
  for (const g of activePending) {
    if (!matchedPendingIds.has(g.id!)) {
      items.push({
        key: `pending-${g.id}`,
        kind: 'PENDING_GAP',
        fromTenths: g.from_reading_tenths,
        toTenths: g.to_reading_tenths,
        amountTenths: g.gap_tenths,
        pendingGapId: g.id,
        detectedAt: g.detected_at,
      });
    }
  }

  if (billCurrTenths > cursor) {
    items.push({
      key: `closing-${cursor}-${billCurrTenths}`,
      kind: 'CLOSING_GAP',
      fromTenths: cursor,
      toTenths: billCurrTenths,
      amountTenths: billCurrTenths - cursor,
      prevUserId,
    });
  }

  const billKwhTenths = Math.max(0, billCurrTenths - billPrevTenths);
  const recordedKwhTenths = effective.reduce(
    (s, r) => s + r.consumption_tenths,
    0
  );
  const netLossTenths = Math.max(0, billKwhTenths - recordedKwhTenths);

  return {
    billKwhTenths,
    recordedKwhTenths,
    netLossTenths,
    items,
  };
}

/**
 * Step 1 helper: Inspects main-meter readings in the cycle against `billCurrTenths`
 * to detect readings that straddle or fall completely after the distributor bill cutoff.
 */
export function analyzeOverflowReadings(
  readings: Reading[],
  openingReadingTenths: number,
  billCurrTenths: number
): OverflowAnalysis {
  const sorted = [...readings].sort(
    (a, b) => a.sequence_order - b.sequence_order || (a.id ?? 0) - (b.id ?? 0)
  );

  const fullyAfter: Reading[] = [];
  const straddling: Reading[] = [];
  const inCycleReadings: Reading[] = [];

  for (const r of sorted) {
    if (r.prev_reading_tenths >= billCurrTenths) {
      fullyAfter.push(r);
    } else if (
      r.prev_reading_tenths < billCurrTenths &&
      r.curr_reading_tenths > billCurrTenths
    ) {
      straddling.push(r);
    } else {
      inCycleReadings.push(r);
    }
  }

  let lastInCycleCurrTenths = openingReadingTenths;
  if (straddling.length > 0) {
    lastInCycleCurrTenths = billCurrTenths;
  } else if (inCycleReadings.length > 0) {
    lastInCycleCurrTenths =
      inCycleReadings[inCycleReadings.length - 1].curr_reading_tenths;
  }

  return {
    fullyAfter,
    straddling,
    inCycleReadings,
    lastInCycleCurrTenths,
  };
}

export interface KwhTransferConfig {
  sourceUserId: number;
  /** Map of recipientUserId -> kWh tenths to transfer */
  transfers: Record<number, number>;
  mode: 'SHIFT_READINGS' | 'FINANCIAL_ONLY';
}

export interface CloseCycleInput {
  cycleId: number;
  billPrevTenths: number;
  billCurrTenths: number;
  billKwhTenths: number;
  billAmountAgorot: number;
  kwhPriceAgorot?: number;
  solarDiscountKwhTenths?: number;
  endDate: string;
  /** Step 2: Direct gap -> user assignments (Priority 1: Direct Slot Insertion) */
  gapAssignments: Record<number, number>; // gapId -> userId
  /** Step 2: Internal/closing gap direct slot assignments */
  slotGapAssignments?: {
    fromTenths: number;
    toTenths: number;
    userId: number;
    detectedAt?: string;
  }[];
  /** Step 2: Additional distributed loss per user (Priority 2: Local Adjustment + Chain Shifting) */
  userLossAllocations: Record<number, number>; // userId -> tenths
  /** Step 2: Remaining unallocated loss kept as independent cycle item */
  unallocatedLossTenths: number;
  /** Step 3: Optional kWh transfer from 1 source user to other users */
  kwhTransfer?: KwhTransferConfig;
  /** Step 5: Discount kWh allocations per user (tenths) */
  userDiscountKwh: Record<number, number>;
  /** Step 5: Optional variable service fees per external user (agorot) */
  userServiceFeesAgorot?: Record<number, number>;
  /** Step 5: Surcharge mode if billAmount > expected */
  surchargeMode?: 'NONE' | 'RECALCULATE_RATE' | 'DISTRIBUTE_SURCHARGE';
  userSurchargesAgorot?: Record<number, number>;
}

/**
 * Distributes transferred kWh in 0.1 kWh (1 tenth) round-robin increments across
 * each recipient's readings, prioritizing readings immediately adjacent (before/after)
 * to the source user's readings, and deducting from those adjacent source readings.
 */
export function applyRoundRobinTransferToReadings(
  readings: Reading[],
  sourceUserId: number,
  transfers: Record<number, number>
): number[] {
  const touchedAdjacentSourceIndices: number[] = [];
  let totalToDeduct = 0;

  for (const [uidStr, rawAmount] of Object.entries(transfers)) {
    const recipientId = Number(uidStr);
    const amountTenths = rawAmount || 0;
    if (amountTenths <= 0 || recipientId === sourceUserId) continue;

    const recipientIndices: number[] = [];
    for (let i = 0; i < readings.length; i++) {
      if (readings[i].user_id === recipientId) {
        recipientIndices.push(i);
      }
    }
    if (recipientIndices.length === 0) continue;

    const adjacentIndices = recipientIndices.filter(
      (idx) =>
        readings[idx - 1]?.user_id === sourceUserId ||
        readings[idx + 1]?.user_id === sourceUserId
    );
    const otherIndices = recipientIndices.filter(
      (idx) => !adjacentIndices.includes(idx)
    );
    const orderedIndices = [...adjacentIndices, ...otherIndices];

    let remaining = amountTenths;
    let pass = 0;
    while (remaining > 0) {
      const idx = orderedIndices[pass % orderedIndices.length];
      readings[idx].consumption_tenths += 1;
      remaining -= 1;
      totalToDeduct += 1;
      pass += 1;

      if (readings[idx - 1]?.user_id === sourceUserId) {
        touchedAdjacentSourceIndices.push(idx - 1);
      }
      if (readings[idx + 1]?.user_id === sourceUserId) {
        touchedAdjacentSourceIndices.push(idx + 1);
      }
    }
  }

  // Deduct `totalToDeduct` from sourceUserId ensuring no reading is left with 0 < c < 3 (0.3 kWh)
  let remainingDeduct = totalToDeduct;

  // 1. First, eliminate any existing source readings < 0.3 kWh completely (if remainingDeduct allows)
  for (let i = 0; i < readings.length && remainingDeduct > 0; i++) {
    const r = readings[i];
    if (
      r.user_id === sourceUserId &&
      r.consumption_tenths > 0 &&
      r.consumption_tenths < 3 &&
      r.consumption_tenths <= remainingDeduct
    ) {
      remainingDeduct -= r.consumption_tenths;
      r.consumption_tenths = 0;
    }
  }

  const adjSet = new Set(touchedAdjacentSourceIndices);

  // 2. Deduct remaining tenths without leaving any reading between 0.1 and 0.2 kWh
  while (remainingDeduct > 0) {
    // Prefer adjacent source reading with >= 0.4 kWh (so it stays >= 0.3)
    let pickedIdx = readings.findIndex(
      (r, i) =>
        adjSet.has(i) && r.user_id === sourceUserId && r.consumption_tenths >= 4
    );
    if (pickedIdx === -1) {
      pickedIdx = readings.findIndex(
        (r) => r.user_id === sourceUserId && r.consumption_tenths >= 4
      );
    }

    if (pickedIdx !== -1) {
      readings[pickedIdx].consumption_tenths -= 1;
      remainingDeduct -= 1;
      continue;
    }

    // Next, if remainingDeduct >= 3, wipe out a 0.3 kWh reading completely
    if (remainingDeduct >= 3) {
      const exactThreeIdx = readings.findIndex(
        (r) => r.user_id === sourceUserId && r.consumption_tenths === 3
      );
      if (exactThreeIdx !== -1) {
        readings[exactThreeIdx].consumption_tenths = 0;
        remainingDeduct -= 3;
        continue;
      }
    }

    // Fallback (only if source has no >= 0.4 readings left and remainingDeduct < 3)
    const fallbackIdx = readings.findIndex(
      (r) => r.user_id === sourceUserId && r.consumption_tenths > 0
    );
    if (fallbackIdx === -1) {
      throw new Error('رصيد المستخدم المصدر غير كافٍ لإتمام التحويل');
    }
    readings[fallbackIdx].consumption_tenths -= 1;
    remainingDeduct -= 1;
  }

  // Return IDs of readings whose consumption reached 0 so callers can delete them cleanly
  const zeroedIds: number[] = [];
  for (let i = readings.length - 1; i >= 0; i--) {
    if (readings[i].user_id === sourceUserId && readings[i].consumption_tenths === 0) {
      if (readings[i].id !== undefined) zeroedIds.push(readings[i].id!);
      readings.splice(i, 1);
    }
  }
  return zeroedIds;
}

/**
 * Executes Steps 1–4 of the Cycle Closing Wizard inside a single ACID transaction:
 * - Saves immutable PRE_CLOSE_ORIGINAL snapshot
 * - Handles overflow straddling split & carryover to new cycle
 * - Performs Priority 1 Direct Slot Insertion & Priority 2 Chain Shifting
 * - Asserts final reading + unallocatedLoss === billCurrTenths
 * - Records discounts/surcharges and closes cycle
 */
export async function executeCloseCycle(input: CloseCycleInput): Promise<{
  nextCycleId: number;
}> {
  return db.transaction(
    'rw',
    [
      db.cycles,
      db.readings,
      db.pending_gaps,
      db.cycle_snapshots,
      db.cycle_user_adjustments,
      db.meters,
      db.settings,
      db.water_cycles,
    ],
    async () => {
      const cycle = await db.cycles.get(input.cycleId);
      if (!cycle || cycle.status !== 'OPEN') {
        throw new Error('الدورة غير موجودة أو مغلقة بالفعل');
      }

      const mainReadings = await db.readings
        .where('cycle_id')
        .equals(cycle.id!)
        .filter((r) => r.meter_id === cycle.meter_id)
        .toArray();
      mainReadings.sort(
        (a, b) => a.sequence_order - b.sequence_order || (a.id ?? 0) - (b.id ?? 0)
      );

      const pendingGaps = await db.pending_gaps
        .where('cycle_id')
        .equals(cycle.id!)
        .toArray();

      // 1. Save immutable PRE_CLOSE_ORIGINAL snapshot BEFORE any modification
      const overflow = analyzeOverflowReadings(
        mainReadings,
        cycle.opening_reading_tenths,
        input.billCurrTenths
      );

      const totalDiscountKwhDraft = Object.values(input.userDiscountKwh).reduce(
        (s, v) => s + (v || 0),
        0
      );
      const snapshotPayload: CycleSnapshotPayload = {
        readings: mainReadings.map((r) => ({ ...r })),
        pending_gaps: pendingGaps.map((g) => ({ ...g })),
        carried_over_reading_ids: [],
        split_reading_info: [],
        closing_draft: {
          billPrevTenths: input.billPrevTenths,
          billCurrTenths: input.billCurrTenths,
          billAmountAgorot: input.billAmountAgorot,
          kwhPriceAgorot: input.kwhPriceAgorot ?? cycle.kwh_price_agorot,
          endDate: input.endDate,
          userLossAllocations: { ...input.userLossAllocations },
          transferSourceUserId: input.kwhTransfer?.sourceUserId ?? 0,
          userTransfers: { ...(input.kwhTransfer?.transfers ?? {}) },
          transferMode: input.kwhTransfer?.mode ?? 'SHIFT_READINGS',
          discountKwhTenths: input.solarDiscountKwhTenths ?? totalDiscountKwhDraft,
          userDiscountKwh: { ...input.userDiscountKwh },
          userServiceFeesAgorot: { ...(input.userServiceFeesAgorot ?? {}) },
          surchargeMode:
            input.surchargeMode === 'DISTRIBUTE_SURCHARGE'
              ? 'DISTRIBUTE_SURCHARGE'
              : 'RECALCULATE_RATE',
          userSurchargesAgorot: { ...(input.userSurchargesAgorot ?? {}) },
        },
      };

      // Clear any previous REOPEN_DRAFT snapshots for this cycle before closing
      const oldDrafts = await db.cycle_snapshots
        .where('cycle_id')
        .equals(cycle.id!)
        .filter((s) => s.snapshot_type === 'REOPEN_DRAFT')
        .toArray();
      for (const d of oldDrafts) {
        if (d.id !== undefined) await db.cycle_snapshots.delete(d.id);
      }

      // 2. Prepare next cycle (will receive any carried-over / split readings)
      const settings = await getSettings();

      const nextCycleId = (await db.cycles.add({
        meter_id: cycle.meter_id,
        title: `دورة "${formatDateSlash(input.endDate)}"`,
        start_date: input.endDate,
        end_date: null,
        opening_reading_tenths: input.billCurrTenths,
        closing_reading_tenths: null,
        kwh_price_agorot: settings.default_kwh_price_agorot,
        status: 'OPEN',
        bill_prev_tenths: null,
        bill_curr_tenths: null,
        bill_kwh_tenths: null,
        bill_amount_agorot: null,
        unallocated_loss_tenths: 0,
        surcharge_agorot: 0,
        closed_at: null,
      })) as number;

      let nextSeq = 1;
      // Handle straddling readings: Part 1 stays in current cycle, Part 2 moves to next cycle
      for (const r of overflow.straddling) {
        const part1Delta = input.billCurrTenths - r.prev_reading_tenths;
        const part2Delta = r.curr_reading_tenths - input.billCurrTenths;

        await db.readings.update(r.id!, {
          curr_reading_tenths: input.billCurrTenths,
          consumption_tenths: part1Delta,
        });

        const newCycleReadingId = (await db.readings.add({
          cycle_id: nextCycleId,
          meter_id: r.meter_id,
          user_id: r.user_id,
          prev_reading_tenths: input.billCurrTenths,
          curr_reading_tenths: r.curr_reading_tenths,
          consumption_tenths: part2Delta,
          recorded_at: r.recorded_at,
          notes: r.notes,
          linked_sub_reading_id: r.linked_sub_reading_id,
          is_system_generated_from_loss: r.is_system_generated_from_loss,
          sequence_order: nextSeq++,
        })) as number;

        snapshotPayload.split_reading_info!.push({
          original_reading_id: r.id!,
          new_cycle_reading_id: newCycleReadingId,
        });
      }

      // Handle fully-after readings: carry over completely to next cycle
      for (const r of overflow.fullyAfter) {
        await db.readings.update(r.id!, {
          cycle_id: nextCycleId,
          sequence_order: nextSeq++,
        });
        snapshotPayload.carried_over_reading_ids!.push(r.id!);
      }

      // Persist snapshot now that carried_over & split info are recorded
      await db.cycle_snapshots.add({
        cycle_id: cycle.id!,
        snapshot_type: 'PRE_CLOSE_ORIGINAL',
        payload_json: JSON.stringify(snapshotPayload),
        created_at: new Date().toISOString(),
      });

      // 3. Reload current cycle main readings after overflow trim
      let currentReadings = await db.readings
        .where('cycle_id')
        .equals(cycle.id!)
        .filter((r) => r.meter_id === cycle.meter_id)
        .toArray();
      currentReadings.sort(
        (a, b) => a.sequence_order - b.sequence_order || (a.id ?? 0) - (b.id ?? 0)
      );

      // 4. Priority 1 — Direct Slot Insertion for assigned Pending Gaps
      for (const gap of pendingGaps) {
        if (gap.status !== 'PENDING') continue;
        const assignedUserId = input.gapAssignments[gap.id!];
        if (assignedUserId) {
          const insertedId = (await db.readings.add({
            cycle_id: cycle.id!,
            meter_id: cycle.meter_id,
            user_id: assignedUserId,
            prev_reading_tenths: gap.from_reading_tenths,
            curr_reading_tenths: gap.to_reading_tenths,
            consumption_tenths: gap.gap_tenths,
            recorded_at: gap.detected_at,
            notes: '', // Clean: never mention "فاقد"
            linked_sub_reading_id: null,
            is_system_generated_from_loss: true,
            sequence_order: 0, // Will be ordered chronologically/positionally below
          })) as number;
          const inserted = await db.readings.get(insertedId);
          if (inserted) currentReadings.push(inserted);

          await db.pending_gaps.update(gap.id!, {
            status: 'RESOLVED',
            resolved_note: 'تم الإدراج في موضع الفجوة',
          });
        } else {
          await db.pending_gaps.update(gap.id!, {
            status: 'KEPT_AS_LOSS',
          });
        }
      }

      // Priority 1b — Direct Slot Insertion for newly discovered internal/closing gaps
      for (const slotGap of input.slotGapAssignments ?? []) {
        const gapDelta = slotGap.toTenths - slotGap.fromTenths;
        if (gapDelta <= 0 || !slotGap.userId) continue;
        const insertedId = (await db.readings.add({
          cycle_id: cycle.id!,
          meter_id: cycle.meter_id,
          user_id: slotGap.userId,
          prev_reading_tenths: slotGap.fromTenths,
          curr_reading_tenths: slotGap.toTenths,
          consumption_tenths: gapDelta,
          recorded_at: slotGap.detectedAt || input.endDate,
          notes: '',
          linked_sub_reading_id: null,
          is_system_generated_from_loss: true,
          sequence_order: 0,
        })) as number;
        const inserted = await db.readings.get(insertedId);
        if (inserted) currentReadings.push(inserted);
      }

      // Sort by prev_reading_tenths / recorded_at so slot-inserted readings sit in their exact slot
      currentReadings.sort((a, b) => {
        if (a.prev_reading_tenths !== b.prev_reading_tenths) {
          return a.prev_reading_tenths - b.prev_reading_tenths;
        }
        const t = a.recorded_at.localeCompare(b.recorded_at);
        return t !== 0 ? t : (a.id ?? 0) - (b.id ?? 0);
      });

      // 5. Priority 2 — Local Adjustment on targeted users' readings
      for (const [uidStr, lossTenths] of Object.entries(input.userLossAllocations)) {
        const uid = Number(uidStr);
        if (!lossTenths || lossTenths <= 0) continue;

        // Find user's last reading in this cycle
        const userReadings = currentReadings.filter((r) => r.user_id === uid);
        if (userReadings.length > 0) {
          const target = userReadings[userReadings.length - 1];
          target.consumption_tenths += lossTenths;
        } else {
          // User had no readings in cycle: create a clean regular reading for them
          const lastCurr =
            currentReadings.length > 0
              ? currentReadings[currentReadings.length - 1].curr_reading_tenths
              : input.billPrevTenths;
          const newId = (await db.readings.add({
            cycle_id: cycle.id!,
            meter_id: cycle.meter_id,
            user_id: uid,
            prev_reading_tenths: lastCurr,
            curr_reading_tenths: lastCurr + lossTenths,
            consumption_tenths: lossTenths,
            recorded_at: input.endDate,
            notes: '',
            linked_sub_reading_id: null,
            is_system_generated_from_loss: true,
            sequence_order: currentReadings.length + 1,
          })) as number;
          const created = await db.readings.get(newId);
          if (created) currentReadings.push(created);
        }
      }

      // 5b. Apply kWh Transfer if mode === 'SHIFT_READINGS'
      const reallocationByUser: Record<number, number> = {};
      if (input.kwhTransfer && input.kwhTransfer.sourceUserId) {
        const totalTransferred = Object.values(input.kwhTransfer.transfers).reduce(
          (s, v) => s + (v || 0),
          0
        );
        if (totalTransferred > 0) {
          if (input.kwhTransfer.mode === 'SHIFT_READINGS') {
            const zeroedIds = applyRoundRobinTransferToReadings(
              currentReadings,
              input.kwhTransfer.sourceUserId,
              input.kwhTransfer.transfers
            );
            for (const zid of zeroedIds) {
              await db.readings.delete(zid);
            }
          } else {
            // FINANCIAL_ONLY: leave readings untouched, store net kWh adjustment
            reallocationByUser[input.kwhTransfer.sourceUserId] = -totalTransferred;
            for (const [uidStr, val] of Object.entries(input.kwhTransfer.transfers)) {
              const uid = Number(uidStr);
              if (val > 0) {
                reallocationByUser[uid] = (reallocationByUser[uid] ?? 0) + val;
              }
            }
          }
        }
      }

      // 6. Chain Shifting from billPrevTenths
      let cursor = input.billPrevTenths;
      for (let i = 0; i < currentReadings.length; i++) {
        const r = currentReadings[i];
        const prev = cursor;
        const curr = prev + r.consumption_tenths;
        cursor = curr;
        await db.readings.update(r.id!, {
          prev_reading_tenths: prev,
          curr_reading_tenths: curr,
          consumption_tenths: r.consumption_tenths,
          sequence_order: i + 1,
        });
      }

      // Mandatory Assertion: final reading + unallocatedLoss === billCurrTenths
      if (cursor + input.unallocatedLossTenths !== input.billCurrTenths) {
        throw new Error(
          `خطأ مطابقة: القراءة النهائية (${cursor / 10}) + الفاقد غير الموزع (${
            input.unallocatedLossTenths / 10
          }) لا تساوي قراءة الفاتورة (${input.billCurrTenths / 10})`
        );
      }

      // 7. Financial Reconciliation (Step 4)
      const baseRateAgorot = input.kwhPriceAgorot ?? cycle.kwh_price_agorot;
      let finalRateAgorot = baseRateAgorot;
      const expectedAmount = computeAmountAgorot(
        input.billKwhTenths,
        baseRateAgorot
      );
      let surchargeAgorot = 0;

      if (input.billAmountAgorot > expectedAmount) {
        surchargeAgorot = input.billAmountAgorot - expectedAmount;
        if (input.surchargeMode === 'RECALCULATE_RATE' && input.billKwhTenths > 0) {
          finalRateAgorot = Math.round(
            (input.billAmountAgorot * 10) / input.billKwhTenths
          );
          surchargeAgorot = 0;
        }
      }

      // Compute per-user raw amounts & apply >=0.30 no-deficit rounding safety valve
      const userRawKwhMap = new Map<number, number>();
      for (const r of currentReadings) {
        userRawKwhMap.set(
          r.user_id,
          (userRawKwhMap.get(r.user_id) ?? 0) + r.consumption_tenths
        );
      }

      const allAdjUserIds = new Set<number>([
        ...userRawKwhMap.keys(),
        ...Object.keys(input.userDiscountKwh).map(Number),
        ...Object.keys(input.userSurchargesAgorot ?? {}).map(Number),
        ...Object.keys(input.userServiceFeesAgorot ?? {}).map(Number),
        ...Object.keys(reallocationByUser).map(Number),
      ]);

      const roundingItems: Array<{ id: number; rawAgorot: number }> = [];
      let totalServiceFeesAgorot = 0;
      for (const uid of allAdjUserIds) {
        const rawKwh = userRawKwhMap.get(uid) ?? 0;
        const realloc = reallocationByUser[uid] ?? 0;
        const effKwh = Math.max(0, rawKwh + realloc);
        const disc = input.userDiscountKwh[uid] ?? 0;
        const sur = input.userSurchargesAgorot?.[uid] ?? 0;
        const svc = input.userServiceFeesAgorot?.[uid] ?? 0;
        totalServiceFeesAgorot += svc;
        const netKwh = Math.max(0, effKwh - disc);
        const rawAg = computeAmountAgorot(netKwh, finalRateAgorot) + sur + svc;
        if (rawAg > 0) {
          roundingItems.push({ id: uid, rawAgorot: rawAg });
        }
      }

      const unallocatedBillAgorot = computeAmountAgorot(
        input.unallocatedLossTenths,
        finalRateAgorot
      );
      const targetMinTotal = Math.max(
        0,
        input.billAmountAgorot - unallocatedBillAgorot + totalServiceFeesAgorot
      );
      const roundedMap = roundWithNoDeficit(roundingItems, targetMinTotal);

      // Save per-user adjustments (discounts / surcharges / service fees / rounding)
      await db.cycle_user_adjustments
        .where('cycle_id')
        .equals(cycle.id!)
        .delete();

      for (const uid of allAdjUserIds) {
        const disc = input.userDiscountKwh[uid] ?? 0;
        const sur = input.userSurchargesAgorot?.[uid] ?? 0;
        const svc = input.userServiceFeesAgorot?.[uid] ?? 0;
        const realloc = reallocationByUser[uid] ?? 0;
        const roundAdj = roundedMap.get(uid)?.extraAdjustmentAgorot ?? 0;
        if (disc > 0 || sur > 0 || svc > 0 || realloc !== 0 || roundAdj > 0) {
          await db.cycle_user_adjustments.add({
            cycle_id: cycle.id!,
            user_id: uid,
            discount_kwh_tenths: disc,
            surcharge_agorot: sur,
            service_fee_agorot: svc,
            rounding_adjustment_agorot: roundAdj,
            reallocation_kwh_tenths: realloc,
          });
        }
      }

      // 8. Close the cycle
      const closedTitle = `دورة "${formatDateSlash(cycle.start_date)} - ${formatDateSlash(input.endDate)}"`;
      await db.cycles.update(cycle.id!, {
        status: 'CLOSED',
        title: closedTitle,
        end_date: input.endDate,
        opening_reading_tenths: input.billPrevTenths,
        closing_reading_tenths: input.billCurrTenths,
        kwh_price_agorot: finalRateAgorot,
        bill_prev_tenths: input.billPrevTenths,
        bill_curr_tenths: input.billCurrTenths,
        bill_kwh_tenths: input.billKwhTenths,
        bill_amount_agorot: input.billAmountAgorot,
        gross_bill_amount_agorot: expectedAmount,
        solar_discount_kwh_tenths:
          input.solarDiscountKwhTenths ?? totalDiscountKwhDraft,
        rounding_rule_version: 2,
        unallocated_loss_tenths: input.unallocatedLossTenths,
        surcharge_agorot: surchargeAgorot,
        closed_at: new Date().toISOString(),
      });

      const linkedWaterCycles = await db.water_cycles
        .filter((wc) => wc.linked_electricity_cycle_id === cycle.id!)
        .toArray();
      for (const wc of linkedWaterCycles) {
        if (wc.id !== undefined) {
          await db.water_cycles.update(wc.id, {
            title: deriveWaterCycleTitle(closedTitle),
          });
        }
      }

      return { nextCycleId };
    }
  );
}

/**
 * Admin-only: retrieves the immutable PRE_CLOSE_ORIGINAL snapshot for a closed cycle.
 */
export async function getPreCloseSnapshot(
  cycleId: number
): Promise<CycleSnapshotPayload | null> {
  const snap = await db.cycle_snapshots
    .where('cycle_id')
    .equals(cycleId)
    .filter((s) => s.snapshot_type === 'PRE_CLOSE_ORIGINAL')
    .first();
  if (!snap) return null;
  return JSON.parse(snap.payload_json) as CycleSnapshotPayload;
}

export async function getReopenDraft(
  cycleId: number
): Promise<CycleClosingDraft | null> {
  const snap = await db.cycle_snapshots
    .where('cycle_id')
    .equals(cycleId)
    .filter((s) => s.snapshot_type === 'REOPEN_DRAFT')
    .first();
  if (!snap) return null;
  const payload = JSON.parse(snap.payload_json) as CycleSnapshotPayload;
  return payload.closing_draft ?? null;
}

/**
 * Reopens a CLOSED cycle cleanly by restoring readings & pending_gaps from PRE_CLOSE_ORIGINAL,
 * reversing any carried-over/split readings from the subsequent OPEN cycle, and deleting
 * the auto-created empty next cycle if applicable.
 */
export async function reopenCycle(cycleId: number): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.cycles,
      db.readings,
      db.pending_gaps,
      db.cycle_snapshots,
      db.cycle_user_adjustments,
      db.water_cycles,
    ],
    async () => {
      const cycle = await db.cycles.get(cycleId);
      if (!cycle || cycle.status !== 'CLOSED') {
        throw new Error('الدورة غير مغلقة');
      }

      // Ensure no newer cycle on the same meter is already CLOSED
      const laterCycles = await db.cycles
        .where('meter_id')
        .equals(cycle.meter_id)
        .filter((c) => (c.id ?? 0) > cycleId)
        .toArray();

      const closedLater = laterCycles.find((c) => c.status === 'CLOSED');
      if (closedLater) {
        throw new Error(
          'لا يمكن إعادة فتح هذه الدورة لأن الدورة التالية لها مغلقة بالفعل.'
        );
      }

      const snap = await db.cycle_snapshots
        .where('cycle_id')
        .equals(cycleId)
        .filter((s) => s.snapshot_type === 'PRE_CLOSE_ORIGINAL')
        .first();
      if (!snap) {
        throw new Error('لم يتم العثور على النسخة الأصلية للدورة');
      }

      const payload = JSON.parse(snap.payload_json) as CycleSnapshotPayload;

      // Remove current readings in this cycle for the main meter (including system-generated ones)
      const currentMainReadings = await db.readings
        .where('cycle_id')
        .equals(cycleId)
        .filter((r) => r.meter_id === cycle.meter_id)
        .toArray();
      for (const r of currentMainReadings) {
        if (r.id !== undefined) await db.readings.delete(r.id);
      }

      // Reverse carried-over and split readings from the next open cycle
      for (const carriedId of payload.carried_over_reading_ids ?? []) {
        await db.readings.delete(carriedId);
      }
      for (const splitInfo of payload.split_reading_info ?? []) {
        await db.readings.delete(splitInfo.new_cycle_reading_id);
      }

      // If there is an open later cycle with 0 remaining readings, remove it
      for (const later of laterCycles) {
        if (later.status === 'OPEN' && later.id !== undefined) {
          const remainingCount = await db.readings
            .where('cycle_id')
            .equals(later.id)
            .count();
          if (remainingCount === 0) {
            await db.cycles.delete(later.id);
          } else {
            throw new Error(
              'الدورة التالية تحتوي على قراءات جديدة مسجلة؛ احذفها أو أغلقها أولاً.'
            );
          }
        }
      }

      // Restore original readings exactly as they were
      for (const orig of payload.readings) {
        await db.readings.put({ ...orig });
      }

      // Restore original pending_gaps
      const currentGaps = await db.pending_gaps
        .where('cycle_id')
        .equals(cycleId)
        .toArray();
      for (const g of currentGaps) {
        if (g.id !== undefined) await db.pending_gaps.delete(g.id);
      }
      for (const origGap of payload.pending_gaps) {
        await db.pending_gaps.put({ ...origGap });
      }

      // Clear adjustments and snapshot, preserving closing_draft as REOPEN_DRAFT
      await db.cycle_user_adjustments.where('cycle_id').equals(cycleId).delete();
      const oldDrafts = await db.cycle_snapshots
        .where('cycle_id')
        .equals(cycleId)
        .filter((s) => s.snapshot_type === 'REOPEN_DRAFT')
        .toArray();
      for (const d of oldDrafts) {
        if (d.id !== undefined) await db.cycle_snapshots.delete(d.id);
      }
      if (payload.closing_draft) {
        await db.cycle_snapshots.add({
          cycle_id: cycleId,
          snapshot_type: 'REOPEN_DRAFT',
          payload_json: JSON.stringify({
            readings: [],
            pending_gaps: [],
            closing_draft: payload.closing_draft,
          } satisfies CycleSnapshotPayload),
          created_at: new Date().toISOString(),
        });
      }
      if (snap.id !== undefined) await db.cycle_snapshots.delete(snap.id);

      // Set cycle back to OPEN
      const reopenedTitle = `دورة "${formatDateSlash(cycle.start_date)}"`;
      await db.cycles.update(cycleId, {
        status: 'OPEN',
        title: reopenedTitle,
        end_date: null,
        closing_reading_tenths: null,
        bill_prev_tenths: null,
        bill_curr_tenths: null,
        bill_kwh_tenths: null,
        bill_amount_agorot: null,
        unallocated_loss_tenths: 0,
        surcharge_agorot: 0,
        closed_at: null,
      });

      const linkedWaterCycles = await db.water_cycles
        .filter((wc) => wc.linked_electricity_cycle_id === cycleId)
        .toArray();
      for (const wc of linkedWaterCycles) {
        if (wc.id !== undefined) {
          await db.water_cycles.update(wc.id, {
            title: deriveWaterCycleTitle(reopenedTitle),
          });
        }
      }
    }
  );
}

/**
 * Post-close shifting: If a closed cycle had FINANCIAL_ONLY kWh transfers
 * (reallocation_kwh_tenths !== 0), applies the 0.1 kWh round-robin transfer
 * and chain-shifts the closed cycle's readings so they match the financial figures.
 */
export async function applyPostCloseShift(cycleId: number): Promise<void> {
  await db.transaction(
    'rw',
    [db.cycles, db.readings, db.cycle_user_adjustments],
    async () => {
      const cycle = await db.cycles.get(cycleId);
      if (!cycle || cycle.status !== 'CLOSED') {
        throw new Error('الدورة غير مغلقة');
      }

      const adjustments = await db.cycle_user_adjustments
        .where('cycle_id')
        .equals(cycleId)
        .toArray();

      const sourceAdj = adjustments.find(
        (a) => (a.reallocation_kwh_tenths ?? 0) < 0
      );
      const recipientAdjs = adjustments.filter(
        (a) => (a.reallocation_kwh_tenths ?? 0) > 0
      );

      if (!sourceAdj || recipientAdjs.length === 0) {
        return;
      }

      const transfers: Record<number, number> = {};
      for (const r of recipientAdjs) {
        transfers[r.user_id] = r.reallocation_kwh_tenths!;
      }

      const mainReadings = await db.readings
        .where('cycle_id')
        .equals(cycleId)
        .filter((r) => r.meter_id === cycle.meter_id)
        .toArray();
      mainReadings.sort(
        (a, b) => a.sequence_order - b.sequence_order || (a.id ?? 0) - (b.id ?? 0)
      );

      const zeroedIds = applyRoundRobinTransferToReadings(
        mainReadings,
        sourceAdj.user_id,
        transfers
      );
      for (const zid of zeroedIds) {
        await db.readings.delete(zid);
      }

      let cursor = cycle.bill_prev_tenths ?? cycle.opening_reading_tenths;
      for (let i = 0; i < mainReadings.length; i++) {
        const r = mainReadings[i];
        const prev = cursor;
        const curr = prev + r.consumption_tenths;
        cursor = curr;
        await db.readings.update(r.id!, {
          prev_reading_tenths: prev,
          curr_reading_tenths: curr,
          consumption_tenths: r.consumption_tenths,
          sequence_order: i + 1,
        });
      }

      // Clear reallocation_kwh_tenths now that readings are shifted
      for (const adj of adjustments) {
        if ((adj.reallocation_kwh_tenths ?? 0) !== 0 && adj.id !== undefined) {
          if (adj.discount_kwh_tenths === 0 && adj.surcharge_agorot === 0) {
            await db.cycle_user_adjustments.delete(adj.id);
          } else {
            await db.cycle_user_adjustments.update(adj.id, {
              reallocation_kwh_tenths: 0,
            });
          }
        }
      }
    }
  );
}

/**
 * Helper to compute expected discount in kWh tenths for Step 4.
 */
export function computeCycleFinancialDiff(
  billKwhTenths: number,
  billAmountAgorot: number,
  cycleRateAgorot: number
): {
  expectedAmountAgorot: number;
  diffAgorot: number; // positive = discount, negative = surcharge
  discountKwhTenths: number;
  surchargeAgorot: number;
} {
  const expectedAmountAgorot = computeAmountAgorot(billKwhTenths, cycleRateAgorot);
  const diffAgorot = expectedAmountAgorot - billAmountAgorot;
  if (diffAgorot > 0) {
    return {
      expectedAmountAgorot,
      diffAgorot,
      discountKwhTenths: agorotToKwhTenths(diffAgorot, cycleRateAgorot),
      surchargeAgorot: 0,
    };
  }
  return {
    expectedAmountAgorot,
    diffAgorot,
    discountKwhTenths: 0,
    surchargeAgorot: Math.abs(diffAgorot),
  };
}
