import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

import { createEntrySource } from "./build-yurucommu-worker.ts";
import {
  PRODUCT_CLIENT_KEY,
  PRODUCT_WIRE_IDENTITY,
} from "../src/product-identity.ts";

const rootDir = new URL("../", import.meta.url);

// The two producers of the discovery document: the authored Worker entry and
// the dev mock every local client is pointed at. They are the pair that drifted
// apart in the sibling product, so they are the pair this test binds together.
const PRODUCERS = [
  "scripts/yurucommu-worker-entry.ts",
  "scripts/dev-mock-server.ts",
] as const;

describe("product wire identity", () => {
  // `product` names the family engine (@takosjp/yurucommu-core), which is what
  // mobile clients compare against before making any other call.
  test("advertises the yurucommu family engine token", () => {
    expect(PRODUCT_WIRE_IDENTITY.product).toBe("yurucommu");
    expect(PRODUCT_WIRE_IDENTITY.clients.map((client) => client.id)).toContain(
      PRODUCT_CLIENT_KEY,
    );
  });

  test("the Worker entry consumes the canonical document", async () => {
    const entrySource = createEntrySource({});
    const runtimeSource = await readFile(
      new URL("scripts/yurucommu-worker-entry.ts", rootDir),
      "utf8",
    );
    expect(entrySource).toContain("createYurucommuWorkerEntry(");
    expect(runtimeSource).toContain("import { PRODUCT_WIRE_IDENTITY }");
    expect(runtimeSource).toContain("discovery: PRODUCT_WIRE_IDENTITY");
  });
});

describe("wire identity has one home", () => {
  // Scoped to the discovery producers on purpose: "yurucommu" is also a valid
  // notification-pusher product key elsewhere in the mock, and a repo-wide
  // string ban would be namespace-blind.
  test("no discovery producer re-declares the tokens", async () => {
    const offenders: string[] = [];
    for (const producer of PRODUCERS) {
      const text = await readFile(new URL(producer, rootDir), "utf8");
      const discoveryBlock = extractDiscoveryDocument(text);
      for (const match of discoveryBlock.matchAll(
        /\b(?:product|serverId|id):\s*"(yurucommu|yurume|yurucommu-server)"/g,
      )) {
        offenders.push(`${producer}: ${match[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

/**
 * Returns the region of a producer that builds the discovery document: the
 * `discovery: PRODUCT_WIRE_IDENTITY` in the Worker entry, or the body of
 * `function discovery(...)` in the mock.
 */
function extractDiscoveryDocument(text: string): string {
  const start = text.search(
    /discovery: PRODUCT_WIRE_IDENTITY|function discovery\(/,
  );
  if (start < 0) {
    throw new Error("producer no longer builds a discovery document");
  }
  const end = text.indexOf("\n}\n", start);
  return text.slice(start, end < 0 ? undefined : end);
}
