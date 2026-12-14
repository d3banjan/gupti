import type { Classifier } from "./classifier.ts";

/**
 * Natural boundaries, coarsest first: blank lines, lines, then whitespace.
 * A segment is split at the first level that gives it two or more parts.
 */
const LEVELS: RegExp[] = [/\n[ \t]*\n/g, /\n/g, /\s+/g];

interface Span {
	start: number;
	end: number;
}

function partsAt(text: string, span: Span, level: number): Span[] {
	const slice = text.slice(span.start, span.end);
	const parts: Span[] = [];
	let cursor = 0;
	for (const m of slice.matchAll(new RegExp(LEVELS[level].source, "g"))) {
		const idx = m.index ?? 0;
		if (idx > cursor) parts.push({ start: span.start + cursor, end: span.start + idx });
		cursor = idx + m[0].length;
	}
	if (cursor < slice.length) parts.push({ start: span.start + cursor, end: span.end });
	return parts;
}

/**
 * Classify the whole text, then narrow down by binary search over natural boundaries
 * until only the parts holding sensitive values are left, and extract them there.
 *
 * If neither half of a sensitive segment is sensitive on its own (the value needs its
 * context, or straddles the split), the segment itself is the leaf.
 * A value can straddle a split while another value makes one half a hit, so after each pass
 * the values found so far are masked and the rest of the text is checked again; another pass
 * runs while it still holds something and the last pass found something new.
 * Extracted values are kept only if they occur verbatim in the text.
 *
 * `resolved` is true when the classifier calls the text clear once the values are masked,
 * and false when it still holds something no pass could pin down.
 */
export async function findSensitive(
	text: string,
	classifier: Classifier,
): Promise<{ values: string[]; resolved: boolean }> {
	const found = new Set<string>();
	let current = text;

	while (await classifier.contains(current)) {
		const before = found.size;
		await pass(current, classifier, (value) => {
			if (text.includes(value)) found.add(value);
		});
		if (found.size === before) return { values: [...found], resolved: false };
		current = mask(text, found);
	}
	return { values: [...found], resolved: true };
}

/** The text with every found value replaced by an empty name, longest values first. */
function mask(text: string, found: Set<string>): string {
	let out = text;
	for (const value of [...found].sort((a, b) => b.length - a.length)) out = out.split(value).join("⟨⟩");
	return out;
}

/** One binary-search pass over a text the classifier has already called sensitive. */
async function pass(text: string, classifier: Classifier, add: (value: string) => void): Promise<void> {
	async function leaf(span: Span): Promise<void> {
		const slice = text.slice(span.start, span.end);
		for (const value of await classifier.extract(slice)) {
			if (value.length > 0 && slice.includes(value) && !value.includes("⟨⟩")) add(value);
		}
	}

	async function search(parts: Span[], level: number): Promise<void> {
		const span = { start: parts[0].start, end: parts[parts.length - 1].end };
		if (parts.length === 1) {
			for (let next = level + 1; next < LEVELS.length; next++) {
				const sub = partsAt(text, span, next);
				if (sub.length > 1) return descend(sub, next, span);
			}
			return leaf(span);
		}
		return descend(parts, level, span);
	}

	async function descend(parts: Span[], level: number, span: Span): Promise<void> {
		const mid = Math.ceil(parts.length / 2);
		const halves = [parts.slice(0, mid), parts.slice(mid)];
		let hit = false;
		for (const half of halves) {
			const halfText = text.slice(half[0].start, half[half.length - 1].end);
			if (await classifier.contains(halfText)) {
				hit = true;
				await search(half, level);
			}
		}
		if (!hit) await leaf(span);
	}

	await search([{ start: 0, end: text.length }], -1);
}
