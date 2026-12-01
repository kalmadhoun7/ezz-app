import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  FileSpreadsheet,
  FileText,
  MessageCircle,
  Pencil,
  Share2,
  Trash2,
} from 'lucide-react';
import { Modal } from '../common/Modal';
import { NumericInput } from '../common/NumericInput';
import {
  addWaterPayment,
  buildWaterInvoiceMessage,
  deleteWaterPayment,
  getWaterCycleReport,
  getWaterPayments,
  getWaterResidentFinancialSummary,
  updateWaterPayment,
  type WaterCycleReportRow,
  type WaterResidentFinancialSummary,
} from '../../db/waterService';
import { exportHtmlPdfReport, exportXlsxWorkbook } from '../../utils/export';
import {
  formatCurrency,
  formatDateTimeAr,
  formatKwh,
  formatWaterCups,
  toDateTimeLocalValue,
} from '../../utils/format';
import { parseCurrencyToAgorot } from '../../utils/math';
import type {
  Settings,
  WaterCycle,
  WaterPayment,
  WaterResident,
} from '../../types/models';

interface WaterReportsTabProps {
  cycles: WaterCycle[];
  residents?: WaterResident[];
  settings: Settings;
}

export const WaterReportsTab: React.FC<WaterReportsTabProps> = ({
  cycles,
  residents = [],
  settings,
}) => {
  const [reportTab, setReportTab] = useState<'cycle' | 'statement'>('cycle');
  const [selectedCycleId, setSelectedCycleId] = useState<number>(
    () => cycles.find((c) => c.status === 'CLOSED')?.id ?? cycles[0]?.id ?? 0
  );
  const [cols, setCols] = useState(() => {
    try {
      const saved = localStorage.getItem('sml_water_report_cols_v1');
      if (saved) return JSON.parse(saved);
    } catch { /* ignore */ }
    return {
      showReadings: false,
      showConsumption: true,
      showUnitPrice: false,
      showWaterCost: settings.default_invoice_mode === 'DETAILED',
      showExternalElec: settings.default_invoice_mode === 'DETAILED',
      showFundFee: true,
      showDiscount: settings.show_discount_by_default,
      showPreviousBalance: settings.default_invoice_mode === 'DETAILED',
      showCycleSummary: false,
    };
  });
  const toggleCol = (key: keyof typeof cols) => {
    setCols((prev: typeof cols) => {
      const next = { ...prev, [key]: !prev[key] };
      try { localStorage.setItem('sml_water_report_cols_v1', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };
  const [stmtShowPayments, setStmtShowPayments] = useState(true);
  const [stmtShowNotes, setStmtShowNotes] = useState(true);
  const [stmtFromDate, setStmtFromDate] = useState('');
  const [stmtToDate, setStmtToDate] = useState('');
  const [rows, setRows] = useState<WaterCycleReportRow[]>([]);
  const [activeCycle, setActiveCycle] = useState<WaterCycle | undefined>();
  const [copiedId, setCopiedId] = useState<number | null>(null);

  // Statement & payments
  const [statementResidentId, setStatementResidentId] = useState<number>(
    residents[0]?.id ?? 0
  );
  const [statementSummary, setStatementSummary] =
    useState<WaterResidentFinancialSummary | null>(null);
  const [statementPayments, setStatementPayments] = useState<WaterPayment[]>([]);
  const [statementRefresh, setStatementRefresh] = useState(0);
  const [editingPayment, setEditingPayment] = useState<WaterPayment | null>(null);
  const [editPayAmtStr, setEditPayAmtStr] = useState('');
  const [editPayDateStr, setEditPayDateStr] = useState('');
  const [editPayNotes, setEditPayNotes] = useState('');
  const [payEditErr, setPayEditErr] = useState('');
  const [addPayOpen, setAddPayOpen] = useState(false);

  useEffect(() => {
    if (residents.length > 0 && !residents.some((r) => r.id === statementResidentId)) {
      setStatementResidentId(residents[0].id!);
    }
  }, [residents, statementResidentId]);

  useEffect(() => {
    if (reportTab !== 'statement' || !statementResidentId) return;
    Promise.all([
      getWaterResidentFinancialSummary(statementResidentId),
      getWaterPayments(statementResidentId),
    ]).then(([sum, pays]) => {
      setStatementSummary(sum);
      setStatementPayments(pays);
    });
  }, [reportTab, statementResidentId, statementRefresh]);

  useEffect(() => {
    if (cycles.length > 0 && !cycles.some((c) => c.id === selectedCycleId)) {
      setSelectedCycleId(
        cycles.find((c) => c.status === 'CLOSED')?.id ?? cycles[0].id!
      );
    }
  }, [cycles, selectedCycleId]);

  useEffect(() => {
    if (!selectedCycleId) return;
    getWaterCycleReport(selectedCycleId).then((res) => {
      setRows(res.rows);
      setActiveCycle(res.cycle);
    });
  }, [selectedCycleId]);

  const getMsg = (row: WaterCycleReportRow) => {
    if (!activeCycle) return '';
    return buildWaterInvoiceMessage({
      row,
      cycle: activeCycle,
      settings,
      options: {
        showReadings: cols.showReadings,
        showConsumption: cols.showConsumption,
        showExternalElec: cols.showExternalElec,
        showFundFee: cols.showFundFee,
        showDiscount: cols.showDiscount,
        showPreviousBalance: cols.showPreviousBalance,
      },
    });
  };

  const buildTable = () => {
    const headers = [
      'الساكن',
      ...(cols.showReadings ? ['القراءة السابقة (كوب)', 'القراءة الحالية (كوب)'] : []),
      ...(cols.showConsumption ? ['المياه (كوب)'] : []),
      ...(cols.showWaterCost ? [`تكلفة المياه (${settings.currency_symbol})`] : []),
      ...(cols.showExternalElec
        ? ['الكهرباء (ك.و)', `تكلفة الكهرباء (${settings.currency_symbol})`]
        : []),
      ...(cols.showFundFee ? [`صندوق العمارة (${settings.currency_symbol})`] : []),
      ...(cols.showDiscount ? [`الخصم (${settings.currency_symbol})`] : []),
      `المستحق (${settings.currency_symbol})`,
      ...(cols.showPreviousBalance ? [`الرصيد الموحد (${settings.currency_symbol})`] : []),
    ];

    const dataRows = rows.map((r) => [
      r.residentName,
      ...(cols.showReadings
        ? [
            formatWaterCups(r.prevReadingThousandths),
            formatWaterCups(r.currReadingThousandths),
          ]
        : []),
      ...(cols.showConsumption ? [formatWaterCups(r.cupsThousandths)] : []),
      ...(cols.showWaterCost ? [formatCurrency(r.waterAmountAgorot)] : []),
      ...(cols.showExternalElec
        ? [formatKwh(r.electricityKwhTenths), formatCurrency(r.electricityAmountAgorot)]
        : []),
      ...(cols.showFundFee ? [formatCurrency(r.fundFeeAgorot)] : []),
      ...(cols.showDiscount ? [formatCurrency(r.discountAgorot)] : []),
      formatCurrency(r.finalNetAmountAgorot),
      ...(cols.showPreviousBalance ? [formatCurrency(r.cumulativeBalanceAgorot)] : []),
    ]);

    const sumCups = rows.reduce((s, r) => s + r.cupsThousandths, 0);
    const sumWater = rows.reduce((s, r) => s + r.waterAmountAgorot, 0);
    const sumKwh = rows.reduce((s, r) => s + r.electricityKwhTenths, 0);
    const sumElec = rows.reduce((s, r) => s + r.electricityAmountAgorot, 0);
    const sumFund = rows.reduce((s, r) => s + r.fundFeeAgorot, 0);
    const sumDisc = rows.reduce((s, r) => s + r.discountAgorot, 0);
    const sumNet = rows.reduce((s, r) => s + r.finalNetAmountAgorot, 0);
    const sumBal = rows.reduce((s, r) => s + r.cumulativeBalanceAgorot, 0);

    const totalsRow = [
      'المجموع',
      ...(cols.showReadings ? ['—', '—'] : []),
      ...(cols.showConsumption ? [formatWaterCups(sumCups)] : []),
      ...(cols.showWaterCost ? [formatCurrency(sumWater)] : []),
      ...(cols.showExternalElec ? [formatKwh(sumKwh), formatCurrency(sumElec)] : []),
      ...(cols.showFundFee ? [formatCurrency(sumFund)] : []),
      ...(cols.showDiscount ? [formatCurrency(sumDisc)] : []),
      formatCurrency(sumNet),
      ...(cols.showPreviousBalance ? [formatCurrency(sumBal)] : []),
    ];

    return { headers, dataRows, totalsRow, sumCups, sumNet, sumFund };
  };

  const handleExportPdf = () => {
    const { headers, dataRows, totalsRow, sumCups, sumNet, sumFund } = buildTable();
    exportHtmlPdfReport({
      topTitle: 'تقرير مالي - عمارة الحرمين',
      title: `تقرير ${activeCycle?.title ?? 'دورة المياه'}`,
      meta: [
        ...(activeCycle && cols.showUnitPrice
          ? [
              {
                label: 'سعر الكوب',
                value: `${formatCurrency(activeCycle.price_per_cup_agorot)} ${
                  settings.currency_symbol
                }`,
              },
            ]
          : []),
        ...(cols.showConsumption
          ? [{ label: 'إجمالي الأكواب', value: `${formatWaterCups(sumCups)} كوب` }]
          : []),
        ...(cols.showFundFee && sumFund > 0
          ? [{ label: 'إجمالي صندوق العمارة', value: `${formatCurrency(sumFund)} ${settings.currency_symbol}` }]
          : []),
        ...(activeCycle && cols.showCycleSummary
          ? [
              {
                label: 'فاتورة العمارة المطلوبة',
                value: `${formatCurrency(activeCycle.total_required_bill_agorot ?? activeCycle.building_net_bill_agorot ?? 0)} ${settings.currency_symbol}`,
              },
            ]
          : []),
        {
          label: 'إجمالي المستحق',
          value: `${formatCurrency(sumNet)} ${settings.currency_symbol}`,
        },
      ],
      headers,
      rows: dataRows,
      totalsRow,
    });
  };

  const handleExportExcel = () => {
    const { headers, dataRows, totalsRow } = buildTable();
    const title = activeCycle?.title ?? 'دورة_المياه';
    exportXlsxWorkbook(
      [
        {
          name: 'فواتير المياه',
          title: `تقرير ${title}`,
          headers,
          rows: dataRows,
          totalsRow,
        },
      ],
      `تقرير_${title.replace(/[\\/:*?"<>|]/g, '_')}.xlsx`
    );
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-brand-secondary-200 bg-white p-1.5 shadow-2xs">
        <button
          type="button"
          onClick={() => setReportTab('cycle')}
          className={`min-h-[42px] rounded-xl text-xs font-bold transition ${
            reportTab === 'cycle'
              ? 'bg-brand-secondary-700 text-white shadow-xs'
              : 'text-slate-600 hover:bg-brand-secondary-50'
          }`}
        >
          تقرير الدورة
        </button>
        <button
          type="button"
          onClick={() => setReportTab('statement')}
          className={`min-h-[42px] rounded-xl text-xs font-bold transition ${
            reportTab === 'statement'
              ? 'bg-brand-secondary-700 text-white shadow-xs'
              : 'text-slate-600 hover:bg-brand-secondary-50'
          }`}
        >
          كشف حساب والدفعات
        </button>
      </div>

      {reportTab === 'cycle' && (
        <>
          {/* Flexible Checkboxes */}
          <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700">تخصيص تفاصيل التقرير والنسخ:</span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const next = {
                      showReadings: true,
                      showConsumption: true,
                      showUnitPrice: true,
                      showWaterCost: true,
                      showExternalElec: true,
                      showFundFee: true,
                      showDiscount: true,
                      showPreviousBalance: true,
                      showCycleSummary: true,
                    };
                    setCols(next);
                    try { localStorage.setItem('sml_water_report_cols_v1', JSON.stringify(next)); } catch { /* ignore */ }
                  }}
                  className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700"
                >
                  تحديد الكل
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = {
                      showReadings: false,
                      showConsumption: true,
                      showUnitPrice: false,
                      showWaterCost: false,
                      showExternalElec: true,
                      showFundFee: true,
                      showDiscount: false,
                      showPreviousBalance: false,
                      showCycleSummary: false,
                    };
                    setCols(next);
                    try { localStorage.setItem('sml_water_report_cols_v1', JSON.stringify(next)); } catch { /* ignore */ }
                  }}
                  className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700"
                >
                  مختصر
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {[
                { key: 'showReadings', label: 'القراءة السابقة والحالية' },
                { key: 'showConsumption', label: 'كمية الاستهلاك (كوب)' },
                { key: 'showUnitPrice', label: 'سعر الكوب' },
                { key: 'showWaterCost', label: 'تكلفة المياه' },
                { key: 'showExternalElec', label: 'الكهرباء الخارجية' },
                { key: 'showFundFee', label: 'صندوق العمارة' },
                { key: 'showDiscount', label: 'الخصم' },
                { key: 'showPreviousBalance', label: 'الرصيد التراكمي' },
                { key: 'showCycleSummary', label: 'ملخص مطابقة الدورة' },
              ].map((item) => (
                <label
                  key={item.key}
                  className="flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-2.5 py-2 text-xs font-semibold text-slate-700 transition has-[:checked]:border-brand-secondary-600 has-[:checked]:bg-brand-secondary-50 has-[:checked]:text-brand-secondary-900"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(cols[item.key as keyof typeof cols])}
                    onChange={() => toggleCol(item.key as keyof typeof cols)}
                    className="accent-brand-secondary-700"
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
          </div>

      <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3.5">
        <select
          value={selectedCycleId}
          onChange={(e) => setSelectedCycleId(Number(e.target.value))}
          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold"
        >
          {cycles.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title} ({c.status === 'OPEN' ? 'مفتوحة' : 'مغلقة'})
            </option>
          ))}
        </select>

        {rows.length > 0 && (
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={handleExportPdf}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand-secondary-700 text-xs font-bold text-white hover:bg-brand-secondary-800"
            >
              <FileText className="h-4 w-4" />
              <span>تصدير PDF</span>
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand-700 text-xs font-bold text-white hover:bg-brand-800"
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>تصدير Excel</span>
            </button>
          </div>
        )}
      </div>

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 text-center text-xs text-slate-500">
          لا توجد بيانات في هذه الدورة.
        </div>
      ) : (
        <div className="space-y-2">
          {rows.map((row) => {
            const waUrl = row.whatsappPhone
              ? `https://wa.me/${row.whatsappPhone.replace(/[^\d]/g, '')}?text=${encodeURIComponent(
                  getMsg(row)
                )}`
              : null;

            return (
              <div
                key={row.residentId}
                className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">
                      {row.residentName}
                    </h4>
                    {cols.showReadings && row.cupsThousandths > 0 && (
                      <p className="text-[11px] font-semibold tabular-nums text-slate-500">
                        القراءة: {formatWaterCups(row.prevReadingThousandths)} ←{' '}
                        {formatWaterCups(row.currReadingThousandths)}
                      </p>
                    )}
                    <p className="text-[11px] font-semibold tabular-nums text-slate-600">
                      {cols.showConsumption && row.cupsThousandths > 0
                        ? `مياه: ${formatWaterCups(row.cupsThousandths)} كوب`
                        : ''}
                      {cols.showWaterCost && row.waterAmountAgorot > 0
                        ? ` (${formatCurrency(row.waterAmountAgorot)} ${settings.currency_symbol})`
                        : ''}
                      {cols.showExternalElec && row.electricityAmountAgorot > 0
                        ? ` • كهرباء: ${formatKwh(row.electricityKwhTenths)} ك.و (${formatCurrency(
                            row.electricityAmountAgorot
                          )} ${settings.currency_symbol})`
                        : ''}
                      {cols.showFundFee && row.fundFeeAgorot > 0
                        ? ` • صندوق: ${formatCurrency(row.fundFeeAgorot)} ${settings.currency_symbol}`
                        : ''}
                      {cols.showDiscount && row.discountAgorot > 0
                        ? ` • خصم: -${formatCurrency(row.discountAgorot)} ${settings.currency_symbol}`
                        : ''}
                    </p>
                  </div>
                  <div className="text-left tabular-nums">
                    <p className="text-sm font-bold text-brand-secondary-800">
                      {formatCurrency(row.finalNetAmountAgorot)} {settings.currency_symbol}
                    </p>
                    {cols.showPreviousBalance && (
                      <p
                        className={`text-[11px] font-bold ${
                          row.cumulativeBalanceAgorot > 0
                            ? 'text-rose-600'
                            : 'text-brand-secondary-800'
                        }`}
                      >
                        الرصيد: {formatCurrency(row.cumulativeBalanceAgorot)}{' '}
                        {settings.currency_symbol}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex gap-2 border-t border-slate-100 pt-2">
                  {waUrl ? (
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand-700 px-3 text-xs font-bold text-white hover:bg-brand-800"
                    >
                      <MessageCircle className="h-4 w-4" />
                      <span>إرسال واتساب</span>
                    </a>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(getMsg(row));
                          setCopiedId(row.residentId);
                          setTimeout(() => setCopiedId(null), 2000);
                        }}
                        className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-bold text-slate-800"
                      >
                        {copiedId === row.residentId ? (
                          <>
                            <Check className="h-4 w-4 text-brand-secondary-700" />
                            <span>تم النسخ</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-4 w-4" />
                            <span>نسخ الفاتورة</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const text = getMsg(row);
                          if (navigator.share) {
                            await navigator.share({
                              title: `فاتورة ${row.residentName}`,
                              text,
                            });
                          } else {
                            await navigator.clipboard.writeText(text);
                          }
                        }}
                        className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-brand-secondary-700 px-3 text-xs font-bold text-white"
                      >
                        <Share2 className="h-4 w-4" />
                        <span>مشاركة</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
        </>
      )}

      {reportTab === 'statement' && (
        <div className="space-y-3">
          <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
            <select
              value={statementResidentId}
              onChange={(e) => setStatementResidentId(Number(e.target.value))}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-brand-900"
            >
              {residents.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setAddPayOpen(true);
                  setEditPayAmtStr('');
                  setEditPayDateStr(toDateTimeLocalValue());
                  setEditPayNotes('');
                  setPayEditErr('');
                }}
                className="flex min-h-[44px] items-center justify-center gap-1 rounded-xl bg-accent-400 px-3 text-xs font-extrabold text-brand-900 hover:bg-accent-300"
              >
                <span>+ تسجيل دفعة</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const resName =
                    residents.find((r) => r.id === statementResidentId)?.name ?? 'ساكن';
                  exportHtmlPdfReport({
                    topTitle: 'تقرير مالي - عمارة الحرمين',
                    title: `كشف حساب المياه — ${resName}`,
                    meta: statementSummary
                      ? [
                          {
                            label: 'إجمالي المستحق',
                            value: `${formatCurrency(statementSummary.closedDueAgorot)} ${
                              settings.currency_symbol
                            }`,
                          },
                          {
                            label: 'إجمالي الدفعات',
                            value: `${formatCurrency(statementSummary.totalPaidAgorot)} ${
                              settings.currency_symbol
                            }`,
                          },
                          {
                            label: 'الرصيد المتبقي',
                            value: `${formatCurrency(statementSummary.balanceDueAgorot)} ${
                              settings.currency_symbol
                            }`,
                          },
                        ]
                      : undefined,
                    headers: [
                      'التاريخ',
                      `المبلغ (${settings.currency_symbol})`,
                      ...(stmtShowNotes ? ['ملاحظات'] : []),
                    ],
                    rows: (stmtShowPayments ? statementPayments.filter((p) => {
                      if (stmtFromDate && p.payment_date < stmtFromDate) return false;
                      if (stmtToDate && p.payment_date > `${stmtToDate}T23:59:59`) return false;
                      return true;
                    }) : []).map((p) => [
                      formatDateTimeAr(p.payment_date),
                      formatCurrency(p.amount_agorot),
                      ...(stmtShowNotes ? [p.notes || '—'] : []),
                    ]),
                    totalsRow: [
                      'إجمالي الدفعات',
                      formatCurrency(statementSummary?.totalPaidAgorot ?? 0),
                      ...(stmtShowNotes ? [''] : []),
                    ],
                  });
                }}
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-brand-700 px-3.5 text-xs font-bold text-white hover:bg-brand-800"
              >
                <FileText className="h-4 w-4" />
                <span>تصدير PDF</span>
              </button>
            </div>
          </div>

          {statementSummary && (
            <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3">
              <div className="flex flex-wrap gap-3 text-xs font-semibold text-slate-700">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={stmtShowPayments}
                    onChange={(e) => setStmtShowPayments(e.target.checked)}
                  />
                  <span>إظهار سجل الدفعات</span>
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={stmtShowNotes}
                    onChange={(e) => setStmtShowNotes(e.target.checked)}
                  />
                  <span>إظهار الملاحظات</span>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  value={stmtFromDate}
                  onChange={(e) => setStmtFromDate(e.target.value)}
                  className="min-h-10 rounded-xl border border-slate-300 px-2 text-xs font-semibold"
                  aria-label="من تاريخ"
                />
                <input
                  type="date"
                  value={stmtToDate}
                  onChange={(e) => setStmtToDate(e.target.value)}
                  className="min-h-10 rounded-xl border border-slate-300 px-2 text-xs font-semibold"
                  aria-label="إلى تاريخ"
                />
              </div>
            </div>
          )}

          {statementSummary && (
            <div className="grid grid-cols-3 gap-2 rounded-2xl border border-slate-200 bg-white p-3.5 text-center tabular-nums">
              <div>
                <p className="text-[11px] text-slate-500">إجمالي المستحق</p>
                <p className="text-sm font-bold text-slate-900">
                  {formatCurrency(statementSummary.closedDueAgorot)}{' '}
                  {settings.currency_symbol}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">إجمالي الدفعات</p>
                <p className="text-sm font-bold text-brand-secondary-900">
                  {formatCurrency(statementSummary.totalPaidAgorot)}{' '}
                  {settings.currency_symbol}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">الرصيد المتبقي</p>
                <p
                  className={`text-sm font-bold ${
                    statementSummary.balanceDueAgorot > 0
                      ? 'text-rose-600'
                      : 'text-brand-secondary-800'
                  }`}
                >
                  {formatCurrency(statementSummary.balanceDueAgorot)}{' '}
                  {settings.currency_symbol}
                </p>
              </div>
            </div>
          )}

          {stmtShowPayments && (
          <div className="space-y-2">
            <h4 className="text-xs font-bold text-slate-700">
              سجل الدفعات الموحدة ({statementPayments.length})
            </h4>
            {statementPayments.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 text-center text-xs text-slate-500">
                لا توجد دفعات مسجلة لهذا الساكن.
              </div>
            ) : (
              statementPayments.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3.5"
                >
                  <div>
                    <p className="text-sm font-bold tabular-nums text-brand-secondary-900">
                      {formatCurrency(p.amount_agorot)} {settings.currency_symbol}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {formatDateTimeAr(p.payment_date)}
                      {p.notes ? ` • ${p.notes}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="تعديل الدفعة"
                      onClick={() => {
                        setEditingPayment(p);
                        setEditPayAmtStr(formatCurrency(p.amount_agorot));
                        setEditPayDateStr(toDateTimeLocalValue(p.payment_date));
                        setEditPayNotes(p.notes ?? '');
                        setPayEditErr('');
                      }}
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="حذف الدفعة"
                      onClick={async () => {
                        if (!p.id) return;
                        if (!window.confirm('هل تريد حذف هذه الدفعة؟')) return;
                        await deleteWaterPayment(p.id);
                        setStatementRefresh((t) => t + 1);
                      }}
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-rose-500 hover:bg-rose-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
          )}
        </div>
      )}

      <Modal
        open={addPayOpen || !!editingPayment}
        onClose={() => {
          setAddPayOpen(false);
          setEditingPayment(null);
        }}
        title={editingPayment ? 'تعديل الدفعة' : 'تسجيل دفعة موحدة جديدة'}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setPayEditErr('');
            const ag = parseCurrencyToAgorot(editPayAmtStr);
            if (!ag || ag <= 0) {
              setPayEditErr('يرجى إدخال مبلغ صحيح أكبر من صفر');
              return;
            }
            try {
              if (editingPayment?.id) {
                await updateWaterPayment(editingPayment.id, {
                  amount_agorot: ag,
                  payment_date: new Date(editPayDateStr).toISOString(),
                  notes: editPayNotes,
                });
                setEditingPayment(null);
              } else if (statementResidentId) {
                await addWaterPayment({
                  resident_id: statementResidentId,
                  water_cycle_id: null,
                  amount_agorot: ag,
                  payment_date: new Date(editPayDateStr).toISOString(),
                  notes: editPayNotes,
                });
                setAddPayOpen(false);
              }
              setStatementRefresh((t) => t + 1);
            } catch (err) {
              setPayEditErr(err instanceof Error ? err.message : 'تعذر حفظ الدفعة');
            }
          }}
          className="space-y-3"
        >
          <NumericInput
            label={`المبلغ (${settings.currency_symbol})`}
            maxDecimals={2}
            value={editPayAmtStr}
            onChange={setEditPayAmtStr}
          />
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">
              تاريخ الدفعة:
            </label>
            <input
              type="datetime-local"
              value={editPayDateStr}
              onChange={(e) => setEditPayDateStr(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm font-semibold"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">
              ملاحظات:
            </label>
            <input
              type="text"
              value={editPayNotes}
              onChange={(e) => setEditPayNotes(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>
          {payEditErr && (
            <p className="rounded-xl bg-rose-50 p-2.5 text-xs font-bold text-rose-700">
              {payEditErr}
            </p>
          )}
          <button
            type="submit"
            className="min-h-[44px] w-full rounded-xl bg-brand-secondary-700 px-4 text-sm font-bold text-white hover:bg-brand-secondary-800"
          >
            حفظ تعديل الدفعة
          </button>
        </form>
      </Modal>
    </div>
  );
};
