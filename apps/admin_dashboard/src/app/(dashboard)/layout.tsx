import { DashboardShell } from '@/modules/shell/dashboard-shell';
import { Protected } from '@/modules/shell/protected';

/**
 * Every page in the (dashboard) folder needs a staff sign-in and a role that may open it. A new
 * screen goes here, at the address of its section in modules/navigation.
 */
export default function DashboardLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <Protected>
      <DashboardShell>{children}</DashboardShell>
    </Protected>
  );
}
