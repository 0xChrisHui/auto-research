# 基础视觉规范

## 1. Current Stage Goal
- Clean, neutral, content-first layout. Focus on clear hierarchy and readability so real content can be evaluated without visual clutter.

## 2. Token & Typography Slots (`src/app/globals.css`)
- Use semantic tokens only (`bg-background`, `bg-card`, `text-foreground`, `text-muted-foreground`, `bg-primary`, `border-border`; status: `success`, `warning`, `destructive`).
- Apply `font-heading` to all `<h1>`–`<h3>` titles and `font-sans` to body copy so heading fonts can be swapped globally later.
- Do NOT hardcode hex/RGB colors or arbitrary pixel spacing values in components.
- This file never contains concrete color values; exact values live only in `globals.css`.

## 3. Layout & Component Guardrails
- Build with the components in `src/components/ui` without overriding their internal padding or border radius.
- Place at most ONE filled primary button (`<Button>`) per screen; use `variant="outline"` or `variant="ghost"` for secondary actions.
- Center main content (the root layout already sets `max-w-5xl`), stack single-column on mobile, and implement empty, loading, and error states for every view.
- Do NOT add gradients, decorative backgrounds, custom shadows, or custom animations.
- Name every region, table and progress bar as in the plan's interface-name table.

## 4. 首页与后台
- 公开内容页读 `docs/design-references/apple/DESIGN.md`，参考字号层级与留白；首页显示项目标题和一个主要入口，手机单列。
- 后台页读 `docs/design-references/ant-design/DESIGN.md`，参考组件及状态；一个工作页放待办、必要详情和主要操作。
- 以本文件、`globals.css` 和组件库约定为准，参考规则映射为项目语义变量和现有组件。
- 有合适素材时优先用现有图片；缺首页主图时用 `prompts/P-hero-image.md`；用桌面和手机打开核心页面，确认主操作、空态和错误反馈。
