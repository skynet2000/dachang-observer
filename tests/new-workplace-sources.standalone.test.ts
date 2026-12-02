import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { assertSupportedConfig } from "@aihot/backend/sources/config-keys";
import { admitListing, filterPublicationWindow } from "@aihot/backend/sources/filters";
import type { SourceRow } from "@aihot/backend/sources/types";
import { fromHtml } from "@aihot/backend/sources/web-list";

const { sources } = JSON.parse(readFileSync(new URL("../industry/sources.json", import.meta.url), "utf8")) as { sources: SourceRow[] };
const now = Date.parse("2026-12-02T18:00:00Z");

function candidates(id: string, html: string) {
  const source = sources.find(candidate => candidate.id === id);
  assert.ok(source);
  assertSupportedConfig(source.kind, source.config);
  const items = fromHtml(html, String(source.config.url), source);
  return filterPublicationWindow(admitListing(items, source), source.config.publishedAfter, now)
    .map(item => [item.url, item.publishedAt?.toISOString()]);
}

test("i黑马 reads dated workplace reports without picking up its promotions, roundups or undated rows", () => {
  const items = candidates("web-iheima-workplace", `
    <a href="/article-999.html">广告：大厂招聘</a>
    <div class="mainleft"><div class="list">
      <div class="item-wrap"><a href="/article-404955.html"></a>
        <div class="desc"><a class="title" href="/article-404955.html">剪映系完成组织调整</a>
          <div class="author"><span class="time">2026-12-02 14:13</span></div>
        </div>
      </div>
      <div class="item-wrap"><div class="desc"><a class="title" href="/article-404975.html">AI智能体周报：多个团队完成调整</a>
        <div class="author"><span class="time">2026-12-02 18:06</span></div>
      </div></div>
      <div class="item-wrap"><div class="desc"><a class="title" href="/article-404978.html">招聘简章：某科技公司招聘计划</a>
        <div class="author"><span class="time">2026-12-02 15:12</span></div>
      </div></div>
      <div class="item-wrap"><div class="desc"><a class="title" href="/article-404979.html">某公司停止招聘</a></div></div>
    </div></div>`);
  assert.deepEqual(items, [["https://www.iheima.com/article-404955.html", "2026-12-02T06:13:00.000Z"]]);
});

test("网经社 uses article URLs and publication dates for platform work, excluding launches and archived pages", () => {
  const items = candidates("web-100ec-digital-workplace", `<div class="search_result">
    <dl><dt><a href="detail--6666305.html">两家外卖平台全面取消骑手超时扣款</a><span>2026-11-30 13:55:22</span></dt></dl>
    <dl><dt><a href="detail--6666238.html">据传快手撤销生活服务事业部</a><span>2026-11-27 09:25:10</span></dt></dl>
    <dl><dt><a href="detail--6666239.html">某平台发布新版广告系统</a><span>2026-11-27 09:28:10</span></dt></dl>
    <dl><dt><a href="detail--6660000.html">某平台调整员工薪酬</a><span>2026-07-15 08:54:00</span></dt></dl>
    <dl><dt><a href="https://example.test/t/">某平台缩编</a><span>2026-11-27 09:25:10</span></dt></dl>
  </div>`);
  assert.deepEqual(items, [
    ["https://imgs-b2b.100ec.cn/Home/detail--6666305.html", "2026-11-30T05:55:22.000Z"],
    ["https://imgs-b2b.100ec.cn/Home/detail--6666238.html", "2026-11-27T01:25:10.000Z"],
  ]);
});
