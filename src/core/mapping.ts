import {
	chmodSync,
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	readFileSync,
	renameSync,
	statSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { formatName } from "./names.ts";

export type Source = "mapping" | "pattern" | "classifier" | "human";

export interface Entry {
	name: string;
	value: string;
	kind: string;
	source: Source;
}

interface FileShape {
	version: 1;
	entries: Entry[];
}

/**
 * One value always maps to one name. The mapping is the only place values live.
 * With a path, it is loaded on construction and written (mode 600, atomic rename) on every change.
 * Several processes can share the file: a new name is assigned under a lock file, after
 * re-reading the file, so no process drops or reuses a name another one wrote. A name this
 * instance does not know is looked up in the file again before giving up.
 * Without a path it stays in memory.
 */
const WAIT_MS = 2_000;

export class Mapping {
	private byValue = new Map<string, Entry>();
	private byName = new Map<string, Entry>();
	private counters = new Map<string, number>();
	/** inode, mtime and size of the file when it was last read. */
	private stamp = "";

	constructor(readonly path?: string) {
		if (path && existsSync(path)) chmodSync(path, 0o600);
		this.reload();
	}

	get size(): number {
		return this.byValue.size;
	}

	nameOf(value: string): string | undefined {
		this.reload();
		return this.byValue.get(value)?.name;
	}

	valueOf(name: string): string | undefined {
		this.reload();
		return this.byName.get(name)?.value;
	}

	/** Values, longest first, so a value that contains another is replaced whole. */
	values(): string[] {
		this.reload();
		return [...this.byValue.keys()].sort((a, b) => b.length - a.length);
	}

	/** Return the existing name for a value, or assign the next free name of this kind. */
	assign(value: string, kind: string, source: Source): string {
		const known = this.byValue.get(value);
		if (known) return known.name;
		if (value.length === 0) throw new Error("gupti: empty values can't be mapped");
		if (value.includes("⟨") || value.includes("⟩")) throw new Error("gupti: values may not contain ⟨ or ⟩");
		return this.locked(() => {
			this.reload(true);
			const existing = this.byValue.get(value);
			if (existing) return existing.name;
			const n = (this.counters.get(kind) ?? 0) + 1;
			const entry: Entry = { name: formatName(kind, n), value, kind, source };
			this.index(entry);
			this.save();
			return entry.name;
		});
	}

	/**
	 * Pick up entries other processes wrote, when the file changed since it was last read
	 * (or always, with `force`). Entries are never removed, so this only adds.
	 */
	private reload(force = false): void {
		if (!this.path || !existsSync(this.path)) return;
		const { mtimeMs, size, ino } = statSync(this.path);
		const stamp = `${ino}:${mtimeMs}:${size}`;
		if (!force && stamp === this.stamp) return;
		this.stamp = stamp;
		const data = JSON.parse(readFileSync(this.path, "utf8")) as FileShape;
		for (const entry of data.entries) if (!this.byValue.has(entry.value)) this.index(entry);
	}

	/**
	 * Run fn holding `<path>.lock` (created exclusively). The lock is held for one read and one
	 * write, so it is only left behind if a process dies in between. Such a lock is never taken
	 * over automatically, because two processes taking over at once could both enter: assign
	 * fails closed after WAIT_MS with an error naming the lock file, which the user removes.
	 */
	private locked<T>(fn: () => T): T {
		if (!this.path) return fn();
		mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
		const lock = `${this.path}.lock`;
		const deadline = Date.now() + WAIT_MS;
		for (;;) {
			try {
				closeSync(openSync(lock, "wx", 0o600));
				break;
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
				if (Date.now() > deadline) {
					throw new Error(`gupti: mapping is locked by ${lock}; if no pi session is running, delete that file`);
				}
				else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
			}
		}
		try {
			return fn();
		} finally {
			unlinkSync(lock);
		}
	}

	private index(entry: Entry): void {
		// An empty value would match everywhere and put its name between every character.
		if (entry.value.length === 0) {
			throw new Error(`gupti: empty values can't be mapped; remove the entry for ${entry.name} from the mapping file`);
		}
		this.byValue.set(entry.value, entry);
		this.byName.set(entry.name, entry);
		const n = Number(entry.name.match(/\.(\d+)⟩$/)?.[1] ?? 0);
		this.counters.set(entry.kind, Math.max(this.counters.get(entry.kind) ?? 0, n));
	}

	private save(): void {
		if (!this.path) return;
		mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
		const data: FileShape = { version: 1, entries: [...this.byValue.values()] };
		const tmp = `${this.path}.tmp-${process.pid}`;
		// "wx" creates the file or fails: a path planted there (a symlink, a file) is never written through.
		try {
			writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600, flag: "wx" });
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			throw new Error(`gupti: ${tmp} already exists; if no pi session is running, delete that file`);
		}
		chmodSync(tmp, 0o600);
		renameSync(tmp, this.path);
	}
}
