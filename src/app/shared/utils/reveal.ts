/** About 60 characters a second when nothing is waiting. */
export const REVEAL_PER_MS = 0.06;
/** Text waiting to be shown is caught up in about this long. */
export const REVEAL_CATCHUP_MS = 600;
/** No message takes longer than about this to appear. */
export const REVEAL_MAX_MS = 3000;
/** A run of letters longer than this (a hash, a URL) is not a word: it is shown by characters. */
const LONGEST_WORD = 24;

const space = (c: string | undefined) => c !== undefined && /\s/.test(c);

/** The next place to stop after `from`: the end of the next word, or the next character inside a very long one. */
function nextStop(text: string, from: number): number {
  let i = from;
  while (i < text.length && space(text[i])) i++;
  const start = i;
  while (i < text.length && !space(text[i])) {
    if (i - start >= LONGEST_WORD) {
      // No word end in sight: one character, without cutting a surrogate pair in half.
      const next = from + 1;
      const code = text.charCodeAt(next - 1);
      return Math.min(text.length, code >= 0xd800 && code <= 0xdbff ? next + 1 : next);
    }
    i++;
  }
  return i;
}

/**
 * Characters owed but not shown yet, carried between frames of the same message: a frame
 * shows a word only once enough time has passed for all of it, so the pace stays as it was.
 */
let carry: { prefix: string; budget: number } | null = null;

/**
 * How far to show `text` after `dtMs`: always the end of a word (a very long one goes by
 * characters, a surrogate pair is never cut), at about 60 characters a second, catching up
 * a backlog in about 600 ms and finishing any message within about 3 s.
 */
export function nextReveal(shown: number, text: string, dtMs: number): number {
  if (shown >= text.length) {
    carry = null;
    return text.length;
  }
  const backlog = text.length - shown;
  const rate = Math.max(dtMs * REVEAL_PER_MS, (backlog * dtMs) / REVEAL_CATCHUP_MS, (text.length * dtMs) / REVEAL_MAX_MS);
  const same = carry !== null && carry.prefix.length === shown && text.startsWith(carry.prefix);
  const budget = (same ? carry!.budget : 0) + rate;
  let next = shown;
  for (let stop = nextStop(text, next); next < text.length && stop - shown <= budget; stop = nextStop(text, next)) next = stop;
  // A new message (or another one animating in the same frames) shows its first word at once.
  if (next === shown && !same) next = nextStop(text, shown);
  carry = next < text.length ? { prefix: text.slice(0, next), budget: Math.max(0, budget - (next - shown)) } : null;
  return next;
}
