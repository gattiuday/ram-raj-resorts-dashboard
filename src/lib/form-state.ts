/**
 * Returned by form server actions used with React's useActionState.
 * On a validation problem the action returns a plain-language `error` plus
 * every string field the staff member typed (`values`), so the form can show
 * the message without losing their work. Success never returns: the action
 * redirects.
 */
export type FormState = { error?: string; values?: Record<string, string> };
