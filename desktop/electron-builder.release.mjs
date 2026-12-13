import { fileURLToPath } from "node:url";
const config = {
  extends: fileURLToPath(new URL("electron-builder.yml", import.meta.url)),
  forceCodeSigning: true,
  directories: { output: "desktop/dist-installer" },
  mac: {
    hardenedRuntime: true,
    notarize: true,
    entitlements: "desktop/entitlements.mac.plist",
    entitlementsInherit: "desktop/entitlements.mac.plist",
  },
  // Signed application content sits inside a separately notarized/stapled DMG.
  // The installed builder warns against optional DMG signing with notarization.
  dmg: { sign: false },
  win: {
    signAndEditExecutable: true,
    signExecutable: true,
    verifyUpdateCodeSignature: true,
    signtoolOptions: { signingHashAlgorithms: ["sha256"] },
  },
};
export default config;
