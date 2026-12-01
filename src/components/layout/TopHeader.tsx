import React from 'react';
import { Settings } from 'lucide-react';
import type { Meter } from '../../types/models';

interface TopHeaderProps {
  onSettingsClick: () => void;
  mainMeters: Meter[];
  activeMeterId: number | null;
  onSelectMeter: (id: number) => void;
}

export const TopHeader: React.FC<TopHeaderProps> = ({ onSettingsClick, mainMeters, activeMeterId, onSelectMeter }) => (
  <header className="sticky top-0 z-30 border-b border-slate-200 bg-brand-800 text-white shadow-sm">
    <div className="mx-auto max-w-2xl px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-sm font-extrabold">حاسبة العداد المشترك</h1>
          <p className="text-[11px] text-white/75">إدارة الكهرباء والمياه</p>
        </div>
        <button type="button" onClick={onSettingsClick} aria-label="الإعدادات" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 hover:bg-white/25">
          <Settings className="h-5 w-5" />
        </button>
      </div>
      {mainMeters.length > 1 && <div className="mt-2"><select aria-label="اختيار العداد الرئيسي النشط" value={activeMeterId ?? ''} onChange={(event) => onSelectMeter(Number(event.target.value))} className="min-h-10 w-full rounded-xl border border-white/20 bg-brand-900/50 px-3 text-xs font-semibold text-white">{mainMeters.map((meter) => <option className="text-slate-900" key={meter.id} value={meter.id}>{meter.name}</option>)}</select></div>}
    </div>
  </header>
);
