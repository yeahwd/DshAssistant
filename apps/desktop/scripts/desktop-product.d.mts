/**
 * Resolve the installed product identity from packaging settings.
 * @param env - Packaging settings.
 * @returns Product name, external scheme and Office selection.
 */
export function desktopProduct(env: NodeJS.ProcessEnv): { office: boolean, name: string, scheme: string }
