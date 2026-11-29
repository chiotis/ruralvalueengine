/**
 * WordPress text → something native Text can show. Content comes from ruralgreece.gr editors, so it can
 * hold HTML tags, HTML entities and the odd Markdown mark (**bold**, _*italic*_). Nothing here ever
 * renders HTML as such: tags become styles, everything else becomes plain text.
 */

const NAMED: Record<string, string> = {
  nbsp: " ", amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", ndash: "–", mdash: "—", hellip: "…",
  laquo: "«", raquo: "»", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", bull: "•", middot: "·",
  euro: "€", deg: "°", copy: "©", reg: "®", times: "×", shy: "",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

/** Markdown marks some editors type into WordPress, turned into the equivalent tags (text only, never inside a tag). */
function markdownToTags(text: string): string {
  return text
    .replace(/\*\*(?=\S)([^*]+?)\*\*/g, "<b>$1</b>")
    .replace(/__(?=\S)([^_]+?)__/g, "<b>$1</b>")
    .replace(/_\*(?=\S)([^*]+?)\*_/g, "<i>$1</i>")
    .replace(/\*_(?=\S)([^_]+?)_\*/g, "<i>$1</i>")
    .replace(/(^|[\s(«"])\*(?=\S)([^*\n]+?)\*(?=$|[\s.,;:!?)»"])/g, "$1<i>$2</i>")
    .replace(/(^|[\s(«"])_(?=\S)([^_\n]+?)_(?=$|[\s.,;:!?)»"])/g, "$1<i>$2</i>");
}

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  href?: string;
}
export interface Block {
  kind: "p" | "li" | "h";
  runs: Run[];
}

const SAFE_LINK = /^(https?:|mailto:|tel:)/i;

/** Parse rich text into paragraphs, list items and headings made of styled runs. */
export function parseRich(input: string | null | undefined): Block[] {
  if (!input) return [];
  // Entities that encode tags (e.g. "&lt;strong&gt;") are tags the editor meant: decode those first.
  let src = input.replace(/&lt;(\/?)(strong|b|em|i|br|p|li|ul|ol)\s*\/?&gt;/gi, "<$1$2>");
  // Markdown only in the text between tags.
  src = src.split(/(<[^>]*>)/g).map((part) => (part.startsWith("<") ? part : markdownToTags(part))).join("");

  const blocks: Block[] = [];
  let cur: Block = { kind: "p", runs: [] };
  let bold = 0;
  let italic = 0;
  let href: string | undefined;
  const flush = () => {
    const runs = cur.runs
      .map((r) => ({ ...r, text: r.text.replace(/[ \t\r\f]+/g, " ") }))
      .filter((r) => r.text.length);
    // Trim the block's edges and spaces around line breaks.
    if (runs.length) {
      runs[0] = { ...runs[0]!, text: runs[0]!.text.replace(/^\s+/, "") };
      const last = runs.length - 1;
      runs[last] = { ...runs[last]!, text: runs[last]!.text.replace(/\s+$/, "") };
    }
    const kept = runs.map((r) => ({ ...r, text: r.text.replace(/ ?\n ?/g, "\n") })).filter((r) => r.text.length);
    if (kept.length) blocks.push({ kind: cur.kind, runs: kept });
    cur = { kind: "p", runs: [] };
  };
  const pushText = (raw: string) => {
    const text = decodeEntities(raw).replace(/\n/g, " ");
    if (!text) return;
    cur.runs.push({ text, ...(bold ? { bold: true } : {}), ...(italic ? { italic: true } : {}), ...(href ? { href } : {}) });
  };

  const re = /<\s*(\/?)\s*([a-z0-9]+)([^>]*)>|([^<]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m[4] != null) {
      pushText(m[4]);
      continue;
    }
    const closing = m[1] === "/";
    const tag = m[2]!.toLowerCase();
    const attrs = m[3] ?? "";
    if (tag === "br") {
      cur.runs.push({ text: "\n" });
    } else if (tag === "p" || tag === "div" || tag === "ul" || tag === "ol" || tag === "blockquote") {
      flush();
    } else if (tag === "li") {
      flush();
      if (!closing) cur = { kind: "li", runs: [] };
    } else if (/^h[1-6]$/.test(tag)) {
      flush();
      if (!closing) cur = { kind: "h", runs: [] };
    } else if (tag === "strong" || tag === "b") {
      bold = Math.max(0, bold + (closing ? -1 : 1));
    } else if (tag === "em" || tag === "i") {
      italic = Math.max(0, italic + (closing ? -1 : 1));
    } else if (tag === "a") {
      if (closing) href = undefined;
      else {
        const h = /href\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
        href = h && SAFE_LINK.test(decodeEntities(h)) ? decodeEntities(h) : undefined;
      }
    } else if (tag === "script" || tag === "style") {
      // Skip their contents entirely.
      if (!closing) {
        const end = src.toLowerCase().indexOf(`</${tag}`, re.lastIndex);
        re.lastIndex = end < 0 ? src.length : end;
      }
    }
    // Every other tag (span, img, figure, …) is dropped; its text stays.
  }
  flush();
  return blocks;
}

/** One-line plain text for titles, subtitles and other short fields. */
export function plainText(input: string | null | undefined): string {
  return parseRich(input)
    .map((b) => b.runs.map((r) => r.text).join(""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Paragraphs as plain strings (kept for callers that only need text). */
export function htmlToParagraphs(html: string | null | undefined): string[] {
  return parseRich(html).map((b) => (b.kind === "li" ? "• " : "") + b.runs.map((r) => r.text).join(""));
}
