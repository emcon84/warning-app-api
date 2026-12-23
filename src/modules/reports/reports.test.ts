import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { isAdmin } from "../../shared/admin";
import { reportsRouter } from "./reports.router";
import { isValidCategory } from "./reports.service";

const send = (method: string, headers: Record<string, string> = {}) =>
  reportsRouter.handle(new Request("http://localhost/api/reports/some-id", {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: method === "PUT" ? JSON.stringify({ description: "changed" }) : undefined,
  }));

describe("report permissions", () => {
  const previous = process.env.ADMIN_CLERK_IDS;
  beforeAll(() => { process.env.ADMIN_CLERK_IDS = "user_admin, user_other"; });
  afterAll(() => {
    if (previous === undefined) delete process.env.ADMIN_CLERK_IDS;
    else process.env.ADMIN_CLERK_IDS = previous;
  });

  test("anonymous visitors cannot edit or delete reports", async () => {
    expect((await send("PUT")).status).toBe(401);
    expect((await send("DELETE")).status).toBe(401);
  });

  test("a forged token does not grant access", async () => {
    expect((await send("DELETE", { Authorization: "Bearer a.b.c" })).status).toBe(401);
  });

  test("only the configured ids are admins", () => {
    expect(isAdmin("user_admin")).toBe(true);
    expect(isAdmin("user_other")).toBe(true);
    expect(isAdmin("user_neighbor")).toBe(false);
    expect(isAdmin(null)).toBe(false);
  });
});

describe("report categories", () => {
  test("accepts problems that fit no other category", () => {
    expect(isValidCategory("otro")).toBe(true);
    expect(isValidCategory("baches")).toBe(true);
    expect(isValidCategory("cualquiera")).toBe(false);
  });
});
