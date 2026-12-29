# Замер конвейера

Файл пишет `pnpm bench` (`RTT_BENCH=full` для первых двух таблиц, `RTT_BENCH=llm` для третьей). Перед каждым сценарием стенда добавлены семь лишних действий.

## Исправленной версии нет

| Баг                | Шагов в записи | Шагов в тесте | Прогонов | Итог        | Зелёный без бага |
| ------------------ | -------------- | ------------- | -------- | ----------- | ---------------- |
| chip-stays         | 11             | 4             | 12       | shortened   | да               |
| double-create      | 14             | 7             | 26       | shortened   | да               |
| draft-kept         | 12             | 5             | 12       | shortened   | да               |
| page-not-reset     | 12             | 4             | 13       | shortened   | да               |
| row-not-refreshed  | 11             | 11            | 3        | cannot-tell | да               |
| save-stuck         | 15             | 15            | 4        | cannot-tell | да               |
| selection-kept     | 11             | 4             | 12       | shortened   | да               |
| settings-not-saved | 13             | 6             | 15       | shortened   | да               |
| sort-as-text       | 9              | 2             | 8        | shortened   | да               |
| stale-search       | 9              | 9             | 4        | cannot-tell | да               |

## Исправленная версия известна

| Баг                | Шагов в записи | Шагов в тесте | Прогонов | Итог      | Зелёный без бага |
| ------------------ | -------------- | ------------- | -------- | --------- | ---------------- |
| chip-stays         | 11             | 4             | 16       | shortened | да               |
| double-create      | 14             | 7             | 31       | shortened | да               |
| draft-kept         | 12             | 5             | 22       | shortened | да               |
| page-not-reset     | 12             | 4             | 17       | shortened | да               |
| row-not-refreshed  | 11             | 4             | 17       | shortened | да               |
| save-stuck         | 15             | 10            | 31       | shortened | да               |
| selection-kept     | 11             | 4             | 16       | shortened | да               |
| settings-not-saved | 13             | 6             | 29       | shortened | да               |
| sort-as-text       | 9              | 2             | 10       | shortened | да               |
| stale-search       | 9              | 2             | 11       | shortened | да               |

## Помогает языковая модель (openai/gpt-oss-120b), исправленной версии нет

| Баг                | Шагов в записи | Шагов в тесте | Прогонов | Итог        | Зелёный без бага |
| ------------------ | -------------- | ------------- | -------- | ----------- | ---------------- |
| chip-stays         | 11             | 4             | 13       | shortened   | да               |
| double-create      | 14             | 7             | 26       | shortened   | да               |
| draft-kept         | 12             | 5             | 8        | shortened   | да               |
| page-not-reset     | 12             | 4             | 13       | shortened   | да               |
| row-not-refreshed  | 11             | 11            | 3        | cannot-tell | да               |
| save-stuck         | 15             | 15            | 4        | cannot-tell | да               |
| selection-kept     | 11             | 4             | 13       | shortened   | да               |
| settings-not-saved | 13             | 6             | 15       | shortened   | да               |
| sort-as-text       | 9              | 2             | 6        | shortened   | да               |
| stale-search       | 9              | 9             | 4        | cannot-tell | да               |

Модель не ответила: settings-not-saved.
