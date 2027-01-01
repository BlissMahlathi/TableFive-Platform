import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.TABLEFIVE_E2E_BASE_URL;

if (!baseURL) {
  throw new Error("TABLEFIVE_E2E_BASE_URL must point to a running non-production TableFive environment.");
}

const parsedBaseURL = new URL(baseURL);
const isLoopback = ["localhost", "127.0.0.1", "::1"].includes(parsedBaseURL.hostname);

if (!isLoopback && process.env.TABLEFIVE_E2E_ALLOW_REMOTE !== "1") {
  throw new Error("Remote E2E targets require TABLEFIVE_E2E_ALLOW_REMOTE=1. Never target production.");
}

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "desktop-chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "mobile-chromium",
      use: { ...devices["Pixel 7"] },
    },
  ],
});
