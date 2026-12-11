import { BookOpenCheck, CandlestickChart, GitBranch, LayoutDashboard, Menu } from 'lucide-react';
import type { ScreenId } from '../../types';

interface MobileNavProps {
  activeScreen: ScreenId;
  onSelectScreen: (screen: ScreenId) => void;
  onOpenCommandPalette: () => void;
}

export function MobileNav({ activeScreen, onSelectScreen, onOpenCommandPalette }: MobileNavProps) {
  const items: Array<{ id: ScreenId; label: string; Icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', Icon: LayoutDashboard },
    { id: 'terminal', label: 'Terminal', Icon: CandlestickChart },
    { id: 'execution-book', label: 'Book', Icon: BookOpenCheck },
    { id: 'decision-intelligence', label: 'AI Feed', Icon: GitBranch },
  ];

  return (
    <nav
      aria-label="Mobile Navigation"
      className="md:hidden fixed bottom-0 inset-x-0 z-30 h-14 bg-light-surface dark:bg-dark-surface border-t border-light-border dark:border-dark-border grid grid-cols-5 items-center"
    >
      {items.map(({ id, label, Icon }) => {
        const active = activeScreen === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onSelectScreen(id)}
            aria-current={active ? 'page' : undefined}
            className={`flex flex-col items-center justify-center gap-0.5 ${
              active
                ? 'text-light-primary dark:text-dark-primary'
                : 'text-light-on-surface-secondary dark:text-dark-on-surface-secondary'
            }`}
          >
            <Icon className="w-4 h-4" />
            <span className="font-label text-label-sm">{label}</span>
          </button>
        );
      })}
      <button
        type="button"
        onClick={onOpenCommandPalette}
        className="flex flex-col items-center justify-center gap-0.5 text-light-on-surface-secondary dark:text-dark-on-surface-secondary"
      >
        <Menu className="w-4 h-4" />
        <span className="font-label text-label-sm">More</span>
      </button>
    </nav>
  );
}
