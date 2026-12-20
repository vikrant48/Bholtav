import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import type { CursorPage } from '@bholtav/shared-types';
import { bytesToBase64url, utf8Encode } from './base64url.js';
import { ValidationMessage } from './messages.js';
import {
  createCursorCodec,
  cursorPageSchema,
  cursorSchema,
  DEFAULT_PAGE_SIZE,
  MAX_CURSOR_LENGTH,
  MAX_PAGE_SIZE,
  paginationQuerySchema,
} from './pagination.js';

describe('cursorSchema', () => {
  it.each([['a'], ['eyJpZCI6MX0'], ['A-z_09'], ['x'.repeat(MAX_CURSOR_LENGTH)]])(
    'accepts %j',
    (cursor) => {
      expect(cursorSchema.parse(cursor)).toBe(cursor);
    },
  );

  it.each([
    [''],
    ['x'.repeat(MAX_CURSOR_LENGTH + 1)],
    ['eyJpZCI6MX0='],
    ['abc+def'],
    ['abc/def'],
    ['abc def'],
    [' abc'],
    ['नमस्ते'],
    [123],
    [null],
    [undefined],
  ])('rejects %j with CursorInvalid', (cursor) => {
    expect(cursorSchema.safeParse(cursor).error?.issues.map((issue) => issue.message)).toEqual([
      ValidationMessage.CursorInvalid,
    ]);
  });
});

describe('paginationQuerySchema', () => {
  it('defaults the limit and leaves the cursor out', () => {
    expect(paginationQuerySchema.parse({})).toEqual({ limit: DEFAULT_PAGE_SIZE });
    expect(DEFAULT_PAGE_SIZE).toBe(20);
    expect(MAX_PAGE_SIZE).toBe(100);
  });

  it.each([
    ['1', 1],
    ['20', 20],
    ['100', 100],
    ['050', 50],
  ])('parses limit=%j to %d', (limit, expected) => {
    expect(paginationQuerySchema.parse({ limit, cursor: 'abc' })).toEqual({
      limit: expected,
      cursor: 'abc',
    });
  });

  it.each([
    ['', ValidationMessage.PageLimitInvalid],
    [' 5', ValidationMessage.PageLimitInvalid],
    ['5 ', ValidationMessage.PageLimitInvalid],
    ['-1', ValidationMessage.PageLimitInvalid],
    ['+5', ValidationMessage.PageLimitInvalid],
    ['1.5', ValidationMessage.PageLimitInvalid],
    ['1e2', ValidationMessage.PageLimitInvalid],
    ['0x10', ValidationMessage.PageLimitInvalid],
    ['ten', ValidationMessage.PageLimitInvalid],
    ['1'.repeat(11), ValidationMessage.PageLimitInvalid],
    [10, ValidationMessage.PageLimitInvalid],
    [null, ValidationMessage.PageLimitInvalid],
    [['10', '20'], ValidationMessage.PageLimitInvalid],
    ['0', ValidationMessage.PageLimitOutOfRange],
    ['101', ValidationMessage.PageLimitOutOfRange],
    ['9999999999', ValidationMessage.PageLimitOutOfRange],
  ])('rejects limit=%j with %s', (limit, message) => {
    const result = paginationQuerySchema.safeParse({ limit });
    expect(result.error?.issues.map((issue) => [issue.path, issue.message])).toEqual([
      [['limit'], message],
    ]);
  });

  it('rejects a malformed cursor', () => {
    const result = paginationQuerySchema.safeParse({ cursor: '' });
    expect(result.error?.issues.map((issue) => [issue.path, issue.message])).toEqual([
      [['cursor'], ValidationMessage.CursorInvalid],
    ]);
  });

  it('rejects a non-object with Invalid', () => {
    expect(paginationQuerySchema.safeParse('limit=5').error?.issues[0]?.message).toBe(
      ValidationMessage.Invalid,
    );
  });

  it('can be extended with endpoint filters', () => {
    const schema = paginationQuerySchema.extend({ q: z.string().optional() });
    expect(schema.parse({ q: 'phone', limit: '5' })).toEqual({ q: 'phone', limit: 5 });
  });

  it('converts to JSON Schema in input mode', () => {
    expect(
      paginationQuerySchema['~standard'].jsonSchema.input({ target: 'openapi-3.0' }),
    ).toMatchObject({
      type: 'object',
      properties: {
        cursor: { type: 'string', maxLength: MAX_CURSOR_LENGTH },
        limit: { type: 'string', pattern: '^\\d+$' },
      },
    });
  });

  it('converts to JSON Schema in output mode as the parsed integer limit', () => {
    expect(
      paginationQuerySchema['~standard'].jsonSchema.output({ target: 'openapi-3.0' }),
    ).toMatchObject({
      type: 'object',
      properties: {
        cursor: { type: 'string', maxLength: MAX_CURSOR_LENGTH },
        limit: { type: 'integer', minimum: 1, maximum: MAX_PAGE_SIZE, default: DEFAULT_PAGE_SIZE },
      },
      required: ['limit'],
    });
  });
});

describe('cursorPageSchema', () => {
  const page = cursorPageSchema(z.object({ id: z.string() }));

  it('matches CursorPage<T> from shared-types', () => {
    expectTypeOf<z.output<typeof page>>().toEqualTypeOf<CursorPage<{ id: string }>>();
  });

  it('accepts a page with or without a next cursor', () => {
    expect(page.parse({ items: [{ id: 'a' }], nextCursor: 'abc' })).toEqual({
      items: [{ id: 'a' }],
      nextCursor: 'abc',
    });
    expect(page.parse({ items: [], nextCursor: null })).toEqual({ items: [], nextCursor: null });
  });

  it('rejects bad items and bad cursors', () => {
    expect(page.safeParse({ items: [{ id: 1 }], nextCursor: null }).success).toBe(false);
    expect(page.safeParse({ items: [], nextCursor: '' }).success).toBe(false);
    expect(page.safeParse({ items: [] }).success).toBe(false);
  });

  it('converts to OpenAPI 3.0', () => {
    expect(page['~standard'].jsonSchema.output({ target: 'openapi-3.0' })).toMatchObject({
      type: 'object',
      properties: { items: { type: 'array' }, nextCursor: { type: 'string', nullable: true } },
      required: ['items', 'nextCursor'],
    });
  });
});

describe('createCursorCodec', () => {
  const codec = createCursorCodec(
    z.object({ createdAt: z.iso.datetime(), id: z.uuid(), title: z.string().optional() }),
  );
  const payload = {
    createdAt: '2026-12-20T10:00:00.000Z',
    id: '0193e2c4-7a8b-7c3d-9e4f-0a1b2c3d4e5f',
  };

  it('round-trips a payload through a URL-safe cursor', () => {
    const cursor = codec.encode(payload);
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(cursorSchema.safeParse(cursor).success).toBe(true);
    expect(codec.decode(cursor)).toEqual(payload);
  });

  it('round-trips Hindi and emoji', () => {
    const withText = { ...payload, title: 'पुराना साइकिल 🚲 बेचना है' };
    expect(codec.decode(codec.encode(withText))).toEqual(withText);
  });

  it('is plain base64url of the JSON (not secret: the server must validate the payload)', () => {
    const simple = createCursorCodec(z.object({ n: z.number() }));
    expect(simple.encode({ n: 1 })).toBe('eyJuIjoxfQ');
    expect(simple.decode('eyJuIjoxfQ')).toEqual({ n: 1 });
  });

  it('infers payload types from the schema', () => {
    expectTypeOf<ReturnType<typeof codec.decode>>().toEqualTypeOf<{
      createdAt: string;
      id: string;
      title?: string | undefined;
    } | null>();
  });

  it('throws when encoding a payload that does not match the schema', () => {
    expect(() => codec.encode({ ...payload, id: 'not-a-uuid' })).toThrow();
  });

  it('encodes the parsed payload, so keys the schema strips never reach the cursor', () => {
    const idOnly = createCursorCodec(z.object({ id: z.string() }));
    const row = { id: 'abc', phone: '+919876543210', email: 'secret@x.com' };
    const cursor = idOnly.encode(row);
    expect(cursor).toBe(encodeRaw('{"id":"abc"}'));
    expect(idOnly.decode(cursor)).toEqual({ id: 'abc' });
  });

  it('throws at encode time for a payload that would not decode after JSON (z.date())', () => {
    const dated = createCursorCodec(z.object({ createdAt: z.date(), id: z.string() }));
    expect(() => dated.encode({ createdAt: new Date(0), id: 'x' })).toThrow(TypeError);
  });

  it('throws at encode time for numbers JSON cannot represent', () => {
    const numeric = createCursorCodec(z.object({ n: z.number().or(z.nan()) }));
    expect(() => numeric.encode({ n: Number.NaN })).toThrow(TypeError);
  });

  it('throws when the cursor would be too long to be accepted back', () => {
    const big = createCursorCodec(z.object({ text: z.string() }));
    expect(() => big.encode({ text: 'x'.repeat(MAX_CURSOR_LENGTH) })).toThrow(RangeError);
  });

  /** Encodes arbitrary text as a cursor, bypassing the payload checks done by `encode`. */
  function encodeRaw(text: string): string {
    return bytesToBase64url(utf8Encode(text));
  }

  it.each([
    ['empty string', ''],
    ['random text', 'hello world'],
    ['padding only', '===='],
    ['padded base64', `${codec.encode(payload)}=`],
    ['standard base64 alphabet', 'eyJuIjoxfQ+/'],
    ['impossible length', 'abcde'],
    ['non-canonical trailing bits', 'eyJuIjoxfR'],
    ['huge input', 'A'.repeat(1_000_000)],
    ['valid base64 of non-JSON', encodeRaw('not json at all')],
    ['valid base64 of truncated JSON', encodeRaw('{"createdAt":"2026')],
    ['valid base64 of invalid UTF-8', 'wA'],
    ['valid JSON failing the payload schema', encodeRaw(JSON.stringify({ ...payload, id: 'x' }))],
    ['valid JSON of the wrong type', encodeRaw('[1,2,3]')],
    ['JSON null', encodeRaw('null')],
    ['prototype pollution attempt', encodeRaw('{"__proto__":{"admin":true}}')],
  ])('returns null for %s without throwing', (_name, cursor) => {
    expect(codec.decode(cursor)).toBeNull();
  });

  it('returns null for non-string input from untyped callers', () => {
    const values: unknown[] = [undefined, null, 42, {}, ['abc']];
    for (const value of values) {
      expect(codec.decode(value as string)).toBeNull();
    }
  });

  it('returns null instead of throwing when the payload schema is async', () => {
    const asyncCodec = createCursorCodec(
      z.object({ n: z.number() }).refine(async () => Promise.resolve(true)),
    );
    expect(asyncCodec.decode('eyJuIjoxfQ')).toBeNull();
  });

  it('survives many random cursors', () => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    let seed = 42;
    const random = (): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    for (let run = 0; run < 2_000; run += 1) {
      const length = Math.floor(random() * 80);
      let cursor = '';
      for (let i = 0; i < length; i += 1) cursor += alphabet.charAt(Math.floor(random() * 64));
      expect(() => codec.decode(cursor)).not.toThrow();
    }
  });
});
