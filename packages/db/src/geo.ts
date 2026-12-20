/** A WGS 84 coordinate pair in degrees. */
export interface GeoPoint {
  readonly lat: number;
  readonly lng: number;
}

const WKB_POINT = 1;
const EWKB_SRID_FLAG = 0x2000_0000;
const EWKB_Z_FLAG = 0x8000_0000;
const EWKB_M_FLAG = 0x4000_0000;
const WGS84 = 4326;

/**
 * Parses the hex EWKB that PostgreSQL returns for a `geography(Point,4326)` value.
 * Rejects anything that is not a 2D point in SRID 4326.
 */
export function parseEwkbPoint(hex: string): GeoPoint {
  if (!/^(?:[0-9a-fA-F]{2})+$/.test(hex)) {
    throw new TypeError('parseEwkbPoint: not a hex string');
  }
  const bytes = Buffer.from(hex, 'hex');
  const littleEndian = bytes.readUInt8(0) === 1;
  const readUInt32 = (offset: number) =>
    littleEndian ? bytes.readUInt32LE(offset) : bytes.readUInt32BE(offset);
  const readDouble = (offset: number) =>
    littleEndian ? bytes.readDoubleLE(offset) : bytes.readDoubleBE(offset);

  const type = readUInt32(1);
  if ((type & EWKB_Z_FLAG) !== 0 || (type & EWKB_M_FLAG) !== 0 || (type & 0xff) !== WKB_POINT) {
    throw new TypeError('parseEwkbPoint: not a 2D point');
  }
  let offset = 5;
  if ((type & EWKB_SRID_FLAG) !== 0) {
    const srid = readUInt32(offset);
    if (srid !== WGS84) throw new TypeError(`parseEwkbPoint: SRID ${String(srid)} is not 4326`);
    offset += 4;
  }
  if (bytes.length !== offset + 16) throw new TypeError('parseEwkbPoint: wrong length');
  return { lng: readDouble(offset), lat: readDouble(offset + 8) };
}
