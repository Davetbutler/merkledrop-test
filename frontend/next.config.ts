// Explicitly set Turbopack root to avoid workspace root inference warnings
const nextConfig: any = {
  output: "standalone",
  turbopack: {
    root: __dirname,
  },
};

export default nextConfig;
