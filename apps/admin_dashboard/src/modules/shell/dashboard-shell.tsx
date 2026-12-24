'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { mayVisit, menuFor } from '@/modules/navigation/sections';
import { routes } from '@/shared/router/routes';
import { useSessionState } from '@/shared/session/session-context';
import { OfflineBanner } from '@/shared/ui/offline-banner';
import { MessageView } from '@/shared/ui/status-views';
import { SignOutButton } from './sign-out-button';

export function DashboardShell({ children }: Readonly<{ children: React.ReactNode }>) {
  const state = useSessionState();
  const pathname = usePathname();
  // On a phone the menu is closed until asked for.
  const [menuOpen, setMenuOpen] = useState(false);
  if (state.status !== 'ready') return null;
  const { roles } = state;

  const link = (href: string, label: string) => (
    <li key={href}>
      <Link
        href={href}
        onClick={() => setMenuOpen(false)}
        aria-current={pathname === href ? 'page' : undefined}
        className="block rounded-md px-3 py-2 text-sm aria-[current=page]:bg-brand aria-[current=page]:text-white"
      >
        {label}
      </Link>
    </li>
  );

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:bg-surface focus:px-4 focus:py-2"
      >
        Skip to content
      </a>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b-4 border-accent bg-surface px-4 py-3">
        <p className="font-bold text-brand">
          Dynasty Metro <span className="font-normal text-muted">admin</span>
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-controls="menu"
            onClick={() => setMenuOpen((open) => !open)}
            className="min-h-11 rounded-md border border-line px-4 text-sm font-semibold md:hidden"
          >
            Menu
          </button>
          <SignOutButton />
        </div>
      </header>
      <OfflineBanner />
      <div className="flex flex-1 flex-col md:flex-row">
        <nav
          id="menu"
          aria-label="Main"
          className={`border-line p-3 md:block md:w-60 md:shrink-0 md:border-r ${menuOpen ? 'block' : 'hidden'}`}
        >
          <ul>{link(routes.home, 'Home')}</ul>
          {menuFor(roles).map((group) => (
            <div key={group.label} className="mt-4">
              <h2 className="px-3 text-sm font-bold text-muted">{group.label}</h2>
              <ul>{group.sections.map((s) => link(`/${s.slug}`, s.label))}</ul>
            </div>
          ))}
        </nav>
        <main id="content" className="min-w-0 flex-1 p-4 md:p-8">
          {mayVisit(pathname, roles) ? (
            children
          ) : (
            <MessageView
              title="No permission"
              message="Your role cannot open this page. If you need it, ask an admin."
            >
              <Link href={routes.home} className="font-semibold text-brand underline">
                Go to home
              </Link>
            </MessageView>
          )}
        </main>
      </div>
    </div>
  );
}
