export const PORT_UNASSIGNED = "—";

export function formatPort(port: number): string {
  return port ? String(port) : PORT_UNASSIGNED;
}
