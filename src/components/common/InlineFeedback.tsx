import React from 'react';
import { AlertCircle, CheckCircle2, Info } from 'lucide-react';

type FeedbackTone = 'error' | 'success' | 'info';

interface InlineFeedbackProps {
  tone: FeedbackTone;
  message: string;
  className?: string;
}

const styles: Record<FeedbackTone, { icon: React.ComponentType<{ className?: string }>; className: string; role: 'alert' | 'status' }> = {
  error: { icon: AlertCircle, className: 'border-rose-200 bg-rose-50 text-rose-800', role: 'alert' },
  success: { icon: CheckCircle2, className: 'border-brand-secondary-200 bg-brand-secondary-50 text-brand-secondary-900', role: 'status' },
  info: { icon: Info, className: 'border-brand-200 bg-brand-50 text-brand-900', role: 'status' },
};

export const InlineFeedback: React.FC<InlineFeedbackProps> = ({ tone, message, className = '' }) => {
  const style = styles[tone];
  const Icon = style.icon;
  return (
    <p role={style.role} aria-live={tone === 'error' ? 'assertive' : 'polite'} className={`flex items-start gap-2 rounded-xl border p-3 text-xs font-bold leading-5 ${style.className} ${className}`}>
      <Icon aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{message}</span>
    </p>
  );
};
