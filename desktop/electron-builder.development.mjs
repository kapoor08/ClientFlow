import { fileURLToPath } from "node:url";
const config = {
  extends: fileURLToPath(new URL("electron-builder.yml", import.meta.url)),
  forceCodeSigning: false,
  directories: { output: "desktop/dist-development" },
  mac: { identity: null, notarize: false, hardenedRuntime: false },
  win: { signAndEditExecutable: true, signExecutable: false },
};
export default config;
