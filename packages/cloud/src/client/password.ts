import type { ResolveDocumentShareInput } from '#cloud/contract'

import { CloudAPIError } from './response'

type Challenge = (retry: boolean) => Promise<string | null>
/** Send the password only for the challenge. Further image and room requests use a short lived grant. */
export async function openProtected<T extends { resolution: { accessSecret?: string } }>(
  input: ResolveDocumentShareInput,
  fetchDocument: (params: ResolveDocumentShareInput) => Promise<T>,
  prompt: Challenge
) {
  let password: string | null | undefined
  while (password !== null) {
    try {
      const data = await fetchDocument(password ? { ...input, password } : input)
      if (data.resolution.accessSecret) input.secret = data.resolution.accessSecret
      return data
    } catch (error) {
      if (!(error instanceof CloudAPIError) || error.status !== 403) throw error
      password = await prompt(password !== undefined)
    }
  }
  throw new Error('Opening the protected link cancelled')
}

export function requestPassword(
  origin: string,
  retry: boolean,
  signal?: AbortSignal
): Promise<string | null> {
  if (signal?.aborted) return Promise.resolve(null)
  return new Promise((resolve) => {
    const ru = navigator.language.startsWith('ru')
    const dialog = document.createElement('dialog')
    const form = document.createElement('form')
    const heading = document.createElement('strong')
    const host = document.createElement('p')
    const label = document.createElement('label')
    const field = document.createElement('input')
    const accept = document.createElement('button')
    const cancel = document.createElement('button')
    dialog.className = 'm-auto max-w-sm rounded-lg p-5 text-sm'
    heading.textContent = ru ? 'Закрытый документ' : 'Private document'
    host.textContent = new URL(origin).origin
    host.className = 'my-2 break-all'
    const question = ru ? 'Пароль ссылки' : 'Link password'
    const again = ru ? 'Проверьте пароль ссылки' : 'Check link password'
    label.textContent = retry ? again : question
    field.type = 'password'
    field.className = 'my-2 block w-full rounded border p-2'
    field.autocomplete = 'off'
    field.required = true
    field.maxLength = 128
    label.append(field)
    cancel.type = 'button'
    cancel.textContent = ru ? 'Отмена' : 'Cancel'
    accept.type = 'submit'
    accept.textContent = ru ? 'Открыть' : 'Open'
    accept.className = 'ms-4 rounded bg-blue-700 px-3 py-2 text-white'
    const close = () => dialog.close()
    cancel.onclick = close
    form.onsubmit = (event) => {
      event.preventDefault()
      dialog.close('open')
    }
    form.onkeydown = (e) => e.stopPropagation()
    form.append(heading, host, label, cancel, accept)
    dialog.append(form)
    dialog.onclose = () => {
      signal?.removeEventListener('abort', close)
      resolve(dialog.returnValue === 'open' ? field.value : null)
      field.value = ''
      dialog.remove()
    }
    signal?.addEventListener('abort', close, { once: true })
    document.body.append(dialog)
    dialog.showModal()
    field.focus()
  })
}
