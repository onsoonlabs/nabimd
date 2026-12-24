/**
 * The one line a learner may carve after today's five, like initials on an
 * arcade high-score table. Shared by the page (to guide typing) and the worker
 * (to decide): both count what a reader sees, so 한 and A are one character.
 *
 * Three initials is the arcade convention. A line has no convention; 20
 * characters fits "nailed it!" or "드디어 표까지 했다!" with room to spare.
 */
export const SIGNATURE_INITIALS_MAX = 3
export const SIGNATURE_MESSAGE_MAX = 20
/**
 * A cap on code points, which is what the database counts. Twenty visible
 * characters can each be one emoji built from up to 11 (👨🏽‍👩🏽‍👧🏽‍👦🏽); a letter
 * piled with combining marks also counts as one visible character, so the
 * cap keeps those from growing without end. Matches migration 0003.
 */
export const SIGNATURE_MESSAGE_MAX_CODE_POINTS = 240
/** The same guard for initials, matching migration 0003's limit of 16. */
export const SIGNATURE_INITIALS_MAX_CODE_POINTS = 16

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" })

export function characterCount(text: string): number {
  let count = 0
  for (const _ of segmenter.segment(text)) count += 1
  return count
}

/** Keeps at most `max` visible characters. */
export function clipCharacters(text: string, max: number): string {
  const segments = [...segmenter.segment(text)]
  return segments.length <= max
    ? text
    : segments.slice(0, max).map((part) => part.segment).join("")
}

/**
 * Composed form, no control or invisible characters, single spaces. Joiners
 * stay: they hold emoji such as 👨‍👩‍👧 and some scripts together, and dropping
 * them would change what the reader sees and the character count.
 */
export function tidySignatureText(text: string): string {
  return text
    .normalize("NFC")
    .replace(/(?![\u200C\u200D])[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
}

export function tidyInitials(text: string): string {
  return tidySignatureText(text).replace(/\s/g, "").toUpperCase()
}

export type SignatureProblem = "initials" | "message" | "contact"

// A line pointing somewhere else or carrying contact details is refused
// before any model sees it: links, e-mail addresses, bare domains, handles
// and runs of seven or more digits (phone and account numbers).
const contactPattern =
  /https?:|www\.|\S@\S|@\w{2,}|\b[\w-]+\.(?:com|net|org|io|kr|co|me|app|dev|xyz|gg|ly|to|link|site|shop)\b|(?:\d[\s.-]?){7,}/i

// The same details in other scripts and widths, judged on a folded copy: the
// line that is stored and counted never changes. Written narrowly, because
// "2026. 12. 25. 완주", "100/100" and "@ㅇㅅㅇ@" are ordinary lines.
const foldedContactPattern = new RegExp(
  [
    String.raw`[\p{L}\p{N}_]@[\p{L}\p{N}]`,
    // Handles, but not faces drawn with Korean letters.
    String.raw`@(?![\u1100-\u11FF])[\p{L}\p{N}_][.-]?(?![\u1100-\u11FF])[\p{L}\p{N}_]`,
    String.raw`[\p{L}\p{N}_-]\.(?:com|net|org|io|kr|co|app|dev|xyz|link|site|shop|ai|edu|uk|jp|tv|info|biz|blog|page)\b`,
    String.raw`[\p{L}\p{N}]\.한국(?!\p{L})|youtu\.be\/|www\.`,
    String.raw`(?<!\p{Nd})0\p{Nd}{1,2}[^\p{L}\p{N}]{1,3}\p{Nd}{3,4}[^\p{L}\p{N}]{1,3}\p{Nd}{4}`,
  ].join("|"),
  "iu",
)
const longDigitRun =
  /\p{Nd}(?:(?:\)\s?|\s?\(|\s?[\p{Dash}ー·・]\s?|[\s.])?\p{Nd}){6}/u

function hasContact(text: string): boolean {
  if (contactPattern.test(text)) return true
  const bare = text.replace(/[\u200C\u200D\p{M}]/gu, "")
  return (
    longDigitRun.test(bare) ||
    foldedContactPattern.test(bare.normalize("NFKC").replaceAll("。", "."))
  )
}

export function signatureProblem(
  initials: string,
  message: string,
): SignatureProblem | null {
  const initialsLength = characterCount(initials)
  if (
    initialsLength > SIGNATURE_INITIALS_MAX ||
    [...initials].length > SIGNATURE_INITIALS_MAX_CODE_POINTS ||
    !/^[\p{L}\p{N}]*$/u.test(initials)
  ) {
    return "initials"
  }
  const messageLength = characterCount(message)
  if (
    messageLength < 1 ||
    messageLength > SIGNATURE_MESSAGE_MAX ||
    [...message].length > SIGNATURE_MESSAGE_MAX_CODE_POINTS
  ) {
    return "message"
  }
  if (hasContact(message) || hasContact(initials)) return "contact"
  return null
}
