import { Fragment, type ReactNode } from 'react';
import { BellOff, Flag, FolderInput, Forward, MailOpen, ShieldAlert, Tag, Trash2, type LucideIcon } from 'lucide-react';
import type { Account, FilterAction, FilterCondition, FilterField, FilterOperator, Folder, MailCategory, MailFilter } from '@shared/types';
import { CATEGORY_META } from '@/lib/utils';
import { folderDisplayPath } from './FolderTree';

export const FIELDS: { value: FilterField; label: string; placeholder: string; bool?: boolean }[] = [
  { value: 'from', label: 'Sender', placeholder: 'name@company.com or a name' },
  { value: 'sender_domain', label: 'Sender domain', placeholder: 'acme-corp.com' },
  { value: 'to', label: 'To', placeholder: 'team@company.com' },
  { value: 'cc', label: 'Cc', placeholder: 'manager@company.com' },
  { value: 'any_recipient', label: 'Any recipient', placeholder: 'list@company.com' },
  { value: 'subject', label: 'Subject', placeholder: 'Invoice' },
  { value: 'body', label: 'Body', placeholder: 'unsubscribe' },
  { value: 'has_attachment', label: 'Has attachment', placeholder: '', bool: true },
];

export const FIELD_LABEL = Object.fromEntries(FIELDS.map((f) => [f.value, f.label])) as Record<FilterField, string>;

export const TEXT_OPERATORS: { value: FilterOperator; label: string }[] = [
  { value: 'contains', label: 'contains' },
  { value: 'not_contains', label: 'doesn’t contain' },
  { value: 'equals', label: 'is exactly' },
  { value: 'starts_with', label: 'starts with' },
  { value: 'ends_with', label: 'ends with' },
  { value: 'matches_regex', label: 'matches pattern (regex)' },
];

export const BOOL_OPERATORS: { value: FilterOperator; label: string }[] = [
  { value: 'is_true', label: 'yes' },
  { value: 'is_false', label: 'no' },
];

export const OPERATOR_LABEL: Record<FilterOperator, string> = {
  contains: 'contains',
  not_contains: 'doesn’t contain',
  equals: 'is',
  starts_with: 'starts with',
  ends_with: 'ends with',
  matches_regex: 'matches',
  is_true: 'yes',
  is_false: 'no',
};

export const ACTIONS: { type: FilterAction['type']; label: string; icon: LucideIcon }[] = [
  { type: 'move', label: 'Move to folder', icon: FolderInput },
  { type: 'mark_read', label: 'Mark as read', icon: MailOpen },
  { type: 'flag', label: 'Flag', icon: Flag },
  { type: 'categorize', label: 'Set category', icon: Tag },
  { type: 'mark_spam', label: 'Mark as spam', icon: ShieldAlert },
  { type: 'trash', label: 'Move to Trash', icon: Trash2 },
  { type: 'no_notify', label: 'Don’t notify me', icon: BellOff },
  { type: 'forward', label: 'Forward to (divert)', icon: Forward },
];

export const CATEGORIES = Object.keys(CATEGORY_META) as MailCategory[];

export function isBoolField(field: FilterField) {
  return field === 'has_attachment';
}

export function conditionText(c: FilterCondition): string {
  if (isBoolField(c.field)) return c.operator === 'is_false' ? 'has no attachment' : 'has an attachment';
  return `${FIELD_LABEL[c.field]} ${OPERATOR_LABEL[c.operator]} “${c.value}”`;
}

export function autoFilterName(conditions: FilterCondition[]): string {
  const first = conditions[0];
  if (!first) return 'New filter';
  const base = isBoolField(first.field) ? (first.operator === 'is_false' ? 'No attachment' : 'Has attachment') : `${FIELD_LABEL[first.field]} ${OPERATOR_LABEL[first.operator]} ${first.value}`;
  const more = conditions.length > 1 ? ` +${conditions.length - 1}` : '';
  return (base.length > 56 ? `${base.slice(0, 55)}…` : base) + more;
}

const Em = ({ children }: { children: ReactNode }) => <span className="font-semibold text-fg">{children}</span>;

/** “If sender contains acme-corp.com → Move to Clients / Acme (alex@…) · Mark as read” */
export function FilterSentence({ filter, folders, accounts }: { filter: Pick<MailFilter, 'accountId' | 'matchType' | 'conditions' | 'actions' | 'stopProcessing'>; folders: Folder[]; accounts: Account[] }) {
  const joiner = filter.matchType === 'all' ? ' and ' : ' or ';
  const actionNodes = filter.actions.map((a, i) => {
    let node: ReactNode;
    switch (a.type) {
      case 'move': {
        const folder = folders.find((f) => f.id === a.folderId);
        const acct = folder && !filter.accountId ? accounts.find((x) => x.id === folder.accountId) : null;
        node = folder ? (
          <>
            Move to <Em>{folderDisplayPath(folder)}</Em>
            {acct && <span className="text-fg-3"> ({acct.email})</span>}
          </>
        ) : (
          <>
            Move to <span className="text-danger">a missing folder</span>
          </>
        );
        break;
      }
      case 'forward':
        node = (
          <>
            Forward to <Em>{a.to || 'an address'}</Em>
          </>
        );
        break;
      case 'categorize':
        node = (
          <>
            Categorize as <Em>{CATEGORY_META[a.category]?.label ?? a.category}</Em>
          </>
        );
        break;
      default:
        node = ACTIONS.find((x) => x.type === a.type)?.label ?? a.type;
    }
    return (
      <Fragment key={i}>
        {i > 0 && <span className="text-fg-3"> · </span>}
        {node}
      </Fragment>
    );
  });

  return (
    <span className="text-[0.8125rem] leading-relaxed text-fg-2">
      If{' '}
      {filter.conditions.map((c, i) => (
        <Fragment key={i}>
          {i > 0 && joiner}
          {isBoolField(c.field) ? (
            <Em>{conditionText(c)}</Em>
          ) : (
            <>
              {FIELD_LABEL[c.field].toLowerCase()} {OPERATOR_LABEL[c.operator]} <Em>{c.value}</Em>
            </>
          )}
        </Fragment>
      ))}
      <span className="px-1 text-fg-3">→</span>
      {actionNodes}
      {filter.stopProcessing && <span className="text-fg-3"> · then stop</span>}
    </span>
  );
}
