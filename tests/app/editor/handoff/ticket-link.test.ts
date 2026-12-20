import { expect, test } from 'bun:test'

import { linkedTicket, updatedDraft } from '@/app/editor/handoff/ticket-link'
test('an analyst refreshes a Jira requirement, keeps handwritten material and cannot apply a stale or revoked preview', async () => {
  let title = 'Old',
    allowed = true
  const link = linkedTicket(
    'https://tickets.example.org/rest/api/3/issue/WEB-91',
    'demo',
    async (url, init) => {
      expect(new URL(url).searchParams.get('fields')).toBe('summary,description')
      expect(init.redirect).toBe('error')
      expect(init.credentials).toBe('omit')
      return allowed
        ? Response.json({
            key: 'WEB-91',
            fields: { summary: title, description: 'Start', private: 'confidential' }
          })
        : new Response(null, { status: 403 })
    }
  )
  const first = await link.read()
  expect(first.text).toBe('# Old\nStart')
  const manual = 'Manual notes'
  const combined = updatedDraft(manual, undefined, first.text)
  title = 'Next'
  await expect(link.verify(first)).rejects.toThrow()
  const latest = await link.read()
  expect(updatedDraft(combined + '\nLocal edit', first.text, latest.text)).toBe(
    'Manual notes\n\n# Next\nStart\nLocal edit'
  )
  expect(() =>
    updatedDraft(combined.replace('Start', 'Manual edit'), first.text, latest.text)
  ).toThrow()
  allowed = false
  await expect(link.verify(latest)).rejects.toThrow()
  allowed = true
  await expect(link.read()).rejects.toThrow()
})
test('a developer links a GitLab issue and refuses another ticket, a different endpoint or an oversized response', async () => {
  const path = 'https://tracker.example.org/api/v4/projects/22/issues/14'
  for (const address of [
    path + '?token=a',
    path + '#x',
    path.replace('https:', 'http:'),
    path + '/notes',
    path.replace('tracker', 'name@tracker')
  ])
    expect(() => linkedTicket(address, 'demo')).toThrow()
  const ticket = linkedTicket(path, 'demo', async () =>
    Response.json({ iid: 14, project_id: 22, title: 'Release', description: 'Review' })
  )
  expect((await ticket.read()).text).toContain('# Release (#14)')
  ticket.close()
  await expect(ticket.read()).rejects.toThrow()
  for (const data of [
    { iid: 15, project_id: 22, title: 'Other' },
    { iid: 14, project_id: 3, title: 'Wrong team' },
    { iid: 14, project_id: 22, title: 'ok', body: 'a'.repeat(132000) }
  ]) {
    await expect(
      linkedTicket(path, 'demo', async () => Response.json(data)).read()
    ).rejects.toThrow()
  }
})
