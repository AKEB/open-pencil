<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed, ref } from 'vue'

import { useMessages, useLocale } from '@open-pencil/vue/i18n'

import type { CloudLinkPolicy } from '@/app/cloud/sharing/document'
import AccountAvatar from '@/components/presence/AccountAvatar.vue'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppDialogBody from '@/components/ui/dialog/AppDialogBody.vue'
import AppDialogFooter from '@/components/ui/dialog/AppDialogFooter.vue'
import AppDialogHeader from '@/components/ui/dialog/AppDialogHeader.vue'
import AppDialogRoot from '@/components/ui/dialog/AppDialogRoot.vue'
import AppBadge from '@/components/ui/feedback/AppBadge.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import Tip from '@/components/ui/overlay/Tip.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import cloudShareTheme from '@/theme/cloud/share'

import type { SharePermission, ShareMember, ShareLinkState } from './types'

const cloudShare = tv(cloudShareTheme)

/**
 * Who can open a Cloud document and how: people invited by email, the workspace it lives in, and
 * whether anyone with the link may open it. Links are kept only as a hash on the server, so a
 * link made on another device has to be reset before it can be copied here.
 */
const {
  documentName,
  workspace = null,
  members,
  link,
  canManage = true,
  inviting = false,
  copied = false,
  sendsLink = false,
  embeddable = false,
  embedCopied = false,
  links = { allowed: true, guestView: true, guestEdit: true }
} = defineProps<{
  documentName: string
  /** The workspace the document lives in, when this account belongs to it. */
  workspace?: { name: string; memberCount?: number; permission: SharePermission } | null
  members: ShareMember[]
  link: ShareLinkState
  canManage?: boolean
  inviting?: boolean
  copied?: boolean
  /** Whether the link goes out through the system share sheet rather than the clipboard. */
  sendsLink?: boolean
  /** Whether other sites may show the document in a frame, as the server allows. */
  embeddable?: boolean
  embedCopied?: boolean
  /** What the workspace's plan allows for links, and whether guests may follow them. */
  links?: CloudLinkPolicy
}>()

const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{
  invite: [email: string, permission: SharePermission]
  changeMember: [id: string, permission: SharePermission | 'remove']
  changeLink: [state: ShareLinkState]
  copyLink: []
  copyEmbed: []
  resetLink: []
}>()

const { locale } = useLocale()
const ru = computed(() => locale.value === 'ru')
const minutes = ref(60)
const password = ref('')
const invalidPassword = computed(() =>
  password.value
    ? password.value.trim().length < 12
    : links.linkPassword === true && (link.access === 'restricted' || !link.protected)
)
function submitLink(state: ShareLinkState) {
  if (state.access === 'link' && invalidPassword.value) return
  const credential = password.value
  password.value = ''
  emit(
    'changeLink',
    state.access === 'link' && credential ? { ...state, password: credential } : state
  )
}
const ui = cloudShare()
const t = useMessages('cloud/editor')
const common = useMessages('common')
const email = ref('')
const invitePermission = ref<SharePermission>('edit')
const permissionOptions = computed(() => [
  { value: 'edit' as const, label: t.value.canEdit },
  { value: 'view' as const, label: t.value.canView }
])
const memberOptions = computed(() => [
  ...permissionOptions.value,
  { value: 'remove' as const, label: t.value.shareRemoveAccess }
])
const accessOptions = computed(() => [
  { value: 'restricted', label: t.value.shareRestricted },
  { value: 'link', label: t.value.shareAnyoneWithLink }
])
const accessValue = computed(() => link.access)
const linkPermission = computed<SharePermission>(() =>
  link.access === 'link' ? link.permission : 'view'
)
/** Who a link lets in: guests as far as the server allows, and on an edit link viewers first. */
const linkDetail = computed(() => {
  if (!links.allowed) return t.value.shareRestrictedNoLinksDetail
  if (link.access !== 'link') return ''
  if (link.permission === 'edit' ? links.guestEdit : links.guestView) return t.value.shareLinkDetail
  if (link.permission === 'edit' && links.guestView) return t.value.shareLinkGuestViewDetail
  return t.value.shareLinkSignInDetail
})
/** An embed opens the link without signing in, so it works only where guests may open it. */
const guestsOpenLink = computed(
  () =>
    links.allowed &&
    link.access === 'link' &&
    (link.permission === 'edit' ? links.guestEdit || links.guestView : links.guestView)
)
const permissionLabel = (permission: SharePermission | 'owner') =>
  ({ owner: t.value.shareOwner, edit: t.value.canEdit, view: t.value.canView })[permission]

function submitInvite() {
  const value = email.value.trim()
  if (!value) return
  emit('invite', value, invitePermission.value)
  email.value = ''
}
</script>

<template>
  <AppDialogRoot v-model:open="open" size="md">
    <AppDialogHeader
      :heading="t.shareHeading({ name: documentName })"
      :description="
        workspace
          ? t.shareDescriptionInWorkspace({ workspace: workspace.name })
          : t.shareDescription
      "
    />
    <AppDialogBody :ui="{ body: 'flex flex-col gap-5' }">
      <form v-if="canManage" :class="ui.invite()" @submit.prevent="submitInvite">
        <AppInput
          v-model="email"
          type="text"
          inputmode="email"
          autocomplete="email"
          :placeholder="t.shareAddPeople"
          :aria-label="t.shareEmailAddress"
          density="compact"
          class="min-w-0 flex-1"
        >
          <template #leading><icon-lucide-user-plus class="size-3.5" /></template>
        </AppInput>
        <AppSelect
          v-model="invitePermission"
          :label="t.shareNewPeoplePermission"
          :options="permissionOptions"
          size="sm"
          :ui="{ trigger: 'w-28' }"
        />
        <AppButton type="submit" color="primary" variant="solid" :loading="inviting">
          {{ t.shareInvite }}
        </AppButton>
      </form>

      <section aria-labelledby="share-people-heading">
        <h3 id="share-people-heading" :class="ui.heading()">{{ t.sharePeopleWithAccess }}</h3>
        <ul :class="ui.list()">
          <li v-for="member in members" :key="member.id" :class="ui.row()">
            <span v-if="member.pendingUntil" :class="ui.pendingAvatar()">
              <icon-lucide-mail class="size-3" />
            </span>
            <AccountAvatar v-else :id="member.id" :name="member.name" size="md" />
            <span :class="ui.rowBody()">
              <span :class="ui.rowName()">
                {{ member.pendingUntil ? member.email : member.name }}
                <span v-if="member.you" class="text-muted">{{ t.shareYou }}</span>
                <AppBadge v-if="member.pendingUntil">{{ t.shareInvited }}</AppBadge>
              </span>
              <span :class="ui.rowDetail()">
                {{
                  member.pendingUntil
                    ? t.shareInvitationExpires({ date: member.pendingUntil })
                    : member.email
                }}
              </span>
            </span>
            <span v-if="member.permission === 'owner' || !canManage" :class="ui.rowRole()">
              {{ permissionLabel(member.permission) }}
            </span>
            <AppSelect
              v-else
              :model-value="member.permission"
              :label="t.shareAccessFor({ name: member.name })"
              :options="memberOptions"
              :ui="{ trigger: 'w-28' }"
              @update:model-value="emit('changeMember', member.id, $event)"
            />
          </li>
          <li v-if="workspace" :class="ui.row()">
            <span :class="ui.groupAvatar()"><icon-lucide-layers class="size-3.5" /></span>
            <span :class="ui.rowBody()">
              <span :class="ui.rowName()">{{
                t.shareEveryoneIn({ workspace: workspace.name })
              }}</span>
              <span v-if="workspace.memberCount" :class="ui.rowDetail()">
                {{ t.shareMemberCount(workspace.memberCount) }}
              </span>
            </span>
            <Tip :label="t.shareWorkspacePermissionTip">
              <span :class="ui.rowRole()">{{ permissionLabel(workspace.permission) }}</span>
            </Tip>
          </li>
        </ul>
      </section>

      <section aria-labelledby="share-link-heading">
        <slot name="owner-rule" />
        <h3 id="share-link-heading" :class="ui.heading()">{{ t.shareGeneralAccess }}</h3>
        <div :class="ui.access()">
          <span :class="ui.accessIcon()" :data-access="link.access">
            <icon-lucide-globe v-if="links.allowed && link.access === 'link'" class="size-4" />
            <icon-lucide-lock v-else class="size-4" />
          </span>
          <div :class="ui.accessBody()">
            <AppSelect
              v-if="canManage && (links.allowed || link.access === 'link')"
              :model-value="accessValue"
              :label="t.shareGeneralAccess"
              :options="accessOptions"
              :ui="{
                trigger: 'h-6 w-auto border-transparent bg-transparent px-1 -ms-1 font-medium'
              }"
              @update:model-value="
                submitLink(
                  $event === 'link'
                    ? { access: 'link', permission: linkPermission, copyable: true }
                    : {
                        access: 'restricted',
                        revokeId: link.access === 'link' ? link.shareId : undefined
                      }
                )
              "
            />
            <p v-else :class="ui.accessLabel()">
              {{ link.access === 'link' ? t.shareAnyoneWithLink : t.shareRestricted }}
            </p>
            <p :class="ui.accessDetail()">
              {{
                link.access === 'link'
                  ? linkDetail
                  : links.allowed
                    ? t.shareRestrictedDetail
                    : t.shareRestrictedNoLinksDetail
              }}
            </p>
          </div>
          <AppSelect
            v-if="links.allowed && link.access === 'link' && canManage"
            :model-value="link.permission"
            :label="t.shareLinkPermission"
            :options="permissionOptions"
            :ui="{ trigger: 'w-28' }"
            @update:model-value="emit('changeLink', { ...link, permission: $event })"
          />
        </div>
        <div
          v-if="canManage && links.allowed && links.linkPassword !== undefined"
          class="grid gap-1"
        >
          <label
            >{{ ru ? 'Пароль ссылки' : 'Link password' }}
            <input
              v-model="password"
              autocomplete="new-password"
              type="password"
              maxlength="128"
              class="w-full rounded border border-border bg-transparent p-2"
          /></label>
          <small
            >{{
              ru
                ? 'От 12 символов. Отправьте отдельно.'
                : 'At least 12 characters. Send separately.'
            }}
            {{
              links.linkPassword
                ? ru
                  ? 'Обязателен.'
                  : 'Required.'
                : ru
                  ? 'По желанию.'
                  : 'Optional.'
            }}
            {{
              link.access === 'link' && link.protected
                ? ru
                  ? 'Установлен.'
                  : 'Currently protected.'
                : ''
            }}</small
          >
          <AppButton
            v-if="link.access === 'link'"
            variant="outline"
            :disabled="!password || invalidPassword"
            @click="submitLink(link)"
            >{{ ru ? 'Установить пароль' : 'Set password' }}</AppButton
          >
        </div>
        <div
          v-if="
            canManage &&
            links.allowed &&
            link.access === 'restricted' &&
            (links.guestView || links.guestEdit)
          "
          class="grid gap-1"
        >
          <label
            >{{ ru ? 'Временный доступ, мин' : 'Temporary access, min' }}
            <select v-model.number="minutes">
              <option v-for="m in [15, 30, 60, 120]" :key="m" :value="m">{{ m }}</option>
            </select></label
          >
          <small>{{
            ru
              ? 'Доступ ко всему файлу по ссылке.'
              : 'Anyone with the link can access the entire file.'
          }}</small>
          <AppButton
            v-if="links.guestView"
            :disabled="invalidPassword"
            variant="outline"
            @click="
              submitLink({
                access: 'link',
                permission: 'view',
                copyable: true,
                durationMinutes: minutes
              })
            "
            >{{ ru ? 'Начать гостевой просмотр' : 'Start guest review' }}</AppButton
          >
          <AppButton
            v-if="links.guestEdit"
            :disabled="invalidPassword"
            variant="outline"
            @click="
              submitLink({
                access: 'link',
                permission: 'edit',
                copyable: true,
                durationMinutes: minutes
              })
            "
            >{{ ru ? 'Разрешить гостям редактирование' : 'Start guest editing' }}</AppButton
          >
        </div>
        <div v-if="canManage && link.access === 'link' && link.expiresAt" class="grid gap-1">
          <small
            >{{ ru ? 'Доступ до' : 'Access until' }}
            {{ new Date(link.expiresAt).toLocaleString() }}</small
          >
          <AppButton
            variant="outline"
            @click="emit('changeLink', { access: 'restricted', revokeId: link.shareId })"
            >{{ ru ? 'Завершить доступ по ссылке' : 'End link access' }}</AppButton
          >
        </div>
      </section>
    </AppDialogBody>

    <AppDialogFooter>
      <template #start>
        <p v-if="!canManage" :class="ui.footnote()">
          {{ t.shareCannotManage }}
        </p>
        <template v-else-if="links.allowed && link.access === 'link' && !link.copyable">
          <Tip :label="t.shareResetLinkTip">
            <AppButton variant="outline" @click="emit('resetLink')">
              <template #leading><icon-lucide-refresh-cw class="size-3.5" /></template>
              {{ t.shareResetLink }}
            </AppButton>
          </Tip>
        </template>
        <AppButton
          v-else-if="links.allowed && link.access === 'link'"
          variant="outline"
          @click="emit('copyLink')"
        >
          <template #leading>
            <icon-lucide-share-2 v-if="sendsLink" class="size-3.5" />
            <icon-lucide-check v-else-if="copied" class="size-3.5" />
            <icon-lucide-link v-else class="size-3.5" />
          </template>
          {{ sendsLink ? t.shareSendLink : copied ? t.shareLinkCopied : t.shareCopyLink }}
        </AppButton>
        <Tip
          v-if="link.access === 'link' && link.copyable && embeddable && guestsOpenLink"
          :label="t.shareEmbedTip"
        >
          <AppButton variant="outline" @click="emit('copyEmbed')">
            <template #leading>
              <icon-lucide-check v-if="embedCopied" class="size-3.5" />
              <icon-lucide-code v-else class="size-3.5" />
            </template>
            {{ embedCopied ? t.shareEmbedCopied : t.shareCopyEmbed }}
          </AppButton>
        </Tip>
      </template>
      <AppButton color="primary" variant="solid" @click="open = false">{{ common.done }}</AppButton>
    </AppDialogFooter>
  </AppDialogRoot>
</template>
