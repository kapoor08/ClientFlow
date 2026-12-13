import configLoader from "next/dist/server/config.js";
import { fileURLToPath } from "node:url";

// Load the real root configuration through Next's own TS/config resolver.
// The fixture builds only the relevant browser components, without DB routes.
export default async function config(phase) {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const deployment = await configLoader.default(phase, root);
  return { headers: deployment.headers, webpack: deployment.webpack };
}
