export function recoveryTargets(snapshotAgeMs, restoreMs, env) {
  const missed = [],
    unconfigured = []
  for (const [key, actual] of Object.entries({ RPO_MS: snapshotAgeMs, RTO_MS: restoreMs })) {
    if (!Number.isSafeInteger(actual) || actual < 0) throw new Error('Invalid elapsed time')
    const value = env['MGLABS_' + key]
    if (value === undefined) unconfigured.push(key)
    else if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
      throw new Error('Invalid objective ' + key)
    else if (actual > Number(value)) missed.push(key)
  }
  return { snapshotAgeMs, restoreMs, missed, unconfigured }
}
