import React, { useEffect, useMemo, useState } from 'react';
import { Search, UserRound, Zap, Droplets, ArrowUpRight, UsersRound, Plus, Pencil, Save, X, Clock3, FileText } from 'lucide-react';
import { Modal } from '../common/Modal';
import { LoadingState } from '../common/LoadingState';
import { InlineFeedback } from '../common/InlineFeedback';
import { NumericInput } from '../common/NumericInput';
import { PaymentModal } from '../settings/PaymentModal';
import { formatCurrency, formatDateTimeAr, formatKwh, formatWaterCups, toDateTimeLocalValue } from '../../utils/format';
import { parseCurrencyToAgorot } from '../../utils/math';
import { addUser, archiveOrDeleteUser, getUserFinancialSummary, importElectricityUsersFromWaterResidents, updateUser, type UserFinancialSummary } from '../../db/userService';
import { getUserFullStatement, type UserStatementRow } from '../../db/reportService';
import { addWaterPayment, addWaterResident, archiveOrDeleteWaterResident, getWaterResidentFinancialSummary, importWaterResidentsFromElectricityUsers, updateWaterResident, type WaterResidentFinancialSummary } from '../../db/waterService';
import { db } from '../../db/database';
import type { ResidentCategory, Settings, User, WaterResident } from '../../types/models';

type FilterKey = 'all' | 'electricity' | 'water' | 'linked' | 'unlinked' | 'due';
type Person = { key: string; user?: User; resident?: WaterResident; linked: boolean };
type ReadingHistoryItem = {
  id: string;
  date: string;
  cycleTitle: string;
  previous: number;
  current: number;
  consumption: number;
  notes: string;
};
type PaymentHistoryItem = {
  id: string;
  date: string;
  cycleTitle: string;
  amountAgorot: number;
  notes: string;
};
type WaterCycleSummaryItem = {
  cycleId: number;
  cycleTitle: string;
  cupsThousandths: number;
  elecKwhTenths: number;
  fundFeeAgorot: number;
  finalNetAgorot: number;
};
type PersonHistory = {
  electricityReadings: ReadingHistoryItem[];
  waterReadings: ReadingHistoryItem[];
  electricityCycles: UserStatementRow[];
  waterCycles: WaterCycleSummaryItem[];
  electricityPayments: PaymentHistoryItem[];
  waterPayments: PaymentHistoryItem[];
};
type CycleTrendItem = { title: string; latestDate: string; total: number };
const EMPTY_HISTORY: PersonHistory = {
  electricityReadings: [], waterReadings: [], electricityCycles: [], waterCycles: [], electricityPayments: [], waterPayments: [],
};

interface PeopleTabProps {
  users: User[];
  residents: WaterResident[];
  settings: Settings;
}

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'الكل' },
  { key: 'electricity', label: 'الكهرباء' },
  { key: 'water', label: 'المياه' },
  { key: 'linked', label: 'مرتبطون بالخدمتين' },
  { key: 'unlinked', label: 'ملفات غير مرتبطة' },
  { key: 'due', label: 'عليهم مستحقات' },
];

export const PeopleTab: React.FC<PeopleTabProps> = ({ users, residents, settings }) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [sortByBalance, setSortByBalance] = useState(false);
  const [selected, setSelected] = useState<Person | null>(null);
  const [detailTab, setDetailTab] = useState<'overview' | 'readings' | 'payments'>('overview');
  const [chartShowElec, setChartShowElec] = useState(true);
  const [chartShowWater, setChartShowWater] = useState(true);
  const [electricitySummaries, setElectricitySummaries] = useState<Record<number, UserFinancialSummary>>({});
  const [waterSummaries, setWaterSummaries] = useState<Record<number, WaterResidentFinancialSummary>>({});
  const [editing, setEditing] = useState<Person | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [formName, setFormName] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formWaterNotes, setFormWaterNotes] = useState('');
  const [includeElectricity, setIncludeElectricity] = useState(true);
  const [includeWater, setIncludeWater] = useState(false);
  const [residentCategory, setResidentCategory] = useState<ResidentCategory>('EXTERNAL');
  const [formMeterName, setFormMeterName] = useState('');
  const [waterExempt, setWaterExempt] = useState(false);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<PersonHistory>(EMPTY_HISTORY);
  const [activityLoading, setActivityLoading] = useState(false);
  const [paymentPerson, setPaymentPerson] = useState<Person | null>(null);
  const [paymentService, setPaymentService] = useState<'electricity' | 'water' | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(() => toDateTimeLocalValue());
  const [paymentNotes, setPaymentNotes] = useState('');
  const [paymentError, setPaymentError] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const [importMode, setImportMode] = useState<'water-to-electricity' | 'electricity-to-water'>('water-to-electricity');
  const [importIds, setImportIds] = useState<number[]>([]);
  const [importError, setImportError] = useState('');
  const [importing, setImporting] = useState(false);

  const unlinkedResidents = residents.filter((resident) => resident.linked_electricity_user_id === null);
  const linkedUserIds = new Set(residents.map((resident) => resident.linked_electricity_user_id).filter((id): id is number => id !== null));
  const unlinkedUsers = users.filter((user) => user.id && !linkedUserIds.has(user.id));

  const openImport = (mode: 'water-to-electricity' | 'electricity-to-water') => {
    const records = mode === 'water-to-electricity' ? unlinkedResidents : unlinkedUsers;
    setImportMode(mode);
    setImportIds(records.map((record) => record.id).filter((id): id is number => typeof id === 'number'));
    setImportError(''); setImportOpen(true);
  };
  const runImport = async () => {
    setImporting(true); setImportError('');
    try {
      if (importMode === 'water-to-electricity') await importElectricityUsersFromWaterResidents(importIds);
      else await importWaterResidentsFromElectricityUsers(importIds);
      setImportOpen(false); setRefreshTick((value) => value + 1);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : 'تعذّر استيراد الملفات.');
    } finally { setImporting(false); }
  };

  const startCreate = () => {
    setEditing(null); setFormName(''); setFormPhone(''); setFormNotes(''); setFormWaterNotes('');
    setIncludeElectricity(true); setIncludeWater(false); setResidentCategory('EXTERNAL'); setFormMeterName(''); setWaterExempt(false); setFormError('');
    setFormOpen(true);
  };
  const startEdit = (person: Person) => {
    setEditing(person); setFormName(person.user?.name ?? person.resident?.name ?? '');
    setFormPhone(person.user?.whatsapp_phone ?? person.resident?.whatsapp_phone ?? '');
    setFormNotes(person.user?.notes ?? ''); setFormWaterNotes(person.resident?.notes ?? '');
    setIncludeElectricity(!!person.user); setIncludeWater(!!person.resident);
    setResidentCategory(person.user?.resident_category ?? (person.resident ? 'INTERNAL' : 'EXTERNAL'));
    setFormMeterName(person.resident?.meter_name ?? ''); setWaterExempt(!!person.resident?.exempt_from_building_discount); setFormError('');
    setFormOpen(true);
  };
  const savePerson = async (event: React.FormEvent) => {
    event.preventDefault(); setFormError('');
    if (!formName.trim() || (!includeElectricity && !includeWater)) {
      setFormError('أدخل الاسم واختر خدمة واحدة على الأقل.'); return;
    }
    if (editing && ((editing.user && !includeElectricity) || (editing.resident && !includeWater))) {
      if (!window.confirm('إزالة خدمة من الملف ستؤرشف سجلها مع الاحتفاظ بتاريخها. هل تريد المتابعة؟')) return;
    }
    setSaving(true);
    try {
      const normalizedName = formName.trim();
      const [existingUser, existingResident] = await Promise.all([
        db.users.where('name').equals(normalizedName).first(),
        db.water_residents.where('name').equals(normalizedName).first(),
      ]);
      if (includeElectricity && existingUser?.id !== editing?.user?.id) throw new Error('يوجد مستخدم كهرباء آخر بالاسم نفسه.');
      if (includeWater && existingResident?.id !== editing?.resident?.id) throw new Error('يوجد ساكن مياه آخر بالاسم نفسه.');

      const effectiveCategory: ResidentCategory = includeWater ? 'INTERNAL' : residentCategory;
      let userId = editing?.user?.id ?? null;
      if (includeElectricity) {
        if (userId) await updateUser(userId, { name: formName, whatsapp_phone: formPhone, notes: formNotes, resident_category: effectiveCategory });
        else userId = await addUser({ name: formName, whatsapp_phone: formPhone, notes: formNotes, resident_category: effectiveCategory });
      } else if (userId) { await archiveOrDeleteUser(userId); userId = null; }

      const shouldHaveWaterProfile = includeWater || effectiveCategory === 'INTERNAL';
      const residentId = editing?.resident?.id;
      if (shouldHaveWaterProfile) {
        const defaultMeterLabel = includeWater ? `عداد ${formName.trim()}` : 'خزان خاص (بدون عداد مياه)';
        const residentData = { name: formName, meter_name: formMeterName || defaultMeterLabel, whatsapp_phone: formPhone, linked_electricity_user_id: userId, notes: formWaterNotes || (!editing?.user ? formNotes : ''), exempt_from_building_discount: waterExempt };
        if (residentId) await updateWaterResident(residentId, residentData);
        else await addWaterResident(residentData);
      } else if (residentId) await archiveOrDeleteWaterResident(residentId);
      setFormOpen(false); setEditing(null); setSelected(null);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'تعذّر حفظ بيانات الساكن.');
    } finally { setSaving(false); }
  };

  useEffect(() => {
    if (!selected) { setHistory(EMPTY_HISTORY); setActivityLoading(false); return; }
    let active = true;
    setHistory(EMPTY_HISTORY);
    setActivityLoading(true);
    const load = async () => {
      const [electricityReadings, electricityPayments, waterReadings, waterPayments, cycles, waterCycles, meters, elecStmt, waterAdjs] = await Promise.all([
        selected.user?.id ? db.readings.where('user_id').equals(selected.user.id).toArray() : Promise.resolve([]),
        selected.user?.id ? db.payments.where('user_id').equals(selected.user.id).toArray() : Promise.resolve([]),
        selected.resident?.id ? db.water_readings.where('resident_id').equals(selected.resident.id).toArray() : Promise.resolve([]),
        selected.resident?.id ? db.water_payments.where('resident_id').equals(selected.resident.id).toArray() : Promise.resolve([]),
        db.cycles.toArray(),
        db.water_cycles.toArray(),
        db.meters.toArray(),
        selected.user?.id ? getUserFullStatement(selected.user.id) : Promise.resolve({ rows: [] as UserStatementRow[] }),
        selected.resident?.id ? db.water_cycle_adjustments.where('resident_id').equals(selected.resident.id).toArray() : Promise.resolve([]),
      ]);
      const cycleMap = new Map(cycles.map((cycle) => [cycle.id!, cycle.title]));
      const waterCycleMap = new Map(waterCycles.map((cycle) => [cycle.id!, cycle.title]));
      const waterReadingByCycle = new Map(waterReadings.map((r) => [r.water_cycle_id, r.consumption_thousandths]));
      const mainMeterIds = new Set(meters.filter((meter) => meter.type === 'MAIN').map((meter) => meter.id));
      const nextHistory: PersonHistory = {
        electricityReadings: electricityReadings
          .filter((reading) => mainMeterIds.has(reading.meter_id))
          .map((reading) => ({ id: `er-${reading.id}`, date: reading.recorded_at, cycleTitle: cycleMap.get(reading.cycle_id) ?? 'دورة كهرباء', previous: reading.prev_reading_tenths, current: reading.curr_reading_tenths, consumption: reading.consumption_tenths, notes: reading.notes })),
        waterReadings: waterReadings.map((reading) => ({ id: `wr-${reading.id}`, date: reading.recorded_at, cycleTitle: waterCycleMap.get(reading.water_cycle_id) ?? 'دورة مياه', previous: reading.prev_reading_thousandths, current: reading.curr_reading_thousandths, consumption: reading.consumption_thousandths, notes: reading.notes })),
        electricityCycles: [...elecStmt.rows].reverse(),
        waterCycles: [...waterAdjs]
          .sort((a, b) => b.water_cycle_id - a.water_cycle_id)
          .map((adj) => ({
            cycleId: adj.water_cycle_id,
            cycleTitle: waterCycleMap.get(adj.water_cycle_id) ?? 'دورة مياه',
            cupsThousandths: waterReadingByCycle.get(adj.water_cycle_id) ?? 0,
            elecKwhTenths: adj.electricity_kwh_tenths,
            fundFeeAgorot: adj.fund_fee_agorot ?? 0,
            finalNetAgorot: adj.final_net_amount_agorot,
          })),
        electricityPayments: electricityPayments.map((payment) => ({ id: `ep-${payment.id}`, date: payment.payment_date, cycleTitle: payment.cycle_id ? cycleMap.get(payment.cycle_id) ?? '' : '', amountAgorot: payment.amount_agorot, notes: payment.notes })),
        waterPayments: waterPayments.map((payment) => ({ id: `wp-${payment.id}`, date: payment.payment_date, cycleTitle: payment.water_cycle_id ? waterCycleMap.get(payment.water_cycle_id) ?? '' : '', amountAgorot: payment.amount_agorot, notes: payment.notes })),
      };
      for (const list of [nextHistory.electricityReadings, nextHistory.waterReadings, nextHistory.electricityPayments, nextHistory.waterPayments]) {
        list.sort((a, b) => b.date.localeCompare(a.date));
      }
      if (active) { setHistory(nextHistory); setActivityLoading(false); }
    };
    load().catch(() => { if (active) setActivityLoading(false); });
    return () => { active = false; };
  }, [selected, settings.currency_symbol, refreshTick]);

  useEffect(() => {
    let active = true;
    Promise.all([
      Promise.all(users.filter((u) => u.id).map((u) => getUserFinancialSummary(u.id!))),
      Promise.all(residents.filter((r) => r.id).map((r) => getWaterResidentFinancialSummary(r.id!))),
    ]).then(([electricity, water]) => {
      if (!active) return;
      setElectricitySummaries(Object.fromEntries(electricity.map((item) => [item.userId, item])));
      setWaterSummaries(Object.fromEntries(water.map((item) => [item.residentId, item])));
    });
    return () => { active = false; };
  }, [users, residents, refreshTick]);

  const saveWaterPayment = async (event: React.FormEvent) => {
    event.preventDefault();
    const amount = parseCurrencyToAgorot(paymentAmount);
    if (paymentService !== 'water' || !paymentPerson?.resident?.id || !amount || amount <= 0) {
      setPaymentError('أدخل مبلغاً صحيحاً أكبر من صفر.'); return;
    }
    setPaymentError('');
    try {
      await addWaterPayment({ resident_id: paymentPerson.resident.id, amount_agorot: amount, payment_date: new Date(paymentDate).toISOString(), notes: paymentNotes });
      setPaymentPerson(null); setPaymentService(null); setPaymentAmount(''); setPaymentNotes(''); setRefreshTick((value) => value + 1);
    } catch (error) {
      setPaymentError(error instanceof Error ? error.message : 'تعذّر حفظ الدفعة.');
    }
  };

  const people = useMemo<Person[]>(() => {
    const byUser = new Map<number, Person>();
    users.forEach((user) => {
      const key = `user-${user.id}`;
      byUser.set(user.id!, { key, user, linked: false });
    });
    const result = [...byUser.values()];
    residents.forEach((resident) => {
      const linked = resident.linked_electricity_user_id
        ? byUser.get(resident.linked_electricity_user_id)
        : undefined;
      if (linked) {
        linked.resident = resident;
        linked.linked = true;
      } else {
        result.push({ key: `resident-${resident.id}`, resident, linked: false });
      }
    });
    return result;
  }, [users, residents]);

  const filtered = people.filter((person) => {
    const name = person.user?.name ?? person.resident?.name ?? '';
    const phone = person.user?.whatsapp_phone ?? person.resident?.whatsapp_phone ?? '';
    const matchesQuery = `${name} ${phone} ${person.resident?.meter_name ?? ''}`
      .toLocaleLowerCase('ar').includes(query.trim().toLocaleLowerCase('ar'));
    const matchesFilter = filter === 'all' ||
      (filter === 'electricity' && !!person.user) ||
      (filter === 'water' && !!person.resident) ||
      (filter === 'linked' && person.linked) ||
      (filter === 'unlinked' && !person.linked) ||
      (filter === 'due' && ((person.user && (electricitySummaries[person.user.id!]?.balanceDueAgorot ?? 0) > 0) || (person.resident && (waterSummaries[person.resident.id!]?.balanceDueAgorot ?? 0) > 0)));
    return matchesQuery && matchesFilter;
  }).sort((a, b) => {
    if (sortByBalance) {
      const balance = (person: Person) => person.linked && person.resident
        ? waterSummaries[person.resident.id!]?.balanceDueAgorot ?? 0
        : Math.max(person.user ? electricitySummaries[person.user.id!]?.balanceDueAgorot ?? 0 : 0, person.resident ? waterSummaries[person.resident.id!]?.balanceDueAgorot ?? 0 : 0);
      return balance(b) - balance(a);
    }
    return (a.user?.name ?? a.resident?.name ?? '').localeCompare(b.user?.name ?? b.resident?.name ?? '', 'ar');
  });

  const renderBalance = (amount: number | undefined) => {
    if (amount === undefined) return 'جارٍ تحميل الرصيد';
    if (amount > 0) return `مستحق ${formatCurrency(amount)} ${settings.currency_symbol}`;
    if (amount < 0) return `رصيد دائن ${formatCurrency(Math.abs(amount))} ${settings.currency_symbol}`;
    return 'لا يوجد رصيد مستحق';
  };

  const electricityConsumptionTotal = history.electricityReadings.reduce((sum, item) => sum + item.consumption, 0);
  const waterConsumptionTotal = history.waterReadings.reduce((sum, item) => sum + item.consumption, 0);
  const electricityPaidTotal = history.electricityPayments.reduce((sum, item) => sum + item.amountAgorot, 0);
  const waterPaidTotal = history.waterPayments.reduce((sum, item) => sum + item.amountAgorot, 0);
  const totalPaid = electricityPaidTotal + waterPaidTotal;

  const buildCycleTrend = (items: ReadingHistoryItem[]): CycleTrendItem[] => {
    const totals = new Map<string, CycleTrendItem>();
    for (const item of items) {
      const current = totals.get(item.cycleTitle) ?? { title: item.cycleTitle, latestDate: item.date, total: 0 };
      current.total += item.consumption;
      if (item.date > current.latestDate) current.latestDate = item.date;
      totals.set(item.cycleTitle, current);
    }
    return [...totals.values()].sort((a, b) => a.latestDate.localeCompare(b.latestDate)).slice(-6);
  };
  const electricityTrend = buildCycleTrend(history.electricityReadings);
  const waterTrend = buildCycleTrend(history.waterReadings);

  const renderCombinedTrend = (elecItems: CycleTrendItem[], waterItems: CycleTrendItem[]) => {
    const shortLabel = (title: string) => {
      const m = title.match(/(\d{1,2}\/\d{1,2})/);
      return m ? m[1] : title.slice(0, 8);
    };
    const grouped = new Map<
      string,
      { label: string; latestDate: string; elec: number; water: number }
    >();
    for (const item of elecItems) {
      const lbl = shortLabel(item.title);
      const cur = grouped.get(lbl) ?? {
        label: lbl,
        latestDate: item.latestDate,
        elec: 0,
        water: 0,
      };
      cur.elec += item.total;
      if (item.latestDate > cur.latestDate) cur.latestDate = item.latestDate;
      grouped.set(lbl, cur);
    }
    for (const item of waterItems) {
      const lbl = shortLabel(item.title);
      const cur = grouped.get(lbl) ?? {
        label: lbl,
        latestDate: item.latestDate,
        elec: 0,
        water: 0,
      };
      cur.water += item.total;
      if (item.latestDate > cur.latestDate) cur.latestDate = item.latestDate;
      grouped.set(lbl, cur);
    }
    const merged = [...grouped.values()]
      .sort((a, b) => a.latestDate.localeCompare(b.latestDate))
      .slice(-6);
    if (merged.length < 2) return null;

    const hasElec = merged.some((m) => m.elec > 0);
    const hasWater = merged.some((m) => m.water > 0);
    const showElec = hasElec && chartShowElec;
    const showWater = hasWater && chartShowWater;

    const maxElecVal = showElec ? Math.max(...merged.map((m) => m.elec / 10), 0) : 0;
    const maxWaterVal = showWater ? Math.max(...merged.map((m) => m.water / 1000), 0) : 0;
    const rawMax = Math.max(maxElecVal, maxWaterVal, 1);
    const yMax = Math.ceil(rawMax * 1.15);
    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(yMax * t));

    const svgW = 340;
    const svgH = 190;
    const padL = 32;
    const padR = 10;
    const padT = 18;
    const padB = 28;
    const plotW = svgW - padL - padR;
    const plotH = svgH - padT - padB;
    const groupW = plotW / merged.length;
    const barW = showElec && showWater ? Math.min(18, groupW * 0.36) : Math.min(26, groupW * 0.55);

    return (
      <div
        className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3"
        aria-label="مقارنة استهلاك الكهرباء والمياه عبر الدورات"
      >
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
          {hasElec && (
            <button
              type="button"
              aria-pressed={chartShowElec}
              onClick={() => setChartShowElec((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 transition ${
                chartShowElec
                  ? 'border-orange-300 bg-orange-50 text-orange-800'
                  : 'border-slate-200 bg-slate-50 text-slate-400 line-through'
              }`}
            >
              <span className="h-2.5 w-2.5 bg-orange-500" /> الكهرباء (ك.و.س)
            </button>
          )}
          {hasWater && (
            <button
              type="button"
              aria-pressed={chartShowWater}
              onClick={() => setChartShowWater((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 transition ${
                chartShowWater
                  ? 'border-blue-300 bg-blue-50 text-blue-800'
                  : 'border-slate-200 bg-slate-50 text-slate-400 line-through'
              }`}
            >
              <span className="h-2.5 w-2.5 bg-blue-600" /> المياه (كوب)
            </button>
          )}
        </div>

        <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full overflow-visible">
          {/* Y-axis gridlines & labels */}
          {yTicks.map((tick, idx) => {
            const y = padT + plotH - (tick / yMax) * plotH;
            return (
              <g key={idx}>
                <line
                  x1={padL}
                  y1={y}
                  x2={svgW - padR}
                  y2={y}
                  stroke={idx === 0 ? '#94a3b8' : '#cbd5e1'}
                  strokeWidth={idx === 0 ? 1 : 0.8}
                  strokeDasharray={idx === 0 ? undefined : '2,2'}
                />
                <text
                  x={padL - 5}
                  y={y + 3}
                  textAnchor="end"
                  fontSize="9"
                  fill="#64748b"
                  fontWeight="600"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* Y-axis line */}
          <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="#94a3b8" strokeWidth="1" />

          {/* Grouped bars */}
          {merged.map((m, i) => {
            const cx = padL + groupW * i + groupW / 2;
            const elecVal = m.elec / 10;
            const waterVal = m.water / 1000;
            const elecH = showElec && elecVal > 0 ? Math.max(2, (elecVal / yMax) * plotH) : 0;
            const waterH = showWater && waterVal > 0 ? Math.max(2, (waterVal / yMax) * plotH) : 0;
            const elecX = showElec && showWater ? cx - barW : cx - barW / 2;
            const waterX = showElec && showWater ? cx : cx - barW / 2;

            return (
              <g key={m.label}>
                {showElec && elecVal > 0 && (
                  <>
                    <rect
                      x={elecX}
                      y={padT + plotH - elecH}
                      width={barW}
                      height={elecH}
                      fill="#f97316"
                    />
                    <text
                      x={elecX + barW / 2}
                      y={padT + plotH - elecH - 3}
                      textAnchor="middle"
                      fontSize="8.5"
                      fontWeight="700"
                      fill="#c2410c"
                    >
                      {formatKwh(m.elec)}
                    </text>
                  </>
                )}
                {showWater && waterVal > 0 && (
                  <>
                    <rect
                      x={waterX}
                      y={padT + plotH - waterH}
                      width={barW}
                      height={waterH}
                      fill="#2563eb"
                    />
                    <text
                      x={waterX + barW / 2}
                      y={padT + plotH - waterH - 3}
                      textAnchor="middle"
                      fontSize="8.5"
                      fontWeight="700"
                      fill="#1d4ed8"
                    >
                      {formatWaterCups(m.water)}
                    </text>
                  </>
                )}
                <line
                  x1={cx}
                  y1={padT + plotH}
                  x2={cx}
                  y2={padT + plotH + 3}
                  stroke="#94a3b8"
                  strokeWidth="1"
                />
                <text
                  x={cx}
                  y={padT + plotH + 14}
                  textAnchor="middle"
                  fontSize="9"
                  fontWeight="600"
                  fill="#475569"
                >
                  {m.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    );
  };

  const renderPaymentList = (items: PaymentHistoryItem[], service: 'electricity' | 'water') => {
    if (items.length === 0) {
      return <p className="rounded-xl bg-white/80 p-3 text-xs text-slate-500">لا توجد دفعات مسجلة لهذه الخدمة.</p>;
    }
    return (
      <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
        {items.map((item) => (
          <article key={item.id} className="flex items-start justify-between gap-3 p-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900">دفعة {service === 'electricity' ? 'كهرباء' : 'مياه'}</p>
              <p className="mt-1 flex items-center gap-1 text-[10px] text-slate-500"><Clock3 className="h-3 w-3" />{formatDateTimeAr(item.date)}</p>
              {item.cycleTitle && <p className="mt-1 truncate text-[10px] text-slate-500">{item.cycleTitle}</p>}
              {item.notes && <p className="mt-1 flex items-start gap-1 text-[11px] leading-5 text-slate-500"><FileText className="mt-1 h-3 w-3 shrink-0" />{item.notes}</p>}
            </div>
            <p className="shrink-0 text-sm font-extrabold tabular-nums text-brand-900">{formatCurrency(item.amountAgorot)} {settings.currency_symbol}</p>
          </article>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-5 pb-4" dir="rtl">
      <header className="flex items-end justify-between gap-3 px-1 pt-1">
        <div>
          <p className="text-xs font-bold text-brand-600">إدارة الأشخاص</p>
          <h2 className="mt-0.5 text-2xl font-extrabold tracking-tight text-brand-900">السكان</h2>
          <p className="mt-1 text-xs text-slate-500">ملف موحد للأشخاص والخدمات المرتبطة بهم</p>
        </div>
        <button type="button" onClick={startCreate} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl bg-accent-400 px-3 text-xs font-extrabold text-brand-900 shadow-sm hover:bg-accent-300">
          <Plus className="h-4 w-4" /> إضافة ساكن
        </button>
      </header>

      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm"><p className="text-[11px] text-slate-500">الأشخاص</p><p className="mt-1 text-lg font-extrabold tabular-nums text-brand-900">{people.length}</p></div>
        <div className="rounded-2xl border border-brand-100 bg-brand-50 p-3 shadow-sm"><p className="text-[11px] text-brand-800">الكهرباء</p><p className="mt-1 text-lg font-extrabold tabular-nums text-brand-900">{users.length}</p></div>
        <div className="rounded-2xl border border-brand-secondary-100 bg-brand-secondary-50 p-3 shadow-sm"><p className="text-[11px] text-brand-secondary-800">المياه</p><p className="mt-1 text-lg font-extrabold tabular-nums text-brand-secondary-900">{residents.length}</p></div>
      </div>

      {(unlinkedResidents.length > 0 || unlinkedUsers.length > 0) && <details className="rounded-2xl border border-slate-200 bg-white p-3"><summary className="cursor-pointer text-xs font-bold text-slate-700">ربط أو استيراد ملفات موجودة</summary><div className="mt-3 grid gap-2 sm:grid-cols-2">{unlinkedResidents.length > 0 && <button type="button" onClick={() => openImport('water-to-electricity')} className="min-h-11 rounded-xl border border-brand-secondary-200 bg-brand-secondary-50 px-3 text-xs font-bold text-brand-secondary-900">ربط {unlinkedResidents.length} من المياه بالكهرباء</button>}{unlinkedUsers.length > 0 && <button type="button" onClick={() => openImport('electricity-to-water')} className="min-h-11 rounded-xl border border-brand-200 bg-brand-50 px-3 text-xs font-bold text-brand-900">ربط {unlinkedUsers.length} من الكهرباء بالمياه</button>}</div></details>}

      <label className="flex min-h-12 items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 shadow-sm">
        <Search className="h-4 w-4 shrink-0 text-slate-400" />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ابحث بالاسم أو الهاتف أو العداد" className="min-h-10 w-full border-0 bg-transparent text-sm outline-none" />
      </label>

      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="تصفية السكان">
        {FILTERS.map((item) => <button key={item.key} type="button" aria-pressed={filter === item.key} onClick={() => setFilter(item.key)} className={`min-h-10 shrink-0 rounded-full px-3 text-xs font-bold transition ${filter === item.key ? 'bg-brand-700 text-white' : 'border border-slate-200 bg-white text-slate-600'}`}>{item.label}</button>)}
      </div>

      <div className="flex items-center justify-between px-1 text-xs font-semibold text-slate-500">
        <span className="tabular-nums">{filtered.length} نتيجة</span>
        <label className="flex items-center gap-2">
          <span>الترتيب</span>
          <select aria-label="ترتيب السكان" value={sortByBalance ? 'balance' : 'name'} onChange={(event) => setSortByBalance(event.target.value === 'balance')} className="min-h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs font-bold text-brand-900">
            <option value="name">الاسم</option>
            <option value="balance">الأعلى استحقاقاً</option>
          </select>
        </label>
      </div>
      <div className="space-y-2.5">
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
            <UsersRound className="mx-auto h-8 w-8 text-slate-300" />
            <p className="mt-2 text-sm font-bold text-slate-700">{filter === 'due' ? 'لا توجد أرصدة مستحقة حالياً' : filter === 'unlinked' ? 'جميع الملفات مرتبطة' : 'لا توجد نتائج'}</p>
            <p className="mt-1 text-xs text-slate-500">{filter === 'due' || filter === 'unlinked' ? 'يمكنك اختيار تصفية أخرى لعرض بقية السكان.' : 'جرّب تغيير البحث أو التصفية.'}</p>
          </div>
          ) : filtered.map((person) => {
          const name = person.user?.name ?? person.resident?.name ?? 'بدون اسم';
          const phone = person.user?.whatsapp_phone ?? person.resident?.whatsapp_phone;
          return (
            <button key={person.key} type="button" onClick={() => setSelected(person)} className="w-full rounded-3xl border border-slate-200/80 bg-white p-4 text-right shadow-sm shadow-brand-900/[0.02] transition hover:border-brand-200 hover:bg-brand-50/20">
              <span className="flex items-start justify-between gap-3">
                <span className="flex min-w-0 items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600"><UserRound className="h-5 w-5" /></span>
                  <span className="min-w-0"><span className="block truncate text-sm font-bold text-slate-900">{name}</span><span className="mt-1 block truncate text-xs text-slate-500">{phone || 'لا يوجد رقم هاتف'}{person.resident?.meter_name ? ` · ${person.resident.meter_name}` : ''}</span></span>
                </span>
                <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400" />
              </span>
              <span className="mt-3 flex flex-wrap gap-2">
                <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${person.resident || person.user?.resident_category === 'INTERNAL' ? 'bg-brand-secondary-100 text-brand-secondary-900' : 'bg-slate-100 text-slate-700'}`}>
                  {person.resident || person.user?.resident_category === 'INTERNAL' ? 'ساكن داخلي' : 'جار خارجي'}
                </span>
                {person.user && <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-1 text-[11px] font-bold text-brand-800"><Zap className="h-3 w-3" /> كهرباء</span>}
                {person.resident && <span className="inline-flex items-center gap-1 rounded-full bg-brand-secondary-50 px-2.5 py-1 text-[11px] font-bold text-brand-secondary-800"><Droplets className="h-3 w-3" /> مياه</span>}
                {person.linked && <span className="rounded-full bg-violet-50 px-2.5 py-1 text-[11px] font-bold text-violet-800">ملف مرتبط</span>}
              </span>
              <span className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-semibold text-slate-600">
                {person.resident ? (
                  <span>الرصيد الموحد: {renderBalance(waterSummaries[person.resident.id!]?.balanceDueAgorot)}</span>
                ) : person.user ? (
                  <span>الرصيد: {renderBalance(electricitySummaries[person.user.id!]?.balanceDueAgorot)}</span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>

      <Modal open={!!selected} onClose={() => { setSelected(null); setDetailTab('overview'); }} title={selected?.user?.name ?? selected?.resident?.name ?? 'تفاصيل الساكن'} maxWidthClass="max-w-lg">
        {selected && (() => {
          const unifiedBalance = selected.resident
            ? waterSummaries[selected.resident.id!]?.balanceDueAgorot
            : selected.user
            ? electricitySummaries[selected.user.id!]?.balanceDueAgorot
            : undefined;
          const isInternal = !!(selected.resident || selected.user?.resident_category === 'INTERNAL');
          return (
            <div className="space-y-4">
              {/* Top Profile & Unified Balance Banner */}
              <div className="rounded-2xl bg-brand-700 p-4 text-white shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-bold">
                        {isInternal ? 'ساكن داخلي' : 'جار خارجي'}
                      </span>
                      {selected.resident?.meter_name && (
                        <span className="rounded-full bg-brand-secondary-300/20 px-2.5 py-0.5 text-[11px] font-bold text-brand-secondary-200">
                          {selected.resident.meter_name}
                        </span>
                      )}
                    </div>
                    <p className="mt-2 text-xs text-white/75">
                      {selected.user?.whatsapp_phone ?? selected.resident?.whatsapp_phone ?? 'لا يوجد رقم هاتف'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => startEdit(selected)}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-white/15 px-3 text-xs font-bold text-white hover:bg-white/25"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>تعديل</span>
                  </button>
                </div>

                <div className="mt-4 flex items-end justify-between gap-3 border-t border-white/15 pt-3">
                  <div>
                    <p className="text-[11px] text-white/70">الرصيد الحالي</p>
                    <p className="mt-0.5 text-xl font-extrabold tabular-nums">
                      {renderBalance(unifiedBalance)}
                    </p>
                  </div>
                  {(selected.resident || selected.user) && (
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentPerson(selected);
                        setPaymentService(selected.resident ? 'water' : 'electricity');
                        setPaymentError('');
                      }}
                      className="min-h-10 shrink-0 rounded-xl bg-accent-400 px-3.5 text-xs font-extrabold text-brand-900 shadow-xs hover:bg-accent-300"
                    >
                      + تسجيل دفعة
                    </button>
                  )}
                </div>
              </div>

              {/* 3 Sub-tabs */}
              <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-slate-200 bg-slate-50 p-1">
                <button
                  type="button"
                  onClick={() => setDetailTab('overview')}
                  className={`min-h-10 rounded-xl text-xs font-bold transition ${
                    detailTab === 'overview' ? 'bg-white text-brand-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  نظرة عامة
                </button>
                <button
                  type="button"
                  onClick={() => setDetailTab('readings')}
                  className={`min-h-10 rounded-xl text-xs font-bold transition ${
                    detailTab === 'readings' ? 'bg-white text-brand-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  الدورات ({history.electricityCycles.length + history.waterCycles.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDetailTab('payments')}
                  className={`min-h-10 rounded-xl text-xs font-bold transition ${
                    detailTab === 'payments' ? 'bg-white text-brand-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  الدفعات ({history.electricityPayments.length + history.waterPayments.length})
                </button>
              </div>

              {activityLoading ? (
                <LoadingState label="جارٍ تحميل البيانات…" />
              ) : (
                <>
                  {detailTab === 'overview' && (
                    <div className="space-y-3">
                      <div className={`grid gap-2 ${selected.user && selected.resident ? 'grid-cols-2' : 'grid-cols-1'}`}>
                        {selected.user && (
                          <div className="rounded-2xl border border-brand-100 bg-brand-50 p-3">
                            <p className="flex items-center gap-1 text-[11px] font-semibold text-brand-700">
                              <Zap className="h-3.5 w-3.5" /> إجمالي الكهرباء
                            </p>
                            <p className="mt-1 text-lg font-extrabold tabular-nums text-brand-900">
                              {formatKwh(electricityConsumptionTotal)} ك.و.س
                            </p>
                            <p className="mt-0.5 text-[10px] text-slate-500">{history.electricityReadings.length} قراءة</p>
                          </div>
                        )}
                        {selected.resident && (
                          <div className="rounded-2xl border border-brand-secondary-200 bg-brand-secondary-50 p-3">
                            <p className="flex items-center gap-1 text-[11px] font-semibold text-brand-secondary-800">
                              <Droplets className="h-3.5 w-3.5" /> إجمالي المياه
                            </p>
                            <p className="mt-1 text-lg font-extrabold tabular-nums text-brand-secondary-900">
                              {formatWaterCups(waterConsumptionTotal)} كوب
                            </p>
                            <p className="mt-0.5 text-[10px] text-slate-500">{history.waterReadings.length} قراءة</p>
                          </div>
                        )}
                      </div>

                      {(selected.user?.notes || selected.resident?.notes) && (
                        <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                          {selected.resident?.notes || selected.user?.notes}
                        </p>
                      )}

                      {(electricityTrend.length > 1 || waterTrend.length > 1) && (
                        <section className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-3">
                          <h4 className="text-xs font-extrabold text-brand-900">مقارنة الاستهلاك عبر الدورات</h4>
                          {renderCombinedTrend(electricityTrend, waterTrend)}
                        </section>
                      )}
                    </div>
                  )}

                  {detailTab === 'readings' && (
                    <div className="space-y-3">
                      {selected.resident && (
                        <section className="space-y-2 rounded-2xl border border-brand-secondary-200 bg-brand-secondary-50/60 p-3">
                          <h4 className="flex items-center gap-1.5 text-xs font-extrabold text-brand-secondary-900">
                            <Droplets className="h-4 w-4" /> دورات المياه ({history.waterCycles.length})
                          </h4>
                          {history.waterCycles.length === 0 ? (
                            <p className="rounded-xl bg-white/80 p-3 text-xs text-slate-500">لا توجد دورات مياه مسجلة.</p>
                          ) : (
                            <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
                              {history.waterCycles.map((c) => (
                                <div key={c.cycleId} className="flex items-center justify-between gap-2 p-3 text-xs">
                                  <div className="min-w-0">
                                    <p className="truncate font-bold text-slate-900">{c.cycleTitle}</p>
                                    <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                                      {c.cupsThousandths > 0 ? `${formatWaterCups(c.cupsThousandths)} كوب` : ''}
                                      {c.elecKwhTenths > 0 ? ` · ${formatKwh(c.elecKwhTenths)} ك.و` : ''}
                                      {c.fundFeeAgorot > 0 ? ` · صندوق ${formatCurrency(c.fundFeeAgorot)}` : ''}
                                    </p>
                                  </div>
                                  <span className="shrink-0 text-sm font-extrabold tabular-nums text-brand-secondary-900">
                                    {formatCurrency(c.finalNetAgorot)} {settings.currency_symbol}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </section>
                      )}
                      {selected.user && (
                        <section className="space-y-2 rounded-2xl border border-brand-100 bg-brand-50/60 p-3">
                          <h4 className="flex items-center gap-1.5 text-xs font-extrabold text-brand-900">
                            <Zap className="h-4 w-4" /> دورات الكهرباء ({history.electricityCycles.length})
                          </h4>
                          {history.electricityCycles.length === 0 ? (
                            <p className="rounded-xl bg-white/80 p-3 text-xs text-slate-500">لا توجد دورات كهرباء مسجلة.</p>
                          ) : (
                            <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
                              {history.electricityCycles.map((c) => (
                                <div key={c.cycleId} className="flex items-center justify-between gap-2 p-3 text-xs">
                                  <div className="min-w-0">
                                    <p className="truncate font-bold text-slate-900">{c.cycleTitle}</p>
                                    <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                                      {formatKwh(c.consumptionTenths)} ك.و
                                      {c.serviceFeeAgorot > 0 ? ` · صندوق ${formatCurrency(c.serviceFeeAgorot)}` : ''}
                                      {c.cycleStatus === 'OPEN' ? ' · مفتوحة' : ''}
                                    </p>
                                  </div>
                                  <span className="shrink-0 text-sm font-extrabold tabular-nums text-brand-900">
                                    {formatCurrency(c.netAmountAgorot)} {settings.currency_symbol}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </section>
                      )}
                    </div>
                  )}

                  {detailTab === 'payments' && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between rounded-2xl bg-brand-700 px-4 py-3 text-xs font-bold text-white">
                        <span>مجموع الدفعات المسجلة</span>
                        <span className="text-sm font-extrabold tabular-nums">
                          {formatCurrency(totalPaid)} {settings.currency_symbol}
                        </span>
                      </div>
                      {selected.user && (
                        <div className="space-y-2">
                          <p className="text-xs font-bold text-brand-800">دفعات الكهرباء ({history.electricityPayments.length})</p>
                          {renderPaymentList(history.electricityPayments, 'electricity')}
                        </div>
                      )}
                      {selected.resident && (
                        <div className="space-y-2">
                          <p className="text-xs font-bold text-brand-secondary-900">دفعات المياه ({history.waterPayments.length})</p>
                          {renderPaymentList(history.waterPayments, 'water')}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })()}
      </Modal>
      <Modal open={formOpen} onClose={() => setFormOpen(false)} title={editing ? 'تعديل ملف الساكن' : 'إضافة ساكن جديد'}>
        <form onSubmit={savePerson} className="space-y-4">
          <label className="block space-y-1"><span className="text-xs font-bold text-slate-700">الاسم الكامل</span><input autoFocus required value={formName} onChange={(e) => setFormName(e.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" /></label>
          <label className="block space-y-1"><span className="text-xs font-bold text-slate-700">رقم الهاتف أو واتساب</span><input dir="ltr" type="tel" value={formPhone} onChange={(e) => setFormPhone(e.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-left text-sm" /></label>
          <div className="space-y-2"><p className="text-xs font-bold text-slate-700">التصنيف</p><div className="grid grid-cols-2 gap-2"><button type="button" onClick={() => setResidentCategory('INTERNAL')} className={`min-h-10 rounded-xl border text-xs font-bold ${residentCategory === 'INTERNAL' || includeWater ? 'border-brand-secondary-700 bg-brand-secondary-50 text-brand-secondary-900' : 'border-slate-200 text-slate-600'}`}>ساكن داخلي (عمارة الحرمين)</button><button type="button" disabled={includeWater} onClick={() => setResidentCategory('EXTERNAL')} className={`min-h-10 rounded-xl border text-xs font-bold ${residentCategory === 'EXTERNAL' && !includeWater ? 'border-brand-700 bg-brand-50 text-brand-900' : 'border-slate-200 text-slate-600'} disabled:opacity-40`}>جار خارجي</button></div></div>
          <div className="space-y-2"><p className="text-xs font-bold text-slate-700">الخدمات</p><label className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 text-sm"><input type="checkbox" checked={includeElectricity} onChange={(e) => setIncludeElectricity(e.target.checked)} /> الكهرباء</label><label className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 text-sm"><input type="checkbox" checked={includeWater} onChange={(e) => { setIncludeWater(e.target.checked); if (e.target.checked) setResidentCategory('INTERNAL'); }} /> المياه (عداد مياه)</label></div>
          {includeWater && <><label className="block space-y-1"><span className="text-xs font-bold text-slate-700">اسم عداد المياه</span><input value={formMeterName} onChange={(e) => setFormMeterName(e.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" /></label><label className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 text-xs font-semibold text-slate-700"><input type="checkbox" checked={waterExempt} onChange={(e) => setWaterExempt(e.target.checked)} /> معفى من خصم العمارة</label></>}
          {includeElectricity && <label className="block space-y-1"><span className="text-xs font-bold text-slate-700">ملاحظات الكهرباء</span><textarea value={formNotes} onChange={(e) => setFormNotes(e.target.value)} rows={2} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" /></label>}
          {includeWater && <label className="block space-y-1"><span className="text-xs font-bold text-slate-700">ملاحظات المياه</span><textarea value={formWaterNotes} onChange={(e) => setFormWaterNotes(e.target.value)} rows={2} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" /></label>}
          {formError && <InlineFeedback tone="error" message={formError} />}
          <div className="flex gap-2"><button disabled={saving} type="submit" className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-brand-700 px-4 text-sm font-bold text-white hover:bg-brand-800 disabled:opacity-50"><Save className="h-4 w-4" />{saving ? 'جارٍ الحفظ…' : 'حفظ الملف'}</button><button type="button" onClick={() => setFormOpen(false)} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-700"><X className="h-4 w-4" /> إلغاء</button></div>
        </form>
      </Modal>
      <Modal open={importOpen} onClose={() => setImportOpen(false)} title={importMode === 'water-to-electricity' ? 'ربط سكان المياه بالكهرباء' : 'ربط مستخدمي الكهرباء بالمياه'}>
        <div className="space-y-3">
          <p className="text-xs text-slate-600">اختر الملفات التي تريد ربطها. سيُنشأ سجل الخدمة الناقص مع الاحتفاظ بالسجلات الحالية.</p>
          <div className="max-h-72 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2">{(importMode === 'water-to-electricity' ? unlinkedResidents : unlinkedUsers).map((record) => <label key={record.id} className="flex cursor-pointer items-center gap-3 rounded-lg p-2 text-sm hover:bg-slate-50"><input type="checkbox" checked={importIds.includes(record.id!)} onChange={() => setImportIds((current) => current.includes(record.id!) ? current.filter((id) => id !== record.id) : [...current, record.id!])} /><span className="font-semibold text-slate-800">{record.name}</span></label>)}</div>
          {importError && <InlineFeedback tone="error" message={importError} />}
          <button type="button" disabled={importing || importIds.length === 0} onClick={runImport} className="min-h-11 w-full rounded-xl bg-brand-700 px-4 text-sm font-bold text-white disabled:opacity-50">{importing ? 'جارٍ الربط…' : `ربط ${importIds.length} ملف`}</button>
        </div>
      </Modal>
      <PaymentModal user={paymentService === 'electricity' ? paymentPerson?.user ?? null : null} settings={settings} onClose={() => { setPaymentPerson(null); setPaymentService(null); }} onSaved={() => setRefreshTick((value) => value + 1)} />
      <Modal open={paymentService === 'water' && !!paymentPerson?.resident} onClose={() => { setPaymentPerson(null); setPaymentService(null); }} title={`دفعة مياه · ${paymentPerson?.resident?.name ?? ''}`}>
        <form onSubmit={saveWaterPayment} className="space-y-4">
          <NumericInput label={`المبلغ (${settings.currency_symbol})`} value={paymentAmount} onChange={setPaymentAmount} maxDecimals={2} placeholder="0.00" autoFocus />
          <label className="block space-y-1"><span className="text-xs font-bold text-slate-700">تاريخ الدفع</span><input type="datetime-local" value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" /></label>
          <label className="block space-y-1"><span className="text-xs font-bold text-slate-700">ملاحظة (اختياري)</span><input value={paymentNotes} onChange={(event) => setPaymentNotes(event.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" /></label>
          {paymentError && <InlineFeedback tone="error" message={paymentError} />}
          <button type="submit" className="min-h-11 w-full rounded-xl bg-brand-secondary-700 px-4 text-sm font-bold text-white">حفظ الدفعة</button>
        </form>
      </Modal>
    </div>
  );
};
