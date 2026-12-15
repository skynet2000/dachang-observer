import "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { sql, closeDb } from "@aihot/backend/db";
import { collectPublicLeads, publicBackupHotTopics, publicHotTopics, publicLead, readPublicLeads } from "../modules/maimai/public-leads.ts";
import type { TopicPost } from "../modules/maimai/authenticated.ts";

after(closeDb);
const topic = "https://maimai.cn/n/content/global-topic?circle_type=9&topic_id=test";
const post = (id="123"): TopicPost => ({ url:`https://maimai.cn/n/content/gossip-detail/${id}?egid=${"a".repeat(32)}&gid=${id}`,
  title:"腾讯绩效和年终奖讨论", bodyText:"腾讯员工讨论绩效和年终奖，具体情况还需要核实。",likes:5,comments:0,publishedAt:null });

test("public leads require valid share links, workplace scope and observed interaction; missing dates stay missing", () => {
  assert.equal(publicLead(post(),topic)?.publishedAt,null);
  assert.ok(publicLead({...post(),likes:0,comments:5},topic));
  assert.ok(publicLead({...post(),title:"组织变化",bodyText:"爱奇艺部门解散，有人被优化。"},topic));
  assert.equal(publicLead({...post(),title:"退款",bodyText:"闲鱼订单退款赔偿金到账。"},topic), null);
  assert.ok(publicLead({...post(),title:"编制变化",bodyText:"知乎员工称暂停补员，消息尚待核实。"},topic));
  assert.ok(publicLead({...post(),title:"团队动向",bodyText:"金山办公有团队开始减编，此帖为个人描述。"},topic));
  assert.equal(publicLead({...post(),bodyText:"腾讯员工绩效讨论。".repeat(100)},topic)?.excerpt.length,240);
  for (const change of [{likes:4,comments:4},{likes:NaN},{url:"invalid"},{url:"https://evil.example/n/content/gossip-detail/123?gid=123"},
    {url:post().url.replace("gid=123","gid=999")},{title:"吃饭推荐",bodyText:"周末去哪里吃饭？"},
    {publishedAt:new Date(Date.now()-8*86400000)},{publishedAt:new Date(Date.now()+60000)}]) {
    assert.equal(publicLead({...post(),...change},topic),null);
  }
});

const topicUrl = (id: string) => `https://maimai.cn/n/content/global-topic?circle_type=9&topic_id=${id}`;
const rankXml = (ids: string[], lastBuildDate = "") => `<rss><channel>${lastBuildDate ? `<lastBuildDate>${lastBuildDate}</lastBuildDate>` : ""}`
  + ids.map(id => `<item><link>${topicUrl(id).replace("&", "&amp;")}</link></item>`).join("") + "</channel></rss>";

test("HTTP-success placeholders, stale RSS and nonofficial topic links cannot become a hot rank",()=>{
  assert.throws(()=>publicHotTopics("<rss><channel><item><title>error</title></item></channel></rss>"));
  const xml=(ids:string[],origin="https://maimai.cn")=>`<rss><channel>${ids.map(id=>`<item><link>${origin}/n/content/global-topic?topic_id=${id}</link></item>`).join("")}</channel></rss>`;
  assert.throws(()=>publicHotTopics(xml(["one","two","three"],"https://evil.example")));
  assert.throws(()=>publicHotTopics(xml(["same","same","same"])));
  assert.equal(publicHotTopics(xml(Array.from({length:20},(_,i)=>String(i)))).length,15);
  const now = Date.parse("2026-12-02T15:00:00+08:00");
  assert.equal(publicHotTopics(rankXml(["one", "two", "three"], "Wed, 02 Dec 2026 06:30:00 GMT"), now).length, 3);
  const clock = Date.parse("2026-12-15T05:32:56Z");
  const skew = rankXml(["one", "two", "three"], "Tue, 15 Dec 2026 11:00:08 GMT");
  assert.equal(publicHotTopics(skew, clock, "Tue, 15 Dec 2026 03:03:45 GMT").length, 3);
  assert.throws(() => publicHotTopics(skew, clock, "Tue, 15 Dec 2026 01:03:45 GMT"));
  assert.throws(() => publicHotTopics(skew, clock));
  assert.throws(() => publicHotTopics(rankXml(["one", "two", "three"], "Mon, 30 Nov 2026 03:00:00 GMT"), now), /过期/);
});

test("backup hot list requires recent data and official distinct topic links",()=>{
  const now=Date.now();
  const data={code:200,updateTime:new Date(now-3600000).toISOString(),data:["one","two","three"].map(id=>({url:`https://maimai.cn/n/content/global-topic?topic_id=${id}`}))};
  assert.equal(publicBackupHotTopics(data,now).length,3);
  assert.throws(()=>publicBackupHotTopics({...data,updateTime:new Date(now-5*3600000).toISOString()},now));
  assert.throws(()=>publicBackupHotTopics({...data,data:[{url:"https://evil.example/n/content/global-topic?topic_id=one"}]},now));
  assert.throws(()=>publicBackupHotTopics({...data,code:500},now));
});

test("public collection is independent from publications and preserves discovery time and moderation",async()=>{
  process.env.COLLECT_ENABLED="false";
  assert.deepEqual(await collectPublicLeads({topics:async()=>{throw new Error("must not fetch");}}),{skipped:true});
  process.env.COLLECT_ENABLED="true";
  const posts=async (_topic:string,view: string,cookie?: string|null)=>{
    assert.equal(view,"share");assert.equal(cookie,null);
    return [post(),post("456"),{...post("789"),likes:1}];
  };
  try {
    const result=await collectPublicLeads({topics:async()=>[topic],posts});
    assert.ok("found" in result);
    assert.equal(result.found,3);assert.equal(result.kept,2);
    assert.equal(result.newPosts,2);assert.equal(result.rejected?.lowInteraction,1);
    let data=await readPublicLeads();assert.equal(data.items.length,2);assert.equal(data.status.ok,true);
    assert.equal(data.items[0].topicUrl,topic);
    const first=data.items.find(i=>i.id==="123")!.firstSeenAt;
    await sql`UPDATE maimai_public_leads SET visible=false WHERE post_id='456'`;
    const again = await collectPublicLeads({topics:async()=>[topic],posts});
    assert.ok("found" in again);
    assert.equal(again.newPosts,0);
    assert.equal(again.lastNewAt,first.toISOString());
    data=await readPublicLeads();assert.equal(data.items.length,1);assert.equal(+data.items[0].firstSeenAt,+first);
    assert.equal(data.items[0].publishedAt,null);
    assert.equal((await sql`SELECT 1 FROM articles WHERE url LIKE 'https://maimai.cn/%'`).length,0);
    assert.equal((await sql`SELECT 1 FROM publications WHERE url LIKE 'https://maimai.cn/%'`).length,0);
    await assert.rejects(collectPublicLeads({topics:async()=>{throw new Error("public feed unavailable");}}));
    assert.equal((await readPublicLeads()).status.ok,false);
    await collectPublicLeads({topics:async()=>[topic],posts:async()=>[]});
    assert.equal((await readPublicLeads()).status.ok,true);
    await sql`UPDATE maimai_public_leads SET last_seen_at=now()-interval '3 days'`;
    assert.deepEqual((await readPublicLeads()).items.map(item => item.id), ["123"]);
    const history = await readPublicLeads(true);
    assert.deepEqual(history.items.map(item => item.id), ["123"]);
    assert.equal(+history.items[0].firstSeenAt, +first);
    assert.equal(history.items[0].publishedAt, null);
  } finally { process.env.COLLECT_ENABLED="false"; }
});

test("recent pages use the first discovery time even after a post is rediscovered", async () => {
  await sql`UPDATE maimai_public_leads SET first_seen_at=now()-interval '31 days'`;
  await sql`INSERT INTO maimai_public_leads(post_id,url,topic_url,title,excerpt,likes,comments,first_seen_at,last_seen_at,visible)
    SELECT n::text,'https://maimai.cn/post/'||n,${topic},'职场讨论','原帖内容',5,0,
      now()-CASE WHEN n=8100 THEN interval '8 days' ELSE interval '6 days 23 hours' END,
      now()-CASE WHEN n=8100 THEN interval '1 hour' ELSE interval '3 days' END,n<>8152
    FROM generate_series(8100,8152) AS n`;
  const first = await readPublicLeads();
  const second = await readPublicLeads(false, 2);
  assert.equal(first.pageCount, 2);
  assert.equal(first.items.length, 50);
  assert.equal(second.page, 2);
  assert.deepEqual(second.items.map(item => item.id), ["8101"]);
  assert.ok((await readPublicLeads(true, 2)).items.some(item => item.id === "8100"));
  await sql`DELETE FROM maimai_public_leads WHERE post_id BETWEEN '8100' AND '8152'`;
});

test("history pages through the 30-day window and collection removes only expired leads", async () => {
  await sql`UPDATE maimai_public_leads SET first_seen_at=now()-interval '31 days'`;
  await sql`INSERT INTO maimai_public_leads(post_id,url,topic_url,title,excerpt,likes,comments,first_seen_at,last_seen_at,visible)
    SELECT n::text,'https://maimai.cn/post/'||n,${topic},'职场讨论','原帖内容',5,0,
      now()-CASE WHEN n=9052 THEN interval '31 days' ELSE interval '29 days' END,
      now()-interval '28 days',n<>9051
    FROM generate_series(9000,9052) AS n`;
  const first = await readPublicLeads(true, -1);
  const second = await readPublicLeads(true, 99);
  assert.equal(first.page, 1);
  assert.equal(first.pageCount, 2);
  assert.equal(first.items.length, 50);
  assert.equal(second.page, 2);
  assert.deepEqual(second.items.map(item => item.id), ["9000"]);
  assert.equal(new Set([...first.items, ...second.items].map(item => item.id)).size, 51);
  assert.equal(first.items[0].id, "9050");
  assert.equal((await readPublicLeads()).items.length, 0);

  process.env.COLLECT_ENABLED = "true";
  try {
    await collectPublicLeads({ topics: async () => [topic], posts: async () => [] });
    const [{ total, hidden }] = await sql`SELECT count(*)::int AS total, count(*) FILTER (WHERE NOT visible)::int AS hidden FROM maimai_public_leads`;
    assert.equal(total, 52);
    assert.equal(hidden, 1);
  } finally { process.env.COLLECT_ENABLED = "false"; }
});

test("public collection merges ranking entries and follows a dropped topic without a session", async () => {
  process.env.COLLECT_ENABLED = "true";
  const visited: string[] = [];
  const posts = async (url: string, view: string, cookie: string | null) => {
    visited.push(url);
    assert.equal(view, "share");
    assert.equal(cookie, null);
    return url === topicUrl("early") && collectDropped ? [post("9901")] : [];
  };
  let rss = rankXml(["early", "five", "six"]);
  let backup = ["five", "six", "seven"];
  let collectDropped = false;
  const listing = async (url: string) => {
    const body = url.includes("whatshot")
      ? JSON.stringify({ code: 200, updateTime: new Date().toISOString(), data: backup.map(id => ({ url: topicUrl(id) })) })
      : rss;
    return { status: 200, url, headers: new Headers(), body: Buffer.from(body), text: () => body };
  };
  try {
    const first = await collectPublicLeads({ listing, posts });
    assert.ok("rankedTopics" in first);
    assert.equal(first.rankedTopics, 4);
    assert.equal(first.followUpTopics, 0);
    assert.equal(visited.filter(url => url === topicUrl("five")).length, 1);

    visited.length = 0;
    collectDropped = true;
    rss = "<rss><channel><item><title>upstream placeholder</title></item></channel></rss>";
    const changed = await collectPublicLeads({ listing, posts });
    assert.ok("rankedTopics" in changed);
    assert.equal(changed.rankedTopics, 3);
    assert.equal(changed.followUpTopics, 1);
    assert.equal(changed.followUpNewPosts, 1);
    assert.equal(changed.newUndatedPosts, 1);
    assert.deepEqual(changed.upstreams, { rss: false, whatshot: true });
    assert.equal(visited.filter(url => url === topicUrl("early")).length, 1);

    const [saved] = await sql`SELECT value FROM settings WHERE key='maimai.public-leads.topics'`;
    const expired = { ...saved.value, followUp: [{ url: topicUrl("early"), rankedAt: Date.now() - 25 * 3600_000 }] };
    await sql`UPDATE settings SET value=${sql.json(expired)} WHERE key='maimai.public-leads.topics'`;
    visited.length = 0;
    backup = [];
    const cached = await collectPublicLeads({ listing, posts });
    assert.ok("rankedTopics" in cached);
    assert.equal(cached.source, "cache");
    assert.equal(cached.followUpTopics, 0);
    assert.equal((await readPublicLeads()).status.ok, false);
    assert.ok(!visited.includes(topicUrl("early")));

    rss = rankXml(Array.from({ length: 15 }, (_, i) => `current-${i}`));
    backup = ["extra-one", "extra-two", "extra-three"];
    visited.length = 0;
    const full = await collectPublicLeads({ listing, posts });
    assert.ok("rankedTopics" in full);
    assert.equal(full.rankedTopics, 18);
    assert.equal(full.followUpTopics, 0);
    assert.equal(visited.length, 18);
  } finally { process.env.COLLECT_ENABLED = "false"; }
});

test("dropped topics remain available for rotation within the public request cap", async () => {
  process.env.COLLECT_ENABLED = "true";
  const rank = Array.from({length:15}, (_, i) => "now" + i);
  const previous = { topics: Array.from({length:10}, (_, i) => topicUrl("old" + i)), fetchedAt: Date.now() };
  const listing = async (url: string) => {
    const body = url.includes("whatshot") ? "{}" : rankXml(rank);
    return { status: 200, url, headers: new Headers(), body: Buffer.from(body), text: () => body };
  };
  try {
    await sql`INSERT INTO settings(key,value) VALUES ('maimai.public-leads.topics',${sql.json(previous)})
      ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
    const result = await collectPublicLeads({ listing, posts: async () => [] });
    assert.ok("rankedTopics" in result);
    assert.equal(result.topics, 18);
    assert.equal(result.followUpTopics, 3);
    const [saved] = await sql`SELECT value FROM settings WHERE key='maimai.public-leads.topics'`;
    assert.equal(saved!.value.followUp.length, 10);
  } finally { process.env.COLLECT_ENABLED = "false"; }
});

test("a full merged ranking cannot permanently starve other ranked and recently dropped topics", async t => {
  process.env.COLLECT_ENABLED = "true";
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const current = Array.from({ length: 15 }, (_, i) => "primary" + i);
  const extra = ["extra1", "extra2", "extra3", "extra4", "extra5"];
  const previous = { topics: [...current, ...extra, "dropped"].map(topicUrl), fetchedAt: now };
  const visited = new Set<string>();
  const listing = async (url: string) => {
    const body = url.includes("whatshot")
      ? JSON.stringify({ code: 200, updateTime: new Date(now).toISOString(), data: current.map(id => ({ url: topicUrl(id) })) })
      : rankXml(extra);
    return { status: 200, url, headers: new Headers(), body: Buffer.from(body), text: () => body };
  };
  try {
    await sql`INSERT INTO settings(key,value) VALUES ('maimai.public-leads.topics',${sql.json(previous)})
      ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
    for (let i = 0; i < 2; i++) {
      const round: string[] = [];
      await collectPublicLeads({ listing, posts: async url => { round.push(url); visited.add(url); return []; } });
      assert.equal(new Set(round).size, 18);
      assert.deepEqual(round.slice(0, 15), current.map(topicUrl));
      now += 1800_000;
    }
    assert.equal(visited.size, 21);
    assert.ok(visited.has(topicUrl("dropped")));
  } finally { process.env.COLLECT_ENABLED = "false"; }
});
