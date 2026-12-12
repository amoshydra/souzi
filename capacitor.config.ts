import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.amoshydra.souzi",
  appName: "Souzi",
  webDir: "dist",
  server: {
    androidScheme: "https",
  },
  plugins: {
    // Native HTTP avoids browser CORS for LLM providers that do not send
    // Access-Control-Allow-Origin. Web builds still need a CORS-enabled host.
    CapacitorHttp: {
      enabled: true,
    },
  },
};

export default config;
