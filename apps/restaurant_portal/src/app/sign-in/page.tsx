import type { Metadata } from 'next';
import { SignInScreen } from '@/modules/shell/sign-in-screen';

export const metadata: Metadata = { title: 'Sign in | Dynasty Metro Restaurant Portal' };

export default function SignInPage() {
  return <SignInScreen />;
}
