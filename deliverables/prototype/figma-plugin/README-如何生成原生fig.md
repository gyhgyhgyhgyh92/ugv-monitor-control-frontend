# 30 秒生成原生 Figma（.fig）原型文件

本目录附带一个**零依赖、纯本地运行**的 Figma 开发插件，运行一次即可在当前 Figma 文件中自动生成 **13 个可编辑画板**（10 个桌面 1440×810 画板 + 3 个移动端 375×812 画板）与**真实点击跳转连线（Prototype Reactions）**。

## 四步操作（Figma 桌面版或网页版均可）

1. **导入插件**：在 Figma 中打开一个空白（或新建）文件，点击菜单 **Plugins → Development → Import plugin from manifest…**，选择本目录下的 `manifest.json`。
2. **运行插件**：再点菜单 **Plugins → Development → UGV 课程设计原型生成器**。等待约 5–20 秒，画布会自动排列出全部画板（右下角提示「UGV 原型已生成…」）。
3. **验证交互**：点击画布左上角的「01 用户登录…」画板（已设为 Flow 起点），点右上角 **▶ Present** 播放，依次点击「登录」、左侧菜单、「任务模板管理」「查看员 403」跳转按钮即可验证页面跳转。带文字说明的工况测试组件交互逻辑可在图层的 Plugin Data（`interactionNote`）或配套《原型设计图集》中查看。
4. **保存原生 .fig 文件**：点击 Figma 菜单 **File → Save local copy…**，即可导出标准 **`.fig`** 文件直接提交（其中所有 Frame、矩形、文字图层与原型跳转连线均为 Figma 原生对象，可二次编辑）。

## 如果菜单里找不到 Development（部分组织/学校托管账号限制）

使用下面任一种免插件方式：
- **方式 A（SVG 矢量导入 Figma）**：打开 `../svg/` 目录，将里面的 13 个 `.svg` 文件全选拖进 Figma 画布，会自动成为分层可编辑的矢量图形组（鼠标可逐个调整颜色与文字图层），再按需在 Figma 右侧 Prototype 面板连几条跳转线后 Save local copy。
- **方式 B（使用 draw.io 可编辑源文件）**：用 [diagrams.net](https://app.diagrams.net) 或本地 draw.io 桌面版直接打开 `../原型设计.drawio`，内含 13 个独立分页的完整布局线框图与交互说明。

## 文件说明

- `manifest.json`：Figma 插件清单（无 UI 弹窗、不访问任何外网，纯脚本执行）。
- `code.js`：插件源码（自动处理中文字体回退：优先微软雅黑，缺失时回退苹方/思源黑体/Inter；颜色使用 0–1 浮点值；所有跳转目标均为顶层 Frame）。
