import test from 'node:test';
import assert from 'node:assert/strict';
import { createZip, crc32 } from '../client/src/core/zip.js';

const bytes = (u8) => Buffer.from(u8);

test('zip starts with a local file header and ends with an EOCD record', () => {
  const zip = createZip([{ name: 'a.txt', data: 'hello' }, { name: 'b/c.txt', data: 'world' }]);
  assert.equal(zip[0], 0x50); assert.equal(zip[1], 0x4b); assert.equal(zip[2], 0x03); assert.equal(zip[3], 0x04);
  const buf = bytes(zip);
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd > 0);
  assert.equal(buf.readUInt16LE(eocd + 10), 2, 'two entries in the central directory');
});

test('file names and payloads are stored verbatim', () => {
  const zip = bytes(createZip([{ name: 'posts.csv', data: 'a,b\r\n1,2\r\n' }]));
  assert.ok(zip.includes(Buffer.from('posts.csv')));
  assert.ok(zip.includes(Buffer.from('a,b\r\n1,2\r\n')));
});

test('crc32 matches known values', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.equal(crc32(new TextEncoder().encode('')), 0);
});
