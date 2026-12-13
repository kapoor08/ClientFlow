import { neonConfig } from "@neondatabase/serverless";
import { fixtureHttpEndpoint } from "./target.mjs";
// No SQL/results are replaced. Only the validated child fixture's transport URL changes.
neonConfig.fetchEndpoint = fixtureHttpEndpoint(process.env);
