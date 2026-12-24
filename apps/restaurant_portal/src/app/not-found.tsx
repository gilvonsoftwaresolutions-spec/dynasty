import Link from 'next/link';
import { routes } from '@/shared/router/routes';
import { MessageView } from '@/shared/ui/status-views';

export default function NotFound() {
  return (
    <main>
      <MessageView title="Page not found" message="This page does not exist.">
        <Link href={routes.home} className="font-semibold text-brand underline">
          Go to home
        </Link>
      </MessageView>
    </main>
  );
}
