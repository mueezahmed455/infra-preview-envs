# infra-preview-envs

[![CI](https://github.com/mueezahmed455/infra-preview-envs/actions/workflows/ci.yml/badge.svg)](https://github.com/mueezahmed455/infra-preview-envs/actions/workflows/ci.yml)

Deterministic pull-request preview environment planner written in dependency-free Node 24 erasable TypeScript, paired with a parameterized Terraform stub and GitHub Actions workflow.

## Scope

This repository implements:

- Deterministic RFC-1123 DNS-label slugifier (`src/slug.ts`) with SHA-256 short-hash suffixes to avoid branch collisions.
- In-memory preview lifecycle planner (`src/lifecycle.ts`) supporting `planCreate`, `planUpdate`, `planDestroy`, hard `maxActiveEnvs` quota enforcement, and TTL expiry scanning (`findExpired`) with `pinned` protection.
- Companion provider-agnostic Terraform HCL stub (`infra/variables.tf`, `infra/main.tf`).
- GitHub Actions workflow (`.github/workflows/preview.yml`) mapping PR `opened`/`synchronize`/`reopened` to create/update plans and PR `closed` to teardown plans.
- Executable demo (`src/demo.ts`) and `node:test` test suite (`tests/preview.test.ts`).

**Not run here:** Live cloud API calls, container image builds/pushes, DNS mutations, `terraform init`/`validate`/`apply`, and real cluster provisioning. The Terraform configuration uses the built-in `terraform_data` resource as a stub until wired to a target cloud provider.

## Usage

Requires Node.js >= 24.0.0 (zero npm dependencies).

```sh
node --test
node src/demo.ts
```

## Layout

- `src/slug.ts` — RFC-1123 branch slugifier and validator.
- `src/lifecycle.ts` — `PreviewPlanner`, `QuotaExceededError`, and plan types.
- `src/demo.ts` — End-to-end walkthrough of slugging, quota enforcement, updates, TTL reaping, and teardown.
- `tests/preview.test.ts` — Unit tests and Terraform/workflow sanity checks.
- `infra/variables.tf` & `infra/main.tf` — Parameterized Terraform stub (`env_slug`, `image_tag`, `region`, `ttl_hours`, `replica_cap`).
- `.github/workflows/preview.yml` — PR lifecycle planning workflow.

## License

MIT — Copyright (c) 2027 Mueez Ahmed.
