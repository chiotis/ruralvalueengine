import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { Db } from "../src/db.js";
import { buildApp } from "../src/app.js";
import { ConsoleMailer } from "../src/mailer.js";
import { nameKey, parseImport } from "../src/member-import.js";
import { cfg as pcfg, freshDb } from "./helpers.js";

let db: Db;
let app: FastifyInstance;
let mailer: ConsoleMailer;
const ADMIN = { authorization: "Bearer admin-secret" };

beforeAll(async () => {
  db = await freshDb();
  mailer = new ConsoleMailer(false);
  app = buildApp(db, { databaseUrl: "", port: 0, jwtSecret: "jwt", qrKeys: pcfg.qrKeys, adminToken: "admin-secret", networkTz: "Europe/Athens" }, mailer);
  const biz = (id: string, el: string, en: string | null, email: string) =>
    db
      .query(
        `INSERT INTO catalog_items(id, kind, wp_id, slug, title_el, title_en, data, wp_modified) VALUES ($1, 'business', $2, $1, $3, $4, $5, now())`,
        [id, Number(id.split("-")[1]), el, en, JSON.stringify({ email })],
      )
      .then(() => db.query("INSERT INTO members(id, wp_id, name) VALUES ($1, $2, $3)", [id, Number(id.split("-")[1]), el]));
  await biz("biz-1", "Κοιν.Σ.Επ. “5ENTE”", null, "info@5ente.com");
  await biz("biz-2", "Μπελλαίικο", "Bellaiiko", "");
  await biz("biz-3", "Θαλόρη", "Thalori", "");
  await biz("biz-4", "Οινοποιείο Ντουράκη", null, "");
  await biz("biz-5", "Villa Kerasia", null, "");
  await biz("biz-6", "Villa Kerasia", null, ""); // a duplicate listing
});
afterAll(async () => {
  await app.close();
  await db.end();
});

async function memberLogin(email: string) {
  await app.inject({ method: "POST", url: "/v1/member/auth/email/start", payload: { email } });
  const sent = mailer.sent.filter((m) => m.email === email.trim().toLowerCase()).at(-1);
  if (!sent) return null;
  const r = await app.inject({ method: "POST", url: "/v1/member/auth/email/verify", payload: { email, code: sent.code } });
  return r.json() as { members: string[] };
}

// As copied from the epaithros members Google Sheet: tab-separated, with a password column that must be dropped.
const SHEET = [
  "title_el\trelated_user\tpassword\temail\ttype\ttitle_en",
  "Κοιν.Σ.Επ. “5ENTE”\tb2b_koin_s_ep_5ente\tsecret1\tinfo@5ente.com\tΔραστηριότητες\t",
  "Μπελλαίικο\tb2b_mpellaiiko\tsecret2\tinfo@mpelleiko.gr\tΔιαμονή\t",
  "ΘΑΛΟΡΗ\tb2b_thalori\tsecret3\t Info@Thalori.com \t\"Διαμονή\nΕστίαση\"\tThalori",
  "Οινοποιείο Ντουράκη \tb2b_dourakiswinery\tsecret4\tinfo@dourakiswinery.gr\r\r\t\t",
  "Villa Kerasia\tb2b_kerasia\tsecret5\tinfo@villa-kerasia.gr\t\t",
  "Cretan Wild\tb2b_cretanwild\tsecret6\thelen@cretanwild.gr\t\t",
  "Broken\tb2b_broken\tsecret7\tnot-an-email\t\t",
].join("\n");

describe("epaithros+ member logins import", () => {
  it("parses a pasted sheet and drops columns it doesn't know", () => {
    const { rows, columns } = parseImport(SHEET);
    expect(columns).toEqual(["name_el", "username", "email", "name_en"]);
    expect(rows).toHaveLength(7);
    expect(rows[2]).toEqual({ line: 4, email: "Info@Thalori.com", username: "b2b_thalori", name_el: "ΘΑΛΟΡΗ", name_en: "Thalori" });
    expect(JSON.stringify(rows)).not.toContain("secret");
    expect(nameKey("Κοιν.Σ.Επ. “5ENTE”")).toBe(nameKey("ΚΟΙΝ ΣΕΠ 5ENTE"));
  });

  it("previews matches without storing anything", async () => {
    const r = (await app.inject({ method: "POST", url: "/v1/admin/member-users/import", headers: ADMIN, payload: { text: SHEET } })).json();
    expect(r.applied).toBe(false);
    expect(r.summary).toEqual({ rows: 7, matched: 4, unmatched: 1, ambiguous: 1, invalid_email: 1 });
    const by = (u: string) => r.results.find((x: { username: string }) => x.username === u);
    expect(by("b2b_koin_s_ep_5ente")).toMatchObject({ status: "matched", member_id: "biz-1", how: "business_email" });
    expect(by("b2b_mpellaiiko")).toMatchObject({ status: "matched", member_id: "biz-2", how: "name" });
    expect(by("b2b_thalori")).toMatchObject({ status: "matched", member_id: "biz-3", email: "info@thalori.com" });
    expect(by("b2b_dourakiswinery")).toMatchObject({ status: "matched", member_id: "biz-4", email: "info@dourakiswinery.gr" });
    expect(by("b2b_kerasia")).toMatchObject({ status: "ambiguous", candidates: [{ id: "biz-5" }, { id: "biz-6" }] });
    expect(by("b2b_cretanwild").status).toBe("unmatched");
    expect(by("b2b_broken").status).toBe("invalid_email");
    expect(await memberLogin("info@mpelleiko.gr")).toBeNull();
  });

  it("stores the matches, lets those emails sign in, and is safe to repeat", async () => {
    const r = (await app.inject({ method: "POST", url: "/v1/admin/member-users/import", headers: ADMIN, payload: { text: SHEET, apply: true } })).json();
    expect(r).toMatchObject({ applied: true, added: 4 });
    expect(r.members_without_login.map((m: { id: string }) => m.id)).toEqual(["biz-5", "biz-6"]);
    expect((await memberLogin("info@mpelleiko.gr"))?.members).toEqual(["biz-2"]);
    expect((await memberLogin("INFO@thalori.com"))?.members).toEqual(["biz-3"]);
    expect(await memberLogin("helen@cretanwild.gr")).toBeNull();

    const again = (await app.inject({ method: "POST", url: "/v1/admin/member-users/import", headers: ADMIN, payload: { text: SHEET, apply: true } })).json();
    expect(again.added).toBe(0);
    const stored = await db.query("SELECT member_id, source, epaithros_user FROM member_users ORDER BY member_id");
    expect(stored.rows).toContainEqual({ member_id: "biz-2", source: "epaithros", epaithros_user: "b2b_mpellaiiko" });
  });

  it("resolves an ambiguous or unmatched row with an explicit member id", async () => {
    const r = (
      await app.inject({
        method: "POST",
        url: "/v1/admin/member-users/import",
        headers: ADMIN,
        payload: { rows: [{ email: "info@villa-kerasia.gr", username: "b2b_kerasia", member_id: "biz-5" }, { email: "x@y.gr", member_id: "biz-404" }], apply: true },
      })
    ).json();
    expect(r.results.map((x: { status: string }) => x.status)).toEqual(["matched", "unmatched"]);
    expect((await memberLogin("info@villa-kerasia.gr"))?.members).toEqual(["biz-5"]);
  });

  it("needs an email column and the admin token", async () => {
    const bad = await app.inject({ method: "POST", url: "/v1/admin/member-users/import", headers: ADMIN, payload: { text: "name\tuser\nA\tb" } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toBe("email_column_missing");
    expect((await app.inject({ method: "POST", url: "/v1/admin/member-users/import", payload: { text: SHEET } })).statusCode).toBe(401);
  });
});
