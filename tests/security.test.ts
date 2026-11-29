import { describe, expect, it } from "vitest";
import { detectImageType } from "@/lib/image-signature";
import { clientIp, isSameOrigin } from "@/lib/rate-limit";
import { serializeJsonLd } from "@/lib/structured-data";

describe("serializeJsonLd", () => {
  it("escapes a script closing sequence and HTML-significant characters", () => {
    const output = serializeJsonLd({
      name: "</script><script>alert(1)</script>",
      text: "Tom & Jerry",
    });

    expect(output).not.toContain("</script>");
    expect(output).not.toContain("<script>");
    expect(output).toContain("\\u003c/script\\u003e");
    expect(output).toContain("\\u0026");
    expect(JSON.parse(output)).toEqual({
      name: "</script><script>alert(1)</script>",
      text: "Tom & Jerry",
    });
  });
});

describe("detectImageType", () => {
  it("detects JPEG, PNG and WebP signatures", () => {
    expect(detectImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(
      "image/jpeg",
    );
    expect(
      detectImageType(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      ),
    ).toBe("image/png");
    expect(
      detectImageType(
        new Uint8Array([
          0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42,
          0x50,
        ]),
      ),
    ).toBe("image/webp");
  });

  it("rejects HTML and arbitrary bytes", () => {
    expect(detectImageType(new TextEncoder().encode("<html>"))).toBeNull();
    expect(detectImageType(new Uint8Array())).toBeNull();
  });
});

describe("clientIp", () => {
  it("prefers the Cloudflare connecting IP over forwarded headers", () => {
    const request = new Request("https://example.org", {
      headers: {
        "cf-connecting-ip": "203.0.113.10",
        "x-forwarded-for": "198.51.100.4",
      },
    });

    expect(clientIp(request)).toBe("203.0.113.10");
  });

  it("uses x-real-ip next", () => {
    const request = new Request("https://example.org", {
      headers: {
        "x-real-ip": "203.0.113.11",
        "x-forwarded-for": "198.51.100.4",
      },
    });

    expect(clientIp(request)).toBe("203.0.113.11");
  });
});

describe("isSameOrigin", () => {
  it("rejects a mutation without an Origin header", () => {
    const request = new Request("https://example.org", { method: "POST" });
    expect(isSameOrigin(request)).toBe(false);
  });

  it("accepts a matching Origin and rejects a different host", () => {
    const matching = new Request("https://example.org", {
      method: "POST",
      headers: { origin: "https://example.org", host: "example.org" },
    });
    const mismatched = new Request("https://example.org", {
      method: "POST",
      headers: { origin: "https://evil.example", host: "example.org" },
    });

    expect(isSameOrigin(matching)).toBe(true);
    expect(isSameOrigin(mismatched)).toBe(false);
  });

  it("still allows ordinary GET navigation without Origin", () => {
    expect(
      isSameOrigin(new Request("https://example.org", { method: "GET" })),
    ).toBe(true);
  });
});
