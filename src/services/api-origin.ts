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
