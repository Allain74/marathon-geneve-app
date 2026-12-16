import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Réglages de connexion. Valeurs par défaut injectées à la compilation
 * (secrets GitHub → variables EXPO_PUBLIC_*), modifiables dans l'appli.
 */
export type Config = {
  supabaseUrl: string;
  supabaseKey: string; // clé publique (anon ou sb_publishable_…)
  ownerKey: string; // clé coureur, identique à private_config.owner_key
};

const STORAGE_KEY = 'config.v1';

export const defaultConfig: Config = {
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  supabaseKey: process.env.EXPO_PUBLIC_SUPABASE_KEY ?? '',
  ownerKey: process.env.EXPO_PUBLIC_OWNER_KEY ?? '',
};

export async function loadConfig(): Promise<Config> {
  const raw = await AsyncStorage.getItem(STORAGE_KEY);
  if (!raw) return defaultConfig;
  try {
    const saved = JSON.parse(raw) as Partial<Config>;
    return {
      supabaseUrl: saved.supabaseUrl || defaultConfig.supabaseUrl,
      supabaseKey: saved.supabaseKey || defaultConfig.supabaseKey,
      ownerKey: saved.ownerKey || defaultConfig.ownerKey,
    };
  } catch {
    return defaultConfig;
  }
}

export async function saveConfig(config: Config): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(config));
}

export function isConfigured(c: Config): boolean {
  return Boolean(c.supabaseUrl && c.supabaseKey && c.ownerKey);
}
