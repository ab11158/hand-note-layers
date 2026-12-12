import { getLanguage } from "obsidian";
import { catalogs } from "./catalogs";

export function resolveLocale(language: string): string {
  const normalized = language.toLowerCase().replace(/_/g, "-");
  if (normalized === "zh" || normalized === "zh-cn" || normalized === "zh-hans") return "zh";
  if (["zh-hant", "zh-hk", "zh-mo"].includes(normalized)) return "zh-tw";
  if (normalized === "en-gb") return "en";
  return catalogs[normalized] ? normalized : catalogs[normalized.split("-")[0]] ? normalized.split("-")[0] : "en";
}

let currentLocale: string | undefined;
export function t(message: string, ...values: unknown[]): string {
  currentLocale ??= resolveLocale(typeof getLanguage === "function" ? getLanguage() :
    (typeof window !== "undefined" ? window.localStorage.getItem("language") ?? navigator.language : "en"));
  const text = currentLocale === "zh" ?
    (message === "图层 {0}" ? "图层{0}" : message === "白板 {0}" ? "白板{0}" : message) :
    catalogs[currentLocale]?.[message] ?? catalogs.en[message] ?? message;
  return text.replace(/\{(\d+)\}/g, (token, index) => Number(index) < values.length ? String(values[Number(index)]) : token);
}

export function layerDisplayName(name: string): string {
  const match = /^图层\s*(\d+)$/.exec(name);
  if (match) return t("图层 {0}", match[1]);
  const whiteboard = /^白板\s*(\d+)$/.exec(name);
  return whiteboard ? t("白板 {0}", whiteboard[1]) : name;
}
