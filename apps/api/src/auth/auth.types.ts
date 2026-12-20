import type { UserRole } from '@bholtav/shared-types';

/** The authenticated caller, attached to the request by JwtAuthGuard. */
export interface AuthContext {
  readonly userId: string;
  readonly role: UserRole;
  /** Refresh-token family of this sign-in: one per device session. */
  readonly sessionId: string;
  readonly deviceId: string;
  /** When the user last proved who they are (OTP, password, Google, Apple), in Unix seconds. */
  readonly authTime: number;
}

/** Where a request came from, for audit logs and rate limits. */
export interface RequestMeta {
  readonly ip: string;
  readonly userAgent: string | null;
  readonly requestId: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}
