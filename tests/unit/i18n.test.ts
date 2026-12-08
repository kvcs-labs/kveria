import { describe, expect, test } from "bun:test";
import {
  EN_CATALOG,
  ZH_CN_CATALOG,
  createTranslator,
  resolveSupportedLocale,
} from "@kveria/core";

describe("Internationalization Catalogs", () => {
  test("en and zh-CN catalogs maintain identical key sets", () => {
    const enKeys = Object.keys(EN_CATALOG).sort();
    const zhKeys = Object.keys(ZH_CN_CATALOG).sort();
    expect(zhKeys).toEqual(enKeys);
  });

  test("resolves OS locale tags and interpolates template parameters", () => {
    expect(resolveSupportedLocale("zh_CN.UTF-8")).toBe("zh-CN");
    expect(resolveSupportedLocale("en-US")).toBe("en");

    const tZh = createTranslator("zh-CN");
    expect(tZh("workbenchQcceBadge", { count: 4 })).toContain("4");
  });
});
