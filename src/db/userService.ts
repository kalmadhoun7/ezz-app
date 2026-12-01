import { db } from './database';
import type { ResidentCategory, User } from '../types/models';
import { computeAmountAgorot, roundShekelByThreshold } from '../utils/math';
import { removePaymentFromFund, syncPaymentToFund } from './fundService';

export async function getAllUsers(includeArchived = false): Promise<User[]> {
  const all = await db.users.toArray();
  const filtered = includeArchived ? all : all.filter((u) => u.is_active);
  return filtered.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}

export async function addUser(input: {
  name: string;
  whatsapp_phone?: string | null;
  notes?: string;
  resident_category?: ResidentCategory;
}): Promise<number> {
  const name = input.name.trim();
  if (!name) throw new Error('اسم المستخدم مطلوب');

  const existing = await db.users.where('name').equals(name).first();
  if (existing) {
    throw new Error('يوجد مستخدم آخر بنفس الاسم');
  }

  const id = await db.users.add({
    name,
    whatsapp_phone: input.whatsapp_phone?.trim() || null,
    notes: input.notes?.trim() || '',
    resident_category: input.resident_category ?? 'EXTERNAL',
    is_active: true,
    created_at: new Date().toISOString(),
  });
  return id as number;
}

export async function importElectricityUsersFromWaterResidents(
  residentIds: number[]
): Promise<number> {
  if (residentIds.length === 0) return 0;
  return db.transaction('rw', [db.users, db.water_residents], async () => {
    const allUsers = await db.users.toArray();
    const userByName = new Map(allUsers.map((u) => [u.name, u]));

    let importedCount = 0;
    for (const residentId of residentIds) {
      const res = await db.water_residents.get(residentId);
      if (!res || !res.id || res.linked_electricity_user_id !== null) continue;

      const existingSameName = userByName.get(res.name);
      if (existingSameName?.id) {
        await db.water_residents.update(res.id, {
          linked_electricity_user_id: existingSameName.id,
        });
        importedCount++;
        continue;
      }

      const newUserId = (await db.users.add({
        name: res.name,
        whatsapp_phone: res.whatsapp_phone ?? null,
        notes: '',
        is_active: true,
        created_at: new Date().toISOString(),
      })) as number;

      await db.water_residents.update(res.id, {
        linked_electricity_user_id: newUserId,
      });
      userByName.set(res.name, {
        id: newUserId,
        name: res.name,
        whatsapp_phone: res.whatsapp_phone ?? null,
        notes: '',
        is_active: true,
        created_at: new Date().toISOString(),
      });
      importedCount++;
    }
    return importedCount;
  });
}

export async function updateUser(
  id: number,
  updates: Partial<Pick<User, 'name' | 'whatsapp_phone' | 'notes' | 'resident_category' | 'is_active'>>
): Promise<void> {
  return db.transaction('rw', [db.users, db.water_residents], async () => {
    const existingUser = await db.users.get(id);
    if (!existingUser) throw new Error('المستخدم غير موجود');

    if (updates.name !== undefined) {
      const trimmed = updates.name.trim();
      if (!trimmed) throw new Error('اسم المستخدم مطلوب');
      const existing = await db.users.where('name').equals(trimmed).first();
      if (existing && existing.id !== id) {
        throw new Error('يوجد مستخدم آخر بنفس الاسم');
      }
      updates.name = trimmed;
    }

    await db.users.update(id, {
      ...updates,
      whatsapp_phone:
        updates.whatsapp_phone !== undefined
          ? updates.whatsapp_phone?.trim() || null
          : undefined,
      notes: updates.notes !== undefined ? updates.notes.trim() : undefined,
    });

    if (updates.name !== undefined && updates.name !== existingUser.name) {
      const linkedResidents = await db.water_residents
        .where('linked_electricity_user_id')
        .equals(id)
        .toArray();
      for (const res of linkedResidents) {
        if (!res.id) continue;
        const resUpdates: { name: string; meter_name?: string } = {
          name: updates.name,
        };
        if (res.meter_name === `عداد ${existingUser.name}`) {
          resUpdates.meter_name = `عداد ${updates.name}`;
        }
        await db.water_residents.update(res.id, resUpdates);
      }
    }
  });
}

export async function archiveOrDeleteUser(id: number): Promise<'archived' | 'deleted'> {
  const readingsCount = await db.readings.where('user_id').equals(id).count();
  const paymentsCount = await db.payments.where('user_id').equals(id).count();
  if (readingsCount > 0 || paymentsCount > 0) {
    await db.users.update(id, { is_active: false });
    return 'archived';
  }
  await db.users.delete(id);
  return 'deleted';
}

export interface UserFinancialSummary {
  userId: number;
  closedCyclesDueAgorot: number;
  openCyclesEstimatedAgorot: number;
  totalPaidAgorot: number;
  /** Positive = user owes money (debt), Negative = credit balance */
  balanceDueAgorot: number;
}

/**
 * Computes a user's cumulative balance across all CLOSED cycles minus total payments.
 * Note: Only counts MAIN meter readings to prevent double-billing sub-meters.
 */
export async function addPayment(input: {
  user_id: number;
  amount_agorot: number;
  payment_date: string;
  notes?: string;
}): Promise<number> {
  if (input.amount_agorot <= 0) {
    throw new Error('مبلغ الدفعة يجب أن يكون أكبر من صفر');
  }
  const notes = input.notes?.trim() ?? '';
  return db.transaction('rw', [db.payments, db.fund_transactions, db.users], async () => {
    const id = (await db.payments.add({
      user_id: input.user_id,
      cycle_id: null,
      amount_agorot: input.amount_agorot,
      payment_date: input.payment_date,
      notes,
    })) as number;
    const user = await db.users.get(input.user_id);
    await syncPaymentToFund({
      source: 'ELEC',
      paymentId: id,
      amountAgorot: input.amount_agorot,
      paymentDate: input.payment_date,
      personName: user?.name ?? 'مستخدم',
      notes,
    });
    return id;
  });
}

export async function getUserPayments(userId: number): Promise<import('../types/models').Payment[]> {
  const list = await db.payments.where('user_id').equals(userId).toArray();
  return list.sort((a, b) => b.payment_date.localeCompare(a.payment_date));
}

export async function updatePayment(
  paymentId: number,
  updates: { amount_agorot: number; payment_date: string; notes: string }
): Promise<void> {
  if (updates.amount_agorot <= 0) {
    throw new Error('مبلغ الدفعة يجب أن يكون أكبر من صفر');
  }
  await db.transaction('rw', [db.payments, db.fund_transactions, db.users], async () => {
    const existing = await db.payments.get(paymentId);
    await db.payments.update(paymentId, {
      amount_agorot: updates.amount_agorot,
      payment_date: updates.payment_date,
      notes: updates.notes.trim(),
    });
    if (existing) {
      const user = await db.users.get(existing.user_id);
      await syncPaymentToFund({
        source: 'ELEC',
        paymentId,
        amountAgorot: updates.amount_agorot,
        paymentDate: updates.payment_date,
        personName: user?.name ?? 'مستخدم',
        notes: updates.notes.trim(),
      });
    }
  });
}

export async function deletePayment(paymentId: number): Promise<void> {
  await db.transaction('rw', [db.payments, db.fund_transactions], async () => {
    await db.payments.delete(paymentId);
    await removePaymentFromFund('ELEC', paymentId);
  });
}

export async function getUserFinancialSummary(userId: number): Promise<UserFinancialSummary> {
  const [cycles, meters, allUserReadings, adjustments, payments] = await Promise.all([
    db.cycles.toArray(),
    db.meters.toArray(),
    db.readings.where('user_id').equals(userId).toArray(),
    db.cycle_user_adjustments.where('user_id').equals(userId).toArray(),
    db.payments.where('user_id').equals(userId).toArray(),
  ]);

  const mainMeterIds = new Set(meters.filter((m) => m.type === 'MAIN').map((m) => m.id!));
  const adjByCycle = new Map(adjustments.map((a) => [a.cycle_id, a]));

  let closedCyclesDueAgorot = 0;
  let openCyclesEstimatedAgorot = 0;

  for (const cycle of cycles) {
    const cycleReadings = allUserReadings.filter(
      (r) => r.cycle_id === cycle.id && mainMeterIds.has(r.meter_id)
    );
    const rawKwhTenths = cycleReadings.reduce((sum, r) => sum + r.consumption_tenths, 0);
    const adj = adjByCycle.get(cycle.id!);
    const totalKwhTenths = Math.max(0, rawKwhTenths + (adj?.reallocation_kwh_tenths ?? 0));
    const discountTenths = adj?.discount_kwh_tenths ?? 0;
    const surchargeAgorot = adj?.surcharge_agorot ?? 0;
    const serviceFeeAgorot = adj?.service_fee_agorot ?? 0;
    const roundingAdjAgorot = adj?.rounding_adjustment_agorot ?? 0;

    const netKwhTenths = Math.max(0, totalKwhTenths - discountTenths);
    const rawCycleDue =
      computeAmountAgorot(netKwhTenths, cycle.kwh_price_agorot) +
      surchargeAgorot +
      serviceFeeAgorot;

    if (cycle.status === 'CLOSED') {
      const inclusive = cycle.rounding_rule_version === 2;
      closedCyclesDueAgorot +=
        roundShekelByThreshold(rawCycleDue, inclusive) + roundingAdjAgorot;
    } else {
      openCyclesEstimatedAgorot += rawCycleDue;
    }
  }

  const totalPaidAgorot = payments.reduce((sum, p) => sum + p.amount_agorot, 0);
  const balanceDueAgorot = closedCyclesDueAgorot - totalPaidAgorot;

  return {
    userId,
    closedCyclesDueAgorot,
    openCyclesEstimatedAgorot,
    totalPaidAgorot,
    balanceDueAgorot,
  };
}
