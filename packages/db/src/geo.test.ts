import { describe, expect, it } from 'vitest';
import { parseEwkbPoint } from './geo.js';

function ewkb(options: {
  littleEndian?: boolean;
  srid?: number | null;
  type?: number;
  extra?: number;
}) {
  const littleEndian = options.littleEndian ?? true;
  const srid = options.srid === undefined ? 4326 : options.srid;
  const buffer = Buffer.alloc(1 + 4 + (srid === null ? 0 : 4) + 16 + (options.extra ?? 0));
  buffer.writeUInt8(littleEndian ? 1 : 0, 0);
  const type = (options.type ?? 1) | (srid === null ? 0 : 0x2000_0000);
  if (littleEndian) buffer.writeUInt32LE(type >>> 0, 1);
  else buffer.writeUInt32BE(type >>> 0, 1);
  let offset = 5;
  if (srid !== null) {
    if (littleEndian) buffer.writeUInt32LE(srid, offset);
    else buffer.writeUInt32BE(srid, offset);
    offset += 4;
  }
  const write = (value: number, at: number) =>
    littleEndian ? buffer.writeDoubleLE(value, at) : buffer.writeDoubleBE(value, at);
  write(72.8296, offset);
  write(19.1364, offset + 8);
  return buffer.toString('hex');
}

describe('parseEwkbPoint', () => {
  it('reads little- and big-endian points with SRID 4326', () => {
    expect(parseEwkbPoint(ewkb({}))).toEqual({ lng: 72.8296, lat: 19.1364 });
    expect(parseEwkbPoint(ewkb({ littleEndian: false }).toUpperCase())).toEqual({
      lng: 72.8296,
      lat: 19.1364,
    });
  });

  it('accepts plain WKB without an SRID', () => {
    expect(parseEwkbPoint(ewkb({ srid: null }))).toEqual({ lng: 72.8296, lat: 19.1364 });
  });

  it.each([
    ['another SRID', ewkb({ srid: 3857 })],
    ['a line string', ewkb({ type: 2 })],
    ['a 3D point', ewkb({ type: 1 | 0x8000_0000 })],
    ['trailing bytes', ewkb({ extra: 8 })],
    ['not hex', 'zz'],
    ['an odd number of digits', '010'],
  ])('rejects %s', (_case, hex) => {
    expect(() => parseEwkbPoint(hex)).toThrow(TypeError);
  });
});
