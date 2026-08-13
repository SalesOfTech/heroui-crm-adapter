# @salesoftech/heroui-crm-adapter

Build/runtime-прослойка Sales of Tech для сборки `@heroui/react@3.2.4` внутри официального AMD lifecycle amoCRM/Kommo. Это не fork HeroUI, не «официальный UI Kit CRM» и не заявление о поддержке со стороны CRM-платформ.

Adapter решает четыре задачи:

1. строит fail-closed manifest из 635 известных class tokens и синхронно переименовывает их в CSS и runtime-модулях HeroUI;
2. изолирует selectors, keyframes и Tailwind custom properties product namespace;
3. стабилизирует `rem` от 16px baseline, удаляет несовместимые cascade layers и document-level View Transition rules;
4. автоматически определяет импортированные HeroUI-компоненты, строит их dependency closure и удаляет CSS остальных компонентов;
5. управляет main/overlay appearance, light/dark и cleanup без записи в `html`, `AMOCRM` или `APP`.

## Поддерживаемый профиль

- `@heroui/react` / `@heroui/styles`: `3.2.4`;
- React / ReactDOM: `19.2.8`;
- React Aria portal seam: `react-aria/PortalProvider@3.51.0`;
- профили: `heroui` и `salesoftech`;
- исторически подтверждённая платформа HeroUI-профиля: amoCRM, location `settings`, ZIP `2026.8.138`, 13.08.2026;
- reusable adapter `0.2.1` прошёл package tests и полный локальный compatibility-каталог `2026.8.139`; до повторной загрузки в CRM этот слой нельзя объявлять live-подтверждённым;
- Kommo требует отдельного документированного theme source и live smoke.

Manifest фиксирует 595 source CSS classes, 585 классов compiled CSS, 593 runtime tokens из `*.styles.js`, 11 экспортируемых utility tokens и 8 статических React runtime tokens; их union содержит 635 значений. Upstream fingerprint: `E164B102DD3CECCC92CA0A4957C1B94A03E67F561304B6B1DB14FC74B91C173B`. При обновлении HeroUI сборка остановится до повторного аудита manifest, compatibility fixes и реальной CRM.

## Webpack

```js
const path = require('node:path');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');
const { createHeroUiCrmBuild } = require('@salesoftech/heroui-crm-adapter/build');
const adapterPackageRoot = path.dirname(
  require.resolve('@salesoftech/heroui-crm-adapter/package.json'),
);

const crmUi = createHeroUiCrmBuild({
  namespace: 'salesoftech-product-slug',
  projectRoot: __dirname,
  // По умолчанию adapter сканирует projectRoot/src и включает CSS только
  // статически импортированных HeroUI-компонентов и их зависимостей.
});

module.exports = {
  resolve: {
    alias: crmUi.resolveAlias,
  },
  module: {
    rules: [
      crmUi.javascriptRule,
      {
        test: /\.css$/,
        include: [crmUi.vendorCssPath],
        use: [
          MiniCssExtractPlugin.loader,
          'css-loader',
          {
            loader: 'postcss-loader',
            options: { postcssOptions: { plugins: crmUi.vendorPostcssPlugins } },
          },
        ],
      },
      {
        test: /\.css$/,
        include: [path.resolve(__dirname, 'src'), path.resolve(adapterPackageRoot, 'styles')],
        exclude: [crmUi.vendorCssPath],
        use: [
          MiniCssExtractPlugin.loader,
          'css-loader',
          {
            loader: 'postcss-loader',
            options: { postcssOptions: { plugins: crmUi.localPostcssPlugins } },
          },
        ],
      },
    ],
  },
  plugins: [
    new MiniCssExtractPlugin({
      filename: `style-v${require('./package.json').version}.css`,
    }),
  ],
};
```

## Выбор component CSS

Нормальный продуктовый режим — автоматический. Adapter сканирует `projectRoot/src`, распознаёт статические named imports из `@heroui/react` и component subpath imports, затем добавляет транзитивные React/CSS-зависимости. Базовые стили, theme variables и необходимые utilities сохраняются; selectors остальных компонентов удаляются до namespace-преобразований. Сгенерированный промежуточный CSS находится в `node_modules/.cache/heroui-crm-adapter` и не попадает в `widget.zip`.

```js
const crmUi = createHeroUiCrmBuild({
  namespace: 'salesoftech-product-slug',
  projectRoot: __dirname,
  components: 'auto', // значение по умолчанию
  sourceRoots: ['src'],
});
```

Используйте только статические именованные импорты:

```ts
import { Button, Input, Select } from '@heroui/react';
```

Namespace import, default import, `require('@heroui/react')` и dynamic import в auto-режиме останавливают сборку, потому что точный CSS-набор нельзя доказать. Если такой импорт неизбежен, укажите исчерпывающий список вручную; adapter всё равно проверит все обнаружимые named imports и остановится, если список их не покрывает:

```js
const crmUi = createHeroUiCrmBuild({
  namespace: 'salesoftech-product-slug',
  projectRoot: __dirname,
  components: ['button', 'input', 'select'],
});
```

`components: 'all'` разрешён только для compatibility-каталога и диагностического fixture. В обычном виджете это release error: он возвращает весь HeroUI CSS и скрывает случайные зависимости.

После успешного webpack build отдельный release-verifier читает уже выпущенный физический файл:

```js
const fs = require('node:fs');
const path = require('node:path');
const { createHeroUiCrmBuild } = require('@salesoftech/heroui-crm-adapter/build');

const crmUi = createHeroUiCrmBuild({
  namespace: 'salesoftech-product-slug',
  projectRoot: __dirname,
  components: 'auto',
});
const version = require('./package.json').version;
const finalCss = fs.readFileSync(
  path.resolve(__dirname, `dist/widget/style-v${version}.css`),
  'utf8',
);
crmUi.verifyCss(finalCss);
```

Базовые импорты для обоих профилей:

```ts
import '@salesoftech/heroui-crm-adapter/vendor.css';
import '@salesoftech/heroui-crm-adapter/styles.css';
```

Только для профиля `salesoftech` дополнительно подключается тема:

```ts
import '@salesoftech/heroui-crm-adapter/salesoftech-theme.css';
```

Export `vendor.css` — только стабильная точка импорта. В auto/explicit-режиме `resolveAlias` направляет её на детерминированный component subset, полученный из закреплённого `heroui.min.css`; в режиме `all` — на полный файл. Любой вариант обязательно проходит отдельный vendor pipeline. `verifyCss()` вызывается release verifier для физического `style-v<manifest-version>.css` и проверяет именно выбранный class inventory. Отсутствие bare HeroUI classes в runtime DOM отдельно проверяет production browser smoke.

## Runtime

```ts
import {
  createAmoCrmThemeSource,
  createCrmUiAdapter,
} from '@salesoftech/heroui-crm-adapter';

const adapter = createCrmUiAdapter({
  namespace: 'salesoftech-product-slug',
  profile: 'salesoftech',
  theme: 'auto',
  themeSource: createAmoCrmThemeSource(document),
});

const detachMain = adapter.attachRoot(mainRoot);
const portalContainer = adapter.ensureOverlayRoot();

// App shell единожды оборачивает React tree в закреплённый
// UNSAFE_PortalProvider из react-aria/PortalProvider@3.51.0,
// getContainer возвращает portalContainer.
// Nested submenu сохраняет собственный group container.

detachMain();
adapter.destroy();
```

React root остаётся собственностью виджета: adapter не скрывает `createRoot`, `unmount` и callbacks платформы.

## Доставка в продуктовые репозитории

Канонический публичный исходник adapter-а: [`SalesOfTech/heroui-crm-adapter`](https://github.com/SalesOfTech/heroui-crm-adapter). Публичная видимость не меняет текущий статус `UNLICENSED` и сама по себе не выдаёт права на переиспользование.

Пока npm-пакет недоступен, продуктовый repo берёт полный tree тега `v0.2.1`, хранит его в `packages/heroui-crm-adapter` и подключает как `file:./packages/heroui-crm-adapter`. В копию входят `build`, `runtime`, `styles`, `tests`, `third-party`, README/notices и оба package-файла; `node_modules` и tarball не входят. Нельзя копировать только CSS или loader, зависеть от floating `main` или указывать прямую GitHub dependency в product `package.json`.

Продукт фиксирует repository, tag, commit SHA, package version и upstream fingerprint в `docs/dependencies/heroui-crm-adapter.json`. После появления npm-пакета допустима exact registry dependency с lockfile integrity; диапазоны `^` и `~` запрещены. Переход на registry не меняет imports, build API или runtime lifecycle.

Metadata npm для HeroUI указывает MIT, а фактически поставляемый upstream LICENSE содержит Apache-2.0. Эта неоднозначность записана в `THIRD_PARTY_NOTICES.md` и требует dependency/license review до публичного продуктового релиза.

Полный нормативный контракт для продуктовых виджетов Sales of Tech хранится в основной базе знаний в `docs/24-heroui-crm-adapter.md`; этот README остаётся самостоятельной инструкцией по build/runtime package.
