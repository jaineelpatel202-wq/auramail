import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '../src/db';

/** node:sqlite hands back null-prototype rows; spread them so a deep compare is about the columns. */
const plain = <T extends object>(rows: T[]) => rows.map((r) => ({ ...r }));

/**
 * Statements are cached by SQL text, so the hazards are the ones sharing brings: a shape set at one call site
 * leaking into another's rows, two walks colliding on one statement, and a wrapper outliving its cache entry.
 */

test('two call sites on the same SQL keep their own row shape', () => {
  const sql = 'SELECT 1 AS a, 2 AS b';
  const plucked = db.prepare(sql).pluck().all();
  const whole = plain(db.prepare<[], { a: number; b: number }>(sql).all());
  assert.deepEqual(plucked, [1], 'pluck() must apply to the wrapper that asked for it');
  assert.deepEqual(whole, [{ a: 1, b: 2 }], 'and must not reshape another call site sharing the SQL');
});

test('a statement can be walked while the same SQL is walked and queried', () => {
  const sql = 'SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3';
  const seen: number[] = [];
  for (const outer of db.prepare<[], { n: number }>(sql).iterate()) {
    for (const inner of db.prepare<[], { n: number }>(sql).iterate()) seen.push(outer.n * 10 + inner.n);
    assert.equal(db.prepare<[], { n: number }>(sql).all().length, 3);
  }
  assert.deepEqual(seen, [11, 12, 13, 21, 22, 23, 31, 32, 33]);
});

test('a wrapper still works after its cache entry is evicted', () => {
  const sql = 'SELECT 42 AS n';
  const held = db.prepare<[], { n: number }>(sql);
  // more distinct statements than the cache holds, so `sql` is certainly gone from it
  for (let i = 0; i < 600; i++) db.prepare(`SELECT ${i} AS n`).get();
  assert.deepEqual(plain(held.all()), [{ n: 42 }], 'eviction drops the cache entry, not the compiled statement');
  assert.deepEqual(plain(db.prepare<[], { n: number }>(sql).all()), [{ n: 42 }]);
});

test('a reused statement sees writes made through it', () => {
  db.exec('CREATE TABLE IF NOT EXISTS cache_probe (k TEXT PRIMARY KEY, v INTEGER)');
  const insert = 'INSERT INTO cache_probe (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v';
  const read = 'SELECT v FROM cache_probe WHERE k = ?';
  db.prepare<[string, number]>(insert).run('a', 1);
  assert.equal(db.prepare<[string], { v: number }>(read).get('a')?.v, 1);
  db.prepare<[string, number]>(insert).run('a', 2);
  assert.equal(db.prepare<[string], { v: number }>(read).get('a')?.v, 2, 'a cached read must not serve a stale row');
});

test('a rolled-back write is not visible through the cached read', () => {
  db.exec('CREATE TABLE IF NOT EXISTS cache_probe2 (k TEXT PRIMARY KEY)');
  const read = db.prepare<[], { n: number }>('SELECT count(*) AS n FROM cache_probe2');
  assert.equal(read.get()?.n, 0);
  assert.throws(() =>
    db.transaction(() => {
      db.prepare<[string]>('INSERT INTO cache_probe2 (k) VALUES (?)').run('x');
      assert.equal(db.prepare<[], { n: number }>('SELECT count(*) AS n FROM cache_probe2').get()?.n, 1);
      throw new Error('roll back');
    }),
  );
  assert.equal(read.get()?.n, 0, 'the same statement must report the rolled-back state');
});
