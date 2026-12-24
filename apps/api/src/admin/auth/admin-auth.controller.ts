import type {} from '@fastify/cookie';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  SerializeOptions,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  ADMIN_REFRESH_COOKIE,
  ADMIN_REFRESH_COOKIE_PATH,
  type AdminLoginResult,
  adminLoginResultSchema,
  adminLoginSchema,
  type AdminMe,
  adminMeSchema,
  type AdminMfaSetupResult,
  adminMfaSetupConfirmSchema,
  adminMfaSetupResultSchema,
  adminMfaVerifySchema,
  type AdminSessionResult,
  adminSessionResultSchema,
  apiErrorResponseSchema,
  AuthErrorCode,
} from '@bholtav/validation';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthContext, RequestMeta } from '../../auth/auth.types.js';
import { CurrentAuth, Public, RequestInfo, Roles } from '../../auth/decorators.js';
import { RateLimit } from '../../rate-limit/rate-limit.decorator.js';
import { ADMIN_AUTH_LIMITS, NO_STORE } from '../admin.constants.js';
import { AdminAuthService, type IssuedAdminSession } from './admin-auth.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const noContentSchema = z.undefined();
const unavailableDoc = {
  description: '2FA is not configured on this server (ADMIN_MFA_ENCRYPTION_KEY).',
  ...errorDoc,
};

/**
 * Admin panel sign-in (Step 20): password, then an authenticator code (set up on the first
 * sign-in). The refresh token is only in the httpOnly, Secure, SameSite=Strict cookie
 * `bholtav_admin_refresh` (path `/v1/admin/auth`), never in a body; the access token carries the
 * `admin` scope that every other `/v1/admin` route needs.
 */
@ApiTags('admin-auth')
@Controller('admin/auth')
@ApiTooManyRequestsResponse({ description: 'Rate limited (`Retry-After` header).', ...errorDoc })
export class AdminAuthController {
  constructor(private readonly auth: AdminAuthService) {}

  @Public()
  @Post('login')
  @Header('Cache-Control', NO_STORE)
  @HttpCode(HttpStatus.OK)
  @RateLimit({ name: 'admin.login', ...ADMIN_AUTH_LIMITS.loginPerIp })
  @SerializeOptions({ schema: adminLoginResultSchema })
  @ApiOperation({
    summary: 'Admin sign-in, step 1: email + password of a moderator or admin',
    description:
      'Answers `mfa` (enter a code) or, on the first sign-in, `mfa_setup` with the otpauth URI ' +
      'for the QR code and the secret (shown once). Wrong password and non-staff accounts get the ' +
      'same `auth.invalid_credentials`.',
  })
  @ApiOkResponse({ description: 'The next step.', standardSchema: adminLoginResultSchema })
  @ApiUnauthorizedResponse({ description: 'Wrong email or password.', ...errorDoc })
  @ApiServiceUnavailableResponse(unavailableDoc)
  login(
    @Body({ schema: adminLoginSchema }) body: z.output<typeof adminLoginSchema>,
    @RequestInfo() meta: RequestMeta,
  ): Promise<AdminLoginResult> {
    return this.auth.login(body.email, body.password, meta);
  }

  @Public()
  @Post('mfa/setup')
  @Header('Cache-Control', NO_STORE)
  @HttpCode(HttpStatus.OK)
  @RateLimit({ name: 'admin.mfa', ...ADMIN_AUTH_LIMITS.mfaPerIp })
  @SerializeOptions({ schema: adminMfaSetupResultSchema })
  @ApiOperation({
    summary: 'Admin sign-in, step 2 (first time): confirm the authenticator app',
    description:
      'The first code from the app turns 2FA on. Answers the session and 10 one-time recovery ' +
      'codes, shown only this once.',
  })
  @ApiOkResponse({ description: 'Signed in.', standardSchema: adminMfaSetupResultSchema })
  @ApiUnauthorizedResponse({
    description:
      'Wrong code (`admin.mfa_code_invalid`), or the challenge expired or was used up ' +
      '(`admin.challenge_invalid`: sign in again).',
    ...errorDoc,
  })
  @ApiServiceUnavailableResponse(unavailableDoc)
  async mfaSetupConfirm(
    @Body({ schema: adminMfaSetupConfirmSchema }) body: z.output<typeof adminMfaSetupConfirmSchema>,
    @RequestInfo() meta: RequestMeta,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AdminMfaSetupResult> {
    const result = await this.auth.confirmSetup(body.challengeToken, body.code, meta);
    return { session: this.deliver(result, reply), recoveryCodes: result.recoveryCodes };
  }

  @Public()
  @Post('mfa/verify')
  @Header('Cache-Control', NO_STORE)
  @HttpCode(HttpStatus.OK)
  @RateLimit({ name: 'admin.mfa', ...ADMIN_AUTH_LIMITS.mfaPerIp })
  @SerializeOptions({ schema: adminSessionResultSchema })
  @ApiOperation({
    summary: 'Admin sign-in, step 2: an authenticator code or a recovery code',
    description: 'Send exactly one of `code` (6 digits) and `recoveryCode` (each works once).',
  })
  @ApiOkResponse({ description: 'Signed in.', standardSchema: adminSessionResultSchema })
  @ApiUnauthorizedResponse({
    description:
      'Wrong or already used code (`admin.mfa_code_invalid`), or the challenge expired or was ' +
      'used up (`admin.challenge_invalid`).',
    ...errorDoc,
  })
  @ApiServiceUnavailableResponse(unavailableDoc)
  async mfaVerify(
    @Body({ schema: adminMfaVerifySchema }) body: z.output<typeof adminMfaVerifySchema>,
    @RequestInfo() meta: RequestMeta,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AdminSessionResult> {
    const issued = await this.auth.verify(body.challengeToken, body, meta);
    return { session: this.deliver(issued, reply) };
  }

  @Public()
  @Post('refresh')
  @Header('Cache-Control', NO_STORE)
  @HttpCode(HttpStatus.OK)
  @RateLimit({ name: 'admin.refresh', ...ADMIN_AUTH_LIMITS.refreshPerIp })
  @SerializeOptions({ schema: adminSessionResultSchema })
  @ApiOperation({
    summary: 'New admin tokens from the refresh cookie (rotation)',
    description:
      'Signed out after 30 minutes without a refresh and 8 hours after the sign-in. The panel ' +
      'refreshes only while the staff member is active.',
  })
  @ApiOkResponse({ description: 'New tokens.', standardSchema: adminSessionResultSchema })
  @ApiUnauthorizedResponse({
    description: 'No, expired, used or revoked refresh cookie (sign in again).',
    ...errorDoc,
  })
  async refresh(
    @Req() request: FastifyRequest,
    @RequestInfo() meta: RequestMeta,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AdminSessionResult> {
    const token = request.cookies[ADMIN_REFRESH_COOKIE];
    if (token === undefined || token.length === 0) {
      throw new UnauthorizedException(AuthErrorCode.RefreshInvalid);
    }
    try {
      return { session: this.deliver(await this.auth.refresh(token, meta), reply) };
    } catch (error) {
      reply.clearCookie(ADMIN_REFRESH_COOKIE, { path: ADMIN_REFRESH_COOKIE_PATH });
      throw error;
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Roles('moderator', 'admin')
  @SerializeOptions({ schema: noContentSchema })
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Sign out of the admin panel' })
  @ApiNoContentResponse({ description: 'Signed out.' })
  @ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
  @ApiForbiddenResponse({ description: 'Not an admin panel session.', ...errorDoc })
  async logout(
    @CurrentAuth() auth: AuthContext,
    @RequestInfo() meta: RequestMeta,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.auth.logout(auth, meta);
    reply.clearCookie(ADMIN_REFRESH_COOKIE, { path: ADMIN_REFRESH_COOKIE_PATH });
  }

  @Get('me')
  @Header('Cache-Control', NO_STORE)
  @Roles('moderator', 'admin')
  @SerializeOptions({ schema: adminMeSchema })
  @ApiBearerAuth()
  @ApiOperation({ summary: 'The signed-in staff member' })
  @ApiOkResponse({ description: 'You.', standardSchema: adminMeSchema })
  @ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
  @ApiForbiddenResponse({ description: 'Not an admin panel session.', ...errorDoc })
  me(@CurrentAuth() auth: AuthContext): Promise<AdminMe> {
    return this.auth.me(auth);
  }

  /** The refresh token goes into the admin cookie only. */
  private deliver(issued: IssuedAdminSession, reply: FastifyReply): IssuedAdminSession['session'] {
    reply.setCookie(ADMIN_REFRESH_COOKIE, issued.refreshToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: ADMIN_REFRESH_COOKIE_PATH,
      expires: issued.refreshTokenExpiresAt,
    });
    return issued.session;
  }
}
