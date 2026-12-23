import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { app } from "../index";

const migrations = ["0001_initial.sql", "0002_indexes.sql", "0003_seed_rss.sql", "0004_rss_registry.sql"];
const migration = (name) => readFileSync(new URL("../../migrations/" + name, import.meta.url), "utf8");

function fixture() {
  const db = new DatabaseSync(":memory:");
  for (const name of migrations) db.exec(migration(name));
  db.exec(`insert into rss_feeds(id,name,url,enabled,created_at,updated_at,kind)
    values ('f-a','A','https://fixture.invalid/a',1,'2026-01-01','2026-01-01','global'),
           ('f-b','B','https://fixture.invalid/b',1,'2026-01-01','2026-01-01','life')`);
  const insert = db.prepare(`insert into rss_entries(id,feed_id,title,link,published_at,fetched_at,category,tags_json,source_hash,canonical_url)
    values(?,?,?,?,?,?,?,?,?,?)`);
  const member = db.prepare("insert into rss_entry_feeds(entry_id,feed_id,first_seen_at,last_seen_at) values(?,?,?,?)");
  const id = (i) => "entry-" + String(i).padStart(3, "0");
  const timestamp = "2026-12-23T00:00:00Z";
  for (let i = 59; i >= 0; i--) {
    const key = id(i);
    // Reverse insertion, equal effective dates (including missing published_at),
    // varied membership counts, and a second older group.
    const date = i < 50 ? timestamp : "2026-12-22T00:00:00Z";
    insert.run(key, "f-a", key, "https://fixture.invalid/" + key, i % 2 ? date : null, date,
      i % 2 ? "childcare" : "other", JSON.stringify(["tag" + i]), key, "https://fixture.invalid/" + key);
    if (i % 3) member.run(key, "f-a", date, date);
    if (i % 5 === 0) member.run(key, "f-b", date, date);
  }
  const sql = [];
  const env = { API_RATE_LIMITER: { limit: async () => ({success:true}) },
    DB: {prepare(query) { const stmt = db.prepare(query);
      return {bind(...args) {return {async all() {sql.push(query);return {results:stmt.all(...args)};}};}};
    }}
  };
  const page = async (query = "") => {
    const response = await app.request("/api/v2/rss/entries" + query, {}, env);
    expect(response.status).toBe(200);
    return await response.json();
  };
  return {db, sql, id, page, migrate: () => db.exec(migration("0005_rss_latest_index.sql"))};
}

describe("RSS latest page", () => {
  it("preserves the latest page after adding the index and provides stable, complete unfiltered pagination", async () => {
    const f = fixture();
    try {
      const expected = Array.from({length:60}, (_,i)=>f.id(i));
      const ids = (r) => r.data.map(row=>row.id);
      const before = await f.page("?limit=24");
      f.migrate();
      const first = await f.page("?limit=24");
      expect(first.data).toEqual(before.data);
      expect(first.data[0]).toMatchObject({id:f.id(0), published_at:null, feed_ids:["f-b"], feed_kinds:["life"], tags:["tag0"]});
      expect(first.meta).toMatchObject({limit:24,offset:0,result_count:24});
      for (const limit of [1, 23, 24, 25, 100]) {
        const got=[];
        for (let offset=0; offset<60; offset+=limit) got.push(...ids(await f.page("?limit="+limit+"&offset="+offset)));
        expect(got).toEqual(expected);
      }
      expect(f.sql.some(q=>q.includes("with latest as materialized"))).toBe(true);
      expect(f.db.prepare("select name from sqlite_master where type='index' and name='idx_rss_entries_latest'").get()).toBeTruthy();
    } finally {f.db.close();}
  });

  it("keeps legacy filtered results and excludes filtered/offset/large pages from the bounded query", async () => {
    const f = fixture();
    try {
      const paths = ["?limit=24&category=childcare","?limit=24&feed_id=f-b","?limit=24&kind=life",
        "?limit=24&since=2026-12-23","?limit=24&category=childcare&kind=life"];
      const before = [];
      for (const p of paths) before.push((await f.page(p)).data);
      f.migrate();
      for (const [i,p] of paths.entries()) {
        const result = await f.page(p);
        expect(result.data).toEqual(before[i]);
        expect(f.sql.at(-1)).not.toContain("with latest as materialized");
        expect(f.sql.at(-1)).not.toContain("desc, e.id asc");
      }
      for (const p of ["?limit=25","?limit=24&offset=1",""]) {
        await f.page(p);
        expect(f.sql.at(-1)).not.toContain("with latest as materialized");
        expect(f.sql.at(-1)).toContain("desc, e.id asc");
      }
    } finally {f.db.close();}
  });
});
