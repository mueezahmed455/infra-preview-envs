import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { PreviewPlanner, QuotaExceededError } from "../src/lifecycle.ts";
import { isValidRfc1123Label, RFC1123_MAX_LENGTH, slugifyBranch } from "../src/slug.ts";

const HOUR_MS = 3_600_000;
const BASE_MS = Date.UTC(2027, 0, 1, 0, 0, 0);

function makePlanner(maxActiveEnvs = 3): PreviewPlanner {
  return new PreviewPlanner({
    maxActiveEnvs,
    defaultTtlMs: 48 * HOUR_MS,
    baseDomain: "preview.example.internal",
    defaultRegion: "us-west-2",
    defaultReplicaCap: 2,
  });
}

describe("slugifyBranch", () => {
  it("is deterministic and produces valid RFC-1123 labels", () => {
    const first = slugifyBranch("feat/Auth_Login--v2");
    const second = slugifyBranch("feat/Auth_Login--v2");
    assert.equal(first, second);
    assert.ok(isValidRfc1123Label(first));
    assert.match(first, /^[a-z][a-z0-9-]*-[0-9a-f]{8}$/);
  });

  it("prevents collisions between branches that normalize to the same base", () => {
    const a = slugifyBranch("feat/foo_bar");
    const b = slugifyBranch("feat/foo-bar");
    const c = slugifyBranch("Feat/Foo-Bar");
    assert.notEqual(a, b);
    assert.notEqual(b, c);
    assert.notEqual(a, c);
    for (const slug of [a, b, c]) {
      assert.ok(isValidRfc1123Label(slug));
    }
  });

  it("enforces max 63 characters without trailing dashes before hash", () => {
    const veryLong = "feature/" + "a".repeat(200);
    const slug = slugifyBranch(veryLong);
    assert.equal(slug.length, RFC1123_MAX_LENGTH);
    assert.ok(isValidRfc1123Label(slug));

    const boundaryDash = "a".repeat(53) + "_" + "b".repeat(30);
    const boundarySlug = slugifyBranch(boundaryDash);
    assert.ok(boundarySlug.length <= RFC1123_MAX_LENGTH);
    assert.ok(!boundarySlug.includes("--"));
    assert.ok(isValidRfc1123Label(boundarySlug));
  });

  it("handles numeric-leading, punctuation-only, and unicode branches safely", () => {
    const numeric = slugifyBranch("123456");
    assert.match(numeric, /^p-123456-[0-9a-f]{8}$/);
    assert.ok(isValidRfc1123Label(numeric));

    const symbols = slugifyBranch("///___!!!");
    assert.match(symbols, /^env-[0-9a-f]{8}$/);
    assert.ok(isValidRfc1123Label(symbols));

    const unicodeA = slugifyBranch("feat/über");
    const unicodeB = slugifyBranch("feat/uber");
    assert.notEqual(unicodeA, unicodeB);
    assert.ok(isValidRfc1123Label(unicodeA));
  });

  it("rejects empty or non-string branch names", () => {
    assert.throws(() => slugifyBranch(""), TypeError);
    assert.throws(() => slugifyBranch("   "), TypeError);
    assert.throws(() => slugifyBranch(42 as unknown as string), TypeError);
  });
});

describe("PreviewPlanner lifecycle and quota", () => {
  it("plans create, idempotent noop, update, destroy, and idempotent destroy", () => {
    const planner = makePlanner(2);

    const created = planner.planCreate({
      prNumber: 10,
      branch: "feat/search",
      imageTag: "v1",
      nowMs: BASE_MS,
    });
    assert.equal(created.action, "create");
    assert.ok(created.env);
    assert.equal(created.env.url, `https://${created.slug}.preview.example.internal`);
    assert.deepEqual(created.terraformVars, {
      env_slug: created.slug,
      image_tag: "v1",
      region: "us-west-2",
      ttl_hours: 48,
      replica_cap: 2,
    });

    // Repeating create with identical spec is a noop
    const repeatCreate = planner.planCreate({
      prNumber: 10,
      branch: "feat/search",
      imageTag: "v1",
      nowMs: BASE_MS + HOUR_MS,
    });
    assert.equal(repeatCreate.action, "noop");

    // Repeating create with a new image tag turns into an update without consuming extra quota
    const updatedViaCreate = planner.planCreate({
      prNumber: 10,
      branch: "feat/search",
      imageTag: "v2",
      nowMs: BASE_MS + 2 * HOUR_MS,
    });
    assert.equal(updatedViaCreate.action, "update");
    assert.equal(updatedViaCreate.env?.imageTag, "v2");
    assert.equal(updatedViaCreate.env?.updatedAtMs, BASE_MS + 2 * HOUR_MS);

    // Repeating update with identical spec is a noop
    const noopUpdate = planner.planUpdate({
      prNumber: 10,
      branch: "feat/search",
      imageTag: "v2",
      nowMs: BASE_MS + 3 * HOUR_MS,
    });
    assert.equal(noopUpdate.action, "noop");

    // Destroy active env
    const destroyed = planner.planDestroy({ branch: "feat/search", nowMs: BASE_MS + 4 * HOUR_MS });
    assert.equal(destroyed.action, "destroy");
    assert.equal(destroyed.env?.status, "destroyed");
    assert.equal(planner.listActive().length, 0);

    // Destroy again is idempotent noop
    const repeatDestroy = planner.planDestroy({ branch: "feat/search", nowMs: BASE_MS + 5 * HOUR_MS });
    assert.equal(repeatDestroy.action, "noop");

    // Destroy unknown branch is idempotent noop with null env
    const unknownDestroy = planner.planDestroy({ branch: "never/existed", nowMs: BASE_MS });
    assert.equal(unknownDestroy.action, "noop");
    assert.equal(unknownDestroy.env, null);
    assert.equal(unknownDestroy.terraformVars, null);
  });

  it("enforces hard maxActiveEnvs quota and frees capacity after destroy", () => {
    const planner = makePlanner(2);

    planner.planCreate({ prNumber: 1, branch: "feat/one", imageTag: "a", nowMs: BASE_MS });
    planner.planCreate({ prNumber: 2, branch: "feat/two", imageTag: "b", nowMs: BASE_MS });

    assert.throws(
      () => planner.planCreate({ prNumber: 3, branch: "feat/three", imageTag: "c", nowMs: BASE_MS }),
      (err: unknown) => err instanceof QuotaExceededError && err.code === "QUOTA_EXCEEDED" && err.activeCount === 2,
    );

    planner.planDestroy({ branch: "feat/one", nowMs: BASE_MS + HOUR_MS });
    const third = planner.planCreate({ prNumber: 3, branch: "feat/three", imageTag: "c", nowMs: BASE_MS + HOUR_MS });
    assert.equal(third.action, "create");
    assert.equal(planner.listActive().length, 2);
  });

  it("re-creating a previously destroyed branch reactivates it cleanly", () => {
    const planner = makePlanner(1);
    planner.planCreate({ prNumber: 5, branch: "feat/reopen", imageTag: "t1", nowMs: BASE_MS });
    planner.planDestroy({ branch: "feat/reopen", nowMs: BASE_MS + HOUR_MS });
    const reopened = planner.planCreate({ prNumber: 5, branch: "feat/reopen", imageTag: "t2", nowMs: BASE_MS + 2 * HOUR_MS });
    assert.equal(reopened.action, "create");
    assert.equal(reopened.env?.status, "active");
    assert.equal(reopened.env?.imageTag, "t2");
  });

  it("rejects updating a missing or destroyed preview", () => {
    const planner = makePlanner(2);
    assert.throws(() => planner.planUpdate({ prNumber: 9, branch: "missing", imageTag: "x", nowMs: BASE_MS }));
  });

  it("returns cloned objects so caller mutation cannot corrupt planner state", () => {
    const planner = makePlanner(2);
    const plan = planner.planCreate({ prNumber: 7, branch: "feat/immutable", imageTag: "v1", nowMs: BASE_MS });
    if (plan.env) {
      plan.env.pinned = true;
      plan.env.imageTag = "tampered";
    }
    const stored = planner.get(plan.slug);
    assert.equal(stored?.pinned, false);
    assert.equal(stored?.imageTag, "v1");
  });
});

describe("TTL reaper", () => {
  it("finds expired unpinned previews, respects updatedAtMs refresh, and skips pinned envs", () => {
    const planner = makePlanner(4);

    const short = planner.planCreate({
      prNumber: 1,
      branch: "feat/short-ttl",
      imageTag: "v1",
      nowMs: BASE_MS,
      ttlMs: 10 * HOUR_MS,
    });
    planner.planCreate({
      prNumber: 2,
      branch: "feat/pinned",
      imageTag: "v1",
      nowMs: BASE_MS,
      ttlMs: 10 * HOUR_MS,
      pinned: true,
    });
    const refreshed = planner.planCreate({
      prNumber: 3,
      branch: "feat/refreshed",
      imageTag: "v1",
      nowMs: BASE_MS,
      ttlMs: 10 * HOUR_MS,
    });
    planner.planUpdate({
      prNumber: 3,
      branch: "feat/refreshed",
      imageTag: "v2",
      nowMs: BASE_MS + 6 * HOUR_MS,
    });

    // At +9h nothing is expired yet
    assert.equal(planner.findExpired(BASE_MS + 9 * HOUR_MS).length, 0);

    // At +10h only short is expired; pinned is skipped and refreshed expires at +16h
    const at10h = planner.findExpired(BASE_MS + 10 * HOUR_MS);
    assert.deepEqual(
      at10h.map((e) => e.slug),
      [short.slug],
    );

    // At +20h both unpinned envs are expired in ascending expiry order, pinned still skipped
    const at20h = planner.findExpired(BASE_MS + 20 * HOUR_MS);
    assert.deepEqual(
      at20h.map((e) => e.slug),
      [short.slug, refreshed.slug],
    );

    // Destroyed envs are never returned as expired
    planner.planDestroy({ branch: "feat/short-ttl", nowMs: BASE_MS + 21 * HOUR_MS });
    assert.deepEqual(
      planner.findExpired(BASE_MS + 22 * HOUR_MS).map((e) => e.slug),
      [refreshed.slug],
    );
  });
});

describe("Infrastructure and workflow files", () => {
  it("keeps Terraform variables and main.tf aligned with planner outputs", () => {
    const varsTf = readFileSync(new URL("../infra/variables.tf", import.meta.url), "utf8");
    const mainTf = readFileSync(new URL("../infra/main.tf", import.meta.url), "utf8");

    for (const varName of ["env_slug", "image_tag", "region", "ttl_hours", "replica_cap"]) {
      assert.match(varsTf, new RegExp(`variable\\s+"${varName}"`), `missing variable ${varName}`);
      assert.match(mainTf, new RegExp(`var\\.${varName}`), `unused variable ${varName} in main.tf`);
    }
    assert.match(mainTf, /resource\s+"terraform_data"\s+"preview_env"/);
  });

  it("configures GitHub Actions workflow for PR open/sync create and close teardown", () => {
    const workflow = readFileSync(new URL("../.github/workflows/preview.yml", import.meta.url), "utf8");
    assert.match(workflow, /types:\s*\[opened,\s*synchronize,\s*reopened,\s*closed\]/);
    assert.match(workflow, /node-version:\s*"24"/);
    assert.match(workflow, /github\.event\.action\s*!=\s*'closed'/);
    assert.match(workflow, /github\.event\.action\s*==\s*'closed'/);
    assert.match(workflow, /PR_BRANCH:\s*\$\{\{\s*github\.head_ref\s*\}\}/);
  });
});
