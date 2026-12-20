import { defineComponent, h } from 'vue'

/** A viewport for world-space measurements and interactive connector paths. */
export default defineComponent({
  name: 'CanvasOverlay',
  setup(_, { slots }) {
    return () => h('svg', slots.default?.())
  }
})
