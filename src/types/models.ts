export type MeterType = 'MAIN' | 'SUB';
export type CycleStatus = 'OPEN' | 'CLOSED';
export type PendingGapStatus = 'PENDING' | 'RESOLVED' | 'KEPT_AS_LOSS';
export type InvoiceMode = 'COMPACT' | 'DETAILED';
export type SnapshotType = 'PRE_CLOSE_ORIGINAL' | 'REOPEN_DRAFT';

export interface Settings {
  id: number; // Always 1
  default_kwh_price_agorot: number; // e.g., 10.00 ILS = 1000
  currency_symbol: string; // e.g., 'شيكل' or '₪'
  anomaly_threshold_tenths: number; // e.g., 100.0 kWh = 1000
  default_invoice_mode: InvoiceMode;
  show_discount_by_default: boolean;
  water_source_electricity_user_id?: number | null;
}

export interface Meter {
  id?: number;
  name: string;
  type: MeterType;
  parent_meter_id: number | null;
  default_user_id: number | null;
  is_active: boolean;
  created_at: string; // ISO string
}

export interface User {
  id?: number;
  name: string; // unique
  whatsapp_phone: string | null;
  notes: string;
  is_active: boolean;
  created_at: string;
}

export interface Cycle {
  id?: number;
  meter_id: number; // Main meter ID
  title: string;
  start_date: string; // ISO string
  end_date: string | null;
  opening_reading_tenths: number;
  closing_reading_tenths: number | null;
  kwh_price_agorot: number; // Snapshot of rate for this cycle
  status: CycleStatus;
  bill_prev_tenths: number | null;
  bill_curr_tenths: number | null;
  bill_kwh_tenths: number | null;
  bill_amount_agorot: number | null;
  unallocated_loss_tenths: number;
  surcharge_agorot: number;
  closed_at: string | null;
}

export interface Reading {
  id?: number;
  cycle_id: number;
  meter_id: number;
  user_id: number;
  prev_reading_tenths: number;
  curr_reading_tenths: number;
  consumption_tenths: number; // curr - prev (integer tenths)
  recorded_at: string; // ISO string
  notes: string;
  linked_sub_reading_id: number | null; // On MAIN reading, points to SUB reading id
  is_system_generated_from_loss: boolean; // Internal admin-only flag
  sequence_order: number;
}

export interface PendingGap {
  id?: number;
  cycle_id: number;
  meter_id: number;
  from_reading_tenths: number;
  to_reading_tenths: number;
  gap_tenths: number;
  detected_at: string;
  status: PendingGapStatus;
  resolved_note: string;
}

export interface CycleUserAdjustment {
  id?: number;
  cycle_id: number;
  user_id: number;
  discount_kwh_tenths: number;
  surcharge_agorot: number;
  /** Non-zero only when FINANCIAL_ONLY reallocation was applied without shifting readings yet */
  reallocation_kwh_tenths?: number;
}

export interface Payment {
  id?: number;
  user_id: number;
  cycle_id: number | null;
  amount_agorot: number;
  payment_date: string;
  notes: string;
}

export interface CycleClosingDraft {
  billPrevTenths: number;
  billCurrTenths: number;
  billAmountAgorot: number;
  endDate: string;
  userLossAllocations: Record<number, number>;
  transferSourceUserId: number;
  userTransfers: Record<number, number>;
  transferMode: 'SHIFT_READINGS' | 'FINANCIAL_ONLY';
  discountKwhTenths: number;
  userDiscountKwh: Record<number, number>;
  surchargeMode: 'RECALCULATE_RATE' | 'DISTRIBUTE_SURCHARGE';
  userSurchargesAgorot: Record<number, number>;
}

export interface CycleSnapshotPayload {
  readings: Reading[];
  pending_gaps: PendingGap[];
  carried_over_reading_ids?: number[];
  split_reading_info?: {
    original_reading_id: number;
    new_cycle_reading_id: number;
  }[];
  closing_draft?: CycleClosingDraft;
}

export interface CycleSnapshot {
  id?: number;
  cycle_id: number;
  snapshot_type: SnapshotType;
  payload_json: string;
  created_at: string;
}

// ==========================================
// Water Meter Module Models (Thousandths m³)
// ==========================================

export type WaterDiscountMode = 'NET_BUILDING_BILL' | 'GROSS_WITH_MANUAL_DISCOUNT';

export interface WaterResident {
  id?: number;
  name: string;
  meter_name: string;
  whatsapp_phone: string | null;
  /** Optional link to an electricity user so their personal electricity bill is combined with water */
  linked_electricity_user_id: number | null;
  /** If true, resident is charged full gross cup price (before building electricity discounts) */
  exempt_from_building_discount?: boolean;
  notes: string;
  is_active: boolean;
  created_at: string;
}

export interface WaterCycle {
  id?: number;
  title: string;
  start_date: string;
  end_date: string | null;
  status: CycleStatus;
  /** Linked closed electricity cycle when closed */
  linked_electricity_cycle_id: number | null;
  source_electricity_user_id: number | null;
  discount_mode: WaterDiscountMode | null;
  /** Total water cups (thousandths) in cycle */
  total_cups_thousandths: number;
  /** Building electricity kWh (tenths) & net/gross amount (agorot) used for pricing */
  building_kwh_tenths: number;
  building_electricity_amount_agorot: number;
  /** Computed price per cubic meter (agorot) for standard residents */
  price_per_cup_agorot: number;
  /** Full gross price per cubic meter (agorot) for exempt residents */
  exempt_price_per_cup_agorot?: number;
  /** Final building electricity bill (net after building discount) */
  building_net_bill_agorot?: number;
  /** Net water cups amount collected after manual discounts (excluding residents' electricity) */
  water_cups_net_total_agorot?: number;
  /** Total required bills (building net bill + linked residents' electricity) */
  total_required_bill_agorot?: number;
  /** Total final net amount collected from all residents (water + electricity - discounts + 0.30 rounding) */
  total_collected_final_agorot?: number;
  /** Deficit if total_collected_final_agorot < total_required_bill_agorot */
  water_deficit_agorot?: number;
  /** Saved wizard inputs so reopening restores all discounts & settings */
  closing_draft?: WaterCycleClosingDraft;
  closed_at: string | null;
}

export interface WaterCycleClosingDraft {
  linkedElectricityCycleId: number;
  sourceElectricityUserId: number;
  discountMode: WaterDiscountMode;
  endDate: string;
  residentDiscountsAgorot: Record<number, number>;
}

export interface WaterReading {
  id?: number;
  water_cycle_id: number;
  resident_id: number;
  prev_reading_thousandths: number;
  curr_reading_thousandths: number;
  consumption_thousandths: number;
  recorded_at: string;
  notes: string;
}

export interface WaterCycleResidentAdjustment {
  id?: number;
  water_cycle_id: number;
  resident_id: number;
  /** Water cost before discount/rounding (agorot) */
  water_amount_agorot: number;
  /** Personal electricity consumption (tenths) & cost (agorot) pulled from linked electricity cycle */
  electricity_kwh_tenths: number;
  electricity_amount_agorot: number;
  /** Manual discount (agorot) applied to combined total (water + electricity) */
  discount_agorot: number;
  /** Final rounded net amount (agorot) using 0.30 threshold */
  final_net_amount_agorot: number;
}

export interface WaterPayment {
  id?: number;
  resident_id: number;
  water_cycle_id: number | null;
  amount_agorot: number;
  payment_date: string;
  notes: string;
}
