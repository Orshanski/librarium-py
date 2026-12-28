# Backend — CLAUDE.md

Python (FastAPI) + SQLite. Конвенции, специфичные для `backend/`.
Общие правила проекта — в корневом `CLAUDE.md`.

## Commands

```bash
# Из корня репо, по одной команде за вызов
env -C backend ./venv/bin/python run.py         # Production server :8000
env -C backend ./venv/bin/python run.py --dev   # Dev server with reload
env -C backend ./venv/bin/python -m pytest      # Тесты — ВСЕГДА последовательно, не параллельно
```

Зависимости — с обновлением до свежих, как на выкладке и в CI:

```bash
env -C backend ./venv/bin/pip install --upgrade --upgrade-strategy eager -r requirements.txt
```

В `requirements.txt` — только нижние пороги, без точных версий. Простой
`pip install -r` уже стоящий пакет не трогает, и окружение застревает на
старых версиях, тогда как CI ставит всё с нуля и проверяет свежие.

Тестирование на реальных устройствах (планшет/телефон) через tailscale — HTTPS
на том же порту 8000, сертификат `~/dev-ca/tailscale.{key,crt}`:

```bash
env -C backend ./venv/bin/python run.py --dev --ssl
```

`./venv/bin/python` напрямую, без `source venv/bin/activate`. Порт не
параметризуется, всегда 8000.

Сертификат `tailscale.crt` протухает раз в три месяца — если HTTPS вдруг
перестал приниматься устройством, сначала проверить срок действия сертификата,
не искать баг в коде.

## Key Directories

- `app/routers/` — API route modules
- `app/dal/` — data access modules (aiosql + sqlite3)
- `app/parsers/` — FB2, EPUB, PDF metadata extraction
- `app/providers/` — Litres.ru, Google Books metadata search
- `app/services/` — бизнес-логика поверх DAL
- `tests/` — pytest (auth, upload, delete, merge, parsers)

## Code Rules

- **Валидация API inputs.** Pydantic `Field(ge=..., le=...)` для числовых диапазонов.
  Не доверять данным от клиента.
- **DB constraints.** UNIQUE индексы для бизнес-правил — не полагаться только
  на application logic.
- **aiosql.** DAL-методы (`get_authors`, `insert_book` etc.) генерируются
  динамически из `*.sql` файлов. Pyright не видит их без stub'а
  (`backend/typings/aiosql/`); если правишь stub — проверь, что
  `Queries.__getattr__ → Any` сохранён.
- **Логирование user-provided значений — defense-in-depth cast.**
  Параметры из path/body/query (даже когда Pydantic валидирует их как
  `int`/`str` через type-аннотацию или `Field(ge=, le=)`) при попадании
  в `log.info`/`log.warning`/`log.error` оборачивай в явный `int(x)` /
  `str(x)`. Pydantic-валидация не видна CodeQL и SonarCloud
  taint-tracker'ам — без cast'а они поднимают `py/log-injection`. Cast
  — no-op runtime (`int(int)` → тот же int, `str` от `%s` идентичен
  `%s` от int), но обрывает taint-flow для статанализа. Пример —
  `app/routers/shelves.py:90-95` (`log.warning(..., int(shelf_id),
  int(body.book_id), str(user.user_id))`).

- **CodeQL `py/path-injection` — sanitizer, не suppression.** Не глушить
  `# codeql[py/path-injection]`. Канонический barrier перед FS-sink'ом
  (`os.remove`/`os.rename`/`shutil.rmtree`):

  ```python
  path = os.path.normpath(os.path.join(_LIBRARY_ROOT, str(int(book_id)), name))
  if not path.startswith(_LIBRARY_ROOT_PREFIX):
      raise BadInputError(f"Path escapes allowed root: {path}")
  ```

  Тонкости: `normpath`, не `realpath` (CodeQL trace'ит только синтаксис);
  префикс с `+ os.sep` (иначе `/lib/books` пройдёт `startswith("/lib/book")`);
  inline у sink'а — через helper barrier CodeQL не доказывает. Для UPLOADS_DIR
  — готовый `fs_utils.assert_within(UPLOADS_DIR, candidate)`. Примеры —
  `services/book_folder.py`.

- **Не глотать schema-ошибки БД.** `except sqlite3.OperationalError` с проверкой
  `"no such column"` / `"no such table"` и тихой деградацией (skip, `return None`,
  legacy-режим) — **запрещён**. Схема из `schema.sql` — источник истины: колонка/таблица
  обязана существовать, её отсутствие — баг схемы, который должен падать громко, а не
  маскироваться под «пусто». Обвязывать код вокруг отсутствия колонок/таблиц в БД —
  прямой запрет Alexey. Вычищенный пример анти-паттерна: `token_epoch` legacy-mode в
  `auth.py` (удалён в 38w.1). Легитимные миграции схемы/данных — идемпотентные скрипты
  в `scripts/` (прогоняются на проде **до** деплоя, если новый код строже старого), а
  не рантайм-обвязка в коде приложения.

- **«Готово» — только после записи в базу.** Адрес, который меняет данные, берёт базу
  через `Depends(db_session, scope="function")`. С обычным `Depends(db_session)`
  FastAPI (с 0.118) записывает базу уже после отправки ответа: запись откажет, а человек
  увидит успех. Образец — `routers/books.py` и `routers/upload.py`; прежние адреса
  переводит `librarium-py-gusn`, новые сразу писать так.

## Type Checking (pyright)

Конфиг в корне репо: `pyrightconfig.json`. Запуск:

```bash
# Из корня репо
pyright                    # Полный прогон
# Или из backend/ — конфиг найдётся вверх по дереву
```

- `include`: только `backend/app`. Тесты исключены — паттерн
  «insert → assert после» даёт шум, runtime валидация важнее.
- `typeCheckingMode: basic`. Strict не включён — слишком много
  cast'ов потребуется.
- Известные «чужие» проблемы (заглушены `# pyright: ignore`):
  lxml `etree`, Pydantic `Field(default_factory=...)`.

## SonarCloud

Прогон только локальный — через wrapper:

```bash
./scripts/sonar-scan.sh
```

Wrapper подтягивает `SONAR_TOKEN` из `~/.zshrc` и запускает scanner из
корня репо. Голый `sonar-scanner -Dsonar.token=$SONAR_TOKEN` из
non-interactive shell отправляет пустой токен и загружает мусорный
анализ в SonarCloud — не вызывать напрямую.

Чтобы посмотреть существующие findings без перепрогона —
`mcp__sonarqube__search_sonar_issues_in_projects`. SonarCloud держит
данные последнего успешного скана.
