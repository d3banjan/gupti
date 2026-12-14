/**
 * A classifier answers two questions about a piece of text:
 * - contains: does it still hold a sensitive value?
 * - extract: which exact substrings are the sensitive values?
 * The real one is a local model (Bonsai); tests use StubClassifier.
 */
export interface Classifier {
	contains(text: string): Promise<boolean>;
	extract(text: string): Promise<string[]>;
}

/** Finds nothing. Used when no model is configured: mapping and patterns still apply. */
export class NullClassifier implements Classifier {
	async contains(): Promise<boolean> {
		return false;
	}
	async extract(): Promise<string[]> {
		return [];
	}
}

/**
 * Deterministic stand-in for the model: knows a fixed list of secrets and counts its calls.
 * Plumbing tests use it so they check hooks and bookkeeping, not model quality.
 */
export class StubClassifier implements Classifier {
	containsCalls = 0;
	extractCalls = 0;

	constructor(private readonly secrets: string[]) {}

	async contains(text: string): Promise<boolean> {
		this.containsCalls++;
		return this.secrets.some((s) => text.includes(s));
	}

	async extract(text: string): Promise<string[]> {
		this.extractCalls++;
		return this.secrets.filter((s) => text.includes(s));
	}
}
