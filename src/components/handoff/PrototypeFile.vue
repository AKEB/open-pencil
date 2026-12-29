<script setup lang="ts">
import { tv } from 'tailwind-variants'

import handoffPanelTheme from '@/theme/panel/handoff'

defineProps<{ ru: boolean; multiple?: boolean }>()
const styles = tv(handoffPanelTheme)()
</script>

<template>
  <span :class="styles.file()">
    <span aria-hidden="true">{{
      multiple ? (ru ? 'Выбрать файлы' : 'Choose files') : ru ? 'Выбрать файл' : 'Choose file'
    }}</span>
    <slot />
  </span>
</template>
