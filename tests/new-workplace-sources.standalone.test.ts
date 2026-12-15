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

test("workforce listings keep publication times and filter out entertainment and recruitment ads", () => {
  const date = "2026-12-11 13:00";
  const cases = [
    ["web-pedaily-workplace", "/202612/123.shtml", `<li class="h-news"><div class="txt"><h3><a href="/202612/123.shtml">大厂年终奖调整</a></h3><span class="date">${date}</span></div></li>`],
    ["web-gamersky-workplace", "/tech/202612/123.shtml", `<ul class="pictxt">${["微软游戏工作室裁员", "男星遭解雇", "招聘简章：游戏公司校招"].map((title, i) => `<li><div class="tit"><a class="tt" href="/tech/202612/${123 + i}.shtml">${title}</a></div><div class="tem"><span class="time">${date}</span></div></li>`).join("")}</ul>`],
    ["web-3dm-workplace", "/news/202612/123.html", `<ul class="Revision_list"><li class="selectpost"><div class="text"><a class="bt" href="/news/202612/123.html">某游戏工作室关闭</a></div><div class="bq"><span class="time">${date}</span></div></li></ul>`],
  ] as const;
  for (const [id, path, html] of cases) {
    const source = sources.find(s => s.id === id)!;
    const items = admitListing(fromHtml(html, source.config.url, source), source);
    assert.deepEqual(items.map(x => [x.url, x.publishedAt?.toISOString()]), [[new URL(path, source.config.url).href, "2026-12-11T05:00:00.000Z"]]);
  }
});

test("workplace feeds admit staff changes, not product launches or unrelated layoffs", () => {
  for (const [id, title] of [
    ["rss-huxiu", "或波及1.5万人，AI掀起SaaS裁员风暴"],
    ["rss-36kr-domestic-articles", "或波及1.5万人，AI掀起SaaS裁员风暴"],
    ["rss-woshipm-workplace", "产品经理岗位变化"],
    ["rss-gamesindustry-jobs", "Publisher laying off majority of staff"],
    ["rss-gamedeveloper-workplace", "Game workers ratify union contract"],
  ] as const) {
    const source = sources.find(s => s.id === id)!;
    const url = new URL("123", source.config.allowUrlPrefixes?.[0] ?? source.config.feedUrl).href;
    const articles = [title, "New console launch", "鞋类品牌裁员"].map(title => ({ title, url }));
    assert.deepEqual(admitListing(articles, source), [articles[0]]);
  }
});

test("科技频道快讯和订阅保留职场信号，按站方原发时间处理空日期元素", () => {
  for (const id of ["web-jiemian-tech-workplace", "rss-36kr-workplace-flash"]) {
    const source = sources.find(s => s.id === id)!;
    assertSupportedConfig(source.kind, source.config);
    const url = source.config.allowUrlPrefixes![0] + "15446042.html";
    const items = ["脉脉：北京新发AI岗位占比过半", "快手冻结HC", "腾讯工作室缩编及离职补偿", "腾讯发布新品", "某商场招聘启事"].map(title => ({ title, url }));
    assert.deepEqual(admitListing(items, source), items.slice(0, 3));
  }
  const s = sources.find(s => s.id === "web-jiemian-tech-workplace")!;
  const [item] = fromHtml('<div class="newsflash-carousel__right"><a href="/article/15446042.html"><span>脉脉招聘数据</span><span data-article-publish-time="1797247617"></span></a></div>',
    s.config.url, { ...s, config: { ...s.config, publishedAtSelector: "span[data-article-publish-time]" } });
  assert.equal(item?.publishedAt?.getTime(), 1797247617000);
});
