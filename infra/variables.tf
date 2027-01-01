variable "env_slug" {
  description = "Deterministic RFC-1123 DNS label identifying the PR preview environment."
  type        = string

  validation {
    condition     = length(var.env_slug) >= 1 && length(var.env_slug) <= 63 && can(regex("^[a-z]([a-z0-9-]*[a-z0-9])?$", var.env_slug))
    error_message = "env_slug must be a 1-63 character lowercase RFC-1123 label starting with a letter."
  }
}

variable "image_tag" {
  description = "Container image tag deployed to the preview environment."
  type        = string

  validation {
    condition     = length(trimspace(var.image_tag)) > 0
    error_message = "image_tag must not be empty."
  }
}

variable "region" {
  description = "Target deployment region for the preview stack."
  type        = string
  default     = "us-east-1"

  validation {
    condition     = length(trimspace(var.region)) > 0
    error_message = "region must not be empty."
  }
}

variable "ttl_hours" {
  description = "Time-to-live label in hours before an unpinned preview becomes eligible for reaping."
  type        = number
  default     = 72

  validation {
    condition     = var.ttl_hours > 0 && var.ttl_hours <= 720
    error_message = "ttl_hours must be between 1 and 720."
  }
}

variable "replica_cap" {
  description = "Maximum replica count permitted for a preview environment."
  type        = number
  default     = 2

  validation {
    condition     = var.replica_cap >= 1 && var.replica_cap <= 10 && floor(var.replica_cap) == var.replica_cap
    error_message = "replica_cap must be an integer between 1 and 10."
  }
}
