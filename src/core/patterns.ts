/**
 * Deterministic detectors: cheap, high precision, run before any model.
 * Each match is a value to redact, with the kind used in its variable name.
 */
export interface Pattern {
	kind: string;
	regex: RegExp;
}

export const DEFAULT_PATTERNS: Pattern[] = [
	{ kind: "key", regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
	{ kind: "key", regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/g },
	{ kind: "key", regex: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/g },
	{ kind: "key", regex: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g },
	{ kind: "key", regex: /\bAKIA[0-9A-Z]{16}\b/g },
	{ kind: "key", regex: /\bxox[abpr]-[A-Za-z0-9-]{10,}\b/g },
	{ kind: "email", regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
	{ kind: "ip", regex: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g },
];

export function findPatternValues(text: string, patterns: Pattern[] = DEFAULT_PATTERNS): { value: string; kind: string }[] {
	const found: { value: string; kind: string }[] = [];
	const seen = new Set<string>();
	for (const { kind, regex } of patterns) {
		const flags = regex.flags.includes("g") ? regex.flags : `${regex.flags}g`;
		for (const match of text.matchAll(new RegExp(regex.source, flags))) {
			const value = match[0];
			if (value.length === 0 || seen.has(value)) continue;
			seen.add(value);
			found.push({ value, kind });
		}
	}
	return found;
}
