const SAFE_IMAGE_DATA_URI_RE =
  /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[A-Za-z0-9+/]+={0,2}$/i;

const XML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/**
 * Strips characters disallowed in XML 1.0 (control chars < 0x20 except tab/LF/CR,
 * plus 0xFFFE and 0xFFFF) while preserving multi-byte Unicode code points.
 */
export function stripXmlControlChars(s: string): string {
  let out = "";
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) {
      continue;
    }
    if (cp < 0x20 && cp !== 0x09 && cp !== 0x0a && cp !== 0x0d) {
      continue;
    }
    if (cp === 0xfffe || cp === 0xffff) {
      continue;
    }
    out += ch;
  }
  return out;
}

export function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => XML_ESCAPE_MAP[ch] ?? ch);
}

export function isSafeImageDataUri(uri: string): boolean {
  return SAFE_IMAGE_DATA_URI_RE.test(uri);
}

export function runeLength(s: string): number {
  let count = 0;
  for (const _ of s) {
    count++;
  }
  return count;
}

export function truncateRunes(s: string, maxRunes: number): string {
  if (maxRunes <= 3) {
    return s;
  }
  const runes = Array.from(s);
  if (runes.length <= maxRunes) {
    return s;
  }
  return runes.slice(0, maxRunes - 3).join("") + "...";
}

export function firstRuneUpper(s: string): string {
  const trimmed = s.trim();
  for (const ch of trimmed) {
    return ch.toUpperCase();
  }
  return "S";
}

export function formatIntCommas(n: number): string {
  const truncated = Math.trunc(n);
  if (truncated < 0) {
    return "-" + formatIntCommas(-truncated);
  }
  return String(truncated).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
