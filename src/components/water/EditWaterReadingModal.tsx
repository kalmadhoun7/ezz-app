import React, { useEffect, useState } from 'react';
import { Pencil } from 'lucide-react';
import { Modal } from '../common/Modal';
import { NumericInput } from '../common/NumericInput';
import { InlineFeedback } from '../common/InlineFeedback';
import { saveWaterReading } from '../../db/waterService';
import { formatWaterCups, toDateTimeLocalValue } from '../../utils/format';
import { parseWaterToThousandths } from '../../utils/math';
import type { WaterReading, WaterResident } from '../../types/models';

interface Props {
  reading: WaterReading | null;
  residents: WaterResident[];
  onClose: () => void;
  onSaved: () => void;
}

export const EditWaterReadingModal: React.FC<Props> = ({ reading, residents, onClose, onSaved }) => {
  const [previous, setPrevious] = useState('');
  const [current, setCurrent] = useState('');
  const [recordedAt, setRecordedAt] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!reading) return;
    setPrevious(formatWaterCups(reading.prev_reading_thousandths));
    setCurrent(formatWaterCups(reading.curr_reading_thousandths));
    setRecordedAt(toDateTimeLocalValue(reading.recorded_at));
    setNotes(reading.notes);
    setError('');
  }, [reading]);

  const resident = residents.find((item) => item.id === reading?.resident_id);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!reading) return;
    const previousValue = parseWaterToThousandths(previous);
    const currentValue = parseWaterToThousandths(current);
    if (previousValue === null || currentValue === null) { setError('أدخل قراءات صحيحة.'); return; }
    if (currentValue < previousValue) { setError('القراءة الحالية لا يمكن أن تكون أقل من القراءة السابقة.'); return; }
    setSaving(true);
    setError('');
    try {
      await saveWaterReading({
        water_cycle_id: reading.water_cycle_id,
        resident_id: reading.resident_id,
        prev_reading_thousandths: previousValue,
        curr_reading_thousandths: currentValue,
        recorded_at: new Date(recordedAt).toISOString(),
        notes,
      });
      onSaved();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'تعذر حفظ تعديل القراءة.');
    } finally {
      setSaving(false);
    }
  };

  return <Modal open={!!reading} onClose={onClose} title="تعديل قراءة المياه">
    <form onSubmit={handleSave} className="space-y-4">
      <div className="rounded-xl bg-brand-secondary-50 p-3"><p className="text-xs text-slate-500">الساكن</p><p className="mt-1 font-bold text-brand-900">{resident?.name ?? 'ساكن غير معروف'}</p></div>
      <div className="grid grid-cols-2 gap-3">
        <NumericInput label="القراءة السابقة" value={previous} onChange={setPrevious} suffix="كوب" maxDecimals={3} />
        <NumericInput label="القراءة الحالية" value={current} onChange={setCurrent} suffix="كوب" maxDecimals={3} />
      </div>
      <div><label className="mb-1.5 block text-sm font-semibold text-slate-700">التاريخ والوقت</label><input type="datetime-local" value={recordedAt} onChange={(event) => setRecordedAt(event.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold" /></div>
      <div><label className="mb-1.5 block text-sm font-semibold text-slate-700">ملاحظة (اختياري)</label><input type="text" value={notes} onChange={(event) => setNotes(event.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm" /></div>
      {error && <InlineFeedback tone="error" message={error} />}
      <button type="submit" disabled={saving} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-700 px-4 text-sm font-bold text-white disabled:opacity-50"><Pencil className="h-4 w-4" />{saving ? 'جارٍ الحفظ...' : 'حفظ التعديل'}</button>
    </form>
  </Modal>;
};
