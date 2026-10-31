import { cleanPreferences, webDefaults } from '../preferences';
export { cleanPreferences, webDefaults } from '../preferences';
export function readPreferences(namespace: string) {
  try {
    return cleanPreferences(
      JSON.parse(localStorage.getItem(`rubix.web.preferences:${namespace}`) || 'null'),
    );
  } catch {
    return webDefaults();
  }
}
