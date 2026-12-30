import { removeManagedContainers } from "./lib/docker";

export default function globalTeardown(): void {
  removeManagedContainers();
}
