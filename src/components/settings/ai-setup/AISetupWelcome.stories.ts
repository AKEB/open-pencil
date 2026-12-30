import preview from '#storybook/preview'

import AISetupWelcome from './AISetupWelcome.vue'

const meta = preview.meta({
  title: 'App/Settings/AI Setup/Welcome',
  component: AISetupWelcome
})

export const Default = meta.story({})
export const Narrow = meta.story({
  decorators: [() => ({ template: '<div class="w-[16rem]"><story /></div>' })]
})
