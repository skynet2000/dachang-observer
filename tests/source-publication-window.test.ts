// A source's publication boundary must see its article-page date: undated listings must not be
// discarded before enrichment, and old/future/missing dates must still stay out of storage and preview.
import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { config } from "@aihot/backend/config";
import { closeDb, sql } from "@aihot/backend/db";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { collectSource } from "@aihot/backend/sources/collect";
import { previewSource } from "@aihot/backend/admin/sources";

const T = tag();
const now = Date.now();
const boundary = new Date(now - 86400000).toISOString();
const dates: Record<string, string | null> = {
  fresh: new Date(now - 3600000).toISOString(),
  old: new Date(now - 2 * 86400000).toISOString(),
  future: new Date(now + 2 * 86400000).toISOString(),
  missing: null,
};
let headlineSuffix = "";
const server = http.createServer((req, res) => {
  res.setHeader("content-type", "text/html");
  const path = new URL(req.url!, base).pathname;
  if (path === "/blocked") { res.writeHead(502); res.end(); return; }
  if (path === "/verification") { res.end("<html><body>火山引擎 正在进行安全检测... 为保障您的访问安全，系统正在检测当前网络环境</body></html>"); return; }
  if (path === "/company") { res.end(`<script type="application/ld+json">{"dateModified":"2026-12-15T14:30:00+08:00","datePublished":"2026-12-15T12:41:00+08:00"}</script>`); return; }
  if (path === "/rss") {
    res.setHeader("content-type", "application/rss+xml");
    res.end(`<rss><channel><item><title>大厂裁员</title><link>https://36kr.com/p/4112948599506433?f=rss</link><pubDate>2026-12-15 12:03:41  +0800</pubDate><description><![CDATA[<p>${"本次公司公开回应员工安排。".repeat(35)}</p>]]></description></item></channel></rss>`);
    return;
  }
  if (path.startsWith("/list/")) {
    const mode = path.split("/")[2];
    res.end(`<ul>${Object.keys(dates).map(key => `<li><a href="/${mode}/${key}">An article ${key}${headlineSuffix}</a>${mode === "authoritative" ? `<time datetime="${dates.fresh}"></time>` : ""}</li>`).join("")}</ul>`);
  } else {
    const date = dates[path.split("/")[2]!];
    res.end(`<html><head>${date ? `<meta name="original-publication" content="${date}">` : ""}<meta property="article:modified_time" content="${dates.fresh}"></head><body><article><h1>Original article</h1><p>${"A complete original article. ".repeat(20)}</p></article></body></html>`);
  }
});
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
config.allowPrivateNetworkFetch = true;
after(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  await stopBoss();
  await closeDb();
});

for (const mode of ["undated", "authoritative"]) {
  test(`${mode} listing applies its boundary after original article dates in both preview and storage`, async () => {
    headlineSuffix = "";
    const id = `test-publication-window-${mode}-${T}`;
    const sourceConfig = {
      url: `${base}/list/${mode}`, itemSelector: "li", titleSelector: "a", linkSelector: "a", publishedAtSelector: "time",
      publishedAfter: boundary,
      detail: { maxFetches: 10, publishedAtSelector: 'meta[name="original-publication"]', publishedAtAuthoritative: mode === "authoritative" },
    };
    const preview = await previewSource({ id, kind: "web_list", config: sourceConfig });
    assert.deepEqual(preview.items.map(item => [item.url, item.publishedAt]), [[`${base}/${mode}/fresh`, dates.fresh]]);
    await sql`INSERT INTO sources (id, name, kind, config, tier, participation_mode, cursor, next_fetch_at)
      VALUES (${id}, ${id}, 'web_list', ${sql.json(sourceConfig)}, 'T1', 'editorial', ${sql.json({ initializedAt: new Date(now).toISOString() })}, '2100-01-01')`;
    for (let i = 0; i < 2; i++) assert.equal((await collectSource(id, { force: true })).status, "ok");
    const rows = await sql<{ url: string; published_at: Date }[]>`SELECT url, published_at FROM articles WHERE source_id = ${id}`;
    assert.deepEqual(rows.map(row => [row.url, row.published_at.toISOString()]), [[`${base}/${mode}/fresh`, dates.fresh]]);
    headlineSuffix = " revised";
    await sql`UPDATE sources SET config = ${sql.json({ ...sourceConfig, detail: { ...sourceConfig.detail, summarySelector: 'meta[name="description"]' } })} WHERE id = ${id}`;
    assert.equal((await collectSource(id, { force: true })).revised, 1, "a rule update must preserve a known date while admitting a genuine title revision");
    headlineSuffix = "";
  });
}

const pack = JSON.parse(readFileSync(new URL("../industry/sources.json", import.meta.url), "utf8")).sources;
test("36kr article feed preserves its byline and supplied article without fetching a verification page", async () => {
  const { config } = pack.find((s: { id: string }) => s.id === "rss-36kr-domestic-articles");
  assert.equal(config.detail, undefined);
  const id = "article-feed-" + T;
  await sql`INSERT INTO sources (id,name,kind,tier,participation_mode,config) VALUES
    (${id},${id},'rss','T2','editorial',${sql.json({ ...config, feedUrl: base + "/rss" })})`;
  assert.equal((await collectSource(id)).created, 1);
  const [row] = await sql`SELECT published_at, body_text FROM articles WHERE source_id=${id}`;
  assert.equal(row!.published_at.toISOString(), "2026-12-15T04:03:41.000Z");
  assert.ok(row!.body_text.includes("公开回应"));
});

test("article dates distinguish an upstream challenge from a readable company byline", async () => {
  const { fetchDetail } = await import("@aihot/backend/sources/web-list");
  const source = pack.find((s: {id: string}) => s.id === "web-21-company");
  const need = { date: true, title: false, summary: false, body: false };
  await assert.rejects(fetchDetail(base + "/verification", source, need), /verification/);
  assert.equal((await fetchDetail(base + "/company", source, need)).publishedAt?.toISOString(), "2026-12-15T04:41:00.000Z");
});

test("one transient listing error keeps the regular polling interval and a repeated outage backs off", async () => {
  const id = "temporary-" + T;
  await sql`INSERT INTO sources (id,name,kind,tier,participation_mode,interval_minutes,config) VALUES
    (${id},${id},'rss','T2','editorial',120,${sql.json({feedUrl: base + "/blocked"})})`;
  for (const expected of [120, 360]) {
    assert.equal((await collectSource(id)).status, "failed");
    const [row] = await sql`SELECT extract(epoch FROM next_fetch_at - last_fetch_at)::int / 60 AS minutes FROM sources WHERE id=${id}`;
    assert.equal(row!.minutes, expected);
  }
});
