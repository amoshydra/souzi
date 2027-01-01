/**
 * Secret storage chain: Android Keystore plugin → Capacitor Preferences →
 * localStorage. The first two only exist inside the native app; the browser
 * build falls back to localStorage, which is the documented limitation.
 */
import { Capacitor } from "@capacitor/core";

const PREFIX = "souzi-secret-";

async function nativeSecure(): Promise<
  | {
      get: (key: string) => Promise<string | null>;
      set: (key: string, value: string) => Promise<void>;
      remove: (key: string) => Promise<void>;
    }
  | null
> {
  try {
    const module = await import("capacitor-secure-storage-plugin");
    const plugin = module.SecureStoragePlugin;
    return {
      get: async (key) => {
        const result = await plugin.get({ key });
        return result.value ?? null;
      },
      set: async (key, value) => {
        await plugin.set({ key, value });
      },
      remove: async (key) => {
        await plugin.remove({ key });
      },
    };
  } catch {
    return null;
  }
}

async function nativePreferences(): Promise<
  | {
      get: (key: string) => Promise<string | null>;
      set: (key: string, value: string) => Promise<void>;
      remove: (key: string) => Promise<void>;
    }
  | null
> {
  try {
    const { Preferences } = await import("@capacitor/preferences");
    return {
      get: async (key) => {
        const result = await Preferences.get({ key });
        return result.value;
      },
      set: async (key, value) => {
        await Preferences.set({ key, value });
      },
      remove: async (key) => {
        await Preferences.remove({ key });
      },
    };
  } catch {
    return null;
  }
}

export async function readSecret(name: string): Promise<string | null> {
  if (Capacitor.isNativePlatform()) {
    const secure = await nativeSecure();
    if (secure) {
      try {
        const value = await secure.get(name);
        if (value) return value;
      } catch {
        // try the next tier
      }
    }
    const preferences = await nativePreferences();
    if (preferences) {
      try {
        const value = await preferences.get(name);
        if (value) return value;
      } catch {
        // fall through to localStorage
      }
    }
  }
  try {
    return localStorage.getItem(`${PREFIX}${name}`);
  } catch {
    return null;
  }
}

/** Returns true when the value landed in secure/encrypted storage. */
export async function writeSecret(name: string, value: string): Promise<boolean> {
  if (!value) {
    await deleteSecret(name);
    return false;
  }
  if (Capacitor.isNativePlatform()) {
    const secure = await nativeSecure();
    if (secure) {
      try {
        await secure.set(name, value);
        // Remove stale plaintext copies written before a secure store worked.
        const preferences = await nativePreferences();
        if (preferences) {
          try {
            await preferences.remove(name);
          } catch {
            // ignore
          }
        }
        try {
          localStorage.removeItem(`${PREFIX}${name}`);
        } catch {
          // ignore
        }
        return true;
      } catch {
        // fall through
      }
    }
    const preferences = await nativePreferences();
    if (preferences) {
      try {
        if (secure) {
          try {
            await secure.remove(name);
          } catch {
            // ignore
          }
        }
        await preferences.set(name, value);
        try {
          localStorage.removeItem(`${PREFIX}${name}`);
        } catch {
          // ignore
        }
        return false; // stored, but Preferences is not encrypted
      } catch {
        // fall through
      }
    }
  }
  try {
    localStorage.setItem(`${PREFIX}${name}`, value);
  } catch {
    // storage unavailable
  }
  return false;
}

export async function deleteSecret(name: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const secure = await nativeSecure();
    if (secure) {
      try {
        await secure.remove(name);
      } catch {
        // fall through
      }
    }
    const preferences = await nativePreferences();
    if (preferences) {
      try {
        await preferences.remove(name);
      } catch {
        // fall through
      }
    }
  }
  try {
    localStorage.removeItem(`${PREFIX}${name}`);
  } catch {
    // storage unavailable
  }
}
