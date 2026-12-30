import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The presigner is real (local crypto, no network), so the signed URL shows
// which access key the client signed with.
describe("S3 credentials", () => {
  beforeEach(() => {
    vi.resetModules();
    for (const name of ["STORAGE_DRIVER", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_PROFILE"]) {
      vi.stubEnv(name, undefined);
    }
    vi.stubEnv("S3_ENDPOINT_URL", "https://s3.us-east-1.amazonaws.com");
    vi.stubEnv("S3_REGION", "us-east-1");
    // What the default AWS credential chain finds first; on ECS, the task role.
    vi.stubEnv("AWS_ACCESS_KEY_ID", "chain-access-key");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "chain-secret-key");
  });
  afterEach(() => vi.unstubAllEnvs());

  async function signingKey() {
    const { getSignedUrl } = await import("../storage.js");
    const url = await getSignedUrl("some/key");
    return url && new URL(url).searchParams.get("X-Amz-Credential")?.split("/")[0];
  }

  it("signs with the stored keys when both are set", async () => {
    vi.stubEnv("S3_ACCESS_KEY_ID", "stored-access-key");
    vi.stubEnv("S3_SECRET_ACCESS_KEY", "stored-secret-key");
    expect(await signingKey()).toBe("stored-access-key");
  });

  it("signs with the default AWS credential chain when neither is set", async () => {
    expect(await signingKey()).toBe("chain-access-key");
  });

  it.each(["S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"])("is disabled with only %s", async (name) => {
    vi.stubEnv(name, "half-a-pair");
    const { storageEnabled } = await import("../storage.js");
    expect(storageEnabled).toBe(false);
  });
});
