import Dexie, { type EntityTable } from 'dexie';
import { formatDateSlash } from '../utils/format';
import { reconcilePendingGapsWithReading } from './readingService';
import type {
  Cycle,
  CycleSnapshot,
  CycleUserAdjustment,
  FundTransaction,
  Meter,
  Payment,
  PendingGap,
  Reading,
  Settings,
  User,
  WaterCycle,
  WaterCycleResidentAdjustment,
  WaterPayment,
  WaterReading,
  WaterResident,
} from '../types/models';

export class SmlDatabase extends Dexie {
  settings!: EntityTable<Settings, 'id'>;
  meters!: EntityTable<Meter, 'id'>;
  users!: EntityTable<User, 'id'>;
  cycles!: EntityTable<Cycle, 'id'>;
  readings!: EntityTable<Reading, 'id'>;
  pending_gaps!: EntityTable<PendingGap, 'id'>;
  cycle_user_adjustments!: EntityTable<CycleUserAdjustment, 'id'>;
  payments!: EntityTable<Payment, 'id'>;
  cycle_snapshots!: EntityTable<CycleSnapshot, 'id'>;

  // Water module stores
  water_residents!: EntityTable<WaterResident, 'id'>;
  water_cycles!: EntityTable<WaterCycle, 'id'>;
  water_readings!: EntityTable<WaterReading, 'id'>;
  water_cycle_adjustments!: EntityTable<WaterCycleResidentAdjustment, 'id'>;
  water_payments!: EntityTable<WaterPayment, 'id'>;

  // Building fund ledger
  fund_transactions!: EntityTable<FundTransaction, 'id'>;

  constructor() {
    super('SharedMeterLedgerDB');
    this.version(1).stores({
      settings: 'id',
      meters: '++id, type, parent_meter_id, default_user_id, is_active',
      users: '++id, &name, is_active',
      cycles: '++id, meter_id, status, start_date',
      readings: '++id, cycle_id, meter_id, user_id, recorded_at, linked_sub_reading_id, sequence_order',
      pending_gaps: '++id, cycle_id, meter_id, status, detected_at',
      cycle_user_adjustments: '++id, cycle_id, user_id, [cycle_id+user_id]',
      payments: '++id, user_id, cycle_id, payment_date',
      cycle_snapshots: '++id, cycle_id, snapshot_type',
    });

    this.version(2).stores({
      settings: 'id',
      meters: '++id, type, parent_meter_id, default_user_id, is_active',
      users: '++id, &name, is_active',
      cycles: '++id, meter_id, status, start_date',
      readings: '++id, cycle_id, meter_id, user_id, recorded_at, linked_sub_reading_id, sequence_order',
      pending_gaps: '++id, cycle_id, meter_id, status, detected_at',
      cycle_user_adjustments: '++id, cycle_id, user_id, [cycle_id+user_id]',
      payments: '++id, user_id, cycle_id, payment_date',
      cycle_snapshots: '++id, cycle_id, snapshot_type',
      water_residents: '++id, &name, linked_electricity_user_id, is_active',
      water_cycles: '++id, status, linked_electricity_cycle_id, start_date',
      water_readings: '++id, water_cycle_id, resident_id, [water_cycle_id+resident_id], recorded_at',
      water_cycle_adjustments: '++id, water_cycle_id, resident_id, [water_cycle_id+resident_id]',
      water_payments: '++id, resident_id, water_cycle_id, payment_date',
    });

    this.version(3)
      .stores({
        settings: 'id',
        meters: '++id, type, parent_meter_id, default_user_id, is_active',
        users: '++id, &name, resident_category, is_active',
        cycles: '++id, meter_id, status, start_date',
        readings: '++id, cycle_id, meter_id, user_id, recorded_at, linked_sub_reading_id, sequence_order',
        pending_gaps: '++id, cycle_id, meter_id, status, detected_at',
        cycle_user_adjustments: '++id, cycle_id, user_id, [cycle_id+user_id]',
        payments: '++id, user_id, cycle_id, payment_date',
        cycle_snapshots: '++id, cycle_id, snapshot_type',
        water_residents: '++id, &name, linked_electricity_user_id, is_active',
        water_cycles: '++id, status, linked_electricity_cycle_id, start_date',
        water_readings: '++id, water_cycle_id, resident_id, [water_cycle_id+resident_id], recorded_at',
        water_cycle_adjustments: '++id, water_cycle_id, resident_id, [water_cycle_id+resident_id]',
        water_payments: '++id, resident_id, water_cycle_id, payment_date',
        fund_transactions: '++id, type, category, transaction_date, linked_payment_id, linked_cycle_id',
      })
      .upgrade(async (tx) => {
        const residents = await tx.table('water_residents').toArray();
        const internalUserIds = new Set<number>(
          residents
            .map((r: WaterResident) => r.linked_electricity_user_id)
            .filter((id: number | null): id is number => id !== null)
        );
        const settings = (await tx.table('settings').get(1)) as Settings | undefined;
        const sourceId = settings?.water_source_electricity_user_id;

        const users = (await tx.table('users').toArray()) as User[];
        for (const u of users) {
          if (u.id === undefined || u.resident_category) continue;
          const cat =
            internalUserIds.has(u.id) || u.id === sourceId || u.name === 'عمارة الحرمين'
              ? 'INTERNAL'
              : 'EXTERNAL';
          await tx.table('users').update(u.id, { resident_category: cat });
        }
      });
  }
}

export const db = new SmlDatabase();

/**
 * Ensures default settings and an initial main meter exist on first launch.
 */
export async function ensureInitialData(): Promise<void> {
  await db.transaction(
    'rw',
    [db.settings, db.meters, db.cycles, db.readings, db.pending_gaps, db.users],
    async () => {
      const existingSettings = await db.settings.get(1);
      if (!existingSettings) {
        await db.settings.put({
          id: 1,
          default_kwh_price_agorot: 1000, // 10.00 ILS default
          currency_symbol: 'شيكل',
          anomaly_threshold_tenths: 1000, // 100.0 kWh
          default_invoice_mode: 'COMPACT',
          show_discount_by_default: false,
          water_source_electricity_user_id: null,
        });
      } else if (existingSettings.water_source_electricity_user_id === undefined) {
        const haramain = await db.users.where('name').equals('عمارة الحرمين').first();
        await db.settings.update(1, {
          water_source_electricity_user_id: haramain?.id ?? null,
        });
      }

    const meterCount = await db.meters.count();
    if (meterCount === 0) {
      await db.meters.add({
        name: 'العداد الرئيسي',
        type: 'MAIN',
        parent_meter_id: null,
        default_user_id: null,
        is_active: true,
        created_at: new Date().toISOString(),
      });
    }

    // One-time migration: normalize existing cycle names to date-based format
    const migrationKey = 'sml_cycle_titles_migrated_v4';
    const alreadyMigrated =
      typeof localStorage !== 'undefined' &&
      localStorage.getItem(migrationKey) === '1';

    if (!alreadyMigrated) {
      const allCycles = await db.cycles.toArray();
      for (const c of allCycles) {
        if (c.id === undefined) continue;
        if (c.status === 'CLOSED' && c.end_date) {
          await db.cycles.update(c.id, {
            title: `دورة "${formatDateSlash(c.start_date)} - ${formatDateSlash(c.end_date)}"`,
          });
        } else if (c.status === 'OPEN') {
          await db.cycles.update(c.id, {
            title: `دورة "${formatDateSlash(c.start_date)}"`,
          });
        }
      }
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(migrationKey, '1');
      }
    }

    // One-time cleanup: reconcile any PENDING gaps in OPEN cycles already covered by readings
    const gapCleanupKey = 'sml_reconcile_pending_gaps_v1';
    const gapsCleaned =
      typeof localStorage !== 'undefined' &&
      localStorage.getItem(gapCleanupKey) === '1';

    if (!gapsCleaned) {
      const openCycles = await db.cycles.where('status').equals('OPEN').toArray();
      for (const c of openCycles) {
        if (c.id === undefined) continue;
        const mainReadings = await db.readings
          .where('cycle_id')
          .equals(c.id)
          .filter((r) => r.meter_id === c.meter_id)
          .toArray();
        for (const r of mainReadings) {
          await reconcilePendingGapsWithReading(
            c.id,
            c.meter_id,
            r.prev_reading_tenths,
            r.curr_reading_tenths
          );
        }
      }
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(gapCleanupKey, '1');
      }
    }
  });
}
