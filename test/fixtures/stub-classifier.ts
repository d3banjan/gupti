import type { Classifier } from "../../src/index.ts";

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
