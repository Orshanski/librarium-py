#!/bin/bash
# Git pre-push hook: останавливает отправку, если в зависимостях есть уязвимости.
#
# Установка (для новых клонов репо):
#   ln -sf ../../scripts/security-audit.sh .git/hooks/pre-push

REPO=$(git rev-parse --show-toplevel)
FAILED=0

# В requirements.txt только нижние пороги: проверяются самые свежие версии, те же, что
# встанут при выкладке. Обновлять здесь нечего.
PIP_AUDIT="$REPO/backend/venv/bin/pip-audit"
# CVE-2026-137940 (Pillow): падение при целочисленном делении в ImageMath, сервер ImageMath
# не вызывает. На 29.12.2026 исправленной версии нет; выйдет — убрать исключение.
IGNORED=(--ignore-vuln CVE-2026-137940)
if [ ! -x "$PIP_AUDIT" ]; then
    echo "❌ Нет pip-audit, зависимости сервера не проверены. Поставить: requirements-dev.txt" >&2
    FAILED=1
elif ! "$PIP_AUDIT" -r "$REPO/backend/requirements.txt" "${IGNORED[@]}"; then
    echo "❌ Зависимости сервера не прошли проверку." >&2
    FAILED=1
fi

if ! npm audit --prefix "$REPO/frontend" --audit-level=high; then
    npm audit fix --prefix "$REPO/frontend"
    # Отправляется уже готовый коммит: обновлённый package-lock.json в него не попадёт.
    echo "❌ Зависимости сайта не прошли проверку. Что можно, обновлено: прогнать тесты, закоммитить package-lock.json и отправить снова." >&2
    FAILED=1
fi

exit "$FAILED"
