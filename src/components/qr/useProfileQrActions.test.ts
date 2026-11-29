import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

const fixture = fileURLToPath(
  new URL("./useProfileQrActions.fixture.ts", import.meta.url),
);

test("QR profile actions retain route, lookup, follow and share behavior", () => {
  // Mocking the API in a child process keeps the main suite's imports intact.
  const child = Bun.spawnSync(
    [process.execPath, "--conditions=browser", "test", fixture],
    { stdout: "pipe", stderr: "pipe", timeout: 10_000 },
  );
  const output = child.stdout.toString() + child.stderr.toString();
  expect(child.exitCode, output).toBe(0);
  expect(output).toContain("7 pass");
  expect(output).toContain("0 fail");
}, 15_000);
