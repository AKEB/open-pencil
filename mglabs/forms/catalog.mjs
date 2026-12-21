const escape = (value) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
export function cartText(products, indices) {
  if (
    indices.length > 12 ||
    indices.some((i) => !Number.isSafeInteger(i) || i < 0 || i >= products.length)
  )
    return null
  const value = indices.map((i) => products[i]).join(' | ')
  return value.length <= 200 ? value : null
}
export function validCart(products, value) {
  const indices = value.split(' | ').map((label) => products.indexOf(label))
  return cartText(products, indices) === value
}
export function catalogRoute(url, spec, release) {
  const products = spec.products
  const route = url.pathname
  const prefix = '/shop/' + release
  if (!['/', prefix, prefix + '/cart', prefix + '/checkout'].includes(route)) return null
  const raw = url.searchParams.getAll('item')
  if (raw.some((s) => !/^(0|[1-9][0-9]?)$/.test(s))) return null
  const indices = raw.map(Number)
  const value = cartText(products, indices)
  const search = url.searchParams.get('q') ?? ''
  if (value === null || search.length > 80) return null
  if (route === prefix + '/checkout') return value ? { checkout: value } : null
  const query = (list) =>
    new URLSearchParams([...list.map((i) => ['item', String(i)]), ['q', search]]).toString()
  const link = (path, list, label) =>
    '<a href="' + escape(prefix + path + '?' + query(list)) + '">' + escape(label) + '</a>'
  const cart = route === prefix + '/cart'
  const html = [
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>',
    escape(spec.title),
    '</title><main><h1>',
    escape(spec.title),
    '</h1><nav>',
    link('', indices, 'Catalog'),
    ' · ',
    link('/cart', indices, 'Cart (' + indices.length + ')'),
    '</nav>'
  ]
  if (cart) {
    html.push('<h2>Cart</h2><ol>')
    for (const [j, i] of indices.entries())
      html.push(
        '<li>',
        escape(products[i]),
        ' ',
        link(
          '/cart',
          indices.filter((_, k) => k !== j),
          'Remove ' + products[i]
        ),
        '</li>'
      )
    html.push('</ol>', value ? link('/checkout', indices, spec.button) : 'Empty cart')
  } else {
    html.push(
      '<form role="search" action="',
      prefix,
      '"><label>Search <input type="search" name="q" maxlength="80" value="',
      escape(search),
      '"></label>',
      indices.map((i) => '<input type="hidden" name="item" value="' + i + '">').join(''),
      '<button>Search</button></form>'
    )
    let found = false
    for (const [i, product] of products.entries()) {
      if (!product.toLowerCase().includes(search.toLowerCase())) continue
      found = true
      const next = [...indices, i]
      html.push(
        '<article><h2>',
        escape(product),
        '</h2>',
        cartText(products, next) ? link('', next, 'Add ' + product) : 'Cart full',
        '</article>'
      )
    }
    if (!found) html.push('<p role="status">No results</p>')
  }
  return { html: html.join('') + '</main></html>' }
}
