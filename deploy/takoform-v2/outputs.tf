output "worker_name" {
  description = "Portable ModuleWorker name."
  value       = takoform_module_worker.worker.name
}

output "worker_version_name" {
  description = "Exact public resource name used to select the WorkerVersion private inputs."
  value       = local.worker_version_name
}

output "launch_url" {
  description = "Canonical HTTPS address assigned by this Worker's endpoint."
  value       = takoform_worker_endpoint.worker.url
}

output "api_url" {
  description = "Primary Yurucommu social API endpoint."
  value       = "${trimsuffix(takoform_worker_endpoint.worker.url, "/")}/api"
}
