import { createContext, type ReactNode, useContext, useMemo, useState } from 'react';

/** The phone sign-in in progress, shared by the phone and OTP screens (memory only). */
export interface OtpChallengeState {
  phone: string;
  resendAfterSeconds: number;
}

interface AuthFlow {
  challenge: OtpChallengeState | null;
  setChallenge: (challenge: OtpChallengeState | null) => void;
}

const AuthFlowContext = createContext<AuthFlow | null>(null);

export function AuthFlowProvider({ children }: { children: ReactNode }) {
  const [challenge, setChallenge] = useState<OtpChallengeState | null>(null);
  const value = useMemo(() => ({ challenge, setChallenge }), [challenge]);
  return <AuthFlowContext value={value}>{children}</AuthFlowContext>;
}

export function useAuthFlow(): AuthFlow {
  const flow = useContext(AuthFlowContext);
  if (flow === null) throw new Error('useAuthFlow must be used inside <AuthFlowProvider>');
  return flow;
}
