import { db } from './database';
import { removePaymentFromFund, syncPaymentToFund } from './fundService';
import type { Payment } from '../types/models';

export async function addPayment(input: {
  user_id: number;
  cycle_id?: number | null;
  amount_agorot: number;
  payment_date?: string;
  notes?: string;
}): Promise<number> {
  if (input.amount_agorot <= 0) {
    throw new Error('مبلغ الدفعة يجب أن يكون أكبر من صفر');
  }
  const paymentDate = input.payment_date || new Date().toISOString();
  const notes = input.notes?.trim() || '';
  return db.transaction('rw', [db.payments, db.fund_transactions, db.users], async () => {
    const id = (await db.payments.add({
      user_id: input.user_id,
      cycle_id: input.cycle_id ?? null,
      amount_agorot: input.amount_agorot,
      payment_date: paymentDate,
      notes,
    })) as number;

    const user = await db.users.get(input.user_id);
    await syncPaymentToFund({
      source: 'ELEC',
      paymentId: id,
      amountAgorot: input.amount_agorot,
      paymentDate,
      personName: user?.name ?? 'مستخدم',
      notes,
    });
    return id;
  });
}

export async function deletePayment(id: number): Promise<void> {
  await db.transaction('rw', [db.payments, db.fund_transactions], async () => {
    await db.payments.delete(id);
    await removePaymentFromFund('ELEC', id);
  });
}

export async function getUserPayments(userId: number): Promise<Payment[]> {
  const list = await db.payments.where('user_id').equals(userId).toArray();
  return list.sort((a, b) => b.payment_date.localeCompare(a.payment_date));
}
