import fastifyCookie from '@fastify/cookie';
import { VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import type { Env } from './config/env.js';
import { createOpenApiDocument } from './openapi/openapi.js';

export interface CreateAppOptions {
  /**
   * Scan modules without instantiating providers (no connections to other services).
   * Only for building the OpenAPI document; the app cannot serve requests in this mode.
   */
  preview?: boolean;
}

/** Private networks: the reverse proxy and the website container (see TRUSTED_PROXIES). */
export const DEFAULT_TRUSTED_PROXIES = ['loopback', 'linklocal', 'uniquelocal'];

/**
 * The Fastify adapter every API instance uses (also in tests built with Test.createTestingModule).
 * request.ip is the client address from X-Forwarded-For, believed only from `trustedProxies`
 * (brief §8.10: a client cannot pick its own address to get round per-IP rate limits).
 */
export function createFastifyAdapter(
  trustedProxies: readonly string[] = DEFAULT_TRUSTED_PROXIES,
): FastifyAdapter {
  return new FastifyAdapter({ trustProxy: [...trustedProxies] });
}

/**
 * Versioning, cookies, shutdown hooks and Swagger. Shared by `createApp` and tests that build the
 * application from a testing module (to replace providers such as the SMS sender).
 */
export async function configureApp(
  app: NestFastifyApplication,
  env: Env,
  options: CreateAppOptions = {},
): Promise<void> {
  // Every route is versioned: /v1/...
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  if (options.preview === true) return;

  // Web clients keep the refresh token in an httpOnly cookie (brief §5).
  await app.register(fastifyCookie);
  app.enableShutdownHooks();
  if (env.SWAGGER_ENABLED) {
    SwaggerModule.setup('docs', app, createOpenApiDocument(app), {
      jsonDocumentUrl: 'docs/openapi.json',
    });
  }
}

/** Builds the Nest application. Shared by `main.ts`, the OpenAPI export and the e2e tests. */
export async function createApp(
  env: Env,
  options: CreateAppOptions = {},
): Promise<NestFastifyApplication> {
  const preview = options.preview ?? false;
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(env),
    createFastifyAdapter(env.TRUSTED_PROXIES),
    // rawBody: webhook signatures are computed over the exact bytes received.
    // Nest declares these options as a class with only optional fields and no methods, so an
    // object literal is what Nest itself expects here.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
    preview ? { preview: true, logger: ['error'] } : { rawBody: true },
  );
  await configureApp(app, env, options);
  return app;
}
