import type { Type } from '@nestjs/common';
import {
  METHOD_METADATA,
  PATH_METADATA,
  RESPONSE_PASSTHROUGH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants.js';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum.js';
import { CLASS_SERIALIZER_OPTIONS } from '@nestjs/common/serializer/class-serializer.constants.js';
import { MetadataScanner } from '@nestjs/core';

/** Route arguments the global pipe validates, but only when they declare `{ schema }`. */
const VALIDATED_ARGUMENTS = new Map<number, string>([
  [RouteParamtypes.BODY, '@Body'],
  [RouteParamtypes.QUERY, '@Query'],
  [RouteParamtypes.PARAM, '@Param'],
]);

/** Arguments that let a handler send the response itself (paramtype numbers, as in the metadata). */
const RESPONSE_PARAMTYPE: number = RouteParamtypes.RESPONSE;
const NEXT_PARAMTYPE: number = RouteParamtypes.NEXT;

const RAW_RESPONSE_PROBLEM =
  'sends the response without the serializer – return the value instead (or use @Res({ passthrough: true }))';

interface RouteArgMetadata {
  readonly index: number;
  readonly data?: unknown;
  readonly schema?: unknown;
}

interface SerializerOptions {
  readonly schema?: unknown;
}

function hasSchema(options: unknown): boolean {
  return (
    typeof options === 'object' &&
    options !== null &&
    (options as SerializerOptions).schema !== undefined
  );
}

/**
 * Lists every route handler of the given controllers that could send or accept unchecked data:
 *  - a handler without `@SerializeOptions({ schema })` (on itself or its controller) sends its
 *    whole return value, private fields included;
 *  - a `@Body`/`@Query`/`@Param` without `{ schema }` reaches the service unvalidated;
 *  - a handler with `@Res()` (without `passthrough: true`) or `@Next()` sends the response itself,
 *    so the serializer never sees it.
 * Handlers inherited from a base controller class are included, as Nest routes them too.
 * Returns human-readable problems; an empty list means every route is covered.
 */
export function auditRouteSchemas(controllers: readonly Type[]): string[] {
  const problems: string[] = [];
  const scanner = new MetadataScanner();
  for (const controller of controllers) {
    const prototype = controller.prototype as Record<string, unknown>;
    const classHasSchema = hasSchema(Reflect.getMetadata(CLASS_SERIALIZER_OPTIONS, controller));
    // The whole prototype chain, like Nest's router: base-class handlers are routes too.
    for (const methodName of scanner.getAllMethodNames(prototype)) {
      const handler = prototype[methodName];
      if (typeof handler !== 'function') continue;
      const isRoute =
        Reflect.getMetadata(PATH_METADATA, handler) !== undefined &&
        Reflect.getMetadata(METHOD_METADATA, handler) !== undefined;
      if (!isRoute) continue;

      const route = `${controller.name}.${methodName}`;
      if (!classHasSchema && !hasSchema(Reflect.getMetadata(CLASS_SERIALIZER_OPTIONS, handler))) {
        problems.push(`${route}: no response schema – add @SerializeOptions({ schema })`);
      }

      // Reflect.getMetadata walks the class chain too, so a base class's argument metadata is found.
      const args = (Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, methodName) ??
        {}) as Record<string, RouteArgMetadata>;
      const passthrough =
        Reflect.getMetadata(RESPONSE_PASSTHROUGH_METADATA, controller, methodName) === true;
      for (const [key, arg] of Object.entries(args)) {
        const paramtype = Number(key.split(':')[0]);
        const decorator = VALIDATED_ARGUMENTS.get(paramtype);
        if (decorator !== undefined && arg.schema === undefined) {
          problems.push(
            `${route}: ${decorator}() argument ${String(arg.index)} has no schema – use ${decorator}({ schema })`,
          );
        }
        if (paramtype === NEXT_PARAMTYPE) {
          problems.push(`${route}: @Next() ${RAW_RESPONSE_PROBLEM}`);
        } else if (paramtype === RESPONSE_PARAMTYPE && !passthrough) {
          problems.push(`${route}: @Res() ${RAW_RESPONSE_PROBLEM}`);
        }
      }
    }
  }
  return problems;
}
