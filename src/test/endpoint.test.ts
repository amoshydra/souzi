import { describe, expect, it } from "vitest";
import { assertEndpointAllowed, isPrivateHost } from "../lib/ai-provider";

describe("isPrivateHost", () => {
  it("recognises loopback and local names", () => {
    expect(isPrivateHost("localhost")).toBe(true);
    expect(isPrivateHost("127.0.0.1")).toBe(true);
    expect(isPrivateHost("::1")).toBe(true);
    expect(isPrivateHost("[::1]")).toBe(true);
    expect(isPrivateHost("nas.local")).toBe(true);
  });

  it("recognises private IPv4 ranges", () => {
    expect(isPrivateHost("10.0.0.5")).toBe(true);
    expect(isPrivateHost("172.16.0.1")).toBe(true);
    expect(isPrivateHost("172.31.255.254")).toBe(true);
    expect(isPrivateHost("192.168.1.20")).toBe(true);
  });

  it("rejects public addresses and other ranges", () => {
    expect(isPrivateHost("8.8.8.8")).toBe(false);
    expect(isPrivateHost("172.32.0.1")).toBe(false);
    expect(isPrivateHost("api.example.com")).toBe(false);
  });
});

describe("assertEndpointAllowed", () => {
  it("always allows HTTPS", () => {
    expect(() =>
      assertEndpointAllowed("https://api.example.com/v1", false),
    ).not.toThrow();
  });

  it("rejects local HTTP unless the setting is on", () => {
    expect(() =>
      assertEndpointAllowed("http://192.168.1.20:11434/v1", false),
    ).toThrow("cleartext-off");
    expect(() =>
      assertEndpointAllowed("http://192.168.1.20:11434/v1", true),
    ).not.toThrow();
  });

  it("rejects public HTTP even with the setting on", () => {
    expect(() =>
      assertEndpointAllowed("http://api.example.com/v1", true),
    ).toThrow("insecure-endpoint");
    expect(() =>
      assertEndpointAllowed("http://8.8.8.8/v1", true),
    ).toThrow("insecure-endpoint");
  });

  it("rejects other schemes and malformed addresses", () => {
    expect(() => assertEndpointAllowed("ftp://example.com", true)).toThrow(
      "insecure-endpoint",
    );
    expect(() => assertEndpointAllowed("not a url", true)).toThrow(
      "invalid-endpoint",
    );
  });
});
