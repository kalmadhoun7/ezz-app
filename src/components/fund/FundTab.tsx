import React, { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  FileSpreadsheet,
  FileText,
  Plus,
  Settings2,
  Trash2,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { Modal } from '../common/Modal';
import { NumericInput } from '../common/NumericInput';
import { InlineFeedback } from '../common/InlineFeedback';
import {
  addFundTransaction,
  deleteFundTransaction,
  getAllFundTransactions,
  getFundSummary,
  getKhalediStatement,
  updateFundOpeningSettings,
  type FundSummary,
  type KhalediStatementRow,
} from '../../db/fundService';
import { exportHtmlPdfReport, exportXlsxWorkbook } from '../../utils/export';
import { formatCurrency, formatDateTimeAr, toDateTimeLocalValue } from '../../utils/format';
import { parseCurrencyToAgorot } from '../../utils/math';
import type {
  FundTransaction,
  FundTransactionCategory,
  Settings,
} from '../../types/models';

interface FundTabProps {
  settings: Settings;
}

const CATEGORY_LABELS: Record<FundTransactionCategory, string> = {
  OPENING_BALANCE: 'رصيد افتتاحي',
  RESIDENT_PAYMENT: 'تحصيل من مشترك',
  KHALEDI_PAYMENT: 'دفعة لمولدات الخالدي',
  GUARD_SALARY: 'راتب / سلفة الحارس',
  MAINTENANCE: 'صيانة',
  SERVICES: 'خدمات عمارة',
  OTHER_IN: 'إيراد إضافي',
  OTHER_OUT: 'مصروف آخر',
};

export const FundTab: React.FC<FundTabProps> = ({ settings }) => {
  const [subTab, setSubTab] = useState<'transactions' | 'khaledi' | 'guard'>('transactions');
  const [summary, setSummary] = useState<FundSummary | null>(null);
  const [transactions, setTransactions] = useState<FundTransaction[]>([]);
  const [khalediRows, setKhalediRows] = useState<KhalediStatementRow[]>([]);
  const [refreshTick, setRefreshTick] = useState(0);
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | FundTransactionCategory>('ALL');

  // Add transaction modal
  const [modalMode, setModalMode] = useState<'KHALEDI' | 'EXPENSE' | 'INCOME' | null>(null);
  const [txCategory, setTxCategory] = useState<FundTransactionCategory>('GUARD_SALARY');
  const [txAmountStr, setTxAmountStr] = useState('');
  const [txDateStr, setTxDateStr] = useState(() => toDateTimeLocalValue());
  const [txNotes, setTxNotes] = useState('');
  const [txError, setTxError] = useState('');
  const [saving, setSaving] = useState(false);

  // Opening settings modal
  const [openingModalOpen, setOpeningModalOpen] = useState(false);
  const [openingFundStr, setOpeningFundStr] = useState('');
  const [openingKhalediPaidStr, setOpeningKhalediPaidStr] = useState('');
  const [openingErr, setOpeningErr] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([getFundSummary(), getAllFundTransactions(), getKhalediStatement()]).then(
      ([sum, txs, kh]) => {
        if (!active) return;
        setSummary(sum);
        setTransactions(txs);
        setKhalediRows(kh.rows);
      }
    );
    return () => {
      active = false;
    };
  }, [refreshTick, settings.fund_opening_balance_agorot, settings.khaledi_opening_paid_agorot]);

  const filteredTransactions = useMemo(() => {
    if (subTab === 'guard') {
      return transactions.filter(
        (t) =>
          t.category === 'GUARD_SALARY' ||
          t.category === 'MAINTENANCE' ||
          t.category === 'SERVICES' ||
          t.category === 'OTHER_OUT'
      );
    }
    if (categoryFilter === 'ALL') return transactions;
    return transactions.filter((t) => t.category === categoryFilter);
  }, [transactions, subTab, categoryFilter]);

  const openModal = (mode: 'KHALEDI' | 'EXPENSE' | 'INCOME') => {
    setModalMode(mode);
    setTxAmountStr('');
    setTxDateStr(toDateTimeLocalValue());
    setTxNotes('');
    setTxError('');
    if (mode === 'KHALEDI') setTxCategory('KHALEDI_PAYMENT');
    else if (mode === 'INCOME') setTxCategory('OTHER_IN');
    else setTxCategory('GUARD_SALARY');
  };

  const handleSaveTx = async (e: React.FormEvent) => {
    e.preventDefault();
    setTxError('');
    const ag = parseCurrencyToAgorot(txAmountStr);
    if (!ag || ag <= 0) {
      setTxError('يرجى إدخال مبلغ صحيح أكبر من صفر');
      return;
    }
    setSaving(true);
    try {
      await addFundTransaction({
        type: modalMode === 'INCOME' ? 'IN' : 'OUT',
        category: txCategory,
        amount_agorot: ag,
        transaction_date: new Date(txDateStr).toISOString(),
        notes: txNotes,
      });
      setModalMode(null);
      setRefreshTick((t) => t + 1);
    } catch (err) {
      setTxError(err instanceof Error ? err.message : 'تعذر حفظ الحركة');
    } finally {
      setSaving(false);
    }
  };

  const handleExportFundPdf = () => {
    if (subTab === 'khaledi') {
      exportHtmlPdfReport({
        topTitle: 'تقرير مالي - عمارة الحرمين',
        title: 'كشف حساب مولدات الخالدي',
        meta: summary
          ? [
              {
                label: 'إجمالي الفواتير',
                value: `${formatCurrency(summary.khalediTotalBilledAgorot)} ${settings.currency_symbol}`,
              },
              {
                label: 'إجمالي المدفوع',
                value: `${formatCurrency(summary.khalediTotalPaidAgorot)} ${settings.currency_symbol}`,
              },
              {
                label: 'المتبقي للخالدي',
                value: `${formatCurrency(summary.khalediBalanceDueAgorot)} ${settings.currency_symbol}`,
              },
            ]
          : undefined,
        headers: ['التاريخ', 'البيان', 'الفاتورة', 'المدفوع', 'الرصيد المتبقي'],
        rows: khalediRows.map((r) => [
          r.kind === 'OPENING_PAID' ? 'افتتاحي' : formatDateTimeAr(r.date),
          r.description,
          r.billedAgorot > 0 ? formatCurrency(r.billedAgorot) : '—',
          r.paidAgorot > 0 ? formatCurrency(r.paidAgorot) : '—',
          formatCurrency(r.runningBalanceAgorot),
        ]),
        totalsRow: summary
          ? [
              'المجموع',
              '',
              formatCurrency(summary.khalediTotalBilledAgorot),
              formatCurrency(summary.khalediTotalPaidAgorot),
              formatCurrency(summary.khalediBalanceDueAgorot),
            ]
          : undefined,
      });
      return;
    }

    const title =
      subTab === 'guard' ? 'تقرير مصروفات الحارس والصيانة' : 'تقرير حركات صندوق العمارة';
    exportHtmlPdfReport({
      topTitle: 'تقرير مالي - عمارة الحرمين',
      title,
      meta: summary
        ? [
            {
              label: 'الرصيد الفعلي بالصندوق',
              value: `${formatCurrency(summary.currentCashBalanceAgorot)} ${settings.currency_symbol}`,
            },
            {
              label: 'المتبقي للخالدي',
              value: `${formatCurrency(summary.khalediBalanceDueAgorot)} ${settings.currency_symbol}`,
            },
            {
              label: 'الرصيد الحر للعمارة',
              value: `${formatCurrency(summary.freeFundBalanceAgorot)} ${settings.currency_symbol}`,
            },
          ]
        : undefined,
      headers: ['التاريخ', 'النوع', 'الفئة', `المبلغ (${settings.currency_symbol})`, 'ملاحظات'],
      rows: filteredTransactions.map((t) => [
        formatDateTimeAr(t.transaction_date),
        t.type === 'IN' ? 'قبض (+)' : 'صرف (-)',
        CATEGORY_LABELS[t.category] ?? t.category,
        formatCurrency(t.amount_agorot),
        t.notes || '—',
      ]),
    });
  };

  const handleExportFundExcel = () => {
    if (subTab === 'khaledi') {
      exportXlsxWorkbook(
        [
          {
            name: 'حساب الخالدي',
            title: 'كشف حساب مولدات الخالدي',
            headers: ['التاريخ', 'البيان', 'الفاتورة', 'المدفوع', 'الرصيد'],
            rows: khalediRows.map((r) => [
              r.kind === 'OPENING_PAID' ? 'افتتاحي' : formatDateTimeAr(r.date),
              r.description,
              r.billedAgorot > 0 ? formatCurrency(r.billedAgorot) : '0.00',
              r.paidAgorot > 0 ? formatCurrency(r.paidAgorot) : '0.00',
              formatCurrency(r.runningBalanceAgorot),
            ]),
          },
        ],
        'كشف_حساب_الخالدي.xlsx'
      );
      return;
    }

    exportXlsxWorkbook(
      [
        {
          name: 'حركات الصندوق',
          title: 'سجل حركات صندوق عمارة الحرمين',
          headers: ['التاريخ', 'النوع', 'الفئة', `المبلغ (${settings.currency_symbol})`, 'ملاحظات'],
          rows: filteredTransactions.map((t) => [
            formatDateTimeAr(t.transaction_date),
            t.type === 'IN' ? 'قبض' : 'صرف',
            CATEGORY_LABELS[t.category] ?? t.category,
            formatCurrency(t.amount_agorot),
            t.notes || '',
          ]),
        },
      ],
      'صندوق_عمارة_الحرمين.xlsx'
    );
  };

  return (
    <div className="space-y-4 pb-4" dir="rtl">
      <header className="flex items-end justify-between gap-3 px-1 pt-1">
        <div>
          <p className="text-xs font-bold text-brand-600">الإدارة المالية</p>
          <h1 className="mt-0.5 text-2xl font-extrabold tracking-tight text-brand-900">
            صندوق العمارة
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            متابعة الرصيد النقدي، حساب مولدات الخالدي، والحارس والصيانة.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setOpeningFundStr(
              formatCurrency(settings.fund_opening_balance_agorot ?? 0)
            );
            setOpeningKhalediPaidStr(
              formatCurrency(settings.khaledi_opening_paid_agorot ?? 0)
            );
            setOpeningErr('');
            setOpeningModalOpen(true);
          }}
          className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 shadow-xs"
        >
          <Settings2 className="h-4 w-4" />
          <span>الافتتاحي</span>
        </button>
      </header>

      {summary && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="rounded-3xl bg-brand-700 p-4 text-white shadow-sm">
              <p className="flex items-center gap-1.5 text-xs text-white/75">
                <Wallet className="h-4 w-4" />
                <span>الرصيد الفعلي بالصندوق</span>
              </p>
              <p className="mt-1.5 text-2xl font-extrabold tabular-nums">
                {formatCurrency(summary.currentCashBalanceAgorot)} {settings.currency_symbol}
              </p>
            </div>
            <div className="rounded-3xl border border-rose-200 bg-rose-50 p-4 shadow-sm">
              <p className="text-xs font-bold text-rose-800">المتبقي لمولدات الخالدي</p>
              <p className="mt-1.5 text-2xl font-extrabold tabular-nums text-rose-900">
                {formatCurrency(summary.khalediBalanceDueAgorot)} {settings.currency_symbol}
              </p>
              <p className="mt-1 text-[11px] text-rose-700 tabular-nums">
                الفواتير: {formatCurrency(summary.khalediTotalBilledAgorot)} · المدفوع:{' '}
                {formatCurrency(summary.khalediTotalPaidAgorot)}
              </p>
            </div>
            <div className="rounded-3xl border border-brand-secondary-200 bg-brand-secondary-50 p-4 shadow-sm">
              <p className="text-xs font-bold text-brand-secondary-800">الرصيد الحر للعمارة</p>
              <p
                className={`mt-1.5 text-2xl font-extrabold tabular-nums ${
                  summary.freeFundBalanceAgorot < 0
                    ? 'text-rose-700'
                    : 'text-brand-secondary-900'
                }`}
              >
                {formatCurrency(summary.freeFundBalanceAgorot)} {settings.currency_symbol}
              </p>
              <p className="mt-1 text-[11px] text-slate-600 tabular-nums">
                الحارس: {formatCurrency(summary.guardTotalPaidAgorot)} · الصيانة:{' '}
                {formatCurrency(summary.maintenanceTotalPaidAgorot)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => openModal('KHALEDI')}
              className="flex min-h-11 items-center justify-center gap-1 rounded-xl bg-accent-400 px-2 text-xs font-extrabold text-brand-900 shadow-xs hover:bg-accent-300"
            >
              <Banknote className="h-4 w-4 shrink-0" />
              <span>دفع للخالدي</span>
            </button>
            <button
              type="button"
              onClick={() => openModal('EXPENSE')}
              className="flex min-h-11 items-center justify-center gap-1 rounded-xl bg-rose-700 px-2 text-xs font-bold text-white hover:bg-rose-800"
            >
              <TrendingDown className="h-4 w-4 shrink-0" />
              <span>تسجيل مصروف</span>
            </button>
            <button
              type="button"
              onClick={() => openModal('INCOME')}
              className="flex min-h-11 items-center justify-center gap-1 rounded-xl bg-brand-secondary-700 px-2 text-xs font-bold text-white hover:bg-brand-secondary-800"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span>إيراد إضافي</span>
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-brand-secondary-100/80 p-1.5">
        <button
          type="button"
          onClick={() => setSubTab('transactions')}
          className={`min-h-10 rounded-xl text-xs font-bold ${
            subTab === 'transactions' ? 'bg-white text-brand-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          حركات الصندوق
        </button>
        <button
          type="button"
          onClick={() => setSubTab('khaledi')}
          className={`min-h-10 rounded-xl text-xs font-bold ${
            subTab === 'khaledi' ? 'bg-white text-brand-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          حساب الخالدي
        </button>
        <button
          type="button"
          onClick={() => setSubTab('guard')}
          className={`min-h-10 rounded-xl text-xs font-bold ${
            subTab === 'guard' ? 'bg-white text-brand-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          الحارس والصيانة
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3">
        {subTab === 'transactions' ? (
          <select
            value={categoryFilter}
            onChange={(e) =>
              setCategoryFilter(e.target.value as 'ALL' | FundTransactionCategory)
            }
            className="min-h-10 flex-1 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold"
          >
            <option value="ALL">جميع الحركات</option>
            {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        ) : (
          <span className="text-xs font-bold text-slate-700">
            {subTab === 'khaledi'
              ? `سجل مولدات الخالدي (${khalediRows.length})`
              : `مصروفات الحارس والصيانة (${filteredTransactions.length})`}
          </span>
        )}
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={handleExportFundPdf}
            className="flex min-h-10 items-center gap-1 rounded-xl bg-rose-700 px-3 text-xs font-bold text-white"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>PDF</span>
          </button>
          <button
            type="button"
            onClick={handleExportFundExcel}
            className="flex min-h-10 items-center gap-1 rounded-xl bg-brand-700 px-3 text-xs font-bold text-white"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>Excel</span>
          </button>
        </div>
      </div>

      {subTab === 'khaledi' ? (
        <div className="space-y-2">
          {khalediRows.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 text-center text-xs text-slate-500">
              لا توجد فواتير أو دفعات مسجلة لمولدات الخالدي بعد.
            </div>
          ) : (
            khalediRows.map((row) => (
              <div
                key={row.id}
                className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-bold text-slate-900">{row.description}</p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {row.kind === 'OPENING_PAID' ? 'رصيد سابق' : formatDateTimeAr(row.date)}
                    {row.discountKwhTenths ? ` · خصم سولار ${row.discountKwhTenths / 10} kwh` : ''}
                  </p>
                </div>
                <div className="shrink-0 text-left tabular-nums">
                  {row.billedAgorot > 0 ? (
                    <p className="font-bold text-rose-700">
                      +{formatCurrency(row.billedAgorot)} {settings.currency_symbol}
                    </p>
                  ) : (
                    <p className="font-bold text-emerald-700">
                      -{formatCurrency(row.paidAgorot)} {settings.currency_symbol}
                    </p>
                  )}
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    المتبقي: {formatCurrency(row.runningBalanceAgorot)}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {filteredTransactions.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 text-center text-xs text-slate-500">
              لا توجد حركات مسجلة في هذا التصنيف.
            </div>
          ) : (
            filteredTransactions.map((t) => (
              <div
                key={t.id}
                className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3.5 text-xs"
              >
                <div className="flex min-w-0 items-start gap-2.5">
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                      t.type === 'IN'
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-rose-50 text-rose-700'
                    }`}
                  >
                    {t.type === 'IN' ? (
                      <TrendingUp className="h-4 w-4" />
                    ) : (
                      <TrendingDown className="h-4 w-4" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900">
                      {CATEGORY_LABELS[t.category] ?? t.category}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {formatDateTimeAr(t.transaction_date)}
                    </p>
                    {t.notes && <p className="mt-0.5 text-[11px] text-slate-600">{t.notes}</p>}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span
                    className={`text-sm font-extrabold tabular-nums ${
                      t.type === 'IN' ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {t.type === 'IN' ? '+' : '-'}
                    {formatCurrency(t.amount_agorot)} {settings.currency_symbol}
                  </span>
                  {!t.linked_payment_id && (
                    <button
                      type="button"
                      aria-label="حذف الحركة"
                      onClick={async () => {
                        if (!t.id || !window.confirm('هل تريد حذف هذه الحركة من الصندوق؟')) return;
                        await deleteFundTransaction(t.id);
                        setRefreshTick((v) => v + 1);
                      }}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-rose-500 hover:bg-rose-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      <Modal
        open={modalMode !== null}
        onClose={() => setModalMode(null)}
        title={
          modalMode === 'KHALEDI'
            ? 'تسجيل دفعة لمولدات الخالدي'
            : modalMode === 'INCOME'
            ? 'تسجيل إيراد إضافي للصندوق'
            : 'تسجيل مصروف من الصندوق'
        }
      >
        <form onSubmit={handleSaveTx} className="space-y-3">
          {modalMode === 'EXPENSE' && (
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">الفئة</label>
              <select
                value={txCategory}
                onChange={(e) => setTxCategory(e.target.value as FundTransactionCategory)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold"
              >
                <option value="GUARD_SALARY">راتب / سلفة الحارس</option>
                <option value="MAINTENANCE">صيانة (غاطس / عمارة)</option>
                <option value="SERVICES">خدمات عمارة (نظافة / كهرباء درج)</option>
                <option value="OTHER_OUT">مصروف آخر</option>
              </select>
            </div>
          )}
          <NumericInput
            label={`المبلغ (${settings.currency_symbol})`}
            maxDecimals={2}
            value={txAmountStr}
            onChange={setTxAmountStr}
            placeholder="0.00"
            autoFocus
          />
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">التاريخ والوقت</label>
            <input
              type="datetime-local"
              value={txDateStr}
              onChange={(e) => setTxDateStr(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm font-semibold"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">ملاحظات</label>
            <input
              type="text"
              value={txNotes}
              onChange={(e) => setTxNotes(e.target.value)}
              placeholder="تفاصيل إضافية..."
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>
          {txError && <InlineFeedback tone="error" message={txError} />}
          <button
            type="submit"
            disabled={saving}
            className="min-h-[46px] w-full rounded-xl bg-brand-700 px-4 text-sm font-bold text-white hover:bg-brand-800 disabled:opacity-50"
          >
            {saving ? 'جارٍ الحفظ...' : 'حفظ الحركة'}
          </button>
        </form>
      </Modal>

      <Modal
        open={openingModalOpen}
        onClose={() => setOpeningModalOpen(false)}
        title="إعدادات الرصيد الافتتاحي للصندوق والخلدي"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setOpeningErr('');
            const fundAg = parseCurrencyToAgorot(openingFundStr) ?? 0;
            const khPaidAg = parseCurrencyToAgorot(openingKhalediPaidStr) ?? 0;
            try {
              await updateFundOpeningSettings({
                fund_opening_balance_agorot: fundAg,
                khaledi_opening_paid_agorot: khPaidAg,
              });
              setOpeningModalOpen(false);
              setRefreshTick((t) => t + 1);
            } catch (err) {
              setOpeningErr(err instanceof Error ? err.message : 'تعذر حفظ الإعدادات');
            }
          }}
          className="space-y-3"
        >
          <p className="text-xs leading-relaxed text-slate-600">
            أدخل الرصيد النقدي الموجود فعلياً في الصندوق عند بدء التتبع، وإجمالي ما سُدّد للخالدي عن الدورات السابقة المغلقة.
          </p>
          <NumericInput
            label={`الرصيد النقدي الافتتاحي للصندوق (${settings.currency_symbol})`}
            maxDecimals={2}
            value={openingFundStr}
            onChange={setOpeningFundStr}
          />
          <NumericInput
            label={`إجمالي المدفوع سابقاً لمولدات الخالدي (${settings.currency_symbol})`}
            maxDecimals={2}
            value={openingKhalediPaidStr}
            onChange={setOpeningKhalediPaidStr}
          />
          {openingErr && <InlineFeedback tone="error" message={openingErr} />}
          <button
            type="submit"
            className="min-h-[46px] w-full rounded-xl bg-brand-700 px-4 text-sm font-bold text-white"
          >
            حفظ الرصيد الافتتاحي
          </button>
        </form>
      </Modal>
    </div>
  );
};
