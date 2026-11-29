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
  const [selectedCycleId, setSelectedCycleId] = useState<number>(cycles[0]?.id ?? 0);
  const [invoiceMode, setInvoiceMode] = useState<'COMPACT' | 'DETAILED'>(
    settings.default_invoice_mode
  );
  const [showDiscount, setShowDiscount] = useState(settings.show_discount_by_default);
  const [showReadings, setShowReadings] = useState(false);
  const [showExternalElec, setShowExternalElec] = useState(false);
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
      setSelectedCycleId(cycles[0].id!);
    }
  }, [cycles, selectedCycleId]);

  useEffect(() => {
    if (!selectedCycleId) return;
    getWaterCycleReport(selectedCycleId).then((res) => {
      setRows(res.rows);
      setActiveCycle(res.cycle);
    });
  }, [selectedCycleId]);

  const isDetailed = invoiceMode === 'DETAILED';
  const includeExternalElec = isDetailed || showExternalElec;

  const getMsg = (row: WaterCycleReportRow) => {
    if (!activeCycle) return '';
    return buildWaterInvoiceMessage({
      row,
      cycle: activeCycle,
      settings,
      mode: invoiceMode,
      showDiscount,
      showReadings,
      showExternalElec,
    });
  };

  const buildTable = () => {
    const headers = [
      'الساكن',
      ...(showReadings ? ['القراءة السابقة (كوب)', 'القراءة الحالية (كوب)'] : []),
      'المياه (كوب)',
      ...(isDetailed ? [`تكلفة المياه (${settings.currency_symbol})`] : []),
      ...(includeExternalElec
        ? ['الكهرباء (ك.و)', `تكلفة الكهرباء (${settings.currency_symbol})`]
        : []),
      ...(isDetailed && showDiscount ? [`الخصم (${settings.currency_symbol})`] : []),
      `المستحق (${settings.currency_symbol})`,
      ...(isDetailed ? [`الرصيد الموحد (${settings.currency_symbol})`] : []),
    ];

    const dataRows = rows.map((r) => [
      r.residentName,
      ...(showReadings
        ? [
            formatWaterCups(r.prevReadingThousandths),
            formatWaterCups(r.currReadingThousandths),
          ]
        : []),
      formatWaterCups(r.cupsThousandths),
      ...(isDetailed ? [formatCurrency(r.waterAmountAgorot)] : []),
      ...(includeExternalElec
        ? [formatKwh(r.electricityKwhTenths), formatCurrency(r.electricityAmountAgorot)]
        : []),
      ...(isDetailed && showDiscount ? [formatCurrency(r.discountAgorot)] : []),
      formatCurrency(r.finalNetAmountAgorot),
      ...(isDetailed ? [formatCurrency(r.cumulativeBalanceAgorot)] : []),
    ]);

    const sumCups = rows.reduce((s, r) => s + r.cupsThousandths, 0);
    const sumWater = rows.reduce((s, r) => s + r.waterAmountAgorot, 0);
    const sumKwh = rows.reduce((s, r) => s + r.electricityKwhTenths, 0);
    const sumElec = rows.reduce((s, r) => s + r.electricityAmountAgorot, 0);
    const sumDisc = rows.reduce((s, r) => s + r.discountAgorot, 0);
    const sumNet = rows.reduce((s, r) => s + r.finalNetAmountAgorot, 0);
    const sumBal = rows.reduce((s, r) => s + r.cumulativeBalanceAgorot, 0);

    const totalsRow = [
      'المجموع',
      ...(showReadings ? ['—', '—'] : []),
      formatWaterCups(sumCups),
      ...(isDetailed ? [formatCurrency(sumWater)] : []),
      ...(includeExternalElec ? [formatKwh(sumKwh), formatCurrency(sumElec)] : []),
      ...(isDetailed && showDiscount ? [formatCurrency(sumDisc)] : []),
      formatCurrency(sumNet),
      ...(isDetailed ? [formatCurrency(sumBal)] : []),
    ];

    return { headers, dataRows, totalsRow, sumCups, sumNet };
  };

  const handleExportPdf = () => {
    const { headers, dataRows, totalsRow, sumCups, sumNet } = buildTable();
    exportHtmlPdfReport({
      topTitle: 'تقرير مالي - عمارة الحرمين',
      title: `تقرير ${activeCycle?.title ?? 'دورة المياه'}`,
      meta: [
        ...(activeCycle && isDetailed
          ? [
              {
                label: 'سعر الكوب',
                value: `${formatCurrency(activeCycle.price_per_cup_agorot)} ${
                  settings.currency_symbol
                }`,
              },
              { label: 'إجمالي الأكواب', value: `${formatWaterCups(sumCups)} كوب` },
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
      <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-brand-secondary-100/80 p-1.5">
        <button
          type="button"
          onClick={() => setReportTab('cycle')}
          className={`min-h-[44px] rounded-xl text-xs font-bold transition ${
            reportTab === 'cycle' ? 'bg-white text-brand-secondary-800 shadow-xs' : 'text-slate-600'
          }`}
        >
          تقرير الدورة
        </button>
        <button
          type="button"
          onClick={() => setReportTab('statement')}
          className={`min-h-[44px] rounded-xl text-xs font-bold transition ${
            reportTab === 'statement'
              ? 'bg-white text-brand-secondary-800 shadow-xs'
              : 'text-slate-600'
          }`}
        >
          كشف حساب والدفعات
        </button>
      </div>

      {reportTab === 'cycle' && (
        <>
          {/* Mode toggle */}
      <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-slate-700">نمط الفاتورة:</span>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setInvoiceMode('COMPACT')}
              className={`min-h-[38px] rounded-lg px-3 text-xs font-bold ${
                invoiceMode === 'COMPACT'
                  ? 'bg-brand-secondary-700 text-white'
                  : 'bg-slate-100 text-slate-700'
              }`}
            >
              مختصر (الأكواب والمبلغ)
            </button>
            <button
              type="button"
              onClick={() => setInvoiceMode('DETAILED')}
              className={`min-h-[38px] rounded-lg px-3 text-xs font-bold ${
                invoiceMode === 'DETAILED'
                  ? 'bg-brand-secondary-700 text-white'
                  : 'bg-slate-100 text-slate-700'
              }`}
            >
              تفصيلي
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={() => setShowReadings((v) => !v)}
            className={`min-h-[36px] rounded-lg border px-3 text-xs font-bold transition ${
              showReadings
                ? 'border-brand-secondary-700 bg-brand-secondary-50 text-brand-secondary-900'
                : 'border-slate-200 bg-slate-50 text-slate-700'
            }`}
          >
            {showReadings
              ? '✓ إظهار القراءة السابقة والحالية'
              : 'إظهار القراءة السابقة والحالية'}
          </button>

          <button
            type="button"
            onClick={() => setShowExternalElec((v) => !v)}
            className={`min-h-[36px] rounded-lg border px-3 text-xs font-bold transition ${
              showExternalElec
                ? 'border-brand-700 bg-brand-50 text-brand-900'
                : 'border-slate-200 bg-slate-50 text-slate-700'
            }`}
          >
            {showExternalElec
              ? '✓ إظهار الكيلوات الخارجية للسكان'
              : 'إظهار الكيلوات الخارجية للسكان'}
          </button>

          {isDetailed && (
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={showDiscount}
                onChange={(e) => setShowDiscount(e.target.checked)}
              />
              <span>إظهار تفاصيل الخصم</span>
            </label>
          )}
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
                    {showReadings && (
                      <p className="text-[11px] font-semibold tabular-nums text-slate-500">
                        القراءة: {formatWaterCups(row.prevReadingThousandths)} ←{' '}
                        {formatWaterCups(row.currReadingThousandths)}
                      </p>
                    )}
                    {isDetailed ? (
                      <p className="text-[11px] font-semibold tabular-nums text-slate-600">
                        مياه: {formatWaterCups(row.cupsThousandths)} كوب (
                        {formatCurrency(row.waterAmountAgorot)} {settings.currency_symbol})
                        {row.electricityAmountAgorot > 0
                          ? ` • كهرباء: ${formatKwh(row.electricityKwhTenths)} ك.و (${formatCurrency(
                              row.electricityAmountAgorot
                            )} ${settings.currency_symbol})`
                          : ''}
                      </p>
                    ) : (
                      <p className="text-[11px] font-semibold tabular-nums text-brand-secondary-700">
                        {formatWaterCups(row.cupsThousandths)} كوب
                        {showExternalElec && row.electricityAmountAgorot > 0
                          ? ` • كهرباء: ${formatKwh(row.electricityKwhTenths)} ك.و (${formatCurrency(
                              row.electricityAmountAgorot
                            )} ${settings.currency_symbol})`
                          : ''}
                      </p>
                    )}
                  </div>
                  <div className="text-left tabular-nums">
                    <p className="text-sm font-bold text-brand-secondary-800">
                      {formatCurrency(row.finalNetAmountAgorot)} {settings.currency_symbol}
                    </p>
                    {isDetailed && (
                      <p
                        className={`text-[11px] font-bold ${
                          row.cumulativeBalanceAgorot > 0
                            ? 'text-rose-600'
                            : 'text-emerald-600'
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
                      className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700"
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
                            <Check className="h-4 w-4 text-emerald-600" />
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
          <div className="flex gap-2 rounded-2xl border border-slate-200 bg-white p-3.5">
            <select
              value={statementResidentId}
              onChange={(e) => setStatementResidentId(Number(e.target.value))}
              className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold"
            >
              {residents.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                setAddPayOpen(true);
                setEditPayAmtStr('');
                setEditPayDateStr(toDateTimeLocalValue());
                setEditPayNotes('');
                setPayEditErr('');
              }}
              className="flex min-h-[44px] items-center gap-1 rounded-xl bg-brand-secondary-700 px-3 text-xs font-bold text-white hover:bg-brand-secondary-800"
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
                    'ملاحظات',
                  ],
                  rows: statementPayments.map((p) => [
                    formatDateTimeAr(p.payment_date),
                    formatCurrency(p.amount_agorot),
                    p.notes || '—',
                  ]),
                  totalsRow: [
                    'إجمالي الدفعات',
                    formatCurrency(statementSummary?.totalPaidAgorot ?? 0),
                    '',
                  ],
                });
              }}
              className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-rose-700 px-3.5 text-xs font-bold text-white hover:bg-rose-800"
            >
              <FileText className="h-4 w-4" />
              <span>PDF</span>
            </button>
          </div>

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
                <p className="text-sm font-bold text-emerald-700">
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
                      : 'text-emerald-700'
                  }`}
                >
                  {formatCurrency(statementSummary.balanceDueAgorot)}{' '}
                  {settings.currency_symbol}
                </p>
              </div>
            </div>
          )}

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
                    <p className="text-sm font-bold tabular-nums text-emerald-700">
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
