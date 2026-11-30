#!/usr/bin/env bun

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const repository = new URL("../", import.meta.url);
const manifestPath = ".well-known/takosumi.json";
const modulePath = "deploy/takoform-v2";

export async function prepareTakoformV2QaSource(output: string) {
  const manifest = JSON.parse(
    await readFile(new URL(manifestPath, repository), "utf8"),
  );
  const modules = manifest.install.modules;
  const publishedModule = modules["deploy/takoform"];
  if (!publishedModule || Object.hasOwn(modules, modulePath)) {
    throw new Error(
      "expected the published Takoform module and no v2 selector",
    );
  }
  modules[modulePath] = {
    inputs: [
      ...publishedModule.inputs,
      {
        name: "artifacts",
        source: { kind: "user" },
        type: "json",
        required: true,
        advanced: true,
        label: {
          ja: "検証対象の配布成果物",
          en: "Reviewed install artifacts",
        },
      },
    ],
    requires: publishedModule.requires,
    interfaces: publishedModule.interfaces,
  };

  const files = [
    {
      path: manifestPath,
      bytes: Buffer.from(JSON.stringify(manifest, null, 2) + "\n"),
    },
  ];
  for (const filename of ["main.tf", "outputs.tf"]) {
    const path = `${modulePath}/${filename}`;
    files.push({
      path,
      bytes: await readFile(new URL(`${path}.template`, repository)),
    });
  }

  await mkdir(output, { mode: 0o700 });
  for (const { path, bytes } of files) {
    const destination = join(output, path);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, bytes, { flag: "wx" });
  }
  return {
    modulePath,
    files: files.map(({ path, bytes }) => ({
      path,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    })),
  };
}

if (import.meta.main) {
  const [output, ...extra] = process.argv.slice(2);
  if (!output || extra.length) {
    throw new Error(
      "expected a new output directory for the private QA overlay",
    );
  }
  process.stdout.write(
    JSON.stringify(await prepareTakoformV2QaSource(output)) + "\n",
  );
}
