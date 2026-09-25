import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { db } from '../src/db';
import { encryptJson } from '../src/crypto/cipher';
import { newId } from '../src/lib/ids';
import { writeExport } from '../src/services/platform/export';
import { addMail, makeUser } from './fixtures';

const AT = new Date('2026-03-04T09:30:00Z');

async function exportOf(userId: string): Promise<Buffer> {
  const sink = new PassThrough();
  const chunks: Buffer[] = [];
  sink.on('data', (c) => chunks.push(c));
  const done = new Promise<void>((r) => sink.on('end', r));
  const summary = await writeExport(userId, sink, AT);
  sink.end();
  await done;
  return Object.assign(Buffer.concat(chunks), { summary }) as Buffer;
}

/** Unpack with the system unzip — if that can't read it, neither can the user. */
function unpack(zip: Buffer): { dir: string; files: string[] } {
  const dir = mkdtempSync(join(tmpdir(), 'auramail-export-'));
  const path = join(dir, 'export.zip');
  writeFileSync(path, zip);
  execFileSync('unzip', ['-qq', path, '-d', dir]);
  const files = execFileSync('unzip', ['-Z1', path], { encoding: 'utf8' }).trim().split('\n');
  return { dir, files };
}

test('the archive is a real zip that unzip can open', async () => {
  const ctx = await makeUser('exporter@example.com');
  addMail(ctx, { subject: 'Quarterly review', from: 'boss@example.com', date: Date.parse('2026-01-05T10:00:00Z'), text: 'Can we move it to Tuesday?' });
  addMail(ctx, { subject: 'Lunch', from: 'sam@example.com', date: Date.parse('2026-01-06T11:00:00Z'), text: "One o'clock?" });

  const zip = await exportOf(ctx.userId);
  assert.equal(zip.subarray(0, 2).toString(), 'PK', 'no zip signature');

  const { dir, files } = unpack(zip);
  assert.ok(files.includes('README.txt'), `README missing from ${files.join(', ')}`);
  const mbox = files.find((f) => f.endsWith('.mbox'));
  assert.ok(mbox, `no mbox in ${files.join(', ')}`);

  const text = readFileSync(join(dir, mbox), 'utf8');
  assert.ok(text.startsWith('From '), 'an mbox begins with a From separator');
  assert.equal((text.match(/^From /gm) ?? []).length, 2, 'one separator per message');
  assert.ok(text.includes('Subject: Quarterly review'));
  assert.ok(text.includes('Can we move it to Tuesday?'));
  assert.ok(text.includes('Message-ID: <'));
});

test('a body line starting "From " is escaped, or the mailbox splits in two', async () => {
  const ctx = await makeUser('frombug@example.com');
  addMail(ctx, {
    subject: 'Forwarded note',
    from: 'a@example.com',
    date: Date.parse('2026-01-07T09:00:00Z'),
    text: 'Here is what they said:\nFrom here on it gets complicated.\nEnds.',
  });

  const { dir, files } = unpack(await exportOf(ctx.userId));
  const mbox = files.find((f) => f.endsWith('.mbox'))!;
  const text = readFileSync(join(dir, mbox), 'utf8');
  assert.equal((text.match(/^From /gm) ?? []).length, 1, 'the body line must not read as a new message');
  assert.ok(text.includes('>From here on it gets complicated.'));
});

test('a non-ASCII name survives as an encoded word', async () => {
  const ctx = await makeUser('accents@example.com');
  addMail(ctx, { subject: 'Réunion trimestrielle', from: 'zoe@example.com', date: Date.parse('2026-01-08T09:00:00Z') });
  const { dir, files } = unpack(await exportOf(ctx.userId));
  const text = readFileSync(join(dir, files.find((f) => f.endsWith('.mbox'))!), 'utf8');
  assert.ok(/Subject: =\?UTF-8\?B\?/.test(text), `subject was not encoded: ${text.split('\n').find((l) => l.startsWith('Subject'))}`);
  assert.ok(text.includes(Buffer.from('Réunion trimestrielle', 'utf8').toString('base64')));
});

test('contacts and the diary come out in formats other software reads', async () => {
  const { userId, accountId } = await makeUser('withdata@example.com');
  db.prepare('INSERT INTO contacts (id, user_id, email_hash, data_enc, first_seen_at, last_seen_at, received_count, sent_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    newId(), userId, newId(), encryptJson(userId, { email: 'rosa@example.com', name: 'Rosa Klein' }), AT.getTime(), AT.getTime(), 4, 2,
  );
  db.prepare(
    'INSERT INTO calendar_events (id, user_id, account_id, uid, starts_at, ends_at, all_day, status, data_enc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)',
  ).run(
    newId(), userId, accountId, 'evt-1@example.com', Date.parse('2026-04-01T13:00:00Z'), Date.parse('2026-04-01T14:00:00Z'),
    'confirmed', encryptJson(userId, { title: 'Design review; part two', location: 'Room 3' }), AT.getTime(), AT.getTime(),
  );

  const { dir, files } = unpack(await exportOf(userId));
  assert.ok(files.includes('contacts.vcf'));
  assert.ok(files.includes('calendar.ics'));

  const vcf = readFileSync(join(dir, 'contacts.vcf'), 'utf8');
  assert.ok(vcf.includes('BEGIN:VCARD') && vcf.includes('END:VCARD'));
  assert.ok(vcf.includes('EMAIL;TYPE=INTERNET:rosa@example.com'));
  assert.ok(vcf.includes('FN:Rosa Klein'));

  const ics = readFileSync(join(dir, 'calendar.ics'), 'utf8');
  assert.ok(ics.startsWith('BEGIN:VCALENDAR'));
  assert.ok(ics.trimEnd().endsWith('END:VCALENDAR'));
  assert.ok(ics.includes('DTSTART:20260401T130000Z'));
  // A semicolon in a title is a field separator unless it is escaped.
  assert.ok(ics.includes('SUMMARY:Design review\; part two'), ics.split('\r\n').find((l) => l.startsWith('SUMMARY')));
});

test('an undecryptable message is marked, not silently blanked or dropped', async () => {
  const ctx = await makeUser('damaged@example.com');
  addMail(ctx, { subject: 'Good one', from: 'a@example.com', date: Date.parse('2026-01-09T09:00:00Z') });
  const broken = addMail(ctx, { subject: 'Bad one', from: 'b@example.com', date: Date.parse('2026-01-10T09:00:00Z') });
  addMail(ctx, { subject: 'Another good one', from: 'c@example.com', date: Date.parse('2026-01-11T09:00:00Z') });
  db.prepare('UPDATE messages SET meta_enc = ? WHERE id = ?').run('not-a-valid-ciphertext', broken.id);

  const { dir, files } = unpack(await exportOf(ctx.userId));
  const text = readFileSync(join(dir, files.find((f) => f.endsWith('.mbox'))!), 'utf8');
  assert.ok(text.includes('Good one') && text.includes('Another good one'), 'the readable messages must survive');
  // All three are present: dropping one from a file that claims to hold everything would be the worst outcome,
  // and a blank entry the user cannot tell from a genuinely empty message would be nearly as bad.
  assert.equal((text.match(/^From /gm) ?? []).length, 3);
  assert.ok(text.includes('Subject: [AuraMail could not decrypt this message]'));
  assert.ok(text.includes('The original is untouched on your mail provider'));
  assert.ok(readFileSync(join(dir, 'README.txt'), 'utf8').includes('could not be decrypted from the local copy'));
});

test('the export carries no password, anywhere', async () => {
  const { userId } = await makeUser('secrets@example.com');
  const { dir, files } = unpack(await exportOf(userId));
  for (const f of files) {
    const body = readFileSync(join(dir, f), 'utf8');
    // The IMAP password in the fixture is 'x'; the login password is this.
    assert.ok(!body.includes('Correct-Horse-9'), `${f} carries the account password`);
    assert.ok(!/"password"\s*:/.test(body), `${f} carries a password field`);
  }
});

test('an empty account still produces an archive that opens', async () => {
  const { userId } = await makeUser('empty@example.com');
  const { files } = unpack(await exportOf(userId));
  assert.ok(files.includes('README.txt'), 'even with nothing to export, the README explains that');
});
