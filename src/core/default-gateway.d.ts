declare module "default-gateway" {
  export function gateway4async(): Promise<{ gateway: string; version: 4; int: string | null }>;
}
