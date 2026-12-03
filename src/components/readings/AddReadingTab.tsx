import React, { useEffect, useMemo, useState } from 'react';
import { Gauge, AlertCircle, Plus, Pencil, Trash2 } from 'lucide-react';
import { Modal } from '../common/Modal';
import { NumericInput } from '../common/NumericInput';
import { UserSearchSelect } from '../common/UserSearchSelect';
import { InlineFeedback } from '../common/InlineFeedback';
import { GapDetectionModal } from './GapDetectionModal';
import { OverlapDetectionModal } from './OverlapDetectionModal';
import { EditReadingModal } from './EditReadingModal';
import { formatCurrency, formatDateTimeAr, formatKwh, toDateTimeLocalValue } from '../../utils/format';
import { computeAmountAgorot, parseKwhToTenths } from '../../utils/math';
import { getLastReadingForMeter } from '../../db/cycleService';
import {
  addReading,
  deleteReading,
  detectMainMeterGap,
  detectMainMeterOverlap,
  type OverlapCandidate,
  type OverlapResolution,
} from '../../db/readingService';
import type { Cycle, Meter, Reading, Settings, User } from '../../types/models';

interface AddReadingTabProps {
  activeMainMeter: Meter | undefined;
  subMeters: Meter[];
  openCycle: Cycle | undefined;
  readings?: Reading[];
  users: User[];
  settings: Settings;
  preselectedUserId?: number | null;
  onReadingSaved: () => void;
  onGoToCycles: () => void;
  onGoToSettings: () => void;
  onGoToMeters: () => void;
}

export const AddReadingTab: React.FC<AddReadingTabProps> = ({
  activeMainMeter,
  subMeters,
  openCycle,
  readings = [],
  users,
  settings,
  preselectedUserId,
  onReadingSaved,
  onGoToCycles,
  onGoToSettings,
  onGoToMeters,
}) => {
  const [addModalOpen, setAddModalOpen] = useState(Boolean(preselectedUserId));
  const [showAllOpenReadings, setShowAllOpenReadings] = useState(false);
  const [editingReading, setEditingReading] = useState<Reading | null>(null);
  const [selectedDetailsUser, setSelectedDetailsUser] = useState<User | null>(null);
  const [meterMode, setMeterMode] = useState<'MAIN' | 'SUB'>('MAIN');
  const [selectedSubMeterId, setSelectedSubMeterId] = useState<number>(0);
  const [selectedUserId, setSelectedUserId] = useState<number>(
    preselectedUserId ?? 0
  );
  const [prevStr, setPrevStr] = useState('');
  const [currStr, setCurrStr] = useState('');
  const [recordedAt, setRecordedAt] = useState(() => toDateTimeLocalValue());
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [saving, setSaving] = useState(false);

  const [gapPrompt, setGapPrompt] = useState<{
    lastRecordedTenths: number;
    enteredPrevTenths: number;
    gapTenths: number;
  } | null>(null);

  const [overlapPrompt, setOverlapPrompt] = useState<{
    overlappingReadings: OverlapCandidate[];
    enteredPrevTenths: number;
    enteredCurrTenths: number;
    deltaTenths: number;
    affectedCount: number;
    nextCandidate?: OverlapCandidate;
    prevCandidate?: OverlapCandidate;
  } | null>(null);

  const [anomalyConfirm, setAnomalyConfirm] = useState<string | null>(null);

  useEffect(() => {
    if (preselectedUserId) {
      setSelectedUserId(preselectedUserId);
      setAddModalOpen(true);
    }
  }, [preselectedUserId]);

  // Sync default sub-meter and default user when switching mode or sub-meter
  useEffect(() => {
    if (meterMode === 'SUB' && subMeters.length > 0) {
      const sub =
        subMeters.find((s) => s.id === selectedSubMeterId) ?? subMeters[0];
      if (sub.id !== selectedSubMeterId) {
        setSelectedSubMeterId(sub.id!);
      }
      if (sub.default_user_id) {
        setSelectedUserId(sub.default_user_id);
      }
    }
  }, [meterMode, subMeters, selectedSubMeterId]);

  // Auto-fill previous & current reading for selected meter with last recorded reading
  const targetMeterId =
    meterMode === 'MAIN' ? activeMainMeter?.id : selectedSubMeterId;

  useEffect(() => {
    let cancelled = false;
    if (!targetMeterId || !openCycle?.id) {
      setPrevStr('');
      setCurrStr('');
      return;
    }
    getLastReadingForMeter(targetMeterId, openCycle.id).then((lastTenths) => {
      if (!cancelled) {
        const formatted = formatKwh(lastTenths);
        setPrevStr(formatted);
        setCurrStr(formatted);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [targetMeterId, openCycle?.id, successMsg]);

  const adjustFieldByTenth = (
    currentStr: string,
    setter: (val: string) => void,
    deltaTenths: number
  ) => {
    const current = parseKwhToTenths(currentStr) ?? 0;
    const next = Math.max(0, current + deltaTenths);
    setter(formatKwh(next));
  };

  const preview = useMemo(() => {
    const prev = parseKwhToTenths(prevStr);
    const curr = parseKwhToTenths(currStr);
    if (prev === null || curr === null || curr <= prev || !openCycle) {
      return null;
    }
    const delta = curr - prev;
    const costAgorot = computeAmountAgorot(delta, openCycle.kwh_price_agorot);
    return { delta, costAgorot };
  }, [prevStr, currStr, openCycle]);

  if (!activeMainMeter) {
    return (
      <div className="space-y-3 rounded-3xl border border-dashed border-brand-200 bg-white p-7 text-center shadow-sm">
        <AlertCircle className="mx-auto h-9 w-9 text-brand-400" />
        <p className="text-base font-extrabold text-brand-900">لا يوجد عداد رئيسي نشط</p>
        <p className="text-xs text-slate-500">أضف عداداً رئيسياً أولاً حتى تتمكن من تسجيل القراءات.</p>
        <button type="button" onClick={onGoToMeters} className="min-h-11 rounded-xl bg-brand-700 px-5 text-sm font-bold text-white hover:bg-brand-800">إدارة العدادات</button>
      </div>
    );
  }

  if (!openCycle) {
    return (
      <div className="space-y-3 rounded-3xl border border-accent-200 bg-accent-50 p-6 text-center">
        <AlertCircle className="mx-auto h-8 w-8 text-accent-700" />
        <p className="text-sm font-bold text-brand-900">
          لا توجد دورة مفتوحة حالياً للعداد "{activeMainMeter.name}"
        </p>
        <p className="text-xs text-brand-700">
          يجب فتح دورة جديدة أولاً قبل تسجيل القراءات.
        </p>
        <button
          type="button"
          onClick={onGoToCycles}
          className="min-h-[44px] rounded-xl bg-brand-700 px-5 text-sm font-bold text-white hover:bg-brand-800"
        >
          الانتقال لفتح دورة جديدة
        </button>
      </div>
    );
  }

  if (users.length === 0) {
    return (
      <div className="space-y-3 rounded-3xl border border-accent-200 bg-accent-50 p-6 text-center">
        <AlertCircle className="mx-auto h-8 w-8 text-accent-700" />
        <p className="text-sm font-bold text-brand-900">
          لا يوجد مستخدمون مسجلون بعد
        </p>
        <p className="text-xs text-brand-700">
          أضف المستخدمين أولاً من تبويب الإعدادات والمستخدمين.
        </p>
        <button
          type="button"
          onClick={onGoToSettings}
          className="min-h-[44px] rounded-xl bg-brand-700 px-5 text-sm font-bold text-white hover:bg-brand-800"
        >
          إضافة مستخدمين
        </button>
      </div>
    );
  }

  const executeSave = async (
    gapResolution:
      | { mode: 'NONE' }
      | { mode: 'PENDING_GAP' }
      | { mode: 'ASSIGN_TO_USER'; gap_user_id: number },
    overlapResolution: OverlapResolution = 'NONE'
  ) => {
    const prevTenths = parseKwhToTenths(prevStr)!;
    const currTenths = parseKwhToTenths(currStr)!;
    setSaving(true);
    setError('');
    try {
      await addReading(
        {
          cycle_id: openCycle.id!,
          meter_id: targetMeterId!,
          user_id: selectedUserId,
          prev_reading_tenths: prevTenths,
          curr_reading_tenths: currTenths,
          recorded_at: new Date(recordedAt).toISOString(),
          notes,
        },
        gapResolution,
        overlapResolution
      );
      setCurrStr('');
      setNotes('');
      setRecordedAt(toDateTimeLocalValue());
      setGapPrompt(null);
      setOverlapPrompt(null);
      setAnomalyConfirm(null);
      setAddModalOpen(false);
      setSuccessMsg('تم حفظ القراءة بنجاح');
      setTimeout(() => setSuccessMsg(''), 3000);
      onReadingSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ أثناء الحفظ');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent, bypassAnomaly = false) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    if (!targetMeterId) {
      setError('يرجى اختيار العداد');
      return;
    }
    if (!selectedUserId) {
      setError('يرجى اختيار المستخدم');
      return;
    }

    const prevTenths = parseKwhToTenths(prevStr);
    const currTenths = parseKwhToTenths(currStr);
    if (prevTenths === null || currTenths === null) {
      setError('يرجى إدخال القراءة السابقة والحالية بشكل صحيح');
      return;
    }
    if (currTenths < prevTenths) {
      setError('القراءة الحالية لا يمكن أن تكون أقل من القراءة السابقة');
      return;
    }
    if (currTenths === prevTenths) {
      setError('القراءة الحالية لا يمكن أن تساوي القراءة السابقة (السحب يجب أن يكون أكبر من 0.0)');
      return;
    }

    const delta = currTenths - prevTenths;
    if (!bypassAnomaly) {
      if (delta > settings.anomaly_threshold_tenths) {
        setAnomalyConfirm(
          `تنبيه: كمية السحب (${formatKwh(delta)} ك.و) تتجاوز حد التنبيه (${formatKwh(
            settings.anomaly_threshold_tenths
          )} ك.و). هل أنت متأكد من صحة القراءة؟`
        );
        return;
      }
    }

    // Check for gap or overlap on MAIN meter
    if (meterMode === 'MAIN') {
      const gap = await detectMainMeterGap(
        openCycle.id!,
        activeMainMeter.id!,
        prevTenths
      );
      if (gap) {
        setGapPrompt({
          lastRecordedTenths: gap.lastRecordedTenths,
          enteredPrevTenths: prevTenths,
          gapTenths: gap.gapTenths,
        });
        return;
      }

      const overlap = await detectMainMeterOverlap(
        openCycle.id!,
        activeMainMeter.id!,
        prevTenths,
        currTenths
      );
      if (overlap) {
        setOverlapPrompt({
          overlappingReadings: overlap.overlappingReadings,
          enteredPrevTenths: prevTenths,
          enteredCurrTenths: currTenths,
          deltaTenths: currTenths - prevTenths,
          affectedCount: overlap.affectedCount,
          nextCandidate: overlap.nextCandidate,
          prevCandidate: overlap.prevCandidate,
        });
        return;
      }
    }

    await executeSave({ mode: 'NONE' });
  };

  const recentReadings = useMemo(
    () => [...readings].sort((a, b) => b.sequence_order - a.sequence_order || (b.id ?? 0) - (a.id ?? 0)),
    [readings]
  );
  const visibleReadings = showAllOpenReadings ? recentReadings : recentReadings.slice(0, 5);

  const handleDeleteReading = async (reading: Reading) => {
    const msg = reading.linked_sub_reading_id
      ? 'حذف هذه القراءة سيحذف القراءة المرتبطة بالعداد الفرعي أيضاً. هل تريد المتابعة؟'
      : 'هل تريد حذف هذه القراءة؟';
    if (!window.confirm(msg)) return;
    await deleteReading(reading.id!);
  };

  return (
    <div className="space-y-4 pb-4">
      <div className="flex items-center justify-between gap-3 rounded-3xl border border-brand-secondary-200 bg-white p-4 shadow-sm">
        <div>
          <p className="text-xs font-bold text-brand-600">{openCycle.title}</p>
          <h2 className="mt-0.5 text-lg font-extrabold text-brand-900">قراءات الكهرباء</h2>
          <p className="text-xs text-slate-500">{readings.length} قراءة مسجلة في الدورة المفتوحة</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setSelectedUserId(0);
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
            <h3 className="text-base font-extrabold text-brand-900">قراءات الدورة المفتوحة</h3>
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
              const user = users.find((item) => item.id === reading.user_id);
              return (
                <article
                  key={reading.id}
                  className="rounded-2xl border border-brand-secondary-200 bg-brand-secondary-50 p-3"
                >
                  <div
                    onClick={() => {
                      if (user) setSelectedDetailsUser(user);
                    }}
                    className="flex items-center justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-sm font-bold text-brand-900 leading-snug break-words">
                        {user?.name ?? 'مستخدم غير معروف'}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
                        <span className="font-bold text-accent-700 tabular-nums" dir="ltr">
                          {formatKwh(reading.consumption_tenths)} kwh
                        </span>
                        <span className="text-slate-500 tabular-nums" dir="ltr">
                          {formatKwh(reading.prev_reading_tenths)} → {formatKwh(reading.curr_reading_tenths)}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {formatDateTimeAr(reading.recorded_at)}
                          {reading.is_system_generated_from_loss ? ' · قراءة تسوية' : ''}
                        </span>
                      </div>
                      {reading.notes && (
                        <p className="text-[11px] text-slate-500">ملاحظة: {reading.notes}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        aria-label={`إضافة قراءة جديدة لـ ${user?.name ?? ''}`}
                        title="إضافة قراءة جديدة لهذا المستخدم"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedUserId(reading.user_id);
                          setError('');
                          setAddModalOpen(true);
                        }}
                        className="p-2 rounded-xl bg-accent-600 text-white hover:bg-accent-700"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`تعديل قراءة ${user?.name ?? ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingReading(reading);
                        }}
                        className="p-2 rounded-xl border border-brand-secondary-200 bg-brand-secondary-50 text-brand-900 hover:bg-brand-secondary-100"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`حذف قراءة ${user?.name ?? ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteReading(reading);
                        }}
                        className="p-2 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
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

      {/* قائمة المستخدمين الذين لم تسجل لهم قراءات في الدورة الحالية */}
      {(() => {
        const usersWithoutReadings = users.filter(
          (user) => user.id !== undefined && !recentReadings.some((r) => r.user_id === user.id)
        );
        return (
          <section className="rounded-3xl border border-brand-secondary-200 bg-white p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-brand-900">
                مستخدمون بدون قراءة في الدورة الحالية ({usersWithoutReadings.length})
              </h3>
              <span className="text-xs text-slate-500">اضغط + لإضافة قراءة</span>
            </div>

            {usersWithoutReadings.length === 0 ? (
              <p className="text-sm text-emerald-700 py-3 text-center font-semibold">
                تم تسجيل قراءات لجميع المستخدمين في هذه الدورة.
              </p>
            ) : (
              <div className="space-y-2">
                {usersWithoutReadings.map((user) => (
                  <div
                    key={user.id}
                    className="w-full flex items-center justify-between gap-3 p-3.5 rounded-2xl border border-brand-secondary-200 bg-white"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-sm font-bold text-brand-900 leading-snug break-words">
                        {user.name}
                      </div>
                      <div className="text-xs text-slate-500">لم تُسجّل قراءة بعد</div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedUserId(user.id!);
                        setAddModalOpen(true);
                      }}
                      className="p-2 rounded-xl bg-accent-600 hover:bg-accent-700 text-white shrink-0"
                      title="إضافة قراءة"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })()}

      {/* مودل تفاصيل المستخدم وقراءاته في الدورة الحالية */}
      <Modal
        open={Boolean(selectedDetailsUser)}
        onClose={() => setSelectedDetailsUser(null)}
        title={selectedDetailsUser ? `قراءات ${selectedDetailsUser.name}` : 'تفاصيل المستخدم'}
        maxWidthClass="max-w-lg"
      >
        {selectedDetailsUser && (
          <div className="space-y-3">
            {(() => {
              const userReadings = recentReadings.filter((r) => r.user_id === selectedDetailsUser.id);
              const totalUserKwh = userReadings.reduce((sum, r) => sum + r.consumption_tenths, 0);
              return (
                <>
                  <div className="rounded-xl bg-brand-secondary-50 p-3 flex items-center justify-between">
                    <span className="text-xs text-slate-600">إجمالي الاستهلاك في الدورة</span>
                    <span className="text-sm font-bold text-accent-700 tabular-nums" dir="ltr">
                      {formatKwh(totalUserKwh)} kwh
                    </span>
                  </div>

                  {userReadings.length === 0 ? (
                    <p className="text-sm text-slate-500 text-center py-4">
                      لا توجد قراءات مسجلة لهذا المستخدم في الدورة الحالية.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-80 overflow-y-auto">
                      {userReadings.map((r) => (
                        <div
                          key={r.id ?? `${r.user_id}-${r.recorded_at}`}
                          className="rounded-xl border border-brand-secondary-200 p-3 flex items-center justify-between gap-2"
                        >
                          <div className="space-y-0.5">
                            <div className="text-xs font-bold text-brand-900 tabular-nums" dir="ltr">
                              {formatKwh(r.prev_reading_tenths)} → {formatKwh(r.curr_reading_tenths)}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {formatDateTimeAr(r.recorded_at)}
                            </div>
                          </div>
                          <span className="text-sm font-bold text-accent-700 tabular-nums shrink-0" dir="ltr">
                            {formatKwh(r.consumption_tenths)} kwh
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        )}
      </Modal>

      <Modal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title="تسجيل قراءة كهرباء جديدة"
        maxWidthClass="max-w-lg"
      >
      <div className="space-y-4">
      {/* Main / Sub Toggle */}
      <div className="grid grid-cols-2 gap-2 rounded-2xl border border-brand-secondary-200 bg-brand-secondary-50 p-1.5">
        <button
          type="button"
          onClick={() => setMeterMode('MAIN')}
          className={`min-h-[44px] rounded-xl text-sm font-bold transition ${
            meterMode === 'MAIN'
              ? 'bg-brand-700 text-white shadow-sm'
              : 'text-slate-600 hover:bg-white/70 hover:text-brand-900'
          }`}
        >
          عداد رئيسي
        </button>
        <button
          type="button"
          disabled={subMeters.length === 0}
          onClick={() => setMeterMode('SUB')}
          className={`min-h-[44px] rounded-xl text-sm font-bold transition disabled:opacity-45 ${
            meterMode === 'SUB'
              ? 'bg-brand-700 text-white shadow-sm'
              : 'text-slate-600 hover:bg-white/70 hover:text-brand-900'
          }`}
        >
          عداد فرعي {subMeters.length === 0 ? '(لا يوجد)' : ''}
        </button>
      </div>

      <form
        onSubmit={(e) => handleSubmit(e, false)}
        className="space-y-5 rounded-3xl border border-slate-200/80 bg-white p-4 shadow-sm shadow-brand-900/[0.04] sm:p-5"
      >
        {meterMode === 'SUB' && subMeters.length > 0 && (
          <div>
            <label className="mb-1.5 block text-sm font-bold text-brand-900">العداد الفرعي</label>
            <select
              value={selectedSubMeterId}
              onChange={(e) => setSelectedSubMeterId(Number(e.target.value))}
              className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 focus:border-brand-500 focus:outline-none"
            >
              {subMeters.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] font-medium text-brand-700">
              سيتم تزامن الاستهلاك تلقائياً مع العداد الرئيسي دون احتسابه مرتين.
            </p>
          </div>
        )}

        <div>
          <label className="mb-1.5 block text-sm font-bold text-brand-900">المستخدم</label>
          <UserSearchSelect
            items={users
              .filter((u) => u.id !== undefined)
              .map((u) => ({ id: u.id!, name: u.name }))}
            value={selectedUserId}
            onChange={setSelectedUserId}
            placeholder="ابحث واختر المستخدم..."
          />
        </div>

        <section className="space-y-3">
          <div>
            <h2 className="text-sm font-extrabold text-brand-900">قراءات العداد</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">القراءة السابقة والحالية بوحدة كيلوواط ساعة</p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3">
            <NumericInput
              id="prev-reading"
              label="القراءة السابقة"
              value={prevStr}
              onChange={setPrevStr}
              suffix="ك.و"
              placeholder="0.0"
            />
            <p className="mb-2 mt-1 text-[10px] text-slate-500">تُعبّأ بآخر قراءة مسجلة ويمكن تعديلها.</p>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => adjustFieldByTenth(prevStr, setPrevStr, 1)}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-brand-secondary-50 active:scale-[0.98]"
              >
                +0.1
              </button>
              <button
                type="button"
                onClick={() => adjustFieldByTenth(prevStr, setPrevStr, -1)}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-brand-secondary-50 active:scale-[0.98]"
              >
                -0.1
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-brand-secondary-200 bg-brand-secondary-50/60 p-3">
            <NumericInput
              id="curr-reading"
              label="القراءة الحالية"
              value={currStr}
              onChange={setCurrStr}
              suffix="ك.و"
              placeholder="0.0"
              autoFocus
            />
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => adjustFieldByTenth(currStr, setCurrStr, 1)}
                className="min-h-[40px] rounded-xl border border-brand-secondary-200 bg-white text-xs font-bold text-brand-800 hover:bg-brand-secondary-100 active:scale-[0.98]"
              >
                +0.1
              </button>
              <button
                type="button"
                onClick={() => adjustFieldByTenth(currStr, setCurrStr, -1)}
                className="min-h-[40px] rounded-xl border border-brand-secondary-200 bg-white text-xs font-bold text-brand-800 hover:bg-brand-secondary-100 active:scale-[0.98]"
              >
                -0.1
              </button>
            </div>
          </div>
          </div>
        </section>

        {/* Live Preview Card */}
        <div className="rounded-2xl bg-brand-700 p-4 text-white shadow-sm shadow-brand-900/10">
          <p className="text-xs font-bold text-white/70">ملخص القراءة</p>
          <div className="mt-3 grid grid-cols-2 divide-x divide-x-reverse divide-white/15">
          <div className="flex items-center gap-2 pl-3 text-white">
            <Gauge className="h-5 w-5 shrink-0 text-brand-secondary-300" />
            <div>
              <p className="text-[11px] font-semibold text-white/65">كمية الاستهلاك</p>
              <p className="mt-0.5 text-base font-extrabold tabular-nums">
                {preview ? `${formatKwh(preview.delta)} ك.و` : '—'}
              </p>
            </div>
          </div>
          <div className="pr-3 text-left">
            <p className="text-[11px] font-semibold text-white/65">التكلفة التقديرية</p>
            <p className="mt-0.5 text-base font-extrabold tabular-nums text-accent-300">
              {preview
                ? `${formatCurrency(preview.costAgorot)} ${settings.currency_symbol}`
                : '—'}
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
              <input type="datetime-local" value={recordedAt} onChange={(e) => setRecordedAt(e.target.value)} className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900" />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-slate-700">ملاحظة (اختياري)</label>
              <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="أي تفاصيل إضافية..." className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900" />
            </div>
          </div>
        </details>

        {anomalyConfirm && (
          <div className="space-y-2 rounded-2xl border border-accent-300 bg-accent-50 p-4">
            <p className="text-xs font-bold text-brand-900">{anomalyConfirm}</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={(e) => handleSubmit(e, true)}
                className="min-h-[44px] flex-1 rounded-xl bg-brand-700 px-3 text-xs font-bold text-white"
              >
                نعم، متأكد — احفظ
              </button>
              <button
                type="button"
                onClick={() => setAnomalyConfirm(null)}
                className="min-h-[44px] rounded-xl border border-accent-300 bg-white px-3 text-xs font-bold text-brand-900"
              >
                تعديل الرقم
              </button>
            </div>
          </div>
        )}

        {error && <InlineFeedback tone="error" message={error} />}

        {successMsg && <InlineFeedback tone="success" message={successMsg} />}

        <button
          type="submit"
          disabled={saving}
          className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 min-h-[52px] w-full rounded-2xl bg-accent-400 px-4 text-base font-extrabold text-brand-900 shadow-lg shadow-brand-900/15 transition hover:bg-accent-300 disabled:opacity-50"
        >
          {saving ? 'جارٍ الحفظ...' : 'حفظ القراءة'}
        </button>
      </form>

      {gapPrompt && (
        <GapDetectionModal
          open={!!gapPrompt}
          lastRecordedTenths={gapPrompt.lastRecordedTenths}
          enteredPrevTenths={gapPrompt.enteredPrevTenths}
          gapTenths={gapPrompt.gapTenths}
          users={users}
          onSaveAsPendingGap={() => executeSave({ mode: 'PENDING_GAP' })}
          onAssignToUser={(gapUserId) =>
            executeSave({ mode: 'ASSIGN_TO_USER', gap_user_id: gapUserId })
          }
          onEditValue={() => setGapPrompt(null)}
        />
      )}

      {overlapPrompt && (
        <OverlapDetectionModal
          open={!!overlapPrompt}
          overlappingReadings={overlapPrompt.overlappingReadings}
          enteredPrevTenths={overlapPrompt.enteredPrevTenths}
          enteredCurrTenths={overlapPrompt.enteredCurrTenths}
          deltaTenths={overlapPrompt.deltaTenths}
          affectedCount={overlapPrompt.affectedCount}
          nextCandidate={overlapPrompt.nextCandidate}
          prevCandidate={overlapPrompt.prevCandidate}
          users={users}
          onInsertAndShift={() =>
            executeSave({ mode: 'NONE' }, 'INSERT_AND_SHIFT')
          }
          onDeductFromNext={() =>
            executeSave({ mode: 'NONE' }, 'DEDUCT_FROM_NEXT')
          }
          onDeductFromPrev={() =>
            executeSave({ mode: 'NONE' }, 'DEDUCT_FROM_PREV')
          }
          onKeepAsIs={() => executeSave({ mode: 'NONE' }, 'KEEP_AS_IS')}
          onEditValue={() => setOverlapPrompt(null)}
        />
      )}
      </div>
      </Modal>

      <EditReadingModal
        reading={editingReading}
        users={users}
        onClose={() => setEditingReading(null)}
        onSaved={() => setEditingReading(null)}
      />
    </div>
  );
};
