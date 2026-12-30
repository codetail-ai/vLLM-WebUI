import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { STUB_IMAGE } from "./lib/docker";

const STUB_DIR = fileURLToPath(new URL("../docker/stub-vllm", import.meta.url));

export default function globalSetup(): void {
  execFileSync("docker", ["build", "-q", "-t", STUB_IMAGE, STUB_DIR], { stdio: "inherit" });
}
