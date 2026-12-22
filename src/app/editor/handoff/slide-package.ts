import { DOMParser, type Element } from '@xmldom/xmldom'
import { unzipSync, strFromU8 } from 'fflate'

export const slideLimit = 16 * 1024 * 1024
export function items(root: Element, name: string) {
  return Array.from(root.getElementsByTagNameNS('*', name))
}
export function first(root: Element | undefined, name: string) {
  return root ? items(root, name).at(0) : undefined
}
export function slidePackage(input: Uint8Array) {
  if (input.length > slideLimit) throw new Error('Large file')
  const names = new Set<string>()
  let remaining = 32 * 1024 * 1024
  const files = unzipSync(input, {
    filter: ({ name, originalSize }) => {
      if (
        !/(?:^|\/)_[rR]els\/[\w.-]*\.rels$/i.test(name) &&
        !/^ppt\/media\/[\w.-]+\.(?:png|jpe?g)$/i.test(name) &&
        !/^ppt\/(?:presentation\.xml|_rels\/presentation\.xml\.rels|slides\/(?:slide\d+\.xml|_rels\/slide\d+\.xml\.rels)|notesSlides\/notesSlide\d+\.xml)$/.test(
          name
        )
      )
        return false
      remaining -= originalSize
      if (
        originalSize > (name.startsWith('ppt/media/') ? 8 : 2) * 1024 * 1024 ||
        remaining < 0 ||
        names.size >= 310 ||
        names.has(name)
      )
        throw new Error('Invalid slide archive')
      names.add(name)
      return true
    }
  })
  function xml(name: string) {
    if (!names.has(name)) throw new Error('Missing slide part')
    const text = strFromU8(files[name])
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('Invalid XML')
    const root = new DOMParser({
      onError: () => {
        throw new Error('Invalid XML')
      }
    }).parseFromString(text, 'text/xml').documentElement
    if (!root) throw new Error('No root')
    return root
  }
  const external: string[] = []
  for (const name of names) {
    if (!name.endsWith('.rels')) continue
    for (const rel of items(xml(name), 'Relationship')) {
      const target = rel.getAttribute('Target') ?? ''
      if (
        rel.getAttribute('TargetMode')?.toLowerCase() === 'external' ||
        /^(?:[a-z][\w+.-]*:|[/\\]{2})/i.test(target.trim())
      )
        external.push(name + '#' + (rel.getAttribute('Id') ?? '?'))
    }
  }
  const doc = xml('ppt/presentation.xml')
  const refs = items(xml('ppt/_rels/presentation.xml.rels'), 'Relationship')
  const used = new Set<string>()
  const list = first(doc, 'sldIdLst')
  if (!list) throw new Error('No slides')
  const slides = items(list, 'sldId')
  if (!slides.length || slides.length > 100) throw new Error('Slide count')
  const order = slides.map((node) => {
    const id = node.getAttribute('r:id')
    const matching = refs.filter((ref) => ref.getAttribute('Id') === id)
    const part = matching[0]?.getAttribute('Target')?.replace(/^\/ppt\//, '')
    if (
      !id ||
      matching.length !== 1 ||
      !part ||
      !/^slides\/slide\d+\.xml$/.test(part) ||
      used.has(part) ||
      matching[0].getAttribute('TargetMode') === 'External'
    )
      throw new Error('Invalid slide')
    used.add(part)
    return part.slice('slides/'.length)
  })
  function notes(slide: string) {
    const path = 'ppt/slides/_rels/' + slide + '.rels'
    if (!names.has(path)) return ''
    const reference = items(xml(path), 'Relationship').find((r) =>
      r.getAttribute('Type')?.endsWith('/notesSlide')
    )
    if (!reference) return ''
    const target = reference.getAttribute('Target')?.replace(/^(?:\.\.\/|\/ppt\/)/, '')
    if (
      !target ||
      !/^notesSlides\/notesSlide\d+\.xml$/.test(target) ||
      reference.getAttribute('TargetMode') === 'External'
    )
      throw new Error('Invalid notes')
    const body = items(xml('ppt/' + target), 'sp').find(
      (s) => first(s, 'ph')?.getAttribute('type') === 'body'
    )
    const text = body ? slideText(body) : ''
    if (text.length > 2000) throw new Error('Notes too long')
    return text
  }
  function pictures(slide: string) {
    const path = 'ppt/slides/_rels/' + slide + '.rels'
    const links = new Map<string, Uint8Array>()
    const ids = new Set<string>()
    if (names.has(path))
      for (const rel of items(xml(path), 'Relationship')) {
        const id = rel.getAttribute('Id')
        if (!id) continue
        if (ids.has(id)) throw new Error('Duplicate relationship')
        ids.add(id)
        if (
          !rel.getAttribute('Type')?.endsWith('/image') ||
          (rel.getAttribute('TargetMode') ?? 'Internal') !== 'Internal'
        )
          continue
        const target = rel.getAttribute('Target')?.replace(/^(?:\.\.\/|\/ppt\/)/, '')
        if (target && /^media\/[\w.-]+\.(?:png|jpe?g)$/i.test(target) && names.has('ppt/' + target))
          links.set(id, files['ppt/' + target])
      }
    return links
  }
  return { order, external, xml, pictures, notes, size: first(doc, 'sldSz') }
}
export function slideText(shape: Element) {
  return items(shape, 'p')
    .map((p) =>
      Array.from(p.childNodes)
        .map((node) => {
          if (node.nodeType !== 1) return ''
          if (node.localName === 'br') return '\n'
          return node.textContent ?? ''
        })
        .join('')
    )
    .join('\n')
}
