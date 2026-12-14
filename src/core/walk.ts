/**
 * Apply a string transform to every string inside a message structure, except
 * structural fields (ids, roles, types, signatures, binary data) that must stay byte-exact.
 * Walking everything, instead of listing text fields, means a new field is redacted by default.
 */
const SKIP_KEYS = new Set([
	"role",
	"type",
	"id",
	"toolCallId",
	"toolName",
	"name",
	"api",
	"provider",
	"model",
	"responseModel",
	"responseId",
	"stopReason",
	"mimeType",
	"data",
	"textSignature",
	"thinkingSignature",
	"thoughtSignature",
	"namespace",
]);

type Transform = (s: string) => Promise<string> | string;

/** Tool arguments are free-form user data: every string inside them is transformed, whatever its key. */
const FREE_FORM_KEYS = new Set(["arguments", "input"]);

/**
 * With `freeForm`, the value itself is free-form data (such as a tool's arguments object), so
 * no key in it is treated as structural.
 */
export async function mapStrings<T>(value: T, fn: Transform, options: { freeForm?: boolean } = {}): Promise<T> {
	return (await visit(value, fn, !options.freeForm)) as T;
}

async function visit(value: unknown, fn: Transform, structural: boolean): Promise<unknown> {
	if (typeof value === "string") return fn(value);
	if (Array.isArray(value)) {
		const out: unknown[] = [];
		for (const item of value) out.push(await visit(item, fn, structural));
		return out;
	}
	if (value && typeof value === "object") {
		const entries: [string, unknown][] = [];
		for (const [key, inner] of Object.entries(value)) {
			if (structural && SKIP_KEYS.has(key)) entries.push([key, inner]);
			else entries.push([key, await visit(inner, fn, structural && !FREE_FORM_KEYS.has(key))]);
		}
		// fromEntries defines own properties, so a key such as `__proto__` is kept, not sent to a setter.
		return Object.fromEntries(entries);
	}
	return value;
}
