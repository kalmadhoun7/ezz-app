import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Droplets, Pencil, Plus, Trash2 } from 'lucide-react';
import { Modal } from '../common/Modal';
import { NumericInput } from '../common/NumericInput';
import { UserSearchSelect } from '../common/UserSearchSelect';
import { InlineFeedback } from '../common/InlineFeedback';
import { EditWaterReadingModal } from './EditWaterReadingModal';
import {
  deleteWaterReading,
  getLastWaterReadingForResident,
  saveWaterReading,
} from '../../db/waterService';
import { formatDateTimeAr, formatWaterCups, toDateTimeLocalValue } from '../../utils/format';
import { parseWaterToThousandths } from '../../utils/math';
import type { WaterCycle, WaterReading, WaterResident } from '../../types/models';

interface WaterAddReadingTabProps {
  openCycle: WaterCycle | undefined;
  readings?: WaterReading[];
  residents: WaterResident[];
  preselectedResidentId?: number | null;
  onGoToCycles: () => void;
  onGoToSettings: () => void;
}

export const WaterAddReadingTab: React.FC<WaterAddReadingTabProps> = ({
  openCycle,
  readings = [],
  residents,
  preselectedResidentId,
  onGoToCycles,
  onGoToSettings,
}) => {
  const [addModalOpen, setAddModalOpen] = useState(Boolean(preselectedResidentId));
  const [showAllOpenReadings, setShowAllOpenReadings] = useState(false);
  const [editingReading, setEditingReading] = useState<WaterReading | null>(null);
  const [selectedResidentId, setSelectedResidentId] = useState<number>(preselectedResidentId ?? 0);
  const [prevStr, setPrevStr] = useState('');
  const [currStr, setCurrStr] = useState('');
  const [recordedAt, setRecordedAt] = useState(() => toDateTimeLocalValue());
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (preselectedResidentId) {
      setSelectedResidentId(preselectedResidentId);
      setAddModalOpen(true);
    }
  }, [preselectedResidentId]);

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
      <div className="space-y-3 rounded-3xl border border-accent-200 bg-accent-50 p-6 text-center">
        <AlertCircle className="mx-auto h-8 w-8 text-accent-700" />
        <p className="text-sm font-bold text-brand-900">
          لا توجد دورة مياه مفتوحة حالياً
        </p>
        <button
          type="button"
          onClick={onGoToCycles}
          className="min-h-[44px] rounded-xl bg-brand-700 px-5 text-sm font-bold text-white hover:bg-brand-800"
        >
          الانتقال لفتح دورة مياه
        </button>
      </div>
    );
  }

  if (residents.length === 0) {
    return (
      <div className="space-y-3 rounded-3xl border border-accent-200 bg-accent-50 p-6 text-center">
        <AlertCircle className="mx-auto h-8 w-8 text-accent-700" />
        <p className="text-sm font-bold text-brand-900">
          لا يوجد سكان مسجلون في قسم المياه بعد
        </p>
        <button
          type="button"
          onClick={onGoToSettings}
          className="min-h-[44px] rounded-xl bg-brand-700 px-5 text-sm font-bold text-white hover:bg-brand-800"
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
      setAddModalOpen(false);
      setSuccessMsg('تم حفظ قراءة المياه بنجاح');
      setTimeout(() => setSuccessMsg(''), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ القراءة');
    } finally {
      setSaving(false);
    }
  };

  const recentReadings = useMemo(
    () =>
      [...readings].sort(
        (a, b) => b.recorded_at.localeCompare(a.recorded_at) || (b.id ?? 0) - (a.id ?? 0)
      ),
    [readings]
  );
  const visibleReadings = showAllOpenReadings ? recentReadings : recentReadings.slice(0, 5);

  return (
    <div className="space-y-4 pb-4">
      <div className="flex items-center justify-between gap-3 rounded-3xl border border-brand-secondary-200 bg-white p-4 shadow-sm">
        <div>
          <p className="text-xs font-bold text-brand-secondary-700">{openCycle.title}</p>
          <h2 className="mt-0.5 text-lg font-extrabold text-brand-900">قراءات المياه</h2>
          <p className="text-xs text-slate-500">{readings.length} قراءة مسجلة في الدورة المفتوحة</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setSelectedResidentId(0);
            setError('');
            setAddModalOpen(true);
          }}
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl bg-accent-400 px-4 text-xs font-extrabold text-brand-900 shadow-sm hover:bg-accent-300"
        >
          <Plus className="h-4 w-4" />
          <span>إضافة قراءة</span>
        </button>
      </div>

      {successMsg && <InlineFeedback tone="success" message={successMsg} />}

      <section className="space-y-3 rounded-3xl border border-brand-secondary-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold text-brand-900">قراءات دورة المياه المفتوحة</h3>
            <p className="mt-0.5 text-xs text-slate-500">{readings.length} قراءة مسجلة، الأحدث أولاً</p>
          </div>
          <span className="rounded-full bg-brand-secondary-100 px-3 py-1 text-xs font-bold text-brand-800">
            {readings.length}
          </span>
        </div>
        {visibleReadings.length === 0 ? (
          <p className="rounded-2xl bg-brand-secondary-50 p-4 text-center text-sm text-slate-500">
            لم تُسجل قراءات في هذه الدورة بعد.
          </p>
        ) : (
          <div className="space-y-2">
            {visibleReadings.map((reading) => {
              const resident = residents.find((item) => item.id === reading.resident_id);
              return (
                <article
                  key={reading.id}
                  className="rounded-2xl border border-brand-secondary-200 bg-brand-secondary-50 p-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold text-brand-900">
                        {resident?.name ?? 'ساكن غير معروف'}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {formatDateTimeAr(reading.recorded_at)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <span className="ml-1 rounded-lg bg-brand-700 px-2.5 py-1.5 text-xs font-bold text-white">
                        {formatWaterCups(reading.consumption_thousandths)} كوب
                      </span>
                      <button
                        type="button"
                        aria-label={`إضافة قراءة جديدة لـ ${resident?.name ?? ''}`}
                        title="إضافة قراءة جديدة لهذا الساكن"
                        onClick={() => {
                          setSelectedResidentId(reading.resident_id);
                          setError('');
                          setAddModalOpen(true);
                        }}
                        className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-400 text-brand-900 hover:bg-accent-300"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`تعديل قراءة ${resident?.name ?? ''}`}
                        onClick={() => setEditingReading(reading)}
                        className="flex h-10 w-10 items-center justify-center rounded-xl text-brand-700 hover:bg-brand-secondary-200"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`حذف قراءة ${resident?.name ?? ''}`}
                        onClick={async () => {
                          if (!window.confirm('هل تريد حذف قراءة المياه هذه؟')) return;
                          await deleteWaterReading(reading.id!);
                        }}
                        className="flex h-10 w-10 items-center justify-center rounded-xl text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                    <p className="rounded-xl bg-white px-3 py-2 text-slate-600">
                      السابقة: <strong className="text-brand-900">{formatWaterCups(reading.prev_reading_thousandths)}</strong>
                    </p>
                    <p className="rounded-xl bg-white px-3 py-2 text-slate-600">
                      الحالية: <strong className="text-brand-900">{formatWaterCups(reading.curr_reading_thousandths)}</strong>
                    </p>
                  </div>
                  {reading.notes && <p className="mt-2 text-xs text-slate-600">ملاحظة: {reading.notes}</p>}
                </article>
              );
            })}
          </div>
        )}
        {readings.length > 5 && (
          <button
            type="button"
            onClick={() => setShowAllOpenReadings((value) => !value)}
            className="min-h-10 w-full rounded-xl border border-brand-secondary-300 text-sm font-bold text-brand-800"
          >
            {showAllOpenReadings ? 'عرض أحدث 5 قراءات' : `عرض كل القراءات (${readings.length})`}
          </button>
        )}
      </section>

      <Modal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title="تسجيل قراءة مياه جديدة"
        maxWidthClass="max-w-lg"
      >
      <form
        onSubmit={handleSubmit}
        className="space-y-4"
      >
      <div>
        <label className="mb-1.5 block text-sm font-bold text-brand-900">الساكن / عداد المياه</label>
        <UserSearchSelect
          items={residents
            .filter((r) => r.id !== undefined)
            .map((r) => ({ id: r.id!, name: r.name }))}
          value={selectedResidentId}
          onChange={setSelectedResidentId}
          placeholder="ابحث واختر الساكن..."
        />
      </div>

      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-extrabold text-brand-900">قراءة العداد</h2>
          <p className="mt-0.5 text-[11px] text-slate-500">تأكد من القراءة السابقة ثم أدخل الرقم الظاهر على العداد.</p>
        </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3">
        <NumericInput
          label="القراءة السابقة (كوب)"
          value={prevStr}
          onChange={setPrevStr}
          maxDecimals={3}
          suffix="كوب"
        />
        <p className="mb-1 mt-1 text-[10px] text-slate-500">تُعبّأ بآخر قراءة للساكن ويمكن تعديلها.</p>
        </div>
        <div className="rounded-2xl border border-brand-secondary-200 bg-brand-secondary-50/60 p-3">
        <NumericInput
          label="القراءة الحالية (كوب)"
          value={currStr}
          onChange={setCurrStr}
          maxDecimals={3}
          suffix="كوب"
          autoFocus
        />
        </div>
      </div>
      </section>

      <div className="rounded-2xl bg-brand-700 p-4 text-white shadow-sm shadow-brand-900/10">
        <p className="text-xs font-bold text-white/70">ملخص القراءة</p>
        <div className="mt-3 flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-secondary-300/15 text-brand-secondary-300"><Droplets className="h-5 w-5" /></span>
          <div>
            <p className="text-[11px] font-semibold text-white/65">استهلاك المياه</p>
            <p className="mt-0.5 text-xl font-extrabold tabular-nums text-white">
              {deltaThousandths !== null ? `${formatWaterCups(deltaThousandths)} كوب` : '—'}
            </p>
          </div>
        </div>
      </div>

      <details className="group rounded-2xl border border-slate-200 bg-slate-50/60">
        <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between px-4 text-sm font-bold text-brand-800">
          تفاصيل إضافية <span className="text-xs font-medium text-slate-500 group-open:hidden">التاريخ والملاحظة</span>
        </summary>
        <div className="space-y-3 border-t border-slate-200 px-4 py-4">
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">التاريخ والوقت</label>
            <input type="datetime-local" value={recordedAt} onChange={(e) => setRecordedAt(e.target.value)} className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold" />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">ملاحظة (اختياري)</label>
            <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="أي تفاصيل إضافية..." className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm" />
          </div>
        </div>
      </details>

      {error && <InlineFeedback tone="error" message={error} />}
      {successMsg && <InlineFeedback tone="success" message={successMsg} />}

      <button
        type="submit"
        disabled={saving}
        className="min-h-[48px] w-full rounded-2xl bg-accent-400 px-4 text-base font-extrabold text-brand-900 shadow-sm transition hover:bg-accent-300 disabled:opacity-50"
      >
        {saving ? 'جارٍ الحفظ...' : 'حفظ قراءة المياه'}
      </button>
    </form>
      </Modal>

      <EditWaterReadingModal
        reading={editingReading}
        residents={residents}
        onClose={() => setEditingReading(null)}
        onSaved={() => setEditingReading(null)}
      />
    </div>
  );
};
