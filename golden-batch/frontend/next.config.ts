import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: { position: "bottom-right" },
  // the frontend is a standalone app inside the repository (its own lockfile)
  turbopack: { root: __dirname },
};

export default nextConfig;
