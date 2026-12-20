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

/** Builds the Nest application. Shared by `main.ts`, the OpenAPI export and the e2e tests. */
export async function createApp(
  env: Env,
  options: CreateAppOptions = {},
): Promise<NestFastifyApplication> {
  const preview = options.preview ?? false;
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(env),
    new FastifyAdapter({ trustProxy: true }),
    // Nest declares these options as a class with only optional fields and no methods, so an
    // object literal is what Nest itself expects here.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
    preview ? { preview: true, logger: ['error'] } : {},
  );

  // Every route is versioned: /v1/...
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });

  if (!preview) {
    app.enableShutdownHooks();
    if (env.SWAGGER_ENABLED) {
      SwaggerModule.setup('docs', app, createOpenApiDocument(app), {
        jsonDocumentUrl: 'docs/openapi.json',
      });
    }
  }

  return app;
}
