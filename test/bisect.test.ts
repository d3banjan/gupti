import { describe, expect, test } from "bun:test";
import { findSensitive } from "../src/index.ts";
import { fakePassphrase } from "./fixtures/secrets.ts";
import { StubClassifier } from "./fixtures/stub-classifier.ts";

describe("bisect", () => {
	test("finds a value deep in a long text with few calls", async () => {
		const secret = fakePassphrase();
		const lines = Array.from({ length: 64 }, (_, i) => `line ${i} nothing to see`);
		lines[41] = `export PASS=${secret}`;
		const stub = new StubClassifier([secret]);
		expect((await findSensitive(lines.join("\n"), stub)).values).toEqual([secret]);
		// one whole-text check plus about two per level of a 64-way binary search
		expect(stub.containsCalls).toBeLessThanOrEqual(1 + 2 * 6 + 2 * 2);
	});

	test("nothing sensitive costs one call", async () => {
		const stub = new StubClassifier([fakePassphrase()]);
		expect(await findSensitive("a\nb\nc", stub)).toEqual({ values: [], resolved: true });
		expect(stub.containsCalls).toBe(1);
		expect(stub.extractCalls).toBe(0);
	});

	test("a value split across a boundary falls back to the parent segment", async () => {
		const secret = "two words";
		const stub = new StubClassifier([secret]);
		expect((await findSensitive("before\ntwo words\nafter", stub)).values).toEqual([secret]);
	});

	test("a value split across a boundary is found even when the other halves hold values too", async () => {
		const stub = new StubClassifier(["multi\nline", "alpha", "omega"]);
		const { values: found } = await findSensitive("alpha\nmulti\nline\nomega", stub);
		expect(found.sort()).toEqual(["alpha", "multi\nline", "omega"]);
	});

	test("extracted values must occur verbatim", async () => {
		const liar = { contains: async () => true, extract: async () => ["not in the text"] };
		expect(await findSensitive("hello", liar)).toEqual({ values: [], resolved: false });
	});
});
