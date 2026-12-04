import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ContactPhone } from '@shared/types';
import { findSignaturePhones, mergePhones, ownText, phoneKey } from '../src/services/contacts/phones';

const numbers = (text: string) => findSignaturePhones(text).map((p) => `${p.type}:${p.number}`);

test('finds labelled work and mobile numbers in a signature', () => {
  const text = [
    'Hi Jaineel,',
    '',
    'Thanks for the offer, we will confirm by Friday.',
    '',
    'Kind regards',
    'Sam Carter',
    'Brokerage Officer | Adult Social Care',
    'Leicester City Council',
    'Tel: 0116 454 1004',
    'Mobile: 07700 900123',
    'Fax: 0116 454 9999',
    'sam.carter@example.gov.uk',
  ].join('\n');
  assert.deepEqual(numbers(text), ['work:0116 454 1004', 'mobile:07700 900123']);
});

test('reads one-line signatures with T:/M: labels, +44 and extensions', () => {
  const text = 'Thanks\nPriya\nT: +44 (0)116 252 7000 ext 1234 | M: +44 7700 900456 | www.example.co.uk';
  assert.deepEqual(numbers(text), ['work:+44 (0)116 252 7000 ext 1234', 'mobile:+44 7700 900456']);
});

test('ignores numbers in the quoted reply chain', () => {
  const text = [
    'Yes that works.',
    'Alex',
    'Direct: 01509 123456',
    '',
    'On Tue, 1 Dec 2026 at 10:00, Sam Carter <sam@example.gov.uk> wrote:',
    '> Tel: 0116 454 1004',
  ].join('\n');
  assert.deepEqual(numbers(text), ['work:01509 123456']);

  const outlook = ['Fine by me.', '', 'From: Sam Carter <sam@example.gov.uk>', 'Sent: 01 December 2026 10:00', 'To: Alex', 'Subject: Re: offer', '', 'Tel: 0116 454 1004'].join('\n');
  assert.deepEqual(numbers(outlook), []);
});

test('does not mistake references, dates and NHS numbers for phones', () => {
  const text = [
    'Package reference: 426970',
    'NHS number: 485 777 3456',
    'Start date 04.12.2026, review 2026-12-18',
    'Social Care Reference: 12345678901',
    'Company number 01234567',
    'Regards, Sam',
  ].join('\n');
  assert.deepEqual(numbers(text), []);
});

test('phoneKey folds +44 and (0) so the same number is not saved twice', () => {
  assert.equal(phoneKey('+44 (0)116 454 1004'), '01164541004');
  assert.equal(phoneKey('0116 4541004'), '01164541004');
  assert.equal(phoneKey('0044 7700 900123'), '07700900123');
  assert.equal(phoneKey('+1 415 555 0100'), '+14155550100');
});

test('mergePhones dedupes, respects removed numbers and keeps manual ones over the cap', () => {
  const list: ContactPhone[] = [{ number: '0116 454 1004', type: 'work', source: 'manual', seenAt: 1 }];
  assert.equal(mergePhones(list, [{ number: '+44 116 454 1004', type: 'work' }], 'signature', 0), false);
  assert.equal(list.length, 1);
  assert.equal(mergePhones(list, [{ number: '07700 900123', type: 'mobile' }], 'signature', 5, ['07700900123']), false);
  assert.equal(mergePhones(list, [{ number: '07700 900124', type: 'mobile' }], 'signature', 5), true);
  for (let i = 0; i < 8; i++) mergePhones(list, [{ number: `0116 000 00${10 + i}`, type: 'work' }], 'signature', 10 + i);
  assert.equal(list.length, 6);
  assert.ok(list.some((p) => p.source === 'manual'));
});

test('ownText stops at forwarded content', () => {
  assert.equal(ownText('See below\n---------- Forwarded message ---------\nTel: 0116 454 1004'), 'See below');
});

test('contacts: signature numbers are found, saved, shown and stay removed once removed', async () => {
  const { makeUser, addMail } = await import('./fixtures');
  const contacts = await import('../src/services/contacts');
  const ctx = await makeUser('me-phones@example.com');
  const body = 'Thanks, that works.\n\nKind regards\nSam Carter\nTel: 0116 454 1004\nMobile: 07700 900123';
  const ins = addMail(ctx, { subject: 'Offer', from: 'sam@example.gov.uk', date: 1_000, text: body });
  const messageId = (ins as { id: string }).id;
  contacts.recordAddresses(ctx.userId, ctx.accountId, [{ name: 'Sam Carter', address: 'sam@example.gov.uk' }], 'received', 1_000);

  // Shown in the reading pane before anything is saved
  let sig = contacts.signaturePhonesFor(ctx.userId, messageId)!;
  assert.deepEqual(sig.phones.map((p) => [p.number, p.saved]), [['0116 454 1004', false], ['07700 900123', false]]);

  // Mail already in the mailbox: the scan saves them to the contact
  const r = await contacts.scanSignaturePhones(ctx.userId);
  assert.equal(r.updated, 1);
  let c = contacts.listContacts(ctx.userId, {}).contacts.find((x) => x.email === 'sam@example.gov.uk')!;
  assert.deepEqual(c.phones.map((p) => p.number).sort(), ['0116 454 1004', '07700 900123']);
  sig = contacts.signaturePhonesFor(ctx.userId, messageId)!;
  assert.ok(sig.phones.every((p) => p.saved));

  // Found by searching the number
  assert.equal(contacts.listContacts(ctx.userId, { q: '0116 454' }).contacts.length, 1);

  // Removing a found number keeps it removed on the next scan
  c = contacts.updateContact(ctx.userId, c.id, { phones: [{ number: '07700 900123', type: 'mobile' }] });
  await contacts.scanSignaturePhones(ctx.userId);
  c = contacts.listContacts(ctx.userId, {}).contacts.find((x) => x.email === 'sam@example.gov.uk')!;
  assert.deepEqual(c.phones.map((p) => p.number), ['07700 900123']);

  // One-click save works for a sender with no contact yet
  const saved = contacts.addContactPhone(ctx.userId, { email: 'new@example.org', name: 'New Person', number: '+44 7700 900999' });
  assert.equal(saved.phones[0].type, 'mobile');
  assert.equal(saved.name, 'New Person');
});
