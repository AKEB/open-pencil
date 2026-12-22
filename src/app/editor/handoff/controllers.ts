type Pad = Pick<Gamepad, 'connected' | 'mapping' | 'index' | 'id' | 'axes'> & {
  buttons: readonly Pick<GamepadButton, 'pressed' | 'value'>[]
}
function controllerKeys(pad: Pad, previous?: { keys: Set<number> }) {
  const keys = new Set<number>()
  for (const [i, b] of pad.buttons.entries()) {
    // Standard analog triggers can keep reporting "pressed" near rest.
    const trigger = (i === 6 || i === 7) && Number.isFinite(b.value)
    if (trigger ? b.value >= (previous?.keys.has(i) ? 0.35 : 0.65) : b.pressed) keys.add(i)
  }
  const [x = 0, y = 0] = pad.axes
  for (const [i, value] of [-y, y, -x, x].entries()) {
    if (value >= (previous?.keys.has(i + 12) ? 0.35 : 0.65)) keys.add(i + 12)
  }
  return keys
}
export function pollPads(
  pads: ReadonlyMap<number, { id: string; keys: Set<number> }>,
  devices: readonly (Pad | null)[]
) {
  const next = new Map<number, { id: string; keys: Set<number> }>()
  const pressed = new Set<number>()
  for (const pad of devices) {
    if (!pad?.connected || pad.mapping !== 'standard') continue
    const previous = pads.get(pad.index)
    const keys = controllerKeys(pad, previous?.id === pad.id ? previous : undefined)
    if (previous && previous.id === pad.id) {
      for (const key of keys) if (!previous.keys.has(key)) pressed.add(key)
    }
    next.set(pad.index, { id: pad.id, keys })
  }
  return { pressed, next }
}
