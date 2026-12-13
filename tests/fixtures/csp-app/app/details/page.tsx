import Link from "next/link";
import { Counter } from "../counter";
export default function Details() {
  return (
    <>
      <h1>Fixture details</h1>
      <Counter />
      <Link href="/">Back to fixture</Link>
    </>
  );
}
