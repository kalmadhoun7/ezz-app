import React, { useState } from 'react';
import { Database, Download, RefreshCw, Upload } from 'lucide-react';
import { InlineFeedback } from '../common/InlineFeedback';
import { exportFullBackup, restoreFullBackup, validateBackupPayload } from '../../db/backupService';
import { downloadTextFile } from '../../utils/export';

export const DataToolsSettings: React.FC = () => {
  const [backupStatus, setBackupStatus] = useState('');
  const [backupError, setBackupError] = useState('');
  const [updateStatus, setUpdateStatus] = useState('');
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const exportBackup = async () => {
    setBackupError('');
    try {
      const payload = await exportFullBackup();
      const datePart = new Date().toISOString().slice(0, 10);
      downloadTextFile(JSON.stringify(payload, null, 2), `meter_backup_${datePart}.json`, 'application/json;charset=utf-8;');
      setBackupStatus('تم تنزيل نسخة احتياطية كاملة بصيغة JSON.');
    } catch (error) {
      setBackupError(error instanceof Error ? error.message : 'تعذر إنشاء النسخة الاحتياطية.');
    }
  };

  const importBackup = async (file: File, input: HTMLInputElement) => {
    setBackupStatus('');
    setBackupError('');
    try {
      const raw = await file.text();
      const parsed: unknown = JSON.parse(raw);
      if (!validateBackupPayload(parsed)) throw new Error('ملف النسخة لا يطابق صيغة النسخ الاحتياطي المدعومة.');
      const preview = parsed;
      const labels: Record<string, string> = {
        settings: 'الإعدادات', meters: 'العدادات', users: 'مستخدمو الكهرباء', cycles: 'دورات الكهرباء',
        readings: 'قراءات الكهرباء', pending_gaps: 'القراءات المعلّقة', cycle_user_adjustments: 'تسويات الكهرباء',
        payments: 'دفعات الكهرباء', cycle_snapshots: 'ملخصات الدورات', water_residents: 'سكان المياه',
        water_cycles: 'دورات المياه', water_readings: 'قراءات المياه', water_cycle_adjustments: 'تسويات المياه',
        water_payments: 'دفعات المياه',
      };
      const tableCounts = preview.tables && typeof preview.tables === 'object'
        ? Object.entries(preview.tables).filter(([, rows]) => Array.isArray(rows)).map(([name, rows]) => `${labels[name] ?? name}: ${(rows as unknown[]).length}`).join('\n')
        : '';
      if (!tableCounts) throw new Error('ملف النسخة لا يحتوي على جداول بيانات صالحة.');
      const date = typeof preview.exported_at === 'string' ? new Date(preview.exported_at).toLocaleString('ar') : 'غير معروف';
      const message = `سيتم استبدال جميع البيانات الحالية ببيانات النسخة (الإصدار ${String(preview.version ?? '?')}، تاريخها ${date}).\n\nالسجلات في النسخة:\n${tableCounts}\n\nهل تريد المتابعة؟`;
      if (!window.confirm(message)) return;
      await restoreFullBackup(raw);
      setBackupStatus('تمت استعادة النسخة الاحتياطية بنجاح.');
    } catch (error) {
      setBackupError(error instanceof Error ? error.message : 'تعذرت استعادة النسخة الاحتياطية.');
    } finally {
      input.value = '';
    }
  };

  const checkForUpdate = async () => {
    setUpdateStatus('');
    if (!navigator.onLine) { setUpdateStatus('لا يوجد اتصال بالإنترنت. اتصل بالشبكة للتحقق من التحديثات.'); return; }
    if (!('serviceWorker' in navigator)) { setUpdateStatus('التحقق من التحديثات غير مدعوم في هذا المتصفح.'); return; }
    setCheckingUpdate(true);
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration) { setUpdateStatus('لم يتم العثور على عامل تحديث مسجل لهذا التطبيق.'); return; }
      await registration.update();
      if (registration.waiting || registration.installing) {
        setUpdateStatus('عُثر على تحديث؛ سيعاد تحميل التطبيق بعد تثبيته.');
        const worker = registration.waiting || registration.installing;
        worker?.addEventListener('statechange', () => { if (worker.state === 'activated') window.location.reload(); });
        window.setTimeout(() => window.location.reload(), 2000);
      } else {
        setUpdateStatus(`لا يتوفر تحديث جديد. آخر تحقق: ${new Date().toLocaleString('ar')}`);
      }
    } catch {
      setUpdateStatus('تعذر التحقق من التحديثات. تحقق من الاتصال وحاول مجدداً.');
    } finally {
      setCheckingUpdate(false);
    }
  };

  return <div className="space-y-3">
    <section className="space-y-3 rounded-3xl border border-brand-secondary-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-secondary-100 text-brand-700"><Database className="h-5 w-5" /></span><div><h3 className="font-extrabold text-brand-900">النسخ الاحتياطي واستعادة قاعدة البيانات</h3><p className="text-xs text-slate-500">تصدير نسخة كاملة أو استعادتها على هذا الجهاز.</p></div></div>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={exportBackup} className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-700 px-3 text-sm font-bold text-white"><Download className="h-4 w-4" />تصدير نسخة</button>
        <label className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-brand-300 bg-brand-secondary-50 px-3 text-sm font-bold text-brand-800"><Upload className="h-4 w-4" />استعادة نسخة<input type="file" accept="application/json,.json" className="hidden" onChange={(event) => { const input = event.currentTarget; const file = input.files?.[0]; if (file) void importBackup(file, input); }} /></label>
      </div>
      {backupError && <InlineFeedback tone="error" message={backupError} />}{backupStatus && <InlineFeedback tone="success" message={backupStatus} />}
    </section>
    <section className="space-y-3 rounded-3xl border border-brand-secondary-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-secondary-100 text-brand-700"><RefreshCw className="h-5 w-5" /></span><div><h3 className="font-extrabold text-brand-900">تحديثات التطبيق</h3><p className="text-xs text-slate-500">تحقق من وجود إصدار جديد عند توفر الإنترنت.</p></div></div>
      <button type="button" disabled={checkingUpdate} onClick={() => void checkForUpdate()} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-brand-300 bg-brand-secondary-50 px-4 text-sm font-bold text-brand-900 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${checkingUpdate ? 'animate-spin' : ''}`} />{checkingUpdate ? 'جارٍ التحقق...' : 'التحقق من التحديثات'}</button>
      {updateStatus && <p role="status" className="rounded-xl bg-brand-secondary-50 p-3 text-xs font-semibold text-brand-900">{updateStatus}</p>}
    </section>
  </div>;
};
