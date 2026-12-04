import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  briefingCells,
  buildOfferHtml,
  companyFor,
  formatDuration,
  looksLikeBriefingEmail,
  parseBriefingCells,
  readBriefingEmail,
  timeWindow,
  type Briefing,
} from '@shared/brokerage';
import { extractText } from '../src/services/attachments/extract';

/** A made-up briefing laid out the way the council's Package Briefing RTF comes out of the extractor. */
const ATTACHMENT_TEXT = [
  'Person Details',
  'Social Care Reference: | 1234567',
  'Gender: | Female',
  'Referral Details',
  'Gender of Care Worker: | Female Worker',
  'The Person’s Postcode: | le4 1ab',
  'Day Support/Waking Night calls required | Yes',
  'Day Support/Waking Night - Call 1',
  'Monday | Tuesday | Wednesday | Thursday | Friday | Saturday | Sunday',
  'Yes | Yes | Yes | Yes | Yes | Yes | Yes',
  'Requested time band: | Morning call (7am to 10am)',
  'Call 1 – Duration: | 0:45',
  'Number of Carers: | 2',
  'Total Duration: (Minutes per Week) | 630',
  'Is a Call 2 required | Yes',
  'Day Support/Waking Night - Call 2',
  'Monday | Tuesday | Wednesday | Thursday | Friday | Saturday | Sunday',
  'Yes | No | Yes | No | Yes | No | No',
  'Requested time band: | Lunch call (11:30am to 2pm)',
  'Call 2 – Duration: | 3:30',
  'Number of Carers: | 1',
  'Is a Call 3 required | No',
  'Sleep In Service',
  'Is a Sleep-In service required | No',
  'Live-In Service',
  'Is a Live-In service required | No',
  'Grand Total Call Duration',
].join('\n');

const EMAIL_TEXT = `Dear Provider,
 Please find attached a package briefing for the above Person.
 This request is an URGENT request and the deadline for response is 04/12/26 13:00.
If you have any questions regarding this package, then please contact Brokerage Team
Kind regards,
Alex Example
CSB Assistant`;

test('recognises a briefing, and not the replies or awards from the same address', () => {
  const from = { address: 'ASC-Brokerage@leicester.gov.uk', name: 'ASC-Brokerage' };
  assert.ok(looksLikeBriefingEmail({ from, subject: 'URGENT - 1234567 LE4 1AB - ICRS', text: EMAIL_TEXT }));
  assert.ok(looksLikeBriefingEmail({ from, subject: '262403 - LE4 5BN', snippet: 'Dear Provider, Please find attached a package briefing' }));
  assert.ok(!looksLikeBriefingEmail({ from, subject: 'AWARDED - 1234567 LE4 1AB', text: EMAIL_TEXT }));
  assert.ok(!looksLikeBriefingEmail({ from, subject: 'Re: URGENT - 1234567 LE4 1AB', text: EMAIL_TEXT }));
  assert.ok(!looksLikeBriefingEmail({ from: { address: 'someone@example.com' }, subject: 'URGENT - 1234567 LE4 1AB', text: EMAIL_TEXT }));
});

test('reads the deadline, urgency and officer from the email', () => {
  const e = readBriefingEmail('URGENT - 1234567 LE4 1AB - ICRS', EMAIL_TEXT);
  assert.equal(e.urgency, 'URGENT');
  assert.equal(e.deadline, '04/12/26 13:00');
  assert.equal(e.officer, 'Alex');
  assert.equal(e.reference, '1234567');
  assert.equal(e.postcode, 'LE4 1AB');
  assert.equal(readBriefingEmail('x', 'Kind regards.\n\n\n\nSam Person\n\nCSB Assistant').officer, 'Sam');
  assert.equal(readBriefingEmail('x', 'Regards\n\nNutan\n\nASC Brokerage').officer, 'Nutan');
});

test('reads every call from the attachment', () => {
  const b = parseBriefingCells(briefingCells(ATTACHMENT_TEXT));
  assert.equal(b.reference, '1234567');
  assert.equal(b.postcode, 'LE4 1AB');
  assert.equal(b.carerGender, 'Female Worker');
  assert.equal(b.calls.length, 2);
  assert.deepEqual(b.calls[0], {
    n: 1,
    band: 'Morning call (7am to 10am)',
    window: '07:00 am to 10:00 am',
    visit: 'Morning visit',
    minutes: 45,
    carers: 2,
    days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  });
  assert.equal(b.calls[1].window, '11:30 am to 02:00 pm');
  assert.equal(b.calls[1].minutes, 210);
  assert.deepEqual(b.calls[1].days, ['Monday', 'Wednesday', 'Friday']);
  assert.deepEqual(b.warnings, []);
});

test('the attachment text comes out of a real RTF table in the shape the parser reads', async () => {
  const rtf = String.raw`{\rtf1\ansi{\fonttbl{\f0 Arial;}}
\trowd\cellx3000\cellx6000\intbl Social Care Reference:\cell\intbl 7654321\cell\row
\pard Day Support/Waking Night - Call 1\par
\trowd\cellx3000\cellx6000\intbl Requested time band:\cell\intbl Bedtime call (7pm to 10pm)\cell\row
\trowd\cellx3000\cellx6000\intbl Number of Carers:\cell\intbl 1\cell\row
\trowd\cellx3000\cellx6000\intbl Duration:\cell\intbl 00:30\cell\row
}`;
  const text = await extractText(Buffer.from(rtf), 'Package Briefing.rtf', 'application/msword');
  const b = parseBriefingCells(briefingCells(text));
  assert.equal(b.reference, '7654321');
  assert.equal(b.calls[0].window, '07:00 pm to 10:00 pm');
  assert.equal(b.calls[0].visit, 'Bedtime visit');
  assert.equal(b.calls[0].minutes, 30);
});

test('the offer follows the template, and never says ASAP', () => {
  const b: Briefing = { ...readBriefingEmail('URGENT - 1234567 LE4 1AB', EMAIL_TEXT), ...parseBriefingCells(briefingCells(ATTACHMENT_TEXT)) };
  const html = buildOfferHtml(b, { company: 'Wyville Home Care', startDate: '2026-12-07', startVisit: 'Morning visit', afterAssessment: false });
  const text = html.replace(/<div><br><\/div>/g, '\n').replace(/<\/div>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&');
  assert.match(text, /^Dear Alex,/);
  assert.match(text, /Care first ID: 1234567/);
  assert.match(text, /Post Code: LE4 1AB/);
  assert.match(text, /2 calls with 2 carer\./);
  assert.match(text, /Company Name: Wyville Home Care/);
  assert.match(text, /Call 1: 07:00 am to 10:00 am - 45 Mins \(daily\)/);
  assert.match(text, /Call 2: 11:30 am to 02:00 pm - 3 Hours 30 Mins \(Monday, Wednesday, Friday\)/);
  assert.match(text, /Two Female Carers will visit the person\./);
  assert.match(text, /Date POC can be commenced: 07\/12\/2026 Morning visit we can start the package of care\./);
  assert.match(html, /<b>Care first ID:<\/b>/, 'labels in bold');
  assert.doesNotMatch(text, /asap|immediately|straight away/i);

  const after = buildOfferHtml(b, { company: 'NDH Care', startDate: '2026-12-07', startVisit: null, afterAssessment: true });
  assert.match(after, /Available to start package from Monday 7th December following initial assessment\./);

  const noDate = buildOfferHtml(b, { company: 'NDH Care', startDate: null, startVisit: null, afterAssessment: false });
  assert.match(noDate, /background:#fff3a3">\[start date\]/, 'a missing start date is highlighted, not guessed');
});

test('small readers', () => {
  assert.equal(formatDuration(30), '30 Mins');
  assert.equal(formatDuration(60), '1 Hour');
  assert.equal(formatDuration(210), '3 Hours 30 Mins');
  assert.equal(timeWindow('call times available between 10:00 and 11:00'), '10:00 am to 11:00 am');
  assert.equal(timeWindow('Tea call (4pm to 6pm)'), '04:00 pm to 06:00 pm');
  assert.equal(companyFor({ email: 'j.patel@ndhcare.co.uk' }), 'NDH Care');
  assert.equal(companyFor({ email: 'j.patel@wyvillehomecare.com' }), 'Wyville Home Care');
});
