import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

/**
 * Builds the API's OpenAPI document from the controllers' decorators and Zod schemas.
 * Used to serve Swagger UI, to export `openapi/openapi.json` (the input of the generated
 * client in packages/api-client) and by the drift test that keeps that file up to date.
 */
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Bhavbol API')
    .setDescription('REST API for the Bhavbol marketplace.')
    .setVersion('1')
    // Access token from a sign-in or refresh: `Authorization: Bearer <accessToken>`.
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .build();

  return SwaggerModule.createDocument(app, config, {
    // Stable, unique operation ids. They become the generated client's function names,
    // e.g. HealthController.getHealth -> "Health_getHealth" -> healthGetHealth().
    operationIdFactory: (controllerKey: string, methodKey: string) =>
      `${controllerKey.replace(/Controller$/, '')}_${methodKey}`,
  });
}

/** Serialises the document exactly as it is committed in apps/api/openapi/openapi.json. */
export function serializeOpenApiDocument(document: OpenAPIObject): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}
