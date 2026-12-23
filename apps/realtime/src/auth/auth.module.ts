import { Module } from '@nestjs/common';
import { AccessTokenVerifier } from './access-token.verifier.js';
import { SessionRevocations } from './session-revocations.js';
import { SocketAuthenticator } from './socket-authenticator.js';

/** Socket sign-in with the API's access tokens and signed-out sessions. */
@Module({
  providers: [AccessTokenVerifier, SessionRevocations, SocketAuthenticator],
  exports: [SocketAuthenticator],
})
export class AuthModule {}
