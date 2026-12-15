import { describe, expect, test } from "bun:test";
import { mentionsMapping } from "../src/index.ts";

describe("mapping guard with whitespace in the path", () => {
	const opts = { mappingPath: "/tmp/gupti private/mapping.json", home: "/home/alice", cwd: "/home/alice" };
	test.each([
		["double quotes", 'cat "/tmp/gupti private/mapping.json"'],
		["single quotes on the directory", "ls '/tmp/gupti private'"],
		["a backslash-escaped space", "cat /tmp/gupti\\ private/mapping.json"],
		["a quoted glob", 'cat "/tmp/gupti priv"*"/mapping.json"'],
		["a glob after an escaped space", "cat /tmp/gupti\\ p*/mapping.json"],
	])("blocks %s", (_, command) => {
		expect(mentionsMapping(command, opts)).toBe(true);
	});
	test("allows a sibling whose name starts the same", () => {
		expect(mentionsMapping('ls "/tmp/gupti private-old"', opts)).toBe(false);
	});
});

describe("mapping guard", () => {
	const home = "/home/alice";
	const mappingPath = "/home/alice/.config/gupti/mapping.json";
	const opts = { mappingPath, home, cwd: "/home/alice/project" };

	test.each([
		["absolute path", `cat ${mappingPath}`],
		["tilde", "base64 < ~/.config/gupti/mapping.json"],
		["$HOME", "xxd $HOME/.config/gupti/mapping.json"],
		["${HOME}", 'cat "${HOME}/.config/gupti/mapping.json"'],
		["relative to cwd", "cat ../.config/gupti/mapping.json"],
		["the directory", "ls ~/.config/gupti"],
		["a glob inside the directory", "cat ~/.config/gupti/*"],
		["cd into the directory", "cd ~/.config/gupti && cat mapping.json"],
		["flag value", "tool --file=$HOME/.config/gupti/mapping.json"],
		["flag value with ~", "tool --file=~/.config/gupti/mapping.json"],
		["brace expansion", "cat ~/.config/{gupti,other}/mapping.json | base64"],
		["nested braces", "cat ~/.config/{x,{gupti,y}}/map{ping,s}.json"],
		["a brace sequence", "cat ~/.config/gupt{h..j}/mapping.json"],
		["quoted $HOME joined to the rest", 'base64 < "$HOME"/.config/gupti/mapping.json'],
		["quotes inside a word", "cat ~/.config/gup''ti/mapping.json"],
		["a backslash escape", "cat ~/.config/gupti/mapping\\.json"],
		["a glob in the directory name", "cat ~/.config/gup*/mapping.json"],
		["a ? glob", "cat ~/.config/gupt?/mapping.json"],
	])("blocks %s", (_, command) => {
		expect(mentionsMapping(command, opts)).toBe(true);
	});

	// Known limit, not a bug: the guard reads text, so a path the shell builds at run time gets past it.
	// Hiding the mapping from bash with a sandbox is tracked in d3banjan/gupti#2.
	test.each([
		["cd first, then a relative path", "cd ~/.config && cat gupti/mapping.json"],
		["a path built from a variable", "d=~/.config/gup; cat ${d}ti/mapping.json"],
	])("known limit: does not see %s", (_, command) => {
		expect(mentionsMapping(command, opts)).toBe(false);
	});

	test.each([
		["another mapping.json", "cat ./mapping.json"],
		["a sibling directory", "ls ~/.config/gupti-other"],
		["unrelated home path", "cat ~/.bashrc"],
		["a glob that cannot match", "cat ~/.config/git*/config"],
	])("allows %s", (_, command) => {
		expect(mentionsMapping(command, opts)).toBe(false);
	});
});

describe("mapping guard on text that is not a valid glob", () => {
	const opts = { mappingPath: "/home/alice/.config/gupti/mapping.json", home: "/home/alice", cwd: "/home/alice" };
	test.each([["printf '%s' '[z-a]'"], ["echo [b-a]*"]])("%s is allowed, not an error", (command) => {
		expect(mentionsMapping(command, opts)).toBe(false);
	});
});
