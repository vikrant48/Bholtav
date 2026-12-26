import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module.js';
import { FavoritesModule } from '../favorites/favorites.module.js';
import { ListingsModule } from '../listings/listings.module.js';
import { MediaModule } from '../media/media.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { RecentlyViewedModule } from '../recently-viewed/recently-viewed.module.js';
import { SavedSearchesModule } from '../saved-searches/saved-searches.module.js';
import { UsersModule } from '../users/users.module.js';
import { AccountPasswordService } from './account-password.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { AdminSessionGuard } from './guards/admin-session.guard.js';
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
  imports: [
    SmsModule,
    // Password reset links and "password changed" notices (brief 8.28).
    EmailModule,
    MediaModule,
    ListingsModule,
    // Account deletion removes the user's Step 13 data.
    FavoritesModule,
    SavedSearchesModule,
    RecentlyViewedModule,
    NotificationsModule,
    // Account deletion drops the cached public profile (Step 18).
    UsersModule,
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    AccountPasswordService,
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
    AdminSessionGuard,
    RolesGuard,
  ],
  exports: [
    TokenService,
    SessionRevocations,
    PasswordService,
    UsersRepository,
    SessionsRepository,
    AuditLogRepository,
    JwtAuthGuard,
    AdminSessionGuard,
    RolesGuard,
  ],
})
export class AuthModule {}
