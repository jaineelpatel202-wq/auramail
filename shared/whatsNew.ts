/**
 * "What's new" — the features a release brought, shown once per release in a popup that the user closes with
 * "I understand". Each user's acknowledgement is stored with their settings, so it follows them across the web app
 * and the Android app.
 *
 * To announce a new release, put it at the top of RELEASES with a new id. Only the newest release is shown; a user
 * who acknowledged an older one sees the new one once.
 */

export interface WhatsNewItem {
  title: string;
  body: string;
  /** an example the user can type, shown in a code-like chip */
  example?: string;
}

export interface WhatsNewRelease {
  /** Stable id, recorded when the user presses "I understand" */
  id: string;
  /** ISO date the release went live */
  date: string;
  title: string;
  items: WhatsNewItem[];
}

export const RELEASES: readonly WhatsNewRelease[] = [
  {
    id: '2026-12-04-ai-calendar',
    date: '2026-12-04',
    title: 'New in AuraMail',
    items: [
      {
        title: 'Ask the AI to add an appointment to your calendar',
        body: 'Open the email, then type it in AI assist (or in Ask AI). AuraMail reads the date, time and place from the email and adds it. Everything runs on AuraMail’s own server; nothing is sent to a cloud AI.',
        example: 'Add this appointment to my calendar',
      },
      {
        title: 'More than one reminder',
        body: 'Say when you want to be reminded and AuraMail sets each alert. “Twice, one day before” gives you a reminder a day before and another an hour before. The alerts reach Apple Calendar and your Android phone’s calendar.',
        example: 'Remind me twice, one day before',
      },
      {
        title: 'Appointments from email go in by themselves',
        body: 'Appointments written in ordinary emails are added to the calendar automatically, and the calendar syncs to your Mac and phone (Calendar → Sync to my calendar).',
      },
      {
        title: 'Phone numbers from signatures',
        body: 'Numbers in a sender’s signature are saved to their contact, with a “Save to contact” chip in the reading pane.',
      },
    ],
  },
];

export const CURRENT_RELEASE: WhatsNewRelease | null = RELEASES[0] ?? null;

export interface WhatsNewResponse {
  release: WhatsNewRelease | null;
  /** true once this user pressed "I understand" for that release */
  acknowledged: boolean;
}
