import { defineConfig, devices } from "@playwright/test"

export default defineConfig({
  testDir: "test",
  testMatch: "*.spec.ts",
  outputDir: "../../node_modules/.cache/web-tests",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  timeout: 20_000,
  expect: { timeout: 5_000 },
  reporter: [["list"], ["../../contract/playwright.ts"]],
  use: { timezoneId: "UTC" /* the recordings' days */, actionTimeout: 5_000, serviceWorkers: "block" /* so that a test can hold back a file */ },
  projects: [
    { name: "computer", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 }, colorScheme: "dark" } },
    { name: "phone", use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 }, colorScheme: "light" } },
  ],
})
