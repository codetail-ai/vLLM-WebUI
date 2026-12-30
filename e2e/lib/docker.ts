import { execFileSync } from "node:child_process";

export const STUB_IMAGE = "vllm-webui-stub:e2e";
export const MANAGED_LABEL = "vllm-webui-e2e";

export function removeManagedContainers(): void {
  const ids = listManagedContainers();
  if (ids.length) execFileSync("docker", ["rm", "-f", ...ids], { stdio: "ignore" });
}

export function listManagedContainers(): string[] {
  return execFileSync("docker", ["ps", "-aq", "--filter", `label=managed-by=${MANAGED_LABEL}`], {
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean);
}
