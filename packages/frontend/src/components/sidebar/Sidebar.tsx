import { CompanyLogo } from '@/components/ui/CompanyLogo';
import { NavLink, useLocation } from 'react-router-dom';
import { twMerge } from 'tailwind-merge';
import { ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { Dialog } from '@headlessui/react';
import { LandlordActivityLink } from '@/features/finance/LandlordActivityPage';
import { useNavigationSections } from './navigation';

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
  onToggleCollapse: () => void;
  collapsed: boolean;
}

export function Sidebar({ isOpen, onClose, onToggleCollapse, collapsed }: SidebarProps): JSX.Element {
  const sections = useNavigationSections();
  const { pathname } = useLocation();

  function links(compact: boolean) {
    return (
      <nav className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3" aria-label="Main navigation">
        {sections.map((section) => {
          const Icon = section.icon;
          const active = section.items.some(item => pathname === item.href || pathname.startsWith(item.href + '/'));
          const items = (
            <ul className={twMerge('space-y-0.5', Icon && !compact && 'ml-3 border-l border-white/10 pl-2')}>
              {section.items.map((item) => (
                <li key={item.href}>
                  <NavLink
                    to={item.href}
                    onClick={onClose}
                    aria-label={item.name}
                    title={compact ? item.name : undefined}
                    className={({ isActive }) => twMerge(
                      'flex min-h-9 items-center gap-2.5 rounded-lg px-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-300',
                      compact && 'justify-center',
                      isActive ? 'bg-teal-300/15 font-medium text-teal-200' : 'text-slate-300 hover:bg-white/10 hover:text-white',
                    )}
                  >
                    <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {!compact && <span>{item.name}</span>}
                  </NavLink>
                </li>
              ))}
            </ul>
          );
          if (!Icon) return <div key={section.label}>{items}</div>;
          return (
            <details key={section.label} className="group" open={active || undefined}>
              <summary aria-label={section.label} title={compact ? section.label : undefined}
                className={twMerge(
                  'flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-lg px-2 text-sm font-medium text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-300 [&::-webkit-details-marker]:hidden',
                  compact && 'justify-center',
                  active && 'text-teal-200',
                )}>
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {!compact && <>
                  <span className="flex-1">{section.label}</span>
                  <ChevronDown className="h-3.5 w-3.5 group-open:rotate-180" aria-hidden="true" />
                </>}
              </summary>
              {items}
            </details>
          );
        })}
        <LandlordActivityLink />
      </nav>
    );
  }

  return (
    <>
      <aside className={twMerge(
        'sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-slate-800 bg-slate-950 text-white lg:flex',
        collapsed ? 'w-[68px]' : 'w-56',
      )} aria-label="Desktop sidebar">
        <div className="flex h-16 shrink-0 items-center gap-2.5 border-b border-white/10 px-4">
          <CompanyLogo decorative={!collapsed} />
          {!collapsed && <span className="text-sm font-semibold">Property Insiders</span>}
        </div>
        {links(collapsed)}
        <div className="border-t border-white/10 p-3">
          <button type="button" onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={twMerge('flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-sm text-slate-300 hover:bg-white/10 hover:text-white', collapsed && 'justify-center')}>
            {collapsed ? <ChevronRight className="h-4 w-4" aria-hidden="true" /> : <>
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              <span>Collapse</span>
            </>}
          </button>
        </div>
      </aside>
      <Dialog open={isOpen} onClose={onClose} className="relative z-50 lg:hidden">
        <div className="fixed inset-0 bg-slate-950/60" aria-hidden="true" />
        <Dialog.Panel className="fixed inset-y-0 left-0 flex w-64 max-w-[85vw] flex-col bg-slate-950 text-white">
          <div className="flex h-16 shrink-0 items-center justify-between border-b border-white/10 px-4">
            <Dialog.Title className="flex items-center gap-2.5 text-sm font-semibold">
              <CompanyLogo decorative />
              Property Insiders
            </Dialog.Title>
            <button type="button" onClick={onClose} className="rounded p-2 hover:bg-white/10" aria-label="Close navigation">
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          {isOpen && links(false)}
        </Dialog.Panel>
      </Dialog>
    </>
  );
}
