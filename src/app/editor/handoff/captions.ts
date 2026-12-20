import { encode } from 'js-base64'
function timestamp(value: number) {
  const ms = Math.round(value * 1000)
  const two = (n: number) => String(Math.floor(n)).padStart(2, '0')
  return (
    two(ms / 3600000) +
    ':' +
    two((ms / 60000) % 60) +
    ':' +
    two((ms / 1000) % 60) +
    '.' +
    String(ms % 1000).padStart(3, '0')
  )
}
// One plain-text cue per line. No markup, style sheets or remote references.
export function captions(input?: string) {
  if (!input?.trim()) return ''
  if (input.length > 16384) throw new Error('Too many captions')
  let end = 0
  const lines = input
    .trim()
    .split(/\r?\n/)
    .map((raw) => {
      const m = /^(\d{1,5}(?:\.\d{1,3})?)\s+(\d{1,5}(?:\.\d{1,3})?)\s+(.{1,240})$/u.exec(raw.trim())
      if (!m || Number(m[1]) < end || Number(m[1]) >= Number(m[2]) || /[\p{Cc}]/u.test(m[3]))
        throw new Error('Invalid caption')
      end = Number(m[2])
      return (
        timestamp(Number(m[1])) +
        ' --> ' +
        timestamp(end) +
        '\n' +
        m[3].replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
      )
    })
  return 'data:text/vtt;base64,' + encode('WEBVTT\n\n' + lines.join('\n\n') + '\n')
}
export function validCaptions(text: string) {
  try {
    captions(text)
    return true
  } catch {
    return false
  }
}
