import React from 'react';
import type { AuthUser, HealthDto } from '../types/api';

export type NavTab = 'live' | 'schema' | 'pipeline' | 'hr' | 'confirmation' | 'codebase';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: string }> = [
  { id: 'live', label: 'Live Stream & Overlay', icon: 'videocam' },
  { id: 'schema', label: 'pgvector Schema', icon: 'dataset' },
  { id: 'pipeline', label: 'Face Engine Pipeline', icon: 'memory' },
  { id: 'hr', label: 'HR & Employees', icon: 'badge' },
  { id: 'confirmation', label: '4-Step Confirmation & Offer', icon: 'fact_check' },
  { id: 'codebase', label: 'Codebase & Docker', icon: 'layers' },
];

interface LayoutProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  darkMode: boolean;
  onToggleDark: () => void;
  health?: HealthDto;
  user: AuthUser;
  onLogout: () => void;
  toast: { title: string; desc: string; isError?: boolean } | null;
  onDismissToast: () => void;
  children: React.ReactNode;
}

export default function Layout({
  activeTab,
  onSelectTab,
  darkMode,
  onToggleDark,
  health,
  user,
  onLogout,
  toast,
  onDismissToast,
  children,
}: LayoutProps) {
  return (
    <div className={`${darkMode ? 'dark' : ''} min-h-screen bg-background text-on-surface`}>
      {/* Fixed Top Header */}
      <header className="fixed top-0 left-0 right-0 h-16 bg-surface-container-lowest/90 backdrop-blur-xl shadow-[0_1px_8px_rgba(0,0,0,0.04)] z-50 border-b border-outline-variant/30">
        <div className="h-16 w-full px-margin flex items-center justify-between">
          <div className="flex items-center gap-space-lg">
            <div className="flex items-center gap-space-sm">
              <div className="h-9 px-space-sm bg-primary rounded-lg flex items-center gap-space-xs text-on-primary shadow-sm">
                <span className="material-symbols-outlined text-[20px]">fingerprint</span>
                <span className="font-headline-sm text-headline-sm tracking-tight">
                  {health?.companyName?.split(' ')[0] || 'BUDDY'}
                </span>
              </div>
              <span className="font-label-sm text-label-sm uppercase px-space-xs py-0.5 rounded bg-surface-container-high text-primary">
                V2.4-PROD
              </span>
            </div>
          </div>

          <div className="flex items-center gap-space-md">
            <button
              type="button"
              onClick={onToggleDark}
              className="flex items-center justify-center p-2 rounded-lg text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors cursor-pointer"
              title="Toggle Light / Dark Mode"
              aria-label="Toggle Light or Dark Mode"
            >
              <span className="material-symbols-outlined text-[20px]">{darkMode ? 'light_mode' : 'dark_mode'}</span>
            </button>

            <div className="flex items-center gap-2 pl-2 border-l border-outline-variant">
              <div className="hidden sm:flex flex-col text-right">
                <span className="font-label-md text-on-surface">{user.fullName}</span>
                <span className="font-label-sm text-outline uppercase">{user.role}</span>
              </div>
              <button
                type="button"
                onClick={onLogout}
                title="Sign out"
                className="w-8 h-8 rounded-full bg-primary flex items-center justify-center text-on-primary hover:bg-primary-container cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">logout</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Fixed Sidebar */}
      <aside className="fixed left-0 top-16 bottom-0 w-64 bg-surface-container-lowest shadow-[0_1px_8px_rgba(0,0,0,0.04)] z-40 flex flex-col justify-between py-space-md border-r border-outline-variant/20">
        <div className="flex flex-col gap-space-xs px-space-sm">
          <div className="px-space-sm py-space-xs">
            <span className="font-label-sm uppercase tracking-wider text-outline">Core Navigation</span>
          </div>
          <nav className="flex flex-col gap-1" aria-label="Primary Navigation">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`flex items-center gap-space-sm px-space-md py-2.5 rounded-lg transition-all font-label-lg text-left cursor-pointer ${
                    active
                      ? 'bg-primary-container text-on-primary font-semibold'
                      : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                  }`}
                >
                  <span className="material-symbols-outlined text-[20px]">{item.icon}</span>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="px-space-md">
          <div className="p-space-sm bg-surface-container-low rounded-lg border border-outline-variant flex flex-col gap-space-xs">
            <div className="flex items-center justify-between">
              <span className="font-label-sm text-on-surface-variant">FACE ENGINE</span>
              <span className="font-label-sm text-secondary font-bold">
                {health?.faceProvider?.provider ?? 'local-node'}
              </span>
            </div>
            <div className="w-full bg-surface-container-highest rounded-full h-1.5 overflow-hidden">
              <div className="bg-secondary h-1.5 rounded-full" style={{ width: '42%' }} />
            </div>
            <div className="flex justify-between font-label-sm text-outline">
              <span>Cached: {health?.cachedEmbeddings ?? 0} vectors</span>
              <span>512-d</span>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="pl-64">
        <main className="w-full pt-16 bg-background min-h-screen">{children}</main>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className="fixed top-20 right-6 z-50 flex items-center gap-space-sm px-space-md py-space-sm rounded-lg bg-surface-container-lowest shadow-xl border border-outline-variant"
        >
          <div
            className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
              toast.isError ? 'bg-error-container text-on-error-container' : 'bg-secondary-container text-on-secondary-container'
            }`}
          >
            <span className="material-symbols-outlined text-[18px]">{toast.isError ? 'error' : 'mark_chat_read'}</span>
          </div>
          <div className="flex flex-col">
            <span className="font-label-lg text-on-surface">{toast.title}</span>
            <span className="font-body-sm text-on-surface-variant">{toast.desc}</span>
          </div>
          <button type="button" onClick={onDismissToast} className="ml-2 text-outline hover:text-on-surface cursor-pointer">
            <span className="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>
      )}
    </div>
  );
}
