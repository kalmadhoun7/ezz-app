import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Banknote,
  CheckCircle2,
  Download,
  Pencil,
  Settings as SettingsIcon,
  UserPlus,
} from 'lucide-react';
import { Modal } from '../common/Modal';
import { InlineFeedback } from '../common/InlineFeedback';
import { NumericInput } from '../common/NumericInput';
import {
  addWaterPayment,
  addWaterResident,
  archiveOrDeleteWaterResident,
  getWaterResidentFinancialSummary,
  importWaterResidentsFromElectricityUsers,
  setWaterSourceElectricityUser,
  updateWaterResident,
  type WaterResidentFinancialSummary,
} from '../../db/waterService';
import { formatCurrency, toDateTimeLocalValue } from '../../utils/format';
import { parseCurrencyToAgorot } from '../../utils/math';
import type { Settings, User, WaterResident } from '../../types/models';

interface WaterResidentsAndSettingsTabProps {
  residents: WaterResident[];
  electricityUsers: User[];
  settings: Settings;
}

export const WaterResidentsAndSettingsTab: React.FC<
  WaterResidentsAndSettingsTabProps
> = ({ residents, electricityUsers, settings }) => {
  const [subTab, setSubTab] = useState<'residents' | 'settings'>('settings');

  const [name, setName] = useState('');
  const [meterName, setMeterName] = useState('');
  const [phone, setPhone] = useState('');
  const [linkedElecId, setLinkedElecId] = useState<number | ''>('');
  const [exemptFromDiscount, setExemptFromDiscount] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const [summaries, setSummaries] = useState<
    Record<number, WaterResidentFinancialSummary>
  >({});
  const [refreshTick, setRefreshTick] = useState(0);

  // Payment modal
  const [payResident, setPayResident] = useState<WaterResident | null>(null);
  const [payAmountStr, setPayAmountStr] = useState('');
  const [payDate, setPayDate] = useState(() => toDateTimeLocalValue());
  const [payNotes, setPayNotes] = useState('');

  // Import from electricity users modal
  const [importOpen, setImportOpen] = useState(false);
  const [selectedImportIds, setSelectedImportIds] = useState<number[]>([]);
  const [importing, setImporting] = useState(false);

  const unlinkedElectricityUsers = useMemo(() => {
    const linkedIds = new Set(
      residents
        .map((r) => r.linked_electricity_user_id)
        .filter((id): id is number => id !== null)
    );
    return electricityUsers.filter((u) => u.id && !linkedIds.has(u.id));
  }, [electricityUsers, residents]);

  // Settings
  const [sourceUserId, setSourceUserId] = useState<number | ''>(
    settings.water_source_electricity_user_id ?? ''
  );

  useEffect(() => {
    Promise.all(residents.map((r) => getWaterResidentFinancialSummary(r.id!))).then(
      (list) => {
        const map: Record<number, WaterResidentFinancialSummary> = {};
        for (const s of list) map[s.residentId] = s;
        setSummaries(map);
      }
    );
  }, [residents, refreshTick]);

  const handleSaveResident = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      const linked = linkedElecId !== '' ? Number(linkedElecId) : null;
      if (editingId !== null) {
        await updateWaterResident(editingId, {
          name,
          meter_name: meterName.trim() || `عداد ${name.trim()}`,
          whatsapp_phone: phone,
          linked_electricity_user_id: linked,
          exempt_from_building_discount: exemptFromDiscount,
        });
        setMsg('تم تحديث بيانات الساكن');
        setEditingId(null);
      } else {
        await addWaterResident({
          name,
          meter_name: meterName,
          whatsapp_phone: phone,
          linked_electricity_user_id: linked,
          exempt_from_building_discount: exemptFromDiscount,
        });
        setMsg('تمت إضافة الساكن بنجاح');
      }
      setName('');
      setMeterName('');
      setPhone('');
      setLinkedElecId('');
      setExemptFromDiscount(false);
      setTimeout(() => setMsg(''), 2500);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'تعذر حفظ الساكن');
    }
  };

  return (
    <div className="space-y-4">
      <header className="px-1"><h1 className="text-xl font-extrabold text-brand-secondary-900">إعدادات المياه</h1><p className="mt-1 text-xs text-slate-500">إدارة الربط بين فاتورة المياه ومصدر الكهرباء</p></header>
      <div className="grid grid-cols-1 gap-1.5 rounded-2xl bg-brand-secondary-100/80 p-1.5">
        <button
          type="button"
          onClick={() => setSubTab('residents')}
          className={`hidden min-h-[44px] rounded-xl text-xs font-bold transition ${
            subTab === 'residents' ? 'bg-white text-brand-secondary-800 shadow-xs' : 'text-slate-600'
          }`}
        >
          سكان المياه والديون
        </button>
        <button
          type="button"
          onClick={() => setSubTab('settings')}
          className={`min-h-[44px] rounded-xl text-xs font-bold transition ${
            subTab === 'settings' ? 'bg-white text-brand-secondary-800 shadow-xs' : 'text-slate-600'
          }`}
        >
          إعدادات الربط
        </button>
      </div>

      {subTab === 'residents' && (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => {
              setSelectedImportIds(
                unlinkedElectricityUsers
                  .map((u) => u.id)
                  .filter((id): id is number => typeof id === 'number')
              );
              setImportOpen(true);
            }}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-brand-secondary-200 bg-brand-secondary-50 px-4 text-xs font-bold text-brand-secondary-800 hover:bg-brand-secondary-100"
          >
            <Download className="h-4 w-4" />
            <span>
              استيراد من مستخدمي الكهرباء ({unlinkedElectricityUsers.length} متاح)
            </span>
          </button>

          <form
            onSubmit={handleSaveResident}
            className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
          >
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <UserPlus className="h-4 w-4 text-brand-secondary-700" />
              <span>{editingId ? 'تعديل ساكن مياه' : 'إضافة ساكن مياه جديد'}</span>
            </h3>

            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="اسم الساكن (إلزامي وفريد)"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm font-semibold"
            />
            <input
              type="text"
              value={meterName}
              onChange={(e) => setMeterName(e.target.value)}
              placeholder="اسم عداد المياه (اختياري)"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
            />
            <input
              type="tel"
              dir="ltr"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="رقم الواتساب (اختياري)"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-right text-sm"
            />
            <select
              value={linkedElecId}
              onChange={(e) =>
                setLinkedElecId(e.target.value ? Number(e.target.value) : '')
              }
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold"
            >
              <option value="">ربط بمستخدم كهرباء (اختياري — لدمج الفاتورتين)</option>
              {electricityUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  مرتبط بـ: {u.name}
                </option>
              ))}
            </select>

            <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={exemptFromDiscount}
                onChange={(e) => setExemptFromDiscount(e.target.checked)}
              />
              <span>مستثنى من خصم العمارة (يُحاسَب بسعر الكوب الكامل قبل الخصم)</span>
            </label>

            {err && <InlineFeedback tone="error" message={err} />}
            {msg && (
              <p className="flex items-center gap-1.5 rounded-xl bg-brand-secondary-50 p-2.5 text-xs font-bold text-brand-secondary-900">
                <CheckCircle2 className="h-4 w-4" />
                <span>{msg}</span>
              </p>
            )}

            <div className="flex gap-2">
              <button
                type="submit"
                className="min-h-[44px] flex-1 rounded-xl bg-brand-secondary-700 px-4 text-sm font-bold text-white hover:bg-brand-secondary-800"
              >
                {editingId ? 'حفظ التعديل' : 'إضافة الساكن'}
              </button>
              {editingId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(null);
                    setName('');
                    setMeterName('');
                    setPhone('');
                    setLinkedElecId('');
                  }}
                  className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-sm font-semibold"
                >
                  إلغاء
                </button>
              )}
            </div>
          </form>

          <div className="space-y-2">
            <h4 className="text-sm font-bold text-slate-800">
              قائمة سكان المياه ({residents.length})
            </h4>
            {residents.map((r) => {
              const sum = summaries[r.id!];
              const bal = sum?.balanceDueAgorot ?? 0;
              const linkedUser = electricityUsers.find(
                (u) => u.id === r.linked_electricity_user_id
              );

              return (
                <div
                  key={r.id}
                  className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <p className="text-sm font-bold text-slate-900">{r.name}</p>
                        {r.exempt_from_building_discount && (
                          <span className="rounded-md bg-accent-100 px-1.5 py-0.5 text-[10px] font-bold text-accent-900">
                            مستثنى من الخصم
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500">
                        {r.meter_name}
                        {linkedUser ? ` • مرتبط بكهرباء: ${linkedUser.name}` : ''}
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                        bal > 0
                          ? 'bg-rose-100 text-rose-700'
                          : 'bg-brand-secondary-100 text-brand-secondary-900'
                      }`}
                    >
                      {bal > 0
                        ? `عليه ${formatCurrency(bal)} ${settings.currency_symbol}`
                        : bal < 0
                        ? `دائن ${formatCurrency(Math.abs(bal))} ${
                            settings.currency_symbol
                          }`
                        : 'مسدد بالكامل'}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 border-t border-slate-100 pt-2">
                    <button
                      type="button"
                      onClick={() => setPayResident(r)}
                      className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand-secondary-50 px-3 text-xs font-bold text-brand-secondary-800 hover:bg-brand-secondary-100"
                    >
                      <Banknote className="h-4 w-4" />
                      <span>تسجيل دفعة موحدة</span>
                    </button>
                    <button
                      type="button"
                      aria-label="تعديل الساكن"
                      onClick={() => {
                        setEditingId(r.id!);
                        setName(r.name);
                        setMeterName(r.meter_name);
                        setPhone(r.whatsapp_phone ?? '');
                        setLinkedElecId(r.linked_electricity_user_id ?? '');
                        setExemptFromDiscount(!!r.exempt_from_building_discount);
                      }}
                      className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="أرشفة الساكن"
                      onClick={async () => {
                        if (window.confirm(`هل تريد أرشفة/حذف "${r.name}"؟`)) {
                          await archiveOrDeleteWaterResident(r.id!);
                        }
                      }}
                      className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Archive className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {subTab === 'settings' && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <SettingsIcon className="h-4 w-4 text-brand-secondary-700" />
            <span>ربط مصدر فاتورة الكهرباء للمياه</span>
          </h3>
          <p className="text-xs text-slate-500">
            اختر مستخدم الكهرباء الذي يمثّل عداد المياه/البئر (مثل عمارة الحرمين) ليتم
            احتساب سعر الكوب من فاتورته تلقائياً عند إقفال دورة المياه.
          </p>
          <select
            value={sourceUserId}
            onChange={(e) =>
              setSourceUserId(e.target.value ? Number(e.target.value) : '')
            }
            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold"
          >
            <option value="">اختر مستخدم الكهرباء...</option>
            {electricityUsers.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={async () => {
              await setWaterSourceElectricityUser(
                sourceUserId !== '' ? Number(sourceUserId) : null
              );
              setMsg('تم حفظ الربط بنجاح');
              setTimeout(() => setMsg(''), 2500);
            }}
            className="min-h-[44px] w-full rounded-xl bg-brand-secondary-700 px-4 text-sm font-bold text-white"
          >
            حفظ الإعدادات
          </button>
          {msg && (
            <p className="rounded-xl bg-brand-secondary-50 p-2.5 text-xs font-bold text-brand-secondary-900">
              {msg}
            </p>
          )}
        </div>
      )}

      <Modal
        open={!!payResident}
        onClose={() => setPayResident(null)}
        title={`تسجيل دفعة موحدة — ${payResident?.name ?? ''}`}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!payResident?.id) return;
            const ag = parseCurrencyToAgorot(payAmountStr);
            if (!ag || ag <= 0) return;
            await addWaterPayment({
              resident_id: payResident.id,
              amount_agorot: ag,
              payment_date: new Date(payDate).toISOString(),
              notes: payNotes,
            });
            setPayAmountStr('');
            setPayNotes('');
            setPayResident(null);
            setRefreshTick((t) => t + 1);
          }}
          className="space-y-4"
        >
          <NumericInput
            label={`المبلغ المدفوع (${settings.currency_symbol})`}
            value={payAmountStr}
            onChange={setPayAmountStr}
            maxDecimals={2}
            placeholder="0.00"
            autoFocus
          />
          <input
            type="datetime-local"
            value={payDate}
            onChange={(e) => setPayDate(e.target.value)}
            className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm font-semibold"
          />
          <input
            type="text"
            value={payNotes}
            onChange={(e) => setPayNotes(e.target.value)}
            placeholder="ملاحظة (اختياري)"
            className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
          />
          <button
            type="submit"
            className="min-h-[48px] w-full rounded-xl bg-brand-secondary-700 px-4 text-sm font-bold text-white"
          >
            حفظ الدفعة
          </button>
        </form>
      </Modal>
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="استيراد من مستخدمي الكهرباء"
      >
        {unlinkedElectricityUsers.length === 0 ? (
          <p className="py-4 text-center text-xs font-semibold text-slate-600">
            جميع مستخدمي الكهرباء مرتبطون بالفعل بسكان المياه.
          </p>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-700">
                اختر السكان لاستيرادهم وربطهم تلقائياً:
              </span>
              <button
                type="button"
                onClick={() => {
                  const allIds = unlinkedElectricityUsers
                    .map((u) => u.id)
                    .filter((id): id is number => typeof id === 'number');
                  setSelectedImportIds(
                    selectedImportIds.length === allIds.length ? [] : allIds
                  );
                }}
                className="font-bold text-brand-secondary-700 hover:underline"
              >
                {selectedImportIds.length === unlinkedElectricityUsers.length
                  ? 'إلغاء تحديد الكل'
                  : 'تحديد الكل'}
              </button>
            </div>

            <div className="max-h-64 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 p-2">
              {unlinkedElectricityUsers.map((u) => {
                const checked = selectedImportIds.includes(u.id!);
                return (
                  <label
                    key={u.id}
                    className="flex cursor-pointer items-center gap-2.5 rounded-lg p-2 hover:bg-slate-50"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedImportIds((prev) =>
                          checked
                            ? prev.filter((id) => id !== u.id)
                            : [...prev, u.id!]
                        )
                      }
                    />
                    <span className="text-xs font-bold text-slate-800">{u.name}</span>
                  </label>
                );
              })}
            </div>

            <button
              type="button"
              disabled={importing || selectedImportIds.length === 0}
              onClick={async () => {
                setImporting(true);
                try {
                  const count = await importWaterResidentsFromElectricityUsers(
                    selectedImportIds
                  );
                  setMsg(`تم استيراد وربط ${count} ساكن بنجاح`);
                  setImportOpen(false);
                  setTimeout(() => setMsg(''), 2500);
                } catch (error) {
                  setErr(
                    error instanceof Error ? error.message : 'تعذر استيراد السكان'
                  );
                } finally {
                  setImporting(false);
                }
              }}
              className="min-h-[44px] w-full rounded-xl bg-brand-secondary-700 px-4 text-sm font-bold text-white hover:bg-brand-secondary-800 disabled:opacity-50"
            >
              {importing
                ? 'جاري الاستيراد...'
                : `استيراد المحددين (${selectedImportIds.length})`}
            </button>
          </div>
        )}
      </Modal>
    </div>
  );
};
