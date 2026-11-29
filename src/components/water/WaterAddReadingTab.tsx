import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Droplets } from 'lucide-react';
import { NumericInput } from '../common/NumericInput';
import { UserSearchSelect } from '../common/UserSearchSelect';
import {
  getLastWaterReadingForResident,
  saveWaterReading,
} from '../../db/waterService';
import { formatWaterCups, toDateTimeLocalValue } from '../../utils/format';
import { parseWaterToThousandths } from '../../utils/math';
import type { WaterCycle, WaterResident } from '../../types/models';

interface WaterAddReadingTabProps {
  openCycle: WaterCycle | undefined;
  residents: WaterResident[];
  onGoToCycles: () => void;
  onGoToSettings: () => void;
}

export const WaterAddReadingTab: React.FC<WaterAddReadingTabProps> = ({
  openCycle,
  residents,
  onGoToCycles,
  onGoToSettings,
}) => {
  const [selectedResidentId, setSelectedResidentId] = useState<number>(0);
  const [prevStr, setPrevStr] = useState('');
  const [currStr, setCurrStr] = useState('');
  const [recordedAt, setRecordedAt] = useState(() => toDateTimeLocalValue());
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (selectedResidentId && !residents.some((r) => r.id === selectedResidentId)) {
      setSelectedResidentId(0);
    }
  }, [residents, selectedResidentId]);

  useEffect(() => {
    let cancelled = false;
    if (!selectedResidentId || !openCycle?.id) {
      setPrevStr('');
      setCurrStr('');
      return;
    }
    getLastWaterReadingForResident(selectedResidentId, openCycle.id).then((last) => {
      if (!cancelled) {
        const f = formatWaterCups(last);
        setPrevStr(f);
        setCurrStr(f);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedResidentId, openCycle?.id, successMsg]);

  const deltaThousandths = useMemo(() => {
    const p = parseWaterToThousandths(prevStr);
    const c = parseWaterToThousandths(currStr);
    if (p === null || c === null || c < p) return null;
    return c - p;
  }, [prevStr, currStr]);

  if (!openCycle) {
    return (
      <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center">
        <AlertCircle className="mx-auto h-8 w-8 text-amber-600" />
        <p className="text-sm font-bold text-amber-900">
          لا توجد دورة مياه مفتوحة حالياً
        </p>
        <button
          type="button"
          onClick={onGoToCycles}
          className="min-h-[44px] rounded-xl bg-brand-secondary-700 px-5 text-sm font-bold text-white hover:bg-brand-secondary-800"
        >
          الانتقال لفتح دورة مياه
        </button>
      </div>
    );
  }

  if (residents.length === 0) {
    return (
      <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center">
        <AlertCircle className="mx-auto h-8 w-8 text-amber-600" />
        <p className="text-sm font-bold text-amber-900">
          لا يوجد سكان مسجلون في قسم المياه بعد
        </p>
        <button
          type="button"
          onClick={onGoToSettings}
          className="min-h-[44px] rounded-xl bg-brand-secondary-700 px-5 text-sm font-bold text-white hover:bg-brand-secondary-800"
        >
          إضافة سكان المياه
        </button>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    const p = parseWaterToThousandths(prevStr);
    const c = parseWaterToThousandths(currStr);
    if (p === null || c === null) {
      setError('يرجى إدخال قراءات صحيحة');
      return;
    }
    if (c < p) {
      setError('القراءة الحالية لا يمكن أن تكون أقل من القراءة السابقة');
      return;
    }

    setSaving(true);
    try {
      await saveWaterReading({
        water_cycle_id: openCycle.id!,
        resident_id: selectedResidentId,
        prev_reading_thousandths: p,
        curr_reading_thousandths: c,
        recorded_at: new Date(recordedAt).toISOString(),
        notes,
      });
      setNotes('');
      setRecordedAt(toDateTimeLocalValue());
      setSuccessMsg('تم حفظ قراءة المياه بنجاح');
      setTimeout(() => setSuccessMsg(''), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ القراءة');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
    >
      <header><h1 className="text-lg font-extrabold text-brand-secondary-900">تسجيل قراءة مياه</h1><p className="mt-1 text-xs text-slate-500">أدخل القراءة الحالية وراجع الاستهلاك قبل الحفظ.</p></header>
      <div>
        <label className="mb-1.5 block text-sm font-semibold text-slate-700">
          الساكن / عداد المياه
        </label>
        <UserSearchSelect
          items={residents
            .filter((r) => r.id !== undefined)
            .map((r) => ({ id: r.id!, name: r.name }))}
          value={selectedResidentId}
          onChange={setSelectedResidentId}
          placeholder="ابحث واختر الساكن..."
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <NumericInput
          label="القراءة السابقة (كوب)"
          value={prevStr}
          onChange={setPrevStr}
          maxDecimals={3}
          suffix="كوب"
        />
        <NumericInput
          label="القراءة الحالية (كوب)"
          value={currStr}
          onChange={setCurrStr}
          maxDecimals={3}
          suffix="كوب"
          autoFocus
        />
      </div>

      <div className="flex items-center justify-between rounded-xl border border-brand-secondary-100 bg-brand-secondary-50/70 px-4 py-3 text-brand-secondary-900">
        <div className="flex items-center gap-2">
          <Droplets className="h-5 w-5 text-brand-secondary-700" />
          <div>
            <p className="text-[11px] font-semibold text-brand-secondary-700">الاستهلاك</p>
            <p className="text-lg font-bold tabular-nums">
              {deltaThousandths !== null ? `${formatWaterCups(deltaThousandths)} كوب` : '—'}
            </p>
          </div>
        </div>
      </div>

      <div>
        <label className="mb-1.5 block text-sm font-semibold text-slate-700">
          التاريخ والوقت
        </label>
        <input
          type="datetime-local"
          value={recordedAt}
          onChange={(e) => setRecordedAt(e.target.value)}
          className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm font-semibold"
        />
      </div>

      <div>
        <label className="mb-1.5 block text-sm font-semibold text-slate-700">
          ملاحظة (اختياري)
        </label>
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
        />
      </div>

      {error && (
        <p className="rounded-xl bg-rose-50 p-3 text-xs font-bold text-rose-700">
          {error}
        </p>
      )}
      {successMsg && (
        <p className="flex items-center gap-2 rounded-xl bg-emerald-50 p-3 text-xs font-bold text-emerald-700">
          <CheckCircle2 className="h-4 w-4" />
          <span>{successMsg}</span>
        </p>
      )}

      <button
        type="submit"
        disabled={saving}
        className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 min-h-[48px] w-full rounded-xl bg-brand-secondary-700 px-4 text-base font-bold text-white shadow-lg hover:bg-brand-secondary-800 disabled:opacity-50"
      >
        {saving ? 'جارٍ الحفظ...' : 'حفظ قراءة المياه'}
      </button>
    </form>
  );
};
