import * as v from 'valibot'

export const widgetSchema = v.pipe(
  v.string(),
  v.maxLength(2048),
  v.parseJson(),
  v.strictObject({
    version: v.literal(1),
    permission: v.literal('inspect.selection'),
    fields: v.pipe(
      v.array(
        v.picklist([
          'width',
          'height',
          'opacity',
          'border-radius',
          'gap',
          'padding',
          'color',
          'background-color',
          'font-size',
          'font-family',
          'line-height',
          'display',
          'flex-direction'
        ])
      ),
      v.minLength(1),
      v.maxLength(13)
    )
  })
)
