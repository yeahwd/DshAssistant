/** Product selected by the existing Desktop packager. */
/**
 * @param {NodeJS.ProcessEnv} env - Packaging settings.
 * @returns {{office: boolean, name: string, scheme: string}} Installed identity.
 */
export function desktopProduct(env) {
  switch (env.DSH_DESKTOP_PRODUCT) {
    case undefined:
    case 'harness': return { office: false, name: 'DeepSeek Harness', scheme: 'dsh' }
    case 'office': return { office: true, name: 'DSH Office', scheme: 'dsh-office' }
    default: throw new Error('desktop package: DSH_DESKTOP_PRODUCT must be harness or office')
  }
}
