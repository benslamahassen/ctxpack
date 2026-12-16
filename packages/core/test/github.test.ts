import { describe, expect, it } from "vitest";
import { downloadGithubRepo, parseGithubRepo } from "@ctxpack/core";

describe("GitHub URLs", () => {
  it("accepts owner/repo, tree, commit, and ref query forms", () => {
    expect(parseGithubRepo("https://github.com/sindresorhus/ky")).toEqual({
      owner: "sindresorhus",
      repo: "ky",
      ref: null,
      subpath: null,
    });
    expect(
      parseGithubRepo("https://github.com/benslamahassen/ctxpack.git/tree/main/apps/worker"),
    ).toMatchObject({
      owner: "benslamahassen",
      repo: "ctxpack",
      ref: "main",
      subpath: "apps/worker",
    });
    expect(parseGithubRepo("https://github.com/owner/repo?ref=feature/retry").ref).toBe(
      "feature/retry",
    );
    expect(
      parseGithubRepo(
        "https://www.github.com/owner/repo/commit/0123456789abcdef0123456789abcdef01234567",
      ).ref,
    ).toBe("0123456789abcdef0123456789abcdef01234567");
  });

  it("rejects non-GitHub hosts, credentials, and unsafe refs", () => {
    expect(() => parseGithubRepo("https://github.com.evil.test/owner/repo")).toThrow(/github.com/);
    expect(() => parseGithubRepo("https://gist.github.com/owner/repo")).toThrow(/github.com/);
    expect(() => parseGithubRepo("http://github.com/owner/repo")).toThrow(/https/);
    expect(() => parseGithubRepo("https://user:token@github.com/owner/repo")).toThrow(
      /credentials/,
    );
    expect(() => parseGithubRepo("https://github.com/owner/repo/pull/4")).toThrow(/tree/);
    expect(() => parseGithubRepo("https://github.com/owner/repo", "../etc")).toThrow(/ref/);
    expect(() => parseGithubRepo("https://github.com/owner/repo?ref=main%0a.evil")).toThrow(/ref/);
  });

  it("does not follow a redirect off GitHub", async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = (input) => {
      const url = String(input);
      calls.push(url);
      return Promise.resolve(
        new Response(null, { status: 302, headers: { location: "https://evil.example/steal" } }),
      );
    };
    await expect(
      downloadGithubRepo(parseGithubRepo("https://github.com/owner/repo"), {
        fetch: fetchImpl,
        maxArchiveBytes: 1000,
        maxUncompressedBytes: 1000,
        maxFiles: 10,
        maxFileBytes: 1000,
        maxTotalBytes: 1000,
      }),
    ).rejects.toThrow(/non-GitHub/);
    expect(calls).toEqual(["https://codeload.github.com/owner/repo/tar.gz/HEAD"]);
  });
});
