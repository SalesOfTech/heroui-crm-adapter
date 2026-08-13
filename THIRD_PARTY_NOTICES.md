# Third-party notices

Adapter не содержит изменённый исходный JavaScript HeroUI, но преобразует локально установленные зависимости во время production build и включает их результат в `widget.zip`.

## HeroUI

- Packages: `@heroui/react@3.2.4`, `@heroui/styles@3.2.4`.
- Copyright: HeroUI contributors.
- Repository: <https://github.com/heroui-inc/heroui>.
- Package metadata declares `MIT`, while the distributed `LICENSE` file in both packages contains Apache License 2.0. Эта неоднозначность должна быть закрыта dependency/license review до публичного продуктового релиза; adapter не переопределяет условия upstream.

Копия фактически поставляемого upstream license находится в `third-party/HeroUI-LICENSE.txt`.
