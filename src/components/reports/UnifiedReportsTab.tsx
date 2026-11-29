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
    <div className="space-y-4" dir="rtl">
      <header>
        <h2 className="text-lg font-bold text-slate-900">التقارير</h2>
        <p className="mt-1 text-xs text-slate-500">اختر الخدمة لعرض تقاريرها وتصديرها</p>
      </header>
      <div className="grid grid-cols-2 gap-2 rounded-2xl bg-brand-secondary-100/80 p-1.5" role="tablist" aria-label="خدمة التقرير">
        <button id="reports-electricity-tab" role="tab" aria-controls="reports-electricity-panel" aria-selected={service === 'electricity'} type="button" onClick={() => setService('electricity')} className={`flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-bold ${service === 'electricity' ? 'bg-white text-brand-800 shadow-xs' : 'text-slate-600'}`}><Zap className="h-4 w-4" /> الكهرباء</button>
        <button id="reports-water-tab" role="tab" aria-controls="reports-water-panel" aria-selected={service === 'water'} type="button" onClick={() => setService('water')} className={`flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-bold ${service === 'water' ? 'bg-white text-brand-secondary-800 shadow-xs' : 'text-slate-600'}`}><Droplets className="h-4 w-4" /> المياه</button>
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
