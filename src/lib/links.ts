/** A run of plain text, or a link found in it. */
export interface TextSegment {
  text: string;
  /** Set when this segment is a link; always http(s). */
  url?: string;
}

// http(s)://… or www.… up to the next whitespace.
const LINK_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;
// Sentence punctuation that usually isn't part of the link.
const TRAILING = /[.,!?;:'")\]}]+$/;

/** Splits text into plain runs and tappable web links. Other schemes are left as text. */
export function splitLinks(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(LINK_PATTERN)) {
    const start = match.index;
    let raw = match[0];
    const trailing = TRAILING.exec(raw);
    if (trailing) raw = raw.slice(0, raw.length - trailing[0].length);
    if (!raw.includes('.', raw.toLowerCase().startsWith('www.') ? 4 : 0)) continue;
    if (start > last) segments.push({ text: text.slice(last, start) });
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    segments.push({ text: raw, url });
    last = start + raw.length;
  }
  if (last < text.length) segments.push({ text: text.slice(last) });
  return segments;
}

/** Host name to show for an outside link, e.g. "posh.vip". */
export function linkHost(url: string): string {
  const match = /^https?:\/\/([^/?#:]+)/i.exec(url);
  return (match?.[1] ?? url).replace(/^www\./i, '').toLowerCase();
}
