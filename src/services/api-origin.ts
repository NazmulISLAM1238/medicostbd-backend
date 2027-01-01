const DEPLOYED_FRONTEND_ORIGIN = "https://medicostbd-a-f.vercel.app";
const LOCAL_API_ORIGINS = [
  "http://localhost:3000",
  "http://localhost:5173",
  "http://admin.localhost:3000",
];

export function getAllowedOrigins(configuredOrigins?: string): string[] {
  const origins = configuredOrigins?.trim()
    ? configuredOrigins.split(",")
    : LOCAL_API_ORIGINS;
  return [
    ...new Set([
      DEPLOYED_FRONTEND_ORIGIN,
      ...origins.map((origin) => origin.trim()).filter(Boolean),
    ]),
  ];
}

export function isAllowedAdminOrigin(
  origin: string,
  configuredAdminHost?: string
): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return configuredAdminHost
      ? host === configuredAdminHost.toLowerCase()
      : host.split(".")[0] === "admin";
  } catch {
    return false;
  }
}

export function isAllowedApiOrigin(
  origin: string,
  allowedOrigins: string[],
  isAdminApiRequest: boolean,
  configuredAdminHost?: string
): boolean {
  return (
    allowedOrigins.includes(origin) ||
    (isAdminApiRequest && isAllowedAdminOrigin(origin, configuredAdminHost))
  );
}
