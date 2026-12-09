/** Handle returned by `createCspSafeXtermDocument`. */
export interface CspSafeXtermDocumentHandle {
  /** Proxy satisfying `instanceof Document` for `@xterm/xterm` `documentOverride`. */
  readonly documentProxy: Document;
  /** Temporarily routes `doc.createElement` through the CSP-safe interceptor for a synchronous call (e.g. `terminal.open`). */
  readonly runWithScopedCreateElement: <T>(fn: () => T) => T;
  /** Removes any `CSSStyleSheet` instances adopted into the target `ShadowRoot`. */
  readonly dispose: () => void;
}

interface ParsedStyleDeclaration {
  readonly prop: string;
  readonly value: string;
  readonly priority: string;
}

function parseStyleDeclarations(styleText: string): ParsedStyleDeclaration[] {
  const declarations: ParsedStyleDeclaration[] = [];
  const rawParts = styleText.split(";");
  for (const rawPart of rawParts) {
    const trimmed = rawPart.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx <= 0) {
      continue;
    }
    const prop = trimmed.slice(0, colonIdx).trim().toLowerCase();
    let value = trimmed.slice(colonIdx + 1).trim();
    if (prop.length === 0 || value.length === 0) {
      continue;
    }
    let priority = "";
    if (/!\s*important$/i.test(value)) {
      priority = "important";
      value = value.replace(/!\s*important$/i, "").trim();
    }
    declarations.push({ prop, value, priority });
  }
  return declarations;
}

function patchElementStyleAttributes(element: HTMLElement): void {
  const origSetAttribute = element.setAttribute.bind(element);
  const origGetAttribute = element.getAttribute.bind(element);
  const origRemoveAttribute = element.removeAttribute.bind(element);
  const appliedProps = new Set<string>();
  let trackedStyleAttr: string | null = null;

  const clearTrackedStyle = (): void => {
    for (const prop of appliedProps) {
      element.style.removeProperty(prop);
    }
    appliedProps.clear();
    trackedStyleAttr = null;
  };

  element.setAttribute = (name: string, value: string): void => {
    if (name.toLowerCase() !== "style") {
      origSetAttribute(name, value);
      return;
    }
    const parsed = parseStyleDeclarations(value);
    const nextProps = new Set(parsed.map((item) => item.prop));
    for (const oldProp of appliedProps) {
      if (!nextProps.has(oldProp)) {
        element.style.removeProperty(oldProp);
      }
    }
    appliedProps.clear();
    for (const { prop, value: val, priority } of parsed) {
      element.style.setProperty(prop, val, priority);
      appliedProps.add(prop);
    }
    trackedStyleAttr = value;
  };

  element.getAttribute = (name: string): string | null => {
    if (name.toLowerCase() === "style") {
      return trackedStyleAttr;
    }
    return origGetAttribute(name);
  };

  element.removeAttribute = (name: string): void => {
    if (name.toLowerCase() === "style") {
      clearTrackedStyle();
      return;
    }
    origRemoveAttribute(name);
  };
}

function adoptStylesheet(shadowRoot: ShadowRoot, sheet: CSSStyleSheet): void {
  if (!("adoptedStyleSheets" in shadowRoot)) {
    return;
  }
  if (!shadowRoot.adoptedStyleSheets.includes(sheet)) {
    shadowRoot.adoptedStyleSheets = [...shadowRoot.adoptedStyleSheets, sheet];
  }
}

function detachStylesheet(shadowRoot: ShadowRoot, sheet: CSSStyleSheet): void {
  if (!("adoptedStyleSheets" in shadowRoot)) {
    return;
  }
  shadowRoot.adoptedStyleSheets = shadowRoot.adoptedStyleSheets.filter(
    (entry) => entry !== sheet,
  );
}

/**
 * Wraps a host `Document` in a `Proxy` preserving `instanceof Document` checks
 * for `@xterm/xterm` `documentOverride`, routing `<style>` elements to
 * `shadowRoot.adoptedStyleSheets` and converting `setAttribute("style", ...)`
 * calls into CSSOM `style.setProperty(...)` writes so strict `style-src 'self'`
 * CSP holds with zero `'unsafe-inline'`.
 *
 * Time Complexity: O(D) per `setAttribute("style", ...)` call, where D is declaration count.
 * Space Complexity: O(S) for proxy-managed `CSSStyleSheet` references.
 *
 * @param doc Host DOM `Document` instance.
 * @param shadowRoot Open `ShadowRoot` receiving adopted terminal stylesheets.
 * @returns Handle containing the `documentOverride` proxy, scoped interceptor, and cleanup `dispose()`.
 */
export function createCspSafeXtermDocument(
  doc: Document,
  shadowRoot: ShadowRoot,
): CspSafeXtermDocumentHandle {
  const ownedSheets = new Set<CSSStyleSheet>();
  // Capture native createElement upfront so scoped overrides never recurse.
  const nativeCreateElement = doc.createElement.bind(doc);

  const createAdoptedStylePlaceholder = (): HTMLElement => {
    const placeholder = nativeCreateElement("span");
    placeholder.hidden = true;
    placeholder.setAttribute("data-kveria-xterm-style", "adopted");

    const sheet =
      typeof CSSStyleSheet !== "undefined" ? new CSSStyleSheet() : null;
    if (sheet !== null) {
      ownedSheets.add(sheet);
      adoptStylesheet(shadowRoot, sheet);
    }

    let cssText = "";
    const updateCss = (next: unknown): void => {
      cssText = typeof next === "string" ? next : "";
      if (sheet !== null && typeof sheet.replaceSync === "function") {
        sheet.replaceSync(cssText);
      }
    };

    Object.defineProperty(placeholder, "textContent", {
      configurable: true,
      get: () => cssText,
      set: updateCss,
    });
    Object.defineProperty(placeholder, "innerText", {
      configurable: true,
      get: () => cssText,
      set: updateCss,
    });

    const origRemove = placeholder.remove.bind(placeholder);
    placeholder.remove = (): void => {
      if (sheet !== null) {
        ownedSheets.delete(sheet);
        detachStylesheet(shadowRoot, sheet);
      }
      origRemove();
    };

    return placeholder;
  };

  const interceptedCreateElement = (
    tagName: string,
    options?: ElementCreationOptions,
  ): HTMLElement => {
    if (String(tagName).toLowerCase() === "style") {
      return createAdoptedStylePlaceholder();
    }
    const created = nativeCreateElement(tagName, options);
    if (typeof created.style === "object") {
      patchElementStyleAttributes(created);
    }
    return created;
  };

  const documentProxy = new Proxy(doc, {
    get(target, prop) {
      if (prop === "createElement") {
        return interceptedCreateElement;
      }
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value === "function") {
        return (...args: unknown[]): unknown =>
          Reflect.apply(
            value as (...callArgs: unknown[]) => unknown,
            target,
            args,
          );
      }
      return value;
    },
  });

  const runWithScopedCreateElement = <T>(fn: () => T): T => {
    const ownDescriptor = Object.getOwnPropertyDescriptor(doc, "createElement");
    Object.defineProperty(doc, "createElement", {
      configurable: true,
      writable: true,
      value: interceptedCreateElement,
    });
    try {
      return fn();
    } finally {
      if (ownDescriptor !== undefined) {
        Object.defineProperty(doc, "createElement", ownDescriptor);
      } else {
        Reflect.deleteProperty(doc, "createElement");
      }
    }
  };

  const dispose = (): void => {
    if ("adoptedStyleSheets" in shadowRoot && ownedSheets.size > 0) {
      shadowRoot.adoptedStyleSheets = shadowRoot.adoptedStyleSheets.filter(
        (sheet) => !ownedSheets.has(sheet),
      );
    }
    ownedSheets.clear();
  };

  return {
    documentProxy,
    runWithScopedCreateElement,
    dispose,
  };
}
