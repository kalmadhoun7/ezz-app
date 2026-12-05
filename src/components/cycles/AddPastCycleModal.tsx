import React, { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { Modal } from '../common/Modal';
import { NumericInput } from '../common/NumericInput';
import {
  createHistoricalClosedCycle,
  getClosedElectricityCycleEditData,
  updateHistoricalClosedCycle,
} from '../../db/cycleService';
import { getReopenDraft, reopenCycle } from '../../db/closingEngine';
import { formatCurrency, formatKwh, toDateTimeLocalValue } from '../../utils/format';
import { parseCurrencyToAgorot, parseKwhToTenths } from '../../utils/math';
import type { Cycle, Meter, Settings, User } from '../../types/models';

interface AddPastCycleModalProps {
  open: boolean;
  onClose: () => void;
  mainMeter: Meter | undefined;
  users: User[];
  settings: Settings;
  editingCycle?: Cycle | null;
  canReopenAsActive?: boolean;
}

export const AddPastCycleModal: React.FC<AddPastCycleModalProps> = ({
  open,
  onClose,
  mainMeter,
  users,
  settings,
  editingCycle = null,
  canReopenAsActive = false,
}) => {
  const [title, setTitle] = useState('');
  const [startDate, setStartDate] = useState(() => toDateTimeLocalValue());
  const [endDate, setEndDate] = useState(() => toDateTimeLocalValue());
  const [openStr, setOpenStr] = useState('');
  const [closeStr, setCloseStr] = useState('');
  const [priceStr, setPriceStr] = useState(() =>
    formatCurrency(settings.default_kwh_price_agorot)
  );
  const [billAmountStr, setBillAmountStr] = useState('');
  const [userKwhStrs, setUserKwhStrs] = useState<Record<number, string>>({});
  const [userDiscStrs, setUserDiscStrs] = useState<Record<number, string>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setError('');
    if (editingCycle?.id) {
      setTitle(editingCycle.title);
      setStartDate(toDateTimeLocalValue(editingCycle.start_date));
      setEndDate(
        toDateTimeLocalValue(editingCycle.end_date ?? editingCycle.closed_at ?? undefined)
      );
      setOpenStr(
        formatKwh(editingCycle.bill_prev_tenths ?? editingCycle.opening_reading_tenths)
      );
      setCloseStr(
        formatKwh(
          editingCycle.bill_curr_tenths ?? editingCycle.closing_reading_tenths ?? 0
        )
      );
      setPriceStr(formatCurrency(editingCycle.kwh_price_agorot));
      setBillAmountStr(
        editingCycle.bill_amount_agorot != null
          ? formatCurrency(editingCycle.bill_amount_agorot)
          : ''
      );
      Promise.all([
        getClosedElectricityCycleEditData(editingCycle.id),
        getReopenDraft(editingCycle.id),
      ]).then(([{ userEntries }, draft]) => {
        if (cancelled) return;
        if (draft) {
          if (
            editingCycle.bill_prev_tenths == null &&
            draft.billPrevTenths > 0
          ) {
            setOpenStr(formatKwh(draft.billPrevTenths));
          }
          if (
            editingCycle.bill_curr_tenths == null &&
            editingCycle.closing_reading_tenths == null &&
            draft.billCurrTenths > 0
          ) {
            setCloseStr(formatKwh(draft.billCurrTenths));
          }
          if (
            editingCycle.bill_amount_agorot == null &&
            draft.billAmountAgorot > 0
          ) {
            setBillAmountStr(formatCurrency(draft.billAmountAgorot));
          }
        }
        const kStrs: Record<number, string> = {};
        const dStrs: Record<number, string> = {};
        for (const e of userEntries) {
          if (e.kwh_tenths > 0) kStrs[e.user_id] = formatKwh(e.kwh_tenths);
          if (e.discount_kwh_tenths > 0)
            dStrs[e.user_id] = formatKwh(e.discount_kwh_tenths);
        }
        setUserKwhStrs(kStrs);
        setUserDiscStrs(dStrs);
      });
    } else {
      setTitle('');
      setStartDate(toDateTimeLocalValue());
      setEndDate(toDateTimeLocalValue());
      setOpenStr('');
      setCloseStr('');
      setPriceStr(formatCurrency(settings.default_kwh_price_agorot));
      setBillAmountStr('');
      setUserKwhStrs({});
      setUserDiscStrs({});
    }
    return () => {
      cancelled = true;
    };
  }, [open, editingCycle?.id]);

  if (!mainMeter) return null;

  const totalEnteredKwh = users.reduce(
    (s, u) => s + (parseKwhToTenths(userKwhStrs[u.id!] ?? '') ?? 0),
    0
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const opening = parseKwhToTenths(openStr);
    const closing = parseKwhToTenths(closeStr);
    const price = parseCurrencyToAgorot(priceStr);
    const billAmt = parseCurrencyToAgorot(billAmountStr) ?? 0;

    if (opening === null || closing === null) {
      setError('يرجى إدخال القراءة الافتتاحية والختامية');
      return;
    }
    if (closing < opening) {
      setError('القراءة الختامية لا يمكن أن تكون أقل من الافتتاحية');
      return;
    }
    if (!price || price <= 0) {
      setError('يرجى إدخال سعر الكيلو');
      return;
    }

    const entries = users.map((u) => ({
      user_id: u.id!,
      kwh_tenths: parseKwhToTenths(userKwhStrs[u.id!] ?? '') ?? 0,
      discount_kwh_tenths: parseKwhToTenths(userDiscStrs[u.id!] ?? '') ?? 0,
    }));

    setSaving(true);
    try {
      if (editingCycle?.id) {
        await updateHistoricalClosedCycle({
          cycleId: editingCycle.id,
          title: title.trim() || undefined,
          start_date: new Date(startDate).toISOString(),
          end_date: new Date(endDate).toISOString(),
          opening_reading_tenths: opening,
          closing_reading_tenths: closing,
          kwh_price_agorot: price,
          bill_amount_agorot: billAmt,
          userEntries: entries,
        });
      } else {
        await createHistoricalClosedCycle({
          meter_id: mainMeter.id!,
          title: title.trim() || undefined,
          start_date: new Date(startDate).toISOString(),
          end_date: new Date(endDate).toISOString(),
          opening_reading_tenths: opening,
          closing_reading_tenths: closing,
          kwh_price_agorot: price,
          bill_amount_agorot: billAmt,
          userEntries: entries,
        });
      }
      setTitle('');
      setOpenStr('');
      setCloseStr('');
      setBillAmountStr('');
      setUserKwhStrs({});
      setUserDiscStrs({});
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ الدورة السابقة');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`إضافة دورة سابقة (مغلقة) — ${mainMeter.name}`}
      maxWidthClass="max-w-xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder='اسم الدورة (اختياري، مثال: دورة "07/11/2026 - 14/11/2026")'
          className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-xs font-semibold"
        />

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              تاريخ البداية
            </label>
            <input
              type="datetime-local"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-2 text-xs font-semibold"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              تاريخ النهاية
            </label>
            <input
              type="datetime-local"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-2 text-xs font-semibold"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <NumericInput
            label="القراءة الافتتاحية"
            value={openStr}
            onChange={setOpenStr}
            suffix="kwh"
            placeholder="0.0"
          />
          <NumericInput
            label="القراءة الختامية"
            value={closeStr}
            onChange={setCloseStr}
            suffix="kwh"
            placeholder="0.0"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <NumericInput
            label={`سعر الكيلو (${settings.currency_symbol})`}
            value={priceStr}
            onChange={setPriceStr}
            maxDecimals={2}
          />
          <NumericInput
            label={`مبلغ الفاتورة (${settings.currency_symbol})`}
            value={billAmountStr}
            onChange={setBillAmountStr}
            maxDecimals={2}
            placeholder="0.00"
          />
        </div>

        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <div className="flex items-center justify-between text-xs font-bold text-slate-800">
            <span>سحب وخصم المستخدمين في الدورة:</span>
            <span className="tabular-nums text-brand-700">
              المجموع: {formatKwh(totalEnteredKwh)} kwh
            </span>
          </div>
          <div className="space-y-2">
            {users.map((u) => (
              <div
                key={u.id}
                className="grid grid-cols-3 items-center gap-2 rounded-xl bg-white p-2"
              >
                <span className="truncate text-xs font-bold text-slate-900">
                  {u.name}
                </span>
                <NumericInput
                  placeholder="السحب"
                  value={userKwhStrs[u.id!] ?? ''}
                  onChange={(v) => setUserKwhStrs((p) => ({ ...p, [u.id!]: v }))}
                  suffix="kwh"
                />
                <NumericInput
                  placeholder="خصم"
                  value={userDiscStrs[u.id!] ?? ''}
                  onChange={(v) => setUserDiscStrs((p) => ({ ...p, [u.id!]: v }))}
                  suffix="kwh"
                />
              </div>
            ))}
          </div>
        </div>

        {error && (
          <p className="rounded-xl bg-rose-50 p-2.5 text-xs font-bold text-rose-700">
            {error}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          {editingCycle?.id && canReopenAsActive && (
            <button
              type="button"
              disabled={saving}
              onClick={async () => {
                if (
                  !window.confirm(
                    'هل تريد إرجاع هذه الدورة إلى دورة نشطة (مفتوحة)؟'
                  )
                )
                  return;
                setError('');
                setSaving(true);
                try {
                  await reopenCycle(editingCycle.id!);
                  onClose();
                } catch (err) {
                  setError(
                    err instanceof Error ? err.message : 'تعذر إعادة فتح الدورة'
                  );
                } finally {
                  setSaving(false);
                }
              }}
              className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-accent-300 bg-accent-50 px-4 text-xs font-bold text-accent-900 hover:bg-accent-100"
            >
              <RotateCcw className="h-4 w-4" />
              <span>إعادة فتح كدورة نشطة</span>
            </button>
          )}
          <button
            type="submit"
            disabled={saving}
            className="min-h-[48px] flex-1 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {saving
              ? 'جارٍ الحفظ...'
              : editingCycle
              ? 'حفظ تعديلات الدورة المغلقة'
              : 'حفظ الدورة السابقة في الأرشيف'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
