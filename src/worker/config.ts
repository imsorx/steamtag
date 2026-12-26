export interface Env {
  STEAM_API_KEY?: string;
  ALLOWED_USERS?: string;
}

export interface WorkerConfig {
  steamApiKey: string;
  allowedUsers: Set<string>;
}

/**
 * Loads runtime configuration from Worker bindings, returning null when
 * STEAM_API_KEY is missing or blank.
 */
export function loadConfig(env: Env): WorkerConfig | null {
  const steamApiKey = (env.STEAM_API_KEY ?? "").trim();
  if (steamApiKey === "") {
    return null;
  }

  const allowedUsers = new Set<string>();
  const rawAllowed = (env.ALLOWED_USERS ?? "").trim();
  if (rawAllowed !== "") {
    for (const part of rawAllowed.split(",")) {
      const user = part.trim().toLowerCase();
      if (user !== "") {
        allowedUsers.add(user);
      }
    }
  }

  return { steamApiKey, allowedUsers };
}
