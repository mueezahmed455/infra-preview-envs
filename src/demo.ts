import { PreviewPlanner, QuotaExceededError } from "./lifecycle.ts";
import { slugifyBranch } from "./slug.ts";

const HOUR_MS = 3_600_000;
const t0 = Date.UTC(2027, 0, 1, 10, 0, 0);

console.log("Slug collision check:");
console.log("  feat/foo_bar ->", slugifyBranch("feat/foo_bar"));
console.log("  feat/foo-bar ->", slugifyBranch("feat/foo-bar"));

const planner = new PreviewPlanner({
  maxActiveEnvs: 2,
  defaultTtlMs: 24 * HOUR_MS,
  baseDomain: "preview.example.internal",
  defaultRegion: "us-east-1",
  defaultReplicaCap: 2,
});

const p1 = planner.planCreate({
  prNumber: 101,
  branch: "feat/foo_bar",
  imageTag: "sha-aaa111",
  nowMs: t0,
});
console.log(`\n[create] #101 -> ${p1.action} ${p1.slug} (${p1.env?.url})`);

const p1Dup = planner.planCreate({
  prNumber: 101,
  branch: "feat/foo_bar",
  imageTag: "sha-aaa111",
  nowMs: t0 + HOUR_MS,
});
console.log(`[idempotent] #101 -> ${p1Dup.action} (${p1Dup.reason})`);

const p2 = planner.planCreate({
  prNumber: 102,
  branch: "feat/foo-bar",
  imageTag: "sha-bbb222",
  nowMs: t0,
  pinned: true,
});
console.log(`[create pinned] #102 -> ${p2.action} ${p2.slug}`);

try {
  planner.planCreate({
    prNumber: 103,
    branch: "123/hotfix",
    imageTag: "sha-ccc333",
    nowMs: t0,
  });
} catch (err) {
  if (err instanceof QuotaExceededError) {
    console.log(`[quota blocked] #103 -> ${err.message}`);
  } else {
    throw err;
  }
}

const p1Upd = planner.planUpdate({
  prNumber: 101,
  branch: "feat/foo_bar",
  imageTag: "sha-aaa999",
  nowMs: t0 + 2 * HOUR_MS,
});
console.log(`[update] #101 -> ${p1Upd.action} image=${p1Upd.env?.imageTag}`);

const expired = planner.findExpired(t0 + 27 * HOUR_MS);
console.log(`[reaper at +27h] expired=${expired.map((e) => e.slug).join(", ")} (pinned #102 skipped)`);

for (const env of expired) {
  const destroyed = planner.planDestroy({ branch: env.branch, nowMs: t0 + 27 * HOUR_MS });
  console.log(`[destroy] ${destroyed.slug} -> ${destroyed.action}`);
}

const p3 = planner.planCreate({
  prNumber: 103,
  branch: "123/hotfix",
  imageTag: "sha-ccc333",
  nowMs: t0 + 28 * HOUR_MS,
});
console.log(`[create after reap] #103 -> ${p3.action} ${p3.slug}`);
console.log(`Active count: ${planner.listActive().length}/${planner.maxActiveEnvs}`);
