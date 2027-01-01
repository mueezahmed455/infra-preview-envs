import { slugifyBranch } from "./slug.ts";

const MS_PER_HOUR = 3_600_000;

export type PreviewStatus = "active" | "destroyed";
export type PreviewAction = "create" | "update" | "destroy" | "noop";

export interface TerraformVars {
  env_slug: string;
  image_tag: string;
  region: string;
  ttl_hours: number;
  replica_cap: number;
}

export interface PreviewEnv {
  slug: string;
  prNumber: number;
  branch: string;
  imageTag: string;
  region: string;
  replicaCap: number;
  url: string;
  createdAtMs: number;
  updatedAtMs: number;
  ttlMs: number;
  pinned: boolean;
  status: PreviewStatus;
}

export interface PreviewPlan {
  action: PreviewAction;
  slug: string;
  env: PreviewEnv | null;
  reason: string;
  terraformVars: TerraformVars | null;
}

export interface PlannerOptions {
  maxActiveEnvs: number;
  defaultTtlMs: number;
  baseDomain: string;
  defaultRegion?: string;
  defaultReplicaCap?: number;
}

export interface UpsertInput {
  prNumber: number;
  branch: string;
  imageTag: string;
  nowMs: number;
  ttlMs?: number;
  pinned?: boolean;
  region?: string;
  replicaCap?: number;
}

export interface DestroyInput {
  branch: string;
  nowMs: number;
}

export class QuotaExceededError extends Error {
  readonly code = "QUOTA_EXCEEDED";
  readonly activeCount: number;
  readonly maxActiveEnvs: number;

  constructor(activeCount: number, maxActiveEnvs: number) {
    super(`preview quota exceeded: ${activeCount}/${maxActiveEnvs} active environments`);
    this.name = "QuotaExceededError";
    this.activeCount = activeCount;
    this.maxActiveEnvs = maxActiveEnvs;
  }
}

function assertPositiveInt(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer`);
  }
}

function assertFiniteMs(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number`);
  }
}

function assertNonEmpty(value: string, name: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new TypeError(`${name} must not be empty`);
  }
  return trimmed;
}

function toTerraformVars(env: PreviewEnv): TerraformVars {
  return {
    env_slug: env.slug,
    image_tag: env.imageTag,
    region: env.region,
    ttl_hours: Math.max(1, Math.ceil(env.ttlMs / MS_PER_HOUR)),
    replica_cap: env.replicaCap,
  };
}

function cloneEnv(env: PreviewEnv): PreviewEnv {
  return { ...env };
}

function isSameSpec(a: PreviewEnv, b: Pick<PreviewEnv, "imageTag" | "region" | "replicaCap" | "ttlMs" | "pinned">): boolean {
  return (
    a.imageTag === b.imageTag &&
    a.region === b.region &&
    a.replicaCap === b.replicaCap &&
    a.ttlMs === b.ttlMs &&
    a.pinned === b.pinned
  );
}

export class PreviewPlanner {
  readonly maxActiveEnvs: number;
  readonly defaultTtlMs: number;
  readonly baseDomain: string;
  readonly defaultRegion: string;
  readonly defaultReplicaCap: number;
  readonly #envs = new Map<string, PreviewEnv>();

  constructor(options: PlannerOptions) {
    assertPositiveInt(options.maxActiveEnvs, "maxActiveEnvs");
    if (!Number.isFinite(options.defaultTtlMs) || options.defaultTtlMs <= 0) {
      throw new RangeError("defaultTtlMs must be a positive finite number");
    }
    const domain = assertNonEmpty(options.baseDomain, "baseDomain").toLowerCase().replace(/^\.+|\.+$/g, "");
    const region = assertNonEmpty(options.defaultRegion ?? "us-east-1", "defaultRegion");
    const replicaCap = options.defaultReplicaCap ?? 2;
    assertPositiveInt(replicaCap, "defaultReplicaCap");
    if (replicaCap > 10) {
      throw new RangeError("defaultReplicaCap must not exceed 10");
    }

    this.maxActiveEnvs = options.maxActiveEnvs;
    this.defaultTtlMs = options.defaultTtlMs;
    this.baseDomain = domain;
    this.defaultRegion = region;
    this.defaultReplicaCap = replicaCap;
  }

  get(slug: string): PreviewEnv | undefined {
    const env = this.#envs.get(slug);
    return env ? cloneEnv(env) : undefined;
  }

  listActive(): PreviewEnv[] {
    const active: PreviewEnv[] = [];
    for (const env of this.#envs.values()) {
      if (env.status === "active") {
        active.push(cloneEnv(env));
      }
    }
    return active;
  }

  planCreate(input: UpsertInput): PreviewPlan {
    assertPositiveInt(input.prNumber, "prNumber");
    assertFiniteMs(input.nowMs, "nowMs");
    const slug = slugifyBranch(input.branch);
    const existing = this.#envs.get(slug);

    if (existing?.status === "active") {
      return this.planUpdate(input);
    }

    const activeCount = this.listActive().length;
    if (activeCount >= this.maxActiveEnvs) {
      throw new QuotaExceededError(activeCount, this.maxActiveEnvs);
    }

    const imageTag = assertNonEmpty(input.imageTag, "imageTag");
    const region = assertNonEmpty(input.region ?? this.defaultRegion, "region");
    const ttlMs = input.ttlMs ?? this.defaultTtlMs;
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new RangeError("ttlMs must be a positive finite number");
    }
    const replicaCap = input.replicaCap ?? this.defaultReplicaCap;
    assertPositiveInt(replicaCap, "replicaCap");
    if (replicaCap > 10) {
      throw new RangeError("replicaCap must not exceed 10");
    }

    const env: PreviewEnv = {
      slug,
      prNumber: input.prNumber,
      branch: input.branch.trim(),
      imageTag,
      region,
      replicaCap,
      url: `https://${slug}.${this.baseDomain}`,
      createdAtMs: input.nowMs,
      updatedAtMs: input.nowMs,
      ttlMs,
      pinned: input.pinned ?? false,
      status: "active",
    };

    this.#envs.set(slug, env);
    return {
      action: "create",
      slug,
      env: cloneEnv(env),
      reason: "new preview environment planned",
      terraformVars: toTerraformVars(env),
    };
  }

  planUpdate(input: UpsertInput): PreviewPlan {
    assertPositiveInt(input.prNumber, "prNumber");
    assertFiniteMs(input.nowMs, "nowMs");
    const slug = slugifyBranch(input.branch);
    const existing = this.#envs.get(slug);

    if (!existing || existing.status !== "active") {
      throw new Error(`active preview environment not found: ${slug}`);
    }

    const imageTag = assertNonEmpty(input.imageTag, "imageTag");
    const region = assertNonEmpty(input.region ?? existing.region, "region");
    const ttlMs = input.ttlMs ?? existing.ttlMs;
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new RangeError("ttlMs must be a positive finite number");
    }
    const replicaCap = input.replicaCap ?? existing.replicaCap;
    assertPositiveInt(replicaCap, "replicaCap");
    if (replicaCap > 10) {
      throw new RangeError("replicaCap must not exceed 10");
    }
    const pinned = input.pinned ?? existing.pinned;

    if (isSameSpec(existing, { imageTag, region, replicaCap, ttlMs, pinned })) {
      return {
        action: "noop",
        slug,
        env: cloneEnv(existing),
        reason: "preview already active with identical spec",
        terraformVars: toTerraformVars(existing),
      };
    }

    // Spec updates refresh updatedAtMs, extending TTL from the latest push.
    const updated: PreviewEnv = {
      ...existing,
      prNumber: input.prNumber,
      branch: input.branch.trim(),
      imageTag,
      region,
      replicaCap,
      ttlMs,
      pinned,
      updatedAtMs: input.nowMs,
    };

    this.#envs.set(slug, updated);
    return {
      action: "update",
      slug,
      env: cloneEnv(updated),
      reason: "preview spec updated",
      terraformVars: toTerraformVars(updated),
    };
  }

  planDestroy(input: DestroyInput): PreviewPlan {
    assertFiniteMs(input.nowMs, "nowMs");
    const slug = slugifyBranch(input.branch);
    const existing = this.#envs.get(slug);

    if (!existing) {
      return {
        action: "noop",
        slug,
        env: null,
        reason: "preview does not exist",
        terraformVars: null,
      };
    }

    if (existing.status === "destroyed") {
      return {
        action: "noop",
        slug,
        env: cloneEnv(existing),
        reason: "preview already destroyed",
        terraformVars: toTerraformVars(existing),
      };
    }

    const destroyed: PreviewEnv = {
      ...existing,
      status: "destroyed",
      updatedAtMs: input.nowMs,
    };

    this.#envs.set(slug, destroyed);
    return {
      action: "destroy",
      slug,
      env: cloneEnv(destroyed),
      reason: "preview scheduled for teardown",
      terraformVars: toTerraformVars(destroyed),
    };
  }

  /** Returns active, unpinned previews whose elapsed time since updatedAtMs meets or exceeds ttlMs. */
  findExpired(nowMs: number): PreviewEnv[] {
    assertFiniteMs(nowMs, "nowMs");
    const expired: PreviewEnv[] = [];

    for (const env of this.#envs.values()) {
      if (env.status !== "active" || env.pinned) {
        continue;
      }
      if (nowMs - env.updatedAtMs >= env.ttlMs) {
        expired.push(cloneEnv(env));
      }
    }

    expired.sort((a, b) => a.updatedAtMs + a.ttlMs - (b.updatedAtMs + b.ttlMs) || a.slug.localeCompare(b.slug));
    return expired;
  }
}
