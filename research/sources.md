# Источники

## WreckBox

- Страница игры: https://itslamba.itch.io/wreckbox — описание, версия 1.8, платформы, AI-дисклоуз, рейтинг.
- Devlog RSS (полные тексты девлогов отдают RSS, страницы 1.8 закрыты модерацией): https://itslamba.itch.io/wreckbox/devlog.rss
- Профиль автора: https://itslamba.itch.io/ — YouTube, Telegram, Boosty.
- Веб-билд (загружается напрямую): https://html-classic.itch.zone/html/19927103/index.html
- Скриншоты: https://img.itch.zone/... (8 штук, лежат в `research/shots/`).

Что не открылось: страница девлога 1.8 требует логина («flagged for moderator review»); Telegram `t.me/its_lamba` и YouTube недоступны из этой сети; Boosty отдаёт только заглушку.

## Claude Opus 5.5

- Анонс: https://www.anthropic.com/claude-opus-5-5 — дата, цены, бенчмарки, история про игру по одному промпту.
- ARK-прототип за 24 часа: https://gamegpu.com/news/igry/nejroset-claude-opus-5-5-sozdala-prototip-igry-ark-survival-evolved-na-unreal-engine-5 (перевод статьи с X/Twitter @smart_poly).
- Butch Graves 3D, полный разбор процесса: https://github.com/WollyMonjac/ButchGraves3D — 7 000 строк Java, 13 000 Python, 5 000 тестов, самодельный симулятор телефона и аудио-заглушки.

Что не открылось: llm-stats, Simon Willison (сетевая ошибка), Tripo-блог. Не критично — ключевые факты подтверждены анонсом.

## АЭС и симуляторы

- World Nuclear Association, Nuclear Power Reactors: https://world-nuclear.org/information-library/nuclear-power-reactors/overview/nuclear-power-reactors — типы, параметры, остаточное тепло.
- Nucleares в Steam: https://store.steampowered.com/app/1428420/Nucleares/ — описание хардкорного симулятора.
- Steam API по Nucleares (для цифр): https://store.steampowered.com/api/appdetails?appids=1428420

## РБМК

- World Nuclear Association, RBMK Reactors: https://world-nuclear.org/information-library/appendices/rbmk-reactors — устройство, два контура, четыре ГЦН на контур, два барабана на контур, отсутствие гермооболочки, положительный паровой коэффициент.
- Wikipedia, RBMK: https://en.wikipedia.org/wiki/RBMK — параметры, топливо, каналы, СУЗ, турбогенераторы.
- Русская Википедия, РБМК: https://ru.wikipedia.org/wiki/Реактор_большой_мощности_канальный — 3200 МВт, 1661 канал, 11,8 × 7 м, пар 65 атм / 280 °C, два турбогенератора по 500 МВт.
- Wikimedia Commons: схема РБМК, картограмма активной зоны, центральный зал, аэрофото Чернобыля, барабаны-сепараторы. Файлы — в `research/rbmk-refs/`.

## Локальные артефакты

- `research/wreckbox-web/index.html` — исходный HTML веб-билда (4,29 МБ).
- `research/wreckbox-web/inline0.js` — первый инлайновый скрипт, аудио в base64 (4,09 МБ).
- `research/wreckbox-web/inline1.js` — упакованный код игры (879 КБ base64).
- `research/wreckbox-web/game.decrypted.js` — распакованный код (638 КБ), только для анализа.
- `research/shots/user-atomgrad.png` — скрин из чата.
- `research/shots/shot1..8.jpg` — скриншоты со страницы игры.
- `research/shots/contact.jpg` — контактный лист.

Замечание по этике: распакованный код — чужой код, я держу его локально только для разбора механик. В проект его тащить не надо, и публиковать тоже.
