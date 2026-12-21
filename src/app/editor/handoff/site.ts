import { strToU8 } from 'fflate'

import type { SceneGraph } from '@open-pencil/scene-graph'

// Only this fixed filter runs on a catalogue. All card values are escaped text.
export const catalogScript =
  'const input=document.getElementById("search");input.addEventListener("input",()=>{const term=input.value.trim().toLowerCase();let count=0;for(const card of document.querySelectorAll("article")){card.hidden=!card.textContent.toLowerCase().includes(term);if(!card.hidden)count++}document.getElementById("matches").textContent=String(count)})'
export const catalogPolicy = "script-src 'sha256-EMVHozoaZZ9R7NI+nwXP3LWMS+mSt1LXl3P4pXUFyy8='"
export function sitePages(graph: SceneGraph, page: string) {
  const routes = new Map<string, { slug: string; desktop: string; mobile: string }>()
  for (const n of graph.getChildren(page)) {
    if (!n.visible || n.type !== 'FRAME') continue
    const match = /^@site\/([a-z][a-z0-9-]{0,47})\/(desktop|mobile)$/.exec(n.name)
    if (!match) continue
    const slug = match[1]
    const route = routes.get(slug) ?? { slug, desktop: '', mobile: '' }
    const size = match[2] === 'desktop' ? 'desktop' : 'mobile'
    if (route[size]) throw new Error('Duplicate viewport')
    route[size] = n.id
    routes.set(slug, route)
  }
  return [...routes.values()].filter((p) => p.desktop)
}

export async function buildSite(
  graph: SceneGraph,
  page: string,
  titles: Map<string, string>,
  render: (id: string) => Promise<Uint8Array>,
  descriptions: ReadonlyMap<string, string> = new Map(),
  catalog = false
) {
  const pages = sitePages(graph, page).filter((p) => titles.has(p.slug))
  if (!pages.some((p) => p.slug === 'index') || pages.length > 24 || pages.length !== titles.size)
    throw new Error('Choose 1–24 routes including index')
  const label = (slug: string) => {
    const text = titles.get(slug)?.trim()
    if (!text || text.length > 120) throw new Error('Missing page title')
    return escape(text)
  }
  function escape(text: string) {
    return text
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
  }
  function describe(slug: string) {
    const description = descriptions.get(slug)?.trim()
    if (description && description.length > 1000) throw new Error('Description too long')
    const caption = description ? '<p id="description">' + escape(description) + '</p>' : ''
    const alternative = description ? 'aria-describedby="description"' : ''

    return { caption, alternative }
  }
  const links = (active: string) =>
    pages
      .map(
        ({ slug }) =>
          '<a ' +
          (slug === active ? 'aria-current="page" ' : '') +
          'href="./' +
          slug +
          '.html">' +
          label(slug) +
          '</a>'
      )
      .join(' · ')
  function directory(russian: boolean) {
    const products = pages.filter((p) => p.slug !== 'index')
    if (!products.length) throw new Error('Select at least one product')
    const cards = products
      .map(({ slug }) => {
        const text = descriptions.get(slug)?.trim() ?? ''
        return (
          '<article><h2><a href="./' +
          slug +
          '.html">' +
          label(slug) +
          '</a></h2><p>' +
          escape(text) +
          '</p></article>'
        )
      })
      .join('')
    return (
      '<section id="catalog"><label>' +
      (russian ? 'Найти в каталоге' : 'Search catalog') +
      ' <input type="search" id="search"></label> <output id="matches" for="search" aria-live="polite">' +
      products.length +
      '</output>' +
      cards +
      '</section><script>' +
      catalogScript +
      '</script>'
    )
  }
  function additions(slug: string, russian: boolean, mobile: string) {
    const enabled = catalog && slug === 'index'
    return {
      filter: enabled ? directory(russian) : '',
      policy: enabled ? '; ' + catalogPolicy : '',
      phone: mobile ? '<source media="(max-width: 640px)" srcset="./' + slug + '-mobile.png">' : ''
    }
  }
  const files: Record<string, Uint8Array> = {}
  let bytes = 0
  for (const { slug, desktop, mobile } of pages) {
    const title = label(slug)
    const { caption, alternative } = describe(slug)
    for (const [key, id] of [
      ['desktop', desktop],
      ['mobile', mobile]
    ]) {
      if (!id) continue
      const n = graph.getNode(id)
      if (
        !n?.visible ||
        n.width <= 0 ||
        n.height <= 0 ||
        Math.max(n.width, n.height) > 8192 ||
        n.width * n.height > 16000000
      )
        throw new Error('Frame size')
      const data = await render(id)
      bytes += data.byteLength
      if (bytes > 64000000) throw new Error('Site exceeds 64 MB')
      files[slug + '-' + key + '.png'] = data
    }
    const russian = /[а-яё]/i.test(title + caption)
    const { filter, policy, phone } = additions(slug, russian, mobile)
    files[slug + '.html'] = strToU8(
      `<!doctype html><html lang="${russian ? 'ru' : 'en'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; base-uri 'none'; form-action 'none'${policy}"><title>${title}</title><a href="#content">${russian ? 'К содержимому' : 'Skip to content'}</a><nav aria-label="${russian ? 'Страницы' : 'Pages'}">${links(slug)}</nav><main tabindex="-1" id="content"><h1>${title}</h1>${caption}${filter}<picture>${phone}<img width="100%" src="./${slug}-desktop.png" alt="${title}" ${alternative}></picture></main></html>`
    )
    if (files[slug + '.html'].length > 64000) throw new Error('Page exceeds 64 KB')
  }
  return files
}
