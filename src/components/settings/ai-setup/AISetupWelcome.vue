<script setup lang="ts">
import { tv } from 'tailwind-variants'

import { useMessages } from '@open-pencil/vue/i18n'

import theme from '@/theme/settings/ai-setup/welcome'

const ai = useMessages('ai')
const styles = tv(theme)()
</script>

<template>
  <section :class="styles.intro()">
    <h3 :class="styles.heading()">{{ ai.aiSetupWelcomeAITitle }}</h3>
    <p :class="styles.text()">{{ ai.aiSetupWelcomeAIDescription }}</p>
  </section>
</template>
