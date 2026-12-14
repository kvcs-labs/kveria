import type { ComicInfoMetadata, ReadingDirection } from "./types.ts";

const STRIPPED_SVG_ELEMENTS: ReadonlySet<string> = new Set([
  "script",
  "foreignobject",
]);

const SVG_URI_ATTRIBUTES: ReadonlySet<string> = new Set([
  "href",
  "src",
  "action",
  "formaction",
  "poster",
  "data",
  "codebase",
  "background",
]);

const NAMED_XML_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  colon: ":",
  tab: "\t",
  newline: "\n",
};

interface ParsedSvgAttribute {
  readonly name: string;
  readonly lowerName: string;
  readonly value: string | undefined;
  readonly rawText: string;
}

function isAsciiHexDigit(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 70) ||
    (code >= 97 && code <= 102)
  );
}

function isAsciiDecimalDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function trimLeadingAsciiZeros(digits: string): string {
  let idx = 0;
  while (idx < digits.length && digits[idx] === "0") {
    idx += 1;
  }
  return digits.slice(idx);
}

function decodeHtmlEntities(raw: string): string {
  let out = "";
  let i = 0;

  while (i < raw.length) {
    if (raw[i] !== "&") {
      out += raw[i]!;
      i += 1;
      continue;
    }

    if (raw[i + 1] === "#") {
      const nextCh = raw[i + 2];
      if (nextCh === "x" || nextCh === "X") {
        let j = i + 3;
        while (j < raw.length && isAsciiHexDigit(raw.charCodeAt(j))) {
          j += 1;
        }
        if (j > i + 3) {
          const trimmed = trimLeadingAsciiZeros(raw.slice(i + 3, j));
          const codePoint =
            trimmed.length === 0
              ? 0
              : trimmed.length > 6
                ? 0x110000
                : Number.parseInt(trimmed, 16);
          out +=
            codePoint > 0 && codePoint <= 0x10ffff
              ? String.fromCodePoint(codePoint)
              : "\uFFFD";
          i = raw[j] === ";" ? j + 1 : j;
          continue;
        }
      } else {
        let j = i + 2;
        while (j < raw.length && isAsciiDecimalDigit(raw.charCodeAt(j))) {
          j += 1;
        }
        if (j > i + 2) {
          const trimmed = trimLeadingAsciiZeros(raw.slice(i + 2, j));
          const codePoint =
            trimmed.length === 0
              ? 0
              : trimmed.length > 7
                ? 0x110000
                : Number.parseInt(trimmed, 10);
          out +=
            codePoint > 0 && codePoint <= 0x10ffff
              ? String.fromCodePoint(codePoint)
              : "\uFFFD";
          i = raw[j] === ";" ? j + 1 : j;
          continue;
        }
      }
    } else {
      const semi = raw.indexOf(";", i + 1);
      if (semi !== -1 && semi - i <= 16) {
        const named = NAMED_XML_ENTITIES[raw.slice(i + 1, semi).toLowerCase()];
        if (named !== undefined) {
          out += named;
          i = semi + 1;
          continue;
        }
      }
    }

    out += "&";
    i += 1;
  }

  return out;
}

function stripXmlNamespacePrefix(lowerName: string): string {
  const colonIdx = lowerName.lastIndexOf(":");
  return colonIdx === -1 ? lowerName : lowerName.slice(colonIdx + 1);
}

function decodeCssEscapes(text: string): string {
  let out = "";
  let i = 0;

  while (i < text.length) {
    if (text[i] !== "\\" || i + 1 >= text.length) {
      out += text[i]!;
      i += 1;
      continue;
    }

    let j = i + 1;
    while (
      j < text.length &&
      j - (i + 1) < 6 &&
      isAsciiHexDigit(text.charCodeAt(j))
    ) {
      j += 1;
    }
    if (j > i + 1) {
      const hex = trimLeadingAsciiZeros(text.slice(i + 1, j));
      const codePoint = hex.length === 0 ? 0 : Number.parseInt(hex, 16);
      out +=
        codePoint > 0 && codePoint <= 0x10ffff
          ? String.fromCodePoint(codePoint)
          : "\uFFFD";
      if (j < text.length && /\s/.test(text[j]!)) {
        j += 1;
      }
      i = j;
      continue;
    }

    out += text[i + 1]!;
    i += 2;
  }

  return out;
}

function stripAsciiControlsAndWhitespace(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      continue;
    }
    out += text[i]!;
  }
  return out;
}

const SAFE_RASTER_DATA_URI_PREFIXES: readonly string[] = [
  "data:image/png;base64,",
  "data:image/jpeg;base64,",
  "data:image/jpg;base64,",
  "data:image/gif;base64,",
  "data:image/webp;base64,",
  "data:image/bmp;base64,",
  "data:image/avif;base64,",
  "data:image/x-icon;base64,",
];

function isSafeRasterDataUri(compactLowerUri: string): boolean {
  for (const prefix of SAFE_RASTER_DATA_URI_PREFIXES) {
    if (compactLowerUri.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

function isAsciiSchemeChar(code: number): boolean {
  return (
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    code === 43 ||
    code === 45 ||
    code === 46
  );
}

function hasUnsafeDataUri(compactLower: string): boolean {
  let searchFrom = 0;
  while (searchFrom < compactLower.length) {
    const idx = compactLower.indexOf("data:", searchFrom);
    if (idx === -1) {
      return false;
    }
    const isSchemeStart =
      idx === 0 || !isAsciiSchemeChar(compactLower.charCodeAt(idx - 1));
    if (isSchemeStart && !isSafeRasterDataUri(compactLower.slice(idx))) {
      return true;
    }
    searchFrom = idx + 5;
  }
  return false;
}

function isDangerousUriValue(rawValue: string): boolean {
  const decoded = decodeHtmlEntities(rawValue);
  const compact = stripAsciiControlsAndWhitespace(decoded).toLowerCase();
  if (compact.startsWith("javascript:") || compact.startsWith("vbscript:")) {
    return true;
  }
  if (compact.startsWith("data:")) {
    return !isSafeRasterDataUri(compact);
  }
  return false;
}

function hasDangerousCssValue(rawValue: string): boolean {
  const entityDecoded = decodeHtmlEntities(rawValue);
  const cssDecoded = decodeCssEscapes(entityDecoded);
  const compact = stripAsciiControlsAndWhitespace(cssDecoded).toLowerCase();
  return (
    compact.includes("javascript:") ||
    compact.includes("vbscript:") ||
    hasUnsafeDataUri(compact) ||
    compact.includes("expression(") ||
    compact.includes("@import")
  );
}

function isEventAttributeName(lowerName: string): boolean {
  if (!lowerName.startsWith("on") || lowerName.length < 3) {
    return false;
  }
  for (let i = 2; i < lowerName.length; i += 1) {
    const code = lowerName.charCodeAt(i);
    if (code < 97 || code > 122) {
      return false;
    }
  }
  return true;
}

function scanTagCloseIndex(
  input: string,
  ltIndex: number,
): { readonly gtIndex: number; readonly hasNestedLt: boolean } {
  let quote: string | null = null;
  for (let i = ltIndex + 1; i < input.length; i += 1) {
    const ch = input[i]!;
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "<") {
      return { gtIndex: -1, hasNestedLt: true };
    } else if (ch === ">") {
      return { gtIndex: i, hasNestedLt: false };
    }
  }
  return { gtIndex: -1, hasNestedLt: false };
}

function parseSvgAttributes(rawAttrs: string): ParsedSvgAttribute[] {
  const attrs: ParsedSvgAttribute[] = [];
  let i = 0;

  while (i < rawAttrs.length) {
    while (i < rawAttrs.length && /\s/.test(rawAttrs[i]!)) {
      i += 1;
    }
    if (i >= rawAttrs.length) {
      break;
    }

    const nameStart = i;
    while (i < rawAttrs.length && !/[\s=/>]/.test(rawAttrs[i]!)) {
      i += 1;
    }
    const name = rawAttrs.slice(nameStart, i);
    if (name.length === 0) {
      i += 1;
      continue;
    }

    let cursor = i;
    while (cursor < rawAttrs.length && /\s/.test(rawAttrs[cursor]!)) {
      cursor += 1;
    }

    let value: string | undefined;
    if (cursor < rawAttrs.length && rawAttrs[cursor] === "=") {
      cursor += 1;
      while (cursor < rawAttrs.length && /\s/.test(rawAttrs[cursor]!)) {
        cursor += 1;
      }
      if (cursor < rawAttrs.length) {
        const quote = rawAttrs[cursor]!;
        if (quote === '"' || quote === "'") {
          cursor += 1;
          const valStart = cursor;
          while (cursor < rawAttrs.length && rawAttrs[cursor] !== quote) {
            cursor += 1;
          }
          value = rawAttrs.slice(valStart, cursor);
          if (cursor < rawAttrs.length && rawAttrs[cursor] === quote) {
            cursor += 1;
          }
        } else {
          const valStart = cursor;
          while (cursor < rawAttrs.length && !/\s/.test(rawAttrs[cursor]!)) {
            cursor += 1;
          }
          value = rawAttrs.slice(valStart, cursor);
        }
      } else {
        value = "";
      }
      i = cursor;
    } else {
      value = undefined;
    }

    attrs.push({
      name,
      lowerName: name.toLowerCase(),
      value,
      rawText: rawAttrs.slice(nameStart, i),
    });
  }

  return attrs;
}

function shouldStripSvgAnimationTag(
  localLowerTag: string,
  attrs: readonly ParsedSvgAttribute[],
): boolean {
  if (
    localLowerTag !== "set" &&
    localLowerTag !== "animate" &&
    localLowerTag !== "animatetransform" &&
    localLowerTag !== "animatemotion"
  ) {
    return false;
  }
  const attrNameEntry = attrs.find(
    (attr) => stripXmlNamespacePrefix(attr.lowerName) === "attributename",
  );
  if (attrNameEntry?.value !== undefined) {
    const target = stripAsciiControlsAndWhitespace(
      decodeHtmlEntities(attrNameEntry.value),
    ).toLowerCase();
    const localTarget = stripXmlNamespacePrefix(target);
    if (
      isEventAttributeName(localTarget) ||
      SVG_URI_ATTRIBUTES.has(localTarget)
    ) {
      return true;
    }
  }
  return false;
}

function isSafeXmlDeclaration(trimmedInside: string): boolean {
  if (!trimmedInside.startsWith("?")) {
    return false;
  }
  const piBody = trimmedInside.slice(1).trimStart().toLowerCase();
  const isXmlDecl =
    piBody === "xml" ||
    piBody.startsWith("xml ") ||
    piBody.startsWith("xml\t") ||
    piBody.startsWith("xml\r") ||
    piBody.startsWith("xml\n") ||
    piBody.startsWith("xml?");
  return isXmlDecl && !hasDangerousCssValue(trimmedInside);
}

function scanDoctypeEndIndex(input: string, ltIndex: number): number {
  let bracketDepth = 0;
  let quote: string | null = null;
  for (let i = ltIndex + 1; i < input.length; i += 1) {
    const ch = input[i]!;
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[") {
      bracketDepth += 1;
    } else if (ch === "]" && bracketDepth > 0) {
      bracketDepth -= 1;
    } else if (ch === ">" && bracketDepth === 0) {
      return i;
    }
  }
  return input.length - 1;
}

function findStyleClosingTag(
  input: string,
  fromIndex: number,
): {
  readonly closeLt: number;
  readonly closeGt: number;
  readonly closeTagName: string;
} | null {
  let cursor = fromIndex;
  while (cursor < input.length) {
    const lt = input.indexOf("<", cursor);
    if (lt === -1) {
      return null;
    }
    const scanResult = scanTagCloseIndex(input, lt);
    if (scanResult.hasNestedLt || scanResult.gtIndex === -1) {
      cursor = lt + 1;
      continue;
    }
    const inside = input.slice(lt + 1, scanResult.gtIndex).trim();
    if (inside.startsWith("/")) {
      const body = inside.slice(1).trimStart();
      let nameEnd = 0;
      while (nameEnd < body.length && !/[\s/>]/.test(body[nameEnd]!)) {
        nameEnd += 1;
      }
      const closeTagName = body.slice(0, nameEnd);
      if (stripXmlNamespacePrefix(closeTagName.toLowerCase()) === "style") {
        return {
          closeLt: lt,
          closeGt: scanResult.gtIndex,
          closeTagName,
        };
      }
    }
    cursor = scanResult.gtIndex + 1;
  }
  return null;
}

/**
 * Sanitizes an untrusted SVG document string in linear `O(N)` time in pure browser/Bun TypeScript.
 * Strips `<script>` and `<foreignObject>` blocks (including XML-namespaced variants),
 * inline `on*` event attributes, dangerous `javascript:`/`vbscript:`/`data:*` URI attributes
 * (including entity-encoded and whitespace-obfuscated variants), `<?xml-stylesheet?>`
 * processing instructions, `<!DOCTYPE>` / `<!ENTITY>` declarations, unsafe animation targets,
 * and unsafe `<style>` / CSS expressions without regex backtracking.
 *
 * Complexity: Time `O(N)`, Space `O(N)`.
 *
 * @param svgText Raw UTF-8 SVG document text.
 * @returns Sanitized SVG markup safe for isolated image rendering.
 */
export function sanitizeReaderSvg(svgText: string): string {
  const out: string[] = [];
  const skippedStack: string[] = [];
  let i = 0;

  while (i < svgText.length) {
    const lt = svgText.indexOf("<", i);
    if (lt === -1) {
      if (skippedStack.length === 0) {
        out.push(svgText.slice(i));
      }
      break;
    }

    if (lt > i && skippedStack.length === 0) {
      out.push(svgText.slice(i, lt));
    }

    if (skippedStack.length === 0 && svgText.startsWith("<!--", lt)) {
      const commentEnd = svgText.indexOf("-->", lt + 4);
      const endPos = commentEnd === -1 ? svgText.length : commentEnd + 3;
      out.push(svgText.slice(lt, endPos));
      i = endPos;
      continue;
    }

    if (skippedStack.length === 0 && svgText.startsWith("<![CDATA[", lt)) {
      const cdataEnd = svgText.indexOf("]]>", lt + 9);
      const endPos = cdataEnd === -1 ? svgText.length : cdataEnd + 3;
      const inner = svgText.slice(
        lt + 9,
        cdataEnd === -1 ? svgText.length : cdataEnd,
      );
      if (!hasDangerousCssValue(inner)) {
        out.push(svgText.slice(lt, endPos));
      }
      i = endPos;
      continue;
    }

    const scanResult = scanTagCloseIndex(svgText, lt);
    if (scanResult.hasNestedLt || scanResult.gtIndex === -1) {
      if (skippedStack.length === 0) {
        out.push("&lt;");
      }
      i = lt + 1;
      continue;
    }

    const gt = scanResult.gtIndex;
    const rawInside = svgText.slice(lt + 1, gt);
    const trimmedInside = rawInside.trim();

    if (trimmedInside.startsWith("?")) {
      if (skippedStack.length === 0 && isSafeXmlDeclaration(trimmedInside)) {
        out.push(svgText.slice(lt, gt + 1));
      }
      i = gt + 1;
      continue;
    }

    if (trimmedInside.startsWith("!")) {
      if (
        trimmedInside.slice(1).trimStart().toUpperCase().startsWith("DOCTYPE")
      ) {
        const doctypeEnd = scanDoctypeEndIndex(svgText, lt);
        i = doctypeEnd + 1;
      } else {
        i = gt + 1;
      }
      continue;
    }

    const isClosing = trimmedInside.startsWith("/");
    const body = isClosing ? trimmedInside.slice(1).trimStart() : trimmedInside;
    let nameEnd = 0;
    while (nameEnd < body.length && !/[\s/>]/.test(body[nameEnd]!)) {
      nameEnd += 1;
    }
    const tagName = body.slice(0, nameEnd);
    const lowerTag = tagName.toLowerCase();
    const localLowerTag = stripXmlNamespacePrefix(lowerTag);

    if (tagName.length === 0) {
      if (skippedStack.length === 0) {
        out.push(svgText.slice(lt, gt + 1));
      }
      i = gt + 1;
      continue;
    }

    if (isClosing) {
      if (STRIPPED_SVG_ELEMENTS.has(localLowerTag)) {
        for (let idx = skippedStack.length - 1; idx >= 0; idx -= 1) {
          if (skippedStack[idx] === localLowerTag) {
            skippedStack.splice(idx);
            break;
          }
        }
      } else if (skippedStack.length === 0) {
        out.push(`</${tagName}>`);
      }
      i = gt + 1;
      continue;
    }

    const selfClosing = body.endsWith("/");
    const attrSlice = selfClosing
      ? body.slice(nameEnd, body.length - 1)
      : body.slice(nameEnd);

    if (STRIPPED_SVG_ELEMENTS.has(localLowerTag)) {
      if (!selfClosing) {
        skippedStack.push(localLowerTag);
      }
      i = gt + 1;
      continue;
    }

    if (skippedStack.length > 0) {
      i = gt + 1;
      continue;
    }

    const parsedAttrs = parseSvgAttributes(attrSlice);
    if (shouldStripSvgAnimationTag(localLowerTag, parsedAttrs)) {
      if (!selfClosing) {
        skippedStack.push(localLowerTag);
      }
      i = gt + 1;
      continue;
    }

    const safeAttrs: string[] = [];
    for (const attr of parsedAttrs) {
      const localAttrName = stripXmlNamespacePrefix(attr.lowerName);
      if (isEventAttributeName(localAttrName)) {
        continue;
      }
      if (
        SVG_URI_ATTRIBUTES.has(localAttrName) &&
        attr.value !== undefined &&
        isDangerousUriValue(attr.value)
      ) {
        continue;
      }
      if (
        localAttrName === "style" &&
        attr.value !== undefined &&
        hasDangerousCssValue(attr.value)
      ) {
        continue;
      }
      safeAttrs.push(attr.rawText);
    }

    const attrsSuffix = safeAttrs.length > 0 ? ` ${safeAttrs.join(" ")}` : "";
    if (localLowerTag === "style" && !selfClosing) {
      const closeInfo = findStyleClosingTag(svgText, gt + 1);
      if (closeInfo === null) {
        break;
      }
      const styleBody = svgText.slice(gt + 1, closeInfo.closeLt);
      const unwrappedBody = styleBody
        .replaceAll("<![CDATA[", "")
        .replaceAll("]]>", "");
      if (
        !unwrappedBody.includes("<") &&
        !hasDangerousCssValue(styleBody) &&
        !hasDangerousCssValue(unwrappedBody)
      ) {
        out.push(
          `<${tagName}${attrsSuffix}>${styleBody}</${closeInfo.closeTagName}>`,
        );
      }
      i = closeInfo.closeGt + 1;
      continue;
    }

    const closeToken = selfClosing ? "/>" : ">";
    out.push(`<${tagName}${attrsSuffix}${closeToken}`);
    i = gt + 1;
  }

  return out.join("");
}

/**
 * Sanitizes an untrusted SVG string and encodes it as a CSP-safe `data:image/svg+xml` URI.
 *
 * @param svgText Raw UTF-8 SVG document text.
 * @returns Sanitized UTF-8 percent-encoded `data:image/svg+xml;charset=utf-8,...` URL.
 */
export function svgToSafeDataUrl(svgText: string): string {
  const sanitized = sanitizeReaderSvg(svgText);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sanitized)}`;
}

function stripAllTagsAndScriptsToPlainText(rawFragment: string): string {
  const out: string[] = [];
  const skippedStack: string[] = [];
  let i = 0;

  while (i < rawFragment.length) {
    const lt = rawFragment.indexOf("<", i);
    if (lt === -1) {
      if (skippedStack.length === 0) {
        out.push(rawFragment.slice(i));
      }
      break;
    }

    if (lt > i && skippedStack.length === 0) {
      out.push(rawFragment.slice(i, lt));
    }

    if (rawFragment.startsWith("<!--", lt)) {
      const commentEnd = rawFragment.indexOf("-->", lt + 4);
      i = commentEnd === -1 ? rawFragment.length : commentEnd + 3;
      continue;
    }

    if (rawFragment.startsWith("<![CDATA[", lt)) {
      const cdataEnd = rawFragment.indexOf("]]>", lt + 9);
      const inner = rawFragment.slice(
        lt + 9,
        cdataEnd === -1 ? rawFragment.length : cdataEnd,
      );
      if (skippedStack.length === 0) {
        out.push(inner);
      }
      i = cdataEnd === -1 ? rawFragment.length : cdataEnd + 3;
      continue;
    }

    const scanResult = scanTagCloseIndex(rawFragment, lt);
    if (scanResult.hasNestedLt || scanResult.gtIndex === -1) {
      i = lt + 1;
      continue;
    }

    const gt = scanResult.gtIndex;
    const trimmed = rawFragment.slice(lt + 1, gt).trim();
    if (trimmed.startsWith("?") || trimmed.startsWith("!")) {
      i = gt + 1;
      continue;
    }

    const isClosing = trimmed.startsWith("/");
    const body = isClosing ? trimmed.slice(1).trimStart() : trimmed;
    let nameEnd = 0;
    while (nameEnd < body.length && !/[\s/>]/.test(body[nameEnd]!)) {
      nameEnd += 1;
    }
    const localTag = stripXmlNamespacePrefix(
      body.slice(0, nameEnd).toLowerCase(),
    );

    if (isClosing) {
      if (localTag === "script" || localTag === "style") {
        const idx = skippedStack.lastIndexOf(localTag);
        if (idx !== -1) {
          skippedStack.splice(idx);
        }
      }
    } else if (!body.endsWith("/")) {
      if (localTag === "script" || localTag === "style") {
        skippedStack.push(localTag);
      }
    }

    i = gt + 1;
  }

  return out.join("");
}

function sanitizeXmlFieldText(rawInner: string): string {
  const firstPass = stripAllTagsAndScriptsToPlainText(rawInner);
  const decoded = decodeHtmlEntities(firstPass);
  const secondPass = stripAllTagsAndScriptsToPlainText(decoded);
  return secondPass.replaceAll("\r\n", "\n").trim();
}

const COMIC_INFO_FIELDS: ReadonlySet<string> = new Set([
  "title",
  "series",
  "number",
  "summary",
  "manga",
  "pagecount",
]);

/**
 * Parses an untrusted `ComicInfo.xml` string in linear `O(N)` time, stripping
 * `<!DOCTYPE>`/`<!ENTITY>` declarations, processing instructions, scripts, HTML tags,
 * and entity-encoded markup to produce safe plain-text metadata and reading-direction hints.
 *
 * Complexity: Time `O(N)`, Space `O(N)`.
 *
 * @param xmlText Raw UTF-8 `ComicInfo.xml` text.
 * @returns Sanitized `ComicInfoMetadata` record.
 */
export function parseSanitizedComicInfoXml(xmlText: string): ComicInfoMetadata {
  const extracted = new Map<string, string>();
  const skippedStack: string[] = [];
  let activeField: string | null = null;
  let activeStart = 0;
  let i = 0;

  while (i < xmlText.length) {
    const lt = xmlText.indexOf("<", i);
    if (lt === -1) {
      break;
    }

    if (xmlText.startsWith("<!--", lt)) {
      const commentEnd = xmlText.indexOf("-->", lt + 4);
      i = commentEnd === -1 ? xmlText.length : commentEnd + 3;
      continue;
    }

    if (xmlText.startsWith("<![CDATA[", lt)) {
      const cdataEnd = xmlText.indexOf("]]>", lt + 9);
      i = cdataEnd === -1 ? xmlText.length : cdataEnd + 3;
      continue;
    }

    const scanResult = scanTagCloseIndex(xmlText, lt);
    if (scanResult.hasNestedLt || scanResult.gtIndex === -1) {
      i = lt + 1;
      continue;
    }

    const gt = scanResult.gtIndex;
    const trimmed = xmlText.slice(lt + 1, gt).trim();

    if (trimmed.startsWith("?")) {
      i = gt + 1;
      continue;
    }

    if (trimmed.startsWith("!")) {
      if (trimmed.slice(1).trimStart().toUpperCase().startsWith("DOCTYPE")) {
        i = scanDoctypeEndIndex(xmlText, lt) + 1;
      } else {
        i = gt + 1;
      }
      continue;
    }

    const isClosing = trimmed.startsWith("/");
    const body = isClosing ? trimmed.slice(1).trimStart() : trimmed;
    let nameEnd = 0;
    while (nameEnd < body.length && !/[\s/>]/.test(body[nameEnd]!)) {
      nameEnd += 1;
    }
    const localTag = stripXmlNamespacePrefix(
      body.slice(0, nameEnd).toLowerCase(),
    );

    if (isClosing) {
      if (localTag === "script" || localTag === "style") {
        const idx = skippedStack.lastIndexOf(localTag);
        if (idx !== -1) {
          skippedStack.splice(idx);
        }
      } else if (
        skippedStack.length === 0 &&
        activeField !== null &&
        localTag === activeField
      ) {
        const cleaned = sanitizeXmlFieldText(xmlText.slice(activeStart, lt));
        if (cleaned.length > 0 && !extracted.has(activeField)) {
          extracted.set(activeField, cleaned);
        }
        activeField = null;
      }
      i = gt + 1;
      continue;
    }

    const selfClosing = body.endsWith("/");
    if (localTag === "script" || localTag === "style") {
      if (!selfClosing) {
        skippedStack.push(localTag);
      }
      i = gt + 1;
      continue;
    }

    if (
      skippedStack.length === 0 &&
      activeField === null &&
      !selfClosing &&
      COMIC_INFO_FIELDS.has(localTag)
    ) {
      activeField = localTag;
      activeStart = gt + 1;
    }

    i = gt + 1;
  }

  const title = extracted.get("title");
  const series = extracted.get("series");
  const number = extracted.get("number");
  const summary = extracted.get("summary");
  const manga = extracted.get("manga");
  const rawPageCount = extracted.get("pagecount");

  let pageCount: number | undefined;
  if (rawPageCount !== undefined && /^\d+$/.test(rawPageCount)) {
    const parsedCount = Number.parseInt(rawPageCount, 10);
    if (Number.isSafeInteger(parsedCount) && parsedCount >= 0) {
      pageCount = parsedCount;
    }
  }

  let readingDirection: ReadingDirection | undefined;
  if (manga !== undefined) {
    const normalizedManga = manga.toLowerCase();
    if (normalizedManga === "yes" || normalizedManga === "yesandrighttoleft") {
      readingDirection = "rtl";
    } else if (normalizedManga === "no") {
      readingDirection = "ltr";
    }
  }

  return {
    ...(title !== undefined ? { title } : {}),
    ...(series !== undefined ? { series } : {}),
    ...(number !== undefined ? { number } : {}),
    ...(summary !== undefined ? { summary } : {}),
    ...(manga !== undefined ? { manga } : {}),
    ...(readingDirection !== undefined ? { readingDirection } : {}),
    ...(pageCount !== undefined ? { pageCount } : {}),
  };
}
