import { db } from './database';
import { getSettings, updateSettings } from './settingsService';
import type {
  FundTransaction,
  FundTransactionCategory,
  FundTransactionType,
} from '../types/models';

export interface FundSummary {
  openingBalanceAgorot: number;
  totalInAgorot: number;
  totalOutAgorot: number;
  currentCashBalanceAgorot: number;
  khalediTotalBilledAgorot: number;
  khalediOpeningPaidAgorot: number;
  khalediTotalPaidAgorot: number;
  khalediBalanceDueAgorot: number;
  freeFundBalanceAgorot: number;
  guardTotalPaidAgorot: number;
  maintenanceTotalPaidAgorot: number;
}

export interface KhalediStatementRow {
  id: string;
  date: string;
  kind: 'CYCLE_BILL' | 'OPENING_PAID' | 'PAYMENT';
  description: string;
  grossAgorot?: number;
  discountKwhTenths?: number;
  billedAgorot: number;
  paidAgorot: number;
  runningBalanceAgorot: number;
}

export async function addFundTransaction(input: {
  type: FundTransactionType;
  category: FundTransactionCategory;
  amount_agorot: number;
  transaction_date?: string;
  notes?: string;
  linked_payment_source?: 'ELEC' | 'WATER' | null;
  linked_payment_id?: number | null;
  linked_cycle_id?: number | null;
}): Promise<number> {
  if (input.amount_agorot <= 0) {
    throw new Error('المبلغ يجب أن يكون أكبر من صفر');
  }
  const id = await db.fund_transactions.add({
    type: input.type,
    category: input.category,
    amount_agorot: input.amount_agorot,
    transaction_date: input.transaction_date || new Date().toISOString(),
    notes: input.notes?.trim() || '',
    linked_payment_source: input.linked_payment_source ?? null,
    linked_payment_id: input.linked_payment_id ?? null,
    linked_cycle_id: input.linked_cycle_id ?? null,
  });
  return id as number;
}

export async function deleteFundTransaction(id: number): Promise<void> {
  await db.fund_transactions.delete(id);
}

export async function getAllFundTransactions(): Promise<FundTransaction[]> {
  const list = await db.fund_transactions.toArray();
  return list.sort(
    (a, b) =>
      b.transaction_date.localeCompare(a.transaction_date) ||
      (b.id ?? 0) - (a.id ?? 0)
  );
}

export async function syncPaymentToFund(params: {
  source: 'ELEC' | 'WATER';
  paymentId: number;
  amountAgorot: number;
  paymentDate: string;
  personName: string;
  notes?: string;
}): Promise<void> {
  const existing = await db.fund_transactions
    .filter(
      (t) =>
        t.linked_payment_source === params.source &&
        t.linked_payment_id === params.paymentId
    )
    .first();

  const label = `دفعة من ${params.personName}${params.notes ? ` — ${params.notes}` : ''}`;

  if (existing?.id !== undefined) {
    await db.fund_transactions.update(existing.id, {
      amount_agorot: params.amountAgorot,
      transaction_date: params.paymentDate,
      notes: label,
    });
  } else {
    await db.fund_transactions.add({
      type: 'IN',
      category: 'RESIDENT_PAYMENT',
      amount_agorot: params.amountAgorot,
      transaction_date: params.paymentDate,
      notes: label,
      linked_payment_source: params.source,
      linked_payment_id: params.paymentId,
      linked_cycle_id: null,
    });
  }
}

export async function removePaymentFromFund(
  source: 'ELEC' | 'WATER',
  paymentId: number
): Promise<void> {
  const matches = await db.fund_transactions
    .filter(
      (t) =>
        t.linked_payment_source === source && t.linked_payment_id === paymentId
    )
    .toArray();
  for (const m of matches) {
    if (m.id !== undefined) await db.fund_transactions.delete(m.id);
  }
}

export async function getFundSummary(): Promise<FundSummary> {
  const [settings, transactions, closedCycles] = await Promise.all([
    getSettings(),
    db.fund_transactions.toArray(),
    db.cycles.where('status').equals('CLOSED').toArray(),
  ]);

  const openingBalanceAgorot = settings.fund_opening_balance_agorot ?? 0;
  const khalediOpeningPaidAgorot = settings.khaledi_opening_paid_agorot ?? 0;

  let totalInAgorot = 0;
  let totalOutAgorot = 0;
  let khalediPaymentsAgorot = 0;
  let guardTotalPaidAgorot = 0;
  let maintenanceTotalPaidAgorot = 0;

  for (const t of transactions) {
    if (t.type === 'IN') {
      totalInAgorot += t.amount_agorot;
    } else {
      totalOutAgorot += t.amount_agorot;
      if (t.category === 'KHALEDI_PAYMENT') khalediPaymentsAgorot += t.amount_agorot;
      if (t.category === 'GUARD_SALARY') guardTotalPaidAgorot += t.amount_agorot;
      if (t.category === 'MAINTENANCE') maintenanceTotalPaidAgorot += t.amount_agorot;
    }
  }

  const currentCashBalanceAgorot =
    openingBalanceAgorot + totalInAgorot - totalOutAgorot;

  const khalediTotalBilledAgorot = closedCycles.reduce(
    (s, c) => s + (c.bill_amount_agorot ?? 0),
    0
  );
  const khalediTotalPaidAgorot = khalediOpeningPaidAgorot + khalediPaymentsAgorot;
  const khalediBalanceDueAgorot =
    khalediTotalBilledAgorot - khalediTotalPaidAgorot;
  const freeFundBalanceAgorot =
    currentCashBalanceAgorot - Math.max(0, khalediBalanceDueAgorot);

  return {
    openingBalanceAgorot,
    totalInAgorot,
    totalOutAgorot,
    currentCashBalanceAgorot,
    khalediTotalBilledAgorot,
    khalediOpeningPaidAgorot,
    khalediTotalPaidAgorot,
    khalediBalanceDueAgorot,
    freeFundBalanceAgorot,
    guardTotalPaidAgorot,
    maintenanceTotalPaidAgorot,
  };
}

export async function getKhalediStatement(): Promise<{
  rows: KhalediStatementRow[];
  totalBilledAgorot: number;
  totalPaidAgorot: number;
  balanceDueAgorot: number;
}> {
  const [settings, closedCycles, khalediTxs] = await Promise.all([
    getSettings(),
    db.cycles.where('status').equals('CLOSED').toArray(),
    db.fund_transactions
      .where('category')
      .equals('KHALEDI_PAYMENT')
      .toArray(),
  ]);

  const khalediOpeningPaid = settings.khaledi_opening_paid_agorot ?? 0;

  const rawItems: Array<{
    id: string;
    date: string;
    kind: 'CYCLE_BILL' | 'OPENING_PAID' | 'PAYMENT';
    description: string;
    grossAgorot?: number;
    discountKwhTenths?: number;
    billedAgorot: number;
    paidAgorot: number;
  }> = [];

  if (khalediOpeningPaid > 0) {
    rawItems.push({
      id: 'opening-paid',
      date: '1970-01-01T00:00:00.000Z',
      kind: 'OPENING_PAID',
      description: 'رصيد مدفوع سابقاً للخالدي (افتتاحي)',
      billedAgorot: 0,
      paidAgorot: khalediOpeningPaid,
    });
  }

  for (const c of closedCycles) {
    rawItems.push({
      id: `cycle-${c.id}`,
      date: c.end_date ?? c.closed_at ?? c.start_date,
      kind: 'CYCLE_BILL',
      description: `فاتورة ${c.title}`,
      grossAgorot: c.gross_bill_amount_agorot ?? undefined,
      discountKwhTenths: c.solar_discount_kwh_tenths ?? undefined,
      billedAgorot: c.bill_amount_agorot ?? 0,
      paidAgorot: 0,
    });
  }

  for (const t of khalediTxs) {
    rawItems.push({
      id: `tx-${t.id}`,
      date: t.transaction_date,
      kind: 'PAYMENT',
      description: t.notes || 'دفعة لمولدات الخالدي',
      billedAgorot: 0,
      paidAgorot: t.amount_agorot,
    });
  }

  rawItems.sort((a, b) => a.date.localeCompare(b.date));

  let running = 0;
  const rows: KhalediStatementRow[] = rawItems.map((item) => {
    running += item.billedAgorot - item.paidAgorot;
    return {
      ...item,
      runningBalanceAgorot: running,
    };
  });

  const totalBilledAgorot = closedCycles.reduce(
    (s, c) => s + (c.bill_amount_agorot ?? 0),
    0
  );
  const totalPaidAgorot =
    khalediOpeningPaid + khalediTxs.reduce((s, t) => s + t.amount_agorot, 0);

  return {
    rows,
    totalBilledAgorot,
    totalPaidAgorot,
    balanceDueAgorot: totalBilledAgorot - totalPaidAgorot,
  };
}

export async function updateFundOpeningSettings(input: {
  fund_opening_balance_agorot: number;
  khaledi_opening_paid_agorot: number;
}): Promise<void> {
  await updateSettings({
    fund_opening_balance_agorot: Math.max(0, input.fund_opening_balance_agorot),
    khaledi_opening_paid_agorot: Math.max(0, input.khaledi_opening_paid_agorot),
  });
}
