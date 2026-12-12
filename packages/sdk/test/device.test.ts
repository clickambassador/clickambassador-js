import { describe, expect, it } from "vitest";
import { DeviceLoginError, pollDeviceLogin, startDeviceLogin } from "../src/index.js";
import { fakeDevice } from "./mock.js";

describe("device login", () => {
  it("starts, waits while pending, slows down when told, and returns the token", async () => {
    const device = fakeDevice(["authorization_pending", "slow_down", "authorization_pending", { cap: 5000 }]);
    const login = await startDeviceLogin({
      clientName: "test",
      audience: "business",
      scopes: ["campaigns:write"],
      baseUrl: "https://ca.test",
      fetch: device.fetch,
    });
    expect(login).toMatchObject({
      userCode: "BCDF-GHJK",
      verificationUriComplete: "https://ca.test/device?user_code=BCDF-GHJK",
      interval: 5,
    });
    expect(device.requests[0]!.body).toEqual({ client_name: "test", audience: "business", scopes: ["campaigns:write"] });

    const waits: number[] = [];
    const token = await pollDeviceLogin(login, {
      baseUrl: "https://ca.test",
      fetch: device.fetch,
      sleep: async (ms) => void waits.push(ms),
    });
    expect(waits).toEqual([5000, 5000, 10000, 10000]);
    expect(token).toMatchObject({
      accessToken: "ca_org_secret",
      audience: "business",
      scopes: ["campaigns:read", "campaigns:write"],
      token: { id: "tok-1", dailySpendCapCents: 5000, orgId: "org-1" },
    });
    expect(device.requests.at(-1)!.body).toEqual({ grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: "dev-1" });
  });

  it.each(["access_denied", "expired_token", "invalid_grant"])("ends with %s", async (code) => {
    const device = fakeDevice(["authorization_pending", code]);
    const poll = pollDeviceLogin(
      { deviceCode: "dev-1", interval: 5, expiresIn: 600 },
      { baseUrl: "https://ca.test", fetch: device.fetch, sleep: async () => {} },
    );
    await expect(poll).rejects.toMatchObject({ name: "DeviceLoginError", code });
  });

  it("reports a refused start in OAuth's terms", async () => {
    const device = fakeDevice([]);
    const start = startDeviceLogin({
      clientName: "test",
      audience: "creator",
      scopes: [],
      baseUrl: "https://ca.test",
      fetch: device.fetch,
    });
    await expect(start).rejects.toBeInstanceOf(DeviceLoginError);
    await expect(start).rejects.toMatchObject({ code: "invalid_request", message: "Ask for at least one scope" });
  });
});
