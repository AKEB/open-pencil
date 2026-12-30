# Интеграция OpenPencil в MGLabs после 0.23.6

База выпуска — `v0.23.6` (`08a4dfb66a12a70f26885362c4f70fc4456e39bb`). Цель слияния — `master` (`ba840bf9bdf521d970fc1d788efaef571ff49abb`). Общая база — `c049714ef`. Из 628 коммитов уже перенесены 27 эквивалентных патчей. 601 требует сверки, включая историю релизов и документацию.

## Порядок интеграции

1. Согласовать зависимости, Rust и конфигурацию desktop. Сохранить корпоративную нумерацию, идентификаторы приложения, подпись, сборку встроенного MCP и оба системных меню. После согласования манифестов обновить lock-файлы и проверить их командой `bun run version:check`.
2. Свести модели scene-graph, Kiwi и FIG. Сравнить оба декодера на одном наборе документов, проверить выбор страниц и повторное сохранение без потери лениво загружаемых страниц. Новые тесты комнаты из #2828 дополнить проверкой остановки фонового обработчика из #2657.
3. Согласовать контракт Cloud, SSO, миграции и синхронизацию. Сохранить повтор отправки по id и ревизии, исключить повторное создание завершённой задачи. Проверить два окна, два клиента разных версий, автономное редактирование и восстановление при прерывании сети. Миграции и откат проверить на изолированной копии.
4. Проверить интерфейс с русской локализацией, включая вкладки правой панели на узких окнах (#2985 и #3063), меню и переименование слоя, измерения, импорт в выбранный воркспейс, прототипы и инспектор. Сохранить настройки на главной и привязку MCP к воркспейсу.
5. Перед переносом в корпоративную ветку проверить типы, тесты, сборки и открытие сохранённых файлов на всех платформах. Отдельно проверить чисто слившиеся участки с изменёнными контрактами.

## Воспроизведение проверки

```sh
git merge-tree --write-tree --name-only --no-messages v0.23.6 ba840bf9bdf521d970fc1d788efaef571ff49abb
git cherry v0.23.6 ba840bf9bdf521d970fc1d788efaef571ff49abb
```

При наличии конфликтов первая команда возвращает код 1. Для начала полного слияния из чистой интеграционной ветки используется `git merge --no-ff --no-commit ba840bf9bdf521d970fc1d788efaef571ff49abb`.

## Конфликты на момент подготовки ветки

Всего 215 путей. Этот список отражает пробное слияние. Возникшие конфликты ещё предстоит разрешить.

### Root (5)

- `CHANGELOG.md`
- `Cargo.lock`
- `bun.lock`
- `package.json`
- `vite.config.ts`

### desktop (8)

- `desktop/AGENTS.md`
- `desktop/Cargo.toml`
- `desktop/capabilities/default.json`
- `desktop/capabilities/host-processes.json`
- `desktop/generated/menu.json`
- `desktop/src/network/http.rs`
- `desktop/src/network/page.rs`
- `desktop/tauri.conf.json`

### packages/canvaskit (1)

- `packages/canvaskit/package.json`

### packages/cli (4)

- `packages/cli/package.json`
- `packages/cli/src/commands/export/index.ts`
- `packages/cli/tests/commands/export/defaults.test.ts`
- `packages/cli/tests/commands/fonts.test.ts`

### packages/cloud (23)

- `packages/cloud/package.json`
- `packages/cloud/src/client/files/download.ts`
- `packages/cloud/src/client/files/save.ts`
- `packages/cloud/src/contract/documents.ts`
- `packages/cloud/src/runtime/node/server.ts`
- `packages/cloud/src/server/app/index.ts`
- `packages/cloud/src/server/auth/factory.ts`
- `packages/cloud/src/server/auth/runtime.ts`
- `packages/cloud/src/server/collaboration/relay/connection.ts`
- `packages/cloud/src/server/collaboration/relay/documents.ts`
- `packages/cloud/src/server/collaboration/relay/hub.ts`
- `packages/cloud/src/server/collaboration/relay/log.ts`
- `packages/cloud/src/server/collaboration/service.ts`
- `packages/cloud/src/server/config/deployment.ts`
- `packages/cloud/src/server/db/migrate.ts`
- `packages/cloud/src/server/db/tables.ts`
- `packages/cloud/src/server/documents/service.ts`
- `packages/cloud/src/server/documents/trash.ts`
- `packages/cloud/src/server/documents/versions/service.ts`
- `packages/cloud/src/server/workspaces/index.ts`
- `packages/cloud/src/server/workspaces/members.ts`
- `packages/cloud/tests/integration/server/community/routes.test.ts`
- `packages/cloud/tests/server/collaboration/relay/resume.test.ts`

### packages/collab (5)

- `packages/collab/package.json`
- `packages/collab/src/graph-sync.ts`
- `packages/collab/src/node/codec.ts`
- `packages/collab/src/shared-tree/fields.ts`
- `packages/collab/tests/graph-sync.test.ts`

### packages/core (25)

- `packages/core/package.json`
- `packages/core/src/canvas/renderer/chunks/build.ts`
- `packages/core/src/canvas/renderer/chunks/index.ts`
- `packages/core/src/canvas/renderer/overlay-pass.ts`
- `packages/core/src/canvas/renderer/pipeline.ts`
- `packages/core/src/canvas/renderer/types.ts`
- `packages/core/src/canvas/scene.ts`
- `packages/core/src/editor/clipboard.ts`
- `packages/core/src/editor/create.ts`
- `packages/core/src/editor/index.ts`
- `packages/core/src/editor/types.ts`
- `packages/core/src/editor/views/actions.ts`
- `packages/core/src/editor/views/index.ts`
- `packages/core/src/editor/views/types.ts`
- `packages/core/src/io/formats/fig/read.ts`
- `packages/core/src/io/formats/pptx/export.ts`
- `packages/core/src/io/formats/svg/text/export.ts`
- `packages/core/src/library/preview.ts`
- `packages/core/tests/design-jsx/artwork-size.test.ts`
- `packages/core/tests/editor/clipboard/web-paste.test.ts`
- `packages/core/tests/io/formats/design-tokens/import.test.ts`
- `packages/core/tests/io/formats/fig/import/schema-coverage.test.ts`
- `packages/core/tests/io/formats/fig/session/document-state.test.ts`
- `packages/core/tests/io/formats/pptx/export/render.test.ts`
- `packages/core/tests/text/font/manager.test.ts`

### packages/design-jsx (1)

- `packages/design-jsx/package.json`

### packages/dom-css (5)

- `packages/dom-css/package.json`
- `packages/dom-css/src/export/bundle.ts`
- `packages/dom-css/src/export/projection.ts`
- `packages/dom-css/src/export/text.ts`
- `packages/dom-css/tests/export/bundle/standalone.test.ts`

### packages/drawio (1)

- `packages/drawio/package.json`

### packages/emit (1)

- `packages/emit/package.json`

### packages/feedback (1)

- `packages/feedback/package.json`

### packages/fig (7)

- `packages/fig/package.json`
- `packages/fig/src/document/dependency-closure.ts`
- `packages/fig/src/document/read.ts`
- `packages/fig/src/document/resource-reference.ts`
- `packages/fig/src/node-change/convert.ts`
- `packages/fig/src/node-change/export/node.ts`
- `packages/fig/src/node-change/serialize.ts`

### packages/harness (1)

- `packages/harness/package.json`

### packages/html-engine (1)

- `packages/html-engine/package.json`

### packages/kiwi (2)

- `packages/kiwi/package.json`
- `packages/kiwi/src/fig/codec.ts`

### packages/mcp (3)

- `packages/mcp/package.json`
- `packages/mcp/src/tool/manifest.ts`
- `packages/mcp/src/tool/registration.ts`

### packages/mermaid (1)

- `packages/mermaid/package.json`

### packages/oxlint-plugin (1)

- `packages/oxlint-plugin/package.json`

### packages/pen (1)

- `packages/pen/package.json`

### packages/scene-graph (11)

- `packages/scene-graph/package.json`
- `packages/scene-graph/src/connectors/avoid.ts`
- `packages/scene-graph/src/connectors/layout.ts`
- `packages/scene-graph/src/copy.ts`
- `packages/scene-graph/src/hit-test.ts`
- `packages/scene-graph/src/node-defaults.ts`
- `packages/scene-graph/src/transfer/copied.ts`
- `packages/scene-graph/src/transfer/index.ts`
- `packages/scene-graph/src/transfer/variables.ts`
- `packages/scene-graph/src/types.ts`
- `packages/scene-graph/tests/transfer/variables.test.ts`

### packages/std (1)

- `packages/std/package.json`

### packages/taffy (1)

- `packages/taffy/package.json`

### packages/theme (1)

- `packages/theme/package.json`

### packages/vue (15)

- `packages/vue/package.json`
- `packages/vue/src/canvas/useCanvasInput.ts`
- `packages/vue/src/controls/typography/actions.ts`
- `packages/vue/src/i18n/locales/de/menu.json`
- `packages/vue/src/i18n/locales/es/menu.json`
- `packages/vue/src/i18n/locales/fr/menu.json`
- `packages/vue/src/i18n/locales/it/menu.json`
- `packages/vue/src/i18n/locales/ja/menu.json`
- `packages/vue/src/i18n/locales/pl/menu.json`
- `packages/vue/src/i18n/locales/ru/menu.json`
- `packages/vue/src/i18n/locales/zh-cn/menu.json`
- `packages/vue/src/i18n/messages/menu.ts`
- `packages/vue/src/shared/input/wheel.ts`
- `packages/vue/tests/canvas/guides.test.ts`
- `packages/vue/tests/controls/layout/axis-size.test.ts`

### skills (1)

- `skills/open-pencil/SKILL.md`

### src/app (44)

- `src/app/ai/agents/acp/permission.ts`
- `src/app/ai/agents/setup/discovery.ts`
- `src/app/ai/chat/panel.ts`
- `src/app/ai/chat/session.ts`
- `src/app/automation/bridge/file-handlers.ts`
- `src/app/automation/mcp/health.ts`
- `src/app/automation/mcp/runtime.ts`
- `src/app/automation/mcp/spawn.ts`
- `src/app/cloud/documents/status.ts`
- `src/app/cloud/integration/index.ts`
- `src/app/cloud/integration/off/index.ts`
- `src/app/cloud/rooms/live.ts`
- `src/app/cloud/sessions/sign-out.ts`
- `src/app/cloud/workspaces/manage.ts`
- `src/app/code/live-preview.ts`
- `src/app/collab/session.ts`
- `src/app/comments/use.ts`
- `src/app/document/export/create.ts`
- `src/app/document/export/files.ts`
- `src/app/document/io/source/actions.ts`
- `src/app/document/io/watch/targets.ts`
- `src/app/document/recovery/controller.ts`
- `src/app/editor/canvas/context-selection.ts`
- `src/app/editor/fonts/index.ts`
- `src/app/embed/document.ts`
- `src/app/integrations/mcp/pi.ts`
- `src/app/integrations/mcp/runtime.ts`
- `src/app/integrations/mcp/settings/use.ts`
- `src/app/integrations/mcp/store.ts`
- `src/app/integrations/storage/cloud/adapter.ts`
- `src/app/integrations/storage/types.ts`
- `src/app/libraries/catalog/routed.ts`
- `src/app/libraries/catalog/storage.ts`
- `src/app/libraries/service.ts`
- `src/app/settings/preferences/native-menu.ts`
- `src/app/shell/keyboard/registry.ts`
- `src/app/shell/menu/files.ts`
- `src/app/shell/menu/save-actions.ts`
- `src/app/shell/menu/schema/view.ts`
- `src/app/storage/sync/engine.ts`
- `src/app/storage/sync/outbox.ts`
- `src/app/storage/workspace/source.ts`
- `src/app/tabs/open/file.ts`
- `src/app/tauri/http.ts`

### src/components (23)

- `src/components/CodePanel.vue`
- `src/components/EditorCanvas.vue`
- `src/components/PropertiesPanel.vue`
- `src/components/chat/ChatPermissionDialog.vue`
- `src/components/cloud/connect/CloudConnectDialog.vue`
- `src/components/cloud/status/CloudDocumentStatus.vue`
- `src/components/collab-panel/CollabPanel.vue`
- `src/components/editor/EditorWorkspace.vue`
- `src/components/editor/ZoomDropdown.vue`
- `src/components/home/cloud/CloudWorkspaceSection.vue`
- `src/components/home/search/HomeSearchActions.vue`
- `src/components/home/sidebar/HomeSidebar.vue`
- `src/components/libraries/LibraryManagerDialog.vue`
- `src/components/libraries/review/LibraryComparisonPreview.vue`
- `src/components/libraries/useLibraryManager.ts`
- `src/components/preparation/tab/PreparationIndicator.vue`
- `src/components/properties/TypographySection.vue`
- `src/components/settings/ai-setup/AISetupFlow.stories.ts`
- `src/components/settings/ai-setup/AISetupWelcome.stories.ts`
- `src/components/settings/cloud/CloudSettingsPanel.vue`
- `src/components/settings/general/GeneralSettingsPanel.vue`
- `src/components/settings/mcp/MCPSettingsPanel.vue`
- `src/components/settings/provider-select/ProviderSelect.vue`

### src/constants.ts (1)

- `src/constants.ts`

### src/router.ts (1)

- `src/router.ts`

### src/theme (1)

- `src/theme/panel/properties-tabs.ts`

### src/views (1)

- `src/views/EditorLayout.vue`

### tests/app (11)

- `tests/app/ai/agents/acp/permission.test.ts`
- `tests/app/automation/mcp/spawn.test.ts`
- `tests/app/cloud/documents/status.test.ts`
- `tests/app/cloud/rooms/upload.test.ts`
- `tests/app/document/io/watch-targets.test.ts`
- `tests/app/libraries/service-update.test.ts`
- `tests/app/libraries/storage-catalog.test.ts`
- `tests/app/settings/preferences/native-menu.test.ts`
- `tests/app/storage/sync/revisions.test.ts`
- `tests/app/tabs/open/file/dedup.test.ts`
- `tests/app/tauri/command.test.ts`

### tests/e2e (5)

- `tests/e2e/app/recent-files.spec.ts`
- `tests/e2e/components/library-manager.spec.ts-snapshots/library-update-side-by-side-openpencil-darwin.png`
- `tests/e2e/layers/panel.spec.ts`
- `tests/e2e/recovery.spec.ts`
- `tests/e2e/settings/ai-setup-first-run.spec.ts`

### tools (1)

- `tools/AGENTS.md`
