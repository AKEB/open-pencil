import * as v from 'valibot'

export const widgetSchema = v.pipe(
  v.string(),
  v.maxLength(2048),
  v.parseJson(),
  v.strictObject({
    version: v.literal(1),
    permission: v.literal('inspect.selection'),
    checks: v.optional(
      v.pipe(
        v.array(
          v.strictObject({
            label: v.pipe(v.string(), v.regex(/^[\p{L}\d _-]{1,32}$/u)),
            field: v.picklist(['width', 'height', 'gap', 'font-size', 'opacity']),
            comparison: v.picklist(['minimum', 'maximum', 'equals']),
            threshold: v.pipe(v.number(), v.finite())
          })
        ),
        v.minLength(1),
        v.maxLength(8)
      )
    ),
    program: v.optional(
      v.strictObject({
        label: v.pipe(v.string(), v.regex(/^[\p{L}\d _-]{1,32}$/u)),
        operations: v.pipe(
          v.array(
            v.union([
              v.pipe(v.number(), v.finite()),
              v.picklist([
                'width',
                'height',
                'opacity',
                'gap',
                'font-size',
                'add',
                'subtract',
                'multiply',
                'divide',
                'round'
              ])
            ])
          ),
          v.minLength(1),
          v.maxLength(32)
        )
      })
    ),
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
  }),
  v.check(({ fields, program, checks = [] }) => {
    const names: string[] = [...new Set(fields), ...checks.map((check) => check.label)]
    if (program) names.push(program.label)
    return (
      names.length === new Set(names).size && checks.every((check) => fields.includes(check.field))
    )
  })
)
