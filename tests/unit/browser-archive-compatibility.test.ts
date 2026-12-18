// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";

it("completes Playwright ZIP extraction on the CI Node runtime", () => {
  const require = createRequire(import.meta.url);
  const core = dirname(require.resolve("playwright-core/package.json"));
  const bundle = join(core, "lib/coreBundle.js");
  const utilities = join(core, "lib/utilsBundle.js");
  const directory = mkdtempSync(join(tmpdir(), "clientflow-browser-zip-"));
  try {
    const child = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import {createRequire} from 'node:module';
      import {createWriteStream, readFileSync} from 'node:fs';
      import {once} from 'node:events';
      import {join} from 'node:path';
      const require=createRequire(import.meta.url);
      const {utils:{extractZip:extract}}=require(${JSON.stringify(bundle)});
      const {yazl}=require(${JSON.stringify(utilities)});
      const directory=${JSON.stringify(directory)};
      const archive=join(directory,'browser.zip');
      const zip=new yazl.ZipFile();
      for(let n=0;n<30;n++)zip.addBuffer(Buffer.alloc(4096,n),'chrome/file-'+n);
      const output=createWriteStream(archive);zip.outputStream.pipe(output);zip.end();
      await once(output,'close');
      await extract(archive,{dir:join(directory,'extracted')});
      if(readFileSync(join(directory,'extracted/chrome/file-29'))[0]!==29)throw Error('Invalid extracted bytes');
      process.stdout.write('extracted');
    `,
      ],
      { encoding: "utf8", timeout: 15000, windowsHide: true },
    );
    expect(
      child.error,
      "ZIP extraction must finish rather than hang after download",
    ).toBeUndefined();
    expect(child.status, child.stderr).toBe(0);
    expect(child.stdout).toBe("extracted");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 20000);
