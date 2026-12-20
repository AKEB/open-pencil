<script setup lang="ts">
import { onBeforeUnmount, ref, useTemplateRef } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'

import { videoLevels, videoFilter } from '@/app/editor/handoff/branches'
import { captions } from '@/app/editor/handoff/captions'
import { mediaClip, playbackCue } from '@/app/editor/handoff/media'
const { frame: inputFrame, ru } = defineProps<{ frame: SceneNode; ru: boolean }>()
const emit = defineEmits<{ navigate: [target: string] }>()
const clip = mediaClip(inputFrame)
const track = captions(clip?.captions)
const filter = videoFilter(videoLevels(inputFrame))
const tick = playbackCue(clip?.cue ?? 0)
const video = useTemplateRef('video')
const failed = ref(false)
function progress() {
  const el = video.value
  if (el && clip?.target && tick(el.currentTime, el.ended)) emit('navigate', clip.target)
}
onBeforeUnmount(() => video.value?.pause())
</script>
<template>
  <template v-if="clip">
    <video
      v-if="!failed"
      ref="video"
      controls
      playsinline
      preload="metadata"
      :src="clip.data"
      :loop="clip.loop && !clip.target"
      :style="{ filter }"
      class="absolute inset-x-0 bottom-0 z-10 max-h-full w-full"
      @timeupdate="progress"
      @ended="progress"
      @play="progress"
      @error="failed = true"
    >
      <track v-if="track" kind="captions" default :src="track" />
    </video>
    <p v-else role="alert" class="absolute bottom-0 bg-panel">
      {{ ru ? 'Формат не поддерживается' : 'Cannot play this media' }}
    </p>
  </template>
</template>
