import { describe, expect, it } from "vitest";
import { changelogUrls } from "./changelog-source";

const BASE = "https://raw.githubusercontent.com/getpaseo/paseo/main/";

describe("changelogUrls", () => {
  it("reads the translated changelog first and keeps English as the fallback", () => {
    expect(changelogUrls("zh-CN")).toEqual([`${BASE}CHANGELOG.zh-CN.md`, `${BASE}CHANGELOG.md`]);
  });

  it("reads English for a locale without a translated changelog", () => {
    expect(changelogUrls("ja")).toEqual([`${BASE}CHANGELOG.md`]);
    expect(changelogUrls("en")).toEqual([`${BASE}CHANGELOG.md`]);
  });
});
