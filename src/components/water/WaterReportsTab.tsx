import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  FileSpreadsheet,
  FileText,
  MessageCircle,
  Share2,
} from 'lucide-react';
import {
  buildWaterInvoiceMessage,
  getWaterCycleReport,
  type WaterCycleReportRow,
} from '../../db/waterService';
import { exportHtmlPdfReport, exportXlsxWorkbook } from '../../utils/export';
import { formatCurrency, formatKwh, formatWaterCups } from '../../utils/format';
import type { Settings, WaterCycle } from '../../types/models';

interface WaterReportsTabProps {
  cycles: WaterCycle[];
  settings: Settings;
}

export const WaterReportsTab: React.FC<WaterReportsTabProps> = ({
  cycles,
  settings,
}) => {
  const [selectedCycleId, setSelectedCycleId] = useState<number>(cycles[0]?.id ?? 0);
  const [invoiceMode, setInvoiceMode] = useState<'COMPACT' | 'DETAILED'>(
    settings.default_invoice_mode
  );
  const [showDiscount, setShowDiscount] = useState(settings.show_discount_by_default);
  const [showReadings, setShowReadings] = useState(false);
  const [rows, setRows] = useState<WaterCycleReportRow[]>([]);
  const [activeCycle, setActiveCycle] = useState<WaterCycle | undefined>();
  const [copiedId, setCopiedId] = useState<number | null>(null);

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

  const getMsg = (row: WaterCycleReportRow) => {
    if (!activeCycle) return '';
    return buildWaterInvoiceMessage({
      row,
      cycle: activeCycle,
      settings,
      mode: invoiceMode,
      showDiscount,
      showReadings,
    });
  };

  const buildTable = () => {
    const headers = [
      'الساكن',
      ...(showReadings ? ['القراءة السابقة (كوب)', 'القراءة الحالية (كوب)'] : []),
      'المياه (كوب)',
      ...(isDetailed
        ? [
            `تكلفة المياه (${settings.currency_symbol})`,
            'الكهرباء (ك.و)',
            `تكلفة الكهرباء (${settings.currency_symbol})`,
          ]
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
      ...(isDetailed
        ? [
            formatCurrency(r.waterAmountAgorot),
            formatKwh(r.electricityKwhTenths),
            formatCurrency(r.electricityAmountAgorot),
          ]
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
      ...(isDetailed
        ? [
            formatCurrency(sumWater),
            formatKwh(sumKwh),
            formatCurrency(sumElec),
          ]
        : []),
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
                  ? 'bg-sky-700 text-white'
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
                  ? 'bg-sky-700 text-white'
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
                ? 'border-sky-700 bg-sky-50 text-sky-900'
                : 'border-slate-200 bg-slate-50 text-slate-700'
            }`}
          >
            {showReadings
              ? '✓ إظهار القراءة السابقة والحالية'
              : 'إظهار القراءة السابقة والحالية'}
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
              className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-700 text-xs font-bold text-white hover:bg-rose-800"
            >
              <FileText className="h-4 w-4" />
              <span>تصدير PDF</span>
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-700 text-xs font-bold text-white hover:bg-emerald-800"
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
                          ? ` • كهرباء: ${formatCurrency(row.electricityAmountAgorot)} ${
                              settings.currency_symbol
                            }`
                          : ''}
                      </p>
                    ) : (
                      <p className="text-[11px] font-semibold tabular-nums text-sky-700">
                        {formatWaterCups(row.cupsThousandths)} كوب
                      </p>
                    )}
                  </div>
                  <div className="text-left tabular-nums">
                    <p className="text-sm font-bold text-sky-800">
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
                        className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-sky-700 px-3 text-xs font-bold text-white"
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
    </div>
  );
};
