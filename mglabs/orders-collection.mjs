// Dedicated Payload collection for a published release. Use a unique service account.
export function ordersCollection(scope, accountId) {
  if (!scope || !['number', 'string'].includes(typeof accountId) || !accountId)
    throw new Error('Expected an order scope and service account ID')
  const allowed = ({ req }) => req.user?.collection === 'users' && req.user.id === accountId
  return {
    slug: 'orders',
    access: {
      create: (args) => allowed(args) && args.data?.scope === scope,
      read: (args) => (allowed(args) ? { scope: { equals: scope } } : false),
      update: () => false,
      delete: () => false
    },
    fields: [
      { name: 'submissionId', type: 'text', required: true, unique: true },
      { name: 'scope', type: 'text', required: true },
      { name: 'submitted', type: 'date', required: true },
      { name: 'answers', type: 'json', required: true }
    ]
  }
}
