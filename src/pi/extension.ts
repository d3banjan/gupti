import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { mentionsMapping } from "../core/guard.ts";
import type { ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Mapping } from "../core/mapping.ts";
import { Redactor } from "../core/redactor.ts";
import { mapStrings } from "../core/walk.ts";

/** What the model gets in place of every text when redaction fails: nothing is sent unredacted. */
export const REDACTION_FAILED = "⟨withheld by gupti: redaction failed, see the error in pi⟩";

export interface GuptiOptions {
	redactor: Redactor;
	/** Home directory that `~` and `$HOME` stand for in tool arguments. Defaults to the user's home. */
	home?: string;
}

/**
 * gupti for pi: redact at the wire, keep real values locally.
 *
 * - context_with_system: every request (system message, history, tool results) is redacted
 *   just before it is sent, so the model only sees ⟨redact.kind.NNNN⟩ names. If redaction fails,
 *   every text is withheld and the user is told why: pi would otherwise send the request as it is.
 * - message_end: names in a finished assistant message are restored, so the screen and
 *   the session hold real values.
 * - tool_call: names in tool arguments are restored just before the tool runs.
 * - tool_call: a tool call that names the mapping file or its directory in its arguments is
 *   blocked. This is a tripwire for accidental and obvious reaches, not access control: a path
 *   the shell builds at run time gets past it (see README, Limits).
 */
export function createGupti(options: GuptiOptions): ExtensionFactory {
	const { redactor, home = homedir() } = options;
	const mappingPath = redactor.mapping.path ? resolve(redactor.mapping.path) : undefined;

	return (pi: ExtensionAPI) => {
		pi.on("context_with_system", async (event, ctx) => {
			try {
				return { messages: await mapStrings(event.messages, (s) => redactor.redact(s)) };
			} catch (error) {
				// pi sends the messages unchanged when a handler throws, so fail closed here: every text
				// is withheld (structure stays, so the request is still valid) and the user is told why.
				const reason = error instanceof Error ? error.message : String(error);
				ctx.ui?.notify(`gupti withheld this request: ${reason}`, "error");
				return { messages: await mapStrings(event.messages, () => REDACTION_FAILED) };
			}
		});

		pi.on("message_end", async (event) => {
			if (event.message.role !== "assistant") return;
			return { message: await mapStrings(event.message, (s) => redactor.restore(s)) };
		});

		pi.on("tool_call", async (event, ctx) => {
			const restored = await restoreToolInput(redactor, event.input as Record<string, unknown>);
			if (mappingPath) {
				const guard = { mappingPath, home, cwd: ctx.cwd };
				const strings: string[] = [];
				await mapStrings(restored, (s) => (strings.push(s), s), { freeForm: true });
				if (strings.some((s) => mentionsMapping(s, guard))) {
					return { block: true, reason: "gupti: the mapping file is off limits to the agent" };
				}
			}
			Object.assign(event.input as Record<string, unknown>, restored);
		});
	};
}

/** Names in a tool's arguments back to values. Every argument is user data, whatever its key. */
export function restoreToolInput<T extends Record<string, unknown>>(redactor: Redactor, input: T): Promise<T> {
	return mapStrings(input, (s) => redactor.restore(s), { freeForm: true });
}

/** Default entry point for pi: mapping at $GUPTI_MAPPING or ~/.config/gupti/mapping.json, no model yet. */
export default function gupti(pi: ExtensionAPI): void {
	const path = process.env.GUPTI_MAPPING ?? join(homedir(), ".config", "gupti", "mapping.json");
	createGupti({ redactor: new Redactor({ mapping: new Mapping(path) }) })(pi);
}
