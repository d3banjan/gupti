import { createHash } from "node:crypto";
import { findSensitive } from "./bisect.ts";
import { type Classifier, NullClassifier } from "./classifier.ts";
import type { Mapping } from "./mapping.ts";
import { checkKind, NAME_PATTERN } from "./names.ts";
import { DEFAULT_PATTERNS, findPatternValues, type Pattern } from "./patterns.ts";

/** What the model gets instead of a text the classifier flagged but could not pin down. */
export const WITHHELD = "⟨withheld by gupti: flagged as sensitive, value not located⟩";

export interface RedactorOptions {
	mapping: Mapping;
	classifier?: Classifier;
	patterns?: Pattern[];
	/** Kind used in names of values the classifier finds. */
	classifierKind?: string;
}

/**
 * redact(): values → names, in three steps: patterns, classifier, then every known value replaced at once.
 * restore(): names → values. restore(redact(x)) === x.
 */
export class Redactor {
	readonly mapping: Mapping;
	private readonly classifier: Classifier;
	private readonly patterns: Pattern[];
	private readonly classifierKind: string;
	/** Hashes of texts the classifier has already cleared, so re-sent history is not classified again. */
	private readonly cleared = new Set<string>();

	constructor(options: RedactorOptions) {
		this.mapping = options.mapping;
		this.classifier = options.classifier ?? new NullClassifier();
		this.patterns = options.patterns ?? DEFAULT_PATTERNS;
		this.classifierKind = options.classifierKind ?? "secret";
		for (const kind of [this.classifierKind, ...this.patterns.map((p) => p.kind)]) checkKind(kind);
	}

	async redact(text: string): Promise<string> {
		if (text.length === 0) return text;
		// Detection runs on the original text, before any known value is replaced, so a short known
		// value inside a longer secret (`0001` in a token) can't split it and hide it from a pattern or
		// the classifier. Known names in the text are blanked: detection never looks inside a name.
		const scanned = withoutNames(text, this.isName);
		const fromPatterns = findPatternValues(scanned, this.patterns);
		// A value holding ⟨ or ⟩ can't be given a name, so it can't be redacted: withhold the text.
		if (fromPatterns.some(({ value }) => !isNameable(value))) return WITHHELD;
		for (const { value, kind } of fromPatterns) this.mapping.assign(value, kind, "pattern");

		const key = createHash("sha256").update(text).digest("hex");
		if (!this.cleared.has(key)) {
			const { values: fromModel, resolved } = await findSensitive(scanned, this.classifier);
			const nameable = fromModel.filter(isNameable);
			for (const value of nameable) this.mapping.assign(value, this.classifierKind, "classifier");
			// Fail closed: a text the classifier flags but no pass could pin down, or whose value can't
			// be named, is withheld, and not cached, so it is classified again next time.
			if (!resolved || nameable.length < fromModel.length) return WITHHELD;
			this.cleared.add(key);
		}
		return this.replaceKnown(text);
	}

	restore(text: string): string {
		return text.replace(new RegExp(NAME_PATTERN.source, "g"), (name) => this.mapping.valueOf(name) ?? name);
	}

	/** True if any known value occurs in the text. */
	leaks(text: string): boolean {
		return this.mapping.values().some((v) => text.includes(v));
	}

	/** Only a name in the mapping is a name: a name-shaped span that isn't one is scanned like any text. */
	private readonly isName = (span: string): boolean => this.mapping.valueOf(span) !== undefined;

	/**
	 * Known values → names in one pass, only in the text between existing names, so a value that
	 * also occurs inside a name (`0001`, `key`) never rewrites that name. Longest values win.
	 */
	private replaceKnown(text: string): string {
		const values = this.mapping.values();
		if (values.length === 0) return text;
		const any = new RegExp(values.map(escapeRegExp).join("|"), "g");
		return splitByNames(text, this.isName)
			.map((part, i) => (i % 2 === 1 ? part : part.replace(any, (v) => this.mapping.nameOf(v) as string)))
			.join("");
	}
}

/** A value can be given a name only if it holds no ⟨ or ⟩. */
function isNameable(value: string): boolean {
	return !value.includes("⟨") && !value.includes("⟩");
}

/** Text pieces alternating gap, name, gap, …; names sit at odd indexes. */
function splitByNames(text: string, isName: (span: string) => boolean): string[] {
	const parts: string[] = [];
	let last = 0;
	for (const m of text.matchAll(new RegExp(NAME_PATTERN.source, "g"))) {
		if (!isName(m[0])) continue;
		parts.push(text.slice(last, m.index), m[0]);
		last = (m.index ?? 0) + m[0].length;
	}
	parts.push(text.slice(last));
	return parts;
}

/** The text with every known name blanked to `⟨⟩`, so detection never looks inside a name. */
function withoutNames(text: string, isName: (span: string) => boolean): string {
	return text.replace(new RegExp(NAME_PATTERN.source, "g"), (span) => (isName(span) ? "⟨⟩" : span));
}

function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
