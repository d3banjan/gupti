/** Variable names look like ⟨redact.key.0001⟩: a kind and a per-kind counter. */
export const NAME_PATTERN = /⟨redact\.([a-z][a-z0-9-]*)\.(\d{4,})⟩/g;

/** A kind is lowercase letters, digits and hyphens, starting with a letter, so NAME_PATTERN can match it. */
export const KIND_PATTERN = /^[a-z][a-z0-9-]*$/;

export function checkKind(kind: string): void {
	if (!KIND_PATTERN.test(kind)) throw new Error(`gupti: invalid kind "${kind}" (use lowercase letters, digits and hyphens)`);
}

export function formatName(kind: string, n: number): string {
	checkKind(kind);
	return `⟨redact.${kind}.${String(n).padStart(4, "0")}⟩`;
}
