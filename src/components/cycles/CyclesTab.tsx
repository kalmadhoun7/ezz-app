import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Eye,
  FileCheck2,
  Lock,
  Pencil,
  Plus,
  SearchCheck,
  Search,
  UserCheck,
} from 'lucide-react';
import { db } from '../../db/database';
import { formatCurrency, formatDateAr, formatDateTimeAr, formatKwh } from '../../utils/format';
import {
  addReading,
  reconcileAllPendingGapsInCycle,
  resolveOverlapBetweenReadings,
  resolvePendingGapToUser,
  upsertScannedGapToPending,
} from '../../db/readingService';
import { updateCycleTitle } from '../../db/cycleService';
import {
  analyzeCycleDiscrepancies,
  applyPostCloseShift,
} from '../../db/closingEngine';
import { Modal } from '../common/Modal';
import { PreShiftAuditModal } from './PreShiftAuditModal';
import { FinalCycleViewModal } from './FinalCycleViewModal';
import { AddPastCycleModal } from './AddPastCycleModal';
import { EditReadingModal } from '../readings/EditReadingModal';
import type { Cycle, Meter, PendingGap, Reading, Settings, User } from '../../types/models';

interface CyclesTabProps {
  activeMainMeter: Meter | undefined;
  openCycle: Cycle | undefined;
  extraOpenCycles?: Cycle[];
  closedCycles: Cycle[];
  readings: Reading[];
  pendingGaps: PendingGap[];
  users: User[];
  settings: Settings;
  onOpenCycleClick: () => void;
  onStartClosingWizard?: () => void;
  onAddForUser?: (userId: number) => void;
}

export const CyclesTab: React.FC<CyclesTabProps> = ({
  activeMainMeter,
  openCycle,
  extraOpenCycles = [],
  closedCycles,
  readings,
  pendingGaps,
  users,
  settings,
  onOpenCycleClick,
  onStartClosingWizard,
}) => {
  const [assigningGapId, setAssigningGapId] = useState<number | null>(null);
  const [assigningInternalKey, setAssigningInternalKey] = useState<string | null>(null);
  const [assignUserId, setAssignUserId] = useState<number>(users[0]?.id ?? 0);
  const [auditCycleId, setAuditCycleId] = useState<number | null>(null);
  const [finalViewCycle, setFinalViewCycle] = useState<Cycle | null>(null);
  const [pastCycleModalOpen, setPastCycleModalOpen] = useState(false);
  const [editingClosedCycle, setEditingClosedCycle] = useState<Cycle | null>(null);
  const [reopenError, setReopenError] = useState('');
  const [showScanResults, setShowScanResults] = useState(false);
  const [scanFeedback, setScanFeedback] = useState('');
  const [editingReading, setEditingReading] = useState<Reading | null>(null);
  const [editingCycle, setEditingCycle] = useState<Cycle | null>(null);
  const [editTitleStr, setEditTitleStr] = useState('');
  const [editTitleErr, setEditTitleErr] = useState('');
  const [cycleSearch, setCycleSearch] = useState('');
  const [readingsViewCycle, setReadingsViewCycle] = useState<Cycle | null>(null);

  const userMap = useMemo(() => new Map(users.map((u) => [u.id!, u])), [users]);

  const cycleModalReadings = useLiveQuery(async () => {
    if (!readingsViewCycle?.id) return [];
    const arr = await db.readings
      .where('cycle_id')
      .equals(readingsViewCycle.id)
      .filter((r) => r.meter_id === readingsViewCycle.meter_id)
      .toArray();
    return arr.sort(
      (a, b) =>
        a.prev_reading_tenths - b.prev_reading_tenths ||
        a.curr_reading_tenths - b.curr_reading_tenths ||
        (a.id ?? 0) - (b.id ?? 0)
    );
  }, [readingsViewCycle?.id, readingsViewCycle?.meter_id]);

  const filteredClosedCycles = useMemo(() => {
    const term = cycleSearch.trim().toLocaleLowerCase('ar');
    if (!term) return closedCycles;
    return closedCycles.filter((cycle) =>
      `${cycle.title} ${formatDateAr(cycle.start_date)} ${cycle.end_date ? formatDateAr(cycle.end_date) : ''}`
        .toLocaleLowerCase('ar').includes(term)
    );
  }, [closedCycles, cycleSearch]);

  const allAdjustments = useLiveQuery(() => db.cycle_user_adjustments.toArray()) ?? [];
  const cyclesWithPendingShift = useMemo(() => {
    const set = new Set<number>();
    for (const a of allAdjustments) {
      if ((a.reallocation_kwh_tenths ?? 0) !== 0) {
        set.add(a.cycle_id);
      }
    }
    return set;
  }, [allAdjustments]);

  const openEditTitle = (c: Cycle) => {
    setEditingCycle(c);
    setEditTitleStr(c.title);
    setEditTitleErr('');
  };

  const handleSaveCycleTitle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCycle?.id) return;
    try {
      await updateCycleTitle(editingCycle.id, editTitleStr);
      setEditingCycle(null);
    } catch (err) {
      setEditTitleErr(err instanceof Error ? err.message : 'تعذر تعديل الاسم');
    }
  };

  const lastMainCurr = useMemo(() => {
    if (!openCycle) return 0;
    return readings.length > 0
      ? Math.max(
          openCycle.opening_reading_tenths,
          ...readings.map((r) => r.curr_reading_tenths)
        )
      : openCycle.opening_reading_tenths;
  }, [openCycle, readings]);

  const scanReport = useMemo(() => {
    if (!openCycle) return null;
    return analyzeCycleDiscrepancies(
      readings,
      [],
      pendingGaps,
      openCycle.opening_reading_tenths,
      lastMainCurr
    );
  }, [openCycle, readings, pendingGaps, lastMainCurr]);

  const internalAndOverlapItems = useMemo(
    () =>
      (scanReport?.items ?? []).filter(
        (i) => i.kind === 'INTERNAL_GAP' || i.kind === 'OVERLAP'
      ),
    [scanReport]
  );

  const handleAssignInternalGap = async (
    fromTenths: number,
    toTenths: number,
    detectedAt?: string
  ) => {
    const uid = assignUserId || users[0]?.id;
    if (!uid || !openCycle) return;
    await addReading(
      {
        cycle_id: openCycle.id!,
        meter_id: openCycle.meter_id,
        user_id: uid,
        prev_reading_tenths: fromTenths,
        curr_reading_tenths: toTenths,
        recorded_at: detectedAt || new Date().toISOString(),
        notes: '',
      },
      { mode: 'NONE' },
      'KEEP_AS_IS'
    );
    setAssigningInternalKey(null);
  };

  const totalConsumption = readings.reduce((s, r) => s + r.consumption_tenths, 0);
  const coveredUsers = new Set(readings.map((reading) => reading.user_id)).size;
  const readingProgress = users.length ? Math.min(100, Math.round(coveredUsers / users.length * 100)) : 0;

  const handleResolveGap = async (gapId: number) => {
    const uid = assignUserId || users[0]?.id;
    if (!uid) return;
    await resolvePendingGapToUser(gapId, uid);
    setAssigningGapId(null);
  };

  return (
    <div className="space-y-6 pb-4">
      <header className="px-1 pt-1">
        <p className="text-xs font-bold text-brand-600">إدارة الكهرباء</p>
        <h1 className="mt-0.5 text-2xl font-extrabold tracking-tight text-brand-900">الدورات</h1>
        <p className="mt-1 text-xs text-slate-500">تابع الدورة الحالية وراجع سجل الدورات المغلقة.</p>
      </header>
      {/* Active Cycle */}
      {openCycle ? (
        <section
          onClick={() => setReadingsViewCycle(openCycle)}
          className="cursor-pointer space-y-3 rounded-3xl border border-brand-100 bg-white p-3.5 shadow-sm shadow-brand-900/[0.04] transition hover:border-brand-300 sm:p-4"
        >
          <div className="flex flex-col gap-3 rounded-2xl bg-brand-700 p-4 text-white sm:flex-row sm:items-start sm:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-brand-secondary-300/20 px-2.5 py-1 text-[11px] font-bold text-brand-secondary-200">
                  الدورة النشطة
                </span>
                {activeMainMeter && <span className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white/75">{activeMainMeter.name}</span>}
              </div>
              <div className="mt-1 flex items-center gap-1.5">
                <h2 className="text-lg font-extrabold text-white">
                  {openCycle.title}
                </h2>
                <button
                  type="button"
                  aria-label="تعديل اسم الدورة"
                  onClick={(e) => {
                    e.stopPropagation();
                    openEditTitle(openCycle);
                  }}
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-white/70 hover:bg-white/10 hover:text-white"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              </div>
              <p className="mt-1 text-xs text-white/65">
                بدأت في {formatDateAr(openCycle.start_date)} • سعر الكيلو:{' '}
                {formatCurrency(openCycle.kwh_price_agorot)} {settings.currency_symbol}
              </p>
            </div>
            <div className="shrink-0 rounded-xl border border-white/10 bg-white/[0.07] px-3 py-2 text-left">
              <p className="text-[10px] text-white/60">السحب المسجل</p>
              <p className="mt-0.5 text-base font-extrabold tabular-nums text-accent-300">
                {formatKwh(totalConsumption)} kwh
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-2xl bg-brand-secondary-50 p-3"><p className="text-[11px] text-slate-500">القراءة الافتتاحية</p><p className="mt-1 font-extrabold tabular-nums text-brand-900">{formatKwh(openCycle.opening_reading_tenths)} kwh</p></div>
            <div className="rounded-2xl bg-brand-secondary-50 p-3"><p className="text-[11px] text-slate-500">آخر قراءة رئيسية</p><p className="mt-1 font-extrabold tabular-nums text-brand-900">{formatKwh(lastMainCurr)} kwh</p></div>
            <div className="rounded-2xl bg-brand-secondary-50 p-3"><p className="text-[11px] text-slate-500">تغطية المستخدمين</p><p className="mt-1 font-extrabold text-brand-900">{coveredUsers} من {users.length} · {readingProgress}%</p><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-brand-secondary-200"><div className="h-full rounded-full bg-accent-400" style={{ width: `${readingProgress}%` }} /></div></div>
            <div className="rounded-2xl bg-brand-secondary-50 p-3"><p className="text-[11px] text-slate-500">الفجوات المعلّقة</p><p className={`mt-1 font-extrabold ${pendingGaps.length ? 'text-accent-700' : 'text-brand-900'}`}>{pendingGaps.length}</p></div>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onStartClosingWizard?.();
            }}
            className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-accent-400 px-4 text-sm font-extrabold text-brand-900 shadow-sm transition hover:bg-accent-300"
          >
            <Lock className="h-4 w-4" />
            <span>إقفال الدورة ومطابقة الفاتورة</span>
          </button>

          <button
            type="button"
            onClick={async (e) => {
              e.stopPropagation();
              const nextOpen = !showScanResults;
              setScanFeedback('');
              if (nextOpen && openCycle?.id) {
                const { resolvedCount, shrunkCount } = await reconcileAllPendingGapsInCycle(
                  openCycle.id,
                  openCycle.meter_id
                );
                if (resolvedCount > 0 && shrunkCount > 0) {
                  setScanFeedback(
                    `تمت إزالة ${resolvedCount} فجوة وتقليص ${shrunkCount} فجوة معلقة لأن القراءات الحالية تغطيها.`
                  );
                } else if (resolvedCount > 0) {
                  setScanFeedback(
                    `تمت إزالة ${resolvedCount} فجوة معلقة لأن القراءات الحالية تغطيها بالكامل.`
                  );
                } else if (shrunkCount > 0) {
                  setScanFeedback(
                    `تم تقليص ${shrunkCount} فجوة معلقة بعد مطابقة القراءات الحالية.`
                  );
                }
              }
              setShowScanResults(nextOpen);
            }}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-brand-secondary-200 bg-brand-secondary-50 px-4 text-xs font-bold text-brand-800 transition hover:bg-brand-secondary-100"
          >
            <SearchCheck className="h-4 w-4" />
            <span>
              فحص قراءات الدورة (الفجوات والاختلافات: {internalAndOverlapItems.length})
            </span>
          </button>

          {showScanResults && (
            <div onClick={(e) => e.stopPropagation()} className="space-y-2 border-t border-slate-100 pt-3">
              {scanFeedback && (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-bold text-emerald-800">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{scanFeedback}</span>
                </div>
              )}
              {internalAndOverlapItems.length === 0 ? (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-800">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>لا توجد فجوات غير مسجلة أو تداخلات بين قراءات المستخدمين.</span>
                </div>
              ) : (
                internalAndOverlapItems.map((item) => {
                  const prevU = item.prevUserId
                    ? users.find((u) => u.id === item.prevUserId)?.name
                    : undefined;
                  const nextU = item.nextUserId
                    ? users.find((u) => u.id === item.nextUserId)?.name
                    : undefined;

                  if (item.kind === 'OVERLAP') {
                    return (
                      <div
                        key={item.key}
                        className="space-y-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900"
                      >
                        <div>
                          <p className="font-bold tabular-nums">
                            تداخل في القراءات:{' '}
                            <bdi dir="rtl">
                              ({formatKwh(item.fromTenths)} ← {formatKwh(item.toTenths)})
                            </bdi>{' '}
                            <bdi dir="ltr">{formatKwh(item.amountTenths)} kwh</bdi>
                          </p>
                          {(prevU || nextU) && (
                            <p className="mt-0.5 text-[11px] text-rose-700">
                              بين <strong>{prevU ?? 'السابق'}</strong> و{' '}
                              <strong>{nextU ?? 'التالي'}</strong>
                            </p>
                          )}
                        </div>

                        {item.prevReadingId && item.nextReadingId && (
                          <div className="grid grid-cols-2 gap-2 border-t border-rose-200 pt-2">
                            <button
                              type="button"
                              onClick={() =>
                                resolveOverlapBetweenReadings({
                                  prevReadingId: item.prevReadingId!,
                                  nextReadingId: item.nextReadingId!,
                                  overlapTenths: item.amountTenths,
                                  keepSide: 'KEEP_PREV',
                                })
                              }
                              className="min-h-[44px] rounded-xl bg-rose-700 px-2.5 text-xs font-bold text-white hover:bg-rose-800"
                            >
                              إسناد لـ {prevU ?? 'القبل'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                resolveOverlapBetweenReadings({
                                  prevReadingId: item.prevReadingId!,
                                  nextReadingId: item.nextReadingId!,
                                  overlapTenths: item.amountTenths,
                                  keepSide: 'KEEP_NEXT',
                                })
                              }
                              className="min-h-[44px] rounded-xl border border-rose-300 bg-white px-2.5 text-xs font-bold text-rose-900 hover:bg-rose-100"
                            >
                              إسناد لـ {nextU ?? 'البعد'}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  }

                  const hasOverlappingPending = pendingGaps.some(
                    (g) =>
                      g.status === 'PENDING' &&
                      g.from_reading_tenths < item.toTenths &&
                      g.to_reading_tenths > item.fromTenths
                  );

                  return (
                    <div
                      key={item.key}
                      className="space-y-2 rounded-xl border border-accent-200 bg-accent-50 p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="inline-block rounded-md bg-accent-200/70 px-1.5 py-0.5 text-[10px] font-bold text-accent-950">
                            فجوة غير مسجلة بين القراءات
                          </span>
                          <p className="mt-1 font-bold tabular-nums text-accent-950">
                            <bdi dir="rtl">
                              ({formatKwh(item.fromTenths)} ← {formatKwh(item.toTenths)})
                            </bdi>{' '}
                            • <bdi dir="ltr">{formatKwh(item.amountTenths)} kwh</bdi>
                          </p>
                          {(prevU || nextU) && (
                            <p className="text-[11px] text-accent-800">
                              {prevU ? `بعد: ${prevU}` : ''}
                              {prevU && nextU ? ' • ' : ''}
                              {nextU ? `قبل: ${nextU}` : ''}
                            </p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              if (!openCycle?.id) return;
                              const result = await upsertScannedGapToPending(
                                openCycle.id,
                                openCycle.meter_id,
                                item.fromTenths,
                                item.toTenths,
                                item.detectedAt
                              );
                              setScanFeedback(
                                result === 'MERGED'
                                  ? 'تم دمج الفجوة مع الفجوة المعلقة بنجاح'
                                  : 'تمت إضافة الفجوة إلى الفجوات المعلقة'
                              );
                            }}
                            className="min-h-[44px] rounded-xl border border-brand-300 bg-white px-3 text-xs font-bold text-brand-900 hover:bg-brand-50"
                          >
                            {hasOverlappingPending
                              ? 'دمج مع الفجوة المعلقة'
                              : 'إضافة للفجوات المعلقة'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setAssigningInternalKey(
                                assigningInternalKey === item.key ? null : item.key
                              )
                            }
                            className="min-h-[44px] rounded-xl bg-accent-600 px-3 text-xs font-bold text-white hover:bg-accent-700"
                          >
                            إسناد لمستخدم
                          </button>
                        </div>
                      </div>

                      {assigningInternalKey === item.key && users.length > 0 && (
                        <div className="flex gap-2 border-t border-accent-200 pt-2">
                          <select
                            value={assignUserId || users[0].id}
                            onChange={(e) => setAssignUserId(Number(e.target.value))}
                            className="min-h-[44px] flex-1 rounded-xl border border-accent-300 bg-white px-3 text-sm font-semibold text-slate-900"
                          >
                            {users.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() =>
                              handleAssignInternalGap(
                                item.fromTenths,
                                item.toTenths,
                                item.detectedAt
                              )
                            }
                            className="flex min-h-[44px] items-center gap-1 rounded-xl bg-brand-700 px-4 text-xs font-bold text-white"
                          >
                            <UserCheck className="h-4 w-4" />
                            <span>تأكيد</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </section>
      ) : (
        <div className="space-y-3 rounded-3xl border border-dashed border-brand-200 bg-white p-7 text-center shadow-sm">
          <p className="text-base font-extrabold text-brand-900">
            لا توجد دورة مفتوحة حالياً
          </p>
          <button
            type="button"
            onClick={onOpenCycleClick}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-brand-700 px-5 text-sm font-bold text-white hover:bg-brand-800"
          >
            <Plus className="h-4 w-4" />
            <span>فتح دورة جديدة</span>
          </button>
        </div>
      )}

      {/* Open cycle readings moved to AddReadingTab */}

      {/* Pending Gaps */}
      {openCycle && (
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <div>
              <h3 className="text-base font-extrabold text-brand-900">الفجوات المعلقة</h3>
              <p className="mt-0.5 text-xs text-slate-500">عناصر تحتاج مراجعة قبل إقفال الدورة</p>
            </div>
            <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold tabular-nums ${pendingGaps.length ? 'bg-accent-100 text-brand-900' : 'bg-brand-secondary-100 text-brand-secondary-900'}`}>
              {pendingGaps.length}
            </span>
          </div>
          {pendingGaps.length === 0 ? (
            <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs font-semibold text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>لا توجد فجوات معلقة في الدورة الحالية.</span>
            </div>
          ) : (
            <div className="space-y-2">
              {pendingGaps.map((g) => (
                <div
                  key={g.id}
                  className="space-y-2.5 rounded-2xl border border-accent-200 bg-accent-50 p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-accent-600" />
                      <div>
                        <p className="text-sm font-bold tabular-nums text-accent-950">
                          فجوة{' '}
                          <bdi dir="rtl">
                            ({formatKwh(g.from_reading_tenths)} ← {formatKwh(g.to_reading_tenths)})
                          </bdi>{' '}
                          • <bdi dir="ltr">{formatKwh(g.gap_tenths)} kwh</bdi>
                        </p>
                        <p className="text-[11px] text-accent-800">
                          اكتُشفت في {formatDateTimeAr(g.detected_at)}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setAssigningGapId(assigningGapId === g.id ? null : g.id!)
                      }
                      className="min-h-[44px] rounded-xl bg-accent-600 px-3 text-xs font-bold text-white hover:bg-accent-700"
                    >
                      إسناد لمستخدم
                    </button>
                  </div>

                  {assigningGapId === g.id && users.length > 0 && (
                    <div className="flex gap-2 border-t border-accent-200 pt-2.5">
                      <select
                        value={assignUserId || users[0].id}
                        onChange={(e) => setAssignUserId(Number(e.target.value))}
                        className="min-h-[44px] flex-1 rounded-xl border border-accent-300 bg-white px-3 text-sm font-semibold text-slate-900"
                      >
                        {users.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => handleResolveGap(g.id!)}
                        className="flex min-h-[44px] items-center gap-1 rounded-xl bg-brand-700 px-4 text-xs font-bold text-white"
                      >
                        <UserCheck className="h-4 w-4" />
                        <span>تأكيد</span>
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Closed Cycles Archive */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2 px-1">
          <div>
            <h3 className="text-base font-extrabold text-brand-900">أرشيف الدورات</h3>
            <p className="mt-0.5 text-xs text-slate-500">{cycleSearch.trim() ? `${filteredClosedCycles.length} من ${closedCycles.length} دورة` : `${closedCycles.length} دورة مغلقة`}</p>
          </div>
          <button
            type="button"
            onClick={() => setPastCycleModalOpen(true)}
            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-800 hover:bg-slate-50"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>إضافة دورة سابقة</span>
          </button>
        </div>
        {closedCycles.length > 0 && <label className="flex min-h-12 items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 shadow-sm"><Search className="h-4 w-4 shrink-0 text-slate-400" /><input aria-label="البحث في الدورات المغلقة" value={cycleSearch} onChange={(event) => setCycleSearch(event.target.value)} placeholder="ابحث بالاسم أو التاريخ" className="min-h-10 w-full border-0 bg-transparent text-sm outline-none" /></label>}
        {reopenError && (
          <p className="rounded-xl bg-rose-50 p-3 text-xs font-bold text-rose-700">
            {reopenError}
          </p>
        )}
        {extraOpenCycles.length > 0 && (
          <div className="space-y-2 rounded-2xl border border-accent-300 bg-accent-50 p-3.5">
            <h3 className="text-xs font-bold text-accent-900">
              دورات كهرباء مفتوحة إضافية ({extraOpenCycles.length})
            </h3>
            {extraOpenCycles.map((ec) => (
              <div
                key={ec.id}
                className="flex items-center justify-between gap-2 rounded-xl bg-white p-2.5 text-xs"
              >
                <div>
                  <p className="font-bold text-slate-900">{ec.title}</p>
                  <p className="text-[11px] text-slate-500">
                    بدأت في {formatDateAr(ec.start_date)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingClosedCycle(ec);
                    setPastCycleModalOpen(true);
                  }}
                  className="min-h-[36px] rounded-lg bg-brand-700 px-3 font-bold text-white hover:bg-brand-800"
                >
                  إقفال / تعديل
                </button>
              </div>
            ))}
          </div>
        )}
        {filteredClosedCycles.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-4 text-center text-xs text-slate-500">
            {cycleSearch.trim() ? 'لا توجد دورات تطابق البحث.' : 'لا توجد دورات مغلقة بعد.'}
          </div>
        ) : (
          <div className="space-y-2">
            {filteredClosedCycles.map((c) => (
              <div
                key={c.id}
                onClick={() => setReadingsViewCycle(c)}
                className="cursor-pointer space-y-3 rounded-3xl border border-slate-200/80 bg-white p-4 shadow-sm shadow-brand-900/[0.03] transition hover:border-brand-300"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <h4 className="text-sm font-bold text-slate-900">{c.title}</h4>
                      <button
                        type="button"
                        aria-label="تعديل اسم الدورة"
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditTitle(c);
                        }}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-brand-700"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="text-xs text-slate-500">
                      {formatDateAr(c.start_date)} —{' '}
                      {c.end_date ? formatDateAr(c.end_date) : ''}
                    </p>
                  </div>
                  <div className="text-left">
                    <p className="text-xs font-bold tabular-nums text-brand-700">
                      {c.bill_kwh_tenths !== null
                        ? `${formatKwh(c.bill_kwh_tenths)} kwh`
                        : '—'}
                    </p>
                    <p className="text-[11px] tabular-nums text-slate-500">
                      {c.bill_amount_agorot !== null
                        ? `${formatCurrency(c.bill_amount_agorot)} ${settings.currency_symbol}`
                        : ''}
                    </p>
                  </div>
                </div>

                <div
                  onClick={(e) => e.stopPropagation()}
                  className="flex flex-wrap gap-2 border-t border-slate-100 pt-2"
                >
                  <button
                    type="button"
                    onClick={() => setFinalViewCycle(c)}
                    className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-brand-300 bg-brand-50 px-3 text-xs font-bold text-brand-900 hover:bg-brand-100"
                  >
                    <FileCheck2 className="h-4 w-4" />
                    <span>عرض النسخة النهائية</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuditCycleId(c.id!)}
                    className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
                  >
                    <Eye className="h-4 w-4" />
                    <span>عرض النسخة الأولية</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingClosedCycle(c);
                      setPastCycleModalOpen(true);
                    }}
                    className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-brand-200 bg-brand-50 px-3 text-xs font-bold text-brand-900 hover:bg-brand-100"
                  >
                    <Pencil className="h-4 w-4" />
                    <span>تعديل الدورة</span>
                  </button>
                  {cyclesWithPendingShift.has(c.id!) && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (
                          window.confirm(
                            'هل تريد إزاحة قراءات هذه الدورة المغلقة الآن لتتطابق مع الكميات المحوّلة؟'
                          )
                        ) {
                          try {
                            await applyPostCloseShift(c.id!);
                          } catch (err) {
                            setReopenError(
                              err instanceof Error ? err.message : 'تعذر إزاحة القراءات'
                            );
                          }
                        }
                      }}
                      className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-brand-700 px-3 text-xs font-bold text-white hover:bg-brand-800"
                    >
                      <ArrowRightLeft className="h-4 w-4" />
                      <span>إزاحة القراءات الآن (تطبيق التحويل على القراءات)</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <PreShiftAuditModal
        cycleId={auditCycleId}
        users={users}
        onClose={() => setAuditCycleId(null)}
      />

      <FinalCycleViewModal
        cycle={finalViewCycle}
        users={users}
        settings={settings}
        onClose={() => setFinalViewCycle(null)}
      />

      <AddPastCycleModal
        open={pastCycleModalOpen}
        onClose={() => {
          setPastCycleModalOpen(false);
          setEditingClosedCycle(null);
        }}
        mainMeter={activeMainMeter}
        users={users}
        settings={settings}
        editingCycle={editingClosedCycle}
        canReopenAsActive={
          !!editingClosedCycle &&
          editingClosedCycle.id === closedCycles[0]?.id &&
          readings.length === 0
        }
      />

      <Modal
        open={!!editingCycle}
        onClose={() => setEditingCycle(null)}
        title="تعديل اسم الدورة"
      >
        <form onSubmit={handleSaveCycleTitle} className="space-y-4">
          <input
            type="text"
            value={editTitleStr}
            onChange={(e) => setEditTitleStr(e.target.value)}
            placeholder="مثال: 14/11/2026 - 21/11/2026"
            className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-900"
            autoFocus
          />
          {editTitleErr && (
            <p className="rounded-xl bg-rose-50 p-2.5 text-xs font-bold text-rose-700">
              {editTitleErr}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              className="min-h-[44px] flex-1 rounded-xl bg-brand-700 px-4 text-sm font-bold text-white hover:bg-brand-800"
            >
              حفظ الاسم
            </button>
            <button
              type="button"
              onClick={() => setEditingCycle(null)}
              className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700"
            >
              إلغاء
            </button>
          </div>
        </form>
      </Modal>
      <EditReadingModal
        reading={editingReading}
        users={users}
        onClose={() => setEditingReading(null)}
        onSaved={() => setEditingReading(null)}
      />

      <Modal
        open={!!readingsViewCycle}
        onClose={() => setReadingsViewCycle(null)}
        title={`قراءات الدورة — ${readingsViewCycle?.title ?? ''}`}
        maxWidthClass="max-w-xl"
      >
        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between rounded-xl bg-brand-50 px-3 py-2">
            <span className="font-bold text-brand-900">
              {cycleModalReadings?.length ?? 0} قراءة مسجلة
            </span>
            <span className="text-[11px] text-slate-500">مرتبة حسب قراءة الساعة</span>
          </div>
          {!cycleModalReadings || cycleModalReadings.length === 0 ? (
            <p className="rounded-2xl bg-slate-50 p-4 text-center text-slate-500">
              لا توجد قراءات مسجلة في هذه الدورة.
            </p>
          ) : (
            <div className="max-h-[60vh] space-y-2 overflow-y-auto">
              {cycleModalReadings.map((r) => {
                const u = userMap.get(r.user_id);
                return (
                  <div
                    key={r.id ?? `${r.user_id}-${r.recorded_at}-${r.prev_reading_tenths}`}
                    className="rounded-xl border border-slate-200 bg-white p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        {u?.name ?? 'مستخدم غير معروف'}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {formatDateTimeAr(r.recorded_at)}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 tabular-nums">
                      <span className="font-semibold text-slate-600">
                        {formatKwh(r.prev_reading_tenths)} ← {formatKwh(r.curr_reading_tenths)}
                      </span>
                      <span className="font-bold text-brand-800" dir="ltr">
                        {formatKwh(r.consumption_tenths)} kwh
                      </span>
                    </div>
                    {r.notes && (
                      <p className="mt-1 text-[11px] text-slate-500">ملاحظة: {r.notes}</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
};
