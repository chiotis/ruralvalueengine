import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db } from "./db.js";
import { AuthError, normaliseEmail } from "./auth.js";

/**
 * Import of epaithros+ member logins. ETAM pastes the epaithros+ member list (from the
 * Google Sheet or a WordPress users export); each row's email is matched to an engine
 * member and stored in member_users, so that person can sign in to the member area.
 */

export interface ImportRow {
  email: string;
  username?: string;
  name_el?: string;
  name_en?: string;
  member_id?: string;
}

export type MatchHow = "member_id" | "business_email" | "name";

export interface RowResult {
  line: number;
  email: string;
  username: string | null;
  name: string | null;
  status: "matched" | "unmatched" | "ambiguous" | "invalid_email";
  member_id?: string;
  member_name?: string;
  how?: MatchHow;
  candidates?: { id: string; name: string }[];
}

// Header names we understand, in Greek or English, as they appear in the sheet or in a WP export.
const HEADERS: Record<string, keyof ImportRow> = {
  email: "email",
  user_email: "email",
  "e-mail": "email",
  related_user: "username",
  username: "username",
  user_login: "username",
  login: "username",
  title_el: "name_el",
  name: "name_el",
  name_el: "name_el",
  "όνομα": "name_el",
  display_name: "name_el",
  title_en: "name_en",
  name_en: "name_en",
  member_id: "member_id",
};

/** Split pasted CSV or TSV (Google Sheets copies as TSV) into rows, honouring quoted cells. */
export function splitTable(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const sep = firstLine.includes("\t") ? "\t" : firstLine.includes(";") && !firstLine.includes(",") ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** Turn a pasted table with a header row into import rows. Unknown columns (e.g. passwords) are dropped. */
export function parseImport(text: string): { rows: (ImportRow & { line: number })[]; columns: string[] } {
  const table = splitTable(text);
  if (table.length === 0) return { rows: [], columns: [] };
  const header = table[0]!.map((h) => HEADERS[h.trim().toLowerCase()]);
  if (!header.includes("email")) throw new AuthError("email_column_missing");
  const rows = table.slice(1).map((cells, i) => {
    const r: ImportRow & { line: number } = { line: i + 2, email: "" };
    header.forEach((key, j) => {
      const v = (cells[j] ?? "").trim();
      if (key && v && !r[key]) r[key] = v;
    });
    return r;
  });
  return { rows, columns: header.filter((h): h is keyof ImportRow => !!h) };
}

/** Compare business names loosely: case, accents, spaces, quotes and punctuation don't matter. */
export function nameKey(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/ς/g, "σ")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

const EmailOk = z.string().email().max(254);

interface MemberRow {
  id: string;
  name: string;
  title_en: string | null;
  email: string | null;
}

export async function matchRows(db: Db, rows: (ImportRow & { line: number })[]): Promise<RowResult[]> {
  const members = (
    await db.query<MemberRow>(
      `SELECT m.id, m.name, c.title_en, lower(trim(c.data->>'email')) AS email
         FROM members m LEFT JOIN catalog_items c ON c.id = m.id AND c.deleted_at IS NULL`,
    )
  ).rows;
  const byId = new Map(members.map((m) => [m.id, m]));
  const byEmail = new Map<string, MemberRow[]>();
  const byName = new Map<string, MemberRow[]>();
  const add = (map: Map<string, MemberRow[]>, key: string | null | undefined, m: MemberRow) => {
    if (!key) return;
    const list = map.get(key) ?? [];
    if (!list.includes(m)) list.push(m);
    map.set(key, list);
  };
  for (const m of members) {
    add(byEmail, m.email, m);
    add(byName, nameKey(m.name), m);
    if (m.title_en) add(byName, nameKey(m.title_en), m);
  }

  return rows.map((r) => {
    const email = normaliseEmail(r.email);
    const base = { line: r.line, email, username: r.username ?? null, name: r.name_el ?? r.name_en ?? null };
    if (!EmailOk.safeParse(email).success) return { ...base, status: "invalid_email" as const };
    const hit = (m: MemberRow, how: MatchHow): RowResult => ({ ...base, status: "matched", member_id: m.id, member_name: m.name, how });
    const pick = (list: MemberRow[] | undefined, how: MatchHow): RowResult | null => {
      if (!list?.length) return null;
      if (list.length === 1) return hit(list[0]!, how);
      return { ...base, status: "ambiguous", candidates: list.map((m) => ({ id: m.id, name: m.name })) };
    };
    if (r.member_id) {
      const m = byId.get(r.member_id);
      return m ? hit(m, "member_id") : { ...base, status: "unmatched" as const };
    }
    const names = [...new Set([r.name_el, r.name_en].filter((n): n is string => !!n).map(nameKey))];
    return (
      pick(byEmail.get(email), "business_email") ??
      names.map((n) => pick(byName.get(n), "name")).find((x) => x) ??
      { ...base, status: "unmatched" as const }
    );
  });
}

export function registerMemberImport(admin: FastifyInstance, db: Db, memberEmailHash: (email: string) => string) {
  // Preview (apply: false) or store the epaithros+ logins. Re-importing the same list changes nothing.
  admin.post("/v1/admin/member-users/import", async (req) => {
    const b = z
      .object({
        text: z.string().max(2_000_000).optional(),
        rows: z
          .array(z.object({ email: z.string().max(300), username: z.string().max(200).optional(), name_el: z.string().max(300).optional(), name_en: z.string().max(300).optional(), member_id: z.string().max(100).optional() }))
          .max(5000)
          .optional(),
        apply: z.boolean().default(false),
      })
      .refine((x) => x.text !== undefined || x.rows !== undefined, "text_or_rows_required")
      .parse(req.body);
    const rows = b.text !== undefined ? parseImport(b.text).rows : b.rows!.map((r, i) => ({ ...r, line: i + 1 }));
    const results = await matchRows(db, rows);

    let added = 0;
    if (b.apply) {
      await withTx(db, async (tx) => {
        for (const r of results) {
          if (r.status !== "matched") continue;
          const ins = await tx.query(
            `INSERT INTO member_users(email_hash, member_id, source, epaithros_user) VALUES ($1, $2, 'epaithros', $3)
             ON CONFLICT (email_hash, member_id) DO UPDATE SET epaithros_user = COALESCE(EXCLUDED.epaithros_user, member_users.epaithros_user)
             RETURNING (xmax = 0) AS inserted`,
            [memberEmailHash(r.email), r.member_id, r.username],
          );
          if ((ins.rows[0] as { inserted: boolean }).inserted) added++;
        }
      });
    }

    const count = (s: RowResult["status"]) => results.filter((r) => r.status === s).length;
    // Members nobody can sign in for yet: no business email on ruralgreece.gr and no extra login.
    const noLogin = await db.query<{ id: string; name: string }>(
      `SELECT m.id, m.name FROM members m LEFT JOIN catalog_items c ON c.id = m.id
        WHERE COALESCE(trim(c.data->>'email'), '') = ''
          AND NOT EXISTS (SELECT 1 FROM member_users u WHERE u.member_id = m.id)
        ORDER BY m.name`,
    );
    return {
      applied: b.apply,
      added,
      summary: { rows: results.length, matched: count("matched"), unmatched: count("unmatched"), ambiguous: count("ambiguous"), invalid_email: count("invalid_email") },
      results,
      members_without_login: noLogin.rows,
    };
  });
}
