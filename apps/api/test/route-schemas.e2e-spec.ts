import {
  Body,
  Controller,
  Get,
  Next,
  Param,
  Post,
  Query,
  Res,
  SerializeOptions,
  type Type,
} from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { paginationQuerySchema } from '@bholtav/validation';
import { z } from 'zod';
import { createApp } from '../src/app.factory.js';
import { loadEnv } from '../src/config/env.js';
import { auditRouteSchemas } from './support/route-schema-audit.js';

/*
 * The global validation pipe and response serializer only act where a schema is declared.
 * This test makes "forgot the schema" a failing build instead of a data leak (brief §5: never
 * send hidden minimum price, exact location or phone number to other users).
 */
describe('every API route declares its schemas', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createApp(loadEnv({ NODE_ENV: 'test' }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('has a response schema and validated arguments on every handler', () => {
    const controllers: Type[] = [];
    for (const module of app.get(ModulesContainer).values()) {
      for (const wrapper of module.controllers.values()) {
        if (typeof wrapper.metatype === 'function') controllers.push(wrapper.metatype as Type);
      }
    }

    expect(controllers.map((controller) => controller.name)).toContain('HealthController');
    expect(auditRouteSchemas(controllers)).toEqual([]);
  });
});

const itemSchema = z.object({ id: z.string() });

@Controller('unsafe')
class UnsafeController {
  @Get()
  list(@Query() query: unknown) {
    return query;
  }

  @Post(':id')
  @SerializeOptions({ schema: itemSchema })
  update(@Param('id') id: string, @Body() body: unknown) {
    return { id, body };
  }

  /** Not a route: ignored. */
  helper() {
    return 'x';
  }
}

@Controller('safe')
@SerializeOptions({ schema: itemSchema })
class SafeController {
  @Get()
  list(@Query({ schema: paginationQuerySchema }) query: unknown) {
    return query;
  }

  @Post(':id')
  update(
    @Param('id', { schema: z.string().min(1) }) id: string,
    @Body({ schema: itemSchema }) body: unknown,
  ) {
    return { id, body };
  }
}

/** A base class's handlers become routes of every controller that extends it. */
class BaseController {
  @Get('base')
  inherited() {
    return { id: '1', hiddenMinimumPrice: 1 };
  }
}

@Controller('child')
class ChildController extends BaseController {
  @Get()
  @SerializeOptions({ schema: itemSchema })
  own() {
    return { id: '2' };
  }
}

@Controller('raw')
@SerializeOptions({ schema: itemSchema })
class RawResponseController {
  @Get('res')
  res(@Res() reply: { send(body: unknown): void }) {
    reply.send({ id: '1', hiddenMinimumPrice: 1 });
  }

  @Get('passthrough')
  passthrough(@Res({ passthrough: true }) reply: { header(name: string, value: string): void }) {
    reply.header('x-probe', '1');
    return { id: '1' };
  }

  @Get('next')
  next(@Next() next: () => void) {
    next();
  }
}

const RAW =
  'sends the response without the serializer – return the value instead (or use @Res({ passthrough: true }))';

describe('auditRouteSchemas', () => {
  it('reports handlers and arguments without schemas', () => {
    expect(auditRouteSchemas([UnsafeController]).sort()).toEqual(
      [
        'UnsafeController.list: no response schema – add @SerializeOptions({ schema })',
        'UnsafeController.list: @Query() argument 0 has no schema – use @Query({ schema })',
        'UnsafeController.update: @Param() argument 0 has no schema – use @Param({ schema })',
        'UnsafeController.update: @Body() argument 1 has no schema – use @Body({ schema })',
      ].sort(),
    );
  });

  it('includes handlers inherited from a base controller class', () => {
    expect(auditRouteSchemas([ChildController])).toEqual([
      'ChildController.inherited: no response schema – add @SerializeOptions({ schema })',
    ]);
  });

  it('reports handlers that send the response themselves (but not @Res passthrough)', () => {
    expect(auditRouteSchemas([RawResponseController]).sort()).toEqual(
      [
        `RawResponseController.res: @Res() ${RAW}`,
        `RawResponseController.next: @Next() ${RAW}`,
      ].sort(),
    );
  });

  it('accepts a controller-level response schema and schema-validated arguments', () => {
    expect(auditRouteSchemas([SafeController])).toEqual([]);
  });
});
