import React from 'react';
import { Droplets, Settings, Zap } from 'lucide-react';
import type { Meter } from '../../types/models';

export type AppSection = 'electricity' | 'water';

interface TopHeaderProps {
  section: AppSection;
  onChangeSection: (section: AppSection) => void;
  mainMeters: Meter[];
  activeMeterId: number | null;
  onSelectMeter: (id: number) => void;
  onSettingsClick: () => void;
}

export const TopHeader: React.FC<TopHeaderProps> = ({
  section,
  onChangeSection,
  mainMeters,
  activeMeterId,
  onSelectMeter,
  onSettingsClick,
}) => {
  const isWater = section === 'water';

  return (
    <header
      className={`sticky top-0 z-30 border-b border-slate-200 text-white shadow-sm transition-colors ${
        isWater ? 'bg-brand-secondary-700' : 'bg-brand-700'
      }`}
    >
      <div className="mx-auto flex max-w-2xl flex-col gap-2 px-4 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15">
              {isWater ? (
                <Droplets className="h-5 w-5 text-brand-secondary-200" />
              ) : (
                <Zap className="h-5 w-5 text-brand-200" />
              )}
            </div>
            <div>
              <h1 className="truncate text-sm font-bold leading-tight">حاسبة العداد المشترك</h1>
              <p className="text-[11px] text-white/80">
                {isWater ? 'قسم عدادات المياه' : 'قسم عدادات الكهرباء'} • أوفلاين 100%
              </p>
            </div>
          </div>

          {/* Electricity / Water Switcher */}
          <div className="flex shrink-0 items-center gap-2">
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-black/20 p-1">
            <button
              type="button"
              onClick={() => onChangeSection('electricity')}
              className={`flex min-h-[38px] items-center justify-center gap-1 rounded-lg px-2.5 text-xs font-bold transition ${
                !isWater ? 'bg-white text-brand-800 shadow-xs' : 'text-white/85 hover:text-white'
              }`}
            >
              <Zap className="h-3.5 w-3.5" />
              <span>الكهرباء</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeSection('water')}
              className={`flex min-h-[38px] items-center justify-center gap-1 rounded-lg px-2.5 text-xs font-bold transition ${
                isWater ? 'bg-white text-brand-secondary-800 shadow-xs' : 'text-white/85 hover:text-white'
              }`}
            >
              <Droplets className="h-3.5 w-3.5" />
              <span>المياه</span>
            </button>
          </div>
          <button type="button" onClick={onSettingsClick} aria-label="الإعدادات" className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 text-white hover:bg-white/25">
            <Settings className="h-5 w-5" />
          </button>
          </div>
        </div>

        {!isWater && mainMeters.length > 0 && (
          <select
            aria-label="اختيار العداد الرئيسي النشط"
            value={activeMeterId ?? ''}
            onChange={(e) => onSelectMeter(Number(e.target.value))}
            className="min-h-[40px] w-full rounded-xl border border-brand-500 bg-brand-800/80 px-3 py-1 text-xs font-semibold text-white focus:border-white focus:outline-none"
          >
            {mainMeters.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        )}
      </div>
    </header>
  );
};
