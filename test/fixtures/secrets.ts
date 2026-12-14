/**
 * Synthetic secrets only. Real-looking token shapes are assembled at runtime from
 * harmless pieces, so no literal in this repository matches a secret scanner.
 */
const fill = (n: number, alphabet = "TESTONLY") => alphabet.repeat(Math.ceil(n / alphabet.length)).slice(0, n);

export const fakeGithubToken = () => ["gh", "p_"].join("") + fill(36);
export const fakeEmail = () => ["alice.example", "example.invalid"].join("@");
/** No pattern catches this one: only the (stub) classifier knows it. */
export const fakePassphrase = () => "correct-horse-battery-staple-TESTONLY";
