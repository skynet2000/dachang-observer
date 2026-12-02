// Source-list admission rules shared by collection and the administrator's preview.
import { FUTURE_TOLERANCE_MS } from "../content/materials.ts";
import type { Candidate, SourceRow } from "./types.ts";
import { allowed } from "./web-list.ts";

/**
 * What a source keeps from its listing: links inside its URL prefix rules (matched as listed), then
 * moved by its URL rewrite, without its denied categories and noise. Publication admission happens
 * after article-page enrichment, because a listing need not carry the article's publication date.
 */
type ListingRejection = "url" | "category" | "requiredTitle" | "requiredText" | "noise";

export function admitListing<C extends Candidate>(
  candidates: C[],
  source: SourceRow,
  rejected?: (candidate: C, reason: ListingRejection) => void,
): C[] {
  const kept: C[] = [];
  for (const candidate of candidates) {
    if (!allowed(candidate.url, source)) {
      rejected?.(candidate, "url");
      continue;
    }
    const rewritten = rewriteUrl(candidate, source);
    const reason = noiseReason(rewritten, source);
    if (reason) rejected?.(rewritten, reason);
    else kept.push(rewritten);
  }
  return kept;
}

export function noiseFiltered(c: Candidate, source: SourceRow): boolean {
  return noiseReason(c, source) !== null;
}

function noiseReason(c: Candidate, source: SourceRow): ListingRejection | null {
  const f = source.config.ingestNoiseFilter;
  const cats: string[] = c.categories ?? [];
  if (source.config.denyCategories?.some((d: string) => cats.includes(d))) return "category";
  if (source.config.allowCategories?.length && !source.config.allowCategories.some((a: string) => cats.includes(a))) return "category";
  if (!f) return null;
  const has = (text: string, words: string[] | undefined) => (words ?? []).some((k) => text.includes(k.toLowerCase()));
  const title = c.title.toLowerCase();
  const hay = `${title}\n${(c.excerpt ?? "").toLowerCase()}`;
  // Broad feeds must first match their configured scope; noise exemptions cannot widen it.
  if (f.requireTitleAnyMatches?.length && !has(title, f.requireTitleAnyMatches)) return "requiredTitle";
  if (f.requireAnyMatches?.length && !has(hay, f.requireAnyMatches)) return "requiredText";
  if (has(hay, f.keepIfMatches)) return null;
  return has(title, f.dropMarkersTitleOnly) || has(hay, f.dropMarkers) ? "noise" : null;
}

function rewriteUrl<C extends Candidate>(c: C, source: SourceRow): C {
  const rw = source.config.itemUrlPrefixRewrite;
  if (rw?.from && rw?.to && c.url.startsWith(rw.from)) return { ...c, url: rw.to + c.url.slice(rw.from.length) };
  return c;
}

/** A fixed publication boundary excludes history and dates that cannot prove an item is in range. */
export function filterPublicationWindow<C extends Candidate>(candidates: C[], publishedAfter: string | undefined, now = Date.now()): C[] {
  if (!publishedAfter) return candidates;
  const after = Date.parse(publishedAfter);
  const latest = now + FUTURE_TOLERANCE_MS;
  return candidates.filter(c => !!c.publishedAt && c.publishedAt.getTime() > after && c.publishedAt.getTime() <= latest);
}
