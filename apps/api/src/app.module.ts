import {
  type DynamicModule,
  Module,
  StandardSchemaSerializerInterceptor,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE, Reflector } from '@nestjs/core';
import { AuthModule } from './auth/auth.module.js';
import { AdminSessionGuard } from './auth/guards/admin-session.guard.js';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard.js';
import { RolesGuard } from './auth/guards/roles.guard.js';
import { ENV, type Env } from './config/env.js';
import { createValidationException } from './common/validation-exception.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { ProfileModule } from './profile/profile.module.js';
import { CategoriesModule } from './categories/categories.module.js';
import { MediaModule } from './media/media.module.js';
import { ListingsModule } from './listings/listings.module.js';
import { SearchModule } from './search/search.module.js';
import { FavoritesModule } from './favorites/favorites.module.js';
import { SavedSearchesModule } from './saved-searches/saved-searches.module.js';
import { RecentlyViewedModule } from './recently-viewed/recently-viewed.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { ChatModule } from './chat/chat.module.js';
import { OffersModule } from './offers/offers.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { ReviewsModule } from './reviews/reviews.module.js';
import { UsersModule } from './users/users.module.js';
import { IdempotencyModule } from './idempotency/idempotency.module.js';
import { ModerationModule } from './moderation/moderation.module.js';
import { AdminModule } from './admin/admin.module.js';
import { RateLimitGuard } from './rate-limit/rate-limit.guard.js';
import { RateLimitModule } from './rate-limit/rate-limit.module.js';
import { RateLimitedExceptionFilter } from './rate-limit/rate-limited-exception.filter.js';
import { RedisModule } from './redis/redis.module.js';

@Module({})
export class AppModule {
  static register(env: Env): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [
        DatabaseModule,
        RedisModule,
        RateLimitModule,
        IdempotencyModule,
        HealthModule,
        AuthModule,
        ProfileModule,
        CategoriesModule,
        MediaModule,
        ListingsModule,
        SearchModule,
        FavoritesModule,
        SavedSearchesModule,
        RecentlyViewedModule,
        NotificationsModule,
        ChatModule,
        OffersModule,
        OrdersModule,
        ReviewsModule,
        UsersModule,
        ModerationModule,
        AdminModule,
      ],
      providers: [
        { provide: ENV, useValue: env },
        // Guards run in this order: per-IP rate limit (before any expensive work), then the
        // access token (every route unless @Public()), then the admin panel session rule
        // (/v1/admin/* needs a 2FA admin session, Step 20), then @Roles(...).
        { provide: APP_GUARD, useClass: RateLimitGuard },
        { provide: APP_GUARD, useExisting: JwtAuthGuard },
        { provide: APP_GUARD, useExisting: AdminSessionGuard },
        { provide: APP_GUARD, useExisting: RolesGuard },
        { provide: APP_FILTER, useClass: RateLimitedExceptionFilter },
        // Validates every @Body/@Query/@Param that declares a Zod schema ({ schema }), using the
        // shared schemas from @bholtav/validation (brief: validate with Zod on client AND server).
        // A failure is a 400 matching validationErrorResponseSchema. Arguments WITHOUT a schema
        // are passed through unvalidated: test/route-schemas.e2e-spec.ts fails if any route has one.
        {
          provide: APP_PIPE,
          useValue: new StandardSchemaValidationPipe({
            exceptionFactory: createValidationException,
          }),
        },
        // Responses of handlers with @SerializeOptions({ schema }) (on the handler or its controller)
        // are parsed through that schema, which strips every field it does not declare, so private
        // data (hidden minimum price, exact location, phone numbers) leaves the API only where a
        // schema allows it. Handlers WITHOUT a schema would send their whole return value:
        // test/route-schemas.e2e-spec.ts fails if any route has none.
        {
          provide: APP_INTERCEPTOR,
          inject: [Reflector],
          useFactory: (reflector: Reflector) => new StandardSchemaSerializerInterceptor(reflector),
        },
      ],
      exports: [ENV],
    };
  }
}
