import React, { useEffect, useMemo, useState } from 'react';
import {
  Copy,
  FileSpreadsheet,
  FileText,
  MessageCircle,
  Pencil,
  Share2,
  Trash2,
  Check,
} from 'lucide-react';
import { Modal } from '../common/Modal';
import { NumericInput } from '../common/NumericInput';
import {
  buildInvoiceMessage,
  getCycleOrDateRangeReport,
  getReadingRangeReport,
  getUserFullStatement,
  type ReadingRangeReportRow,
  type UserCycleReportRow,
  type UserStatementRow,
} from '../../db/reportService';
import {
  addPayment,
  deletePayment,
  getUserPayments,
  updatePayment,
} from '../../db/userService';
import { exportHtmlPdfReport, exportXlsxWorkbook } from '../../utils/export';
import {
  formatCurrency,
  formatDateAr,
  formatDateTimeAr,
  formatKwh,
  toDateTimeLocalValue,
} from '../../utils/format';
import { parseCurrencyToAgorot, parseKwhToTenths } from '../../utils/math';
import type {
  Cycle,
  Meter,
  Payment,
  Reading,
  Settings,
  User,
  WaterCycle,
  WaterResident,
} from '../../types/models';

interface ReportsTabProps {
  activeMainMeter: Meter | undefined;
  cycles: Cycle[];
  users: User[];
  waterResidents?: WaterResident[];
  waterCycles?: WaterCycle[];
  settings: Settings;
}

export const ReportsTab: React.FC<ReportsTabProps> = ({
  activeMainMeter,
  cycles,
  users,
  waterResidents = [],
  waterCycles = [],
  settings,
}) => {
  const [queryMode, setQueryMode] = useState<'cycle' | 'range' | 'statement'>('cycle');

  // Flexible report checkboxes (persisted in localStorage)
  const [cols, setCols] = useState(() => {
    try {
      const saved = localStorage.getItem('sml_elec_report_cols_v1');
      if (saved) return JSON.parse(saved);
    } catch { /* ignore */ }
    return {
      showCycleBillDetails: false,
      showConsumption: settings.default_invoice_mode === 'DETAILED',
      showUnitPrice: false,
      showServiceFee: true,
      showDiscount: settings.show_discount_by_default,
      showGrossAmount: false,
      showPreviousBalance: settings.default_invoice_mode === 'DETAILED',
      showCycleSummary: true,
    };
  });
  const toggleCol = (key: keyof typeof cols) => {
    setCols((prev: typeof cols) => {
      const next = { ...prev, [key]: !prev[key] };
      try { localStorage.setItem('sml_elec_report_cols_v1', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };
  const [stmtShowPayments, setStmtShowPayments] = useState(true);
  const [stmtShowRunningBal, setStmtShowRunningBal] = useState(true);
  const [copiedUserId, setCopiedUserId] = useState<number | null>(null);

  // Mode 1: Cycle / Date Range (default to latest CLOSED cycle)
  const [selectedCycleId, setSelectedCycleId] = useState<number | ''>(
    () => cycles.find((c) => c.status === 'CLOSED')?.id ?? cycles[0]?.id ?? ''
  );
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [cycleRows, setCycleRows] = useState<UserCycleReportRow[]>([]);
  const [cycleReadings, setCycleReadings] = useState<Reading[]>([]);
  const [activeCycleObj, setActiveCycleObj] = useState<Cycle | undefined>();

  // Mode 2: Meter Reading Range [X, Y]
  const [fromReadingStr, setFromReadingStr] = useState('');
  const [toReadingStr, setToReadingStr] = useState('');
  const [rangeRows, setRangeRows] = useState<ReadingRangeReportRow[]>([]);

  // Mode 3: User Statement
  const [statementUserId, setStatementUserId] = useState<number>(users[0]?.id ?? 0);
  const [statementData, setStatementData] = useState<{
    rows: UserStatementRow[];
    totalPaidAgorot: number;
    finalBalanceAgorot: number;
  }>({ rows: [], totalPaidAgorot: 0, finalBalanceAgorot: 0 });
  const [statementPayments, setStatementPayments] = useState<Payment[]>([]);
  const [statementRefresh, setStatementRefresh] = useState(0);
  const [editingPayment, setEditingPayment] = useState<Payment | null>(null);
  const [editPayAmtStr, setEditPayAmtStr] = useState('');
  const [editPayDateStr, setEditPayDateStr] = useState('');
  const [editPayNotes, setEditPayNotes] = useState('');
  const [payEditErr, setPayEditErr] = useState('');
  const [addPayOpen, setAddPayOpen] = useState(false);

  useEffect(() => {
    if (cycles.length > 0 && selectedCycleId === '') {
      setSelectedCycleId(
        cycles.find((c) => c.status === 'CLOSED')?.id ?? cycles[0].id!
      );
    }
  }, [cycles, selectedCycleId]);

  useEffect(() => {
    if (!activeMainMeter?.id || queryMode !== 'cycle') return;
    getCycleOrDateRangeReport({
      mainMeterId: activeMainMeter.id,
      cycleId: selectedCycleId !== '' ? Number(selectedCycleId) : undefined,
      fromDate: selectedCycleId === '' && fromDate ? new Date(fromDate).toISOString() : undefined,
      toDate: selectedCycleId === '' && toDate ? new Date(toDate).toISOString() : undefined,
    }).then((res) => {
      setCycleRows(res.rows);
      setCycleReadings(res.readings);
      setActiveCycleObj(res.cycle);
    });
  }, [activeMainMeter?.id, queryMode, selectedCycleId, fromDate, toDate]);

  useEffect(() => {
    if (!activeMainMeter?.id || queryMode !== 'range') return;
    const x = parseKwhToTenths(fromReadingStr);
    const y = parseKwhToTenths(toReadingStr);
    if (x === null || y === null || y <= x) {
      setRangeRows([]);
      return;
    }
    getReadingRangeReport({
      mainMeterId: activeMainMeter.id,
      fromTenths: x,
      toTenths: y,
    }).then(setRangeRows);
  }, [activeMainMeter?.id, queryMode, fromReadingStr, toReadingStr]);

  useEffect(() => {
    if (queryMode !== 'statement' || !statementUserId) return;
    Promise.all([
      getUserFullStatement(statementUserId),
      getUserPayments(statementUserId),
    ]).then(([res, pays]) => {
      setStatementData({
        rows: res.rows,
        totalPaidAgorot: res.totalPaidAgorot,
        finalBalanceAgorot: res.finalBalanceAgorot,
      });
      setStatementPayments(pays);
    });
  }, [queryMode, statementUserId, statementRefresh]);

  const linkedWaterElecUserIds = useMemo(
    () =>
      new Set(
        waterResidents
          .map((r) => r.linked_electricity_user_id)
          .filter((id): id is number => id !== null)
      ),
    [waterResidents]
  );

  const electricityOnlyUsers = useMemo(
    () => users.filter((u) => !u.id || !linkedWaterElecUserIds.has(u.id)),
    [users, linkedWaterElecUserIds]
  );

  const visibleCycleRows = useMemo(
    () =>
      cycleRows.filter(
        (r) =>
          !linkedWaterElecUserIds.has(r.userId) &&
          r.userId !== settings.water_source_electricity_user_id
      ),
    [cycleRows, linkedWaterElecUserIds, settings.water_source_electricity_user_id]
  );

  const internalElecSummaryRow = useMemo(() => {
    const internalRows = cycleRows.filter(
      (r) =>
        linkedWaterElecUserIds.has(r.userId) &&
        r.userId !== settings.water_source_electricity_user_id
    );
    if (internalRows.length === 0) return null;
    return {
      count: internalRows.length,
      consumptionTenths: internalRows.reduce((s, r) => s + r.consumptionTenths, 0),
      discountKwhTenths: internalRows.reduce((s, r) => s + r.discountKwhTenths, 0),
      netAmountAgorot: internalRows.reduce((s, r) => s + r.netAmountAgorot, 0),
      cumulativeBalanceAgorot: internalRows.reduce(
        (s, r) => s + r.cumulativeBalanceAgorot,
        0
      ),
    };
  }, [cycleRows, linkedWaterElecUserIds, settings.water_source_electricity_user_id]);

  const cycleReconciliation = useMemo(() => {
    const sourceId = settings.water_source_electricity_user_id;
    const externalTotalAgorot = cycleRows
      .filter((r) => r.userId !== sourceId && !linkedWaterElecUserIds.has(r.userId))
      .reduce((s, r) => s + r.netAmountAgorot, 0);
    const internalElecTotalAgorot = internalElecSummaryRow?.netAmountAgorot ?? 0;

    const linkedWaterCycle = activeCycleObj?.id
      ? waterCycles.find((wc) => wc.linked_electricity_cycle_id === activeCycleObj.id)
      : undefined;
    const buildingElecRow = sourceId
      ? cycleRows.find((r) => r.userId === sourceId)
      : undefined;

    const hasClosedWaterCycle =
      linkedWaterCycle?.status === 'CLOSED' &&
      linkedWaterCycle.total_collected_final_agorot !== undefined;

    const actualElecInWaterCycleAgorot = hasClosedWaterCycle
      ? Math.max(
          0,
          (linkedWaterCycle!.total_required_bill_agorot ?? 0) -
            (linkedWaterCycle!.building_net_bill_agorot ?? 0)
        )
      : internalElecTotalAgorot;

    const internalWaterTotalAgorot = hasClosedWaterCycle
      ? Math.max(
          0,
          (linkedWaterCycle!.total_collected_final_agorot ?? 0) -
            actualElecInWaterCycleAgorot
        )
      : buildingElecRow?.netAmountAgorot ?? 0;

    const totalCollectedAgorot =
      externalTotalAgorot + internalElecTotalAgorot + internalWaterTotalAgorot;

    const distributorBillAgorot =
      activeCycleObj?.bill_amount_agorot ??
      cycleRows.reduce((s, r) => s + r.netAmountAgorot, 0);
    const diffAgorot = totalCollectedAgorot - distributorBillAgorot;

    return {
      externalTotalAgorot,
      internalElecTotalAgorot,
      internalWaterTotalAgorot,
      totalCollectedAgorot,
      distributorBillAgorot,
      diffAgorot,
      hasClosedWaterCycle,
    };
  }, [
    cycleRows,
    linkedWaterElecUserIds,
    settings.water_source_electricity_user_id,
    internalElecSummaryRow,
    activeCycleObj,
    waterCycles,
  ]);

  const effectiveVisibleCycleRows = useMemo(() => {
    const sourceId = settings.water_source_electricity_user_id;
    if (!cycleReconciliation.hasClosedWaterCycle || !sourceId) {
      return visibleCycleRows;
    }
    return visibleCycleRows.map((r) =>
      r.userId === sourceId
        ? {
            ...r,
            netAmountAgorot: cycleReconciliation.internalWaterTotalAgorot,
          }
        : r
    );
  }, [
    visibleCycleRows,
    cycleReconciliation.hasClosedWaterCycle,
    cycleReconciliation.internalWaterTotalAgorot,
    settings.water_source_electricity_user_id,
  ]);

  const visibleRangeRows = useMemo(
    () => rangeRows.filter((r) => !linkedWaterElecUserIds.has(r.userId)),
    [rangeRows, linkedWaterElecUserIds]
  );

  const userMap = new Map(users.map((u) => [u.id!, u.name]));

  const getMessageForRow = (row: UserCycleReportRow) =>
    buildInvoiceMessage({
      row,
      cycleTitle: activeCycleObj?.title ?? 'تقرير الفترة',
      startDate: activeCycleObj?.start_date ?? new Date().toISOString(),
      endDate: activeCycleObj?.end_date ?? null,
      kwhPriceAgorot: activeCycleObj?.kwh_price_agorot ?? settings.default_kwh_price_agorot,
      isCycleClosed: activeCycleObj ? activeCycleObj.status === 'CLOSED' : false,
      settings,
      options: {
        showConsumption: cols.showConsumption,
        showDiscount: cols.showDiscount,
        showServiceFee: cols.showServiceFee,
        showPreviousBalance: cols.showPreviousBalance,
      },
    });

  const handleCopy = async (row: UserCycleReportRow) => {
    await navigator.clipboard.writeText(getMessageForRow(row));
    setCopiedUserId(row.userId);
    setTimeout(() => setCopiedUserId(null), 2000);
  };

  const handleShare = async (row: UserCycleReportRow) => {
    const text = getMessageForRow(row);
    if (navigator.share) {
      await navigator.share({ title: `فاتورة ${row.userName}`, text });
    } else {
      await handleCopy(row);
    }
  };

  const buildCycleTableData = () => {
    const headers = [
      'المستخدم',
      ...(cols.showConsumption ? ['السحب (ك.و)'] : []),
      ...(cols.showGrossAmount ? [`المبلغ قبل الخصم (${settings.currency_symbol})`] : []),
      ...(cols.showDiscount ? ['الخصم (ك.و)'] : []),
      ...(cols.showServiceFee ? [`صندوق العمارة (${settings.currency_symbol})`] : []),
      `صافي الدورة (${settings.currency_symbol})`,
      ...(cols.showPreviousBalance ? [`الرصيد التراكمي (${settings.currency_symbol})`] : []),
    ];
    const rows = effectiveVisibleCycleRows.map((r) => [
      r.userName,
      ...(cols.showConsumption ? [formatKwh(r.consumptionTenths)] : []),
      ...(cols.showGrossAmount ? [formatCurrency(r.grossAmountAgorot)] : []),
      ...(cols.showDiscount ? [formatKwh(r.discountKwhTenths)] : []),
      ...(cols.showServiceFee ? [formatCurrency(r.serviceFeeAgorot)] : []),
      formatCurrency(r.netAmountAgorot),
      ...(cols.showPreviousBalance ? [formatCurrency(r.cumulativeBalanceAgorot)] : []),
    ]);
    const sumKwh = effectiveVisibleCycleRows.reduce((s, r) => s + r.consumptionTenths, 0);
    const sumGross = effectiveVisibleCycleRows.reduce((s, r) => s + r.grossAmountAgorot, 0);
    const sumDisc = effectiveVisibleCycleRows.reduce((s, r) => s + r.discountKwhTenths, 0);
    const sumSvc = effectiveVisibleCycleRows.reduce((s, r) => s + r.serviceFeeAgorot, 0);
    const sumNet = effectiveVisibleCycleRows.reduce((s, r) => s + r.netAmountAgorot, 0);
    const sumBal = effectiveVisibleCycleRows.reduce(
      (s, r) => s + r.cumulativeBalanceAgorot,
      0
    );
    const totalsRow = [
      'المجموع',
      ...(cols.showConsumption ? [formatKwh(sumKwh)] : []),
      ...(cols.showGrossAmount ? [formatCurrency(sumGross)] : []),
      ...(cols.showDiscount ? [formatKwh(sumDisc)] : []),
      ...(cols.showServiceFee ? [formatCurrency(sumSvc)] : []),
      formatCurrency(sumNet),
      ...(cols.showPreviousBalance ? [formatCurrency(sumBal)] : []),
    ];
    return { headers, rows, totalsRow, sumKwh, sumNet };
  };

  const handleExportCyclePdf = () => {
    const { headers, rows, totalsRow, sumKwh, sumNet } = buildCycleTableData();
    const cycleTitle = activeCycleObj?.title ?? 'تقرير الفترة';

    exportHtmlPdfReport({
      topTitle: 'تقرير مالي - عمارة الحرمين',
      title: `تقرير ${cycleTitle}`,
      subtitle: activeMainMeter ? `العداد: ${activeMainMeter.name}` : undefined,
      meta: [
        ...(cols.showCycleBillDetails && activeCycleObj
          ? [
              {
                label: 'القراءة السابقة للدورة',
                value: `${formatKwh(
                  activeCycleObj.bill_prev_tenths ?? activeCycleObj.opening_reading_tenths
                )} ك.و`,
              },
              {
                label: 'القراءة الحالية للدورة',
                value:
                  activeCycleObj.bill_curr_tenths != null
                    ? `${formatKwh(activeCycleObj.bill_curr_tenths)} ك.و`
                    : '—',
              },
              {
                label: 'كيلوات الفاتورة',
                value:
                  activeCycleObj.bill_kwh_tenths != null
                    ? `${formatKwh(activeCycleObj.bill_kwh_tenths)} ك.و`
                    : '—',
              },
              {
                label: 'قيمة الفاتورة',
                value:
                  activeCycleObj.bill_amount_agorot != null
                    ? `${formatCurrency(activeCycleObj.bill_amount_agorot)} ${
                        settings.currency_symbol
                      }`
                    : '—',
              },
            ]
          : []),
        ...(cols.showUnitPrice && activeCycleObj
          ? [
              {
                label: 'سعر الكيلو',
                value: `${formatCurrency(activeCycleObj.kwh_price_agorot)} ${
                  settings.currency_symbol
                }`,
              },
            ]
          : []),
        ...(cols.showConsumption
          ? [{ label: 'إجمالي السحب', value: `${formatKwh(sumKwh)} ك.و` }]
          : []),
        {
          label: 'إجمالي المستحق',
          value: `${formatCurrency(sumNet)} ${settings.currency_symbol}`,
        },
      ],
      headers,
      rows,
      totalsRow,
    });
  };

  const handleExportCycleXlsx = () => {
    const { headers, rows, totalsRow } = buildCycleTableData();
    const cycleTitle = activeCycleObj?.title ?? 'الدورة';

    const sheets = [
      {
        name: 'ملخص المستخدمين',
        title: `تقرير ${cycleTitle}`,
        subtitle: activeMainMeter ? `العداد: ${activeMainMeter.name}` : undefined,
        headers,
        rows,
        totalsRow,
      },
    ];

    if (cols.showConsumption) {
      const detailHeaders = ['المستخدم', 'السابق (ك.و)', 'الحالي (ك.و)', 'السحب (ك.و)', 'التاريخ'];
      const detailRows = cycleReadings.map((r) => [
        userMap.get(r.user_id) ?? 'مستخدم',
        formatKwh(r.prev_reading_tenths),
        formatKwh(r.curr_reading_tenths),
        formatKwh(r.consumption_tenths),
        formatDateAr(r.recorded_at),
      ]);
      const detailSumKwh = cycleReadings.reduce((s, r) => s + r.consumption_tenths, 0);
      sheets.push({
        name: 'تفاصيل القراءات',
        title: `تفاصيل قراءات ${cycleTitle}`,
        subtitle: undefined,
        headers: detailHeaders,
        rows: detailRows,
        totalsRow: ['المجموع', '', '', formatKwh(detailSumKwh), ''],
      });
    }

    exportXlsxWorkbook(
      sheets,
      `تقرير_${cycleTitle.replace(/[\\/:*?"<>|]/g, '_')}.xlsx`
    );
  };

  const handleExportStatementPdf = () => {
    const uName = userMap.get(statementUserId) ?? 'مستخدم';
    const headers = [
      'الدورة',
      ...(cols.showConsumption ? ['السحب (ك.و)'] : []),
      ...(cols.showDiscount ? ['الخصم (ك.و)'] : []),
      ...(cols.showServiceFee ? [`صندوق العمارة (${settings.currency_symbol})`] : []),
      `المستحق (${settings.currency_symbol})`,
      ...(stmtShowRunningBal ? [`التراكمي (${settings.currency_symbol})`] : []),
    ];
    const closedRows = statementData.rows.filter((r) => r.cycleStatus === 'CLOSED');
    const rows = closedRows.map((r) => [
      r.cycleTitle,
      ...(cols.showConsumption ? [formatKwh(r.consumptionTenths)] : []),
      ...(cols.showDiscount ? [formatKwh(r.discountKwhTenths)] : []),
      ...(cols.showServiceFee ? [formatCurrency(r.serviceFeeAgorot)] : []),
      formatCurrency(r.netAmountAgorot),
      ...(stmtShowRunningBal ? [formatCurrency(r.cumulativeDueAfterCycleAgorot)] : []),
    ]);
    const sumKwh = closedRows.reduce((s, r) => s + r.consumptionTenths, 0);
    const sumDisc = closedRows.reduce((s, r) => s + r.discountKwhTenths, 0);
    const sumSvc = closedRows.reduce((s, r) => s + r.serviceFeeAgorot, 0);
    const sumNet = closedRows.reduce((s, r) => s + r.netAmountAgorot, 0);

    exportHtmlPdfReport({
      title: `كشف حساب — ${uName}`,
      meta: [
        {
          label: 'إجمالي الدفعات',
          value: `${formatCurrency(statementData.totalPaidAgorot)} ${settings.currency_symbol}`,
        },
        {
          label: 'الرصيد المتبقي',
          value: `${formatCurrency(statementData.finalBalanceAgorot)} ${settings.currency_symbol}`,
        },
      ],
      headers,
      rows,
      totalsRow: [
        'المجموع',
        ...(cols.showConsumption ? [formatKwh(sumKwh)] : []),
        ...(cols.showDiscount ? [formatKwh(sumDisc)] : []),
        ...(cols.showServiceFee ? [formatCurrency(sumSvc)] : []),
        formatCurrency(sumNet),
        ...(stmtShowRunningBal ? [formatCurrency(statementData.finalBalanceAgorot)] : []),
      ],
      extraSections:
        stmtShowPayments && statementPayments.length > 0
          ? [
              {
                title: 'تفاصيل الدفعات',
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
                  formatCurrency(statementData.totalPaidAgorot),
                  '',
                ],
              },
            ]
          : undefined,
    });
  };

  return (
    <div className="space-y-4">
      {/* 3 Query Tabs */}
      <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-brand-200 bg-white p-1.5 shadow-2xs">
        <button
          type="button"
          onClick={() => setQueryMode('cycle')}
          className={`min-h-[42px] rounded-xl px-1 text-xs font-bold transition ${
            queryMode === 'cycle'
              ? 'bg-brand-700 text-white shadow-xs'
              : 'text-slate-600 hover:bg-brand-50'
          }`}
        >
          الدورة / التاريخ
        </button>
        <button
          type="button"
          onClick={() => setQueryMode('range')}
          className={`min-h-[42px] rounded-xl px-1 text-xs font-bold transition ${
            queryMode === 'range'
              ? 'bg-brand-700 text-white shadow-xs'
              : 'text-slate-600 hover:bg-brand-50'
          }`}
        >
          نطاق القراءات
        </button>
        <button
          type="button"
          onClick={() => setQueryMode('statement')}
          className={`min-h-[42px] rounded-xl px-1 text-xs font-bold transition ${
            queryMode === 'statement'
              ? 'bg-brand-700 text-white shadow-xs'
              : 'text-slate-600 hover:bg-brand-50'
          }`}
        >
          كشف حساب
        </button>
      </div>

      {/* Flexible Report Checkboxes */}
      <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-slate-700">تخصيص تفاصيل التقرير والنسخ:</span>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => {
                const next = {
                  showCycleBillDetails: true,
                  showConsumption: true,
                  showUnitPrice: true,
                  showServiceFee: true,
                  showDiscount: true,
                  showGrossAmount: true,
                  showPreviousBalance: true,
                  showCycleSummary: true,
                };
                setCols(next);
                try { localStorage.setItem('sml_elec_report_cols_v1', JSON.stringify(next)); } catch { /* ignore */ }
              }}
              className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700"
            >
              تحديد الكل
            </button>
            <button
              type="button"
              onClick={() => {
                const next = {
                  showCycleBillDetails: false,
                  showConsumption: false,
                  showUnitPrice: false,
                  showServiceFee: true,
                  showDiscount: false,
                  showGrossAmount: false,
                  showPreviousBalance: false,
                  showCycleSummary: true,
                };
                setCols(next);
                try { localStorage.setItem('sml_elec_report_cols_v1', JSON.stringify(next)); } catch { /* ignore */ }
              }}
              className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700"
            >
              مختصر
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {[
            { key: 'showCycleBillDetails', label: 'تفاصيل فاتورة الخالدي' },
            { key: 'showConsumption', label: 'كمية السحب (ك.و)' },
            { key: 'showUnitPrice', label: 'سعر الكيلو' },
            { key: 'showServiceFee', label: 'صندوق العمارة / الخدمات' },
            { key: 'showDiscount', label: 'الخصم (السولار)' },
            { key: 'showGrossAmount', label: 'المبلغ قبل الخصم' },
            { key: 'showPreviousBalance', label: 'الرصيد التراكمي' },
            { key: 'showCycleSummary', label: 'ملخص مطابقة الدورة' },
          ].map((item) => (
            <label
              key={item.key}
              className="flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-2.5 py-2 text-xs font-semibold text-slate-700 transition has-[:checked]:border-brand-700 has-[:checked]:bg-brand-50 has-[:checked]:text-brand-900"
            >
              <input
                type="checkbox"
                checked={Boolean(cols[item.key as keyof typeof cols])}
                onChange={() => toggleCol(item.key as keyof typeof cols)}
                className="accent-brand-700"
              />
              <span>{item.label}</span>
            </label>
          ))}
        </div>
      </div>

      {/* MODE 1: CYCLE / DATE RANGE */}
      {queryMode === 'cycle' && (
        <div className="space-y-3">
          <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3.5">
            <select
              value={selectedCycleId}
              onChange={(e) =>
                setSelectedCycleId(e.target.value ? Number(e.target.value) : '')
              }
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold"
            >
              <option value="">نطاق تاريخ مخصص...</option>
              {cycles.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} ({c.status === 'OPEN' ? 'مفتوحة' : 'مغلقة'})
                </option>
              ))}
            </select>

            {selectedCycleId === '' && (
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-slate-300 px-2 text-xs font-semibold"
                />
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-slate-300 px-2 text-xs font-semibold"
                />
              </div>
            )}

            {visibleCycleRows.length > 0 && (
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleExportCyclePdf}
                  className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand-700 text-xs font-bold text-white hover:bg-brand-800"
                >
                  <FileText className="h-4 w-4" />
                  <span>تصدير PDF</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportCycleXlsx}
                  className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand-secondary-700 text-xs font-bold text-white hover:bg-brand-secondary-800"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  <span>تصدير Excel</span>
                </button>
              </div>
            )}
          </div>

          {cycleRows.length > 0 && (cols.showCycleBillDetails || cols.showCycleSummary) && (
            <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs text-xs">
              {cols.showCycleBillDetails && activeCycleObj && (
                <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-2.5 text-center tabular-nums sm:grid-cols-4">
                  <div>
                    <p className="text-[11px] text-slate-500">القراءة السابقة</p>
                    <p className="font-bold text-slate-900">
                      {formatKwh(
                        activeCycleObj.bill_prev_tenths ??
                          activeCycleObj.opening_reading_tenths
                      )}{' '}
                      ك.و
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500">القراءة الحالية</p>
                    <p className="font-bold text-slate-900">
                      {activeCycleObj.bill_curr_tenths != null
                        ? `${formatKwh(activeCycleObj.bill_curr_tenths)} ك.و`
                        : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500">كيلوات الفاتورة</p>
                    <p className="font-bold text-slate-900">
                      {activeCycleObj.bill_kwh_tenths != null
                        ? `${formatKwh(activeCycleObj.bill_kwh_tenths)} ك.و`
                        : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500">قيمة الفاتورة</p>
                    <p className="font-bold text-brand-800">
                      {activeCycleObj.bill_amount_agorot != null
                        ? `${formatCurrency(activeCycleObj.bill_amount_agorot)} ${
                            settings.currency_symbol
                          }`
                        : '—'}
                    </p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 tabular-nums sm:grid-cols-4">
                <div className="rounded-xl bg-slate-50 p-2.5">
                  <p className="text-[11px] text-slate-500">المستخدمون الخارجون</p>
                  <p className="font-bold text-slate-900">
                    {formatCurrency(cycleReconciliation.externalTotalAgorot)}{' '}
                    {settings.currency_symbol}
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 p-2.5">
                  <p className="text-[11px] text-slate-500">
                    الداخلون للكهرباء (خارجي السكان)
                  </p>
                  <p className="font-bold text-slate-900">
                    {formatCurrency(cycleReconciliation.internalElecTotalAgorot)}{' '}
                    {settings.currency_symbol}
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 p-2.5">
                  <p className="text-[11px] text-slate-500">
                    الداخلون للمياه
                    {cycleReconciliation.hasClosedWaterCycle ? ' (مغلقة)' : ' (كهرباء العمارة)'}
                  </p>
                  <p className="font-bold text-brand-secondary-800">
                    {formatCurrency(cycleReconciliation.internalWaterTotalAgorot)}{' '}
                    {settings.currency_symbol}
                  </p>
                </div>
                <div className="rounded-xl bg-slate-900 p-2.5 text-white">
                  <p className="text-[11px] text-slate-300">إجمالي المستحقات / الفاتورة</p>
                  <p className="font-bold">
                    {formatCurrency(cycleReconciliation.totalCollectedAgorot)} /{' '}
                    {formatCurrency(cycleReconciliation.distributorBillAgorot)}{' '}
                    {settings.currency_symbol}
                  </p>
                </div>
              </div>

              {cycleReconciliation.diffAgorot < 0 ? (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 font-bold text-rose-800 tabular-nums">
                  تحذير: يوجد عجز في تغطية فاتورة موزع الكهرباء بقيمة{' '}
                  {formatCurrency(Math.abs(cycleReconciliation.diffAgorot))}{' '}
                  {settings.currency_symbol}.
                </div>
              ) : (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 font-bold text-emerald-800 tabular-nums">
                  {cycleReconciliation.diffAgorot > 0
                    ? `فائض عن فاتورة موزع الكهرباء: ${formatCurrency(
                        cycleReconciliation.diffAgorot
                      )} ${settings.currency_symbol}`
                    : 'إجمالي المستحقات متطابق تماماً مع فاتورة موزع الكهرباء.'}
                </div>
              )}
            </div>
          )}

          {effectiveVisibleCycleRows.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 text-center text-xs text-slate-500">
              لا توجد بيانات مطابقة للعرض.
            </div>
          ) : (
            <div className="space-y-2">
              {effectiveVisibleCycleRows.map((row) => {
                const waUrl = row.whatsappPhone
                  ? `https://wa.me/${row.whatsappPhone.replace(/[^\d]/g, '')}?text=${encodeURIComponent(
                      getMessageForRow(row)
                    )}`
                  : null;
                return (
                  <div
                    key={row.userId}
                    className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <h4 className="text-sm font-bold text-slate-900">
                          {row.userName}
                        </h4>
                        {(cols.showConsumption || cols.showDiscount || cols.showServiceFee) && (
                          <p className="text-xs font-semibold tabular-nums text-slate-600">
                            {cols.showConsumption ? `السحب: ${formatKwh(row.consumptionTenths)} ك.و` : ''}
                            {cols.showServiceFee && row.serviceFeeAgorot > 0
                              ? `${cols.showConsumption ? ' • ' : ''}صندوق: ${formatCurrency(row.serviceFeeAgorot)} ${settings.currency_symbol}`
                              : ''}
                            {cols.showDiscount && row.discountKwhTenths > 0
                              ? ` • خصم: ${formatKwh(row.discountKwhTenths)} ك.و`
                              : ''}
                          </p>
                        )}
                      </div>
                      <div className="text-left">
                        <p className="text-sm font-bold tabular-nums text-brand-800">
                          {formatCurrency(row.netAmountAgorot)} {settings.currency_symbol}
                        </p>
                        {cols.showPreviousBalance && (
                          <p
                            className={`text-[11px] font-bold tabular-nums ${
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
                            onClick={() => handleCopy(row)}
                            className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-bold text-slate-800"
                          >
                            {copiedUserId === row.userId ? (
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
                            onClick={() => handleShare(row)}
                            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-brand-700 px-3 text-xs font-bold text-white"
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
      )}

      {/* MODE 2: METER READING RANGE [X, Y] */}
      {queryMode === 'range' && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 rounded-2xl border border-slate-200 bg-white p-3.5">
            <NumericInput
              label="من قراءة"
              value={fromReadingStr}
              onChange={setFromReadingStr}
              suffix="ك.و"
              placeholder="1500.0"
            />
            <NumericInput
              label="إلى قراءة"
              value={toReadingStr}
              onChange={setToReadingStr}
              suffix="ك.و"
              placeholder="1550.0"
            />
          </div>

          {visibleRangeRows.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 text-center text-xs text-slate-500">
              أدخل نطاق قراءات صالحاً لعرض الاستهلاك.
            </div>
          ) : (
            <div className="space-y-2">
              {visibleRangeRows.map((r) => (
                <div
                  key={r.userId}
                  className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-3.5"
                >
                  <span className="text-sm font-bold text-slate-900">{r.userName}</span>
                  <div className="text-left tabular-nums">
                    <p className="text-sm font-bold text-brand-800">
                      {formatKwh(r.consumptionTenths)} ك.و
                    </p>
                    <p className="text-xs text-slate-500">
                      {formatCurrency(r.estimatedAmountAgorot)} {settings.currency_symbol}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* MODE 3: USER FULL STATEMENT */}
      {queryMode === 'statement' && (
        <div className="space-y-3">
          <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
            <select
              value={statementUserId}
              onChange={(e) => setStatementUserId(Number(e.target.value))}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-brand-900"
            >
              {electricityOnlyUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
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
                onClick={handleExportStatementPdf}
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-brand-700 px-3.5 text-xs font-bold text-white hover:bg-brand-800"
              >
                <FileText className="h-4 w-4" />
                <span>تصدير PDF</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-white p-3.5 text-center">
            <div>
              <p className="text-xs text-slate-500">إجمالي الدفعات</p>
              <p className="text-sm font-bold tabular-nums text-emerald-700">
                {formatCurrency(statementData.totalPaidAgorot)}{' '}
                {settings.currency_symbol}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">الرصيد المتبقي</p>
              <p
                className={`text-sm font-bold tabular-nums ${
                  statementData.finalBalanceAgorot > 0
                    ? 'text-rose-600'
                    : 'text-emerald-700'
                }`}
              >
                {formatCurrency(statementData.finalBalanceAgorot)}{' '}
                {settings.currency_symbol}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            {statementData.rows.map((r) => (
              <div
                key={r.cycleId}
                className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-3.5 text-xs"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-sm font-bold text-slate-900">{r.cycleTitle}</p>
                    {r.cycleStatus === 'OPEN' && (
                      <span className="rounded-full bg-accent-100 px-2 py-0.5 text-[10px] font-bold text-accent-900">
                        دورة مفتوحة (غير مقفلة بعد)
                      </span>
                    )}
                  </div>
                  <p className="text-slate-500">
                    {cols.showConsumption ? `السحب: ${formatKwh(r.consumptionTenths)} ك.و` : ''}
                    {cols.showServiceFee && r.serviceFeeAgorot > 0
                      ? ` • صندوق: ${formatCurrency(r.serviceFeeAgorot)} ${settings.currency_symbol}`
                      : ''}
                    {cols.showDiscount && r.discountKwhTenths > 0
                      ? ` • خصم: ${formatKwh(r.discountKwhTenths)} ك.و`
                      : ''}
                  </p>
                </div>
                <div className="text-left tabular-nums">
                  <p className="text-sm font-bold text-brand-800">
                    {formatCurrency(r.netAmountAgorot)} {settings.currency_symbol}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    تراكمي: {formatCurrency(r.cumulativeDueAfterCycleAgorot)}
                  </p>
                </div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-3 rounded-2xl border border-slate-200 bg-white p-3 text-xs font-semibold text-slate-700">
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
                checked={stmtShowRunningBal}
                onChange={(e) => setStmtShowRunningBal(e.target.checked)}
              />
              <span>إظهار الرصيد التراكمي</span>
            </label>
          </div>
          {stmtShowPayments && (
          <div className="space-y-2 pt-2">
            <h4 className="text-xs font-bold text-slate-700">
              سجل الدفعات ({statementPayments.length})
            </h4>
            {statementPayments.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 text-center text-xs text-slate-500">
                لا توجد دفعات مسجلة لهذا المستخدم.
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
                        await deletePayment(p.id);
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
        title={editingPayment ? 'تعديل الدفعة' : 'تسجيل دفعة جديدة'}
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
                await updatePayment(editingPayment.id, {
                  amount_agorot: ag,
                  payment_date: new Date(editPayDateStr).toISOString(),
                  notes: editPayNotes,
                });
                setEditingPayment(null);
              } else if (statementUserId) {
                await addPayment({
                  user_id: statementUserId,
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
            className="min-h-[44px] w-full rounded-xl bg-brand-700 px-4 text-sm font-bold text-white hover:bg-brand-800"
          >
            حفظ تعديل الدفعة
          </button>
        </form>
      </Modal>
    </div>
  );
};
