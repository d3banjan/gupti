import { dirname, resolve, sep } from "node:path";

export interface GuardOptions {
	/** Absolute path of the mapping file. */
	mappingPath: string;
	/** Home directory that `~`, `$HOME` and `${HOME}` stand for. */
	home: string;
	/** Directory relative paths are resolved against. */
	cwd: string;
}

// DEAD(#2): shell-word constants OPERATORS, INNER and GLOB, this block; remove when #2 closes.
/** Shell operators that end a word outside quotes. */
const OPERATORS = new Set(["<", ">", "|", ";", "&", "(", ")"]);
/** Inside a word, these separate a flag or variable from a path (`--file=…`, `PATH=a:b`, `a,b`). */
const INNER = /[=:,]/;
const GLOB = /[*?[]/;

/**
 * Whether a tool argument refers to the mapping file or the directory that holds it.
 * The text is split into shell words the way a shell would (quotes and backslashes join,
 * unquoted whitespace and operators separate), braces are expanded (`{a,b}`; a sequence
 * `{a..z}` counts as a glob), `~`, `$HOME` and `${HOME}` are expanded, and each
 * word, and each piece of it after `=`, `:` or `,`, is resolved against the cwd. A word counts if it
 * is the file, the directory or anything inside it, or a glob that matches the file or the directory.
 *
 * This is a guard against the agent reaching the file by accident or by an obvious route,
 * not a sandbox: a command that builds the path at run time can still get past it.
 */
export function mentionsMapping(text: string, options: GuardOptions): boolean {
	const file = resolve(options.mappingPath);
	const dir = dirname(file);
	const words = shellWords(text).flatMap((word) => expandBraces(word));
	for (const word of words) {
		for (const piece of [word, ...word.split(INNER)]) {
			const candidate = expandHome(piece, options.home);
			if (!candidate || candidate.startsWith("-")) continue;
			const target = resolve(options.cwd, candidate);
			if (target === file || target === dir || target.startsWith(dir + sep)) return true;
			if (GLOB.test(target)) {
				const pattern = globToRegExp(target);
				if (pattern.test(file) || pattern.test(dir)) return true;
			}
		}
	}
	return false;
}

// DEAD(#2): shellWords; remove when #2 closes.
/** Split text into shell words: quotes and backslash escapes are removed and join what they touch. */
function shellWords(text: string): string[] {
	const words: string[] = [];
	let word = "";
	let inWord = false;
	let quote: "'" | '"' | undefined;
	const end = () => {
		if (inWord) words.push(word);
		word = "";
		inWord = false;
	};
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quote === "'") {
			if (c === "'") quote = undefined;
			else word += c;
		} else if (quote === '"') {
			if (c === '"') quote = undefined;
			else if (c === "\\" && i + 1 < text.length && '"\\$`'.includes(text[i + 1])) word += text[++i];
			else word += c;
		} else if (c === "'" || c === '"') {
			quote = c;
			inWord = true;
		} else if (c === "\\") {
			if (i + 1 < text.length) word += text[++i];
			inWord = true;
		} else if (/\s/.test(c) || OPERATORS.has(c) || c === "`") {
			end();
		} else {
			word += c;
			inWord = true;
		}
	}
	end();
	return words;
}

// DEAD(#2): MAX_EXPANSIONS, expandBraces and findGroup (expandHome stays); remove when #2 closes.
const MAX_EXPANSIONS = 1024;

/**
 * Bash-style brace expansion: `a{b,c}d` gives `abd` and `acd`, nested braces included.
 * A sequence such as `{1..9}` becomes `*`, which then matches as a glob. Braces without a
 * top-level comma or `..` stay literal. Quoted braces are expanded too, which only errs on the safe side.
 */
function expandBraces(word: string): string[] {
	const out: string[] = [];
	const queue = [word];
	while (queue.length > 0 && out.length + queue.length <= MAX_EXPANSIONS) {
		const current = queue.shift() as string;
		const group = findGroup(current);
		if (!group) {
			out.push(current);
			continue;
		}
		const pre = current.slice(0, group.open);
		const post = current.slice(group.close + 1);
		if (group.alternatives.length === 0) queue.push(`${pre}*${post}`);
		else for (const alt of group.alternatives) queue.push(pre + alt + post);
	}
	return [...out, ...queue];
}

/** The first `{…}` with a top-level comma (alternatives) or `..` (sequence, no alternatives). */
function findGroup(word: string): { open: number; close: number; alternatives: string[] } | undefined {
	for (let open = word.indexOf("{"); open !== -1; open = word.indexOf("{", open + 1)) {
		let depth = 0;
		let start = open + 1;
		const alternatives: string[] = [];
		for (let i = open; i < word.length; i++) {
			const c = word[i];
			if (c === "{") depth++;
			else if (c === "}" && --depth === 0) {
				const body = word.slice(open + 1, i);
				if (alternatives.length > 0) return { open, close: i, alternatives: [...alternatives, word.slice(start, i)] };
				if (/^[^{},]+\.\.[^{},]+$/.test(body)) return { open, close: i, alternatives: [] };
				break;
			} else if (c === "," && depth === 1) {
				alternatives.push(word.slice(start, i));
				start = i + 1;
			}
		}
	}
	return undefined;
}

function expandHome(word: string, home: string): string {
	const expanded = word.replace(/\$\{HOME\}|\$HOME\b/g, home);
	return expanded === "~" || expanded.startsWith("~/") ? home + expanded.slice(1) : expanded;
}

// DEAD(#2): isValidClass and globToRegExp, the glob code to the end of the file; remove when #2 closes.
/** A shell glob as an anchored regular expression: `*` and `?` stay within one path segment. */
/** True if `[body]` compiles as a character class; `[z-a]` doesn't. */
function isValidClass(body: string): boolean {
	try {
		new RegExp(`[${body}]`);
		return true;
	} catch {
		return false;
	}
}

function globToRegExp(glob: string): RegExp {
	let out = "";
	for (let i = 0; i < glob.length; i++) {
		const c = glob[i];
		if (c === "*") out += "[^/]*";
		else if (c === "?") out += "[^/]";
		else if (c === "[") {
			const end = glob.indexOf("]", i + 2);
			if (end === -1) out += "\\[";
			else {
				const body = glob.slice(i + 1, end).replace(/^!/, "^").replace(/\\/g, "\\\\");
				if (isValidClass(body)) {
					out += `[${body}]`;
					i = end;
				} else out += "\\["; // like the shell: a bracket that isn't a valid class is a literal [
			}
		} else out += c.replace(/[.+^${}()|\\\]]/g, "\\$&");
	}
	return new RegExp(`^${out}$`);
}
