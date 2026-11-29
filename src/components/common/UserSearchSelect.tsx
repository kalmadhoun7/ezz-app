import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';

interface UserSearchItem {
  id: number;
  name: string;
}

interface UserSearchSelectProps {
  items: UserSearchItem[];
  value: number;
  onChange: (id: number) => void;
  placeholder?: string;
}

export const UserSearchSelect: React.FC<UserSearchSelectProps> = ({
  items,
  value,
  onChange,
  placeholder = 'ابحث بالاسم...',
}) => {
  const selectedItem = useMemo(
    () => items.find((item) => item.id === value) ?? null,
    [items, value]
  );

  const [query, setQuery] = useState(selectedItem?.name ?? '');
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setQuery(selectedItem?.name ?? '');
  }, [selectedItem?.id, selectedItem?.name]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        if (selectedItem) {
          setQuery(selectedItem.name);
        }
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [selectedItem]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || (selectedItem && query === selectedItem.name)) {
      return items;
    }
    return items.filter((item) => item.name.toLowerCase().includes(q));
  }, [items, query, selectedItem]);

  return (
    <div ref={containerRef} className="relative">
      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute right-3 h-4 w-4 text-slate-400" />
        <input
          type="text"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            const next = e.target.value;
            setQuery(next);
            setOpen(true);
            if (value !== 0 && next !== selectedItem?.name) {
              onChange(0);
            }
          }}
          placeholder={placeholder}
          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white pr-9 pl-9 text-sm font-semibold text-slate-900 focus:border-brand-secondary-600 focus:outline-none"
        />
        {(query || value !== 0) && (
          <button
            type="button"
            aria-label="مسح الاختيار"
            onClick={() => {
              setQuery('');
              onChange(0);
              setOpen(true);
            }}
            className="absolute left-2 flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {open && (
        <div className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-lg">
          {filtered.length === 0 ? (
            <p className="px-3 py-2.5 text-center text-xs text-slate-500">
              لا توجد نتائج مطابقة
            </p>
          ) : (
            filtered.map((item) => {
              const isSelected = item.id === value;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onChange(item.id);
                    setQuery(item.name);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-right text-sm font-semibold transition ${
                    isSelected
                      ? 'bg-brand-secondary-50 text-brand-secondary-900'
                      : 'text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <span>{item.name}</span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
