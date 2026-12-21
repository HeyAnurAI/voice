import type { NextConfig } from "next";

const config: NextConfig = {
  // Loaded by Node as published, not bundled: it loads onnxruntime-node's native addon and
  // files beside its own code.
  serverExternalPackages: ["@heyanurai/voice"],
};

export default config;
