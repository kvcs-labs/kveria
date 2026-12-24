import { inflateRawSync } from "node:zlib";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import {
  EbookParseError,
  MAX_EBOOK_BLOCKS,
  MAX_EBOOK_CHAPTERS,
  MAX_EBOOK_IMAGE_BYTES,
  MAX_EBOOK_IMAGES,
  MAX_EBOOK_INPUT_BYTES,
  MAX_EBOOK_TEXT_CHARS,
  MAX_EBOOK_TOC_ENTRIES,
  MAX_EBOOK_TOTAL_IMAGE_BYTES,
  MAX_EBOOK_UNCOMPRESSED_BYTES,
  MAX_EBOOK_ZIP_ENTRIES,
  svgToSafeDataUrl,
  type EbookBlock,
  type EbookChapter,
  type EbookDocument,
  type EbookFormat,
  type EbookImage,
  type EbookMetadata,
  type EbookTable,
  type EbookTableCell,
  type EbookTableRow,
  type EbookTocEntry,
  type EbookTocItem,
} from "@kveria/reader";
import {
  createZipLoader,
  type Book,
  type DOMAdapter,
  type TextBlock,
  type URLFactory,
  type XMLAttr,
  type XMLDocument,
  type XMLElement,
} from "rebook";
import { epub } from "rebook/parsers/epub";
import { mobi } from "rebook/parsers/mobi";

/** Options controlling bounded main-process ebook parsing. */
export interface ParseEbookOptions {
  readonly fileName?: string;
  readonly format?: EbookFormat;
  readonly maxInputBytes?: number;
  readonly maxChapters?: number;
  readonly maxBlocks?: number;
  readonly maxTextChars?: number;
  readonly maxImages?: number;
  readonly maxImageBytes?: number;
  readonly maxTotalImageBytes?: number;
  readonly maxTocEntries?: number;
  readonly maxZipEntries?: number;
  readonly maxUncompressedBytes?: number;
}

interface ResolvedEbookLimits {
  readonly maxInputBytes: number;
  readonly maxChapters: number;
  readonly maxBlocks: number;
  readonly maxTextChars: number;
  readonly maxImages: number;
  readonly maxImageBytes: number;
  readonly maxTotalImageBytes: number;
  readonly maxTocEntries: number;
  readonly maxZipEntries: number;
  readonly maxUncompressedBytes: number;
}

const EBOOK_EXTENSION_FORMATS: Readonly<Record<string, EbookFormat>> = {
  ".epub": "epub",
  ".mobi": "mobi",
  ".azw3": "azw3",
  ".azw": "azw",
};

const ALLOWED_FONT_OBFUSCATION_ALGORITHMS: ReadonlySet<string> = new Set([
  "http://www.idpf.org/2008/embedding",
  "http://ns.adobe.com/pdf/enc#RC",
]);

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder("utf-8");

interface RawXmldomNodeList {
  readonly length: number;
  item(index: number): RawXmldomNode | null;
}

interface RawXmldomAttrMap {
  readonly length: number;
  item(index: number): RawXmldomAttr | null;
}

interface RawXmldomAttr {
  readonly localName: string;
  readonly namespaceURI: string | null;
  readonly value: string;
}

interface RawXmldomNode {
  readonly nodeType: number;
  textContent: string | null;
  readonly parentNode: RawXmldomNode | null;
  readonly childNodes: RawXmldomNodeList;
}

interface RawXmldomElement extends RawXmldomNode {
  readonly localName: string;
  readonly namespaceURI: string | null;
  readonly attributes: RawXmldomAttrMap;
  readonly ownerDocument: RawXmldomDocument | null;
  getAttribute(name: string): string | null;
  getAttributeNS(namespace: string | null, name: string): string | null;
  hasAttribute(name: string): boolean;
  setAttribute(name: string, value: string): void;
  setAttributeNS(
    namespace: string | null,
    qualifiedName: string,
    value: string,
  ): void;
  getElementsByTagNameNS(namespace: string, name: string): RawXmldomNodeList;
  getElementsByTagName(name: string): RawXmldomNodeList;
  lookupNamespaceURI(prefix: string | null): string | null;
  lookupPrefix(namespace: string): string | null;
}

interface RawXmldomDocument extends RawXmldomNode {
  readonly documentElement: RawXmldomElement | null;
  getElementById(id: string): RawXmldomElement | null;
  getElementsByTagNameNS(namespace: string, name: string): RawXmldomNodeList;
  getElementsByTagName(name: string): RawXmldomNodeList;
  lookupNamespaceURI(prefix: string | null): string | null;
  lookupPrefix(namespace: string): string | null;
}

function nodeListToArray(list: RawXmldomNodeList): RawXmldomNode[] {
  const result: RawXmldomNode[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list.item(i);
    if (item !== null) {
      result.push(item);
    }
  }
  return result;
}

function getRawElementChildren(element: RawXmldomElement): RawXmldomElement[] {
  const children: RawXmldomElement[] = [];
  for (let i = 0; i < element.childNodes.length; i += 1) {
    const child = element.childNodes.item(i);
    if (child !== null && child.nodeType === 1) {
      children.push(child as RawXmldomElement);
    }
  }
  return children;
}

function normalizeHTMLVoidTags(str: string): string {
  return str.replace(
    /<(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)(\s[^<>]*?)?>/gi,
    (match, tagName: string, attrs = "") =>
      match.endsWith("/>") ? match : `<${tagName}${attrs}/>`,
  );
}

class XmldomXMLElement implements XMLElement {
  readonly el: RawXmldomElement;

  constructor(el: RawXmldomElement) {
    this.el = el;
  }

  get nodeType(): 1 {
    return 1;
  }

  get localName(): string {
    return this.el.localName;
  }

  get namespaceURI(): string | null {
    return this.el.namespaceURI;
  }

  get parentNode(): XMLElement | null {
    const parent = this.el.parentNode;
    return parent !== null && parent.nodeType === 1
      ? new XmldomXMLElement(parent as RawXmldomElement)
      : null;
  }

  get children(): XMLElement[] {
    return getRawElementChildren(this.el).map(
      (child) => new XmldomXMLElement(child),
    );
  }

  get textContent(): string | null {
    return this.el.textContent;
  }

  set textContent(value: string | null) {
    // @xmldom accepts null to clear text content.
    this.el.textContent = value;
  }

  get attributes(): XMLAttr[] {
    const result: XMLAttr[] = [];
    for (let i = 0; i < this.el.attributes.length; i += 1) {
      const attr = this.el.attributes.item(i);
      if (attr !== null) {
        result.push({
          localName: attr.localName,
          namespaceURI: attr.namespaceURI,
          value: attr.value,
        });
      }
    }
    return result;
  }

  getAttribute(name: string): string | null {
    return this.el.getAttribute(name) ?? null;
  }

  getAttributeNS(namespace: string | null, name: string): string | null {
    return this.el.getAttributeNS(namespace, name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.el.hasAttribute(name);
  }

  setAttribute(name: string, value: string): void {
    this.el.setAttribute(name, value);
  }

  setAttributeNS(
    namespace: string | null,
    qualifiedName: string,
    value: string,
  ): void {
    this.el.setAttributeNS(namespace, qualifiedName, value);
  }

  querySelector(selector: string): XMLElement | null {
    if (selector.startsWith("#")) {
      const document = this.el.ownerDocument;
      if (document !== null) {
        const element = document.getElementById(selector.slice(1));
        return element !== null ? new XmldomXMLElement(element) : null;
      }
      return null;
    }
    const attrMatch = selector.match(/^\[(\w+)="([^"]+)"\]$/);
    if (attrMatch !== null) {
      const attrName = attrMatch[1]!;
      const attrValue = attrMatch[2]!;
      const found = this.findByAttribute(attrName, attrValue);
      return found !== null ? new XmldomXMLElement(found) : null;
    }
    return null;
  }

  querySelectorAll(selector: string): XMLElement[] {
    if (/^[a-zA-Z][\w-]*$/.test(selector)) {
      return nodeListToArray(this.el.getElementsByTagName(selector)).map(
        (element) => new XmldomXMLElement(element as RawXmldomElement),
      );
    }
    if (selector.startsWith("[")) {
      const results: RawXmldomElement[] = [];
      this.collectByAttribute(selector, results);
      return results.map((element) => new XmldomXMLElement(element));
    }
    return [];
  }

  getElementsByTagNameNS(namespace: string, name: string): XMLElement[] {
    return nodeListToArray(this.el.getElementsByTagNameNS(namespace, name)).map(
      (element) => new XmldomXMLElement(element as RawXmldomElement),
    );
  }

  getElementsByTagName(name: string): XMLElement[] {
    return nodeListToArray(this.el.getElementsByTagName(name)).map(
      (element) => new XmldomXMLElement(element as RawXmldomElement),
    );
  }

  get ownerDocument(): XMLDocument | null {
    return this.el.ownerDocument !== null
      ? new XmldomXMLDocument(this.el.ownerDocument)
      : null;
  }

  lookupNamespaceURI(prefix: string | null): string | null {
    return this.el.lookupNamespaceURI(prefix);
  }

  lookupPrefix(namespace: string): string | null {
    return this.el.lookupPrefix(namespace);
  }

  private findByAttribute(
    name: string,
    value: string,
  ): RawXmldomElement | null {
    if (this.el.getAttribute(name) === value) {
      return this.el;
    }
    for (const child of getRawElementChildren(this.el)) {
      const found = new XmldomXMLElement(child).findByAttribute(name, value);
      if (found !== null) {
        return found;
      }
    }
    return null;
  }

  private collectByAttribute(
    selector: string,
    results: RawXmldomElement[],
  ): void {
    const attrMatch = selector.match(/^\[(?:\*\|)?(\w+)\]/);
    if (attrMatch !== null) {
      this.collectWithAttribute(attrMatch[1]!, results);
    }
  }

  private collectWithAttribute(
    attrName: string,
    results: RawXmldomElement[],
  ): void {
    if (
      this.el.hasAttribute(attrName) ||
      this.el.getAttributeNS("http://www.w3.org/1999/xlink", attrName) !== null
    ) {
      results.push(this.el);
    }
    for (const child of getRawElementChildren(this.el)) {
      new XmldomXMLElement(child).collectWithAttribute(attrName, results);
    }
  }
}

class XmldomXMLDocument implements XMLDocument {
  readonly doc: RawXmldomDocument;

  constructor(doc: RawXmldomDocument) {
    this.doc = doc;
  }

  get documentElement(): XMLElement {
    const element = this.doc.documentElement;
    if (element === null) {
      throw new Error("XML document has no document element.");
    }
    return new XmldomXMLElement(element);
  }

  getElementById(id: string): XMLElement | null {
    const element = this.doc.getElementById(id);
    return element !== null ? new XmldomXMLElement(element) : null;
  }

  getElementsByTagNameNS(namespace: string, name: string): XMLElement[] {
    return nodeListToArray(
      this.doc.getElementsByTagNameNS(namespace, name),
    ).map((element) => new XmldomXMLElement(element as RawXmldomElement));
  }

  getElementsByTagName(name: string): XMLElement[] {
    return nodeListToArray(this.doc.getElementsByTagName(name)).map(
      (element) => new XmldomXMLElement(element as RawXmldomElement),
    );
  }

  querySelector(selector: string): XMLElement | null {
    if (selector === "parsererror") {
      return null;
    }
    if (selector.startsWith("#")) {
      return this.getElementById(selector.slice(1));
    }
    if (/^[a-zA-Z][\w-]*$/.test(selector)) {
      const elements = this.doc.getElementsByTagName(selector);
      if (elements.length > 0) {
        const first = elements.item(0);
        if (first !== null) {
          return new XmldomXMLElement(first as RawXmldomElement);
        }
      }
    }
    return null;
  }

  querySelectorAll(selector: string): XMLElement[] {
    if (/^[a-zA-Z][\w-]*$/.test(selector)) {
      return nodeListToArray(this.doc.getElementsByTagName(selector)).map(
        (element) => new XmldomXMLElement(element as RawXmldomElement),
      );
    }
    const tagAttrMatch = selector.match(/^(\w+)\[(\w+)\]$/);
    if (tagAttrMatch !== null) {
      const tagName = tagAttrMatch[1]!;
      const attrName = tagAttrMatch[2]!;
      const elements = this.doc.getElementsByTagName(tagName);
      const results: XMLElement[] = [];
      for (let i = 0; i < elements.length; i += 1) {
        const element = elements.item(i);
        if (
          element !== null &&
          (element as RawXmldomElement).hasAttribute(attrName)
        ) {
          results.push(new XmldomXMLElement(element as RawXmldomElement));
        }
      }
      return results;
    }
    const attrMatch = selector.match(
      /^\[(?:\*\|)?(\w+)\](?::not\(\[\w+\]\))?$/,
    );
    if (attrMatch !== null) {
      return this.findAllWithAttribute(attrMatch[1]!);
    }
    return [];
  }

  lookupNamespaceURI(prefix: string | null): string | null {
    return this.doc.lookupNamespaceURI(prefix);
  }

  lookupPrefix(namespace: string): string | null {
    return this.doc.lookupPrefix(namespace);
  }

  toNative(): unknown {
    return this.doc;
  }

  private findAllWithAttribute(attrName: string): XMLElement[] {
    const results: XMLElement[] = [];
    const walk = (element: RawXmldomElement): void => {
      if (
        element.hasAttribute(attrName) ||
        (attrName === "href" &&
          element.getAttributeNS("http://www.w3.org/1999/xlink", "href") !==
            null)
      ) {
        results.push(new XmldomXMLElement(element));
      }
      for (const child of getRawElementChildren(element)) {
        walk(child);
      }
    };
    if (this.doc.documentElement !== null) {
      walk(this.doc.documentElement);
    }
    return results;
  }
}

class EbookDomAdapter implements DOMAdapter {
  private createParser(): DOMParser {
    return new DOMParser({
      onError(level: "warning" | "error" | "fatalError", message: string) {
        if (level === "fatalError") {
          throw new Error(message);
        }
      },
    });
  }

  parseXML(str: string): XMLDocument {
    const parser = this.createParser();
    const doc = parser.parseFromString(
      str,
      "application/xml",
    ) as unknown as RawXmldomDocument;
    return new XmldomXMLDocument(doc);
  }

  parseHTML(str: string, _mimeType = "text/html"): XMLDocument {
    const parser = this.createParser();
    const doc = parser.parseFromString(
      normalizeHTMLVoidTags(str),
      "text/html",
    ) as unknown as RawXmldomDocument;
    return new XmldomXMLDocument(doc);
  }

  serialize(doc: XMLDocument): string {
    const nativeDocument = doc.toNative?.();
    if (nativeDocument === undefined) {
      throw new Error("XMLDocument does not support toNative().");
    }
    const serializer = new XMLSerializer();
    const serializable = nativeDocument as Parameters<
      XMLSerializer["serializeToString"]
    >[0];
    return serializer.serializeToString(serializable);
  }

  getChildNodes(element: XMLElement): (
    | XMLElement
    | {
        readonly nodeType: 3;
        readonly textContent: string;
        readonly parentNode: XMLElement | null;
      }
  )[] {
    if (!(element instanceof XmldomXMLElement)) {
      return [];
    }
    const results: (
      | XMLElement
      | {
          readonly nodeType: 3;
          readonly textContent: string;
          readonly parentNode: XMLElement | null;
        }
    )[] = [];
    for (let i = 0; i < element.el.childNodes.length; i += 1) {
      const child = element.el.childNodes.item(i);
      if (child === null) {
        continue;
      }
      if (child.nodeType === 1) {
        results.push(new XmldomXMLElement(child as RawXmldomElement));
      } else if (child.nodeType === 3) {
        results.push({
          nodeType: 3,
          textContent: child.textContent ?? "",
          parentNode: element,
        });
      }
    }
    return results;
  }
}

interface StoredResource {
  readonly data: unknown;
  readonly mimeType: string;
}

class EbookResourceStore implements URLFactory {
  private readonly resources = new Map<string, StoredResource>();
  private counter = 0;

  createURL(data: unknown, mimeType = "application/octet-stream"): string {
    const url = `kveria-ebook-resource://${this.counter}`;
    this.counter += 1;
    this.resources.set(url, { data, mimeType });
    return url;
  }

  revokeURL(url: string): void {
    this.resources.delete(url);
  }

  get(url: string): StoredResource | undefined {
    return this.resources.get(url);
  }

  has(url: string): boolean {
    return this.resources.has(url);
  }
}

function resolveLimits(options: ParseEbookOptions): ResolvedEbookLimits {
  return {
    maxInputBytes: options.maxInputBytes ?? MAX_EBOOK_INPUT_BYTES,
    maxChapters: options.maxChapters ?? MAX_EBOOK_CHAPTERS,
    maxBlocks: options.maxBlocks ?? MAX_EBOOK_BLOCKS,
    maxTextChars: options.maxTextChars ?? MAX_EBOOK_TEXT_CHARS,
    maxImages: options.maxImages ?? MAX_EBOOK_IMAGES,
    maxImageBytes: options.maxImageBytes ?? MAX_EBOOK_IMAGE_BYTES,
    maxTotalImageBytes:
      options.maxTotalImageBytes ?? MAX_EBOOK_TOTAL_IMAGE_BYTES,
    maxTocEntries: options.maxTocEntries ?? MAX_EBOOK_TOC_ENTRIES,
    maxZipEntries: options.maxZipEntries ?? MAX_EBOOK_ZIP_ENTRIES,
    maxUncompressedBytes:
      options.maxUncompressedBytes ?? MAX_EBOOK_UNCOMPRESSED_BYTES,
  };
}

function getFileNameExtension(fileName: string): string {
  const baseName = fileName.trim().split(/[\\/]/).pop() ?? "";
  const dotIndex = baseName.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === baseName.length - 1) {
    return "";
  }
  return baseName.slice(dotIndex).toLowerCase();
}

/**
 * Resolves a normalized ebook format from a filename extension.
 *
 * @param fileName File name or path ending with `.epub`, `.mobi`, `.azw3`, or `.azw`.
 * @returns Canonical `EbookFormat` or `null` for unsupported extensions.
 */
export function getEbookFormatFromFileName(
  fileName: string,
): EbookFormat | null {
  return EBOOK_EXTENSION_FORMATS[getFileNameExtension(fileName)] ?? null;
}

/**
 * Checks whether a filename has a supported ebook extension.
 *
 * @param fileName File name or path.
 * @returns `true` for `.epub`, `.mobi`, `.azw3`, and `.azw` files.
 */
export function isEbookFileName(fileName: string): boolean {
  return getEbookFormatFromFileName(fileName) !== null;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function hasZipSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

function readAscii(bytes: Uint8Array, start: number, length: number): string {
  if (start < 0 || start + length > bytes.length) {
    return "";
  }
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += String.fromCharCode(bytes[start + i]!);
  }
  return out;
}

function hasMobiSignature(bytes: Uint8Array): boolean {
  return bytes.length >= 68 && readAscii(bytes, 60, 8) === "BOOKMOBI";
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  );
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! << 8) | bytes[offset + 1]!;
}

function assertMobiNotEncrypted(bytes: Uint8Array): void {
  if (bytes.length < 82) {
    throw new EbookParseError(
      "CORRUPT_FILE",
      "MOBI/AZW file is truncated before its record table.",
    );
  }
  const recordZeroOffset = readUint32BE(bytes, 78);
  if (recordZeroOffset + 14 > bytes.length) {
    throw new EbookParseError(
      "CORRUPT_FILE",
      "MOBI/AZW record 0 offset is outside the file.",
    );
  }
  const encryptionType = readUint16BE(bytes, recordZeroOffset + 12);
  if (encryptionType !== 0) {
    throw new EbookParseError(
      "ENCRYPTED_DRM",
      `Encrypted MOBI/AZW DRM is not supported (encryption type ${encryptionType}).`,
    );
  }
}

function assertZipActualUncompressedSize(
  arrayBuffer: ArrayBuffer,
  maxUncompressedBytes: number,
  maxZipEntries: number,
): void {
  const view = new DataView(arrayBuffer);
  const bytes = new Uint8Array(arrayBuffer);
  const totalLen = bytes.byteLength;
  const minEocdOffset = Math.max(0, totalLen - 65_557);
  let eocdOffset = -1;
  for (let i = totalLen - 22; i >= minEocdOffset; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new EbookParseError(
      "CORRUPT_FILE",
      "EPUB archive is missing a valid ZIP end-of-central-directory record.",
    );
  }
  const entryCount = view.getUint16(eocdOffset + 10, true);
  if (entryCount > maxZipEntries) {
    throw new EbookParseError(
      "LIMIT_EXCEEDED",
      `EPUB archive exceeds the ${maxZipEntries}-entry limit.`,
    );
  }
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  let cursor = cdOffset;
  let totalActualBytes = 0;
  for (let i = 0; i < entryCount; i += 1) {
    if (cursor + 46 > totalLen || view.getUint32(cursor, true) !== 0x02014b50) {
      throw new EbookParseError(
        "CORRUPT_FILE",
        "EPUB archive contains a truncated or invalid ZIP central directory.",
      );
    }
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);
    cursor += 46 + nameLen + extraLen + commentLen;
    if (
      localHeaderOffset + 30 > totalLen ||
      view.getUint32(localHeaderOffset, true) !== 0x04034b50
    ) {
      throw new EbookParseError(
        "CORRUPT_FILE",
        "EPUB archive contains an invalid ZIP local file header offset.",
      );
    }
    const localMethod = view.getUint16(localHeaderOffset + 8, true);
    const localCompressedSize = view.getUint32(localHeaderOffset + 18, true);
    if (
      localMethod !== method ||
      ((flags & 0x08) === 0 && localCompressedSize !== compressedSize)
    ) {
      throw new EbookParseError(
        "CORRUPT_FILE",
        "EPUB ZIP local and central headers disagree on entry metadata.",
      );
    }
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > totalLen) {
      throw new EbookParseError(
        "CORRUPT_FILE",
        "EPUB ZIP entry extends past archive boundary.",
      );
    }
    const remaining = maxUncompressedBytes - totalActualBytes;
    if (method === 0) {
      if (compressedSize > remaining) {
        throw new EbookParseError(
          "LIMIT_EXCEEDED",
          "EPUB archive exceeds the maximum uncompressed byte size.",
        );
      }
      totalActualBytes += compressedSize;
    } else if (method === 8) {
      let inflated: Buffer;
      try {
        inflated = inflateRawSync(bytes.subarray(dataStart, dataEnd), {
          maxOutputLength: Math.max(1, remaining),
        });
      } catch (err: unknown) {
        const code =
          typeof err === "object" && err !== null
            ? (err as { readonly code?: unknown }).code
            : undefined;
        if (code === "ERR_BUFFER_TOO_LARGE") {
          throw new EbookParseError(
            "LIMIT_EXCEEDED",
            "EPUB archive exceeds the maximum uncompressed byte size.",
          );
        }
        throw new EbookParseError(
          "CORRUPT_FILE",
          "EPUB archive contains invalid compressed entry data.",
        );
      }
      if (inflated.byteLength > remaining) {
        throw new EbookParseError(
          "LIMIT_EXCEEDED",
          "EPUB archive exceeds the maximum uncompressed byte size.",
        );
      }
      totalActualBytes += inflated.byteLength;
    }
  }
}

async function assertEpubNotEncrypted(
  arrayBuffer: ArrayBuffer,
  limits: ResolvedEbookLimits,
): Promise<void> {
  const loader = await createZipLoader(arrayBuffer);
  const entries = loader.entries;
  if (entries.length === 0) {
    throw new EbookParseError("CORRUPT_FILE", "EPUB archive has no entries.");
  }
  if (entries.length > limits.maxZipEntries) {
    throw new EbookParseError(
      "LIMIT_EXCEEDED",
      `EPUB archive exceeds the ${limits.maxZipEntries}-entry limit.`,
    );
  }
  let totalUncompressedBytes = 0;
  const filenames = new Set<string>();
  for (const entry of entries) {
    filenames.add(entry.filename);
    const entrySize =
      Number.isFinite(entry.size) && entry.size > 0 ? entry.size : 0;
    totalUncompressedBytes += entrySize;
    if (totalUncompressedBytes > limits.maxUncompressedBytes) {
      throw new EbookParseError(
        "LIMIT_EXCEEDED",
        "EPUB archive exceeds the maximum uncompressed byte size.",
      );
    }
  }
  assertZipActualUncompressedSize(
    arrayBuffer,
    limits.maxUncompressedBytes,
    limits.maxZipEntries,
  );
  if (filenames.has("META-INF/rights.xml")) {
    throw new EbookParseError(
      "ENCRYPTED_DRM",
      "EPUB Adobe DRM rights manifest is not supported.",
    );
  }
  if (!filenames.has("META-INF/encryption.xml")) {
    return;
  }
  const encryptionXml = await loader.loadText("META-INF/encryption.xml");
  if (encryptionXml === null || encryptionXml.length === 0) {
    return;
  }
  const encryptedDataMatches =
    encryptionXml.match(/<(?:[A-Za-z0-9_-]+:)?EncryptedData\b/gi) ?? [];
  if (encryptedDataMatches.length === 0) {
    return;
  }
  const algorithms = Array.from(
    encryptionXml.matchAll(/\bAlgorithm\s*=\s*["']([^"']+)["']/gi),
    (match) => match[1]!,
  );
  const hasUnsupportedAlgorithm = algorithms.some(
    (algorithm) => !ALLOWED_FONT_OBFUSCATION_ALGORITHMS.has(algorithm),
  );
  if (
    hasUnsupportedAlgorithm ||
    algorithms.length < encryptedDataMatches.length
  ) {
    throw new EbookParseError(
      "ENCRYPTED_DRM",
      "Encrypted or DRM-protected EPUB content is not supported.",
    );
  }
  // Font obfuscation entries must not reference content documents or media.
  const cipherUris = Array.from(
    encryptionXml.matchAll(
      /<(?:[A-Za-z0-9_-]+:)?CipherReference\b[^>]*\bURI\s*=\s*["']([^"']+)["']/gi,
    ),
    (match) => match[1]!.toLowerCase(),
  );
  const obfuscatesContent = cipherUris.some((uri) =>
    /\.(?:x?html?|css|jpe?g|png|gif|webp|bmp|avif|txt|xml)$/.test(uri),
  );
  if (obfuscatesContent) {
    throw new EbookParseError(
      "ENCRYPTED_DRM",
      "EPUB content encryption is not supported.",
    );
  }
}

function mapParseError(error: unknown): EbookParseError {
  if (error instanceof EbookParseError) {
    return error;
  }
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : String(error);
  const code =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { readonly code?: unknown }).code === "string"
      ? (error as { readonly code: string }).code
      : "";
  if (name === "UnsupportedFormatError" || name === "UnsupportedInputError") {
    return new EbookParseError(
      "UNSUPPORTED_FORMAT",
      message.length > 0 ? message : "Unsupported ebook format.",
    );
  }
  if (/encrypt|password|\bdrm\b/i.test(message) || /encrypt/i.test(code)) {
    return new EbookParseError(
      "ENCRYPTED_DRM",
      message.length > 0 ? message : "Encrypted ebook.",
    );
  }
  return new EbookParseError(
    "CORRUPT_FILE",
    message.length > 0 ? message : "Unable to parse ebook.",
  );
}

function cleanInlineText(value: string, maxChars = 400): string {
  const normalized = value
    .replaceAll("\u0000", "")
    .replace(/\r\n?/g, "\n")
    .replace(/\s+/g, " ")
    .trim();
  return normalized.slice(0, maxChars);
}

function cleanBlockText(value: string, preserveLines: boolean): string {
  const stripped = value.replaceAll("\u0000", "").replace(/\r\n?/g, "\n");
  if (preserveLines) {
    return stripped.replace(/^\n+|\n+$/g, "");
  }
  return stripped
    .replace(/[\t\f\v ]+/g, " ")
    .replace(/\s*\n\s*/g, " ")
    .replace(/ {2,}/g, " ")
    .trim();
}

function cleanMultilineText(value: string, maxChars = 4000): string {
  const normalized = value
    .replaceAll("\u0000", "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
  return normalized.slice(0, maxChars);
}

function extractTextValue(value: unknown): string | undefined {
  if (typeof value === "string") {
    const cleaned = cleanInlineText(value);
    return cleaned.length > 0 ? cleaned : undefined;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const extracted = extractTextValue(item);
      if (extracted !== undefined) {
        return extracted;
      }
    }
    return undefined;
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    if ("name" in record) {
      const named = extractTextValue(record.name);
      if (named !== undefined) {
        return named;
      }
    }
    for (const key of ["en", "zh", "zh-CN", "ja", "und"]) {
      const candidate = record[key];
      if (typeof candidate === "string") {
        const cleaned = cleanInlineText(candidate);
        if (cleaned.length > 0) {
          return cleaned;
        }
      }
    }
    for (const candidate of Object.values(record)) {
      if (typeof candidate === "string") {
        const cleaned = cleanInlineText(candidate);
        if (cleaned.length > 0) {
          return cleaned;
        }
      }
    }
  }
  return undefined;
}

function extractContributorNames(value: unknown): string[] {
  const names: string[] = [];
  const pushName = (candidate: string | undefined): void => {
    if (candidate === undefined) {
      return;
    }
    const cleaned = cleanInlineText(candidate, 300);
    if (cleaned.length > 0 && !names.includes(cleaned)) {
      names.push(cleaned);
    }
  };
  if (Array.isArray(value)) {
    for (const item of value) {
      pushName(extractTextValue(item));
    }
  } else {
    pushName(extractTextValue(value));
  }
  return names;
}

function extractSubjectList(value: unknown): string[] | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const rawValues = Array.isArray(value) ? value : [value];
  const subjects: string[] = [];
  for (const raw of rawValues) {
    const cleaned = extractTextValue(raw);
    if (
      cleaned !== undefined &&
      cleaned.length > 0 &&
      !subjects.includes(cleaned)
    ) {
      subjects.push(cleaned);
    }
    if (subjects.length >= 64) {
      break;
    }
  }
  return subjects.length > 0 ? subjects : undefined;
}

function deriveFallbackTitle(fileName: string | undefined): string {
  if (fileName === undefined) {
    return "Untitled Book";
  }
  const baseName = fileName.trim().split(/[\\/]/).pop() ?? "";
  const dotIndex = baseName.lastIndexOf(".");
  const withoutExtension =
    dotIndex > 0 ? baseName.slice(0, dotIndex) : baseName;
  const cleaned = cleanInlineText(withoutExtension, 300);
  return cleaned.length > 0 ? cleaned : "Untitled Book";
}

function normalizeMetadata(
  rawMetadata: unknown,
  fileName: string | undefined,
): EbookMetadata {
  const record =
    typeof rawMetadata === "object" && rawMetadata !== null
      ? (rawMetadata as Record<string, unknown>)
      : {};
  const title = extractTextValue(record.title) ?? deriveFallbackTitle(fileName);
  const authors = extractContributorNames(record.author);
  const language = extractTextValue(record.language);
  const description =
    typeof record.description === "string"
      ? cleanMultilineText(record.description)
      : undefined;
  const publisher = extractTextValue(record.publisher);
  const identifier = extractTextValue(record.identifier);
  const subjects = extractSubjectList(record.subject);
  return {
    title,
    authors,
    ...(language !== undefined ? { language } : {}),
    ...(description !== undefined && description.length > 0
      ? { description }
      : {}),
    ...(publisher !== undefined ? { publisher } : {}),
    ...(identifier !== undefined ? { identifier } : {}),
    ...(subjects !== undefined ? { subjects } : {}),
  };
}

function normalizeImageDimension(
  value: number | undefined,
): number | undefined {
  if (
    value === undefined ||
    !Number.isFinite(value) ||
    value <= 0 ||
    value > 100_000
  ) {
    return undefined;
  }
  return Math.round(value);
}

function sniffRasterMime(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg";
  }
  if (bytes.length >= 6 && readAscii(bytes, 0, 6) === "GIF87a") {
    return "image/gif";
  }
  if (bytes.length >= 6 && readAscii(bytes, 0, 6) === "GIF89a") {
    return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    readAscii(bytes, 0, 4) === "RIFF" &&
    readAscii(bytes, 8, 4) === "WEBP"
  ) {
    return "image/webp";
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "image/bmp";
  }
  if (
    bytes.length >= 12 &&
    readAscii(bytes, 4, 4) === "ftyp" &&
    (readAscii(bytes, 8, 4) === "avif" || readAscii(bytes, 8, 4) === "avis")
  ) {
    return "image/avif";
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x00 &&
    bytes[2] === 0x01 &&
    bytes[3] === 0x00
  ) {
    return "image/x-icon";
  }
  return null;
}

function looksLikeSvgText(value: string): boolean {
  const trimmed = value.trimStart();
  if (!trimmed.startsWith("<")) {
    return false;
  }
  return /<svg[\s>]/i.test(trimmed.slice(0, 4096));
}

function normalizeImageMime(rawMime: string): string {
  const base = rawMime.split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "image/jpg") {
    return "image/jpeg";
  }
  return base;
}

async function toUint8Array(value: unknown): Promise<Uint8Array | null> {
  if (value instanceof Uint8Array) {
    return value;
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (typeof Blob !== "undefined" && value instanceof Blob) {
    return new Uint8Array(await value.arrayBuffer());
  }
  return null;
}

interface ImagePayload {
  readonly src: string;
  readonly byteLength: number;
}

async function convertImageData(
  data: unknown,
  rawMimeType: string,
): Promise<ImagePayload | null> {
  if (typeof data === "string") {
    if (!looksLikeSvgText(data)) {
      return null;
    }
    const sanitized = svgToSafeDataUrl(data);
    return {
      src: sanitized,
      byteLength: TEXT_ENCODER.encode(data).byteLength,
    };
  }
  const bytes = await toUint8Array(data);
  if (bytes === null || bytes.byteLength === 0) {
    return null;
  }
  let mime = normalizeImageMime(rawMimeType);
  if (mime === "image/svg+xml") {
    const svgText = TEXT_DECODER.decode(bytes);
    if (!looksLikeSvgText(svgText)) {
      return null;
    }
    return {
      src: svgToSafeDataUrl(svgText),
      byteLength: bytes.byteLength,
    };
  }
  if (
    mime.length === 0 ||
    mime === "application/octet-stream" ||
    !mime.startsWith("image/")
  ) {
    const sniffed = sniffRasterMime(bytes);
    if (sniffed === null) {
      const svgText = TEXT_DECODER.decode(bytes.subarray(0, 4096));
      if (looksLikeSvgText(svgText)) {
        return {
          src: svgToSafeDataUrl(TEXT_DECODER.decode(bytes)),
          byteLength: bytes.byteLength,
        };
      }
      return null;
    }
    mime = sniffed;
  }
  const allowedRasterMimes: ReadonlySet<string> = new Set([
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
    "image/bmp",
    "image/avif",
    "image/x-icon",
  ]);
  if (!allowedRasterMimes.has(mime)) {
    return null;
  }
  return {
    src: `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`,
    byteLength: bytes.byteLength,
  };
}

interface ResolvedImagePayload {
  readonly src: string;
  readonly byteLength: number;
}

interface EbookNormalizationContext {
  readonly resourceStore: EbookResourceStore;
  readonly limits: ResolvedEbookLimits;
  readonly imageCache: Map<string, ResolvedImagePayload | null>;
  imageCount: number;
  totalImageBytes: number;
  blockCount: number;
  textChars: number;
}

function acceptImagePayload(
  payload: ImagePayload | null,
  ctx: EbookNormalizationContext,
): ResolvedImagePayload | null {
  if (payload === null) {
    return null;
  }
  if (payload.byteLength <= 0) {
    return null;
  }
  if (payload.byteLength > ctx.limits.maxImageBytes) {
    throw new EbookParseError(
      "LIMIT_EXCEEDED",
      "Embedded image exceeds the maximum allowed image byte size.",
    );
  }
  if (ctx.imageCount + 1 > ctx.limits.maxImages) {
    throw new EbookParseError(
      "LIMIT_EXCEEDED",
      "Ebook exceeds the maximum allowed embedded image count.",
    );
  }
  if (
    ctx.totalImageBytes + payload.byteLength >
    ctx.limits.maxTotalImageBytes
  ) {
    throw new EbookParseError(
      "LIMIT_EXCEEDED",
      "Ebook exceeds the maximum cumulative embedded image byte size.",
    );
  }
  ctx.imageCount += 1;
  ctx.totalImageBytes += payload.byteLength;
  return { src: payload.src, byteLength: payload.byteLength };
}

async function resolveImageSource(
  source: string,
  ctx: EbookNormalizationContext,
): Promise<ResolvedImagePayload | null> {
  if (ctx.imageCache.has(source)) {
    return ctx.imageCache.get(source) ?? null;
  }
  let resolved: ResolvedImagePayload | null = null;
  if (ctx.resourceStore.has(source)) {
    const resource = ctx.resourceStore.get(source)!;
    const payload = await convertImageData(resource.data, resource.mimeType);
    resolved = acceptImagePayload(payload, ctx);
  } else if (looksLikeSvgText(source)) {
    const payload: ImagePayload = {
      src: svgToSafeDataUrl(source),
      byteLength: TEXT_ENCODER.encode(source).byteLength,
    };
    resolved = acceptImagePayload(payload, ctx);
  }
  ctx.imageCache.set(source, resolved);
  return resolved;
}

function createEbookImage(
  rawImage: NonNullable<TextBlock["image"]>,
  blockId: string,
  ctx: EbookNormalizationContext,
): Promise<EbookBlock | null> {
  const source = rawImage.src;
  if (source.length === 0) {
    return Promise.resolve(null);
  }
  return resolveImageSource(source, ctx).then((resolved) => {
    if (resolved === null) {
      return null;
    }
    const altText =
      cleanInlineText(rawImage.alt ?? rawImage.title ?? "", 300) || undefined;
    const width = normalizeImageDimension(
      rawImage.width ?? rawImage.style?.width,
    );
    const height = normalizeImageDimension(
      rawImage.height ?? rawImage.style?.height,
    );
    const image: EbookImage = {
      src: resolved.src,
      ...(altText !== undefined ? { alt: altText } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
    };
    return { id: blockId, kind: "image", image };
  });
}

function createEbookTableCell(rawCell: {
  readonly text: string;
  readonly header?: boolean;
  readonly colspan?: number;
  readonly rowspan?: number;
}): EbookTableCell {
  const colSpan =
    rawCell.colspan !== undefined &&
    Number.isInteger(rawCell.colspan) &&
    rawCell.colspan > 1 &&
    rawCell.colspan <= 100
      ? rawCell.colspan
      : undefined;
  const rowSpan =
    rawCell.rowspan !== undefined &&
    Number.isInteger(rawCell.rowspan) &&
    rawCell.rowspan > 1 &&
    rawCell.rowspan <= 100
      ? rawCell.rowspan
      : undefined;
  return {
    text: cleanInlineText(rawCell.text, 2000),
    ...(rawCell.header === true ? { header: true } : {}),
    ...(colSpan !== undefined ? { colSpan } : {}),
    ...(rowSpan !== undefined ? { rowSpan } : {}),
  };
}

function addTrackedText(text: string, ctx: EbookNormalizationContext): void {
  if (text.length === 0) {
    return;
  }
  ctx.textChars += text.length;
  if (ctx.textChars > ctx.limits.maxTextChars) {
    throw new EbookParseError(
      "LIMIT_EXCEEDED",
      "Ebook exceeds the maximum allowed text character count.",
    );
  }
}

function registerBlock(ctx: EbookNormalizationContext): void {
  ctx.blockCount += 1;
  if (ctx.blockCount > ctx.limits.maxBlocks) {
    throw new EbookParseError(
      "LIMIT_EXCEEDED",
      "Ebook exceeds the maximum allowed reading block count.",
    );
  }
}

async function normalizeChapterBlocks(
  rawBlocks: readonly TextBlock[],
  chapterIndex: number,
  ctx: EbookNormalizationContext,
): Promise<readonly EbookBlock[]> {
  const normalized: EbookBlock[] = [];
  let sequence = 0;
  const nextBlockId = (): string => {
    const id = `ch${chapterIndex}-b${sequence}`;
    sequence += 1;
    return id;
  };

  for (const rawBlock of rawBlocks) {
    if (rawBlock.type === "break") {
      continue;
    }
    if (rawBlock.type === "image") {
      const image = rawBlock.image;
      if (image === undefined) {
        continue;
      }
      const blockId = nextBlockId();
      const imageBlock = await createEbookImage(image, blockId, ctx);
      if (imageBlock !== null) {
        registerBlock(ctx);
        normalized.push(imageBlock);
      }
      continue;
    }
    if (rawBlock.type === "table") {
      const rawTable = rawBlock.table;
      if (rawTable === undefined || rawTable.rows.length === 0) {
        continue;
      }
      const rows: EbookTableRow[] = [];
      for (const rawRow of rawTable.rows) {
        rows.push({
          cells: rawRow.cells.map((cell) => createEbookTableCell(cell)),
        });
      }
      if (rows.length === 0) {
        continue;
      }
      const rowIndex = rawTable.rowIndex;
      if (rowIndex > 0 && normalized.length > 0) {
        const previous = normalized[normalized.length - 1];
        if (previous !== undefined && previous.kind === "table") {
          const mergedRows = [...(previous.table?.rows ?? []), ...rows];
          normalized[normalized.length - 1] = {
            ...previous,
            table: { rows: mergedRows },
          };
          for (const row of rows) {
            for (const cell of row.cells) {
              addTrackedText(cell.text, ctx);
            }
          }
          continue;
        }
      }
      const blockId = nextBlockId();
      const table: EbookTable = { rows };
      registerBlock(ctx);
      for (const row of rows) {
        for (const cell of row.cells) {
          addTrackedText(cell.text, ctx);
        }
      }
      normalized.push({ id: blockId, kind: "table", table });
      continue;
    }

    const rawText = rawBlock.segments.map((segment) => segment.text).join("");
    let kind: EbookBlock["kind"];
    let depth: number | undefined;
    let text: string;

    if (rawBlock.type === "chapter") {
      kind = "heading";
      depth = 1;
      text = cleanBlockText(rawText, false);
    } else if (rawBlock.type === "heading") {
      kind = "heading";
      depth = Math.max(1, Math.min(rawBlock.depth ?? 2, 6));
      text = cleanBlockText(rawText, false);
    } else if (rawBlock.type === "paragraph") {
      kind = "paragraph";
      text = cleanBlockText(rawText, false);
    } else if (rawBlock.type === "listItem") {
      kind = "list-item";
      depth = Math.max(0, Math.min(rawBlock.depth ?? 0, 10));
      text = cleanBlockText(rawText, false);
    } else if (rawBlock.type === "blockquote") {
      kind = "blockquote";
      text = cleanBlockText(rawText, false);
    } else if (rawBlock.type === "pre") {
      kind = "code";
      text = cleanBlockText(rawText, true);
    } else if (rawBlock.type === "separator") {
      kind = "separator";
      text = "";
    } else {
      continue;
    }

    if (kind !== "separator" && text.length === 0) {
      continue;
    }
    const blockId = nextBlockId();
    registerBlock(ctx);
    addTrackedText(text, ctx);
    normalized.push({
      id: blockId,
      kind,
      ...(depth !== undefined ? { depth } : {}),
      ...(kind !== "separator" ? { text } : {}),
    });
  }

  return normalized;
}

interface TocBuildResult {
  readonly toc: readonly EbookTocItem[];
  readonly tocFlat: readonly EbookTocEntry[];
  readonly labelByChapter: ReadonlyMap<number, string>;
}

function resolveChapterIndex(
  book: Book,
  href: string | undefined,
): number | null {
  if (
    href === undefined ||
    href.length === 0 ||
    book.resolveHref === undefined
  ) {
    return null;
  }
  try {
    const resolved = book.resolveHref(href);
    if (
      resolved !== null &&
      Number.isInteger(resolved.index) &&
      resolved.index >= 0 &&
      resolved.index < book.sections.length
    ) {
      return resolved.index;
    }
  } catch {
    return null;
  }
  return null;
}

interface RawTocItemLike {
  readonly label: string;
  readonly href: string;
  readonly subitems?: readonly RawTocItemLike[];
}

function buildToc(book: Book, limits: ResolvedEbookLimits): TocBuildResult {
  const tocFlat: EbookTocEntry[] = [];
  const labelByChapter = new Map<number, string>();
  let flatCounter = 0;

  const mapItems = (
    items: readonly RawTocItemLike[],
    depth: number,
  ): EbookTocItem[] => {
    if (depth > 64) {
      throw new EbookParseError(
        "LIMIT_EXCEEDED",
        "Ebook table of contents exceeds maximum nesting depth.",
      );
    }
    const mapped: EbookTocItem[] = [];
    for (const item of items) {
      flatCounter += 1;
      if (flatCounter > limits.maxTocEntries) {
        throw new EbookParseError(
          "LIMIT_EXCEEDED",
          "Ebook exceeds the maximum table-of-contents entry count.",
        );
      }
      const chapterIndex = resolveChapterIndex(book, item.href);
      const fallbackLabel =
        chapterIndex !== null
          ? `Chapter ${chapterIndex + 1}`
          : "Untitled section";
      const label = cleanInlineText(item.label, 300) || fallbackLabel;
      const id = `toc-${flatCounter - 1}`;
      const entry: EbookTocEntry = {
        id,
        label,
        chapterIndex,
        depth,
        ...(item.href.length > 0 ? { href: item.href } : {}),
      };
      tocFlat.push(entry);
      if (chapterIndex !== null && !labelByChapter.has(chapterIndex)) {
        labelByChapter.set(chapterIndex, label);
      }
      const children =
        item.subitems !== undefined && item.subitems.length > 0
          ? mapItems(item.subitems, depth + 1)
          : undefined;
      mapped.push({
        id,
        label,
        chapterIndex,
        ...(item.href.length > 0 ? { href: item.href } : {}),
        ...(children !== undefined && children.length > 0 ? { children } : {}),
      });
    }
    return mapped;
  };

  const rawToc: readonly RawTocItemLike[] = book.toc ?? [];
  const toc = mapItems(rawToc, 0);
  return { toc, tocFlat, labelByChapter };
}

function calculateChapterTitle(
  blocks: readonly EbookBlock[],
  chapterIndex: number,
  tocLabelByChapter: ReadonlyMap<number, string>,
): string {
  const heading = blocks.find(
    (block) => block.kind === "heading" && block.text !== undefined,
  );
  const headingText = heading?.text?.trim();
  if (headingText !== undefined && headingText.length > 0) {
    return cleanInlineText(headingText, 120);
  }
  const tocLabel = tocLabelByChapter.get(chapterIndex);
  if (tocLabel !== undefined && tocLabel.length > 0) {
    return cleanInlineText(tocLabel, 120);
  }
  return `Chapter ${chapterIndex + 1}`;
}

/**
 * Parses a DRM-free EPUB, MOBI, AZW3, or AZW byte buffer into the shared
 * browser-safe `EbookDocument` model. All parsing stays in memory with strict
 * input, archive-entry, chapter, block, text, and image limits; remote resources
 * are never fetched and DRM/encrypted content fails closed.
 *
 * @param bytes Raw ebook file bytes.
 * @param options File name/format hints and optional safety limit overrides.
 * @returns Normalized `EbookDocument` ready for IPC return and React rendering.
 * @throws {EbookParseError} For unsupported, encrypted, corrupt, oversized, empty, or over-limit books.
 */
export async function parseEbookDocument(
  bytes: Uint8Array,
  options: ParseEbookOptions = {},
): Promise<EbookDocument> {
  const limits = resolveLimits(options);
  if (bytes.byteLength === 0) {
    throw new EbookParseError("CORRUPT_FILE", "Ebook file is empty.");
  }
  if (bytes.byteLength > limits.maxInputBytes) {
    throw new EbookParseError(
      "OVERSIZED_INPUT",
      `Ebook input exceeds the ${limits.maxInputBytes}-byte limit.`,
    );
  }

  let format: EbookFormat | null = options.format ?? null;
  if (format === null && options.fileName !== undefined) {
    const extension = getFileNameExtension(options.fileName);
    if (extension.length > 0) {
      format = getEbookFormatFromFileName(options.fileName);
      if (format === null) {
        throw new EbookParseError(
          "UNSUPPORTED_FORMAT",
          `Unsupported ebook extension: ${extension}.`,
        );
      }
    }
  }
  if (format === null) {
    if (hasZipSignature(bytes)) {
      format = "epub";
    } else if (hasMobiSignature(bytes)) {
      format = "mobi";
    } else {
      throw new EbookParseError(
        "UNSUPPORTED_FORMAT",
        "Unsupported ebook format signature.",
      );
    }
  }

  const adapter = new EbookDomAdapter();
  if (format === "epub") {
    if (!hasZipSignature(bytes)) {
      throw new EbookParseError(
        "CORRUPT_FILE",
        "EPUB file does not start with a valid ZIP header.",
      );
    }
  } else {
    if (!hasMobiSignature(bytes)) {
      throw new EbookParseError(
        "CORRUPT_FILE",
        "MOBI/AZW file is missing its BOOKMOBI signature.",
      );
    }
    assertMobiNotEncrypted(bytes);
  }

  const arrayBuffer = toArrayBuffer(bytes);
  try {
    if (format === "epub") {
      await assertEpubNotEncrypted(arrayBuffer, limits);
    }
    const parser = format === "epub" ? epub() : mobi();
    const resourceStore = new EbookResourceStore();
    let book: Book;
    try {
      book = await parser.parse(arrayBuffer, {
        domAdapter: adapter,
        urlFactory: resourceStore,
      });
    } catch (error: unknown) {
      throw mapParseError(error);
    }

    try {
      if (book.sections.length === 0) {
        throw new EbookParseError(
          "EMPTY_BOOK",
          "Ebook contains no readable chapters.",
        );
      }
      if (book.sections.length > limits.maxChapters) {
        throw new EbookParseError(
          "LIMIT_EXCEEDED",
          `Ebook exceeds the maximum allowed chapter count (${limits.maxChapters}).`,
        );
      }

      const { toc, tocFlat, labelByChapter } = buildToc(book, limits);
      const ctx: EbookNormalizationContext = {
        resourceStore,
        limits,
        imageCache: new Map<string, ResolvedImagePayload | null>(),
        imageCount: 0,
        totalImageBytes: 0,
        blockCount: 0,
        textChars: 0,
      };
      const chapters: EbookChapter[] = [];

      for (
        let chapterIndex = 0;
        chapterIndex < book.sections.length;
        chapterIndex += 1
      ) {
        const section = book.sections[chapterIndex]!;
        let rawBlocks: readonly TextBlock[] = [];
        if (section.getBlocks !== undefined) {
          try {
            rawBlocks = await section.getBlocks();
          } catch (error: unknown) {
            throw mapParseError(error);
          }
        }
        const blocks = await normalizeChapterBlocks(
          rawBlocks,
          chapterIndex,
          ctx,
        );
        const title = calculateChapterTitle(
          blocks,
          chapterIndex,
          labelByChapter,
        );
        chapters.push({
          id: `chapter-${chapterIndex}`,
          title,
          href: String(section.id),
          blocks,
        });
      }

      if (ctx.blockCount === 0) {
        throw new EbookParseError(
          "EMPTY_BOOK",
          "Ebook contains no readable text or image blocks.",
        );
      }

      return {
        format,
        metadata: normalizeMetadata(book.metadata, options.fileName),
        chapters,
        toc,
        tocFlat,
        ...(book.dir === "rtl" || book.dir === "ltr"
          ? { direction: book.dir }
          : {}),
      };
    } finally {
      try {
        book.destroy?.();
      } catch {
        // Ignore cleanup errors after parsing limits/validation failures.
      }
    }
  } catch (error: unknown) {
    throw mapParseError(error);
  }
}
