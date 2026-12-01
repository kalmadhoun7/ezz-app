import React, { useState } from 'react';
import { Droplets, Zap } from 'lucide-react';
import { ReportsTab } from './ReportsTab';
import { WaterReportsTab } from '../water/WaterReportsTab';
import type { Cycle, Meter, Settings, User, WaterCycle, WaterResident } from '../../types/models';

interface UnifiedReportsTabProps {
  activeMainMeter?: Meter;
  electricityCycles: Cycle[];
  electricityUsers: User[];
  waterCycles: WaterCycle[];
  waterResidents: WaterResident[];
  settings: Settings;
}

export const UnifiedReportsTab: React.FC<UnifiedReportsTabProps> = (props) => {
  const [service, setService] = useState<'electricity' | 'water'>('electricity');
  return (
    <div className="space-y-4 pb-4" dir="rtl">
      <header className="px-1 pt-1">
        <p className="text-xs font-bold text-brand-600">التقارير والكشوفات</p>
        <h1 className="mt-0.5 text-2xl font-extrabold tracking-tight text-brand-900">التقارير</h1>
        <p className="mt-1 text-xs text-slate-500">اختر الخدمة لعرض تقاريرها وتصديرها ومشاركتها.</p>
      </header>
      <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-brand-secondary-200/70 p-1.5" role="tablist" aria-label="خدمة التقرير">
        <button id="reports-electricity-tab" role="tab" aria-controls="reports-electricity-panel" aria-selected={service === 'electricity'} type="button" onClick={() => setService('electricity')} className={`flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-extrabold transition ${service === 'electricity' ? 'bg-brand-700 text-white shadow-sm' : 'text-slate-700 hover:bg-white/60'}`}><Zap className="h-4 w-4" /> الكهرباء</button>
        <button id="reports-water-tab" role="tab" aria-controls="reports-water-panel" aria-selected={service === 'water'} type="button" onClick={() => setService('water')} className={`flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-extrabold transition ${service === 'water' ? 'bg-brand-secondary-700 text-white shadow-sm' : 'text-slate-700 hover:bg-white/60'}`}><Droplets className="h-4 w-4" /> المياه</button>
      </div>
      <div id={service === 'electricity' ? 'reports-electricity-panel' : 'reports-water-panel'} role="tabpanel" aria-labelledby={service === 'electricity' ? 'reports-electricity-tab' : 'reports-water-tab'}>
      {service === 'electricity' ? (
        <ReportsTab activeMainMeter={props.activeMainMeter} cycles={props.electricityCycles} users={props.electricityUsers} waterResidents={props.waterResidents} waterCycles={props.waterCycles} settings={props.settings} />
      ) : (
        <WaterReportsTab cycles={props.waterCycles} residents={props.waterResidents} settings={props.settings} />
      )}
      </div>
    </div>
  );
};
