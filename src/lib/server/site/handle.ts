/** Handle grammar, with no dependencies so the EmDash site can share it. */
export const HANDLE_RE = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i;

/** A grammatical handle, lowercased; `handle.invalid` and junk → null. */
export const cleanHandle = (h: unknown): string | null =>
	typeof h === 'string' && h !== 'handle.invalid' && HANDLE_RE.test(h) ? h.toLowerCase() : null;
