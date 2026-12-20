import { Module } from '@nestjs/common';
import { ListingsModule } from '../listings/listings.module.js';
import { MediaModule } from '../media/media.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { RolesGuard } from './guards/roles.guard.js';
import {
  appleKeysProvider,
  googleKeysProvider,
  IdentityVerifier,
} from './identity/identity-verifier.js';
import { OtpService } from './otp.service.js';
import { PasswordService } from './password.service.js';
import { AuditLogRepository } from './repositories/audit-log.repository.js';
import { SessionsRepository } from './repositories/sessions.repository.js';
import { UsersRepository } from './repositories/users.repository.js';
import { SessionRevocations } from './session-revocations.js';
import { SmsModule } from './sms/sms.module.js';
import { TokenService } from './token.service.js';

@Module({
  imports: [SmsModule, MediaModule, ListingsModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    OtpService,
    PasswordService,
    TokenService,
    SessionRevocations,
    IdentityVerifier,
    googleKeysProvider,
    appleKeysProvider,
    UsersRepository,
    SessionsRepository,
    AuditLogRepository,
    JwtAuthGuard,
    RolesGuard,
  ],
  exports: [TokenService, SessionRevocations, JwtAuthGuard, RolesGuard],
})
export class AuthModule {}
