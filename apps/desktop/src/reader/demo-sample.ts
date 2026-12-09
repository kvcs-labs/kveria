import { svgToSafeDataUrl } from "./media-sanitizer.ts";
import type { ReaderPageItem, ReaderVisualAnchor } from "./types.ts";

const DEMO_PAGE_0_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="680" viewBox="0 0 480 680">',
  '<rect x="0" y="0" width="480" height="680" fill="#f8fafc"/>',
  '<rect x="20" y="20" width="440" height="640" rx="12" fill="#ffffff" stroke="#cbd5e1" stroke-width="2"/>',
  '<text x="36" y="48" font-family="sans-serif" font-size="14" font-weight="bold" fill="#0f172a">Page 1 — L0 Multimodal Sample</text>',
  '<rect x="259" y="54" width="182" height="108" rx="16" fill="#eff6ff" stroke="#2563eb" stroke-width="2"/>',
  '<text x="272" y="96" font-family="sans-serif" font-size="13" fill="#1e3a8a">Kveria L0 Reader</text>',
  '<text x="272" y="118" font-family="sans-serif" font-size="12" fill="#1e3a8a">keeps CBZ &amp; PDF local.</text>',
  '<rect x="48" y="231" width="384" height="244" rx="10" fill="#fefce8" stroke="#ca8a04" stroke-width="2"/>',
  '<rect x="74" y="272" width="130" height="64" rx="8" fill="#dbeafe" stroke="#2563eb" stroke-width="1.5"/>',
  '<text x="90" y="308" font-family="sans-serif" font-size="12" fill="#1e3a8a">VisualAnchor</text>',
  '<line x1="204" y1="304" x2="274" y2="304" stroke="#475569" stroke-width="2"/>',
  '<rect x="274" y="272" width="130" height="64" rx="8" fill="#dcfce7" stroke="#16a34a" stroke-width="1.5"/>',
  '<text x="292" y="308" font-family="sans-serif" font-size="12" fill="#14532d">KVCS Span</text>',
  '<text x="74" y="395" font-family="sans-serif" font-size="12" fill="#713f12">Dual-Anchor Grounding: [x, y, w, h] -&gt; SHA-256</text>',
  "</svg>",
].join("");

const DEMO_PAGE_1_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="680" viewBox="0 0 480 680">',
  '<rect x="0" y="0" width="480" height="680" fill="#f8fafc"/>',
  '<rect x="20" y="20" width="440" height="640" rx="12" fill="#ffffff" stroke="#cbd5e1" stroke-width="2"/>',
  '<text x="36" y="48" font-family="sans-serif" font-size="14" font-weight="bold" fill="#0f172a">Page 2 — Manga RTL &amp; Epistemic Split</text>',
  '<rect x="58" y="95" width="364" height="122" rx="10" fill="#f1f5f9" stroke="#475569" stroke-width="2"/>',
  '<text x="76" y="142" font-family="sans-serif" font-size="13" fill="#0f172a">ComicInfo.xml &lt;Manga&gt;Yes&lt;/Manga&gt;</text>',
  '<text x="76" y="166" font-family="sans-serif" font-size="12" fill="#334155">sets RTL two-page spread order.</text>',
  '<rect x="72" y="299" width="336" height="244" rx="10" fill="#faf5ff" stroke="#9333ea" stroke-width="2"/>',
  '<circle cx="165" cy="400" r="36" fill="#e9d5ff" stroke="#7e22ce" stroke-width="2"/>',
  '<rect x="235" y="365" width="135" height="72" rx="8" fill="#ffffff" stroke="#7e22ce" stroke-width="1.5"/>',
  '<text x="250" y="405" font-family="sans-serif" font-size="12" fill="#581c87">Timeline Node</text>',
  "</svg>",
].join("");

/** Pre-sanitized inline SVG sample pages displayed when opening the Reader tab. */
export const DEMO_READER_PAGES: readonly ReaderPageItem[] = [
  {
    pageIndex: 0,
    label: "sample-page-01.svg",
    mimeType: "image/svg+xml",
    src: svgToSafeDataUrl(DEMO_PAGE_0_SVG),
    width: 480,
    height: 680,
    svgContent: DEMO_PAGE_0_SVG,
  },
  {
    pageIndex: 1,
    label: "sample-page-02.svg",
    mimeType: "image/svg+xml",
    src: svgToSafeDataUrl(DEMO_PAGE_1_SVG),
    width: 480,
    height: 680,
    svgContent: DEMO_PAGE_1_SVG,
  },
];

/** Demo spatial anchors showcasing both `ocr-verbatim` and `vlm-caption` epistemic badges. */
export const DEMO_READER_ANCHORS: readonly ReaderVisualAnchor[] = [
  {
    id: "demo-anchor-ocr-1",
    pageIndex: 0,
    spreadSide: "right",
    bbox: [0.54, 0.08, 0.38, 0.16],
    regionKind: "speech-bubble",
    epistemicKind: "ocr-verbatim",
    transcriptExcerpt: "Kveria L0 Reader keeps CBZ & PDF local.",
    extractorId: "kveria-l0-demo",
    extractorVersion: "0.0.1",
  },
  {
    id: "demo-anchor-vlm-2",
    pageIndex: 0,
    spreadSide: "full",
    bbox: [0.1, 0.34, 0.8, 0.36],
    regionKind: "diagram",
    epistemicKind: "vlm-caption",
    transcriptExcerpt:
      "Architecture diagram mapping VisualAnchor normalized coordinates to KVCS SourceSpan.",
    extractorId: "kveria-vlm-demo",
    extractorVersion: "0.0.1",
  },
  {
    id: "demo-anchor-ocr-3",
    pageIndex: 1,
    spreadSide: "left",
    bbox: [0.12, 0.14, 0.76, 0.18],
    regionKind: "caption",
    epistemicKind: "ocr-verbatim",
    transcriptExcerpt:
      "ComicInfo.xml <Manga>Yes</Manga> sets RTL two-page spread order.",
    extractorId: "kveria-l0-demo",
    extractorVersion: "0.0.1",
  },
  {
    id: "demo-anchor-vlm-4",
    pageIndex: 1,
    spreadSide: "left",
    bbox: [0.15, 0.44, 0.7, 0.36],
    regionKind: "visual-scene",
    epistemicKind: "vlm-caption",
    transcriptExcerpt:
      "Visual scene linking a circular character panel to a revision-safe timeline node.",
    extractorId: "kveria-vlm-demo",
    extractorVersion: "0.0.1",
  },
];
