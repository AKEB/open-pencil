# Встроенный MCP в OpenPencil MGLabs

Сервер запускается при открытии редактора. В настройках MCP видны статус, версия и адрес. Отдельно устанавливать сервер через npm не требуется. Установленные ранее глобальные пакеты остаются на месте. Cloud MCP и Pi Harness в эту поставку не входят.

## Подключение

Для внешнего агента с поддержкой stdio укажите путь к бинарнику и аргумент `--stdio`. Откройте документ в MGLabs до вызова инструментов. Пример для клиента с конфигурацией `mcpServers` на macOS при установке в /Applications

```json
{
  "mcpServers": {
    "openpencil-mglabs": {
      "command": "/Applications/OpenPencil MGLabs.app/Contents/MacOS/openpencil-mglabs-mcp",
      "args": ["--stdio"]
    }
  }
}
```

При установке в домашний каталог замените путь на абсолютный путь к приложению. В Windows используйте `openpencil-mglabs-mcp.exe` рядом с `OpenPencilMGLabs.exe`, в Linux — `/usr/bin/openpencil-mglabs-mcp`. Для старой конфигурации с `npx` или глобальным `openpencil-mcp` замените команду и аргументы. После изменения доступных инструментов перезапустите сервер и переподключите stdio-клиент.

Клиентам Streamable HTTP нужен `http://127.0.0.1:7601/mcp` и при включённой аутентификации Bearer-токен из поля `clientToken` в `mcp.json`. Он обновляется при перезапуске. Служебный `authToken` и сам файл не передавайте клиентам. Встроенные агенты получают параметры автоматически.

Файл обнаружения находится в каталоге локальных данных приложения

- macOS — `~/Library/Application Support/pro.mglabs.openpencil/mcp/mcp.json`
- Windows — `%LOCALAPPDATA%\\pro.mglabs.openpencil\\mcp\\mcp.json`
- Linux — `$XDG_DATA_HOME/pro.mglabs.openpencil/mcp/mcp.json`, по умолчанию в `~/.local/share`

## Сборка и проверки

1. Собрать пакеты монорепозитория через `bun run build:packages`. Скрипт `mcp-bundle.ts` объединяет обе точки входа из dist, словари CSS и три файла WASM в подготовленный набор для сборки.
2. На каждой целевой машине с закреплённой версией Bun запустить `mcp-compile.sh`. Переменная TARGET задаёт тройку Rust. Скрипт сверяет её с ОС и архитектурой Bun. Выходной файл попадает в desktop/binaries с суффиксом TARGET.
3. Выполнить `mcp-smoke.mjs` для автономного бинарника. Проверяются запуск вне репозитория без системных рантаймов, версия, авторизация, права на файлы, WebSocket, открытие сессии, список инструментов и выход при закрытии stdin.
4. Собрать приложение с фичей mglabs и конфигурацией tauri.mglabs.conf.json. Tauri удаляет суффикс платформы и помещает сервер рядом с приложением. В macOS сначала подписывается сервер с разрешением JIT, затем приложение.
5. Проверить содержимое установщиков и повторить проверку автономного сервера. В тестах Windows и Linux `mcp-connected.mjs` проверяет подключение редактора и читает фрейм Offers через stdio. Размеры установщиков выводятся в сводку GitHub Actions.

Локальная сборка из корня после подготовки рабочих пакетов, иконок, меню, уведомлений о лицензиях и dist по процедуре mglabs-desktop.yml

```bash
export TARGET="$(rustc -vV | awk '/^host:/ {print $2}')"
scripts=tools/release/release-packages/src/native/mglabs
bun "$scripts/mcp-bundle.ts"
bash "$scripts/mcp-compile.sh"
(cd desktop && cargo tauri build --target "$TARGET" --features mglabs --config tauri.mglabs.conf.json --ci)
```

Для сравнения размеров на macOS используйте два каталога с одним .app в каждом. Создайте оба образа с одинаковыми параметрами HFS+ и UDZO. Измерьте размер в байтах, затем разделите разницу на 1 048 576 для перевода в МиБ.
