// @vitest-environment node
import { it, expect } from "vitest";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

it("keeps Electron's node-gyp factory and HTTP header extraction compatible with patched tar", async () => {
  const require = createRequire(import.meta.url);
  const electronRequire = createRequire(require.resolve("@electron/rebuild"));
  const gypRequire = createRequire(electronRequire.resolve("node-gyp"));
  const tar = gypRequire("tar");
  expect(gypRequire("tar/package.json").version).toMatch(/^8\./);
  const directory = mkdtempSync(join(tmpdir(), "clientflow-native-archive-"));
  const version = process.versions.node;
  const source = join(directory, "source"),
    devDir = join(directory, "headers");
  const filename = `node-v${version}-headers.tar.gz`;
  const entryRoot = `node-v${version}`;
  const fixtureHeader = "/* synthetic ClientFlow header installation fixture */\n";
  const library = Buffer.from("synthetic-node-library-checksum-fixture");
  const requests: string[] = [];
  let archive: Buffer;
  const hash = (value: Buffer) => createHash("sha256").update(value).digest("hex");
  const server = createServer((req, res) => {
    requests.push(req.url ?? "");
    const checksums = `${hash(archive)}  ${filename}\n${hash(library)}  win-x64/node.lib\n`;
    const body = req.url?.endsWith(filename)
      ? archive
      : req.url?.endsWith("SHASUMS256.txt")
        ? Buffer.from(checksums)
        : req.url?.endsWith("/win-x64/node.lib")
          ? library
          : null;
    res.writeHead(body ? 200 : 404);
    res.end(body ?? "Unknown fixture path");
  });
  try {
    mkdirSync(join(source, entryRoot, "include/node"), { recursive: true });
    writeFileSync(join(source, entryRoot, "include/node/node.h"), fixtureHeader);
    writeFileSync(join(source, entryRoot, "include/node/common.gypi"), "{}\n");
    const archivePath = join(directory, filename);
    await tar.create({ file: archivePath, cwd: source, gzip: true, portable: true }, [entryRoot]);
    archive = readFileSync(archivePath);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Fixture port unavailable");
    const gyp = electronRequire("node-gyp")();
    gyp.parseArgv([
      process.execPath,
      "node-gyp",
      "install",
      `--target=${version}`,
      `--dist-url=http://127.0.0.1:${address.port}`,
      "--arch=x64",
      "--loglevel=silent",
    ]);
    gyp.devDir = devDir;
    expect(typeof gyp.commands.configure).toBe("function");
    expect(typeof gyp.commands.build).toBe("function");
    await gyp.commands.install([]);
    expect(readFileSync(join(devDir, version, "include/node/node.h"), "utf8")).toBe(fixtureHeader);
    expect(requests.some((url) => url.endsWith(filename))).toBe(true);
    expect(requests.some((url) => url.endsWith("SHASUMS256.txt"))).toBe(true);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (dirname(directory) !== tmpdir() || !directory.includes("clientflow-native-archive-"))
      throw new Error("Unexpected fixture path");
    rmSync(directory, { recursive: true, force: true });
  }
}, 30000);
