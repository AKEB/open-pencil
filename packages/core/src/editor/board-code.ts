import type { StyleRun } from '@open-pencil/scene-graph'

// Highlight the original UTF-16 ranges. Never interpolate, evaluate or rewrite the sample.
const languages: Record<string, string> = {
  JS: 'const let var function class if else for while return break async await import export default new in of throw try catch this extends',
  TS: 'type declare enum interface readonly implements public private protected string number boolean unknown void as keyof',
  Python:
    'def async await class return if elif else for in while import from with pass try except finally yield lambda and or not is',
  SQL: 'select from where limit order by group having insert into values create update delete drop table join left right on as and or not distinct case when then end',
  Rust: 'fn let mut struct enum impl pub mod use match for in while loop if else return self move',
  Go: 'func var const type struct package import range for if else return go defer switch case',
  Java: 'public static final private protected void int String class new return for if else this import package extends',
  Shell: 'if then fi else elif for in do done case esac export function local echo',
  HTML: 'html head body title div span script button p h1 class id href img src a style input',
  CSS: 'color background font width height display margin padding flex grid border position'
}
export function highlightBoardCode(text: string, language: string) {
  const runs: StyleRun[] = []
  if (language === 'Text' || text.length > 8192) return runs
  const keywords = new Set(
    (
      (Object.hasOwn(languages, language) ? languages[language] : '') +
      (language === 'TS' ? ' ' + languages.JS : '')
    ).split(' ')
  )
  const hash = language === 'Shell' || language === 'Python'
  const sql = language === 'SQL'
  const tokens =
    /"[^"\n\\]*(?:\\.[^"\n\\]*)*"|'[^'\n\\]*(?:\\.[^'\n\\]*)*'|\b\d+(?:\.\d+)?\b|[a-zA-Z_]\w*|\/\/|--|#/g
  for (const match of text.matchAll(tokens)) {
    const word = match[0]
    const marker = sql ? '--' : '//'
    const comment = word === (hash ? '#' : marker)
    const value = sql ? word.toLowerCase() : word
    const color = tokenColor(comment, keywords.has(value), value)
    if (!color || match.index < (runs.at(-1)?.start ?? 0) + (runs.at(-1)?.length ?? 0)) continue
    const newline = comment ? text.indexOf('\n', match.index) : -1
    const length = comment ? (newline === -1 ? text.length : newline) - match.index : word.length
    runs.push({
      start: match.index,
      length,
      style: { fills: [{ type: 'SOLID', color: { ...color, a: 1 }, visible: true, opacity: 1 }] }
    })
  }
  return runs
}

function tokenColor(comment: boolean, keyword: boolean, value: string) {
  if (comment) return { r: 0.38, g: 0.41, b: 0.49 }
  if (keyword) return { r: 0.48, g: 0.12, b: 0.63 }
  if (/^['"]/.test(value)) return { r: 0.02, g: 0.43, b: 0.26 }
  if (/^(?:[0-9]|true$|false$|null$|undefined$|None$|True$|False$)/.test(value))
    return { r: 0.71, g: 0.23, b: 0.05 }
  return null
}
