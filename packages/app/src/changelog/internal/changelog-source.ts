import { useCallback, useEffect, useState } from "react";
import { parseChangelog, type ChangelogRelease } from "./parse-changelog";

const CHANGELOG_BASE = "https://raw.githubusercontent.com/getpaseo/paseo/main/";
const DEFAULT_CHANGELOG = "CHANGELOG.md";
/** Locales the repository publishes a translated changelog for. Others read the English one. */
const TRANSLATED_CHANGELOGS: Readonly<Record<string, string>> = {
  "zh-CN": "CHANGELOG.zh-CN.md",
};

export function changelogUrls(locale: string): string[] {
  const translated = TRANSLATED_CHANGELOGS[locale];
  return [translated, DEFAULT_CHANGELOG].filter(Boolean).map((file) => CHANGELOG_BASE + file);
}

async function fetchFirst(urls: string[], signal: AbortSignal): Promise<string> {
  let lastError: unknown = null;
  for (const url of urls) {
    try {
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error(`Changelog request failed: ${response.status}`);
      return await response.text();
    } catch (error) {
      if (signal.aborted) throw error;
      lastError = error;
    }
  }
  throw lastError ?? new Error("Changelog request failed");
}

export type ChangelogState =
  | { status: "loading" }
  | { status: "ready"; releases: ChangelogRelease[] }
  | { status: "error" };

// Survives close/reopen so the second look paints without a spinner. The raw
// text is kept alongside the releases so an unchanged revalidation can be
// dropped: handing back an equal-but-new array would re-render every release.
let cached: { locale: string; markdown: string; releases: ChangelogRelease[] } | null = null;

export interface Changelog {
  state: ChangelogState;
  reload: () => void;
}

/**
 * Reads the changelog from the repository the app was built from.
 *
 * The daemon is not involved: the changelog describes the app, a phone reaching
 * a relay already has internet, and going through a host would make the notes
 * depend on which host happens to be connected.
 *
 * Every open refetches, because the whole point of opening it is a release that
 * shipped after this app started. A previous result stays on screen while that
 * happens, and survives a failed revalidation.
 */
export function useChangelog(enabled: boolean, locale: string): Changelog {
  const [state, setState] = useState<ChangelogState>(() => readCache(locale));
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;

    const controller = new AbortController();
    setState(readCache(locale));

    void (async () => {
      try {
        const markdown = await fetchFirst(changelogUrls(locale), controller.signal);
        if (cached?.locale === locale && cached.markdown === markdown) return;
        const releases = parseChangelog(markdown);
        if (releases.length === 0) throw new Error("Changelog has no releases");
        cached = { locale, markdown, releases };
        setState({ status: "ready", releases });
      } catch {
        if (controller.signal.aborted) return;
        if (cached?.locale === locale) return;
        setState({ status: "error" });
      }
    })();

    return () => controller.abort();
  }, [enabled, attempt, locale]);

  const reload = useCallback(() => {
    cached = null;
    setAttempt((value) => value + 1);
  }, []);

  return { state, reload };
}

function readCache(locale: string): ChangelogState {
  return cached?.locale === locale
    ? { status: "ready", releases: cached.releases }
    : { status: "loading" };
}
