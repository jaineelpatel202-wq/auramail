import type { ActionTarget } from './mailApi';

/**
 * Mail being dragged from the list onto a folder, as Outlook allows.
 *
 * The browser's dataTransfer cannot be read during dragover (only on drop), and the folder needs to know during
 * dragover whether it can take the mail — a folder of another mailbox cannot. So the targets live here for the
 * length of the drag.
 */
export const MAIL_DRAG_TYPE = 'application/x-auramail-mail';

let current: ActionTarget[] | null = null;

export function setDraggedMail(targets: ActionTarget[] | null) {
  current = targets;
}

export function draggedMail(): ActionTarget[] | null {
  return current;
}
