// A short name for a login's device, from the browser's User-Agent string,
// such as "Chrome · Mac". Only the browser and the system are read.

const BROWSERS: readonly [RegExp, string][] = [
  [/Edg\//, "Edge"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Chrome\/|CriOS\//, "Chrome"],
  [/Safari\//, "Safari"],
];

const SYSTEMS: readonly [RegExp, string][] = [
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/Mac OS X|Macintosh/, "Mac"],
  [/Windows/, "Windows"],
  [/Linux/, "Linux"],
];

function firstMatch(text: string, list: readonly [RegExp, string][]) {
  return list.find(([pattern]) => pattern.test(text))?.[1] ?? null;
}

/** The browser and system of a User-Agent, or the text itself when neither is known. */
export function deviceLabel(userAgent: string): string {
  const browser = firstMatch(userAgent, BROWSERS);
  const system = firstMatch(userAgent, SYSTEMS);
  if (browser === null && system === null) return userAgent;
  return [browser, system].filter((part) => part !== null).join(" · ");
}
