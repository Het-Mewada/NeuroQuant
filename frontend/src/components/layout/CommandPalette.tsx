import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { ScreenId } from '../../types';
import { NAV_ITEMS } from './navigation';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onSelectScreen: (screen: ScreenId) => void;
}

export function CommandPalette({ open, onClose, onSelectScreen }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return NAV_ITEMS;
    return NAV_ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q)
    );
  }, [query]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center pt-24 px-gutter-md bg-dark-background/70"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-lg bg-light-surface-elevated dark:bg-dark-surface-elevated border border-light-border dark:border-dark-border overflow-hidden"
      >
        <div className="flex items-center gap-gutter-sm px-gutter-md py-3 border-b border-light-border dark:border-dark-border">
          <Search className="w-4 h-4 text-light-on-surface-secondary dark:text-dark-on-surface-secondary" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to workspace, terminal, or ledger..."
            className="w-full bg-transparent border-0 p-0 text-body-md text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-secondary dark:placeholder:text-dark-on-surface-secondary focus:ring-0"
          />
          <button
            type="button"
            onClick={onClose}
            className="font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary px-1.5 py-0.5 rounded-sm border border-light-border dark:border-dark-border"
          >
            ESC
          </button>
        </div>
        <div className="p-gutter-sm flex flex-col gap-1 max-h-80 overflow-y-auto">
          <span className="px-gutter-sm py-1 font-label text-label-sm uppercase text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
            Destinations
          </span>
          {filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectScreen(item.id);
                onClose();
              }}
              className="px-gutter-sm py-2 rounded-sm hover:bg-light-surface-secondary dark:hover:bg-dark-surface-secondary flex items-center justify-between text-body-md text-light-on-surface dark:text-dark-on-surface text-left"
            >
              <span>{item.label}</span>
              <span className="font-mono text-mono-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
                {item.shortcut}
              </span>
            </button>
          ))}
          {filtered.length === 0 && (
            <div className="px-gutter-sm py-4 text-center font-body text-body-sm text-light-on-surface-secondary dark:text-dark-on-surface-secondary">
              No matching destinations
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
