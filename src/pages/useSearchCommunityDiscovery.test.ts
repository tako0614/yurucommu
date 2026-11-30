import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

const fixture = fileURLToPath(
  new URL("./useSearchCommunityDiscovery.fixture.ts", import.meta.url),
);

test("search community discovery real hook keeps scoped read lifetimes", () => {
  const child = Bun.spawnSync(
    [process.execPath, "--conditions=browser", "test", fixture],
    { stdout: "pipe", stderr: "pipe", timeout: 10_000 },
  );
  const output = child.stdout.toString() + child.stderr.toString();
  expect(child.exitCode, output).toBe(0);
  expect(output).toContain("5 pass");
  expect(output).toContain("0 fail");
}, 15_000);
