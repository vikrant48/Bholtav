import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CategoriesModule } from '../categories/categories.module.js';
import { ListingsModule } from '../listings/listings.module.js';
import { ModerationCoreModule } from '../moderation/moderation-core.module.js';
import { ModerationModule } from '../moderation/moderation.module.js';
import { OffersCoreModule } from '../offers/offers-core.module.js';
import { UsersModule } from '../users/users.module.js';
import { AdminAuthController } from './auth/admin-auth.controller.js';
import { AdminAuthService } from './auth/admin-auth.service.js';
import { AdminChallenges } from './auth/admin-challenges.js';
import { MfaCrypto } from './auth/mfa-crypto.js';
import { StaffAuthRepository } from './auth/staff-auth.repository.js';
import { AdminBannedTermsController } from './banned-terms/admin-banned-terms.controller.js';
import { AdminBannedTermsService } from './banned-terms/admin-banned-terms.service.js';
import { AdminCategoriesController } from './categories/admin-categories.controller.js';
import { AdminCategoriesService } from './categories/admin-categories.service.js';
import {
  AdminAuditLogsController,
  AdminPayoutsController,
  AdminReportsController,
} from './lists/admin-lists.controller.js';
import { AdminListsRepository } from './lists/admin-lists.repository.js';
import { AdminListsService } from './lists/admin-lists.service.js';
import { AdminSettingsController } from './settings/admin-settings.controller.js';
import { AdminSettingsService } from './settings/admin-settings.service.js';
import { AdminStaffController } from './staff/admin-staff.controller.js';
import { AdminStaffService } from './staff/admin-staff.service.js';
import { AdminStatsController } from './stats/admin-stats.controller.js';
import { AdminStatsService } from './stats/admin-stats.service.js';
import { AdminUsersController } from './users/admin-users.controller.js';
import { AdminUsersRepository } from './users/admin-users.repository.js';
import { AdminUsersService } from './users/admin-users.service.js';

/**
 * The admin panel API (Step 20, apps/admin): sign-in with 2FA, dashboard, users (search, detail,
 * suspend, ban), staff, reports, payouts (read-only), the category + field editor, settings,
 * banned terms and the audit log. The moderation queue, review hiding and support tickets keep
 * their Step 17/19 controllers. Every `/v1/admin` route needs an admin panel session
 * (AdminSessionGuard) and the role of its area; every action writes an audit log entry.
 */
@Module({
  imports: [
    AuthModule,
    ModerationModule,
    ModerationCoreModule,
    OffersCoreModule,
    ListingsModule,
    CategoriesModule,
    UsersModule,
  ],
  controllers: [
    AdminAuthController,
    AdminStatsController,
    AdminUsersController,
    AdminStaffController,
    AdminReportsController,
    AdminPayoutsController,
    AdminAuditLogsController,
    AdminCategoriesController,
    AdminSettingsController,
    AdminBannedTermsController,
  ],
  providers: [
    MfaCrypto,
    AdminChallenges,
    StaffAuthRepository,
    AdminAuthService,
    AdminStaffService,
    AdminUsersRepository,
    AdminUsersService,
    AdminListsRepository,
    AdminListsService,
    AdminCategoriesService,
    AdminSettingsService,
    AdminBannedTermsService,
    AdminStatsService,
  ],
})
export class AdminModule {}
