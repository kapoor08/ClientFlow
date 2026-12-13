import "server-only";
import { getRateLimitRedis } from "@/server/rate-limit";
import {
  createMemorySignInFailureStore,
  createRedisSignInFailureStore,
  SIGN_IN_FAILURE_SCRIPT,
} from "./sign-in-failures";
const development = createMemorySignInFailureStore();
const shared = createRedisSignInFailureStore((key, args) =>
  getRateLimitRedis().eval(SIGN_IN_FAILURE_SCRIPT, [key], args),
);
export const signInFailures = {
  read: (email: string) =>
    (process.env.NODE_ENV === "development" ? development : shared).read(email),
  fail: (email: string, generation: string) =>
    (process.env.NODE_ENV === "development" ? development : shared).fail(email, generation),
  clear: (email: string, generation?: string) =>
    (process.env.NODE_ENV === "development" ? development : shared).clear(email, generation),
};
