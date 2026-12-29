import type { Meta, StoryObj } from '@storybook/vue3-vite'

import AISetupWelcome from './AISetupWelcome.vue'

const meta = {
  title: 'App/Settings/AI Setup/Welcome',
  component: AISetupWelcome
} satisfies Meta<typeof AISetupWelcome>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
export const Narrow: Story = {
  decorators: [() => ({ template: '<div class="w-[16rem]"><story /></div>' })]
}
