import { cloudConnection, cloudServerFetch } from '../sessions/connection'

// Capture the account before the download or export starts. Never associate
// a late completion with a new account or send a filename or storage URL.
export function prepareReceipt(
  serverId: string,
  documentId: string,
  event: 'received' | 'exported'
) {
  const { account, discovery, state } = cloudConnection(serverId)
  if (state !== 'signed-in' || !discovery || !account) return undefined
  const endpoint = discovery.apiURL + '/v1/documents/' + encodeURIComponent(documentId) + '/receipt'
  return () => {
    const current = cloudConnection(serverId)
    if (
      current.account?.id !== account.id ||
      current.discovery?.apiURL !== discovery.apiURL ||
      current.state !== 'signed-in'
    )
      return
    void cloudServerFetch(serverId)(endpoint, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event })
    }).catch(() => undefined)
  }
}
