import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Droplets } from 'lucide-react';
import { NumericInput } from '../common/NumericInput';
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
  const [selectedResidentId, setSelectedResidentId] = useState<number>(
    residents[0]?.id ?? 0
  );
  const [prevStr, setPrevStr] = useState('');
  const [currStr, setCurrStr] = useState('');
  const [recordedAt, setRecordedAt] = useState(() => toDateTimeLocalValue());
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (residents.length > 0 && !residents.some((r) => r.id === selectedResidentId)) {
      setSelectedResidentId(residents[0].id!);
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
          className="min-h-[44px] rounded-xl bg-sky-700 px-5 text-sm font-bold text-white hover:bg-sky-800"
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
          className="min-h-[44px] rounded-xl bg-sky-700 px-5 text-sm font-bold text-white hover:bg-sky-800"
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
      <div>
        <label className="mb-1.5 block text-sm font-semibold text-slate-700">
          الساكن / عداد المياه
        </label>
        <select
          value={selectedResidentId}
          onChange={(e) => setSelectedResidentId(Number(e.target.value))}
          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-900"
        >
          {residents.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} ({r.meter_name})
            </option>
          ))}
        </select>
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

      <div className="flex items-center justify-between rounded-xl border border-sky-100 bg-sky-50/70 px-4 py-3 text-sky-900">
        <div className="flex items-center gap-2">
          <Droplets className="h-5 w-5 text-sky-700" />
          <div>
            <p className="text-[11px] font-semibold text-sky-700">الاستهلاك</p>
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
        className="min-h-[48px] w-full rounded-xl bg-sky-700 px-4 text-base font-bold text-white shadow-sm hover:bg-sky-800 disabled:opacity-50"
      >
        {saving ? 'جارٍ الحفظ...' : 'حفظ قراءة المياه'}
      </button>
    </form>
  );
};
