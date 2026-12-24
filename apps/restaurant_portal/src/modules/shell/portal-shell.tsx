'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { routes } from '@/shared/router/routes';
import { OfflineBanner } from '@/shared/ui/offline-banner';
import { SignOutButton } from './sign-out-button';

/** The menu. A task that adds a section adds its line here. */
const navigation = [{ href: routes.home, label: 'Home' }] as const;

export function PortalShell({ children }: Readonly<{ children: React.ReactNode }>) {
  const pathname = usePathname();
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
          Dynasty Metro <span className="font-normal text-muted">for restaurants</span>
        </p>
        <SignOutButton />
      </header>
      <OfflineBanner />
      <div className="flex flex-1 flex-col md:flex-row">
        <nav aria-label="Main" className="border-line p-3 md:w-52 md:border-r">
          <ul className="flex gap-1 overflow-x-auto md:flex-col">
            {navigation.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={pathname === item.href ? 'page' : undefined}
                  className="block rounded-md px-3 py-2 text-sm font-medium aria-[current=page]:bg-brand aria-[current=page]:text-white"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <main id="content" className="flex-1 p-4 md:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
