import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, ensureInitialData } from './db/database';
import type {
  Cycle,
  PendingGap,
  Reading,
  WaterCycle,
  WaterReading,
  WaterResident,
} from './types/models';
import { TopHeader, type AppSection } from './components/layout/TopHeader';
import { BottomNav, type TabKey } from './components/layout/BottomNav';
import { DashboardTab } from './components/dashboard/DashboardTab';
import { AddReadingTab } from './components/readings/AddReadingTab';
import { CyclesTab } from './components/cycles/CyclesTab';
import { OpenCycleModal } from './components/cycles/OpenCycleModal';
import { ClosingWizardModal } from './components/cycles/ClosingWizardModal';
import { ReportsTab } from './components/reports/ReportsTab';
import { UsersAndSettingsTab } from './components/settings/UsersAndSettingsTab';
import { WaterDashboardTab } from './components/water/WaterDashboardTab';
import { WaterAddReadingTab } from './components/water/WaterAddReadingTab';
import { WaterCyclesTab } from './components/water/WaterCyclesTab';
import { WaterClosingWizardModal } from './components/water/WaterClosingWizardModal';
import { WaterReportsTab } from './components/water/WaterReportsTab';
import { WaterResidentsAndSettingsTab } from './components/water/WaterResidentsAndSettingsTab';
import { OpenWaterCycleModal } from './components/water/OpenWaterCycleModal';

export function App() {
  const [ready, setReady] = useState(false);
  const [appSection, setAppSection] = useState<AppSection>('electricity');
  const [activeTab, setActiveTab] = useState<TabKey>('dashboard');
  const [activeMeterId, setActiveMeterId] = useState<number | null>(null);
  const [openCycleModalOpen, setOpenCycleModalOpen] = useState(false);
  const [closingWizardOpen, setClosingWizardOpen] = useState(false);
  const [waterOpenCycleModalOpen, setWaterOpenCycleModalOpen] = useState(false);
  const [waterClosingWizardOpen, setWaterClosingWizardOpen] = useState(false);
  const [preselectedUserId, setPreselectedUserId] = useState<number | null>(null);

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
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm font-bold text-slate-600">
        جارٍ تهيئة قاعدة البيانات المحلية...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-24">
      <TopHeader
        section={appSection}
        onChangeSection={(s) => {
          setAppSection(s);
          setActiveTab('dashboard');
        }}
        mainMeters={mainMeters}
        activeMeterId={activeMeterId}
        onSelectMeter={setActiveMeterId}
      />

      <main className="mx-auto max-w-2xl px-4 py-4">
        {appSection === 'electricity' ? (
          <>
            {activeTab === 'dashboard' && (
              <DashboardTab
                activeMainMeter={activeMainMeter}
                openCycle={openCycle}
                readings={openCycleMainReadings}
                pendingGaps={pendingGaps}
                users={users}
                settings={settings}
                onAddReadingClick={(uid) => {
                  setPreselectedUserId(uid ?? null);
                  setActiveTab('add-reading');
                }}
                onOpenCycleClick={() => setOpenCycleModalOpen(true)}
                onGoToCycles={() => setActiveTab('cycles')}
              />
            )}

            {activeTab === 'add-reading' && (
              <AddReadingTab
                activeMainMeter={activeMainMeter}
                subMeters={subMeters}
                openCycle={openCycle}
                users={users}
                settings={settings}
                preselectedUserId={preselectedUserId}
                onReadingSaved={() => {}}
                onGoToCycles={() => setActiveTab('cycles')}
                onGoToSettings={() => setActiveTab('settings')}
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
              />
            )}

            {activeTab === 'reports' && (
              <ReportsTab
                activeMainMeter={activeMainMeter}
                cycles={meterCycles}
                users={users}
                waterResidents={waterResidents}
                waterCycles={waterCycles}
                settings={settings}
              />
            )}

            {activeTab === 'settings' && (
              <UsersAndSettingsTab
                users={users}
                waterResidents={waterResidents}
                allMeters={allMeters}
                settings={settings}
              />
            )}
          </>
        ) : (
          <>
            {activeTab === 'dashboard' && (
              <WaterDashboardTab
                openCycle={openWaterCycle}
                readings={openWaterReadings}
                residents={waterResidents}
                electricityCycles={meterCycles}
                settings={settings}
                onAddReadingClick={() => setActiveTab('add-reading')}
                onOpenCycleClick={() => setWaterOpenCycleModalOpen(true)}
              />
            )}

            {activeTab === 'add-reading' && (
              <WaterAddReadingTab
                openCycle={openWaterCycle}
                residents={waterResidents}
                onGoToCycles={() => setActiveTab('cycles')}
                onGoToSettings={() => setActiveTab('settings')}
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

            {activeTab === 'reports' && (
              <WaterReportsTab
                cycles={waterCycles}
                residents={waterResidents}
                settings={settings}
              />
            )}

            {activeTab === 'settings' && (
              <WaterResidentsAndSettingsTab
                residents={waterResidents}
                electricityUsers={users}
                settings={settings}
              />
            )}
          </>
        )}
      </main>

      <BottomNav
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        pendingGapsCount={appSection === 'electricity' ? pendingGaps.length : 0}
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
