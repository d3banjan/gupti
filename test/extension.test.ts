import { describe, expect, test } from "bun:test";
import { Mapping, Redactor, restoreToolInput } from "../src/index.ts";

describe("tool input restore", () => {
	test("restores every argument, including ones named like structural keys", async () => {
		const r = new Redactor({ mapping: new Mapping() });
		const name = r.mapping.assign("value-one", "key", "pattern");
		const input = { name, id: name, type: name, nested: { role: name }, list: [name] };
		expect(await restoreToolInput(r, input)).toEqual({
			name: "value-one",
			id: "value-one",
			type: "value-one",
			nested: { role: "value-one" },
			list: ["value-one"],
		});
	});
});

describe("tool input restore, odd keys", () => {
	test("an own __proto__ argument is kept and restored", async () => {
		const r = new Redactor({ mapping: new Mapping() });
		const name = r.mapping.assign("value-one", "key", "pattern");
		const input = JSON.parse(`{"__proto__": "${name}"}`);
		const out = await restoreToolInput(r, input);
		expect(Object.hasOwn(out, "__proto__")).toBe(true);
		expect(out.__proto__).toBe("value-one");
	});
});
