import { defineConfig } from "vitest/config";
import path from "node:path";
import base from "./vitest.config";
import { mutations } from "./scripts/test-mutations.mjs";
const name = process.env.CF085_MUTATION as keyof typeof mutations;
const mutation = mutations[name];
if (!mutation) throw new Error("Select an explicit CF-085 mutation probe.");
const target = path.resolve(__dirname, mutation.source).replaceAll("\\", "/");
export default defineConfig({
  ...base,
  plugins: [
    ...(base.plugins || []),
    {
      name: "cf085-in-memory-mutation",
      enforce: "pre",
      transform(source, id) {
        if (id.split("?")[0].replaceAll("\\", "/") !== target) return;
        if (!source.includes(mutation.from))
          throw new Error("Mutation source changed; review probe.");
        console.log(`CF085_MUTATION_APPLIED:${name}`);
        return { code: source.replaceAll(mutation.from, mutation.to), map: null };
      },
    },
  ],
  test: { ...base.test, include: [mutation.test] },
});
