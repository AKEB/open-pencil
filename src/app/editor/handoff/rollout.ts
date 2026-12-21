/** These switches govern the handoff UI only. File preservation and permissions are independent. */
export function handoffFeatures(env: Record<string, unknown>) {
  const enabled = (name: string, fallback: boolean) =>
    env[name] === undefined ? fallback : env[name] === 'on'
  return {
    inspect: enabled('VITE_MGLABS_INSPECT', true),
    compare: enabled('VITE_MGLABS_COMPARE', true),
    edit: enabled('VITE_MGLABS_PROTOTYPE_EDIT', !env.PROD),
    play: enabled('VITE_MGLABS_PROTOTYPE_PLAY', true),
    assets: enabled('VITE_MGLABS_HANDOFF_EXPORT', true)
  }
}
export const handoff = handoffFeatures({ ...import.meta.env })
