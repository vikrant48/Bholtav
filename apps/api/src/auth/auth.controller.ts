import type {} from '@fastify/cookie';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  SerializeOptions,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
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
  apiErrorResponseSchema,
  appleSignInSchema,
  AuthErrorCode,
  type AuthSession,
  authSessionSchema,
  type AuthUser,
  authUserSchema,
  emailLoginSchema,
  emailRegisterSchema,
  googleSignInSchema,
  type OtpChallenge,
  otpChallengeSchema,
  otpRequestSchema,
  otpVerifySchema,
  refreshRequestSchema,
} from '@bholtav/validation';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RateLimit } from '../rate-limit/rate-limit.decorator.js';
import { AUTH_LIMITS, REFRESH_COOKIE } from './auth.constants.js';
import { type IssuedSession, AuthService } from './auth.service.js';
import type { AuthContext, RequestMeta } from './auth.types.js';
import { CurrentAuth, Public, RequestInfo } from './decorators.js';

const noContentSchema = z.undefined();
const errorDoc = { standardSchema: apiErrorResponseSchema };
const sessionDoc = { description: 'Signed in.', standardSchema: authSessionSchema };

@ApiTags('auth')
@Controller('auth')
@ApiTooManyRequestsResponse({ description: 'Rate limited (`Retry-After` header).', ...errorDoc })
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('otp/request')
  @HttpCode(HttpStatus.ACCEPTED)
  @RateLimit({ name: 'otp.request', ...AUTH_LIMITS.otpRequestPerIp })
  @SerializeOptions({ schema: otpChallengeSchema })
  @ApiOperation({ summary: 'Send a sign-in code by SMS' })
  @ApiAcceptedResponse({
    description: 'Code sent (the same answer whether or not the number has an account).',
    standardSchema: otpChallengeSchema,
  })
  @ApiServiceUnavailableResponse({ description: 'SMS could not be sent.', ...errorDoc })
  requestOtp(
    @Body({ schema: otpRequestSchema }) body: z.output<typeof otpRequestSchema>,
  ): Promise<OtpChallenge> {
    return this.auth.requestOtp(body.phone);
  }

  @Public()
  @Post('otp/verify')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ name: 'otp.verify', ...AUTH_LIMITS.otpVerifyPerIp })
  @SerializeOptions({ schema: authSessionSchema })
  @ApiOperation({ summary: 'Sign in (or sign up) with the SMS code' })
  @ApiOkResponse(sessionDoc)
  @ApiUnauthorizedResponse({ description: 'Wrong, expired or used-up code.', ...errorDoc })
  @ApiForbiddenResponse({ description: 'Account suspended.', ...errorDoc })
  async verifyOtp(
    @Body({ schema: otpVerifySchema }) body: z.output<typeof otpVerifySchema>,
    @RequestInfo() meta: RequestMeta,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthSession> {
    return this.deliver(await this.auth.verifyOtp(body, meta), reply);
  }

  @Public()
  @Post('email/register')
  @HttpCode(HttpStatus.CREATED)
  @RateLimit({ name: 'email.register', ...AUTH_LIMITS.registerPerIp })
  @SerializeOptions({ schema: authSessionSchema })
  @ApiOperation({ summary: 'Create an account with email + password' })
  @ApiCreatedResponse(sessionDoc)
  @ApiConflictResponse({ description: 'The email address has an account.', ...errorDoc })
  async registerWithEmail(
    @Body({ schema: emailRegisterSchema }) body: z.output<typeof emailRegisterSchema>,
    @RequestInfo() meta: RequestMeta,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthSession> {
    return this.deliver(await this.auth.registerWithEmail(body, meta), reply);
  }

  @Public()
  @Post('email/login')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ name: 'email.login', ...AUTH_LIMITS.loginPerIp })
  @SerializeOptions({ schema: authSessionSchema })
  @ApiOperation({ summary: 'Sign in with email + password' })
  @ApiOkResponse(sessionDoc)
  @ApiUnauthorizedResponse({ description: 'Wrong email or password.', ...errorDoc })
  @ApiForbiddenResponse({ description: 'Account suspended.', ...errorDoc })
  async signInWithEmail(
    @Body({ schema: emailLoginSchema }) body: z.output<typeof emailLoginSchema>,
    @RequestInfo() meta: RequestMeta,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthSession> {
    return this.deliver(await this.auth.signInWithEmail(body, meta), reply);
  }

  @Public()
  @Post('google')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ name: 'google', ...AUTH_LIMITS.identityProviderPerIp })
  @SerializeOptions({ schema: authSessionSchema })
  @ApiOperation({ summary: 'Sign in with a Google ID token' })
  @ApiOkResponse(sessionDoc)
  @ApiUnauthorizedResponse({ description: 'The token is not valid for this app.', ...errorDoc })
  @ApiForbiddenResponse({ description: 'Account suspended.', ...errorDoc })
  async signInWithGoogle(
    @Body({ schema: googleSignInSchema }) body: z.output<typeof googleSignInSchema>,
    @RequestInfo() meta: RequestMeta,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthSession> {
    return this.deliver(await this.auth.signInWithGoogle(body, meta), reply);
  }

  @Public()
  @Post('apple')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ name: 'apple', ...AUTH_LIMITS.identityProviderPerIp })
  @SerializeOptions({ schema: authSessionSchema })
  @ApiOperation({ summary: 'Sign in with an Apple identity token' })
  @ApiOkResponse(sessionDoc)
  @ApiUnauthorizedResponse({ description: 'The token or nonce is not valid.', ...errorDoc })
  @ApiForbiddenResponse({ description: 'Account suspended.', ...errorDoc })
  async signInWithApple(
    @Body({ schema: appleSignInSchema }) body: z.output<typeof appleSignInSchema>,
    @RequestInfo() meta: RequestMeta,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthSession> {
    return this.deliver(await this.auth.signInWithApple(body, meta), reply);
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ name: 'refresh', ...AUTH_LIMITS.refreshPerIp })
  @SerializeOptions({ schema: authSessionSchema })
  @ApiOperation({
    summary: 'Exchange a refresh token for new tokens (rotation)',
    description:
      'Mobile: send the refresh token in the body. Web: send no token; the httpOnly cookie is used. ' +
      'Every refresh token works once: presenting a used one signs that session out everywhere.',
  })
  @ApiOkResponse(sessionDoc)
  @ApiUnauthorizedResponse({
    description: 'Invalid, expired or reused refresh token.',
    ...errorDoc,
  })
  async refresh(
    @Body({ schema: refreshRequestSchema }) body: z.output<typeof refreshRequestSchema>,
    @Req() request: FastifyRequest,
    @RequestInfo() meta: RequestMeta,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthSession> {
    const token = body.refreshToken ?? request.cookies[REFRESH_COOKIE.name];
    if (token === undefined || token.length === 0) {
      throw new UnauthorizedException(AuthErrorCode.RefreshInvalid);
    }
    return this.deliver(await this.auth.refresh(token, meta), reply);
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @SerializeOptions({ schema: noContentSchema })
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Sign out this device' })
  @ApiNoContentResponse({ description: 'Signed out.' })
  @ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
  async signOut(
    @CurrentAuth() auth: AuthContext,
    @RequestInfo() meta: RequestMeta,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.auth.signOut(auth, meta);
    reply.clearCookie(REFRESH_COOKIE.name, { path: REFRESH_COOKIE.path });
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  @SerializeOptions({ schema: noContentSchema })
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Sign out every device of this account' })
  @ApiNoContentResponse({ description: 'Signed out everywhere.' })
  @ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
  async signOutEverywhere(
    @CurrentAuth() auth: AuthContext,
    @RequestInfo() meta: RequestMeta,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.auth.signOutEverywhere(auth, meta);
    reply.clearCookie(REFRESH_COOKIE.name, { path: REFRESH_COOKIE.path });
  }

  @Delete('account')
  @HttpCode(HttpStatus.NO_CONTENT)
  @SerializeOptions({ schema: noContentSchema })
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Delete this account',
    description:
      'Removes the profile and every personal identifier and signs out all devices. Needs a ' +
      'sign-in within the last 10 minutes (403 auth.reauthentication_required otherwise).',
  })
  @ApiNoContentResponse({ description: 'Account deleted.' })
  @ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
  @ApiForbiddenResponse({ description: 'Sign in again first.', ...errorDoc })
  @ApiConflictResponse({
    description:
      'Orders in progress as buyer or seller (`order.open_orders_exist`): finish or cancel them first.',
    ...errorDoc,
  })
  async deleteAccount(
    @CurrentAuth() auth: AuthContext,
    @RequestInfo() meta: RequestMeta,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.auth.deleteAccount(auth, meta);
    reply.clearCookie(REFRESH_COOKIE.name, { path: REFRESH_COOKIE.path });
  }

  @Get('me')
  @SerializeOptions({ schema: authUserSchema })
  @ApiBearerAuth()
  @ApiOperation({ summary: 'The signed-in account' })
  @ApiOkResponse({ description: 'Your account.', standardSchema: authUserSchema })
  @ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
  me(@CurrentAuth() auth: AuthContext): Promise<AuthUser> {
    return this.auth.me(auth);
  }

  /** Web clients get the refresh token as an httpOnly cookie, never in the body (brief §5). */
  private deliver(issued: IssuedSession, reply: FastifyReply): AuthSession {
    if (issued.platform !== 'web') return issued.session;
    reply.setCookie(REFRESH_COOKIE.name, issued.session.refreshToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: REFRESH_COOKIE.path,
      expires: issued.refreshTokenExpiresAt,
    });
    const { refreshToken: _omitted, ...session } = issued.session;
    return session;
  }
}
