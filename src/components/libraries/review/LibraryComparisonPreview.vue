<script setup lang="ts">
import { useObjectUrl } from '@vueuse/core'
import { shallowRef, watch } from 'vue'

import { renderNodesToImage } from '@open-pencil/core/io/formats/raster'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { useEditorStore } from '@/app/editor/active-store'

const { graph, nodeId, otherId, alt } = defineProps<{
  graph: SceneGraph
  nodeId: string
  otherId: string
  alt: string
}>()
const editor = useEditorStore()
const blob = shallowRef<Blob | null>(null)
const url = useObjectUrl(blob)
let requestId = 0

watch(
  () => [graph, nodeId, otherId] as const,
  async () => {
    const request = ++requestId
    const renderer = editor.renderer
    const node = graph.getNode(nodeId)
    const page = graph.getPages()[0]
    if (!renderer || !node || !page) return
    // Comparing at different scales disguises resizing and misaligns the overlay.
    const peer = graph.getNode(otherId)
    const maxDimension = Math.max(node.width, node.height, peer?.width ?? 0, peer?.height ?? 0, 1)
    const data = await renderNodesToImage(renderer.ck, renderer, graph, page.id, [nodeId], {
      scale: 320 / maxDimension,
      format: 'PNG'
    })
    if (request === requestId) blob.value = data ? new Blob([data], { type: 'image/png' }) : null
  },
  { immediate: true }
)
</script>

<template>
  <img v-if="url" :src="url" :alt="alt" class="max-h-[60vh] max-w-[80%] object-contain" />
  <icon-lucide-loader-2 v-else class="size-5 animate-spin motion-reduce:animate-none text-muted" />
</template>
