# Provider-agnostic preview environment stub.
# Uses built-in terraform_data so no cloud provider credentials are required.
# Replace terraform_data.preview_env with your runtime resource (e.g. Cloud Run, ECS, or Kubernetes).

terraform {
  required_version = ">= 1.4.0"
}

locals {
  preview_name     = "preview-${var.env_slug}"
  preview_hostname = "${var.env_slug}.preview.example.internal"

  labels = {
    environment = "preview"
    env_slug    = var.env_slug
    image_tag   = var.image_tag
    region      = var.region
    ttl_hours   = tostring(var.ttl_hours)
    replica_cap = tostring(var.replica_cap)
    managed_by  = "terraform"
  }
}

resource "terraform_data" "preview_env" {
  input = {
    name        = local.preview_name
    hostname    = local.preview_hostname
    image_tag   = var.image_tag
    region      = var.region
    ttl_hours   = var.ttl_hours
    replica_cap = var.replica_cap
    labels      = local.labels
  }

  triggers_replace = [
    var.env_slug,
    var.image_tag,
    var.region,
    tostring(var.ttl_hours),
    tostring(var.replica_cap),
  ]
}

output "preview_name" {
  description = "Computed preview resource name."
  value       = local.preview_name
}

output "preview_hostname" {
  description = "Computed preview hostname."
  value       = local.preview_hostname
}

output "preview_labels" {
  description = "Labels attached to the preview environment, including TTL."
  value       = local.labels
}

output "replica_cap" {
  description = "Configured maximum replica count."
  value       = var.replica_cap
}
