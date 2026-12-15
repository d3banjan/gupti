# gupti

Redact secrets before they reach your coding agent's model.

gupti is a [pi](https://pi.dev) extension. Your values stay on your machine: the model only ever sees
variable names such as `⟨redact.key.0001⟩`, while your screen, your session and the commands the agent
runs keep the real values.

> **Status: early.** The plumbing works and is tested end to end. The local-model classifier and the
> mandatory paste review are not built yet, so today detection is known values plus patterns.

## How it works

gupti redacts at the wire, using pi's own extension events:

| pi event | What gupti does |
| --- | --- |
| `context_with_system` | Redacts every request just before it is sent: system message, history, tool results. If redaction fails (say a lock left behind), every text is withheld and pi shows the error, which says how to clear it. |
| `message_end` | Turns names in a finished answer back into values, so the session and screen hold real text. |
| `tool_call` | Puts real values into tool arguments just before the tool runs. Blocks any call that refers to the mapping file or its directory (absolute, `~`, `$HOME` or relative, quoted or as a glob). |

Redaction runs in three steps. The first two look at the text as sent, so a known value inside a longer
secret can't split it and hide it:

1. **Patterns.** Token formats, private keys, emails and IP addresses are found and added to the mapping.
2. **Classifier.** A local model checks whether the text holds a sensitive value. If it does, gupti narrows it
   down by binary search over natural boundaries (blank lines, then lines, then words) and asks for the
   exact value only in the small part that is left. A text the classifier has already cleared is not checked again.
   If the classifier flags a text but the value can't be located, the whole text is withheld from the model.
3. **Replace.** Every value in the mapping is replaced by its name in one pass, longest value first.

One value always maps to one name. The mapping lives in `~/.config/gupti/mapping.json` (or `$GUPTI_MAPPING`),
mode 600, outside the project. The agent never reads it. Several pi sessions can share it: new names are
assigned under a lock file, so no session drops or reuses another's names.

## Install

```bash
pi -e /path/to/gupti/src/pi/extension.ts
```

Or add the path to `extensions` in pi's `settings.json`.

## Develop

```bash
bun install
bun test        # unit tests and end-to-end tests
bun run typecheck
```

The end-to-end tests run a real pi agent session through the SDK against pi's scripted "faux" model,
which records everything it is sent. A stub classifier with fixed answers stands in for the local model,
so the tests are deterministic and check plumbing, not model quality. All secrets in tests are synthetic
and assembled at runtime, so no literal in the repository looks like a real token.

## Limits

- **No primary value is sent; inferred facts can still leak.** The model sees that a value exists and its
  kind, which names appear together, and everything that is not redacted (code, errors, file names).
- **Text only, by design.** gupti redacts text. Images (pasted screenshots, images a tool returns) are sent
  as they are; scanning them is a non-goal.
- **Streaming shows names** until an answer finishes; the finished message is restored.
- **The mapping guard is a tripwire, not a sandbox.** It reads tool arguments, so it catches the usual
  spellings of the path, but a command that builds the path at run time (`cd` first, a variable, `eval`)
  can still read the file. Hiding the mapping from bash with a sandbox is planned ([#2](https://github.com/d3banjan/gupti/issues/2)).
- **Encoded output is not redacted.** A secret file read through a transform such as `base64` or `xxd`
  (a `.env`, the mapping, or pi's own session file, which holds real values) produces text that matches no
  known value. Decoding base64 and hex before redacting is planned ([#3](https://github.com/d3banjan/gupti/issues/3)).
- **Other request kinds** (compaction, title generation) are not yet tested to pass through `context_with_system`.

## License

MIT
