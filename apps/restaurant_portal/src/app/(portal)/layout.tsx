import { PortalShell } from '@/modules/shell/portal-shell';
import { Protected } from '@/modules/shell/protected';

/** Every page in the (portal) folder is protected. Put new signed-in pages here. */
export default function PortalLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <Protected>
      <PortalShell>{children}</PortalShell>
    </Protected>
  );
}
