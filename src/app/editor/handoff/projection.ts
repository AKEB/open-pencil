import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'

import { field } from './measure'

const range = (min: number, max: number) =>
  v.pipe(v.number(), v.finite(), v.minValue(min), v.maxValue(max))
const poseSchema = v.strictObject({
  x: range(-70, 70),
  y: range(-70, 70),
  z: range(-180, 180),
  pivotX: range(0, 100),
  pivotY: range(0, 100),
  depth: range(2, 10)
})
export type Pose = v.InferOutput<typeof poseSchema>
export function defaultPose(): Pose {
  return { x: 0, y: 0, z: 0, pivotX: 50, pivotY: 50, depth: 3 }
}
export function projection(n: SceneNode) {
  const result = v.safeParse(
    v.pipe(v.string(), v.maxLength(512), v.parseJson(), poseSchema),
    field(n, 'projection')
  )
  return result.success ? result.output : defaultPose()
}
export function saveProjection(n: SceneNode, value: Pose) {
  const data = n.pluginData.filter((p) => p.pluginId !== 'mglabs-handoff' || p.key !== 'projection')
  data.push({
    pluginId: 'mglabs-handoff',
    key: 'projection',
    value: JSON.stringify(v.parse(poseSchema, value))
  })
  return data
}
export function cardStyle(input: Pose) {
  const p = v.parse(poseSchema, input)
  return {
    transform:
      'perspective(' +
      p.depth * 100 +
      'cqw) rotateZ(' +
      p.z +
      'deg) rotateY(' +
      p.y +
      'deg) rotateX(' +
      p.x +
      'deg)',
    transformOrigin: p.pivotX + '% ' + p.pivotY + '%'
  }
}
export function cardHTML(data: string, value: Pose) {
  if (!/^data:image\/png;base64,[a-z0-9+/]+=*$/i.test(data)) throw new Error('Invalid image')
  const style = cardStyle(value)
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>Card</title><style>body{margin:0;display:grid;place-items:center;min-height:100vh}main{width:52vmin;container-type:inline-size}img{display:block;width:100%;transform:${style.transform};transform-origin:${style.transformOrigin}}</style><main><img alt="Card" src="${data}"></main>`
}
