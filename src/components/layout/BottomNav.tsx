import React from 'react';
import {
  Home,
  PlusCircle,
  RefreshCw,
  FileBarChart2,
  UsersRound,
  Wallet,
} from 'lucide-react';

export type TabKey = 'dashboard' | 'add-reading' | 'cycles' | 'people' | 'fund' | 'reports' | 'settings';

interface BottomNavProps {
  activeTab: TabKey;
  onChangeTab: (tab: TabKey) => void;
  pendingGapsCount?: number;
}

const TABS: { key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: 'dashboard', label: 'الرئيسية', icon: Home },
  { key: 'add-reading', label: 'قراءة', icon: PlusCircle },
  { key: 'cycles', label: 'الدورات', icon: RefreshCw },
  { key: 'people', label: 'السكان', icon: UsersRound },
  { key: 'fund', label: 'الصندوق', icon: Wallet },
  { key: 'reports', label: 'التقارير', icon: FileBarChart2 },
];

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  onChangeTab,
  pendingGapsCount = 0,
}) => {
  return (
    <nav aria-label="التنقل الرئيسي" className="fixed right-0 bottom-0 left-0 z-30 border-t border-brand-secondary-200 bg-brand-secondary-100/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md">
      <div className="mx-auto grid max-w-2xl grid-cols-6">
        {TABS.map(({ key, label, icon: Icon }) => {
          const isActive = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onChangeTab(key)}
              className={`relative flex min-h-[58px] flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] font-semibold transition ${
                isActive
                  ? 'text-brand-700'
                  : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'
              }`}
            >
              {isActive && (
                <span className="absolute top-0 right-3 left-3 h-0.5 rounded-full bg-brand-700" />
              )}
              <div className={`relative flex h-7 w-10 items-center justify-center rounded-xl transition ${isActive ? 'bg-brand-secondary-100 text-brand-800' : ''}`}>
                <Icon className="h-5 w-5" />
                {key === 'cycles' && pendingGapsCount > 0 && (
                  <span className="absolute -top-1.5 -left-2.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-accent-500 px-1 text-[10px] font-bold text-white">
                    {pendingGapsCount}
                  </span>
                )}
              </div>
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
