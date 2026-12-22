// Explicit test-only preload. Never forward a request to a model or any other endpoint.
import assert from 'node:assert/strict'
globalThis.fetch = async (input, init) => {
  const req = new Request(input, init)
  assert.equal(req.method, 'POST')
  assert.equal(req.url, 'http://127.0.0.1:11434/v1/chat/completions')
  assert.equal(req.headers.get('Content-Type'), 'application/json')
  const body = await req.json()
  assert.equal(body.model, 'qwen3:latest')
  assert.equal(body.messages[0].role, 'user')
  const prompt = body.messages[0].content
  let answer
  if (prompt.includes('Visitor') && prompt.includes('Date') && prompt.includes('Booked')) {
    answer = {
      title: 'Reserve a visit',
      fields: ['Visitor', 'Date'],
      dateField: 'Date',
      button: 'Next',
      confirmation: { title: 'Check request', button: 'Confirm', receipt: 'Booked' }
    }
  } else if (prompt.includes('Decision: launch on Friday.') && prompt.includes('Which logo'))
    answer = [2, 0]
  else if (prompt.includes('ordering tea')) answer = ['Buy tea', 'Select tea', 'Order tea']
  else throw new Error('Unexpected model request')
  return Response.json({
    choices: [{ message: { role: 'assistant', content: JSON.stringify(answer) } }]
  })
}
