import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { SessionUser } from "@/lib/rbac";

let current: SessionUser | null = null;
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/session")>()), getSessionUser: async () => current }));

const { listTools, callTool, IRREVERSIBLE, confirmCode } = await import("@/lib/mcp/tools");
const { updateRolePermissions } = await import("@/lib/roles");

const db = new PrismaClient();
const stamp = String(Date.now()).slice(-7);
const actor = (id: string, permissions: string[]): SessionUser => ({
  id, email: `${id}@t.io`, firstName: "T", lastName: "U", avatarUrl: null, jobTitle: null, timeZone: null, phone: null,
  status: "ACTIVE", teamId: null, teamName: null, managedTeamIds: [], roleId: "r", roleName: "x", permissions, prefs: {},
});
const call = (name: string, args: Record<string, unknown>) => callTool(name, args, "http://localhost", "127.0.0.1");
const text = (r: { content: unknown[] }) => (r.content[0] as { text: string }).text;
const codeIn = (t: string) => /confirm: "([^"]+)"/.exec(t)?.[1];
let admin: SessionUser, userId = "", projectId = "";

beforeAll(async () => {
  const role = await db.role.findUniqueOrThrow({ where: { name: "Employee" } });
  userId = (await db.user.create({ data: { firstName: "T", lastName: "mcp", email: `mcp-${stamp}@t.io`, passwordHash: "x", roleId: role.id, status: "ACTIVE" } })).id;
  admin = actor(userId, ["*"]);
  projectId = (await db.project.create({ data: { key: `MC${stamp}`, name: "MCP scratch" } })).id;
});
afterAll(async () => {
  await db.label.deleteMany({ where: { projectId } });
  await db.project.delete({ where: { id: projectId } });
  await db.auditLog.deleteMany({ where: { userId } });
  await db.user.delete({ where: { id: userId } });
  await db.$disconnect();
});

describe("tool coverage", () => {
  // Not for an assistant: sign-in flows, the MCP/OAuth plumbing itself, machine-to-machine hooks, the SSE stream,
  // and CI tokens (refused for AI tokens on purpose, so an assistant can't mint a longer-lived credential).
  const EXCLUDED = /^(auth\/|oauth\/|mcp$|cron$|email\/inbound$|webhooks\/github$|events$|ci-tokens$)/;
  it("every API route method has a tool or is excluded on purpose", () => {
    const src = fs.readFileSync("src/lib/mcp/tools.ts", "utf8");
    const imports: Record<string, string> = {};
    for (const m of src.matchAll(/import \* as (\w+) from "@\/app\/api\/(.*)\/route"/g)) imports[m[1]] = m[2];
    const used = new Set([...src.matchAll(/handler: (\w+)\.(GET|POST|PATCH|PUT|DELETE)/g)].map((m) => `${imports[m[1]]} ${m[2]}`));
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name === "route.ts" ? [path.join(d, e.name)] : []));
    const missing: string[] = [];
    for (const f of walk("src/app/api")) {
      const rel = f.replace(/\\/g, "/").replace("src/app/api/", "").replace("/route.ts", "");
      if (EXCLUDED.test(rel)) continue;
      for (const m of fs.readFileSync(f, "utf8").matchAll(/export (?:const|async function) (GET|POST|PATCH|PUT|DELETE)\b/g)) if (!used.has(`${rel} ${m[1]}`)) missing.push(`${m[1]} ${rel}`);
    }
    expect(missing).toEqual([]);
  });
  it("every irreversible tool exists and asks for confirm", () => {
    const tools = new Map(listTools().map((t) => [t.name, t]));
    for (const name of Object.keys(IRREVERSIBLE)) {
      const t = tools.get(name);
      expect(t, name).toBeDefined();
      expect(t!.inputSchema.properties).toHaveProperty("confirm");
      expect(t!.annotations.destructiveHint).toBe(true);
    }
  });
});

describe("irreversible tools need confirm", () => {
  it("delete_tag only warns without confirm, deletes with it", async () => {
    current = admin;
    const label = await db.label.create({ data: { name: `doomed-${stamp}`, color: "#ff0000", projectId } });
    const first = await call("delete_tag", { id: label.id });
    expect(first.isError).toBeFalsy();
    expect(text(first)).toMatch(/^NOT DONE.*removes it from every ticket/s);
    expect(await db.label.count({ where: { id: label.id } })).toBe(1);
    const second = await call("delete_tag", { id: label.id, confirm: codeIn(text(first)) });
    expect(second.isError).toBeFalsy();
    expect(await db.label.count({ where: { id: label.id } })).toBe(0);
  });
  it("confirm can't be skipped, reused for other arguments, borrowed or kept past 10 minutes", async () => {
    current = admin;
    const a = await db.label.create({ data: { name: `keep-a-${stamp}`, color: "#ff0000", projectId } });
    const b = await db.label.create({ data: { name: `keep-b-${stamp}`, color: "#ff0000", projectId } });
    const codeForA = codeIn(text(await call("delete_tag", { id: a.id })))!;
    const tries = [
      { id: a.id, confirm: true }, // sent up front, never warned
      { id: b.id, confirm: codeForA }, // code for other arguments
      { id: a.id, confirm: confirmCode("someone-else", "delete_tag", { id: a.id }) }, // another user's code
      { id: a.id, confirm: confirmCode(userId, "delete_tag", { id: a.id }, Date.now() - 11 * 60_000) }, // expired
      { id: a.id, confirm: codeForA.replace(/.$/, (c) => (c === "A" ? "B" : "A")) }, // tampered
    ];
    for (const args of tries) expect(text(await call("delete_tag", args)), JSON.stringify(args)).toMatch(/^NOT DONE/);
    expect(await db.label.count({ where: { id: { in: [a.id, b.id] } } })).toBe(2);
  });
  it("a QA deployment needs no confirm, a PROD success does", () => {
    expect(IRREVERSIBLE.record_deployment({ project: "X", version: "1.0.0", environment: "QA" })).toBeNull();
    expect(IRREVERSIBLE.record_deployment({ project: "X", version: "1.0.0", environment: "PROD", status: "FAILED" })).toBeNull();
    expect(IRREVERSIBLE.record_deployment({ project: "X", version: "1.0.0", environment: "PROD" })).toMatch(/X 1\.0\.0.*PROD/);
  });
  it("reads still run straight away", async () => {
    current = admin;
    const r = await call("list_project_tags", { key: `MC${stamp}` });
    expect(r.isError).toBeFalsy();
  });
});

describe("role permissions", () => {
  it("only a super admin may change roles", async () => {
    const r = await db.role.findUniqueOrThrow({ where: { name: "Employee" } });
    await expect(updateRolePermissions(actor(userId, ["user.manage"]), r.id, ["ticket.create"])).rejects.toMatchObject({ status: 403 });
  });
  it("rejects unknown keys", async () => {
    const r = await db.role.findUniqueOrThrow({ where: { name: "Employee" } });
    await expect(updateRolePermissions(admin, r.id, ["ticket.create", "root.everything"])).rejects.toMatchObject({ status: 400 });
  });
  it("grants and takes back release permissions, audited", async () => {
    const r = await db.role.create({ data: { name: `Scratch ${stamp}`, permissions: ["ticket.create"] } });
    try {
      const res = await updateRolePermissions(admin, r.id, ["ticket.create", "release.manage", "release.deploy_prod", "release.manage"]);
      expect(res.role.permissions).toEqual(["release.deploy_prod", "release.manage", "ticket.create"]);
      const log = await db.auditLog.findFirstOrThrow({ where: { entityId: r.id, action: "ROLE_PERMISSIONS_UPDATED" } });
      expect(log.metadata).toMatchObject({ added: ["release.deploy_prod", "release.manage"], removed: [] });
    } finally {
      await db.role.delete({ where: { id: r.id } });
    }
  });
  it("won't strip * from the only super admin role in use", async () => {
    const supers = (await db.role.findMany({ include: { _count: { select: { users: true } } } }))
      .filter((r) => Array.isArray(r.permissions) && (r.permissions as string[]).includes("*") && r._count.users > 0);
    expect(supers).toHaveLength(1); // precondition of the seeded DB
    const only = supers[0];
    try {
      await expect(updateRolePermissions(admin, only.id, ["user.manage"])).rejects.toMatchObject({ status: 409 });
    } finally {
      await db.role.update({ where: { id: only.id }, data: { permissions: only.permissions as string[] } }); // in case the rule ever breaks
    }
  });
});
