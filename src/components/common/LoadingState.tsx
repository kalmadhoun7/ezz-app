import React from 'react';
import { LoaderCircle } from 'lucide-react';

interface LoadingStateProps {
  label: string;
  compact?: boolean;
}

export const LoadingState: React.FC<LoadingStateProps> = ({ label, compact = false }) => (
  <div
    role="status"
    aria-live="polite"
    className={`flex items-center justify-center gap-2 rounded-2xl bg-brand-50 text-sm font-semibold text-brand-800 ${compact ? 'px-3 py-2.5' : 'px-4 py-6'}`}
  >
    <LoaderCircle aria-hidden="true" className="h-4 w-4 shrink-0 animate-spin" />
    <span>{label}</span>
  </div>
);
