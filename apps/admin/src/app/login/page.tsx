import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LoginScreen } from '@/features/auth/login-screen';

export const metadata: Metadata = { title: 'Sign in' };

export default function LoginPage() {
  return (
    <main className="auth-page">
      <div className="card auth-card">
        <Suspense>
          <LoginScreen />
        </Suspense>
      </div>
    </main>
  );
}
