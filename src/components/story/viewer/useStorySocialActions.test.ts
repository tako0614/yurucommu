import { expect, test } from "bun:test";

test("story social actions preserve their target and fallback behavior", async () => {
  // Module replacement belongs to a child test process so the main suite's API
  // module and other story tests keep their own imports.
  const child = Bun.spawn(
    [
      process.execPath,
      "test",
      "./src/components/story/viewer/useStorySocialActions.fixture.ts",
    ],
    { cwd: process.cwd(), stdout: "pipe", stderr: "pipe" },
  );
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  expect(exitCode, `${stdout}\n${stderr}`).toBe(0);
  expect(`${stdout}\n${stderr}`).toContain("8 pass");
});
