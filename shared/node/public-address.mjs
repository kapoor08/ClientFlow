import { BlockList, isIP } from "node:net";
// Conservative exclusions, including globally-reachable special-use assignments.
// https://www.iana.org/assignments/iana-ipv4-special-registry/
// https://www.iana.org/assignments/iana-ipv6-special-registry/
const forbiddenV4 = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.31.196.0", 24],
  ["192.52.193.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["192.175.48.0", 24],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
])
  forbiddenV4.addSubnet(network, prefix, "ipv4");
forbiddenV4.addAddress("168.63.129.16", "ipv4"); // Azure platform virtual address.
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const forbiddenV6 = new BlockList();
for (const [network, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["2620:4f:8000::", 48],
  ["3ffe::", 16],
  ["3fff::", 20],
])
  forbiddenV6.addSubnet(network, prefix, "ipv6");

/** @param {string} address @returns {boolean} */
export function isPublicAddress(address) {
  if (address.includes("%")) return false;
  const family = isIP(address);
  if (family === 4) return !forbiddenV4.check(address, "ipv4");
  if (family === 6) return globalV6.check(address, "ipv6") && !forbiddenV6.check(address, "ipv6");
  return false;
}
