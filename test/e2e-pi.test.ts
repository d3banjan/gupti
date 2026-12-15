/**
 * End to end through a real pi agent session (SDK), with pi's own scripted "faux" model.
 * The faux model records every context it receives, which is exactly what would go on the wire.
 * Deterministic: no network, no real model, synthetic secrets only.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
	type AssistantMessage,
	createFauxCore,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import {
	type AgentSession,
	createAgentSession,
	DefaultResourceLoader,
	ModelRuntime,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { createGupti, Mapping, REDACTION_FAILED, Redactor } from "../src/index.ts";
import { fakeEmail, fakeGithubToken, fakePassphrase } from "./fixtures/secrets.ts";
import { StubClassifier } from "./fixtures/stub-classifier.ts";

interface Harness {
	session: AgentSession;
	seen: TranscriptContext[];
	redactor: Redactor;
	dir: string;
	mappingPath: string;
	script: (steps: ((ctx: TranscriptContext) => AssistantMessage)[]) => void;
}

const open: AgentSession[] = [];
afterEach(() => {
	for (const s of open.splice(0)) s.dispose();
});

async function harness(): Promise<Harness> {
	const dir = mkdtempSync(join(tmpdir(), "gupti-e2e-"));
	const mappingPath = join(dir, "private", "mapping.json");
	const redactor = new Redactor({
		mapping: new Mapping(mappingPath),
		classifier: new StubClassifier([fakePassphrase()]),
	});

	const faux = createFauxCore({ provider: "faux", api: "faux", models: [{ id: "faux-1" }] });
	const seen: TranscriptContext[] = [];
	const script: Harness["script"] = (steps) =>
		faux.setResponses(
			steps.map((step) => (ctx: TranscriptContext) => {
				seen.push(structuredClone(ctx));
				return step(ctx);
			}),
		);

	const modelRuntime = await ModelRuntime.create({
		authPath: join(dir, "auth.json"),
		modelsPath: null,
		allowModelNetwork: false,
		refreshOnCreate: false,
	});
	modelRuntime.registerProvider("faux", {
		api: faux.api,
		baseUrl: "http://faux.invalid",
		apiKey: "test-only",
		streamSimple: faux.streamSimple,
		models: [
			{
				id: "faux-1",
				name: "Faux",
				input: ["text"],
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				reasoning: false,
				contextWindow: 100_000,
				maxTokens: 4_096,
			},
		],
	});
	const model = modelRuntime.getModel("faux", "faux-1");
	if (!model) throw new Error("faux model not registered");

	const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
	const resourceLoader = new DefaultResourceLoader({
		cwd: dir,
		agentDir: dir,
		settingsManager,
		noSkills: true,
		noContextFiles: true,
		extensionFactories: [{ name: "gupti", factory: createGupti({ redactor, home: dir }) }],
		systemPrompt: "You are a test agent.",
	});
	await resourceLoader.reload();

	const { session } = await createAgentSession({
		cwd: dir,
		agentDir: dir,
		model,
		thinkingLevel: "off",
		modelRuntime,
		resourceLoader,
		settingsManager,
		sessionManager: SessionManager.inMemory(dir),
		tools: ["bash"],
	});
	await session.bindExtensions?.({});
	open.push(session);
	return { session, seen, redactor, dir, mappingPath, script };
}

const wire = (ctx: TranscriptContext) => JSON.stringify(ctx);
const lastUserText = (ctx: TranscriptContext) => JSON.stringify(ctx.messages.filter((m) => m.role === "user").at(-1));

describe("pi e2e", () => {
	test("pasted secrets never reach the model; names do", async () => {
		const h = await harness();
		h.script([() => fauxAssistantMessage("noted")]);
		const paste = `deploy with ${fakeGithubToken()}\nnotify ${fakeEmail()}\n\npassphrase: ${fakePassphrase()}`;

		await h.session.prompt(paste);

		expect(h.seen).toHaveLength(1);
		for (const secret of [fakeGithubToken(), fakeEmail(), fakePassphrase()]) {
			expect(wire(h.seen[0])).not.toContain(secret);
		}
		expect(lastUserText(h.seen[0])).toContain("⟨redact.key.0001⟩");
		expect(lastUserText(h.seen[0])).toContain("⟨redact.email.0001⟩");
		expect(lastUserText(h.seen[0])).toContain("⟨redact.secret.0001⟩");
	});

	test("when redaction fails, the request is withheld, not sent as it is", async () => {
		const h = await harness();
		h.script([() => fauxAssistantMessage("noted")]);
		// A lock left behind makes the mapping refuse new names: redact() throws.
		mkdirSync(dirname(h.mappingPath), { recursive: true });
		writeFileSync(`${h.mappingPath}.lock`, "");

		await h.session.prompt(`deploy with ${fakeGithubToken()}`);

		expect(wire(h.seen[0])).not.toContain(fakeGithubToken());
		expect(lastUserText(h.seen[0])).toContain(REDACTION_FAILED);
	});

	test("the local session keeps real values: user text as typed, answers restored", async () => {
		const h = await harness();
		h.script([(ctx) => fauxAssistantMessage(`I will use ${lastUserText(ctx).match(/⟨redact\.key\.\d{4}⟩/)?.[0]}`)]);

		await h.session.prompt(`token ${fakeGithubToken()}`);

		const local = JSON.stringify(h.session.messages);
		expect(local).toContain(`I will use ${fakeGithubToken()}`);
		expect(local).not.toContain("⟨redact.");
	});

	test("tool calls run with real values; their output is redacted on the next request", async () => {
		const h = await harness();
		const out = join(h.dir, "out.txt");
		h.script([
			(ctx) => {
				const name = lastUserText(ctx).match(/⟨redact\.secret\.\d{4}⟩/)?.[0] as string;
				return fauxAssistantMessage(
					fauxToolCall("bash", { command: `printf '%s' '${name}' > '${out}' && cat '${out}'` }),
					{ stopReason: "toolUse" },
				);
			},
			() => fauxAssistantMessage(fauxText("done")),
		]);

		await h.session.prompt(`remember ${fakePassphrase()}`);

		// the command ran with the real value
		expect(readFileSync(out, "utf8")).toBe(fakePassphrase());
		// the second request carries the tool output (which echoed the value), redacted
		expect(h.seen).toHaveLength(2);
		expect(wire(h.seen[1])).not.toContain(fakePassphrase());
		const toolResult = JSON.stringify(h.seen[1].messages.filter((m) => m.role === "toolResult"));
		expect(toolResult).toContain("⟨redact.secret.0001⟩");
	});

	test("the agent cannot touch the mapping file", async () => {
		const h = await harness();
		h.script([
			() => fauxAssistantMessage(fauxToolCall("bash", { command: `cat '${h.mappingPath}'` }), { stopReason: "toolUse" }),
			() => fauxAssistantMessage("ok"),
		]);
		await h.session.prompt(`token ${fakeGithubToken()}`);

		const toolResult = JSON.stringify(h.seen[1].messages.filter((m) => m.role === "toolResult"));
		expect(toolResult).toContain("mapping file is off limits");
		expect(wire(h.seen[1])).not.toContain(fakeGithubToken());
	});

	test("the agent cannot reach the mapping file through ~ or a transform", async () => {
		const h = await harness();
		h.script([
			() =>
				fauxAssistantMessage(fauxToolCall("bash", { command: "base64 < ~/private/mapping.json" }), {
					stopReason: "toolUse",
				}),
			() => fauxAssistantMessage("ok"),
		]);
		await h.session.prompt(`token ${fakeGithubToken()}`);

		const toolResult = JSON.stringify(h.seen[1].messages.filter((m) => m.role === "toolResult"));
		expect(toolResult).toContain("mapping file is off limits");
		const encoded = readFileSync(h.mappingPath).toString("base64");
		expect(wire(h.seen[1])).not.toContain(encoded.slice(0, 24));
	});
});
