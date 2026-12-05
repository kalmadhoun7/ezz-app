import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Droplets, Zap } from 'lucide-react';
import { db, ensureInitialData } from './db/database';
import type {
  Cycle,
  PendingGap,
  Reading,
  WaterCycle,
  WaterReading,
  WaterResident,
} from './types/models';
import { TopHeader } from './components/layout/TopHeader';
import { LoadingState } from './components/common/LoadingState';
import { BottomNav, type TabKey } from './components/layout/BottomNav';
import { UnifiedDashboardTab } from './components/dashboard/UnifiedDashboardTab';
import { AddReadingTab } from './components/readings/AddReadingTab';
import { CyclesTab } from './components/cycles/CyclesTab';
import { OpenCycleModal } from './components/cycles/OpenCycleModal';
import { ClosingWizardModal } from './components/cycles/ClosingWizardModal';
import { UnifiedReportsTab } from './components/reports/UnifiedReportsTab';
import { PeopleTab } from './components/people/PeopleTab';
import { FundTab } from './components/fund/FundTab';
import { UsersAndSettingsTab } from './components/settings/UsersAndSettingsTab';
import { DataToolsSettings } from './components/settings/DataToolsSettings';
import { WaterAddReadingTab } from './components/water/WaterAddReadingTab';
import { WaterCyclesTab } from './components/water/WaterCyclesTab';
import { WaterClosingWizardModal } from './components/water/WaterClosingWizardModal';
import { WaterResidentsAndSettingsTab } from './components/water/WaterResidentsAndSettingsTab';
import { OpenWaterCycleModal } from './components/water/OpenWaterCycleModal';

export function App() {
  const [ready, setReady] = useState(false);
  const [selectedService, setSelectedService] = useState<'electricity' | 'water'>(() =>
    localStorage.getItem('last-selected-service') === 'water' ? 'water' : 'electricity'
  );
  const [activeTab, setActiveTab] = useState<TabKey>('dashboard');
  const [activeMeterId, setActiveMeterId] = useState<number | null>(null);
  const [openCycleModalOpen, setOpenCycleModalOpen] = useState(false);
  const [closingWizardOpen, setClosingWizardOpen] = useState(false);
  const [waterOpenCycleModalOpen, setWaterOpenCycleModalOpen] = useState(false);
  const [waterClosingWizardOpen, setWaterClosingWizardOpen] = useState(false);
  const [preselectedUserId, setPreselectedUserId] = useState<number | null>(null);
  const [preselectedResidentId, setPreselectedResidentId] = useState<number | null>(null);

  const chooseService = (service: 'electricity' | 'water') => {
    setSelectedService(service);
    localStorage.setItem('last-selected-service', service);
  };

  useEffect(() => {
    ensureInitialData().then(() => setReady(true));
  }, []);

  const settings = useLiveQuery(() => db.settings.get(1));
  const allMeters = useLiveQuery(() => db.meters.toArray()) ?? [];
  const mainMeters = allMeters.filter((m) => m.type === 'MAIN' && m.is_active);
  const users =
    useLiveQuery(() => db.users.filter((u) => u.is_active).toArray()) ?? [];

  useEffect(() => {
    if (mainMeters.length > 0 && (activeMeterId === null || !mainMeters.some((m) => m.id === activeMeterId))) {
      setActiveMeterId(mainMeters[0].id!);
    }
  }, [mainMeters, activeMeterId]);

  const activeMainMeter = mainMeters.find((m) => m.id === activeMeterId);
  const subMeters = allMeters.filter(
    (m) => m.type === 'SUB' && m.is_active && m.parent_meter_id === activeMeterId
  );

  const meterCycles =
    useLiveQuery<Cycle[]>(
      () =>
        activeMeterId !== null
          ? db.cycles
              .where('meter_id')
              .equals(activeMeterId)
              .toArray()
              .then((arr) =>
                arr.sort(
                  (a, b) =>
                    b.start_date.localeCompare(a.start_date) ||
                    (b.id ?? 0) - (a.id ?? 0)
                )
              )
          : Promise.resolve([] as Cycle[]),
      [activeMeterId]
    ) ?? [];

  const openCycle = meterCycles.find((c) => c.status === 'OPEN');
  const closedCycles = meterCycles.filter((c) => c.status === 'CLOSED');

  const extraOpenCycles = meterCycles.filter(
    (c) => c.status === 'OPEN' && c.id !== openCycle?.id
  );
  const openCycleMainReadings =
    useLiveQuery<Reading[]>(
      () =>
        openCycle?.id !== undefined && activeMeterId !== null
          ? db.readings
              .where('cycle_id')
              .equals(openCycle.id)
              .filter((r) => r.meter_id === activeMeterId)
              .toArray()
              .then((arr) =>
                arr.sort(
                  (a, b) => a.sequence_order - b.sequence_order || (a.id ?? 0) - (b.id ?? 0)
                )
              )
          : Promise.resolve([] as Reading[]),
      [openCycle?.id, activeMeterId]
    ) ?? [];

  const pendingGaps =
    useLiveQuery<PendingGap[]>(
      () =>
        openCycle?.id !== undefined
          ? db.pending_gaps
              .where('cycle_id')
              .equals(openCycle.id)
              .filter((g) => g.status === 'PENDING')
              .toArray()
          : Promise.resolve([] as PendingGap[]),
      [openCycle?.id]
    ) ?? [];

  // Water module live queries
  const waterResidents =
    useLiveQuery<WaterResident[]>(
      () => db.water_residents.filter((r) => r.is_active).toArray(),
      []
    ) ?? [];
  const waterCycles =
    useLiveQuery<WaterCycle[]>(
      () =>
        db.water_cycles
          .toArray()
          .then((arr) =>
            arr.sort(
              (a, b) =>
                b.start_date.localeCompare(a.start_date) || (b.id ?? 0) - (a.id ?? 0)
            )
          ),
      []
    ) ?? [];
  const openWaterCycle = waterCycles.find((c) => c.status === 'OPEN');
  const extraOpenWaterCycles = waterCycles.filter(
    (c) => c.status === 'OPEN' && c.id !== openWaterCycle?.id
  );
  const closedWaterCycles = waterCycles.filter((c) => c.status === 'CLOSED');
  const openWaterReadings =
    useLiveQuery<WaterReading[]>(
      () =>
        openWaterCycle?.id !== undefined
          ? db.water_readings
              .where('water_cycle_id')
              .equals(openWaterCycle.id)
              .toArray()
          : Promise.resolve([] as WaterReading[]),
      [openWaterCycle?.id]
    ) ?? [];

  if (!ready || !settings) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-brand-secondary-100 p-6">
        <LoadingState label="جارٍ تجهيز التطبيق والبيانات المحلية…" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-brand-secondary-100 pb-[calc(6rem+env(safe-area-inset-bottom))]">
      <TopHeader
        onSettingsClick={() => setActiveTab('settings')}
        mainMeters={mainMeters}
        activeMeterId={activeMeterId}
        onSelectMeter={setActiveMeterId}
      />

      <main className="mx-auto max-w-2xl px-4 py-4">
        {activeTab === 'people' && (
          <PeopleTab users={users} residents={waterResidents} settings={settings} />
        )}
        {activeTab === 'fund' && <FundTab settings={settings} />}
        {activeTab === 'reports' && (
          <UnifiedReportsTab activeMainMeter={activeMainMeter} electricityCycles={meterCycles} electricityUsers={users} waterCycles={waterCycles} waterResidents={waterResidents} settings={settings} />
        )}
        {activeTab === 'dashboard' && (
          <UnifiedDashboardTab
            activeMainMeter={activeMainMeter}
            electricityCycle={openCycle}
            electricityReadings={openCycleMainReadings}
            pendingGaps={pendingGaps}
            users={users}
            waterCycle={openWaterCycle}
            waterReadings={openWaterReadings}
            residents={waterResidents}
            electricityCycles={meterCycles}
            settings={settings}
            onChoose={(service, destination) => {
              chooseService(service);
              setPreselectedUserId(null);
              setPreselectedResidentId(null);
              setActiveTab(destination);
            }}
            onAddForPerson={(service, personId) => {
              chooseService(service);
              setPreselectedUserId(service === 'electricity' ? personId : null);
              setPreselectedResidentId(service === 'water' ? personId : null);
              setActiveTab('add-reading');
            }}
            onOpenCycle={(service) => {
              chooseService(service);
              if (service === 'water') setWaterOpenCycleModalOpen(true);
              else setOpenCycleModalOpen(true);
            }}
          />
        )}
        {activeTab !== 'people' && activeTab !== 'fund' && activeTab !== 'reports' && activeTab !== 'dashboard' && (
          <>
            {activeTab === 'settings' ? (
              <div className="space-y-4">
                <header className="px-1"><h2 className="text-2xl font-extrabold text-brand-900">الإعدادات والإدارة</h2><p className="mt-1 text-sm text-slate-500">إدارة السكان والعدادات وخيارات كل خدمة من مكان واحد.</p></header>
                <details className="group rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <summary className="cursor-pointer list-none text-base font-extrabold text-brand-900">المستخدمون وعدادات الكهرباء</summary>
                  <div className="mt-4"><UsersAndSettingsTab users={users} waterResidents={waterResidents} allMeters={allMeters} settings={settings} /></div>
                </details>
                <details className="group rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <summary className="cursor-pointer list-none text-base font-extrabold text-brand-900">السكان وإعدادات المياه</summary>
                  <div className="mt-4"><WaterResidentsAndSettingsTab residents={waterResidents} electricityUsers={users} settings={settings} /></div>
                </details>
                <DataToolsSettings />
              </div>
            ) : null}
            {(activeTab === 'add-reading' || activeTab === 'cycles') && (
              <div className="mb-4 grid grid-cols-2 gap-2 rounded-2xl bg-slate-200/70 p-1" role="group" aria-label="اختيار الخدمة">
                <button type="button" aria-pressed={selectedService === 'electricity'} onClick={() => chooseService('electricity')} className={`flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-bold ${selectedService === 'electricity' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600'}`}><Zap className="h-4 w-4" aria-hidden="true" /> الكهرباء</button>
                <button type="button" aria-pressed={selectedService === 'water'} onClick={() => chooseService('water')} className={`flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-bold ${selectedService === 'water' ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-600'}`}><Droplets className="h-4 w-4" aria-hidden="true" /> المياه</button>
              </div>
            )}
            {selectedService === 'electricity' ? (
          <>
            {activeTab === 'add-reading' && (
              <AddReadingTab
                activeMainMeter={activeMainMeter}
                subMeters={subMeters}
                openCycle={openCycle}
                readings={openCycleMainReadings}
                users={users}
                settings={settings}
                preselectedUserId={preselectedUserId}
                onReadingSaved={() => {}}
                onGoToCycles={() => setActiveTab('cycles')}
                onGoToSettings={() => setActiveTab('people')}
                onGoToMeters={() => setActiveTab('settings')}
              />
            )}

            {activeTab === 'cycles' && (
              <CyclesTab
                activeMainMeter={activeMainMeter}
                openCycle={openCycle}
                extraOpenCycles={extraOpenCycles}
                closedCycles={closedCycles}
                readings={openCycleMainReadings}
                pendingGaps={pendingGaps}
                users={users}
                settings={settings}
                onOpenCycleClick={() => setOpenCycleModalOpen(true)}
                onStartClosingWizard={() => setClosingWizardOpen(true)}
                onAddForUser={(userId) => {
                  chooseService('electricity');
                  setPreselectedUserId(userId);
                  setPreselectedResidentId(null);
                  setActiveTab('add-reading');
                }}
              />
            )}

          </>
            ) : (
          <>
            {activeTab === 'add-reading' && (
              <WaterAddReadingTab
                openCycle={openWaterCycle}
                readings={openWaterReadings}
                residents={waterResidents}
                electricityCycles={meterCycles}
                settings={settings}
                preselectedResidentId={preselectedResidentId}
                onGoToCycles={() => setActiveTab('cycles')}
                onGoToSettings={() => setActiveTab('people')}
              />
            )}

            {activeTab === 'cycles' && (
              <WaterCyclesTab
                openCycle={openWaterCycle}
                extraOpenCycles={extraOpenWaterCycles}
                closedCycles={closedWaterCycles}
                allWaterCycles={waterCycles}
                electricityCycles={meterCycles}
                residents={waterResidents}
                electricityUsers={users}
                readings={openWaterReadings}
                settings={settings}
                onOpenCycleClick={() => setWaterOpenCycleModalOpen(true)}
                onStartClosingWizard={() => setWaterClosingWizardOpen(true)}
              />
            )}

          </>
        )}
          </>
        )}
      </main>

      <BottomNav
        activeTab={activeTab}
        onChangeTab={(tab) => {
          if (tab === 'add-reading') {
            setPreselectedUserId(null);
            setPreselectedResidentId(null);
          }
          setActiveTab(tab);
        }}
        pendingGapsCount={pendingGaps.length}
      />

      <OpenCycleModal
        open={openCycleModalOpen}
        onClose={() => setOpenCycleModalOpen(false)}
        mainMeter={activeMainMeter}
        settings={settings}
        onOpened={() => setActiveTab('dashboard')}
      />

      {openCycle && (
        <ClosingWizardModal
          open={closingWizardOpen}
          onClose={() => setClosingWizardOpen(false)}
          cycle={openCycle}
          readings={openCycleMainReadings}
          pendingGaps={pendingGaps}
          users={users}
          settings={settings}
          onClosed={() => setClosingWizardOpen(false)}
        />
      )}

      <OpenWaterCycleModal
        open={waterOpenCycleModalOpen}
        onClose={() => setWaterOpenCycleModalOpen(false)}
        electricityCycles={meterCycles}
        waterCycles={waterCycles}
        onOpened={() => setActiveTab('dashboard')}
      />

      {openWaterCycle && (
        <WaterClosingWizardModal
          open={waterClosingWizardOpen}
          onClose={() => setWaterClosingWizardOpen(false)}
          waterCycle={openWaterCycle}
          waterReadings={openWaterReadings}
          residents={waterResidents}
          closedElectricityCycles={closedCycles}
          electricityUsers={users}
          settings={settings}
          onClosed={() => setWaterClosingWizardOpen(false)}
        />
      )}
    </div>
  );
}

export default App;
