import React, { useEffect, useMemo, useState } from 'react';
import { Search, UserRound, Zap, Droplets, ArrowUpRight, UsersRound, Plus, Pencil, Save, X } from 'lucide-react';
import { Modal } from '../common/Modal';
import { NumericInput } from '../common/NumericInput';
import { PaymentModal } from '../settings/PaymentModal';
import { formatCurrency, formatDateTimeAr, formatKwh, formatWaterCups, toDateTimeLocalValue } from '../../utils/format';
import { parseCurrencyToAgorot } from '../../utils/math';
import { addUser, archiveOrDeleteUser, getUserFinancialSummary, importElectricityUsersFromWaterResidents, updateUser, type UserFinancialSummary } from '../../db/userService';
import { addWaterPayment, addWaterResident, archiveOrDeleteWaterResident, getWaterResidentFinancialSummary, importWaterResidentsFromElectricityUsers, updateWaterResident, type WaterResidentFinancialSummary } from '../../db/waterService';
import { db } from '../../db/database';
import type { Settings, User, WaterResident } from '../../types/models';

type FilterKey = 'all' | 'electricity' | 'water' | 'linked';
type Person = { key: string; user?: User; resident?: WaterResident; linked: boolean };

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
];

export const PeopleTab: React.FC<PeopleTabProps> = ({ users, residents, settings }) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [selected, setSelected] = useState<Person | null>(null);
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
  const [formMeterName, setFormMeterName] = useState('');
  const [waterExempt, setWaterExempt] = useState(false);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [activity, setActivity] = useState<{ title: string; date: string; detail: string; service: string }[]>([]);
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
    setIncludeElectricity(true); setIncludeWater(false); setFormMeterName(''); setWaterExempt(false); setFormError('');
    setFormOpen(true);
  };
  const startEdit = (person: Person) => {
    setEditing(person); setFormName(person.user?.name ?? person.resident?.name ?? '');
    setFormPhone(person.user?.whatsapp_phone ?? person.resident?.whatsapp_phone ?? '');
    setFormNotes(person.user?.notes ?? ''); setFormWaterNotes(person.resident?.notes ?? '');
    setIncludeElectricity(!!person.user); setIncludeWater(!!person.resident);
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

      let userId = editing?.user?.id ?? null;
      if (includeElectricity) {
        if (userId) await updateUser(userId, { name: formName, whatsapp_phone: formPhone, notes: formNotes });
        else userId = await addUser({ name: formName, whatsapp_phone: formPhone, notes: formNotes });
      } else if (userId) { await archiveOrDeleteUser(userId); userId = null; }

      const residentId = editing?.resident?.id;
      if (includeWater) {
        const residentData = { name: formName, meter_name: formMeterName || `عداد ${formName.trim()}`, whatsapp_phone: formPhone, linked_electricity_user_id: userId, notes: formWaterNotes || (!editing?.user ? formNotes : ''), exempt_from_building_discount: waterExempt };
        if (residentId) await updateWaterResident(residentId, residentData);
        else await addWaterResident(residentData);
      } else if (residentId) await archiveOrDeleteWaterResident(residentId);
      setFormOpen(false); setEditing(null); setSelected(null);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'تعذّر حفظ بيانات الساكن.');
    } finally { setSaving(false); }
  };

  useEffect(() => {
    if (!selected) { setActivity([]); return; }
    let active = true; setActivityLoading(true);
    const load = async () => {
      const rows: { title: string; date: string; detail: string; service: string }[] = [];
      if (selected.user?.id) {
        const [readings, payments] = await Promise.all([
          db.readings.where('user_id').equals(selected.user.id).toArray(),
          db.payments.where('user_id').equals(selected.user.id).toArray(),
        ]);
        for (const reading of readings) {
          const cycle = await db.cycles.get(reading.cycle_id);
          rows.push({ title: 'قراءة كهرباء', date: reading.recorded_at, detail: `${cycle?.title ?? 'دورة'} · استهلاك ${formatKwh(reading.consumption_tenths)} ك.و.س`, service: 'كهرباء' });
        }
        for (const payment of payments) rows.push({ title: 'دفعة كهرباء', date: payment.payment_date, detail: `${formatCurrency(payment.amount_agorot)} ${settings.currency_symbol}`, service: 'كهرباء' });
      }
      if (selected.resident?.id) {
        const [readings, payments] = await Promise.all([
          db.water_readings.where('resident_id').equals(selected.resident.id).toArray(),
          db.water_payments.where('resident_id').equals(selected.resident.id).toArray(),
        ]);
        for (const reading of readings) {
          const cycle = await db.water_cycles.get(reading.water_cycle_id);
          rows.push({ title: 'قراءة مياه', date: reading.recorded_at, detail: `${cycle?.title ?? 'دورة'} · استهلاك ${formatWaterCups(reading.consumption_thousandths)}`, service: 'مياه' });
        }
        for (const payment of payments) rows.push({ title: 'دفعة مياه', date: payment.payment_date, detail: `${formatCurrency(payment.amount_agorot)} ${settings.currency_symbol}`, service: 'مياه' });
      }
      rows.sort((a, b) => b.date.localeCompare(a.date));
      if (active) { setActivity(rows); setActivityLoading(false); }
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
      (filter === 'linked' && person.linked);
    return matchesQuery && matchesFilter;
  });

  const renderBalance = (amount: number | undefined) => {
    if (amount === undefined) return 'جارٍ تحميل الرصيد';
    if (amount > 0) return `مستحق ${formatCurrency(amount)} ${settings.currency_symbol}`;
    if (amount < 0) return `رصيد دائن ${formatCurrency(Math.abs(amount))} ${settings.currency_symbol}`;
    return 'لا يوجد رصيد مستحق';
  };

  return (
    <div className="space-y-4" dir="rtl">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">السكان</h2>
          <p className="mt-1 text-xs text-slate-500">ملف موحد للأشخاص والخدمات المرتبطة بهم</p>
        </div>
        <button type="button" onClick={startCreate} className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-accent-500 px-3 text-xs font-bold text-brand-950 hover:bg-accent-400">
          <Plus className="h-4 w-4" /> إضافة ساكن
        </button>
      </header>

      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-3"><p className="text-[11px] text-slate-500">الأشخاص</p><p className="mt-1 text-lg font-bold tabular-nums">{people.length}</p></div>
        <div className="rounded-2xl border border-brand-100 bg-brand-50 p-3"><p className="text-[11px] text-brand-800">الكهرباء</p><p className="mt-1 text-lg font-bold tabular-nums text-brand-900">{users.length}</p></div>
        <div className="rounded-2xl border border-brand-secondary-100 bg-brand-secondary-50 p-3"><p className="text-[11px] text-brand-secondary-800">المياه</p><p className="mt-1 text-lg font-bold tabular-nums text-brand-secondary-900">{residents.length}</p></div>
      </div>

      {(unlinkedResidents.length > 0 || unlinkedUsers.length > 0) && <details className="rounded-2xl border border-slate-200 bg-white p-3"><summary className="cursor-pointer text-xs font-bold text-slate-700">ربط أو استيراد ملفات موجودة</summary><div className="mt-3 grid gap-2 sm:grid-cols-2">{unlinkedResidents.length > 0 && <button type="button" onClick={() => openImport('water-to-electricity')} className="min-h-11 rounded-xl border border-brand-secondary-200 bg-brand-secondary-50 px-3 text-xs font-bold text-brand-secondary-900">ربط {unlinkedResidents.length} من المياه بالكهرباء</button>}{unlinkedUsers.length > 0 && <button type="button" onClick={() => openImport('electricity-to-water')} className="min-h-11 rounded-xl border border-brand-200 bg-brand-50 px-3 text-xs font-bold text-brand-900">ربط {unlinkedUsers.length} من الكهرباء بالمياه</button>}</div></details>}

      <label className="flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-3">
        <Search className="h-4 w-4 shrink-0 text-slate-400" />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ابحث بالاسم أو الهاتف أو العداد" className="min-h-10 w-full border-0 bg-transparent text-sm outline-none" />
      </label>

      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="تصفية السكان">
        {FILTERS.map((item) => <button key={item.key} type="button" onClick={() => setFilter(item.key)} className={`min-h-10 shrink-0 rounded-full px-3 text-xs font-bold ${filter === item.key ? 'bg-slate-900 text-white' : 'border border-slate-200 bg-white text-slate-600'}`}>{item.label}</button>)}
      </div>

      <div className="space-y-2">
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
            <UsersRound className="mx-auto h-8 w-8 text-slate-300" />
            <p className="mt-2 text-sm font-bold text-slate-700">لا توجد نتائج</p>
            <p className="mt-1 text-xs text-slate-500">جرّب تغيير البحث أو التصفية.</p>
          </div>
        ) : filtered.map((person) => {
          const name = person.user?.name ?? person.resident?.name ?? 'بدون اسم';
          const phone = person.user?.whatsapp_phone ?? person.resident?.whatsapp_phone;
          return (
            <button key={person.key} type="button" onClick={() => setSelected(person)} className="w-full rounded-2xl border border-slate-200 bg-white p-3.5 text-right shadow-xs transition hover:border-slate-300">
              <span className="flex items-start justify-between gap-3">
                <span className="flex min-w-0 items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600"><UserRound className="h-5 w-5" /></span>
                  <span className="min-w-0"><span className="block truncate text-sm font-bold text-slate-900">{name}</span><span className="mt-1 block truncate text-xs text-slate-500">{phone || 'لا يوجد رقم هاتف'}{person.resident?.meter_name ? ` · ${person.resident.meter_name}` : ''}</span></span>
                </span>
                <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400" />
              </span>
              <span className="mt-3 flex flex-wrap gap-2">
                {person.user && <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-1 text-[11px] font-bold text-brand-800"><Zap className="h-3 w-3" /> كهرباء</span>}
                {person.resident && <span className="inline-flex items-center gap-1 rounded-full bg-brand-secondary-50 px-2.5 py-1 text-[11px] font-bold text-brand-secondary-800"><Droplets className="h-3 w-3" /> مياه</span>}
                {person.linked && <span className="rounded-full bg-violet-50 px-2.5 py-1 text-[11px] font-bold text-violet-800">ملف مرتبط</span>}
              </span>
              <span className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-semibold text-slate-600">
                {person.user && <span>رصيد الكهرباء: {renderBalance(electricitySummaries[person.user.id!]?.balanceDueAgorot)}</span>}
                {person.resident && <span>رصيد المياه: {renderBalance(waterSummaries[person.resident.id!]?.balanceDueAgorot)}</span>}
              </span>
            </button>
          );
        })}
      </div>

      <Modal open={!!selected} onClose={() => setSelected(null)} title={selected?.user?.name ?? selected?.resident?.name ?? 'تفاصيل الساكن'}>
        {selected && <div className="space-y-3">
          <p className="text-xs text-slate-500">{selected.user?.whatsapp_phone ?? selected.resident?.whatsapp_phone ?? 'لا يوجد رقم هاتف'}</p>
          <button type="button" onClick={() => startEdit(selected)} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 px-3 text-xs font-bold text-slate-700"><Pencil className="h-4 w-4" /> تعديل الملف</button>
          {selected.user && <section className="rounded-2xl border border-brand-100 bg-brand-50 p-3.5"><h3 className="flex items-center gap-2 text-sm font-bold text-brand-900"><Zap className="h-4 w-4" /> الكهرباء</h3><p className="mt-2 text-xs font-semibold text-brand-900">{renderBalance(electricitySummaries[selected.user.id!]?.balanceDueAgorot)}</p>{selected.user.notes && <p className="mt-2 text-xs text-slate-600">{selected.user.notes}</p>}<button type="button" onClick={() => { setPaymentPerson(selected); setPaymentService('electricity'); }} className="mt-3 min-h-10 rounded-xl bg-brand-700 px-3 text-xs font-bold text-white">تسجيل دفعة كهرباء</button></section>}
          {selected.resident && <section className="rounded-2xl border border-brand-secondary-100 bg-brand-secondary-50 p-3.5"><h3 className="flex items-center gap-2 text-sm font-bold text-brand-secondary-900"><Droplets className="h-4 w-4" /> المياه</h3><p className="mt-2 text-xs font-semibold text-brand-secondary-900">{renderBalance(waterSummaries[selected.resident.id!]?.balanceDueAgorot)}</p><p className="mt-1 text-xs text-slate-600">{selected.resident.meter_name}</p>{selected.resident.linked_electricity_user_id && <p className="mt-1 text-[11px] text-slate-500">الرصيد الموحّد للمياه قد يشمل الكهرباء المرتبطة بهذه الخدمة.</p>}<button type="button" onClick={() => { setPaymentPerson(selected); setPaymentService('water'); setPaymentError(''); }} className="mt-3 min-h-10 rounded-xl bg-brand-secondary-700 px-3 text-xs font-bold text-white">تسجيل دفعة مياه</button></section>}
          {(selected.user?.notes || selected.resident?.notes) && <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">{selected.resident?.notes || selected.user?.notes}</p>}
          <section className="pt-2"><h3 className="text-sm font-bold text-slate-900">سجل القراءات والدفعات</h3>{activityLoading ? <p role="status" className="mt-2 text-xs text-slate-500">جارٍ تحميل السجل…</p> : activity.length === 0 ? <p className="mt-2 rounded-xl bg-slate-50 p-3 text-xs text-slate-500">لا توجد قراءات أو دفعات مسجلة.</p> : <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">{activity.map((item, index) => <div key={`${item.date}-${index}`} className="flex items-start justify-between gap-3 p-3"><div><p className="text-xs font-bold text-slate-800">{item.title} <span className="font-medium text-slate-500">· {item.service}</span></p><p className="mt-1 text-xs text-slate-600">{item.detail}</p></div><time className="shrink-0 text-[10px] text-slate-500">{formatDateTimeAr(item.date)}</time></div>)}</div>}</section>
        </div>}
      </Modal>
      <Modal open={formOpen} onClose={() => setFormOpen(false)} title={editing ? 'تعديل ملف الساكن' : 'إضافة ساكن جديد'}>
        <form onSubmit={savePerson} className="space-y-4">
          <label className="block space-y-1"><span className="text-xs font-bold text-slate-700">الاسم الكامل</span><input autoFocus required value={formName} onChange={(e) => setFormName(e.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" /></label>
          <label className="block space-y-1"><span className="text-xs font-bold text-slate-700">رقم الهاتف أو واتساب</span><input dir="ltr" type="tel" value={formPhone} onChange={(e) => setFormPhone(e.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-left text-sm" /></label>
          <div className="space-y-2"><p className="text-xs font-bold text-slate-700">الخدمات</p><label className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 text-sm"><input type="checkbox" checked={includeElectricity} onChange={(e) => setIncludeElectricity(e.target.checked)} /> الكهرباء</label><label className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 text-sm"><input type="checkbox" checked={includeWater} onChange={(e) => setIncludeWater(e.target.checked)} /> المياه</label></div>
          {includeWater && <><label className="block space-y-1"><span className="text-xs font-bold text-slate-700">اسم عداد المياه</span><input value={formMeterName} onChange={(e) => setFormMeterName(e.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" /></label><label className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 text-xs font-semibold text-slate-700"><input type="checkbox" checked={waterExempt} onChange={(e) => setWaterExempt(e.target.checked)} /> معفى من خصم العمارة</label></>}
          {includeElectricity && <label className="block space-y-1"><span className="text-xs font-bold text-slate-700">ملاحظات الكهرباء</span><textarea value={formNotes} onChange={(e) => setFormNotes(e.target.value)} rows={2} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" /></label>}
          {includeWater && <label className="block space-y-1"><span className="text-xs font-bold text-slate-700">ملاحظات المياه</span><textarea value={formWaterNotes} onChange={(e) => setFormWaterNotes(e.target.value)} rows={2} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" /></label>}
          {formError && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-xs font-bold text-rose-700">{formError}</p>}
          <div className="flex gap-2"><button disabled={saving} type="submit" className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-brand-700 px-4 text-sm font-bold text-white hover:bg-brand-800 disabled:opacity-50"><Save className="h-4 w-4" />{saving ? 'جارٍ الحفظ…' : 'حفظ الملف'}</button><button type="button" onClick={() => setFormOpen(false)} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-700"><X className="h-4 w-4" /> إلغاء</button></div>
        </form>
      </Modal>
      <Modal open={importOpen} onClose={() => setImportOpen(false)} title={importMode === 'water-to-electricity' ? 'ربط سكان المياه بالكهرباء' : 'ربط مستخدمي الكهرباء بالمياه'}>
        <div className="space-y-3">
          <p className="text-xs text-slate-600">اختر الملفات التي تريد ربطها. سيُنشأ سجل الخدمة الناقص مع الاحتفاظ بالسجلات الحالية.</p>
          <div className="max-h-72 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2">{(importMode === 'water-to-electricity' ? unlinkedResidents : unlinkedUsers).map((record) => <label key={record.id} className="flex cursor-pointer items-center gap-3 rounded-lg p-2 text-sm hover:bg-slate-50"><input type="checkbox" checked={importIds.includes(record.id!)} onChange={() => setImportIds((current) => current.includes(record.id!) ? current.filter((id) => id !== record.id) : [...current, record.id!])} /><span className="font-semibold text-slate-800">{record.name}</span></label>)}</div>
          {importError && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-xs font-bold text-rose-700">{importError}</p>}
          <button type="button" disabled={importing || importIds.length === 0} onClick={runImport} className="min-h-11 w-full rounded-xl bg-brand-700 px-4 text-sm font-bold text-white disabled:opacity-50">{importing ? 'جارٍ الربط…' : `ربط ${importIds.length} ملف`}</button>
        </div>
      </Modal>
      <PaymentModal user={paymentService === 'electricity' ? paymentPerson?.user ?? null : null} settings={settings} onClose={() => { setPaymentPerson(null); setPaymentService(null); }} onSaved={() => setRefreshTick((value) => value + 1)} />
      <Modal open={paymentService === 'water' && !!paymentPerson?.resident} onClose={() => { setPaymentPerson(null); setPaymentService(null); }} title={`دفعة مياه · ${paymentPerson?.resident?.name ?? ''}`}>
        <form onSubmit={saveWaterPayment} className="space-y-4">
          <NumericInput label={`المبلغ (${settings.currency_symbol})`} value={paymentAmount} onChange={setPaymentAmount} maxDecimals={2} placeholder="0.00" autoFocus />
          <label className="block space-y-1"><span className="text-xs font-bold text-slate-700">تاريخ الدفع</span><input type="datetime-local" value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" /></label>
          <label className="block space-y-1"><span className="text-xs font-bold text-slate-700">ملاحظة (اختياري)</span><input value={paymentNotes} onChange={(event) => setPaymentNotes(event.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" /></label>
          {paymentError && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-xs font-bold text-rose-700">{paymentError}</p>}
          <button type="submit" className="min-h-11 w-full rounded-xl bg-brand-secondary-700 px-4 text-sm font-bold text-white">حفظ الدفعة</button>
        </form>
      </Modal>
    </div>
  );
};
