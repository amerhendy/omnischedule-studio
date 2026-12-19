import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, toCsv, objectsToCsv, rowsToObjects, stripBom, UTF8_BOM } from '../client/src/core/csv.js';

test('export writes a UTF-8 BOM and CRLF line endings', () => {
  const csv = toCsv(['a', 'b'], [['1', '2']]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.ok(csv.includes('\r\n'));
  assert.equal(csv, `${UTF8_BOM}a,b\r\n1,2\r\n`);
});

test('quotes, embedded commas, quotes and newlines survive a round trip', () => {
  const rows = [['a"b', 'c,d', 'line1\nline2', 'عربي']];
  const csv = toCsv(['x', 'y', 'z', 'w'], rows);
  const parsed = parseCsv(csv);
  assert.deepEqual(parsed[1], rows[0]);
});

test('parse tolerates BOM, LF-only files and trailing newlines', () => {
  const rows = parseCsv(`${UTF8_BOM}a,b\n1,2\n`);
  assert.deepEqual(rows, [['a', 'b'], ['1', '2']]);
});

test('stripBom leaves normal text untouched', () => {
  assert.equal(stripBom('abc'), 'abc');
  assert.equal(stripBom(`${UTF8_BOM}abc`), 'abc');
});

test('rowsToObjects maps headers and keeps a 1-based row number', () => {
  const { header, records } = rowsToObjects(parseCsv('post_id,text\np1,"hello, world"\n'));
  assert.deepEqual(header, ['post_id', 'text']);
  assert.equal(records.length, 1);
  assert.equal(records[0].text, 'hello, world');
  assert.equal(records[0].__row, 2);
});

test('objectsToCsv follows the given column order', () => {
  const csv = objectsToCsv(['b', 'a'], [{ a: '1', b: '2' }]);
  assert.ok(csv.includes('b,a'));
  assert.ok(csv.includes('2,1'));
});
