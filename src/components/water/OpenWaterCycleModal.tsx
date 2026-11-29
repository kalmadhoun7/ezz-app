import React, { useEffect, useMemo, useState } from 'react';
import { Modal } from '../common/Modal';
import { deriveWaterCycleTitle, openNewWaterCycle } from '../../db/waterService';
import { formatDateSlash } from '../../utils/format';
import type { Cycle, WaterCycle } from '../../types/models';

interface OpenWaterCycleModalProps {
  open: boolean;
  onClose: () => void;
  electricityCycles: Cycle[];
  waterCycles: WaterCycle[];
  onOpened?: () => void;
}

export const OpenWaterCycleModal: React.FC<OpenWaterCycleModalProps> = ({
  open,
  onClose,
  electricityCycles,
  waterCycles,
  onOpened,
}) => {
  const availableElectricityCycles = useMemo(() => {
    const linkedIds = new Set(
      waterCycles
        .map((wc) => wc.linked_electricity_cycle_id)
        .filter((id): id is number => id !== null)
    );
    return electricityCycles.filter((ec) => ec.id && !linkedIds.has(ec.id));
  }, [electricityCycles, waterCycles]);

  const [selectedElecId, setSelectedElecId] = useState<number | ''>('');
  const [customTitle, setCustomTitle] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      const firstId = availableElectricityCycles[0]?.id ?? '';
      setSelectedElecId(firstId);
      setCustomTitle('');
      setError('');
    }
  }, [open, availableElectricityCycles.length]);

  const selectedCycle = availableElectricityCycles.find(
    (c) => c.id === selectedElecId
  );

  const previewTitle = selectedCycle
    ? deriveWaterCycleTitle(selectedCycle.title)
    : `دورة مياه "${formatDateSlash(new Date().toISOString())}"`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await openNewWaterCycle({
        linked_electricity_cycle_id:
          selectedElecId !== '' ? Number(selectedElecId) : null,
        title: customTitle.trim() || previewTitle,
      });
      onOpened?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر فتح دورة المياه');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="فتح دورة مياه جديدة">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-xs font-bold text-slate-700">
            اختر دورة الكهرباء المرتبطة (المفتوحة أو المغلقة غير المرتبطة بمياه):
          </label>
          <select
            value={selectedElecId}
            onChange={(e) =>
              setSelectedElecId(e.target.value ? Number(e.target.value) : '')
            }
            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-900"
          >
            {availableElectricityCycles.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title} ({c.status === 'OPEN' ? 'مفتوحة' : 'مغلقة'})
              </option>
            ))}
            <option value="">بدون ربط بدورة كهرباء حالياً</option>
          </select>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-bold text-slate-700">
            اسم دورة المياه (اختياري — الافتراضي حسب دورة الكهرباء):
          </label>
          <input
            type="text"
            value={customTitle}
            onChange={(e) => setCustomTitle(e.target.value)}
            placeholder={previewTitle}
            className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm font-semibold"
          />
        </div>

        {error && (
          <p className="rounded-xl bg-rose-50 p-2.5 text-xs font-bold text-rose-700">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={saving}
          className="min-h-[48px] w-full rounded-xl bg-brand-secondary-700 px-4 text-sm font-bold text-white hover:bg-brand-secondary-800 disabled:opacity-50"
        >
          {saving ? 'جارٍ الفتح...' : 'فتح دورة المياه'}
        </button>
      </form>
    </Modal>
  );
};
