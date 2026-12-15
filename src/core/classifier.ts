/**
 * A classifier answers two questions about a piece of text:
 * - contains: does it still hold a sensitive value?
 * - extract: which exact substrings are the sensitive values?
 * The real one is a local model (Bonsai); tests use the stub in test/fixtures.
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
