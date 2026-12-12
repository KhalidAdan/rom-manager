// No vowels, so it never spells anything, and no letters easily misread.
const LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
const LENGTH = 8;

export function makePairingCode() {
  // 240 is the most of a byte that divides evenly by 20 letters
  let letters: string[] = [];
  while (letters.length < LENGTH) {
    for (let byte of crypto.getRandomValues(new Uint8Array(16))) {
      if (byte < 240 && letters.length < LENGTH) {
        letters.push(LETTERS[byte % LETTERS.length]);
      }
    }
  }
  return letters.join("");
}

/** What someone typed, however they spaced it, or null if it can't be one. */
export function readPairingCode(typed: string | null) {
  let code = (typed ?? "").toUpperCase().replace(/[^A-Z]/g, "");
  let isPossible =
    code.length === LENGTH && [...code].every((c) => LETTERS.includes(c));
  return isPossible ? code : null;
}

export let showPairingCode = (code: string) =>
  `${code.slice(0, 4)}-${code.slice(4)}`;
