import {
  Ban,
  Bell,
  CalendarOff,
  FileText,
  UsersRound,
  Zap,
  CalendarSync,
  Database,
  ListFilter,
  LockKeyhole,
  MailOpen,
  Mails,
  Palette,
  Send,
  ShieldAlert,
  Signature,
  Sparkles,
  UserRound,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { SettingsSection } from '@/lib/stores';

export type SettingsGroupId = 'account' | 'mail' | 'personalize' | 'intelligence' | 'connections' | 'security' | 'admin';

export interface SectionMeta {
  id: SettingsSection;
  label: string;
  /** Shown under the section title */
  description: string;
  icon: LucideIcon;
  /** Two-stop gradient for the macOS-style icon tile (white glyph on top) */
  tint: [string, string];
  group: SettingsGroupId;
  /** Extra words matched by the sidebar search */
  keywords: string;
  adminOnly?: boolean;
}

export const GROUP_LABELS: Record<SettingsGroupId, string> = {
  account: 'Account',
  mail: 'Mail',
  personalize: 'Personalize',
  intelligence: 'Intelligence',
  connections: 'Connections',
  security: 'Security',
  admin: 'Administration',
};

export const SECTIONS: SectionMeta[] = [
  {
    id: 'profile',
    label: 'Profile & password',
    description: 'Your name, sign-in email and password.',
    icon: UserRound,
    tint: ['#9ca3af', '#6b7280'],
    group: 'account',
    keywords: 'name email password change role login security account me',
  },
  {
    id: 'accounts',
    label: 'Linked accounts',
    description: 'Connect IMAP/SMTP mailboxes, check their connection and browse their folder structure.',
    icon: Mails,
    tint: ['#4aa3ff', '#0a6cff'],
    group: 'mail',
    keywords: 'imap smtp gmail outlook yahoo icloud add account mailbox folders sync server host port password app password test connection',
  },
  {
    id: 'signatures',
    label: 'Signatures',
    description: 'Create multiple signatures per account — write them visually or paste raw HTML.',
    icon: Signature,
    tint: ['#ffb340', '#ff8a00'],
    group: 'mail',
    keywords: 'signature html sign off footer default reply',
  },
  {
    id: 'filters',
    label: 'Automated filters',
    description: 'Rules that sort new mail automatically while it syncs — e.g. “if the sender is X, move it to folder Y”.',
    icon: ListFilter,
    tint: ['#8583ff', '#5856d6'],
    group: 'mail',
    keywords: 'rules filter move folder sender automatic sort label category',
  },
  {
    id: 'reading',
    label: 'Reading',
    description: 'How messages behave when you open and read them.',
    icon: MailOpen,
    tint: ['#4fd1e5', '#0fa3b8'],
    group: 'mail',
    keywords: 'mark as read open unread conversation thread remote images privacy follow-up body paper',
  },
  {
    id: 'sending',
    label: 'Sending',
    description: 'Undo send, default account and reply behaviour.',
    icon: Send,
    tint: ['#5ad97a', '#27a148'],
    group: 'mail',
    keywords: 'undo send delay reply all default account from encrypt compose',
  },
  {
    id: 'autoreply',
    label: 'Automatic replies',
    description: 'Out of office: answer new email automatically while you are away.',
    icon: CalendarOff,
    tint: ['#ffb86b', '#f97316'],
    group: 'mail',
    keywords: 'out of office ooo vacation holiday away automatic reply auto reply responder',
  },
  {
    id: 'templates',
    label: 'Templates',
    description: 'Reusable emails you can insert from the composer.',
    icon: FileText,
    tint: ['#7dd3fc', '#0284c7'],
    group: 'mail',
    keywords: 'templates my templates quick parts canned responses snippets',
  },
  {
    id: 'quicksteps',
    label: 'Quick steps',
    description: 'One-click actions that do several things at once, like “move to Clients and mark read”.',
    icon: Zap,
    tint: ['#fcd34d', '#eab308'],
    group: 'mail',
    keywords: 'quick steps actions automate one click macro',
  },
  {
    id: 'groups',
    label: 'Contact groups',
    description: 'Named lists of people you email together.',
    icon: UsersRound,
    tint: ['#86efac', '#16a34a'],
    group: 'mail',
    keywords: 'contact groups distribution list lists team people recipients',
  },
  {
    id: 'blocked',
    label: 'Blocked senders',
    description: 'Send email from certain people or domains straight to Junk, and choose where phishing reports go.',
    icon: Ban,
    tint: ['#fca5a5', '#dc2626'],
    group: 'mail',
    keywords: 'block blocked senders safe junk phishing report domain',
  },
  {
    id: 'appearance',
    label: 'Theme & colors',
    description: 'Make AuraMail yours — brand, light or dark, accent color, glass and text size.',
    icon: Palette,
    tint: ['#ff7ab8', '#b04fe0'],
    group: 'personalize',
    keywords: 'brand logo halo obsidian fold classic theme dark light mode color accent backdrop glass density compact font size motion appearance',
  },
  {
    id: 'notifications',
    label: 'Notifications',
    description: 'Choose when and how AuraMail lets you know about new mail.',
    icon: Bell,
    tint: ['#ff6b6b', '#ff3b30'],
    group: 'personalize',
    keywords: 'notifications push browser sound alert preview calendar',
  },
  {
    id: 'ai',
    label: 'Private AI',
    description: 'Local-only AI for drafting, suggestions and summaries. Your mail never leaves your machines.',
    icon: Sparkles,
    tint: ['#b794ff', '#7c3aed'],
    group: 'intelligence',
    keywords: 'ai auraai aura gemma gemini embeddinggemma memory notes lessons learn ollama llm model local private assistant writing suggestions tone cache lm studio openai',
  },
  {
    id: 'spam',
    label: 'Spam protection',
    description: 'Keep junk out of your inbox with an on-device classifier.',
    icon: ShieldAlert,
    tint: ['#ffc53d', '#ff9500'],
    group: 'intelligence',
    keywords: 'spam junk phishing filter sensitivity',
  },
  {
    id: 'integrations',
    label: 'Calendar & cloud',
    description: 'Connect Google, Microsoft and Dropbox for calendar events and cloud attachments.',
    icon: CalendarSync,
    tint: ['#5ac8fa', '#0a84ff'],
    group: 'connections',
    keywords: 'google calendar drive microsoft outlook onedrive dropbox oauth integrations cloud storage',
  },
  {
    id: 'security',
    label: 'Encryption',
    description: 'End-to-end encryption with OpenPGP, on top of AES-256 encryption at rest.',
    icon: LockKeyhole,
    tint: ['#8e8e93', '#48484a'],
    group: 'security',
    keywords: 'pgp openpgp gpg encryption keys public private e2e end-to-end sign security fingerprint',
  },
  {
    id: 'users',
    label: 'Users',
    description: 'Create sign-in details for other people. Every user gets fully separate, encrypted data.',
    icon: Users,
    tint: ['#6aa5ff', '#3a6fd8'],
    group: 'admin',
    keywords: 'users admin create login people team role disable reset password',
    adminOnly: true,
  },
  {
    id: 'data',
    label: 'Data management',
    description: 'Flush stored data so you can start fresh with your own configuration.',
    icon: Database,
    tint: ['#ff8595', '#e11d48'],
    group: 'admin',
    keywords: 'flush delete reset clear data cache wipe start over',
  },
];

export const SECTION_BY_ID = Object.fromEntries(SECTIONS.map((s) => [s.id, s])) as Record<SettingsSection, SectionMeta>;
