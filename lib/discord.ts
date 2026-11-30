/** Talo's Discord server: the invite people get from the bubble and the footer. */
export const DISCORD_URL = "https://discord.gg/vz5RD66F7r";

/** Set once the Discord bubble was closed or used, so it shows only once per browser. */
const SEEN_KEY = "talo.discord.visto";

/** True while this browser hasn't been told about the Discord yet. */
export function discordPending(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) !== "1";
  } catch {
    return false;
  }
}

export function markDiscordSeen() {
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {
    // Private mode: it may show again, that's all.
  }
}
