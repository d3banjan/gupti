import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Mapping } from "../src/index.ts";

describe("mapping", () => {
	test("a temp path planted as a symlink is not followed: the mapping is never written through it", () => {
		const dir = mkdtempSync(join(tmpdir(), "gupti-"));
		const path = join(dir, "mapping.json");
		const target = join(dir, "elsewhere.txt");
		writeFileSync(target, "");
		symlinkSync(target, `${path}.tmp-${process.pid}`);
		expect(() => new Mapping(path).assign("value-one", "key", "pattern")).toThrow("delete that file");
		expect(readFileSync(target, "utf8")).toBe("");
	});

	test("an empty value is refused, whether assigned or found in the file", () => {
		expect(() => new Mapping().assign("", "key", "pattern")).toThrow("empty");
		const path = join(mkdtempSync(join(tmpdir(), "gupti-")), "mapping.json");
		const entry = { name: "⟨redact.key.0001⟩", value: "", kind: "key", source: "pattern" };
		writeFileSync(path, JSON.stringify({ version: 1, entries: [entry] }), { mode: 0o600 });
		expect(() => new Mapping(path).values()).toThrow("remove the entry for ⟨redact.key.0001⟩");
	});

	test("a lock left behind is never taken over: assign fails closed and names the lock", () => {
		const path = join(mkdtempSync(join(tmpdir(), "gupti-")), "mapping.json");
		writeFileSync(`${path}.lock`, "");
		const old = new Date(Date.now() - 3_600_000);
		utimesSync(`${path}.lock`, old, old);
		expect(() => new Mapping(path).assign("value-a", "key", "pattern")).toThrow(`${path}.lock`);
		expect(existsSync(`${path}.lock`)).toBe(true);
	});

	test("two instances on one file do not lose or reuse each other's names", () => {
		const path = join(mkdtempSync(join(tmpdir(), "gupti-")), "mapping.json");
		const a = new Mapping(path);
		const b = new Mapping(path);
		const fromA = a.assign("value-a", "key", "pattern");
		const fromB = b.assign("value-b", "key", "pattern");
		expect(fromA).toBe("⟨redact.key.0001⟩");
		expect(fromB).toBe("⟨redact.key.0002⟩");
		expect(b.valueOf(fromA)).toBe("value-a");
		expect(a.assign("value-b", "key", "pattern")).toBe(fromB);
		const c = new Mapping(path);
		expect([c.nameOf("value-a"), c.nameOf("value-b")]).toEqual([fromA, fromB]);
	});

	test("loading an existing file tightens it to mode 600", () => {
		const path = join(mkdtempSync(join(tmpdir(), "gupti-")), "mapping.json");
		writeFileSync(path, JSON.stringify({ version: 1, entries: [] }), { mode: 0o644 });
		new Mapping(path);
		expect(statSync(path).mode & 0o777).toBe(0o600);
	});

	test("one value, one name, stable across reloads, file is mode 600", () => {
		const path = join(mkdtempSync(join(tmpdir(), "gupti-")), "nested", "mapping.json");
		const a = new Mapping(path);
		const first = a.assign("value-one", "key", "pattern");
		expect(first).toBe("⟨redact.key.0001⟩");
		expect(a.assign("value-one", "key", "pattern")).toBe(first);
		expect(a.assign("value-two", "key", "pattern")).toBe("⟨redact.key.0002⟩");
		expect(statSync(path).mode & 0o777).toBe(0o600);

		const b = new Mapping(path);
		expect(b.nameOf("value-one")).toBe(first);
		expect(b.assign("value-three", "key", "human")).toBe("⟨redact.key.0003⟩");
	});

	test("a kind the name pattern cannot match is refused", () => {
		const m = new Mapping();
		for (const kind of ["api_key", "Key", "1key", ""]) {
			expect(() => m.assign(`value-${kind}`, kind, "pattern")).toThrow(/kind/);
		}
		expect(m.assign("value-ok", "api-key2", "pattern")).toBe("⟨redact.api-key2.0001⟩");
	});

	test("names keep counting past 9999, also after a reload", () => {
		const m = new Mapping();
		let name = "";
		for (let i = 1; i <= 10_000; i++) name = m.assign(`value-${i}`, "key", "pattern");
		expect(name).toBe("⟨redact.key.10000⟩");
		expect(m.valueOf(name)).toBe("value-10000");

		const path = join(mkdtempSync(join(tmpdir(), "gupti-")), "mapping.json");
		const entries = [{ name: "⟨redact.key.10000⟩", value: "value-10000", kind: "key", source: "pattern" }];
		writeFileSync(path, JSON.stringify({ version: 1, entries }));
		expect(new Mapping(path).assign("value-10001", "key", "pattern")).toBe("⟨redact.key.10001⟩");
	});
});
