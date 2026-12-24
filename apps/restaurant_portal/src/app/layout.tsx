import type { Metadata } from 'next';
import { SessionProvider } from '@/shared/session/session-context';
import './globals.css';

export const metadata: Metadata = {
  title: 'Dynasty Metro Restaurant Portal',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="bg-paper text-ink antialiased">
        <SessionProvider>{children}</SessionProvider>
      </body>
    </html>
  );
}
