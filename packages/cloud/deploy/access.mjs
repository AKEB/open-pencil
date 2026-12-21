import { sessionPolicy } from '#cloud/runtime/node/session-policy'
import { defaultTeams } from '#cloud/server/auth/directory'

// Optional preflight for deployments that require a default team for every approved domain.
export function accessReadiness(env) {
  const { domains, idleSeconds } = sessionPolicy(env)
  if (!domains?.length || !idleSeconds) throw new Error('Missing proxy identity or idle policy')
  const teams = defaultTeams(env.OPENPENCIL_PROXY_SSO_DEFAULT_TEAMS, domains)
  if (teams.size !== domains.length) throw new Error('Expected a team for each distinct domain')
  return { domains: domains.length, assigned: teams.size, idleSeconds }
}
if (import.meta.main) {
  try {
    process.stdout.write(JSON.stringify(accessReadiness(process.env)) + '\n')
  } catch {
    process.stderr.write('Invalid SSO, domain, team or expiry policy\n')
    process.exitCode = 1
  }
}
