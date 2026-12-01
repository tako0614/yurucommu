import { afterEach, expect, test } from "bun:test";
import { DefaultSelfHostedStrategy } from "./self-hosted-auth.ts";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("password login uses localized outcomes for server refusals", async () => {
  const strategy = new DefaultSelfHostedStrategy();
  const responses = [
    [
      Response.json({ error: "Invalid password" }, { status: 401 }),
      "auth.invalidPassword",
    ],
    [
      new Response("Authentication failed", { status: 401 }),
      "auth.invalidPassword",
    ],
    [
      Response.json({ error: "Too many attempts" }, { status: 429 }),
      "auth.loginRateLimited",
    ],
    [
      Response.json(
        { success: true, error: "Service unavailable" },
        { status: 503 },
      ),
      "auth.loginFailed",
    ],
  ] as const;

  for (const [response, errorKey] of responses) {
    globalThis.fetch = Object.assign(async () => response, {
      preconnect: originalFetch.preconnect,
    });
    expect(await strategy.login("fixture-password")).toEqual({ errorKey });
    expect(response.bodyUsed).toBe(false);
  }
});

test("password login keeps success and transport failure distinct", async () => {
  const strategy = new DefaultSelfHostedStrategy();
  expect(await strategy.login()).toEqual({ errorKey: "auth.passwordRequired" });
  globalThis.fetch = Object.assign(
    async () => Response.json({ success: true }),
    {
      preconnect: originalFetch.preconnect,
    },
  );
  expect(await strategy.login("fixture-password")).toEqual({ success: true });

  globalThis.fetch = Object.assign(
    async () => {
      throw new TypeError("Fixture network failure");
    },
    { preconnect: originalFetch.preconnect },
  );
  expect(await strategy.login("fixture-password")).toEqual({
    errorKey: "auth.networkError",
  });
});
