export default {
  use: {
    channel: process.platform === "win32" ? "msedge" : undefined,
    baseURL: "http://127.0.0.1:5191",
  },
  webServer: {
    env: { VITE_API_BASE_URL: "" },
    command:
      "npm run dev -- --host 127.0.0.1 --port 5191 --strictPort --bypass-lock",
    url: "http://127.0.0.1:5191",
  },
  timeout: 15000,
};
