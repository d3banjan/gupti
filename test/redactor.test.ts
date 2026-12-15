import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findPatternValues, Mapping, NAME_PATTERN, Redactor, WITHHELD } from "../src/index.ts";
import { fakeEmail, fakeGithubToken, fakePassphrase } from "./fixtures/secrets.ts";
import { StubClassifier } from "./fixtures/stub-classifier.ts";

describe("patterns", () => {
	test("a pattern that matches the empty string adds nothing", () => {
		expect(findPatternValues("xyz", [{ kind: "key", regex: /(?=x)/g }])).toEqual([]);
	});

	test("a custom pattern without the g flag works", () => {
		expect(findPatternValues("a secret-123 b secret-456", [{ kind: "key", regex: /secret-\d+/ }])).toEqual([
			{ value: "secret-123", kind: "key" },
			{ value: "secret-456", kind: "key" },
		]);
	});

	test("find synthetic token and email", () => {
		const text = `token ${fakeGithubToken()} mail ${fakeEmail()}`;
		const kinds = findPatternValues(text).map((f) => f.kind);
		expect(kinds).toEqual(["key", "email"]);
	});
});

describe("redactor", () => {
	test("a known value inside a classifier-only secret does not hide the secret from the classifier", async () => {
		const mapping = new Mapping();
		mapping.assign("company", "secret", "classifier");
		const secret = "company-long-passphrase-TESTONLY";
		const r = new Redactor({ mapping, classifier: new StubClassifier([secret]) });
		const x = `pass ${secret}`;
		const redacted = await r.redact(x);
		expect(redacted).not.toContain("long-passphrase");
		expect(r.restore(redacted)).toBe(x);
	});

	test("a name-shaped span that isn't a known name is scanned like any text", async () => {
		const known = new Mapping();
		known.assign("123456", "secret", "classifier");
		const byKnown = new Redactor({ mapping: known });
		const byModel = new Redactor({ mapping: new Mapping(), classifier: new StubClassifier(["123456"]) });
		const x = "pin ⟨redact.key.123456⟩";
		for (const r of [byKnown, byModel]) {
			const redacted = await r.redact(x);
			expect(redacted).not.toContain("123456");
			expect(r.restore(redacted)).toBe(x);
		}
	});

	test("a known value inside a token does not split it before patterns run", async () => {
		const mapping = new Mapping();
		mapping.assign("0001", "secret", "classifier");
		const r = new Redactor({ mapping });
		const token = fakeGithubToken().slice(0, 14) + "0001" + fakeGithubToken().slice(18);
		const x = `token ${token}`;
		const redacted = await r.redact(x);
		expect(redacted).toMatch(/^token ⟨redact\.key\.\d+⟩$/);
		expect(r.restore(redacted)).toBe(x);
	});

	test.each([["0001"], ["redact"], ["key"]])("a value %s that occurs inside a name does not corrupt names", async (value) => {
		const r = new Redactor({ mapping: new Mapping(), classifier: new StubClassifier([value]) });
		const x = `token ${fakeGithubToken()} and ${value}`;
		const redacted = await r.redact(x);
		expect(redacted).not.toContain(fakeGithubToken());
		expect(r.restore(redacted)).toBe(x);
		expect(r.restore(await r.redact(redacted))).toBe(x);
	});

	test("a pattern match that cannot be named is withheld, not passed through", async () => {
		const r = new Redactor({ mapping: new Mapping(), patterns: [{ kind: "key", regex: /pa⟨ss-\d+/g }] });
		expect(await r.redact("my pa⟨ss-42 here")).toBe(WITHHELD);
		expect(await r.redact("my pa⟨ss-42 here")).toBe(WITHHELD);
	});

	test("a detected value that cannot be named is withheld, not passed through", async () => {
		const stub = new StubClassifier(["pa⟨ss"]);
		const r = new Redactor({ mapping: new Mapping(), classifier: stub });
		expect(await r.redact("my pa⟨ss here")).toBe(WITHHELD);
		expect(await r.redact("my pa⟨ss here")).toBe(WITHHELD);
	});

	test("text the classifier flagged but could not pin down is withheld from the model", async () => {
		const stubborn = { contains: async (t: string) => t.includes("hidden"), extract: async () => [] };
		const r = new Redactor({ mapping: new Mapping(), classifier: stubborn });
		expect(await r.redact("a hidden thing")).toBe(WITHHELD);
	});

	test("text the classifier flagged but could not pin down is classified again next time", async () => {
		let extractable = false;
		const flaky = { contains: async (t: string) => t.includes("hidden"), extract: async () => (extractable ? ["hidden"] : []) };
		const r = new Redactor({ mapping: new Mapping(), classifier: flaky });
		expect(await r.redact("a hidden thing")).toBe(WITHHELD);
		extractable = true;
		expect(await r.redact("a hidden thing")).toBe("a ⟨redact.secret.0001⟩ thing");
	});

	test("redact then restore is the identity, and nothing leaks", async () => {
		const secrets = [fakeGithubToken(), fakeEmail(), fakePassphrase()];
		const redactor = new Redactor({ mapping: new Mapping(), classifier: new StubClassifier([fakePassphrase()]) });
		const text = `gh ${secrets[0]}\nmail ${secrets[1]}\n\npass ${secrets[2]}`;
		const redacted = await redactor.redact(text);
		for (const s of secrets) expect(redacted).not.toContain(s);
		expect(redactor.leaks(redacted)).toBe(false);
		expect(redactor.restore(redacted)).toBe(text);
	});

	test("re-sent text is not classified again", async () => {
		const stub = new StubClassifier([fakePassphrase()]);
		const redactor = new Redactor({ mapping: new Mapping(), classifier: stub });
		const text = `pass ${fakePassphrase()}`;
		const once = await redactor.redact(text);
		const calls = stub.containsCalls;
		expect(await redactor.redact(text)).toBe(once);
		expect(stub.containsCalls).toBe(calls);
	});

	test("unknown names are left alone by restore", () => {
		const redactor = new Redactor({ mapping: new Mapping() });
		expect(redactor.restore("⟨redact.key.0042⟩")).toBe("⟨redact.key.0042⟩");
	});

	test("a name past 9999 is restored", () => {
		const r = new Redactor({ mapping: new Mapping() });
		let name = "";
		for (let i = 1; i <= 10_000; i++) name = r.mapping.assign(`value-${i}`, "key", "pattern");
		expect(name).toMatch(new RegExp(NAME_PATTERN.source));
		expect(r.restore(`use ${name}`)).toBe("use value-10000");
	});

	test("a redactor with an invalid kind fails at construction", () => {
		const mapping = new Mapping();
		expect(() => new Redactor({ mapping, classifierKind: "my_secret" })).toThrow(/kind/);
		expect(() => new Redactor({ mapping, patterns: [{ kind: "Token", regex: /x/g }] })).toThrow(/kind/);
	});

	test("a value another instance added is redacted as a known value", async () => {
		const path = join(mkdtempSync(join(tmpdir(), "gupti-")), "mapping.json");
		const a = new Mapping(path);
		const b = new Redactor({ mapping: new Mapping(path) });
		const name = a.assign("only-a-model-would-find-this", "secret", "classifier");
		expect(await b.redact("say only-a-model-would-find-this")).toBe(`say ${name}`);
	});
});
